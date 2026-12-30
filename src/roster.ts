// Who works in each project (names, looks and desks) and how the project list is arranged,
// saved in one small JSON file so the office is the same after a restart. Employees hired in the office are also OpenCode agents: the
// host registers them through ctx.agent.transform, so nobody's opencode.json is edited.

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { ModelRefLite } from "./context.ts";
import { LEAD_ID, STAFF, type StaffMember } from "./staff.ts";
import { asRecord, asString, dirKey } from "./util.ts";

/** Desks on the floor. web/sim.js draws exactly this many. */
export const DESK_COUNT = 12;
const MAX_EMPLOYEES = 40;
const MAX_PROJECTS = 100;
/** 2: the team has a lead developer. 3: every project has its own team. */
const FILE_VERSION = 3;
export const LIMITS = { name: 24, role: 28, blurb: 140, instructions: 8000 } as const;

export const LOOK_CUTS = ["short", "long", "bun", "curly", "cap", "bald"] as const;

/** How a character is drawn. Colours are #rrggbb. */
export interface Look {
  skin: string;
  hair: string;
  shirt: string;
  cut: (typeof LOOK_CUTS)[number];
  extra: "none" | "glasses" | "headphones";
}

/** A model someone was given, with its name for display. */
export interface EmployeeModel extends ModelRefLite {
  name: string;
}

export interface Employee extends StaffMember {
  /** desk number, or null for someone without a desk */
  desk: number | null;
  look?: Look;
  /** what their OpenCode agent is told by the office */
  instructions?: string;
  /** they use an agent the user already had: the instructions are added to its own */
  ownAgent?: boolean;
  /** missing: OpenCode decides */
  model?: EmployeeModel;
}

export interface EmployeeInput {
  name?: unknown;
  role?: unknown;
  blurb?: unknown;
  instructions?: unknown;
  look?: unknown;
  /** null goes back to the model OpenCode picks */
  model?: unknown;
}

export class RosterError extends Error {}

const HEX = /^#[0-9a-f]{6}$/i;

function toLook(raw: unknown): Look | undefined {
  const r = asRecord(raw);
  const cut = LOOK_CUTS.find((c) => c === r.cut);
  const extra = (["none", "glasses", "headphones"] as const).find((e) => e === r.extra);
  const color = (v: unknown) => (typeof v === "string" && HEX.test(v) ? v.toLowerCase() : undefined);
  const [skin, hair, shirt] = [color(r.skin), color(r.hair), color(r.shirt)];
  return cut && extra && skin && hair && shirt ? { skin, hair, shirt, cut, extra } : undefined;
}

function toModel(raw: unknown): EmployeeModel | undefined {
  const r = asRecord(raw);
  const [id, providerID] = [asString(r.id), asString(r.providerID)];
  return id && providerID ? { id, providerID, name: asString(r.name) ?? id } : undefined;
}

/** One line of text, without control characters. */
const line = (v: unknown) => (typeof v === "string" ? v.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim() : undefined);

function checked(v: unknown, field: keyof typeof LIMITS, required: boolean): string {
  const text = (field === "instructions" ? asString(v)?.trim() : line(v)) ?? "";
  if (required && !text) throw new RosterError(`${field} is required`);
  if (text.length > LIMITS[field]) throw new RosterError(`${field} is too long (${LIMITS[field]} characters max)`);
  return text;
}

const slug = (text: string) =>
  text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40);

const inRange = (desk: unknown): desk is number => typeof desk === "number" && Number.isInteger(desk) && desk >= 0 && desk < DESK_COUNT;

/** How the user arranged the project list. Every entry is a directory. */
export interface ProjectPrefs {
  /** the order they were dragged into; others follow by name */
  order: string[];
  onTop: string[];
  hidden: string[];
  /** taken off the list for good, although OpenCode may still know them */
  removed: string[];
}

const without = (list: string[], directory: string) => list.filter((d) => dirKey(d) !== dirKey(directory));

/** The office made this person's agent; the others use one the user already has. */
export const isCreated = (p: Employee): boolean => p.instructions !== undefined && !p.ownAgent;

/** The people of one project. */
export class Team {
  private people: Employee[];
  /** changed since the project started with the shared team */
  own: boolean;
  private readonly save: () => void;

  constructor(people: readonly Employee[], own: boolean, save: () => void) {
    this.people = people.map((p) => ({ ...p }));
    this.own = own;
    this.save = save;
  }

  list(): readonly Employee[] {
    return this.people;
  }

  /** Everyone with a desk, in desk order. */
  seated(): (Employee & { desk: number })[] {
    return this.people.filter((p): p is Employee & { desk: number } => p.desk !== null).sort((a, b) => a.desk - b.desk);
  }

  /** Employees whose OpenCode agent exists only because the office created it. */
  created(): Employee[] {
    return this.people.filter(isCreated);
  }

  get(id: string): Employee | undefined {
    return this.people.find((p) => p.id === id);
  }

  private require(id: string): Employee {
    const person = this.get(id);
    if (!person) throw new RosterError("Unknown employee");
    return person;
  }

