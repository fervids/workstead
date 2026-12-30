// Local HTTP server for the office UI: static files, /api/state, /api/events (SSE),
// /api/messages, /api/chat and /api/control. Loopback-only by default.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { join } from "node:path";
import { isLoopback, isOpenCodeServiceDir } from "./config.ts";
import type { Decision, FormAnswer } from "./context.ts";
import { FolderError, listFolders, resolveFolder } from "./folders.ts";
import type { OfficeBackend, StaffChange } from "./host.ts";
import { DESK_COUNT, LIMITS, RosterError, isCreated } from "./roster.ts";
import { loadSkins } from "./skins.ts";
import type { OfficeStore, Snapshot } from "./store.ts";
import { asRecord, asString } from "./util.ts";

export interface ServerOptions {
  port: number;
  host: string;
  webDir: string;
  /** folders with optional local art skins; the first one that has a skin wins */
  skinsDirs?: string[];
  log?: (message: string) => void;
}

export interface OfficeServer {
  url: string;
  port: number;
  close(): Promise<void>;
}

export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  tools: string[];
}

const MAX_BODY = 64 * 1024;
const MAX_TEXT = 20_000;
/** Messages (chat, handoffs and team questions) per minute: far above what a person types, low enough to stop a runaway script. */
const MAX_SENDS_PER_MIN = 30;

const STATIC: Record<string, { file: string; type: string }> = {
  "/": { file: "index.html", type: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", type: "text/html; charset=utf-8" },
  "/app.js": { file: "app.js", type: "text/javascript; charset=utf-8" },
  "/sim.js": { file: "sim.js", type: "text/javascript; charset=utf-8" },
  "/decor.js": { file: "decor.js", type: "text/javascript; charset=utf-8" },
  "/room.js": { file: "room.js", type: "text/javascript; charset=utf-8" },
  "/feed.js": { file: "feed.js", type: "text/javascript; charset=utf-8" },
  "/conversations.js": { file: "conversations.js", type: "text/javascript; charset=utf-8" },
  "/markdown.js": { file: "markdown.js", type: "text/javascript; charset=utf-8" },
  "/usage.js": { file: "usage.js", type: "text/javascript; charset=utf-8" },
  "/team.js": { file: "team.js", type: "text/javascript; charset=utf-8" },
  "/api.js": { file: "api.js", type: "text/javascript; charset=utf-8" },
  "/looks.js": { file: "looks.js", type: "text/javascript; charset=utf-8" },
  "/projects.js": { file: "projects.js", type: "text/javascript; charset=utf-8" },
  "/names.js": { file: "names.js", type: "text/javascript; charset=utf-8" },
  "/people.js": { file: "people.js", type: "text/javascript; charset=utf-8" },
  "/pixelify.woff2": { file: "fonts/pixelify-sans-600.woff2", type: "font/woff2" },
  "/style.css": { file: "style.css", type: "text/css; charset=utf-8" },
};

const SECURITY_HEADERS: Record<string, string> = {
  "content-security-policy":
    "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; font-src 'self'; img-src 'self' data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "cache-control": "no-store",
};

class HttpError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** OpenCode session messages -> the small shape the chat panel renders. */
export function mapMessages(raw: unknown): ChatMessage[] {
  const list = Array.isArray(raw) ? raw : Array.isArray(asRecord(raw).data) ? (asRecord(raw).data as unknown[]) : [];
  const out: ChatMessage[] = [];
  for (const item of list) {
    const m = asRecord(item);
    if (m.type === "user") {
      const text = typeof m.text === "string" ? m.text : "";
      if (text.trim()) out.push({ role: "user", text, tools: [] });
    } else if (m.type === "assistant") {
      const texts: string[] = [];
      const tools: string[] = [];
      for (const part of Array.isArray(m.content) ? m.content : []) {
        const p = asRecord(part);
        if (p.type === "text" && typeof p.text === "string" && p.text.trim()) texts.push(p.text);
        else if (p.type === "tool" && typeof p.name === "string") tools.push(p.name);
      }
      if (texts.length || tools.length) out.push({ role: "assistant", text: texts.join("\n\n"), tools });
    }
  }
  return out.slice(-200);
}

function hostnameOf(hostHeader: string | undefined): string {
  if (!hostHeader) return "";
  try {
    return new URL(`http://${hostHeader}`).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function readJson(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new HttpError(413, "Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const parsed: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Expected a JSON object");
        resolve(parsed as Record<string, unknown>);
      } catch (err) {
        reject(new HttpError(400, err instanceof Error ? err.message : "Invalid JSON"));
      }
    });
    req.on("error", (err) => reject(err));
  });
}

