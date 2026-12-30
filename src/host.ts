// Process-wide office host. One OpenCode server can load this plugin for several
// locations (projects); each registers its ctx here. Events from every location feed
// one store, which shows the location with the most recent activity. Chat/control
// calls are routed back through the ctx of the location that owns the session.

import { isOpenCodeServiceDir } from "./config.ts";
import type { AgentDraft, Decision, Delivery, FormAnswer, SessionInfoLite, WorksteadCtx } from "./context.ts";
import { describeJob, type JobText } from "./describe.ts";
import { Roster, RosterError, isCreated, type Employee, type EmployeeInput, type EmployeeModel } from "./roster.ts";
import { LEAD_ID, type StaffMember } from "./staff.ts";
import { OfficeStore } from "./store.ts";
import { asNumber, asRecord, asString, dirKey } from "./util.ts";

const SEED_LIMIT = 100;
const MAX_SEED_PAGES = 5;

export interface AgentChoice {
  id: string;
  name: string;
  description?: string;
}

export type StaffChange =
  | { action: "hire"; employee: EmployeeInput; agent?: string; desk?: unknown }
  | { action: "update"; id: string; employee: EmployeeInput }
  | { action: "move"; id: string; desk: unknown }
  | { action: "home" | "delete"; id: string }
  | { action: "back"; id: string; desk?: unknown };

export type ProjectChange =
  | { action: "pin" | "unpin" | "hide" | "unhide" | "remove"; directory: string }
  /** in front of another project, or to the end */
  | { action: "move"; directory: string; before?: string };

/** What the HTTP server needs from the host. */
export interface OfficeBackend {
  readonly store: OfficeStore;
  readonly roster: Roster;
  /** Agents OpenCode has that do not work in this project's team yet. */
  availableAgents(directory?: string): Promise<AgentChoice[]>;
  /** Chat models the user can give an employee. */
  models(): Promise<EmployeeModel[]>;
  /** Write what someone with this job specializes in. */
  describe(job: { role: string; agent?: string; model?: unknown }): Promise<JobText>;
  /** Change the team of one project: the one on screen when none is given. */
  changeStaff(change: StaffChange, directory?: string): Promise<Employee | undefined>;
  /** Put a folder in the switcher and show it. */
  addProject(directory: string): Promise<void>;
  /** Rearrange the project list. Folders and conversations are not touched. */
  changeProject(change: ProjectChange): Promise<void>;
  /** Show one project, or follow the latest activity when no directory is given. */
  showProject(directory?: string): Promise<void>;
  createSession(agent: string, title: string, directory?: string): Promise<SessionInfoLite>;
  /** Resolves to the inbox id OpenCode gave the message, when it reports one. */
  prompt(sessionID: string, text: string, delivery?: Delivery): Promise<string | undefined>;
  context(sessionID: string): Promise<unknown>;
  interrupt(sessionID: string): Promise<void>;
  /** Have OpenCode replace the conversation's history with a summary. */
  compact(sessionID: string): Promise<void>;
  permissionReply(sessionID: string, requestID: string, decision: Decision): Promise<void>;
  formReply(sessionID: string, formID: string, answer: FormAnswer): Promise<void>;
  formCancel(sessionID: string, formID: string): Promise<void>;
}

interface Source {
  ctx: WorksteadCtx;
  directory: string;
  stop: () => void;
}

/** What the user's agent file says stays in force; the office only adds to it. */
function withMore(own: AgentDraft["instructions"], text: string): AgentDraft["instructions"] {
  if (own && typeof own === "object") return { ...own, selected: `${own.selected}\n\n${text}` };
  return own ? `${own}\n\n${text}` : text;
}

export class OfficeHost implements OfficeBackend {
  readonly store: OfficeStore;
  readonly roster: Roster;
  private readonly sources = new Map<string, Source>();
  /** projects whose sessions were loaded without being open */
  private readonly looked = new Set<string>();
  private readonly log: (message: string) => void;
  private onEvent?: (raw: unknown, directory: string) => void;

