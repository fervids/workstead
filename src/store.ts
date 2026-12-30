// Pure office state: OpenCode events + session list in, desk snapshot out.
// Nothing here touches the network or the host, so it is cheap to test.

import type { SessionInfoLite } from "./context.ts";
import { Feed, type FeedKind, type FeedStatus } from "./feed.ts";
import type { EmployeeModel, Look, ProjectPrefs } from "./roster.ts";
import type { StaffMember } from "./staff.ts";
import { asNumber, asRecord, asString, dirKey } from "./util.ts";

export type Activity = "idle" | "busy" | "retry" | "error";
export type Privacy = "full" | "minimal";
export type Outcome = "succeeded" | "failed" | "interrupted";

/** A busy session with no observed event for this long is flagged as quiet (not proven stuck). */
export const QUIET_MS = 5 * 60_000;
/** An approval granted within this time of being asked was not answered by a person. */
export const AUTO_REPLY_MS = 250;
const HANDOFF_CAP = 50;
const HANDOFF_SHOWN = 10;
const DELIVERED_CAP = 100;
const STATUS_MAX = 160;
const BUBBLE_MAX = 200;
const CONVERSATIONS_SHOWN = 50;

export interface TokenInfo {
  input?: number;
  output?: number;
  total?: number;
}

/** Everything a specialist's conversations in one project have used, helpers included. */
export interface UsageTotal {
  conversations: number;
  /** new input plus output; text the provider had cached is not counted */
  tokens: number;
  /** USD as OpenCode reports it: 0 for plans that do not charge per token */
  cost: number;
}

/** How full the current conversation is. */
export interface ContextView {
  used: number;
  limit?: number;
}

export interface AttentionItem {
  kind: "permission" | "form" | "quiet";
  sessionID: string;
  /** desk that can show this ask; missing when the agent has no desk or works in another project */
  seat?: string;
  id?: string;
  label: string;
  since: number;
  /** where the ask came from when it is not the desk's own session (helper, second session, other project) */
  origin?: string;
  permission?: PendingPermission;
  form?: PendingForm;
}

/** OpenCode answered an approval faster than a person could have (its auto-accept setting is on). */
export interface AutoApproval {
  count: number;
  at: number;
  label: string;
}

export type HandoffStatus = "sent" | "working" | "done" | "failed" | "stopped";

/** One specialist's part of a question asked to several at once. */
interface TeamMember {
  seat: string;
  /** session that got the question; missing until it has been sent */
  to?: string;
  inboxID?: string;
  status: HandoffStatus;
  /** the session's textCount when it picked the question up, so older text is never taken for the answer */
  textsBefore: number;
  answer?: string;
}

interface TeamRound {
  id: string;
  at: number;
  question: string;
  /** project it was asked in */
  directory?: string;
  members: TeamMember[];
}

/** The latest question to the team with its answers. Fetched on demand: only `teamRev` is in the live state. */
export interface TeamView {
  id: string;
  at: number;
  question: string;
  directory?: string;
  members: { seat: string; name: string; role: string; sessionID?: string; status: HandoffStatus | "waiting"; answer?: string }[];
}

/** A report the user passed from one session to a specialist. Never holds the text itself. */
interface Handoff {
  id: string;
  from: string;
  fromSeat?: string;
  fromName: string;
  to: string;
  toSeat: string;
  inboxID?: string;
  at: number;
  status: HandoffStatus;
}

export interface HandoffView {
  id: string;
  fromSeat?: string;
  fromName: string;
  toSeat: string;
  at: number;
  /** "waiting" is a working handoff whose agent needs the user */
  status: HandoffStatus | "waiting";
}

export interface PendingPermission {
  requestID: string;
  action: string;
  resources: string[];
  message?: string;
  since: number;
  /** host clock when it was asked (absent for asks restored on load) */
  askedAt?: number;
}

export interface FormFieldLite {
  key: string;
  type: string;
  title?: string;
  description?: string;
  required?: boolean;
  placeholder?: string;
  default?: string | number | boolean | string[];
  options?: { value: string; label: string; description?: string }[];
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  minItems?: number;
  maxItems?: number;
}

export interface PendingForm {
  id: string;
  title: string;
  fields: FormFieldLite[];
  since: number;
}

export interface SessionState {
  id: string;
  parentID?: string;
  agent?: string;
  /** project directory this session belongs to */
  location?: string;
  title?: string;
  description?: string;
  activity: Activity;
  statusText?: string;
  /** last completed assistant text (or the latest after interruption) */
  text: string;
  /** how many texts this session has completed since it was first seen */
  textCount: number;
  /** text being streamed right now */
  streaming?: string;
  tool?: string;
  /** unanswered asks, oldest first; one session can raise several at once */
  permissions: PendingPermission[];
  forms: PendingForm[];
  cost?: number;
  tokens?: TokenInfo;
  model?: string;
  /** tokens the model read and wrote in its last step: the size of the conversation now */
  contextUsed?: number;
  /** OpenCode is replacing the history with a summary */
  compacting?: boolean;
  outcome?: Outcome;
  archived?: boolean;
  queued: number;
  createdAt: number;
  updatedAt: number;
  /** timestamp of the last observed event for this session (never advanced by timer flushes) */
  lastActivityAt: number;
}

export interface HelperView {
  id: string;
  title?: string;
  agent?: string;
  description?: string;
  activity: Activity;
  tool?: string;
}

/** Someone with a desk. */
export interface SeatedMember extends StaffMember {
  desk?: number;
  look?: Look;
  /** created in the office, so the office also holds their instructions */
  created?: boolean;
  /** the model they were given; missing when OpenCode decides */
  model?: EmployeeModel;
}

