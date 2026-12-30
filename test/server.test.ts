import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { join } from "node:path";
import { createMockHost, type MockHost } from "../scripts/mock-ctx.ts";
import { OfficeHost } from "../src/host.ts";
import { startOfficeServer, type OfficeServer } from "../src/server.ts";
import { DEMO_TEAM } from "../scripts/demo-team.ts";
import type { OfficeStore } from "../src/store.ts";

const WEB_DIR = join(import.meta.dirname, "..", "web");

interface Boot {
  host: MockHost;
  office: OfficeHost;
  store: OfficeStore;
  server: OfficeServer;
  base: URL;
}

interface Reply {
  status: number;
  headers: http.IncomingHttpHeaders;
  text: string;
}

function request(base: URL, path: string, opts: { method?: string; headers?: Record<string, string>; body?: string } = {}): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = http.request(new URL(path, base), { method: opts.method ?? "GET", headers: opts.headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on("data", (c: Buffer) => chunks.push(c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

const parse = (r: Reply) => JSON.parse(r.text);

function post(base: URL, path: string, body: unknown, headers: Record<string, string> = {}): Promise<Reply> {
  return request(base, path, {
    method: "POST",
    headers: { "content-type": "application/json", origin: base.origin, ...headers },
    body: JSON.stringify(body),
  });
}

async function waitFor(check: () => boolean, ms = 1500): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

async function boot(t: TestContext): Promise<Boot> {
  const host = createMockHost({ directory: "/demo/project" });
  const office = new OfficeHost(DEMO_TEAM);
  const detach = await office.addLocation(host.ctx);
  const server = await startOfficeServer(office, { port: 0, host: "127.0.0.1", webDir: WEB_DIR });
  t.after(async () => {
    host.stop();
    detach();
    await server.close();
  });
  return { host, office, store: office.store, server, base: new URL(server.url) };
}

test("serves the office UI, its assets and the initial state", async (t) => {
  const { base } = await boot(t);
  const home = await request(base, "/");
  assert.equal(home.status, 200);
  assert.match(home.text, /Workstead/);
  assert.match(String(home.headers["content-security-policy"]), /default-src 'none'/);
  assert.equal((await request(base, "/app.js")).status, 200);
  assert.equal((await request(base, "/style.css")).status, 200);

  const state = parse(await request(base, "/api/state"));
  assert.equal(state.directory, "/demo/project");
  assert.deepEqual(state.staff.map((m: any) => m.id), DEMO_TEAM.map((m) => m.id));
  assert.equal((await request(base, "/api/nope")).status, 404);
});

test("chat creates one session per seat on first message and reuses it", async (t) => {
  const { base, host } = await boot(t);
  const first = await post(base, "/api/chat", { seat: "docs", text: "Write the README" });
  assert.equal(first.status, 200);
  const { sessionID } = parse(first);
  assert.equal(host.calls.created.length, 1);
  assert.equal(host.calls.created[0].agent, "docs");
  assert.deepEqual(host.calls.prompts[0], { sessionID, text: "Write the README" });

  const second = await post(base, "/api/chat", { seat: "docs", text: "Add the config snippet" });
  assert.equal(second.status, 200);
  assert.equal(parse(second).sessionID, sessionID);
  assert.equal(host.calls.created.length, 1);
  assert.equal(host.calls.prompts[1].sessionID, sessionID);
  assert.equal(host.calls.prompts.length, 2);
});

test("rejects bad chat input, wrong content type, foreign origin and foreign host", async (t) => {
  const { base, host } = await boot(t);
  assert.equal((await post(base, "/api/chat", { seat: "docs" })).status, 400);
  assert.equal((await post(base, "/api/chat", { seat: "ceo", text: "hi" })).status, 400);
  assert.equal((await post(base, "/api/chat", { seat: "docs", text: "   " })).status, 400);
  assert.equal((await post(base, "/api/chat", { seat: "docs", text: "x".repeat(20_001) })).status, 400);
  assert.equal((await request(base, "/api/chat", { method: "POST", headers: { "content-type": "text/plain", origin: base.origin }, body: "{}" })).status, 415);
  assert.equal((await post(base, "/api/chat", { seat: "docs", text: "hi" }, { origin: "https://evil.example" })).status, 403);
  assert.equal((await request(base, "/api/state", { headers: { host: "evil.example:4780" } })).status, 421);
  assert.equal(host.calls.prompts.length, 0);
});

test("approvals, questions and stop round-trip through /api/control", async (t) => {
  const { base, host, store } = await boot(t);
  const { sessionID } = parse(await post(base, "/api/chat", { seat: "ops", text: "Install deps" }));

  host.emit({ type: "permission.asked", data: { id: "perm_1", sessionID, action: "bash", resources: ["npm install"], message: "Run it?" } });
  await waitFor(() => Boolean(store.snapshot().staff.find((m) => m.id === "ops")?.permission));
  const state = parse(await request(base, "/api/state"));
  assert.equal(state.staff.find((m: any) => m.id === "ops").permission.requestID, "perm_1");

  assert.equal((await post(base, "/api/control", { action: "permission", sessionID, requestID: "perm_1", decision: "maybe" })).status, 400);
  const allow = await post(base, "/api/control", { action: "permission", sessionID, requestID: "perm_1", decision: "once" });
  assert.equal(allow.status, 200);
  assert.equal(host.calls.permissions[0].decision, "once");
  await waitFor(() => !store.snapshot().staff.find((m) => m.id === "ops")?.permission);

  host.emit({
    type: "form.created",
    data: { form: { id: "form_1", sessionID, title: "Scope?", fields: [{ key: "scope", type: "string", title: "Scope", required: true }] } },
  });
  await waitFor(() => Boolean(store.snapshot().staff.find((m) => m.id === "ops")?.form));
  assert.equal((await post(base, "/api/control", { action: "form", sessionID, formID: "form_1", answer: { scope: { nested: true } } })).status, 400);
  const reply = await post(base, "/api/control", { action: "form", sessionID, formID: "form_1", answer: { scope: "official docs" } });
  assert.equal(reply.status, 200);
  assert.deepEqual(host.calls.formReplies[0].answer, { scope: "official docs" });

  assert.equal((await post(base, "/api/control", { action: "interrupt", sessionID: "ses_nope" })).status, 400);
  assert.equal((await post(base, "/api/control", { action: "interrupt", sessionID })).status, 200);
  assert.deepEqual(host.calls.interrupts, [sessionID]);
});

test("messages endpoint maps session context and SSE opens with the current state", async (t) => {
  const { base, host } = await boot(t);
  const { sessionID } = parse(await post(base, "/api/chat", { seat: "qa", text: "Check the form" }));
  host.append(sessionID, { role: "assistant", text: "All good.", tools: ["bash"] });

  const msgs = parse(await request(base, `/api/messages?sessionID=${sessionID}`));
  assert.deepEqual(msgs.messages, [
    { role: "user", text: "Check the form", tools: [] },
    { role: "assistant", text: "All good.", tools: ["bash"] },
  ]);
  assert.equal((await request(base, "/api/messages?sessionID=nope")).status, 404);

  const sse = await new Promise<string>((resolve, reject) => {
    const req = http.get(new URL("/api/events", base), (res) => {
      let buf = "";
      res.setEncoding("utf8");
      res.on("data", (chunk: string) => {
        buf += chunk;
        if (buf.includes("event: state") && buf.includes("\n\n")) {
          req.destroy();
          resolve(buf);
        }
      });
    });
    req.on("error", (err: NodeJS.ErrnoException) => {
      if (err.code !== "ECONNRESET") reject(err);
    });
    setTimeout(() => reject(new Error("SSE timeout")), 2000).unref();
  });
  assert.match(sse, /event: state\ndata: \{/);
  const pushed = JSON.parse(sse.slice(sse.indexOf("data: ") + 6, sse.indexOf("\n\n", sse.indexOf("data: "))));
  assert.equal(pushed.staff.length, DEMO_TEAM.length);
});

test("a handoff needs confirmation, reaches the right specialist and is tracked to the end", async (t) => {
  const { base, host, store } = await boot(t);
  const from = parse(await post(base, "/api/chat", { seat: "researcher", text: "Look into it" })).sessionID;
  const send = (body: object) => post(base, "/api/handoff", { from, to: "ops", text: "Report from Mira", confirm: true, ...body });

  for (const bad of [{ confirm: undefined }, { confirm: "true" }, { from: "ses_nope" }, { to: "ceo" }, { to: "researcher" }, { text: " " }, { delivery: "now" }, { text: "x".repeat(20_001) }]) {
    assert.equal((await send(bad)).status, 400, JSON.stringify(bad).slice(0, 60));
  }
  assert.equal(host.calls.prompts.length, 1);

  const sent = await send({});
  assert.equal(sent.status, 200);
  const to = parse(sent).sessionID;
  assert.equal(host.agentOf(to), "ops");
  assert.deepEqual(host.calls.prompts[1], { sessionID: to, text: "Report from Mira" });
  const status = () => store.snapshot().handoffs[0].status;
  assert.equal(status(), "sent");
  assert.equal(JSON.stringify(store.snapshot().handoffs).includes("Report from Mira"), false);

  host.emit({ type: "session.execution.started", data: { sessionID: to } });
  host.emit({ type: "session.execution.succeeded", data: { sessionID: to } });
  await waitFor(() => store.get(to)!.outcome === "succeeded");
  assert.equal(status(), "sent", "a run that ends before the message is picked up must not count");

  const inboxID = store["handoffs"][0].inboxID;
  host.emit({ type: "session.inbox.delivered", data: { sessionID: to, inboxID } });
  host.emit({ type: "session.execution.started", data: { sessionID: to } });
  await waitFor(() => status() === "working");
  host.emit({ type: "permission.asked", data: { id: "p1", sessionID: to, action: "shell", resources: [] } });
  await waitFor(() => status() === "waiting");
  assert.equal((await send({ delivery: "steer" })).status, 200);
  assert.equal((await send({})).status, 200);
  assert.deepEqual(host.calls.prompts.slice(2).map((p) => p.delivery), ["steer", "queue"]);
  host.emit({ type: "session.execution.succeeded", data: { sessionID: to } });
  await waitFor(() => store.snapshot().handoffs[2].status === "done");
  assert.deepEqual(store.snapshot().handoffs.map((h) => h.status), ["sent", "sent", "done"]);
});

test("answers for a request that is not waiting on that session are refused", async (t) => {
  const { base, host, store } = await boot(t);
  const a = parse(await post(base, "/api/chat", { seat: "ops", text: "a" })).sessionID;
  const b = parse(await post(base, "/api/chat", { seat: "qa", text: "b" })).sessionID;
  host.emit({ type: "permission.asked", data: { id: "p1", sessionID: a, action: "shell", resources: [] } });
  await waitFor(() => store.snapshot().attention.length === 1);
  assert.equal((await post(base, "/api/control", { action: "permission", sessionID: b, requestID: "p1", decision: "once" })).status, 409);
  assert.equal((await post(base, "/api/control", { action: "form", sessionID: a, formID: "f1", answer: {} })).status, 409);
  assert.equal((await post(base, "/api/control", { action: "form-cancel", sessionID: a, formID: "f1" })).status, 409);
  assert.equal(host.calls.permissions.length, 0);
});

test("messages are rate limited", async (t) => {
  const { base, host } = await boot(t);
  for (let i = 0; i < 30; i++) assert.equal((await post(base, "/api/chat", { seat: "docs", text: "hi" })).status, 200);
  assert.equal((await post(base, "/api/chat", { seat: "docs", text: "hi" })).status, 429);
  assert.equal(host.calls.prompts.length, 30);
});

test("the activity feed is served on request and stays out of the live state", async (t) => {
  const { base, store } = await boot(t);
  store.apply({ type: "session.created", data: { sessionID: "f1", agent: "qa", title: "Check it" } }, "/demo/project");
  store.apply({ type: "session.execution.started", data: { sessionID: "f1" } });
  store.apply({ type: "session.execution.succeeded", data: { sessionID: "f1" } });
  const { entries } = parse(await request(base, "/api/feed"));
  assert.deepEqual([entries[0].name, entries[0].status, entries[0].seat], ["Sana", "done", "qa"]);
  const state = parse(await request(base, "/api/state"));
  assert.equal(typeof state.feedRev, "number");
  assert.equal("entries" in state, false);
  assert.equal((await request(base, "/feed.js")).status, 200);
});