  constructor(staff?: readonly StaffMember[], log: (message: string) => void = () => {}, dataFile?: string) {
    this.log = log;
    this.roster = new Roster({ staff, log, file: dataFile });
    this.store = new OfficeStore([]);
    for (const directory of this.roster.projects) this.store.addProject(directory);
    if (this.roster.project) this.store.addProject(this.roster.project);
    this.store.setPin(this.roster.project);
    this.store.setPrefs(this.roster.prefs);
    this.showStaff();
  }

  private showStaff(): void {
    this.store.setTeams((directory) => {
      const team = this.roster.team(directory);
      return {
        staff: team.seated().map(({ instructions, ownAgent, ...m }) => ({ ...m, created: instructions !== undefined && !ownAgent })),
        bench: team.list().filter((p) => p.desk === null).map(({ id, name, role, look }) => ({ id, name, role, look })),
      };
    });
  }

  /** Register a project's team with OpenCode: agents for the people created in the office, models and extra instructions for the others. */
  private async addAgents(ctx: WorksteadCtx): Promise<() => void> {
    if (!ctx.agent) return () => {};
    const { directory } = ctx.location;
    try {
      const registration = await ctx.agent.transform((editor) => {
        for (const person of this.roster.team(directory).list()) {
          const model = person.model && { id: person.model.id, providerID: person.model.providerID };
          const theirs = editor.get(person.id);
          // The lead's id was never checked against the user's own agents, as hiring does: theirs wins.
          const text = theirs && person.id === LEAD_ID ? undefined : person.instructions;
          if (theirs && !(text && isCreated(person))) {
            if (model || text) editor.update(person.id, (agent) => {
              if (model) agent.model = model;
              if (text) agent.instructions = withMore(agent.instructions, text);
            });
          } else if (text) {
            editor.update(person.id, (agent) => {
              agent.name = person.name;
              agent.description = person.blurb || person.role;
              agent.mode = "primary";
              agent.instructions = `You are ${person.name}, ${person.role} in the user's Workstead office.\n\n${text}`;
              if (model) agent.model = model;
            });
          }
        }
      });
      return () => void registration.dispose().catch(() => {});
    } catch (err) {
      this.log(`could not add the office's employees to OpenCode: ${err instanceof Error ? err.message : String(err)}`);
      return () => {};
    }
  }

  /** The project itself when OpenCode has it open, or else any open one. */
  private anySource(directory = this.store.shownDirectory()): Source | undefined {
    return this.sources.get(dirKey(directory ?? "")) ?? this.sources.values().next().value;
  }

  /** The agents of a project. */
  private async agents(directory = this.store.shownDirectory()): Promise<Record<string, unknown>[]> {
    const source = this.anySource(directory);
    if (!source?.ctx.agent) return [];
    const res = await source.ctx.agent.list();
    const list = Array.isArray(res) ? res : asRecord(res).data;
    // Asked through another project: the people created for that one do not exist here.
    const elsewhere = dirKey(source.directory) === dirKey(directory ?? source.directory) ? [] : this.roster.team(source.directory).created().map((p) => p.id);
    return (Array.isArray(list) ? list : []).map(asRecord).filter((a) => asString(a.id) && !elsewhere.includes(String(a.id)));
  }

  async availableAgents(directory = this.store.shownDirectory()): Promise<AgentChoice[]> {
    const team = this.roster.team(directory);
    return (await this.agents(directory))
      .filter((a) => a.hidden !== true && a.mode !== "subagent" && !team.get(String(a.id)))
      .map((a) => ({ id: String(a.id), name: asString(a.name) ?? String(a.id), description: asString(a.description) }));
  }