/** One project in the switcher. */
export interface ProjectView {
  directory: string;
  name: string;
  /** specialists and other agents at work there right now */
  working: number;
  waiting: number;
  updatedAt: number;
  /** kept at the top of the list */
  onTop: boolean;
  /** the user does not want to see it; approvals from there still show up */
  hidden: boolean;
}

export interface SeatView extends SeatedMember {
  sessionID?: string;
  activity: Activity;
  bubble: string;
  streaming: boolean;
  tool?: string;
  permission?: PendingPermission;
  form?: PendingForm;
  helpers: HelperView[];
  sessions: number;
  /** busy/retry with no observed activity for QUIET_MS */
  quiet: boolean;
  waitingSince?: number;
  cost?: number;
  tokens?: TokenInfo;
  /** provider/model their conversation last used */
  usedModel?: string;
  usage?: UsageTotal;
  context?: ContextView;
  compacting: boolean;
}

/** One conversation with a specialist, live enough to show it in the chat while the desk is on another one. */
export interface ConversationView {
  sessionID: string;
  title?: string;
  updatedAt: number;
  activity: Activity;
  /** an approval or question in it is waiting for the user */
  waiting: boolean;
  bubble: string;
  streaming: boolean;
  tool?: string;
  usedModel?: string;
  cost?: number;
  context?: ContextView;
  compacting: boolean;
}

export interface OtherView {
  id: string;
  agent?: string;
  title?: string;
  activity: Activity;
}

/** One row of the activity feed, ready to show. */
export interface FeedView {
  id: number;
  kind: FeedKind;
  /** "ended" is a run that went idle without the host saying how it finished */
  status: FeedStatus | "ended";
  at: number;
  durationMs?: number;
  /** desk to open; missing when the agent has no desk or works in another project */
  seat?: string;
  name: string;
  /** agent id of the helper it happened in */
  helper?: string;
  toSeat?: string;
  toName?: string;
  action?: string;
  title?: string;
  project?: string;
}

export interface Snapshot {
  now: number;
  version: number;
  directory?: string;
  /** every project the office knows, by name */
  projects: ProjectView[];
  /** true when the user chose the project; otherwise the office follows the latest activity */
  pinned: boolean;
  staff: SeatView[];
  /** employees without a desk */
  bench: { id: string; name: string; role: string; look?: Look }[];
  others: OtherView[];
  /** needs-you queue: permissions and forms oldest first, then quiet busy sessions */
  attention: AttentionItem[];
  autoApproved?: AutoApproval;
  /** reports passed between specialists on this floor, newest first */
  handoffs: HandoffView[];
  /** changes whenever GET /api/feed has something new */
  feedRev: number;
  /** changes whenever GET /api/team has something new; 0 when nothing was asked */
  teamRev: number;
  /** used in this project by agents without a desk */
  otherUsage?: UsageTotal;
  privacy: Privacy;
}

// An error only matters while it is the latest thing that happened: a newer conversation takes the desk over.
const RANK: Record<Activity, number> = { busy: 2, retry: 1, error: 0, idle: 0 };

function errorText(err: unknown): string {
  const r = asRecord(err);
  return asString(r.message) ?? asString(r.type) ?? (typeof err === "string" && err ? err : "failed");
}

function formLite(raw: unknown, since: number): PendingForm | undefined {
  const f = asRecord(raw);
  const id = asString(f.id);
  if (!id) return undefined;
  const fields: FormFieldLite[] = Array.isArray(f.fields)
    ? f.fields.map((x: unknown): FormFieldLite => {
        const r = asRecord(x);
        return {
          key: String(r.key ?? ""),
          type: String(r.type ?? "string"),
          title: asString(r.title),
          description: asString(r.description),
          required: r.required === true,
          placeholder: asString(r.placeholder),
          default: typeof r.default === "string" || typeof r.default === "number" || typeof r.default === "boolean" || Array.isArray(r.default) ? r.default : undefined,
          options: Array.isArray(r.options)
            ? r.options.map((o: unknown) => {
                const or = asRecord(o);
                return { value: String(or.value ?? ""), label: String(or.label ?? or.value ?? ""), description: asString(or.description) };
              })
            : undefined,
          minLength: asNumber(r.minLength),
          maxLength: asNumber(r.maxLength),
          minimum: asNumber(r.minimum),
          maximum: asNumber(r.maximum),
          minItems: asNumber(r.minItems),
          maxItems: asNumber(r.maxItems),
        };
      })
    : [];
  return { id, title: asString(f.title) ?? "Question", fields, since };
}