  private freeDesk(wanted?: unknown): number {
    const taken = new Set(this.people.map((p) => p.desk));
    if (inRange(wanted) && !taken.has(wanted)) return wanted;
    for (let desk = 0; desk < DESK_COUNT; desk++) if (!taken.has(desk)) return desk;
    throw new RosterError("Every desk is taken. Send someone home first.");
  }

  /** Swap the people list, and take it back if it cannot be saved. */
  private commit(change: () => void): void {
    const before = this.people.map((p) => ({ ...p }));
    const { own } = this;
    try {
      change();
      this.own = true;
      this.save();
    } catch (err) {
      this.people = before;
      this.own = own;
      throw err;
    }
  }

  /**
   * Hire someone. With `agent` they are an agent OpenCode already has; without it a new agent is created.
   * `taken` lists the agent ids OpenCode knows, so a new employee never overrides one of them.
   */
  hire(input: EmployeeInput, options: { agent?: string; desk?: unknown; taken?: readonly string[] } = {}): Employee {
    if (this.people.length >= MAX_EMPLOYEES) throw new RosterError(`The office is full (${MAX_EMPLOYEES} employees max)`);
    const name = checked(input.name, "name", true);
    const role = checked(input.role, "role", true);
    const blurb = checked(input.blurb, "blurb", false);
    const look = toLook(input.look);
    const desk = this.freeDesk(options.desk);
    let id = options.agent;
    let instructions: string | undefined;
    if (id) {
      if (this.get(id)) throw new RosterError("This agent already works here");
    } else {
      instructions = checked(input.instructions, "instructions", true);
      const used = new Set([...(options.taken ?? []), ...this.people.map((p) => p.id)]);
      const base = slug(role) || slug(name) || "employee";
      id = base;
      for (let n = 2; used.has(id); n++) id = `${base}-${n}`;
    }
    const person: Employee = { id, name, role, blurb, desk, look, instructions, model: toModel(input.model) };
    this.commit(() => { this.people.push(person); });
    return person;
  }

  update(id: string, input: EmployeeInput): Employee {
    const person = this.require(id);
    const next: Partial<Employee> = {
      name: checked(input.name ?? person.name, "name", true),
      role: checked(input.role ?? person.role, "role", true),
      blurb: checked(input.blurb ?? person.blurb, "blurb", false),
      look: input.look === undefined ? person.look : toLook(input.look) ?? person.look,
      model: input.model === undefined ? person.model : toModel(input.model),
    };
    if (input.instructions !== undefined) {
      const own = person.instructions === undefined || person.ownAgent === true;
      const text = checked(input.instructions, "instructions", !own);
      Object.assign(next, own ? { instructions: text || undefined, ownAgent: text ? true : undefined } : { instructions: text });
    }
    this.commit(() => { Object.assign(this.require(id), next); });
    return this.require(id);
  }

  /** Move to a desk. Whoever sits there takes the old one. */
  move(id: string, desk: unknown): void {
    if (!inRange(desk)) throw new RosterError("Unknown desk");
    const person = this.require(id);
    const other = this.people.find((p) => p.desk === desk && p !== person);
    this.commit(() => {
      if (other) other.desk = person.desk;
      person.desk = desk;
    });
  }

  /** Give up the desk. The employee and their OpenCode conversations stay. */
  sendHome(id: string): void {
    const person = this.require(id);
    this.commit(() => { person.desk = null; });
  }

  bringBack(id: string, desk?: unknown): void {
    const person = this.require(id);
    if (person.desk !== null) return;
    const free = this.freeDesk(desk);
    this.commit(() => { person.desk = free; });
  }

  /** Remove someone for good. Their OpenCode conversations are not touched. */
  remove(id: string): void {
    const person = this.require(id);
    if (person.desk !== null) throw new RosterError("Send them home first");
    this.commit(() => { this.people = this.people.filter((p) => p !== person); });
  }
}

function toEmployees(raw: readonly unknown[]): Employee[] {
  const people: Employee[] = [];
  for (const item of raw.slice(0, MAX_EMPLOYEES)) {
    const r = asRecord(item);
    const id = asString(r.id);
    const name = line(r.name);
    if (!id || !name || people.some((p) => p.id === id)) continue;
    const desk = inRange(r.desk) && !people.some((p) => p.desk === r.desk) ? r.desk : null;
    people.push({
      id, name, role: line(r.role) ?? "", blurb: line(r.blurb) ?? "", desk,
      look: toLook(r.look), instructions: asString(r.instructions), model: toModel(r.model),
      ...(r.ownAgent === true ? { ownAgent: true } : {}),
    });
  }
  return people;
}

const toDirectories = (raw: unknown): string[] => (Array.isArray(raw) ? raw.filter((d): d is string => asString(d) !== undefined) : []);