  async models(): Promise<EmployeeModel[]> {
    const ctx = this.anySource()?.ctx;
    if (!ctx?.model) return [];
    const list = asRecord(await ctx.model.list({ location: { directory: ctx.location.directory }, types: ["chat"] })).data;
    return (Array.isArray(list) ? list : []).map(asRecord)
      .filter((m) => asString(m.id) && asString(m.providerID) && m.enabled !== false && m.status !== "deprecated")
      .map((m) => ({ id: String(m.id), providerID: String(m.providerID), name: asString(m.name) ?? String(m.id) }));
  }

  /** The model as OpenCode lists it. `current` stays valid even when OpenCode no longer offers it. */
  private async checkModel(raw: unknown, current?: EmployeeModel): Promise<EmployeeModel | null | undefined> {
    if (raw === undefined || raw === null) return raw;
    const { id, providerID } = asRecord(raw);
    if (current && current.id === id && current.providerID === providerID) return current;
    const found = (await this.models()).find((m) => m.id === id && m.providerID === providerID);
    if (!found) throw new RosterError("OpenCode does not offer this model");
    return found;
  }

  async describe(job: { role: string; agent?: string; model?: unknown }): Promise<JobText> {
    const agent = job.agent ? (await this.agents()).find((a) => a.id === job.agent) : undefined;
    return describeJob(this.anySource()?.ctx, {
      role: job.role,
      agent: agent && { id: String(agent.id), description: asString(agent.description) },
      model: (await this.checkModel(job.model)) ?? undefined,
    }, this.log);
  }

  /** Conversations keep the model they started with, so the one in use is switched too. */
  private async switchSession(person: Employee, directory: string | undefined): Promise<void> {
    const sessionID = this.store.activeSession(person.id, directory && this.store.projectAt(directory))?.id;
    if (!sessionID) return;
    // Without a choice of their own they go back to their agent file's model, or else OpenCode's default.
    const own = asRecord((await this.agents(directory)).find((a) => a.id === person.id)?.model);
    const wanted = person.model ?? (asString(own.id) ? own : asRecord(asRecord(await this.anySource(directory)?.ctx.model?.default()).data));
    const [id, providerID] = [asString(wanted.id), asString(wanted.providerID)];
    if (!id || !providerID) return;
    await this.sourceFor(sessionID).ctx.session.switchModel?.({ sessionID, model: { id, providerID } });
  }