/** Name a new conversation after its first message, so it can be told apart later. */
function titleFrom(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 59)}…` : flat;
}

function parseAnswer(raw: unknown): FormAnswer {
  const out: FormAnswer = {};
  for (const [key, value] of Object.entries(asRecord(raw))) {
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") out[key] = value;
    else if (Array.isArray(value) && value.every((x) => typeof x === "string")) out[key] = value as string[];
    else throw new HttpError(400, `Invalid answer for "${key}"`);
  }
  return out;
}

export async function startOfficeServer(backend: OfficeBackend, opts: ServerOptions): Promise<OfficeServer> {
  const store: OfficeStore = backend.store;
  const log = opts.log ?? (() => {});
  const files = new Map<string, { body: Buffer; type: string }>();
  for (const [route, spec] of Object.entries(STATIC)) {
    files.set(route, { body: readFileSync(join(opts.webDir, spec.file)), type: spec.type });
  }

  // Re-read whenever a page asks for the list, so a new skin shows up after a page reload.
  let skins: ReturnType<typeof loadSkins> = new Map();

  const bindHost = opts.host.toLowerCase();
  // With a wildcard bind the Host header is whatever address the visitor used, so the
  // loopback DNS-rebinding guard only applies when bound to a specific interface.
  const enforceHost = bindHost !== "0.0.0.0" && bindHost !== "::";
  const allowedHosts = new Set(["localhost", "127.0.0.1", "[::1]"]);
  if (enforceHost) allowedHosts.add(bindHost);

  // Folder names are only for the person at this computer, and there is no sign-in to tell who is asking.
  const mayBrowse = () => isLoopback(bindHost) && store.privacy !== "minimal";
  const NO_BROWSING = "Adding projects only works when the office is open on this computer and private mode is off";

  /** A project the page named, spelled the way the office knows it. Nothing named means the one on screen. */
  const projectIn = (directory: string | undefined): string | undefined => {
    if (!directory || directory === store.shownDirectory()) return store.shownDirectory();
    const known = store.projectAt(directory);
    if (!known) throw new RosterError("Unknown project");
    return known;
  };

  const sendJson = (res: ServerResponse, status: number, value: unknown) => {
    res.writeHead(status, { ...SECURITY_HEADERS, "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify(value));
  };

  let sends: number[] = [];
  const maySend = (res: ServerResponse, count = 1): boolean => {
    const now = Date.now();
    sends = sends.filter((at) => now - at < 60_000);
    if (sends.length + count > MAX_SENDS_PER_MIN) {
      sendJson(res, 429, { error: "Too many messages in a minute. Wait a moment and try again." });
      return false;
    }
    for (let i = 0; i < count; i++) sends.push(now);
    return true;
  };

  const clients = new Map<ServerResponse, ReturnType<typeof setInterval>>();
  let pendingPush: ReturnType<typeof setTimeout> | undefined;
  const broadcast = () => {
    if (pendingPush) return;
    pendingPush = setTimeout(() => {
      pendingPush = undefined;
      const frame = `event: state\ndata: ${JSON.stringify(store.snapshot())}\n\n`;
      for (const res of clients.keys()) {
        try {
          res.write(frame);
        } catch {
          // closed sockets are removed by their close handler
        }
      }
    }, 40);
  };
  const unsubscribe = store.subscribe(broadcast);

  const openEvents = (req: IncomingMessage, res: ServerResponse) => {
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
      "x-accel-buffering": "no",
    });
    res.write("retry: 1500\n\n");
    res.write(`event: state\ndata: ${JSON.stringify(store.snapshot())}\n\n`);
    const keep = setInterval(() => {
      try {
        // "Quiet" is the absence of events, so nothing would push it: resend state while someone is working.
        const snap = store.snapshot();
        const working = snap.staff.some((m) => m.activity === "busy" || m.activity === "retry");
        res.write(working ? `event: state\ndata: ${JSON.stringify(snap)}\n\n` : ": keepalive\n\n");
      } catch {
        // closed
      }
    }, 25_000);
    keep.unref();
    clients.set(res, keep);
    req.on("close", () => {
      clearInterval(keep);
      clients.delete(res);
    });
  };

  const handle = async (req: IncomingMessage, res: ServerResponse) => {
    if (enforceHost && !allowedHosts.has(hostnameOf(req.headers.host))) {
      sendJson(res, 421, { error: "Host not allowed" });
      return;
    }
    const url = new URL(req.url ?? "/", "http://localhost");
    const path = url.pathname;

    if (req.method === "GET" || req.method === "HEAD") {
      const file = files.get(path);
      if (file) {
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": file.type });
        res.end(req.method === "HEAD" ? undefined : file.body);
        return;
      }
      if (path === "/api/skins") {
        skins = new Map((opts.skinsDirs ?? []).toReversed().flatMap((dir) => [...loadSkins(dir, log)]));
        sendJson(res, 200, { skins: [...skins.values()].map((s) => s.skin) });
        return;
      }
      // The id is only ever looked up in the loaded set, never turned into a path.
      const atlas = /^\/skins\/([a-z0-9-]+)\.png$/.exec(path);
      if (atlas) {
        const found = skins.get(atlas[1]);
        if (!found) {
          sendJson(res, 404, { error: "Unknown skin" });
          return;
        }
        res.writeHead(200, { ...SECURITY_HEADERS, "content-type": "image/png" });
        res.end(req.method === "HEAD" ? undefined : found.atlas);
        return;
      }
      if (path === "/api/state") {
        sendJson(res, 200, store.snapshot());
        return;
      }
      if (path === "/api/employees") {
        // Only this route returns instructions; the live state never carries them.
        const directory = projectIn(url.searchParams.get("directory") ?? undefined);
        const [available, models] = await Promise.all([backend.availableAgents(directory).catch(() => []), backend.models().catch(() => [])]);
        const hidden = store.privacy === "minimal";
        sendJson(res, 200, {
          employees: backend.roster.team(directory).list().map((p) => ({ ...p, created: isCreated(p), instructions: hidden ? undefined : p.instructions })),
          available, models, hidden, desks: DESK_COUNT, limits: LIMITS,
        });
        return;
      }
      if (path === "/api/folders") {
        if (!mayBrowse()) {
          sendJson(res, 403, { error: NO_BROWSING });
          return;
        }
        sendJson(res, 200, listFolders(url.searchParams.get("path") ?? undefined));
        return;
      }
      if (path === "/api/team") {
        sendJson(res, 200, { round: store.teamView() ?? null });
        return;
      }
      if (path === "/api/feed") {
        sendJson(res, 200, { entries: store.feed() });
        return;
      }
      if (path === "/api/events") {
        openEvents(req, res);
        return;
      }
      if (path === "/api/conversations") {
        sendJson(res, 200, { conversations: store.conversations(url.searchParams.get("seat") ?? "") });
        return;
      }
      if (path === "/api/messages") {
        const sessionID = url.searchParams.get("sessionID") ?? "";
        if (!store.has(sessionID)) {
          sendJson(res, 404, { error: "Unknown session" });
          return;
        }
        const history = await backend.context(sessionID);
        store.noteHistory(sessionID, history);
        sendJson(res, 200, { sessionID, messages: mapMessages(history) });
        return;
      }
      sendJson(res, 404, { error: "Not found" });
      return;
    }

    if (req.method !== "POST") {
      sendJson(res, 405, { error: "Method not allowed" });
      return;
    }

    // State-changing requests must be JSON and, when a browser says where they come from,
    // come from the office itself (blocks cross-site form/fetch posts).
    const contentType = String(req.headers["content-type"] ?? "").toLowerCase();
    if (!contentType.startsWith("application/json")) {
      sendJson(res, 415, { error: "Content-Type must be application/json" });
      return;
    }
    if (enforceHost && req.headers.origin) {
      const originHost = hostnameOf(req.headers.origin.replace(/^https?:\/\//, ""));
      if (!allowedHosts.has(originHost)) {
        sendJson(res, 403, { error: "Origin not allowed" });
        return;
      }
    }

    const body = await readJson(req);

    // Which project the office shows. Without a directory it follows the latest activity.
    if (path === "/api/project") {
      const directory = asString(body.directory);
      if (directory && !store.hasProject(directory)) {
        sendJson(res, 400, { error: "Unknown project" });
        return;
      }
      await backend.showProject(directory);
      sendJson(res, 200, { ok: true });
      return;
    }

    // Add a folder to the switcher, or rearrange the list. Nothing on disk changes.
    if (path === "/api/projects") {
      const directory = asString(body.directory);
      const { action } = body;
      if (directory && action === "add") {
        if (!mayBrowse()) {
          sendJson(res, 403, { error: NO_BROWSING });
          return;
        }
        const folder = resolveFolder(directory);
        if (isOpenCodeServiceDir(folder)) throw new FolderError("This folder belongs to OpenCode itself, so it cannot be a project");
        await backend.addProject(folder);
      } else if (directory && (action === "pin" || action === "unpin" || action === "hide" || action === "unhide" || action === "remove" || action === "move")) {
        await backend.changeProject({ action, directory: projectIn(directory)!, ...(action === "move" ? { before: asString(body.before) } : {}) });
      } else {
        sendJson(res, 400, { error: "action (add, pin, unpin, move, hide, unhide or remove) and directory are required" });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    // Write what someone with this job specializes in. The user sees and can change it before anyone is hired.
    if (path === "/api/employees/draft") {
      const role = asString(body.role)?.trim();
      if (!role || role.length > LIMITS.role) {
        sendJson(res, 400, { error: `role is required (${LIMITS.role} characters max)` });
        return;
      }
      if (!maySend(res)) return;
      sendJson(res, 200, await backend.describe({ role, agent: asString(body.agent), model: body.model }));
      return;
    }

    if (path === "/api/employees") {
      const { action } = body;
      const id = asString(body.id);
      const employee = asRecord(body.employee);
      let change: StaffChange | undefined;
      if (action === "hire") change = { action, employee, agent: asString(body.agent), desk: body.desk };
      else if (id && action === "update") change = { action, id, employee };
      else if (id && (action === "move" || action === "back")) change = { action, id, desk: body.desk };
      else if (id && (action === "home" || action === "delete")) change = { action, id };
      if (!change) {
        sendJson(res, 400, { error: "action (hire, update, move, home, back or delete) and id are required" });
        return;
      }
      if (change.action === "delete" && body.confirm !== true) {
        sendJson(res, 400, { error: "Removing an employee for good needs confirm: true" });
        return;
      }
      sendJson(res, 200, { employee: await backend.changeStaff(change, projectIn(asString(body.directory))) });
      return;
    }

    if (path === "/api/chat") {
      const seatId = asString(body.seat);
      const text = asString(body.text)?.trim();
      if (!seatId || !text) {
        sendJson(res, 400, { error: "seat and text are required" });
        return;
      }
      if (text.length > MAX_TEXT) {
        sendJson(res, 400, { error: `Message is too long (${MAX_TEXT} characters max)` });
        return;
      }
      const seat: Snapshot["staff"][number] | undefined = store.snapshot().staff.find((m) => m.id === seatId);
      if (!seat) {
        sendJson(res, 400, { error: `Unknown seat: ${seatId}` });
        return;
      }
      const wanted = asString(body.sessionID);
      if (wanted && !store.conversations(seat.id).some((c) => c.sessionID === wanted)) {
        sendJson(res, 409, { error: `This conversation with ${seat.name} is not available any more` });
        return;
      }
      if (!maySend(res)) return;
      let sessionID = body.fresh === true ? undefined : wanted ?? seat.sessionID;
      if (!sessionID) {
        const created = await backend.createSession(seat.id, titleFrom(text));
        sessionID = created.id;
      }
      await backend.prompt(sessionID, text);
      sendJson(res, 200, { sessionID });
      return;
    }

    // Pass work from one session to a specialist. Only ever on an explicit, confirmed click.
    if (path === "/api/handoff") {
      const from = asString(body.from);
      const target = store.staffOf(from && store.locationOf(from)).find((m) => m.id === body.to);
      const text = asString(body.text)?.trim();
      const delivery = body.delivery;
      if (body.confirm !== true) {
        sendJson(res, 400, { error: "Sending work to another specialist needs confirm: true" });
        return;
      }
      if (!from || !store.has(from)) {
        sendJson(res, 400, { error: "Unknown source session" });
        return;
      }
      if (!target || !text || (delivery !== undefined && delivery !== "queue" && delivery !== "steer")) {
        sendJson(res, 400, { error: "to and text are required; delivery is queue or steer" });
        return;
      }
      if (store.seatOf(from) === target.id) {
        sendJson(res, 400, { error: `This already comes from ${target.name}` });
        return;
      }
      if (text.length > MAX_TEXT) {
        sendJson(res, 400, { error: `Message is too long (${MAX_TEXT} characters max)` });
        return;
      }
      if (!maySend(res)) return;
      // Stay in the project the report came from, whichever floor is showing.
      const directory = store.locationOf(from);
      const active = store.activeSession(target.id, directory);
      const busy = active?.activity === "busy" || active?.activity === "retry";
      const sessionID = active?.id ?? (await backend.createSession(target.id, `${target.name} — ${target.role}`, directory)).id;
      const inboxID = await backend.prompt(sessionID, text, busy ? (delivery ?? "queue") : undefined); // an idle agent just starts
      store.addHandoff(from, sessionID, target.id, inboxID);
      sendJson(res, 200, { sessionID });
      return;
    }

    // Ask several specialists the same thing, each in a new conversation unless told to continue. Only on a confirmed click.
    if (path === "/api/team") {
      const text = asString(body.text)?.trim();
      const seats = [...new Set(Array.isArray(body.seats) ? body.seats : [])];
      const members = store.staff.filter((m) => seats.includes(m.id));
      if (body.confirm !== true) {
        sendJson(res, 400, { error: "Asking several specialists needs confirm: true" });
        return;
      }
      if (!text || !members.length || members.length !== seats.length) {
        sendJson(res, 400, { error: "text and seats (specialist ids) are required" });
        return;
      }
      if (text.length > MAX_TEXT) {
        sendJson(res, 400, { error: `Message is too long (${MAX_TEXT} characters max)` });
        return;
      }
      if (!maySend(res, members.length)) return;
      const directory = store.shownDirectory(); // creating a session can move the focus: decide once
      const round = store.openTeam(members.map((m) => m.id), text, directory);
      await Promise.all(members.map(async (m) => {
        try {
          const active = body.continue === true ? store.activeSession(m.id, directory) : undefined;
          const busy = active?.activity === "busy" || active?.activity === "retry";
          const sessionID = active?.id ?? (await backend.createSession(m.id, titleFrom(text), directory)).id;
          store.teamSent(round, m.id, sessionID, await backend.prompt(sessionID, text, busy ? "queue" : undefined));
        } catch (err) {
          log(`could not ask ${m.id}: ${err instanceof Error ? err.message : String(err)}`);
          store.teamSent(round, m.id);
        }
      }));
      sendJson(res, 200, { id: round });
      return;
    }

    if (path === "/api/control") {
      const action = asString(body.action);
      const sessionID = asString(body.sessionID);
      if (!sessionID || !store.has(sessionID)) {
        sendJson(res, 400, { error: "Unknown session" });
        return;
      }
      switch (action) {
        case "interrupt":
          await backend.interrupt(sessionID);
          break;
        case "compact":
          if (store.get(sessionID)?.compacting) {
            sendJson(res, 409, { error: "This conversation is already being summarized." });
            return;
          }
          await backend.compact(sessionID);
          break;
        case "permission": {
          const requestID = asString(body.requestID);
          const decision = body.decision;
          if (!requestID || (decision !== "once" && decision !== "always" && decision !== "reject")) {
            sendJson(res, 400, { error: "requestID and decision (once|always|reject) are required" });
            return;
          }
          if (!store.get(sessionID)?.permissions.some((p) => p.requestID === requestID)) {
            sendJson(res, 409, { error: "This request is no longer waiting. It may have been answered elsewhere." });
            return;
          }
          await backend.permissionReply(sessionID, requestID, decision as Decision);
          break;
        }
        case "form": {
          const formID = asString(body.formID);
          if (!formID) {
            sendJson(res, 400, { error: "formID is required" });
            return;
          }
          const answer = parseAnswer(body.answer);
          if (!store.get(sessionID)?.forms.some((f) => f.id === formID)) {
            sendJson(res, 409, { error: "This question is no longer waiting. It may have been answered elsewhere." });
            return;
          }
          await backend.formReply(sessionID, formID, answer);
          break;
        }
        case "form-cancel": {
          const formID = asString(body.formID);
          if (!formID) {
            sendJson(res, 400, { error: "formID is required" });
            return;
          }
          if (!store.get(sessionID)?.forms.some((f) => f.id === formID)) {
            sendJson(res, 409, { error: "This question is no longer waiting. It may have been answered elsewhere." });
            return;
          }
          await backend.formCancel(sessionID, formID);
          break;
        }
        default:
          sendJson(res, 400, { error: "Unknown control action" });
          return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  };

  const server: Server = createServer((req, res) => {
    handle(req, res).catch((err: unknown) => {
      const refused = err instanceof RosterError || err instanceof FolderError;
      const status = err instanceof HttpError ? err.status : refused ? 400 : 502;
      const message = err instanceof Error ? err.message : String(err);
      if (!(err instanceof HttpError) && !refused) log(`${req.method} ${req.url} failed: ${message}`);
      if (!res.headersSent) sendJson(res, status, { error: message });
      else res.end();
    });
  });

  try {
    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        resolve();
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen(opts.port, opts.host);
    });
  } catch (err) {
    unsubscribe();
    if (pendingPush) clearTimeout(pendingPush);
    throw err;
  }
  server.on("error", (err) => log(`server error: ${err.message}`));

  const address = server.address();
  const port = typeof address === "object" && address ? address.port : opts.port;
  const shownHost = opts.host === "0.0.0.0" || opts.host === "::" ? "127.0.0.1" : opts.host;

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    unsubscribe();
    if (pendingPush) {
      clearTimeout(pendingPush);
      pendingPush = undefined;
    }
    for (const [res, keep] of clients) {
      clearInterval(keep);
      try {
        res.end();
      } catch {
        // already gone
      }
    }
    clients.clear();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  };

  return { url: `http://${shownHost}:${port}`, port, close };
}