export class Roster {
  /** who a project starts with: the standard team, or the one team saved before projects had their own */
  private starter: Employee[];
  private readonly teams = new Map<string, { directory: string; team: Team }>();
  /** project the office is pinned to; undefined follows the latest activity */
  project?: string;
  /** projects the user added; OpenCode may not have worked in them yet */
  projects: string[] = [];
  prefs: ProjectPrefs = { order: [], onTop: [], hidden: [], removed: [] };
  private readonly file?: string;
  private readonly log: (message: string) => void;

  /** Without a file the roster lives in memory only (tests). */
  constructor(options: { file?: string; staff?: readonly StaffMember[]; log?: (message: string) => void } = {}) {
    this.file = options.file;
    this.log = options.log ?? (() => {});
    this.starter = (options.staff ?? STAFF).map((m, desk) => ({ ...m, desk: desk < DESK_COUNT ? desk : null }));
    this.load();
  }

  private load(): void {
    if (!this.file) return;
    let raw: Record<string, unknown>;
    try {
      raw = asRecord(JSON.parse(readFileSync(this.file, "utf8")));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") return;
      this.log(`could not read ${this.file}, starting with the standard team: ${err instanceof Error ? err.message : String(err)}`);
      // Keep the unreadable file: the next save would otherwise replace it.
      try { renameSync(this.file, `${this.file}.broken`); } catch { /* best effort */ }
      return;
    }
    this.project = asString(raw.project);
    this.projects = toDirectories(raw.projects).slice(0, MAX_PROJECTS);
    const prefs = asRecord(raw.prefs);
    this.prefs = { order: toDirectories(prefs.order), onTop: toDirectories(prefs.onTop), hidden: toDirectories(prefs.hidden), removed: toDirectories(prefs.removed) };
    for (const item of Array.isArray(raw.teams) ? raw.teams : []) {
      const { directory, employees } = asRecord(item);
      if (asString(directory) && Array.isArray(employees)) this.setTeam(directory, toEmployees(employees), true);
    }
    // Before version 3 everyone worked in every project, so every project starts with those people.
    const shared = raw.starter ?? raw.employees;
    if (!Array.isArray(shared)) return;
    const people = toEmployees(shared);
    // A team saved before there was a lead developer gets one, once. Removing them later is final.
    const lead = STAFF.find((m) => m.id === LEAD_ID);
    if (lead && !(Number(raw.version) >= 2) && people.length < MAX_EMPLOYEES && !people.some((p) => p.id === LEAD_ID)) {
      const free = Array.from({ length: DESK_COUNT }, (_, desk) => desk).find((desk) => !people.some((p) => p.desk === desk));
      people.push({ ...lead, desk: free ?? null });
    }
    this.starter = people;
  }

  /** Write to a temporary file first, so a crash never leaves half a roster behind. */
  save(): void {
    if (!this.file) return;
    mkdirSync(dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    const teams = [...this.teams.values()].filter((t) => t.team.own).map((t) => ({ directory: t.directory, employees: t.team.list() }));
    writeFileSync(tmp, `${JSON.stringify({ version: FILE_VERSION, project: this.project, projects: this.projects, prefs: this.prefs, starter: this.starter, teams }, null, 2)}\n`);
    renameSync(tmp, this.file);
  }

  private setTeam(directory: string, people: readonly Employee[], own: boolean): Team {
    const team = new Team(people, own, () => this.save());
    this.teams.set(dirKey(directory), { directory, team });
    return team;
  }

  /** The people of a project. A project nobody changed yet has the starting team. */
  team(directory = ""): Team {
    return this.teams.get(dirKey(directory))?.team ?? this.setTeam(directory, this.starter, false);
  }

  addProject(directory: string): void {
    if (this.projects.length >= MAX_PROJECTS) throw new RosterError(`That is enough projects (${MAX_PROJECTS} max)`);
    this.change({ projects: [...without(this.projects, directory), directory] }, {
      hidden: without(this.prefs.hidden, directory), removed: without(this.prefs.removed, directory),
    });
  }

  /** Take a project off the list. Its team stays saved for when it is added again; the folder is not touched. */
  removeProject(directory: string): void {
    const { order, onTop, hidden, removed } = this.prefs;
    this.change({ projects: without(this.projects, directory) }, {
      order: without(order, directory), onTop: without(onTop, directory), hidden: without(hidden, directory), removed: [...without(removed, directory), directory],
    });
  }

  /** Put a project on one of the lists, or take it off. */
  mark(list: "onTop" | "hidden", directory: string, on: boolean): void {
    this.change({}, { [list]: [...without(this.prefs[list], directory), ...(on ? [directory] : [])] });
  }

  arrange(order: string[]): void {
    this.change({}, { order });
  }

  private change(next: { projects?: string[] }, prefs: Partial<ProjectPrefs>): void {
    const before = { projects: this.projects, prefs: this.prefs };
    this.projects = next.projects ?? this.projects;
    this.prefs = { ...this.prefs, ...prefs };
    try {
      this.save();
    } catch (err) {
      Object.assign(this, before);
      throw err;
    }
  }

  pin(project: string | undefined): void {
    this.project = project;
    this.save();
  }
}