function capText(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

function permissionText(p: PendingPermission, privacy: Privacy): string {
  const target = privacy === "full" ? p.resources[0] : undefined;
  return `Needs approval: ${p.action}${target ? ` (${target})` : ""}`;
}

/** Last folder of a Windows or POSIX path. */
function folderName(directory: string): string {
  return directory.split(/[\\/]/).filter(Boolean).at(-1) ?? directory;
}

function bubbleOf(s: SessionState, privacy: Privacy): string {
  if (privacy === "minimal") {
    if (s.activity === "error") return "Failed";
    if (s.activity === "retry") return "Retrying…";
    if (s.activity === "busy") return s.tool ? `Working with ${s.tool}…` : "Working…";
    return "";
  }
  if (s.activity === "error") return `Failed: ${s.statusText ?? "something went wrong"}`;
  if (s.activity === "retry") return s.statusText ? `Retrying: ${s.statusText}` : "Retrying…";
  const live = s.streaming && s.streaming.trim() ? s.streaming : s.text;
  if (s.activity === "busy") return s.tool ? `Working with ${s.tool}…` : live || "Working…";
  return live;
}

function tokensOf(raw: unknown): TokenInfo | undefined {
  const t = asRecord(raw);
  const input = asNumber(t.input);
  const output = asNumber(t.output);
  if (input === undefined && output === undefined) return undefined;
  return { input, output, total: (input ?? 0) + (output ?? 0) };
}

/** Tokens one model step read and wrote, cached ones included. */
function stepSize(raw: unknown): number | undefined {
  const t = asRecord(raw);
  const cache = asRecord(t.cache);
  const size = [t.input, t.output, cache.read, cache.write].reduce<number>((sum, x) => sum + (asNumber(x) ?? 0), 0);
  return size > 0 ? size : undefined;
}

function totalOf(sessions: SessionState[]): UsageTotal {
  const total: UsageTotal = { conversations: 0, tokens: 0, cost: 0 };
  for (const s of sessions) {
    if (!s.parentID) total.conversations++;
    total.tokens += s.tokens?.total ?? 0;
    total.cost += s.cost ?? 0;
  }
  return total;
}

function modelLabel(raw: unknown): string | undefined {
  const m = asRecord(raw);
  const id = asString(m.id);
  const provider = asString(m.providerID);
  if (!id) return undefined;
  return provider ? `${provider}/${id}` : id;
}

export interface ProjectTeam {
  /** everyone with a desk */
  staff: readonly SeatedMember[];
  bench: Snapshot["bench"];
}

export class OfficeStore {
  /** who works in a project */
  private teamOf: (directory?: string) => ProjectTeam;
  /** dirKeys, as the user arranged the list */
  private order: string[] = [];
  private onTop = new Set<string>();
  private hidden = new Set<string>();
  private removed = new Set<string>();
  /** project chosen by the user; wins over the latest activity */
  private pin?: string;
  /** projects known to OpenCode, also when none of their sessions are loaded: directory -> last use */
  private readonly known = new Map<string, number>();
  directory?: string;
  /** "minimal" hides free text (bubbles, titles, paths, costs) while keeping state booleans for remote viewing. */
  privacy: Privacy = "full";
  private readonly sessions = new Map<string, SessionState>();
  private readonly listeners = new Set<() => void>();
  private rev = 0;
  private lastAt = 0;
  private handoffs: Handoff[] = [];
  private readonly history = new Feed();
  private team?: TeamRound;
  private teamRev = 0;
  /** context size per "provider/model" */
  private limits = new Map<string, number>();
  /** Inbox ids seen as delivered: the event can arrive before prompt() has returned the id. */
  private readonly delivered = new Set<string>();
  private auto?: { count: number; at: number; sessionID: string; action: string };

  constructor(staff: readonly SeatedMember[]) {
    this.teamOf = () => ({ staff, bench: [] });
  }

  /** Everyone with a desk in the project on screen. */
  get staff(): readonly SeatedMember[] {
    return this.staffOf(this.shownDirectory());
  }

  staffOf(directory: string | undefined): readonly SeatedMember[] {
    return this.teamOf(directory).staff;
  }

  /** Someone was hired, moved, renamed or sent home. */
  setTeams(teamOf: (directory?: string) => ProjectTeam): void {
    this.teamOf = teamOf;
    this.history.rev++; // the feed shows names
    if (this.team) this.teamRev++;
    this.changed();
  }

  /** Show one project, or follow the latest activity again. */
  setPin(directory: string | undefined): void {
    this.pin = directory;
    this.changed();
  }

  addProject(directory: string, usedAt = 0): void {
    this.known.set(directory, Math.max(usedAt, this.known.get(directory) ?? 0));
    this.changed();
  }

  /** The user pinned, moved, hid or removed a project. */
  setPrefs(prefs: ProjectPrefs): void {
    this.order = prefs.order.map(dirKey);
    this.onTop = new Set(prefs.onTop.map(dirKey));
    this.hidden = new Set(prefs.hidden.map(dirKey));
    this.removed = new Set(prefs.removed.map(dirKey));
    this.history.rev++; // the feed leaves hidden projects out
    this.changed();
  }

  private isListed(directory: string): boolean {
    const key = dirKey(directory);
    return !this.hidden.has(key) && !this.removed.has(key);
  }

  /** Every project except removed ones, in the order the user sees them. */
  projects(): ProjectView[] {
    const list = new Map<string, ProjectView>();
    const at = (directory: string) => {
      const key = dirKey(directory);
      let p = list.get(key);
      if (!p) list.set(key, p = { directory, name: folderName(directory), working: 0, waiting: 0, updatedAt: 0, onTop: this.onTop.has(key), hidden: this.hidden.has(key) });
      return p;
    };
    for (const [directory, usedAt] of this.known) at(directory).updatedAt = usedAt;
    for (const s of this.sessions.values()) {
      if (!s.location) continue;
      const p = at(s.location);
      p.updatedAt = Math.max(p.updatedAt, s.updatedAt);
      if (s.archived || this.rootOf(s).archived) continue;
      if (!s.parentID && (s.activity === "busy" || s.activity === "retry")) p.working++;
      p.waiting += s.permissions.length + s.forms.length;
    }
    const place = (p: ProjectView) => {
      const at = this.order.indexOf(dirKey(p.directory));
      return at < 0 ? this.order.length : at;
    };
    return [...list.entries()].filter(([key]) => !this.removed.has(key)).map(([, p]) => p)
      .sort((a, b) => Number(b.onTop) - Number(a.onTop) || place(a) - place(b) || a.name.localeCompare(b.name) || a.directory.localeCompare(b.directory));
  }

  hasProject(directory: string): boolean {
    return this.projects().some((p) => p.directory === directory);
  }

  /** The project a folder belongs to, spelled the way the office knows it. */
  projectAt(directory: string): string | undefined {
    return this.projects().find((p) => dirKey(p.directory) === dirKey(directory))?.directory;
  }

  /** Strictly increasing millisecond clock so "most recent" stays deterministic within one tick. */
  private now(): number {
    this.lastAt = Math.max(Date.now(), this.lastAt + 1);
    return this.lastAt;
  }

  subscribe(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  get(sessionID: string): SessionState | undefined {
    return this.sessions.get(sessionID);
  }

  has(sessionID: string): boolean {
    return this.sessions.has(sessionID);
  }

  private changed(): void {
    this.rev++;
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // a broken listener must not break the reducer
      }
    }
  }

  /** Add or merge a session (from session.list seeding, session.create, or session.created events). */
  upsert(info: SessionInfoLite, location?: string): SessionState {
    const now = this.now();
    let s = this.sessions.get(info.id);
    if (!s) {
      s = { id: info.id, activity: "idle", text: "", textCount: 0, permissions: [], forms: [], queued: 0, createdAt: info.time?.created ?? now, updatedAt: info.time?.updated ?? now, lastActivityAt: info.time?.updated ?? now };
      this.sessions.set(info.id, s);
    }
    if (info.parentID) s.parentID = info.parentID;
    if (info.agent) s.agent = info.agent;
    if (location && !s.location) s.location = location;
    if (info.title !== undefined) s.title = info.title;
    s.cost = asNumber(info.cost) ?? s.cost;
    s.tokens = tokensOf(info.tokens) ?? s.tokens;
    s.model = modelLabel(info.model) ?? s.model;
    s.updatedAt = Math.max(s.updatedAt, info.time?.updated ?? now);
    this.changed();
    return s;
  }

  /** Learn the context size of each model from OpenCode's model list. */
  setModels(raw: unknown): void {
    const list = Array.isArray(raw) ? raw : asRecord(raw).data;
    for (const item of Array.isArray(list) ? list : []) {
      const label = modelLabel(item);
      const limit = asNumber(asRecord(asRecord(item).limit).context);
      if (label && limit) this.limits.set(label, limit);
    }
    this.changed();
  }

  /** Conversations from before this load: read their size from the message history once it is fetched. */
  noteHistory(sessionID: string, raw: unknown): void {
    const s = this.sessions.get(sessionID);
    if (!s || s.contextUsed !== undefined) return;
    const list = Array.isArray(raw) ? raw : asRecord(raw).data;
    for (const item of (Array.isArray(list) ? list : []).toReversed()) {
      const m = asRecord(item);
      if (m.type === "compaction") return; // the size after a summary is unknown until the next step
      s.contextUsed = m.type === "assistant" ? stepSize(m.tokens) : undefined;
      if (s.contextUsed === undefined) continue;
      this.changed();
      return;
    }
  }

  /**
   * Apply one OpenCode event. Unknown event types and unknown sessions are ignored.
   * `sourceLocation` is the directory of the event stream the event arrived on; it tags
   * sessions when the event itself carries no location.
   */
  apply(raw: unknown, sourceLocation?: string): void {
    const ev = asRecord(raw);
    const type = asString(ev.type);
    if (!type) return;
    const d = asRecord(ev.data);
    const loc = asString(asRecord(ev.location).directory) ?? sourceLocation;

    if (type === "session.created") {
      const id = asString(d.sessionID);
      if (!id) return;
      const at = asNumber(ev.created) ?? asNumber(d.created);
      this.upsert({ id, parentID: asString(d.parentID), agent: asString(d.agent), title: typeof d.title === "string" ? d.title : undefined, time: { created: at, updated: at } }, loc);
      return;
    }
    if (type === "form.created") {
      const fsid = asString(asRecord(d.form).sessionID);
      const form = formLite(d.form, this.now());
      if (fsid && form) {
        this.ensure(fsid, loc);
        this.touch(fsid, (s) => {
          if (s.forms.some((f) => f.id === form.id)) return;
          s.forms.push(form);
          this.history.asked("question", fsid, form.id, form.since);
          this.teamRev += this.team ? 1 : 0;
        });
      }
      return;
    }
    const sid = asString(d.sessionID);
    if (!sid) return;
    // Sessions can be referenced before we saw them created (e.g. revived children): remember their location.
    const known = this.sessions.get(sid);
    if (known && loc && !known.location) known.location = loc;

    switch (type) {
      case "session.renamed":
        this.touch(sid, (s) => { s.title = asString(d.title) ?? s.title; });
        break;
      case "session.deleted":
        this.remove(sid);
        break;
      case "session.archived":
        this.touch(sid, (s) => { s.archived = true; });
        break;
      case "session.unarchived":
        this.touch(sid, (s) => { s.archived = false; });
        break;
      case "session.agent.selected":
        this.touch(sid, (s) => { s.agent = asString(d.agent) ?? s.agent; });
        break;
      case "session.model.selected":
      case "session.step.started": {
        const model = modelLabel(d.model);
        if (model) this.touch(sid, (s) => { s.model = model; });
        break;
      }
      case "session.step.ended":
        this.touch(sid, (s) => { s.contextUsed = stepSize(d.tokens) ?? s.contextUsed; });
        break;
      case "session.compaction.started":
        this.touch(sid, (s) => { s.compacting = true; });
        break;
      case "session.compaction.ended":
        this.touch(sid, (s) => { s.compacting = false; s.contextUsed = undefined; });
        break;
      case "session.compaction.failed":
        this.touch(sid, (s) => { s.compacting = false; });
        break;
      case "session.status": {
        const st = asRecord(d.status);
        const kind = asString(st.type);
        this.touch(sid, (s) => {
          if (kind === "busy") s.activity = "busy";
          else if (kind === "retry") { s.activity = "retry"; s.statusText = capText(asString(st.message) ?? "retrying", STATUS_MAX); }
          else if (kind === "idle") { this.settle(s, "idle"); this.history.rev++; }
        });
        break;
      }
      case "session.execution.started":
        // Without an inbox id to match, the first run after sending is the best evidence of a pick-up.
        this.moveHandoffs(sid, (h) => h.status === "sent" && !h.inboxID, "working");
        this.moveTeam(sid, (m) => m.status === "sent" && !m.inboxID, "working");
        this.touch(sid, (s) => {
          s.activity = "busy"; s.statusText = undefined; s.tool = undefined; s.streaming = undefined;
          if (!s.parentID) this.history.runStarted(sid, this.now());
        });
        break;
      // A finished run cannot still be waiting for approval, and the host sends no reply event for asks it drops.
      case "session.execution.succeeded":
        this.moveHandoffs(sid, (h) => h.status === "working", "done");
        this.touch(sid, (s) => { this.settle(s, "idle"); s.permissions = []; s.outcome = "succeeded"; this.recordEnd(s, "done"); });
        break;
      case "session.execution.failed":
        this.moveHandoffs(sid, (h) => h.status === "working", "failed");
        this.touch(sid, (s) => { this.settle(s, "error"); s.permissions = []; s.outcome = "failed"; s.statusText = capText(errorText(d.error), STATUS_MAX); this.recordEnd(s, "failed"); });
        break;
      case "session.execution.interrupted":
        this.moveHandoffs(sid, (h) => h.status === "working", "stopped");
        this.touch(sid, (s) => { this.settle(s, "idle"); s.permissions = []; s.outcome = "interrupted"; this.recordEnd(s, "stopped"); });
        break;
      case "session.idle":
        this.touch(sid, (s) => { this.settle(s, "idle"); this.history.rev++; }); // an open run now reads as ended
        break;
      case "session.retry.scheduled":
        this.touch(sid, (s) => { s.activity = "retry"; s.statusText = capText(errorText(d.error), STATUS_MAX); });
        break;
      case "session.usage.updated": {
        const cost = asNumber(d.cost);
        const tokens = tokensOf(d.tokens);
        this.touch(sid, (s) => {
          if (cost !== undefined) s.cost = cost;
          if (tokens) s.tokens = tokens;
        });
        break;
      }
      case "session.inbox.enqueued":
        this.touch(sid, (s) => { s.queued = Math.min(99, s.queued + 1); });
        break;
      case "session.inbox.delivered":
      case "session.inbox.cancelled": {
        const inboxID = asString(d.inboxID);
        if (inboxID && type === "session.inbox.delivered") {
          this.delivered.add(inboxID);
          if (this.delivered.size > DELIVERED_CAP) this.delivered.delete(this.delivered.values().next().value!);
        }
        if (inboxID) this.moveHandoffs(sid, (h) => h.status === "sent" && h.inboxID === inboxID, type === "session.inbox.delivered" ? "working" : "stopped");
        if (inboxID) this.moveTeam(sid, (m) => m.status === "sent" && m.inboxID === inboxID, type === "session.inbox.delivered" ? "working" : "stopped");
        this.touch(sid, (s) => { s.queued = Math.max(0, s.queued - 1); });
        break;
      }
      case "session.text.started":
        this.touch(sid, (s) => { s.streaming = ""; });
        break;
      case "session.text.delta":
        this.touch(sid, (s) => { s.streaming = (s.streaming ?? "") + (typeof d.delta === "string" ? d.delta : ""); });
        break;
      case "session.text.ended":
        this.touch(sid, (s) => { if (typeof d.text === "string" && d.text.length > 0) { s.text = d.text; s.textCount++; } s.streaming = undefined; });
        break;
      case "session.tool.input.started":
        this.touch(sid, (s) => { s.tool = asString(d.name) ?? s.tool; });
        break;
      case "session.tool.success":
      case "session.tool.failed":
        this.touch(sid, (s) => { s.tool = undefined; });
        break;
      case "permission.asked": {
        const requestID = asString(d.id) ?? asString(d.requestID);
        if (!requestID) break;
        this.ensure(sid, loc);
        this.touch(sid, (s) => {
          if (s.permissions.some((p) => p.requestID === requestID)) return;
          const since = this.now();
          const action = asString(d.action) ?? "action";
          this.history.asked("approval", sid, requestID, since, action);
          this.teamRev += this.team ? 1 : 0;
          s.permissions.push({
            requestID,
            action,
            resources: Array.isArray(d.resources) ? d.resources.map(String) : [],
            message: asString(d.message),
            since,
            askedAt: asNumber(ev.created),
          });
        });
        break;
      }
      case "permission.replied":
        this.touch(sid, (s) => {
          const requestID = asString(d.requestID);
          const ask = s.permissions.find((p) => p.requestID === requestID);
          if (!ask) return;
          s.permissions = s.permissions.filter((p) => p !== ask);
          this.teamRev += this.team ? 1 : 0;
          const at = asNumber(ev.created);
          const auto = d.reply !== "reject" && at !== undefined && ask.askedAt !== undefined && at - ask.askedAt <= AUTO_REPLY_MS;
          this.history.settled("approval", sid, d.reply === "reject" ? "rejected" : auto ? "auto" : "approved", ask.requestID);
          if (auto) {
            this.auto = { count: (this.auto?.count ?? 0) + 1, at, sessionID: sid, action: ask.action };
          }
        });
        break;
      case "form.replied":
      case "form.cancelled":
        this.touch(sid, (s) => {
          s.forms = s.forms.filter((f) => f.id !== asString(d.id));
          this.teamRev += this.team ? 1 : 0;
          this.history.settled("question", sid, type === "form.replied" ? "answered" : "skipped", asString(d.id) ?? "");
        });
        break;
      default:
        break;
    }
  }

  /** Delete a session and every descendant (children/grandchildren follow via parentID). */
  private remove(sid: string): void {
    if (!this.sessions.has(sid)) return;
    const doomed = new Set<string>([sid]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const s of this.sessions.values()) {
        if (!doomed.has(s.id) && s.parentID && doomed.has(s.parentID)) {
          doomed.add(s.id);
          grew = true;
        }
      }
    }
    for (const id of doomed) {
      this.sessions.delete(id);
      this.history.forget(id);
      this.moveHandoffs(id, (h) => h.status === "sent" || h.status === "working", "stopped");
      this.moveTeam(id, (m) => m.status === "sent" || m.status === "working", "stopped");
    }
    this.changed();
  }

  /** Helpers finish all the time as part of their parent's run, so only their failures are news. */
  private recordEnd(s: SessionState, status: "done" | "failed" | "stopped"): void {
    this.history.settled("approval", s.id, "dropped");
    for (const m of this.team?.members ?? []) {
      if (m.to !== s.id || m.status !== "working") continue;
      m.status = status;
      if (s.textCount > m.textsBefore) m.answer = s.text;
      this.teamRev++;
    }
    if (!s.parentID || status === "failed") this.history.runEnded(s.id, status, this.now());
  }

  private settle(s: SessionState, activity: Activity): void {
    s.activity = activity;
    s.compacting = false;
    s.tool = undefined;
    s.queued = 0;
    if (s.streaming) {
      s.text = s.streaming;
      s.textCount++;
      s.streaming = undefined;
    }
  }

  /** The session a specialist's desk is using in one project: the busiest, then the most recent. */
  activeSession(seat: string, location?: string): SessionState | undefined {
    return this.sessionsOf(seat, location)[0];
  }

  /** A specialist's conversations: working ones first, then the most recent. */
  private sessionsOf(seat: string, location?: string): SessionState[] {
    return [...this.sessions.values()]
      .filter((s) => !s.parentID && !s.archived && s.agent === seat && (!location || s.location === location))
      .sort((a, b) => RANK[b.activity] - RANK[a.activity] || b.updatedAt - a.updatedAt);
  }

  /** The newest conversations with a specialist in the project on screen, newest first. */
  conversations(seat: string): ConversationView[] {
    const minimal = this.privacy === "minimal";
    return this.sessionsOf(seat, this.shownDirectory())
      .sort((a, b) => b.updatedAt - a.updatedAt)
      .slice(0, CONVERSATIONS_SHOWN)
      .map((s) => ({
        sessionID: s.id,
        title: minimal ? undefined : this.ownTitle(s),
        updatedAt: s.updatedAt,
        activity: s.activity,
        waiting: s.permissions.length + s.forms.length > 0,
        bubble: capText(bubbleOf(s, this.privacy), BUBBLE_MAX),
        streaming: !!s.streaming,
        tool: s.tool,
        usedModel: minimal ? undefined : s.model,
        cost: minimal ? undefined : s.cost,
        context: minimal ? undefined : this.contextOf(s),
        compacting: !!s.compacting,
      }));
  }

  private contextOf(s?: SessionState): ContextView | undefined {
    return s?.contextUsed === undefined ? undefined : { used: s.contextUsed, limit: this.limits.get(s.model ?? "") };
  }

  /** A title worth showing: sessions the office opened itself are only called "Kai — Ops". */
  private ownTitle(s: SessionState): string | undefined {
    return !s.title || s.title.startsWith(`${this.nameOf(s)} — `) ? undefined : capText(s.title, 60);
  }

  /** Remember that the user passed work from one session to a specialist's session. */
  addHandoff(from: string, to: string, toSeat: string, inboxID?: string): void {
    const source = this.sessions.get(from);
    const now = this.now();
    this.handoffs.unshift({
      id: `h${now}`, from, to, toSeat, inboxID, at: now,
      fromSeat: this.seatOf(from),
      fromName: source ? this.nameOf(source) : "An agent",
      status: inboxID && this.delivered.has(inboxID) ? "working" : "sent",
    });
    this.handoffs.length = Math.min(this.handoffs.length, HANDOFF_CAP);
    this.history.handedOff(from, toSeat, now);
    this.changed();
  }

  private moveHandoffs(to: string, match: (h: Handoff) => boolean, status: HandoffStatus): void {
    for (const h of this.handoffs) if (h.to === to && match(h)) h.status = status;
  }

  /** Move team members that have not picked their question up yet. Runs that end are handled in recordEnd. */
  private moveTeam(to: string, match: (m: TeamMember) => boolean, status: "working" | "stopped"): void {
    for (const m of this.team?.members ?? []) {
      if (m.to !== to || !match(m)) continue;
      m.status = status;
      m.textsBefore = this.sessions.get(to)?.textCount ?? 0;
      this.teamRev++;
    }
  }

  /** Start a question to several specialists. Replaces the previous one. */
  openTeam(seats: string[], question: string, directory?: string): string {
    const at = this.now();
    this.team = { id: `t${at}`, at, question, directory, members: seats.map((seat) => ({ seat, status: "sent", textsBefore: 0 })) };
    this.teamRev++;
    this.changed();
    return this.team.id;
  }

  /** Record that one specialist's copy went out, or (without a session) that it could not be sent. */
  teamSent(id: string, seat: string, to?: string, inboxID?: string): void {
    const m = this.team?.id === id ? this.team.members.find((x) => x.seat === seat) : undefined;
    if (!m) return;
    m.to = to;
    m.inboxID = inboxID;
    m.textsBefore = (to && this.sessions.get(to)?.textCount) || 0;
    m.status = !to ? "failed" : inboxID && this.delivered.has(inboxID) ? "working" : "sent";
    this.teamRev++;
    this.changed();
  }

  teamView(): TeamView | undefined {
    if (!this.team) return undefined;
    const { directory } = this.team;
    const asking = new Set([...this.sessions.values()].filter((s) => s.permissions.length || s.forms.length).map((s) => this.rootOf(s).id));
    return {
      id: this.team.id, at: this.team.at, question: this.team.question, directory: this.team.directory,
      members: this.team.members.map((m) => {
        const who = this.staffOf(directory).find((x) => x.id === m.seat);
        return {
          seat: m.seat, name: who?.name ?? this.personName(m.seat, directory) ?? m.seat, role: who?.role ?? "", sessionID: m.to, answer: m.answer,
          status: m.status === "working" && m.to && asking.has(m.to) ? "waiting" : m.status,
        };
      }),
    };
  }

  /** An ask must never be dropped because its session was not listed or announced yet. */
  private ensure(sid: string, location?: string): void {
    if (!this.sessions.has(sid)) this.upsert({ id: sid }, location);
  }

  private touch(sid: string, fn: (s: SessionState) => void): void {
    const s = this.sessions.get(sid);
    if (!s) return;
    fn(s);
    s.updatedAt = this.now();
    s.lastActivityAt = s.updatedAt;
    this.changed();
  }

  private rootOf(s: SessionState): SessionState {
    let cur = s;
    let guard = 0;
    while (cur.parentID && guard++ < 20) {
      const parent = this.sessions.get(cur.parentID);
      if (!parent) break;
      cur = parent;
    }
    return cur;
  }

  /** Project directory a session belongs to. */
  locationOf(sessionID: string): string | undefined {
    return this.sessions.get(sessionID)?.location;
  }

  /** The floor the office is showing: the project the user chose, else the one with the latest activity. */
  focusDirectory(): string | undefined {
    if (this.pin) return this.pin;
    let best: SessionState | undefined;
    let skipped = false;
    for (const s of this.sessions.values()) {
      if (!s.location) continue;
      if (!this.isListed(s.location)) {
        skipped = true;
        continue;
      }
      if (!best || s.updatedAt > best.updatedAt) best = s;
    }
    return best?.location ?? (skipped ? this.fallback() : undefined);
  }

  /** What to show when no listed project has a conversation. */
  private fallback(): string | undefined {
    return this.directory && this.isListed(this.directory) ? this.directory : this.projects().find((p) => !p.hidden)?.directory ?? this.directory;
  }

  /** The project on screen, also when nothing happened in it yet. */
  shownDirectory(): string | undefined {
    return this.focusDirectory() ?? this.fallback();
  }

  /** Staff id (agent id) a session belongs to, following parentID up to its root session. */
  seatOf(sessionID: string): string | undefined {
    const s = this.sessions.get(sessionID);
    if (!s) return undefined;
    const root = this.rootOf(s);
    return this.staffOf(root.location ?? this.shownDirectory()).some((m) => m.id === root.agent) ? root.agent : undefined;
  }

  private personName(id: string | undefined, directory: string | undefined): string | undefined {
    const { staff, bench } = this.teamOf(directory ?? this.shownDirectory());
    return (staff.find((m) => m.id === id) ?? bench.find((m) => m.id === id))?.name;
  }

  /** Name to show for whoever works in a session: the specialist, the agent id, or a neutral fallback. */
  private nameOf(s: SessionState): string {
    const root = this.rootOf(s);
    return this.personName(root.agent, root.location) ?? root.agent ?? "An agent";
  }

  /** Every unanswered ask in every session and project, oldest first. */
  private asks(focus: string | undefined, activeBySeat: Map<string, string>): AttentionItem[] {
    const minimal = this.privacy === "minimal";
    const items: AttentionItem[] = [];
    for (const s of this.sessions.values()) {
      if (!s.permissions.length && !s.forms.length) continue;
      const root = this.rootOf(s);
      if (s.archived || root.archived) continue;
      const here = !focus || s.location === focus;
      const seat = here ? this.seatOf(s.id) : undefined;
      const name = this.nameOf(s);
      const from: string[] = [];
      if (s !== root) from.push(`helper${s.agent ? ` ${s.agent}` : ""}`);
      else if (seat && activeBySeat.get(seat) !== s.id) from.push(minimal || !s.title ? "another session" : `session “${capText(s.title, 60)}”`);
      if (!here && s.location) from.push(minimal ? "another project" : `project ${folderName(s.location)}`);
      const base = { sessionID: s.id, seat, origin: from.length ? from.join(" · ") : undefined };
      for (const p of s.permissions) {
        items.push({
          ...base, kind: "permission", id: p.requestID, since: p.since,
          label: `${name}: ${capText(permissionText(p, this.privacy), STATUS_MAX)}`,
          permission: minimal ? { ...p, resources: [], message: undefined } : p,
        });
      }
      for (const f of s.forms) {
        items.push({
          ...base, kind: "form", id: f.id, since: f.since,
          label: `${name}: ${minimal ? "has a question" : capText(f.title, STATUS_MAX)}`,
          form: minimal ? { ...f, title: "Question", fields: f.fields.map((x) => ({ ...x, description: undefined, default: undefined })) } : f,
        });
      }
    }
    return items.sort((a, b) => a.since - b.since);
  }

  /** What happened in every project since the office opened, newest first. */
  feed(): FeedView[] {
    const minimal = this.privacy === "minimal";
    const focus = this.focusDirectory();
    return this.history.list().flatMap((e): FeedView[] => {
      const s = this.sessions.get(e.sessionID);
      if (!s || (s.location && !this.isListed(s.location))) return [];
      const root = this.rootOf(s);
      const here = !focus || s.location === focus;
      const running = s.activity === "busy" || s.activity === "retry";
      return [{
        id: e.id, kind: e.kind, at: e.at, action: e.action,
        status: e.status === "working" && !running ? "ended" : e.status,
        durationMs: e.status !== "working" && e.startedAt !== undefined ? e.at - e.startedAt : undefined,
        seat: here ? this.seatOf(s.id) : undefined,
        name: this.nameOf(s),
        helper: s === root ? undefined : s.agent ?? "helper",
        toSeat: here ? e.toSeat : undefined,
        toName: e.toSeat && (this.personName(e.toSeat, s.location) ?? e.toSeat),
        title: minimal ? undefined : this.ownTitle(root),
        project: here || minimal || !s.location ? undefined : folderName(s.location),
      }];
    });
  }

  snapshot(): Snapshot {
    const now = Date.now();
    const privacy = this.privacy;
    const minimal = privacy === "minimal";
    const focus = this.focusDirectory();
    const all = [...this.sessions.values()].filter((s) => !focus || s.location === focus);
    const roots = all.filter((s) => !s.parentID);
    const shown = this.shownDirectory();
    const team = this.teamOf(shown);
    const sessionsOf = new Map(team.staff.map((member) => [
      member.id,
      roots
        .filter((s) => s.agent === member.id && !s.archived)
        .sort((a, b) => RANK[b.activity] - RANK[a.activity] || b.updatedAt - a.updatedAt),
    ]));
    const activeBySeat = new Map([...sessionsOf].flatMap(([seat, list]) => (list[0] ? [[seat, list[0].id] as const] : [])));
    const asks = this.asks(focus, activeBySeat);
    const quietItems: AttentionItem[] = [];

    const staff: SeatView[] = team.staff.map((member) => {
      const mine = sessionsOf.get(member.id) ?? [];
      const active = mine[0];
      const seatAsks = asks.filter((x) => x.seat === member.id);
      const permission = seatAsks.find((x) => x.permission)?.permission;
      const form = seatAsks.find((x) => x.form)?.form;
      const bubble = permission
        ? permissionText(permission, privacy)
        : form
          ? `Question: ${minimal ? "waiting for your answer" : form.title}`
          : active ? bubbleOf(active, privacy) : "";
      const helpers = active
        ? all
            .filter((s) => s.id !== active.id && this.rootOf(s).id === active.id)
            .map((h): HelperView => ({ id: h.id, title: minimal ? undefined : h.title, agent: h.agent, activity: h.activity, tool: h.tool }))
        : [];
      const quiet = !!active && (active.activity === "busy" || active.activity === "retry") && now - active.lastActivityAt > QUIET_MS;
      if (quiet && active) {
        quietItems.push({ kind: "quiet", sessionID: active.id, seat: member.id, label: `${member.name} has been quiet for ${Math.floor((now - active.lastActivityAt) / 60_000)} min`, since: active.lastActivityAt });
      }
      return {
        ...member,
        usage: minimal ? undefined : totalOf(all.filter((s) => this.rootOf(s).agent === member.id)),
        context: minimal ? undefined : this.contextOf(active),
        compacting: !!active?.compacting,
        sessionID: active?.id,
        activity: active?.activity ?? "idle",
        bubble: capText(bubble, BUBBLE_MAX),
        streaming: !!active?.streaming,
        tool: active?.tool,
        permission,
        form,
        helpers,
        sessions: mine.length,
        quiet,
        waitingSince: seatAsks[0]?.since,
        cost: minimal ? undefined : active?.cost,
        tokens: minimal ? undefined : active?.tokens,
        usedModel: minimal ? undefined : active?.model,
      };
    });
    // Needs-you queue: asks first (oldest first), then quiet sessions (oldest activity first).
    const attention = [...asks, ...quietItems.sort((a, b) => a.since - b.since)];
    const askingRoots = new Set(asks.map((x) => { const s = this.sessions.get(x.sessionID); return s ? this.rootOf(s).id : x.sessionID; }));
    const handoffs = this.handoffs
      .filter((h) => !focus || this.sessions.get(h.to)?.location === focus)
      .slice(0, HANDOFF_SHOWN)
      .map((h): HandoffView => ({
        id: h.id, fromSeat: h.fromSeat, fromName: h.fromName, toSeat: h.toSeat, at: h.at,
        status: h.status === "working" && askingRoots.has(h.to) ? "waiting" : h.status,
      }));
    const autoSession = this.auto ? this.sessions.get(this.auto.sessionID) : undefined;
    const autoApproved = this.auto && { count: this.auto.count, at: this.auto.at, label: `${autoSession ? this.nameOf(autoSession) : "An agent"}: ${this.auto.action}` };

    const otherUsage = minimal ? undefined : totalOf(all.filter((s) => !team.staff.some((m) => m.id === this.rootOf(s).agent)));
    const others: OtherView[] = roots
      .filter((s) => !team.staff.some((m) => m.id === s.agent))
      .map((s) => ({ id: s.id, agent: s.agent, title: minimal ? undefined : s.title, activity: s.activity }));
    return { now, version: this.rev, directory: shown,
      // Private mode hides folder names; the switcher then has nothing it could show.
      projects: minimal ? [] : this.projects(), pinned: this.pin !== undefined, staff, bench: team.bench, others, attention, autoApproved, handoffs, feedRev: this.history.rev, teamRev: this.teamRev, otherUsage, privacy };
  }
}
