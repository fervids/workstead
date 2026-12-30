// Local art skins: skins/<id>/manifest.json plus one PNG atlas. Skins are optional, never committed
// (most packs forbid redistribution), and only replace pictures: the floor map and behaviour stay the same.

import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { asNumber, asRecord, asString } from "./util.ts";

export interface SkinFrame {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** What the browser needs to draw a skin. Built field by field, so nothing else in a manifest gets through. */
export interface Skin {
  id: string;
  name: string;
  author?: string;
  /** role (desk, chair, monitor, …) -> frame */
  roles: Record<string, SkinFrame>;
  /** small things that vary per desk */
  ornaments: SkinFrame[];
  /** the monitor's display area, relative to its frame: status colours are drawn there */
  screen?: SkinFrame;
  /** px the seated character sits higher, for desks with a deep top */
  seatLift: number;
}

export interface LoadedSkin {
  skin: Skin;
  atlas: Buffer;
}

export const SKIN_ROLES = ["desk", "chair", "monitor", "keyboard", "mug", "plant", "cornerPlant", "planter", "cat", "bookcase", "sofa", "coffee"] as const;

const ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const ATLAS = /^[A-Za-z0-9][A-Za-z0-9_-]*\.png$/;
const MAX_MANIFEST = 256 * 1024;
const MAX_ATLAS = 4 * 1024 * 1024;
const MAX_SKINS = 20;
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

function readRegular(path: string, max: number): Buffer {
  const stat = lstatSync(path); // lstat: a link could point outside the skin folder
  if (!stat.isFile() || stat.size > max) throw new Error(`${path} is not a regular file under ${max} bytes`);
  return readFileSync(path);
}

function frameOf(raw: unknown, width: number, height: number): SkinFrame | undefined {
  const r = asRecord(raw);
  const [x, y, w, h] = [r.x, r.y, r.w, r.h].map(asNumber);
  if (x === undefined || y === undefined || w === undefined || h === undefined) return undefined;
  if (![x, y, w, h].every(Number.isInteger) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > width || y + h > height) return undefined;
  return { x, y, w, h };
}

export function loadSkin(dir: string, id: string): LoadedSkin {
  const m = asRecord(JSON.parse(readRegular(join(dir, id, "manifest.json"), MAX_MANIFEST).toString("utf8")));
  const file = asString(m.atlas) ?? "";
  if (!ATLAS.test(file)) throw new Error("atlas must be the name of a .png file in the skin folder");
  const atlas = readRegular(join(dir, id, file), MAX_ATLAS);
  if (atlas.length < 24 || !atlas.subarray(0, 8).equals(PNG)) throw new Error("atlas is not a PNG");
  const width = atlas.readUInt32BE(16);
  const height = atlas.readUInt32BE(20);

  const frames = asRecord(m.frames);
  const named = (name: unknown, where: string): SkinFrame => {
    const frame = typeof name === "string" && Object.hasOwn(frames, name) ? frameOf(frames[name], width, height) : undefined;
    if (!frame) throw new Error(`${where} needs a frame that lies inside the atlas`);
    return frame;
  };
  const wanted = asRecord(m.roles);
  const roles: Record<string, SkinFrame> = {};
  for (const role of SKIN_ROLES) if (wanted[role] !== undefined) roles[role] = named(wanted[role], `role "${role}"`);
  if (!Object.keys(roles).length) throw new Error("no known roles");
  const ornaments = Array.isArray(m.ornaments) ? m.ornaments.slice(0, 12).map((name: unknown) => named(name, "ornaments")) : [];
  return {
    skin: {
      id,
      name: (asString(m.name) ?? id).slice(0, 60),
      author: asString(m.author)?.slice(0, 60),
      roles,
      ornaments,
      screen: roles.monitor ? frameOf(m.screen, roles.monitor.w, roles.monitor.h) : undefined,
      seatLift: Math.max(0, Math.min(12, Math.round(asNumber(m.seatLift) ?? 0))),
    },
    atlas,
  };
}

/** Every usable skin. A broken one is reported and left out; a missing folder just means the drawn look. */
export function loadSkins(dir: string, log: (message: string) => void = () => {}): Map<string, LoadedSkin> {
  const out = new Map<string, LoadedSkin>();
  let ids: string[];
  try {
    ids = readdirSync(dir, { withFileTypes: true }).filter((e) => e.isDirectory() && ID.test(e.name)).map((e) => e.name).sort();
  } catch {
    return out;
  }
  for (const id of ids.slice(0, MAX_SKINS)) {
    try {
      out.set(id, loadSkin(dir, id));
    } catch (err) {
      log(`skin "${id}" skipped: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return out;
}
