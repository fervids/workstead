import { homedir } from "node:os";
import { join, resolve } from "node:path";

export interface OfficeConfig {
  port: number;
  host: string;
  /** append raw OpenCode events to <tmp>/workstead-events.jsonl for diagnosis */
  debug: boolean;
  /** "minimal" hides free text (bubbles, titles, paths, costs) in the snapshot and SSE */
  privacy: "full" | "minimal";
  /** where the team, their desks and the chosen project are saved */
  dataFile: string;
}

export const DEFAULT_PORT = 4780;
export const DEFAULT_HOST = "127.0.0.1";

/** Only this computer can reach the office on these addresses. */
export function isLoopback(host: string): boolean {
  return ["localhost", "127.0.0.1", "::1"].includes(host.toLowerCase());
}

// OpenCode loads global plugins for its own config/data locations too (e.g. ~/.config/opencode).
// Those are not projects, so they must never start the office or claim its port.
export function isOpenCodeServiceDir(directory: string | undefined): boolean {
  if (!directory) return false;
  const home = homedir();
  const norm = (p: string) => resolve(p).replace(/[\\/]+$/, "").toLowerCase();
  const own = norm(directory);
  return [
    join(home, ".config", "opencode"),
    join(home, ".local", "share", "opencode"),
    join(home, ".local", "state", "opencode"),
    join(home, ".cache", "opencode"),
  ]
    .map(norm)
    .some((service) => own === service);
}

function toPort(v: unknown): number | undefined {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return typeof n === "number" && Number.isInteger(n) && n >= 0 && n <= 65535 ? n : undefined;
}

function nonEmpty(v: unknown): string | undefined {
  return typeof v === "string" && v.trim() !== "" ? v.trim() : undefined;
}

function toBool(v: unknown): boolean | undefined {
  if (typeof v === "boolean") return v;
  if (v === "1" || v === "true") return true;
  if (v === "0" || v === "false") return false;
  return undefined;
}

function toPrivacy(v: unknown): "full" | "minimal" | undefined {
  return v === "minimal" ? "minimal" : v === "full" ? "full" : undefined;
}

// Plugin options win, then WORKSTEAD_PORT / WORKSTEAD_HOST / WORKSTEAD_DEBUG, then defaults.
export function loadConfig(
  options?: Readonly<Record<string, unknown>>,
  env: Record<string, string | undefined> = process.env,
): OfficeConfig {
  return {
    port: toPort(options?.port) ?? toPort(env.WORKSTEAD_PORT) ?? DEFAULT_PORT,
    host: nonEmpty(options?.host) ?? nonEmpty(env.WORKSTEAD_HOST) ?? DEFAULT_HOST,
    debug: toBool(options?.debug) ?? toBool(env.WORKSTEAD_DEBUG) ?? false,
    privacy: toPrivacy(options?.privacy) ?? toPrivacy(env.WORKSTEAD_PRIVACY) ?? "full",
    dataFile: nonEmpty(options?.dataFile) ?? nonEmpty(env.WORKSTEAD_DATA) ?? join(homedir(), ".config", "workstead", "office.json"),
  };
}
