// Turns your own download of the Studio 08 free sample into a local skin:  npm run skin:studio08 [folder]
// The pack may not be redistributed, so the skin is written outside the repository, to ~/.config/workstead/skins. Get it from https://oppieh.itch.io/studio-08-office

import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { loadConfig } from "../src/config.ts";
import { loadSkin } from "../src/skins.ts";

const root = join(import.meta.dirname, "..");
const source = process.argv[2] ?? join(root, "assets/raw/studio-08/extracted/Studio08-Office-Free-Sample");
const skins = join(dirname(loadConfig().dataFile), "skins");
const target = join(skins, "studio-08");

let sheet: { frames: Record<string, { x: number; y: number; w: number; h: number }> };
try {
  sheet = JSON.parse(readFileSync(join(source, "Sheet.json"), "utf8"));
} catch {
  console.error(`No Studio 08 sample found in ${source}\nDownload it from https://oppieh.itch.io/studio-08-office, unzip it, and pass its folder.`);
  process.exit(1);
}

const manifest = {
  name: "Studio 08",
  author: "oppieh",
  source: "https://oppieh.itch.io/studio-08-office",
  license: "Personal and commercial use. Do not resell or redistribute the assets as standalone files.",
  atlas: "Sheet.png",
  frames: Object.fromEntries(Object.entries(sheet.frames).map(([id, { x, y, w, h }]) => [id, { x, y, w, h }])),
  roles: {
    desk: "oak_desk", chair: "teal_chair_front", monitor: "display_sunset", keyboard: "keyboard", mug: "mug_teal",
    plant: "cactus", cornerPlant: "fan", planter: "planter", cat: "studio_cat", bookcase: "bookcase_low",
  },
  ornaments: ["books", "pencil_cup", "desk_phone", "cactus", "desk_lamp"],
  screen: { x: 1, y: 2, w: 18, h: 8 },
  seatLift: 6,
};

mkdirSync(target, { recursive: true });
copyFileSync(join(source, "Sheet.png"), join(target, "Sheet.png"));
writeFileSync(join(target, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
loadSkin(skins, "studio-08"); // fail here rather than in the office
console.log(`Studio 08 skin ready in ${target}\nReload the office page and pick it under "Look".`);