  async changeStaff(change: StaffChange, directory = this.store.shownDirectory()): Promise<Employee | undefined> {
    const team = this.roster.team(directory);
    let person: Employee | undefined;
    let agentsChanged = false;
    let modelChanged = false;
    if (change.action === "hire") {
      const known = await this.agents(directory);
      if (change.agent) {
        if (!known.some((a) => a.id === change.agent)) throw new RosterError("OpenCode has no agent with this id");
      } else if (![...this.sources.values()].some((s) => s.ctx.agent)) {
        throw new RosterError("This OpenCode version cannot add agents");
      }
      const employee = { ...change.employee, model: await this.checkModel(change.employee.model) };
      if (!change.agent && !asString(employee.instructions)?.trim() && asString(employee.role)?.trim()) {
        const text = await this.describe({ role: String(employee.role), model: employee.model });
        employee.instructions = text.instructions;
        if (!asString(employee.blurb)?.trim()) employee.blurb = text.blurb;
      }
      person = team.hire(employee, { agent: change.agent, desk: change.desk, taken: known.map((a) => String(a.id)) });
      agentsChanged = person.instructions !== undefined || person.model !== undefined;
    } else if (change.action === "update") {
      const old = team.get(change.id);
      const [before, told] = [old?.model, old?.instructions];
      person = team.update(change.id, { ...change.employee, model: await this.checkModel(change.employee.model, before) });
      modelChanged = before?.id !== person.model?.id || before?.providerID !== person.model?.providerID;
      agentsChanged = person.instructions !== undefined || told !== undefined || modelChanged;
    } else if (change.action === "move") team.move(change.id, change.desk);
    else if (change.action === "home") team.sendHome(change.id);
    else if (change.action === "back") team.bringBack(change.id, change.desk);
    else {
      const leaving = team.get(change.id);
      agentsChanged = leaving?.instructions !== undefined || leaving?.model !== undefined;
      team.remove(change.id);
    }
    // OpenCode first: a new employee must be able to work the moment they show up.
    if (agentsChanged) {
      try {
        await this.sources.get(dirKey(directory ?? ""))?.ctx.agent?.reload(); // a project that is not open yet learns its team when it opens
      } catch (err) {
        this.log(`could not update the agents of ${directory}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    if (person && modelChanged) {
      await this.switchSession(person, directory).catch((err) => this.log(`could not switch the model of the open conversation: ${err instanceof Error ? err.message : String(err)}`));
    }
    this.showStaff();
    return person;
  }

  /** Load the conversations of a project OpenCode has not opened yet; open ones load themselves. */
  private async loadProject(directory?: string): Promise<void> {
    if (!directory || this.sources.has(dirKey(directory)) || this.looked.has(dirKey(directory))) return;
    const ctx = this.sources.values().next().value?.ctx;
    if (!ctx) return;
    try {
      await this.bootstrapPending(ctx, await this.seed(ctx, directory));
      this.looked.add(dirKey(directory));
    } catch (err) {
      this.log(`could not list sessions for ${directory}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  async addProject(directory: string): Promise<void> {
    this.roster.addProject(directory); // also brings back a hidden or removed one
    this.store.setPrefs(this.roster.prefs);
    const known = this.store.projectAt(directory);
    if (!known) this.store.addProject(directory);
    await this.showProject(known ?? directory);
  }

  async changeProject(change: ProjectChange): Promise<void> {
    const { action, directory } = change;
    const same = (other: string | undefined) => other !== undefined && dirKey(other) === dirKey(directory);
    if (action === "remove") this.roster.removeProject(directory);
    else if (action === "move") {
      const order = this.store.projects().map((p) => p.directory).filter((d) => !same(d));
      const at = order.findIndex((d) => change.before !== undefined && dirKey(d) === dirKey(change.before));
      order.splice(at < 0 ? order.length : at, 0, directory);
      this.roster.arrange(order);
    } else this.roster.mark(action === "pin" || action === "unpin" ? "onTop" : "hidden", directory, action === "pin" || action === "hide");
    this.store.setPrefs(this.roster.prefs);
    // Nobody wants to keep looking at the project they just put away.
    if ((action === "remove" || action === "hide") && same(this.roster.project)) await this.showProject();
  }

  async showProject(directory?: string): Promise<void> {
    await this.loadProject(directory);
    this.store.setPin(directory);
    try {
      this.roster.pin(directory);
    } catch (err) {
      this.log(`could not remember the chosen project: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** Projects OpenCode was used in recently, whether or not they are open now. */
  private async discoverProjects(ctx: WorksteadCtx): Promise<void> {
    try {
      const res = await ctx.session.list({ limit: SEED_LIMIT });
      const list = Array.isArray(res) ? res : asRecord(res).data;
      for (const raw of Array.isArray(list) ? list : []) {
        const s = asRecord(raw);
        const directory = asString(asRecord(s.location).directory);
        if (directory && !isOpenCodeServiceDir(directory)) this.store.addProject(directory, asNumber(asRecord(s.time).updated));
      }
    } catch {
      // the switcher then shows open projects only
    }
  }

  /** Debug hook: called with every raw event before it reaches the reducer. */
  setEventSink(sink: (raw: unknown, directory: string) => void): void {
    this.onEvent = sink;
  }

  /** Stop every location's event stream (used when a hot-reloaded plugin generation retires this host). */
  detachAll(): void {
    for (const source of this.sources.values()) source.stop();
    this.sources.clear();
  }

  /** Number of attached locations (one per project directory). */
  get locationCount(): number {
    return this.sources.size;
  }

  hasLocation(directory: string): boolean {
    return this.sources.has(dirKey(directory));
  }

  /** Attached locations with their ctx — used to carry them over to a newer plugin generation on hot reload. */
  locations(): { ctx: WorksteadCtx; directory: string }[] {
    return [...this.sources.values()].map((s) => ({ ctx: s.ctx, directory: s.directory }));
  }

  /** Detach the location registered with this ctx. Does nothing when a newer registration has replaced it. */
  removeLocation(ctx: WorksteadCtx): void {
    for (const [key, source] of this.sources) {
      if (source.ctx !== ctx) continue;
      source.stop();
      this.sources.delete(key);
    }
  }

  /**
   * Attach a location: subscribe to its events first (buffering while we seed), seed its
   * known sessions page by page, then replay the buffered events. Returns an idempotent
   * disposer that detaches only this registration.
   */
  async addLocation(ctx: WorksteadCtx): Promise<() => void> {
    const directory = ctx.location.directory;
    const key = dirKey(directory);
    const previous = this.sources.get(key);
    if (previous) previous.stop(); // same location reloaded: replace the old subscription

    const source: Source = { ctx, directory, stop: () => {} };
    this.sources.set(key, source);
    this.store.directory ??= directory;
    this.store.addProject(directory);

    let seeding = true;
    let stopped = false;
    const buffered: unknown[] = [];
    const iterator = ctx.event.subscribe()[Symbol.asyncIterator]();
    void (async () => {
      try {
        while (!stopped) {
          const next = await iterator.next();
          if (next.done) break;
          this.onEvent?.(next.value, directory);
          if (asRecord(next.value).type === "model.updated") void this.loadModels(ctx);
          if (seeding) buffered.push(next.value);
          else this.store.apply(next.value, directory);
        }
      } catch (err) {
        if (!stopped) this.log(`event stream ended for ${directory}: ${err instanceof Error ? err.message : String(err)}`);
      }
    })();
    void this.loadModels(ctx);
    const removeAgents = await this.addAgents(ctx);
    source.stop = () => {
      stopped = true;
      removeAgents();
      void iterator.return?.();
    };

    if (this.sources.size === 1) {
      await this.discoverProjects(ctx);
      await this.loadProject(this.roster.project);
    }
    let seeded: string[] = [];
    try {
      seeded = await this.seed(ctx, directory);
    } catch (err) {
      this.log(`could not list sessions for ${directory}: ${err instanceof Error ? err.message : String(err)}`);
    }
    // Pending approvals/questions that were raised before this load (or before a plugin reload).
    await this.bootstrapPending(ctx, seeded);
    seeding = false;
    for (const event of buffered.splice(0)) this.store.apply(event, directory);

    return () => {
      source.stop();
      if (this.sources.get(key) === source) this.sources.delete(key);
    };
  }

  private async loadModels(ctx: WorksteadCtx): Promise<void> {
    try {
      this.store.setModels(await ctx.model?.list());
    } catch {
      // sizes are then shown without a limit
    }
  }

  private async seed(ctx: WorksteadCtx, directory: string): Promise<string[]> {
    const ids: string[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_SEED_PAGES; page++) {
      const res = await ctx.session.list({ directory, limit: SEED_LIMIT, ...(cursor ? { cursor } : {}) });
      const rec = asRecord(res);
      const list: unknown[] = Array.isArray(res) ? res : Array.isArray(rec.data) ? rec.data : [];
      for (const raw of list) {
        const s = asRecord(raw);
        const id = asString(s.id);
        if (!id) continue;
        const time = asRecord(s.time);
        ids.push(id);
        this.store.upsert(
          {
            id,
            parentID: asString(s.parentID),
            agent: asString(s.agent),
            title: typeof s.title === "string" ? s.title : undefined,
            time: { created: asNumber(time.created), updated: asNumber(time.updated) },
            cost: asNumber(s.cost),
            tokens: s.tokens,
            model: s.model,
          },
          directory,
        );
      }
      const next = asRecord(rec.cursor).next;
      if (typeof next !== "string" || !next || list.length < SEED_LIMIT) break;
      cursor = next;
    }
    return ids;
  }

  /**
   * Ask the host for permissions/forms still pending on recently active sessions and fold them in
   * as the same events the live stream would deliver. Best effort and bounded (12 newest sessions).
   */
  private async bootstrapPending(ctx: WorksteadCtx, ids: string[]): Promise<void> {
    for (const sessionID of ids.slice(0, 12)) {
      const fallback = this.store.locationOf(sessionID);
      try {
        const perms = await ctx.permission.list({ sessionID });
        for (const raw of Array.isArray(perms) ? perms : []) {
          const p = asRecord(raw);
          const id = asString(p.id);
          if (!id) continue;
          this.store.apply(
            { type: "permission.asked", data: { id, sessionID, action: asString(p.action) ?? "action", resources: Array.isArray(p.resources) ? p.resources : [], message: asString(p.message) } },
            fallback,
          );
        }
      } catch {
        // older hosts or sessions without pending state; best effort
      }
      try {
        const forms = await ctx.session.form.list({ sessionID });
        for (const raw of Array.isArray(forms) ? forms : []) {
          const form = asRecord(raw);
          if (!asString(form.id)) continue;
          this.store.apply({ type: "form.created", data: { form: { ...form, sessionID } } }, fallback);
        }
      } catch {
        // best effort
      }
    }
  }

  private sourceFor(sessionID: string | undefined, preferredDirectory?: string): Source {
    const directory = preferredDirectory ?? (sessionID ? this.store.locationOf(sessionID) : undefined) ?? this.store.shownDirectory();
    const key = directory ? dirKey(directory) : undefined;
    const source = (key ? this.sources.get(key) : undefined) ?? this.sources.values().next().value;
    if (!source) throw new Error("Workstead has no OpenCode location attached");
    return source;
  }

  async createSession(agent: string, title: string, directory?: string): Promise<SessionInfoLite> {
    const wanted = directory ?? this.store.shownDirectory();
    const source = this.sourceFor(undefined, wanted);
    // A project that is not open yet has no source of its own: OpenCode opens it for the new session.
    const target = wanted && dirKey(wanted) !== dirKey(source.directory) ? wanted : source.directory;
    const model = this.roster.team(target).get(agent)?.model;
    const created = await source.ctx.session.create({ agent, title, ...(model ? { model: { id: model.id, providerID: model.providerID } } : {}), location: { directory: target } });
    if (!created?.id) throw new Error("OpenCode did not return a session id");
    this.store.upsert(created, target);
    return created;
  }

  async prompt(sessionID: string, text: string, delivery?: Delivery): Promise<string | undefined> {
    const admitted = await this.sourceFor(sessionID).ctx.session.prompt({ sessionID, text, ...(delivery ? { delivery } : {}) });
    return asString(asRecord(admitted).id);
  }

  context(sessionID: string): Promise<unknown> {
    return this.sourceFor(sessionID).ctx.session.context({ sessionID });
  }

  async interrupt(sessionID: string): Promise<void> {
    await this.sourceFor(sessionID).ctx.session.interrupt({ sessionID });
  }

  async compact(sessionID: string): Promise<void> {
    const { session } = this.sourceFor(sessionID).ctx;
    if (!session.compact) throw new Error("This OpenCode version cannot summarize conversations");
    await session.compact({ sessionID });
  }

  async permissionReply(sessionID: string, requestID: string, decision: Decision): Promise<void> {
    await this.sourceFor(sessionID).ctx.permission.reply({ sessionID, requestID, decision });
  }

  async formReply(sessionID: string, formID: string, answer: FormAnswer): Promise<void> {
    await this.sourceFor(sessionID).ctx.session.form.reply({ sessionID, formID, answer });
  }

  async formCancel(sessionID: string, formID: string): Promise<void> {
    await this.sourceFor(sessionID).ctx.session.form.cancel({ sessionID, formID });
  }
}
