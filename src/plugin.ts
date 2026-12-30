// Workstead — OpenCode 2.7 server plugin.
// One OpenCode server process hosts several locations (projects) and loads this plugin
// once per location. A process-wide host folds every location's events into one store,
// and a single HTTP server shows the location with the most recent activity.
// When the plugin file changes, the host retires the old generation (hot reload).

import { randomUUID } from "node:crypto";
import { appendFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Plugin } from "@opencode/plugin"; // types only: an installed copy needs no other package
import { isLoopback, isOpenCodeServiceDir, loadConfig } from "./config.ts";
import { OfficeHost } from "./host.ts";
import { startOfficeServer, type OfficeServer } from "./server.ts";
import { STAFF } from "./staff.ts";

interface HostSlot {
  build: string;
  host: OfficeHost;
  /** setups that hold this slot but have not attached their location yet */
  joining: number;
  capture: boolean;
  /** set while an older generation is being retired */
  retiring?: Promise<void>;
  server?: OfficeServer;
  starting?: Promise<void>;
}

const KEY = Symbol.for("workstead.host");
const g = globalThis as unknown as Record<symbol, HostSlot | undefined>;
const BUILD = randomUUID();
const EVENT_FILE = join(tmpdir(), "workstead-events.jsonl");
const PERM_FILE = join(tmpdir(), "workstead-perm.jsonl");
const EVENT_CAP = 400;

/** Debug sampling: keep the first raw events for diagnosing real payloads (only when options.debug is on). */
function eventCapture(): (raw: unknown, directory: string) => void {
  let count = 0;
  try {
    writeFileSync(EVENT_FILE, "");
    writeFileSync(PERM_FILE, "");
  } catch {
    // best effort
  }
  return (raw, directory) => {
    if (count >= EVENT_CAP) return;
    count++;
    try {
      appendFileSync(EVENT_FILE, JSON.stringify({ at: Date.now(), directory, event: raw }) + "\n");
    } catch {
      // best effort
    }
  };
}

async function retire(slot: HostSlot): Promise<void> {
  try {
    slot.host.detachAll();
  } catch {
    // old generation may already be gone
  }
  const server = slot.server;
  slot.server = undefined;
  if (server) {
    try {
      await server.close();
    } catch {
      // ignore
    }
  }
}

function createSlot(dataFile: string): HostSlot {
  return { build: BUILD, host: new OfficeHost(STAFF, (message) => console.warn(`[workstead] ${message}`), dataFile), joining: 0, capture: false };
}

function withDebug(slot: HostSlot, debug: boolean): HostSlot {
  if (debug && !slot.capture) {
    slot.capture = true;
    slot.host.setEventSink(eventCapture());
  }
  return slot;
}

/**
 * The process-wide slot for this module generation. A hot reload evaluates this file again
 * (new BUILD, fresh module) while the previous generation may never be disposed: the first new
 * setup retires the old host and carries all of its locations over, so no project disappears
 * from the office just because its location did not reload in the same wave.
 */
async function slotFor(debug: boolean, dataFile: string): Promise<HostSlot> {
  for (let attempt = 0; attempt < 10; attempt++) {
    const current = g[KEY];
    if (current && current.build === BUILD) return withDebug(current, debug);
    if (current?.retiring) {
      await current.retiring.catch(() => {});
      continue;
    }
    if (!current) {
      const slot = createSlot(dataFile);
      g[KEY] = slot;
      return withDebug(slot, debug);
    }
    const carried = current.host.locations();
    current.retiring = retire(current);
    await current.retiring.catch(() => {});
    if (g[KEY] === current) g[KEY] = undefined;
    const slot = g[KEY] ?? createSlot(dataFile);
    g[KEY] = slot;
    for (const location of carried) {
      if (slot.host.hasLocation(location.directory)) continue;
      try {
        await slot.host.addLocation(location.ctx);
      } catch (err) {
        console.warn(`[workstead] could not carry over ${location.directory}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    return withDebug(slot, debug);
  }
  throw new Error("could not acquire the Workstead host slot");
}

const plugin: Plugin.Plugin = {
  id: "workstead",
  async setup(ctx) {
    const directory = ctx.location?.directory ?? "";
    // OpenCode also loads global plugins for its own config/data locations; only a project owns the office.
    if (isOpenCodeServiceDir(directory)) return async () => {};

    const cfg = loadConfig(ctx.options);
    const slot = await slotFor(cfg.debug, cfg.dataFile);
    slot.host.store.privacy = cfg.privacy;
    slot.joining++;

    // Debug only: record every permission evaluation (action, resources, resulting effect) to diagnose rule handling.
    if (cfg.debug) {
      try {
        await ctx.permission.hook("evaluate", (event) => {
          try {
            appendFileSync(
              PERM_FILE,
              JSON.stringify({
                at: Date.now(),
                directory,
                sessionID: event.sessionID,
                agent: event.agent,
                action: event.action,
                resources: (event.resources ?? []).map((r) => String(r).slice(0, 90)),
                effect: event.effect,
                message: event.message,
              }) + "\n",
            );
          } catch {
            // best effort
          }
        });
      } catch (err) {
        console.warn(`[workstead] permission.hook(evaluate) unavailable: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    try {
      await slot.host.addLocation(ctx);
    } finally {
      slot.joining--;
    }

    if (!slot.server && !slot.starting) {
      slot.starting = startOfficeServer(slot.host, {
        ...cfg,
        webDir: join(import.meta.dirname, "..", "web"),
        skinsDirs: [join(dirname(cfg.dataFile), "skins"), join(import.meta.dirname, "..", "skins")],
        log: (message) => console.warn(`[workstead] ${message}`),
      })
        .then((server) => {
          slot.server = server;
          if (!isLoopback(cfg.host)) console.warn(`[workstead] ${cfg.host} can be reached from other computers and there is no sign-in: anyone who can open the office can give your agents work and approve commands.`);
          console.log(`[workstead] office open at ${server.url} (${slot.host.store.focusDirectory() ?? directory})`);
        })
        .catch((err: unknown) => {
          // A busy port (another OpenCode process, or the mock dev server) must not break the host.
          console.error(`[workstead] could not open the office on ${cfg.host}:${cfg.port}: ${err instanceof Error ? err.message : String(err)}`);
        })
        .finally(() => {
          slot.starting = undefined;
        });
    }
    await slot.starting;

    return async () => {
      // A newer generation may have carried this location over, so look at the slot in charge now.
      // The office closes with its last location, not with the last setup: carried ones count too.
      slot.host.removeLocation(ctx);
      const current = g[KEY];
      if (!current) return;
      current.host.removeLocation(ctx);
      if (current.retiring || current.joining > 0 || current.host.locationCount > 0) return;
      g[KEY] = undefined;
      await retire(current);
    };
  },
};

export default plugin;
