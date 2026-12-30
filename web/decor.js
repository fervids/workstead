// The room itself: walls, windows, floor and furniture, all code-drawn pixels.
// paintBackground is cached by room.js; the other pieces are drawn every frame because people walk around them.

import { COLS, DESKS, DOCK, FURNITURE, ROWS, TILE } from "./sim.js";

export const ROOM_W = COLS * TILE;
export const ROOM_H = ROWS * TILE;
export const WALL_H = 3 * TILE;
const WINDOWS = [120, 216, 328];     // centres
const SHADOW = "rgba(30, 18, 8, 0.35)";

export const SKIES = {
  dawn: { sky: ["#f3b28a", "#f7d3a6"], land: "#6d8f63", city: "#b98a78", cloud: "#ffe3cc", beam: "rgba(255, 190, 130, 0.10)", tint: "rgba(255, 150, 90, 0.08)" },
  day: { sky: ["#8ec8e8", "#a9d8ee"], land: "#5d9b6a", city: "#7fa9bf", cloud: "#eef8fc", beam: "rgba(255, 240, 190, 0.10)", tint: "" },
  dusk: { sky: ["#c96f6a", "#efa765"], land: "#54705a", city: "#7a4a56", cloud: "#f4c39a", beam: "rgba(255, 160, 90, 0.12)", tint: "rgba(120, 50, 60, 0.16)" },
  night: { sky: ["#141b33", "#1f2a4a"], land: "#1d2f2c", city: "#0f1528", cloud: "#2b375c", beam: "", tint: "rgba(12, 16, 44, 0.42)" },
};

export function phaseOf(hour) {
  if (hour >= 5 && hour < 7) return "dawn";
  if (hour >= 7 && hour < 17) return "day";
  if (hour >= 17 && hour < 19) return "dusk";
  return "night";
}

export const painter = (g) => (x, y, w, h, color) => { g.fillStyle = color; g.fillRect(x, y, w, h); };

/** Left edge and floor line of a piece of furniture. */
const spot = (piece) => ({ x: piece.col * TILE, y: (piece.row + 1) * TILE });

function paintRug(px, x, y, w, h, [edge, main, inner, stripe]) {
  px(x + 2, y, w - 4, h, edge); px(x, y + 2, w, h - 4, edge);
  px(x + 3, y + 3, w - 6, h - 6, main);
  px(x + 6, y + 6, w - 12, h - 12, inner);
  px(x + 8, y + 8, w - 16, 1, stripe); px(x + 8, y + h - 9, w - 16, 1, stripe);
  px(x + 8, y + 8, 1, h - 16, stripe); px(x + w - 9, y + 8, 1, h - 16, stripe);
}

function paintFloor(px) {
  // staggered oak planks in slightly different tones
  const tones = ["#7a4f2d", "#7f5330", "#764b2a", "#7c512f"];
  for (let y = WALL_H, i = 0; y < ROOM_H; y += 8, i++) {
    const shift = (i * 37) % 48;
    for (let x = shift - 48, k = 0; x < ROOM_W; x += 48, k++) {
      px(x, y, 48, 8, tones[(i * 3 + k * 5) % 4]);
      px(x, y, 1, 8, "#694325");
    }
    px(0, y, ROOM_W, 1, "#694325");
    for (let x = (i * 53) % 71; x < ROOM_W; x += 71) px(x, y + 4, 9, 1, "#87593a");
  }
  // kitchen tiles
  const kx = FURNITURE.fridge.col * TILE - 8;
  const kh = 5 * TILE;
  for (let y = 0; y < kh; y += 8) for (let x = 0; x < ROOM_W - kx; x += 8) px(kx + x, WALL_H + y, 8, 8, (x + y) % 16 ? "#b9ab93" : "#a4957d");
  px(kx - 2, WALL_H, 2, kh + 2, "#5b3a20"); px(kx, WALL_H + kh, ROOM_W - kx, 2, "#5b3a20");
  // doormat, mats under the desks, then the meeting and lounge rugs
  for (const d of DESKS) {
    const [x, y] = [d.col * TILE - 6, d.row * TILE - 12];
    px(x + 2, y, 56, 32, "#4d5a58"); px(x, y + 2, 60, 28, "#4d5a58"); px(x + 2, y + 2, 56, 28, "#5b6a67");
  }
  px(268, WALL_H + 3, 24, 8, "#5f4a3a"); px(270, WALL_H + 5, 20, 4, "#7d644e");
  paintRug(px, 23 * TILE + 2, 10 * TILE + 2, 7 * TILE - 4, 4 * TILE - 6, ["#33406a", "#46568a", "#3d4c7c", "#7f90c4"]);
  paintRug(px, 23 * TILE - 6, 16 * TILE - 6, 8 * TILE + 8, 4 * TILE + 2, ["#37554e", "#4d736a", "#446860", "#6f9a8c"]);
  paintRug(px, 22 * TILE + 6, 21 * TILE + 6, 7 * TILE + 4, 4 * TILE - 10, ["#5a3344", "#7d4a5e", "#6b3e50", "#b0798d"]);
}

function paintWall(px) {
  px(0, 0, ROOM_W, WALL_H - 4, "#2f3843");
  for (let x = 4; x < ROOM_W; x += 12) px(x, 2, 1, 32, "#333d49"); // faint wallpaper stripe
  // wainscot and skirting
  px(0, 33, ROOM_W, 11, "#3d342d"); px(0, 32, ROOM_W, 2, "#5e4a39");
  for (let x = 0; x < ROOM_W; x += 16) px(x + 15, 35, 1, 9, "#322a24");
  px(0, 0, ROOM_W, 2, "#48525f");
  px(0, WALL_H - 4, ROOM_W, 4, "#4a3626"); px(0, WALL_H - 4, ROOM_W, 1, "#6a5039");
  px(0, WALL_H, ROOM_W, 2, SHADOW);
  // a wide landscape painting
  px(12, 8, 66, 22, "#54341c"); px(12, 8, 66, 1, "#8a5a33"); px(14, 10, 62, 18, "#8ec8e8"); px(14, 16, 62, 6, "#f7d3a6");
  px(55, 12, 6, 6, "#ffe9a8"); px(54, 13, 8, 4, "#ffe9a8"); px(20, 12, 10, 2, "#eef8fc"); px(23, 11, 5, 1, "#eef8fc");
  px(24, 17, 14, 8, "#7f8fae"); px(27, 14, 8, 3, "#7f8fae"); px(29, 13, 4, 2, "#eef8fc"); px(38, 19, 12, 6, "#94a3bd");
  px(14, 21, 62, 7, "#5d9b6a"); px(14, 24, 62, 4, "#4a7f56"); px(44, 23, 14, 2, "#8ec8e8"); px(48, 25, 16, 3, "#8ec8e8");
  // the door
  px(266, 8, 28, 40, "#4a3322"); px(268, 10, 24, 38, "#8a5a33"); px(268, 10, 24, 1, "#b07c4c"); px(271, 13, 18, 13, "#a8cfe0"); px(271, 13, 18, 1, "#d8eef6"); px(279, 13, 2, 13, "#6d4526");
  px(271, 29, 18, 16, "#7a4e2b"); px(288, 28, 2, 3, "#f0c060"); px(273, 1, 14, 6, "#26312b"); px(275, 3, 10, 2, "#7df08a");
  // windows (paintSky fills the glass)
  for (const cx of WINDOWS) {
    px(cx - 24, 7, 48, 34, "#5a4634"); px(cx - 24, 7, 48, 1, "#7a614a");
    px(cx - 27, 5, 54, 2, "#8a6a4a");
    px(cx - 28, 7, 6, 27, "#8c4f45"); px(cx - 26, 7, 1, 27, "#a5655a"); px(cx - 28, 32, 6, 2, "#6f3b34");
    px(cx + 22, 7, 6, 27, "#8c4f45"); px(cx + 25, 7, 1, 27, "#a5655a"); px(cx + 22, 32, 6, 2, "#6f3b34");
    px(cx - 26, 40, 52, 3, "#7d624a"); px(cx - 26, 42, 52, 1, "#5a4634");
  }
  // whiteboard
  px(151, 9, 34, 28, "#8a8f96"); px(153, 11, 30, 24, "#eef0ea");
  px(156, 15, 12, 1, "#4a78b5"); px(156, 19, 18, 1, "#7d8590"); px(156, 23, 9, 1, "#7d8590");
  px(172, 25, 8, 6, "#5fbf4f"); px(157, 28, 10, 1, "#e0604d"); px(174, 14, 6, 6, "#ffd86b");
  px(158, 37, 20, 2, "#6c7178"); px(161, 36, 4, 1, "#e0604d"); px(167, 36, 4, 1, "#4a78b5");
  // two framed prints above the server rack
  px(375, 6, 12, 14, "#c9a56a"); px(376, 7, 10, 12, "#28495a"); px(378, 9, 5, 5, "#ffcf7a"); px(376, 15, 10, 4, "#c65d5a");
  px(390, 8, 12, 11, "#c9a56a"); px(391, 9, 10, 9, "#efe4cc"); px(394, 11, 4, 5, "#3c8f43"); px(393, 13, 6, 2, "#57b84a");
  // kitchen shelf
  px(434, 20, 38, 2, "#8a5a33"); px(434, 22, 38, 1, "#53341c");
  px(437, 15, 4, 5, "#d9772f"); px(443, 16, 4, 4, "#f4ead6"); px(447, 17, 1, 2, "#f4ead6"); px(450, 16, 4, 4, "#8fb8c9"); px(454, 17, 1, 2, "#8fb8c9");
  px(459, 16, 5, 4, "#7a4a2b"); px(458, 12, 3, 5, "#4aa34b"); px(462, 13, 4, 4, "#57b84a"); px(465, 17, 2, 7, "#3c8f43"); // trailing plant
  // hanging plants
  for (const [x, drop] of [[88, 12], [410, 14]]) {
    px(x, 2, 1, drop - 6, "#8a7a66"); px(x - 3, drop - 4, 7, 4, "#b5653c");
    px(x - 5, drop - 6, 4, 6, "#4aa34b"); px(x + 2, drop - 7, 4, 6, "#57b84a"); px(x - 1, drop - 8, 3, 4, "#6ac95a");
    px(x - 5, drop, 1, 6, "#3c8f43"); px(x + 5, drop - 1, 1, 8, "#3c8f43");
  }
}

export function paintBackground(g, phase) {
  const px = painter(g);
  paintFloor(px);
  paintWall(px);
  // sunlight falling through the windows
  if (SKIES[phase].beam) {
    g.fillStyle = SKIES[phase].beam;
    for (const cx of WINDOWS) for (const [from, to] of [[-20, -2], [2, 20]]) {
      for (let y = 0; y < 62; y++) g.fillRect(cx + from - Math.floor(y / 2) - 4, WALL_H + 2 + y, to - from + Math.floor(y / 8), 1);
    }
  }
}

/** What is behind the glass: clouds by day, stars and lit windows by night. */
export function paintSky(g, phase, t) {
  const px = painter(g);
  const { sky, land, city, cloud } = SKIES[phase];
  const heights = [9, 14, 7, 11, 17, 8, 12, 6, 13, 10];
  WINDOWS.forEach((cx, i) => {
    g.save();
    g.beginPath();
    g.rect(cx - 21, 10, 42, 28);
    g.clip();
    px(cx - 21, 10, 42, 14, sky[0]); px(cx - 21, 20, 42, 18, sky[1]);
    if (phase === "night") {
      for (const [k, [x, y]] of [[-16, 13], [-6, 17], [4, 12], [17, 19], [9, 15]].entries()) px(cx + x, y, 1, 1, Math.floor(t / 900 + k * 3 + i) % 7 ? "#e8ecff" : "#7d88b5");
      if (i === 1) { px(cx + 12, 12, 5, 5, "#f4ead6"); px(cx + 11, 13, 7, 3, "#f4ead6"); }
    } else if (i === 1) { const y = phase === "day" ? 12 : 21; px(cx + 9, y, 6, 6, "#ffe9a8"); px(cx + 8, y + 1, 8, 4, "#ffe9a8"); }
    for (let k = 0; k < 2; k++) {
      const x = cx - 40 + ((t / 700 + k * 43 + i * 25) % 84);
      const y = 13 + k * 6;
      px(Math.round(x), y, 12, 2, cloud); px(Math.round(x) + 3, y - 1, 6, 1, cloud);
    }
    for (let k = 0; k < 8; k++) {
      const h = heights[(k + i * 3) % heights.length];
      const x = cx - 21 + k * 6 - (i ? 3 : 0);
      px(x, 36 - h, 5, h, city);
      if (phase === "night" || phase === "dusk") for (let y = 38 - h; y < 34; y += 3) if ((x * 7 + y * 5) % 4 < 2) px(x + 1 + ((x + y) % 2) * 2, y, 1, 1, "#ffd27a");
    }
    px(cx - 21, 35, 42, 3, land); px(cx - 14, 33, 5, 3, land); px(cx + 6, 34, 8, 2, land);
    g.restore();
    px(cx - 1, 10, 2, 28, "#5a4634"); px(cx - 21, 23, 42, 1, "#5a4634");
  });
}

export function paintClock(g, date) {
  const px = painter(g);
  px(480, 8, 26, 13, "#4a525c"); px(481, 9, 24, 11, "#15181c");
  g.fillStyle = "#ff9d5c";
  g.font = "700 7px ui-monospace, Consolas, monospace";
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(`${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`, 493, 15);
}

const BULBS = Array.from({ length: 41 }, (_, i) => ({ x: 6 + i * 12.4, y: 3 + Math.round(Math.sin(((i % 6) / 6) * Math.PI) * 3) }));

/** The cord and unlit bulbs. Lit bulbs are drawn by paintLights, on top of the evening tint. */
export function paintGarland(g) {
  const px = painter(g);
  for (const [i, b] of BULBS.entries()) {
    const next = BULBS[i + 1];
    if (next) for (let k = 0; k < 12; k += 2) px(Math.round(b.x + k), Math.round(b.y + ((next.y - b.y) * k) / 12) - 1, 2, 1, "#1c2027");
    px(Math.round(b.x), b.y, 2, 2, "#c9b28a");
  }
}

/** A round pool of light. `color` is "r, g, b". */
export function glow(g, x, y, r, color, alpha) {
  const pool = g.createRadialGradient(x, y, 1, x, y, r);
  pool.addColorStop(0, `rgba(${color}, ${alpha})`);
  pool.addColorStop(1, `rgba(${color}, 0)`);
  g.fillStyle = pool;
  g.fillRect(x - r, y - r, r * 2, r * 2);
}

/** Lamps and screens that shine after dark. The lamps go out with the last person working. */
export function paintLights(g, phase, someoneWorking) {
  if (phase !== "night" && phase !== "dusk") return;
  const strength = phase === "night" ? 1 : 0.6;
  const tank = spot(FURNITURE.fishTank);
  const arcade = spot(FURNITURE.arcade);
  glow(g, tank.x + 16, tank.y - 20, 30, "110, 210, 235", 0.35 * strength);
  glow(g, arcade.x + 8, arcade.y - 22, 26, "220, 110, 235", 0.22 * strength);
  const jukebox = spot(FURNITURE.jukebox);
  glow(g, jukebox.x + 8, jukebox.y - 20, 26, "255, 170, 110", 0.26 * strength);
  if (!someoneWorking) return;
  const lamp = spot(FURNITURE.lamp);
  glow(g, lamp.x + 8, lamp.y - 32, 56, "255, 205, 130", 0.5 * strength);
  const px = painter(g);
  for (const [i, b] of BULBS.entries()) {
    if (i % 3 === 0) glow(g, b.x + 1, b.y + 1, 20, "255, 205, 130", 0.22 * strength);
    px(Math.round(b.x), b.y, 2, 2, "#ffe6a8");
  }
}

// ---------- furniture ----------

export function paintPlant(g, x, y) {
  const px = painter(g);
  px(x + 1, y - 1, 13, 2, SHADOW);
  px(x + 3, y - 8, 9, 8, "#8a5230"); px(x + 2, y - 9, 11, 2, "#a5673e"); px(x + 10, y - 7, 2, 7, "#6d4024");
  px(x + 5, y - 20, 6, 11, "#3c8f43"); px(x + 1, y - 17, 5, 6, "#57b84a"); px(x + 10, y - 18, 4, 7, "#4aa34b");
  px(x + 6, y - 23, 4, 4, "#6ac95a"); px(x + 2, y - 16, 1, 3, "#8ade74"); px(x + 7, y - 18, 1, 6, "#2f7337"); px(x + 11, y - 16, 1, 3, "#3c8f43");
}

/** A long box of greenery, `w` px wide, standing on `y`. */
export function paintPlanter(g, x, y, w) {
  const px = painter(g);
  px(x - 1, y - 1, w + 2, 2, SHADOW); px(x, y - 9, w, 9, "#d8cdb8"); px(x, y - 9, w, 2, "#f0e8d6"); px(x, y - 2, w, 2, "#a89c86");
  for (let i = 0; i * 4 + 3 < w; i++) {
    const h = 5 + ((i * 5) % 4);
    px(x + 1 + i * 4, y - 9 - h, 3, h, i % 2 ? "#4aa34b" : "#3c8f43"); px(x + i * 4, y - 10 - h, 3, 3, i % 3 ? "#57b84a" : "#6ac95a");
  }
}

export function paintHedge(g, piece) {
  const { x, y } = spot(piece);
  paintPlanter(g, x, y, piece.w * TILE);
}

export function paintFoosball(g, playing, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.foosball);
  px(x + 1, y - 1, 32, 2, SHADOW); for (const dx of [2, 27]) px(x + dx, y - 9, 3, 9, "#4a2e18");
  px(x, y - 22, 32, 15, "#8a4f2c"); px(x, y - 22, 32, 1, "#b87645"); px(x, y - 9, 32, 2, "#5b3a20");
  px(x + 2, y - 20, 28, 10, "#4c9a55"); px(x + 16, y - 20, 1, 10, "#a9d8a4"); px(x + 2, y - 17, 1, 4, "#f4ead6"); px(x + 29, y - 17, 1, 4, "#f4ead6");
  const s = playing ? Math.floor(t / 200) : 0;
  for (let i = 0; i < 4; i++) {
    const slide = (s + i) % 2;
    px(x + 5 + i * 7, y - 24, 1, 17, "#c9d3d4");
    for (const dy of [-19, -14]) px(x + 4 + i * 7, y + dy + slide, 3, 3, i % 2 ? "#e0604d" : "#4a78b5");
  }
  px(x + 9 + ((s * 5) % 14), y - 16 + (s % 3), 1, 1, "#ffffff");
}

/** The ball only flies while someone plays. */
export function paintPingpong(g, playing, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.pingpong);
  px(x + 2, y - 1, 60, 2, SHADOW); for (const dx of [5, 56]) px(x + dx, y - 9, 3, 9, "#2b3036");
  px(x, y - 24, 64, 16, "#2f6f8f"); px(x, y - 24, 64, 1, "#e8f2f4"); px(x, y - 9, 64, 1, "#e8f2f4"); px(x, y - 24, 1, 16, "#e8f2f4"); px(x + 63, y - 24, 1, 16, "#e8f2f4");
  px(x + 1, y - 17, 62, 1, "#5f9db8"); px(x, y - 8, 64, 2, "#1f4d64");
  px(x + 31, y - 28, 2, 20, "#d8dee0"); px(x + 31, y - 28, 2, 1, "#ffffff");
  if (!playing) { px(x + 9, y - 15, 4, 4, "#e0604d"); px(x + 13, y - 14, 3, 1, "#c98f5a"); px(x + 50, y - 20, 4, 4, "#4a78b5"); px(x + 47, y - 19, 3, 1, "#c98f5a"); px(x + 18, y - 13, 2, 2, "#ffffff"); return; }
  const p = (t / 700) % 2;
  const across = p < 1 ? p : 2 - p;
  px(x + 3 + Math.round(across * 56), y - 18 - Math.round(Math.abs(Math.sin(across * Math.PI * 2)) * 7), 2, 2, "#ffffff");
}

export function paintJukebox(g, playing, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.jukebox);
  px(x - 1, y - 1, 19, 3, SHADOW);
  px(x, y - 30, 16, 30, "#8a3d2b"); px(x + 2, y - 33, 12, 3, "#8a3d2b"); px(x + 2, y - 33, 12, 1, "#c96a4a"); px(x + 14, y - 30, 2, 30, "#64291c");
  const lights = ["#ffcf7a", "#ff7a8a", "#8fe6e0", "#7df08a"];
  const s = Math.floor(t / (playing ? 250 : 1200));
  for (let i = 0; i < 5; i++) { px(x + 1, y - 29 + i * 5, 2, 4, lights[(i + s) % 4]); px(x + 12, y - 29 + i * 5, 2, 4, lights[(i + s + 2) % 4]); }
  px(x + 4, y - 30, 7, 9, "#1d2126"); px(x + 5, y - 28, 5, 5, "#3b4048"); px(x + 7, y - 26, 1, 1, "#f0c060"); // the record
  px(x + 4, y - 19, 7, 3, "#f4ead6"); px(x + 4, y - 14, 7, 10, "#53241a"); for (const dy of [-12, -9, -6]) px(x + 5, y + dy, 5, 1, "#c9a56a");
  if (!playing) return;
  const rise = Math.floor(t / 220) % 10;
  px(x + 5 + (rise % 3), y - 38 - rise, 2, 2, "#ffcf7a"); px(x + 6 + (rise % 3), y - 42 - rise, 1, 4, "#ffcf7a"); px(x + 7 + (rise % 3), y - 42 - rise, 2, 1, "#ffcf7a");
}

export function paintCoffee(g, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.coffee);
  px(x, y - 1, 48, 3, SHADOW);
  px(x, y - 14, 48, 14, "#4f6b66"); px(x, y - 17, 48, 4, "#d8cbb0"); px(x, y - 14, 48, 1, "#37504c");
  for (const dx of [2, 18, 34]) { px(x + dx, y - 11, 12, 9, "#5d7c76"); px(x + dx + 5, y - 10, 3, 1, "#f0c060"); }
  px(x + 17, y - 30, 14, 14, "#3b4048"); px(x + 17, y - 30, 14, 1, "#59616c"); px(x + 19, y - 28, 10, 4, "#1d2126"); px(x + 27, y - 27, 1, 1, "#e0604d");
  px(x + 22, y - 20, 4, 4, "#f4ead6");
  px(x + 35, y - 19, 3, 3, "#f4ead6"); px(x + 40, y - 19, 3, 3, "#e0a45c");
  px(x + 3, y - 19, 11, 3, "#a5673e"); px(x + 4, y - 21, 3, 3, "#e0604d"); px(x + 7, y - 22, 3, 3, "#ffc65c"); px(x + 10, y - 21, 3, 3, "#6ac95a"); // fruit
  const puff = Math.floor(t / 500) % 3;
  px(x + 23 + (puff % 2), y - 22 - puff, 1, 1, "rgba(255, 255, 255, 0.5)");
}

export function paintFridge(g) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.fridge);
  px(x - 1, y - 1, 17, 3, SHADOW);
  px(x - 1, y - 38, 16, 38, "#c9d3d4"); px(x - 1, y - 38, 16, 1, "#eef4f4"); px(x + 13, y - 37, 2, 37, "#9fabad");
  px(x - 1, y - 25, 16, 1, "#8b9799"); px(x + 1, y - 33, 1, 6, "#6c777a"); px(x + 1, y - 22, 1, 9, "#6c777a");
  px(x + 5, y - 34, 4, 4, "#ffd86b"); px(x + 10, y - 31, 2, 2, "#e0604d"); px(x + 6, y - 20, 5, 6, "#f7f3e8"); px(x + 7, y - 18, 3, 1, "#5a6ee0"); px(x + 7, y - 16, 2, 1, "#5fbf4f");
}

export function paintBins(g) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.bins);
  px(x + 1, y - 1, 15, 2, SHADOW);
  for (const [dx, body, lid] of [[1, "#3f7f9a", "#5aa3c0"], [9, "#4b7f4a", "#69a566"]]) { px(x + dx, y - 10, 7, 10, body); px(x + dx, y - 12, 7, 2, lid); px(x + dx + 2, y - 7, 3, 3, "#e8efe8"); }
}

export function paintCooler(g, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.cooler);
  px(x + 2, y - 1, 13, 3, SHADOW);
  px(x + 3, y - 17, 11, 17, "#d6dcdc"); px(x + 12, y - 17, 2, 17, "#a9b3b4"); px(x + 5, y - 14, 6, 6, "#7d888a"); px(x + 6, y - 14, 1, 2, "#e0604d"); px(x + 9, y - 14, 1, 2, "#4a78b5");
  px(x + 4, y - 29, 9, 11, "#8fcbe6"); px(x + 6, y - 31, 5, 2, "#8fcbe6"); px(x + 5, y - 28, 1, 8, "#d3effa"); px(x + 6, y - 18, 5, 1, "#5f9fbe");
  const b = Math.floor(t / 450) % 9;
  if (b < 6) px(x + 8 + (b % 2), y - 20 - b, 1, 1, "#eefaff");
}

/** Server rack: one bright row of lights per desk that is really working. */
export function paintRack(g, busy, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.rack);
  px(x + 2, y - 1, 29, 3, SHADOW);
  for (const dx of [2, 17]) {
    px(x + dx, y - 40, 14, 40, "#20252c"); px(x + dx, y - 40, 14, 1, "#444d59"); px(x + dx + 1, y - 38, 12, 35, "#12161b");
  }
  for (let i = 0; i < 10; i++) {
    const dx = i % 2 ? 19 : 4;
    const row = y - 36 + Math.floor(i / 2) * 7;
    px(x + dx, row, 10, 5, "#2d343d"); px(x + dx, row, 10, 1, "#3d4651");
    const on = i < busy * 2;
    px(x + dx + 1, row + 2, 2, 1, on ? "#7df08a" : "#3c6b45");
    for (let k = 0; k < 3; k++) px(x + dx + 5 + k * 2, row + 2, 1, 1, on && Math.floor(t / 160 + i * 5 + k * 3) % 3 ? "#ffc65c" : "#4b4436");
  }
}

export function paintStool(g, piece) {
  const px = painter(g);
  const { x, y } = spot(piece);
  px(x + 3, y - 1, 11, 2, SHADOW); px(x + 5, y - 7, 1, 7, "#3b322c"); px(x + 10, y - 7, 1, 7, "#3b322c"); px(x + 5, y - 3, 6, 1, "#3b322c");
  px(x + 3, y - 9, 10, 3, "#d9772f"); px(x + 3, y - 9, 10, 1, "#f09a55");
}

export function paintCafe(g) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.cafe);
  px(x + 8, y - 1, 16, 2, SHADOW); px(x + 14, y - 11, 4, 10, "#3b322c"); px(x + 10, y - 2, 12, 2, "#2b2521");
  px(x + 3, y - 15, 26, 5, "#c98f5a"); px(x + 1, y - 14, 30, 2, "#c98f5a"); px(x + 3, y - 15, 26, 1, "#e6b27c"); px(x + 3, y - 10, 26, 1, "#8a5a33");
  px(x + 13, y - 19, 5, 5, "#8fb8c9"); px(x + 14, y - 23, 1, 4, "#3c8f43"); px(x + 16, y - 22, 1, 3, "#3c8f43"); px(x + 13, y - 25, 3, 3, "#ff9ab0"); px(x + 16, y - 24, 3, 3, "#ffd86b");
  px(x + 5, y - 15, 6, 2, "#f4ead6"); px(x + 6, y - 17, 4, 2, "#d9a05a"); px(x + 22, y - 16, 3, 3, "#f4ead6");
}

/** Meeting table with two laptops and some paper. */
export function paintMeeting(g) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.meeting);
  px(x + 3, y - 1, 74, 2, SHADOW); px(x + 6, y - 8, 4, 8, "#4a2e18"); px(x + 70, y - 8, 4, 8, "#4a2e18");
  px(x + 2, y - 18, 76, 12, "#a5673e"); px(x, y - 17, 80, 9, "#a5673e"); px(x + 2, y - 18, 76, 1, "#cf8f5c"); px(x + 2, y - 7, 76, 2, "#6d4024");
  for (const dx of [19, 51]) { px(x + dx, y - 14, 10, 5, "#59616c"); px(x + dx, y - 14, 10, 1, "#8d96a3"); px(x + dx + 4, y - 12, 2, 1, "#c9d3d4"); }
  px(x + 36, y - 16, 8, 5, "#f7f3e8"); px(x + 37, y - 14, 5, 1, "#4a78b5"); px(x + 39, y - 12, 8, 4, "#f4ead6"); px(x + 8, y - 14, 3, 3, "#e0604d"); px(x + 68, y - 13, 3, 3, "#8fb8c9");
}

/** Paper only comes out while an agent is really writing a file. */
export function paintPrinter(g, writing, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.printer);
  px(x, y - 1, 17, 3, SHADOW);
  px(x + 1, y - 10, 14, 10, "#6d4526"); px(x + 1, y - 10, 14, 1, "#8a5a33"); px(x + 3, y - 7, 10, 5, "#5b3a20"); px(x + 7, y - 6, 2, 1, "#f0c060");
  px(x, y - 20, 16, 10, "#cfd2d0"); px(x, y - 20, 16, 1, "#eef0ee"); px(x, y - 12, 16, 2, "#9a9f9e"); px(x + 3, y - 15, 10, 2, "#2b3036");
  px(x + 4, y - 24, 8, 4, "#f7f3e8"); px(x + 13, y - 18, 1, 1, writing ? "#7df08a" : "#6c777a");
  if (writing) { const out = 1 + (Math.floor(t / 250) % 6); px(x + 4, y - 14, 8, out, "#ffffff"); if (out > 2) px(x + 5, y - 13, 5, 1, "#8d96a3"); }
}

export function paintLamp(g, lit) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.lamp);
  px(x + 3, y - 1, 11, 2, SHADOW); px(x + 5, y - 3, 7, 2, "#2b2521"); px(x + 8, y - 30, 1, 28, "#3b322c");
  const shade = lit ? "#ffe0a0" : "#d9b98a";
  px(x + 5, y - 38, 7, 3, shade); px(x + 4, y - 35, 9, 3, shade); px(x + 3, y - 32, 11, 3, shade); px(x + 3, y - 30, 11, 1, lit ? "#fff4cf" : "#b3925f");
}

export function paintSofa(g) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.sofa);
  px(x - 3, y - 1, 54, 3, SHADOW);
  px(x - 1, y - 21, 50, 14, "#b5653c"); px(x - 1, y - 21, 50, 2, "#d98a5b"); px(x + 23, y - 19, 1, 11, "#94502d");
  px(x, y - 9, 48, 6, "#cd7a4c"); px(x, y - 9, 48, 1, "#df9365"); px(x, y - 4, 48, 4, "#8a4928"); px(x + 23, y - 9, 1, 6, "#94502d");
  px(x - 4, y - 14, 5, 14, "#a85a34"); px(x + 47, y - 14, 5, 14, "#a85a34"); px(x - 4, y - 15, 5, 2, "#cd7a4c"); px(x + 47, y - 15, 5, 2, "#cd7a4c");
  px(x + 19, y - 16, 9, 8, "#3f8f7a"); px(x + 21, y - 14, 5, 4, "#7fc4ae"); // cushion
}

export function paintTable(g) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.table);
  px(x + 1, y - 1, 32, 2, SHADOW); px(x + 2, y - 6, 2, 6, "#5b3a20"); px(x + 28, y - 6, 2, 6, "#5b3a20");
  px(x, y - 11, 32, 6, "#a5673e"); px(x, y - 11, 32, 1, "#c98656"); px(x, y - 6, 32, 1, "#6d4024");
  px(x + 4, y - 10, 9, 3, "#4a78b5"); px(x + 5, y - 11, 8, 2, "#f0c060"); // magazines
  px(x + 18, y - 12, 3, 3, "#f4ead6"); px(x + 24, y - 14, 5, 5, "#3f8f7a"); px(x + 25, y - 17, 3, 3, "#6ac95a");
}

const FISH = [["#ff8a4c", 4200, 3, 0], ["#ffd86b", 5600, 8, 0.35], ["#ff7a9a", 7000, 5, 0.7], ["#b9f0ff", 3700, 10, 0.55]];

export function paintFishTank(g, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.fishTank);
  px(x, y - 1, 32, 3, SHADOW);
  px(x + 1, y - 11, 29, 11, "#5b3a20"); px(x + 1, y - 11, 29, 1, "#8a5a33"); px(x + 3, y - 8, 12, 6, "#6d4526"); px(x + 17, y - 8, 12, 6, "#6d4526");
  px(x, y - 31, 31, 20, "#20303a"); px(x + 1, y - 29, 29, 17, "#2f7fa6"); px(x + 1, y - 29, 29, 5, "#3f97bd"); px(x + 1, y - 29, 29, 1, "#a8e2f2");
  px(x + 1, y - 14, 29, 2, "#d9c08a"); px(x + 21, y - 17, 6, 3, "#7d6a86"); px(x + 23, y - 19, 3, 2, "#8f7c98");
  const sway = Math.floor(t / 600) % 2;
  px(x + 4, y - 22, 1, 8, "#3fae62"); px(x + 5 + sway, y - 24, 1, 6, "#57c878"); px(x + 7, y - 19, 1, 5, "#3fae62"); px(x + 28 - sway, y - 21, 1, 7, "#57c878");
  for (const [color, period, depth, offset] of FISH) {
    const p = (t / period + offset) % 2;
    const right = p < 1;
    const fx = x + 3 + Math.round((right ? p : 2 - p) * 21);
    px(fx, y - 28 + depth, 4, 2, color); px(right ? fx - 1 : fx + 4, y - 29 + depth + (Math.floor(t / 200) % 2), 1, 3, color); px(right ? fx + 3 : fx, y - 28 + depth, 1, 1, "#14202a");
  }
  const b = Math.floor(t / 300) % 12;
  px(x + 18 + (b % 2), y - 16 - b, 1, 1, "#d9f6ff");
}

/** The picture on the cabinet runs its demo; it speeds up while someone plays. */
export function paintArcade(g, playing, t) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.arcade);
  px(x - 2, y - 1, 22, 3, SHADOW);
  px(x - 1, y - 38, 18, 38, "#5c3b94"); px(x - 1, y - 38, 2, 38, "#7a55b8"); px(x + 15, y - 38, 2, 38, "#43296f");
  px(x + 1, y - 37, 14, 5, "#ffcf7a"); px(x + 3, y - 35, 10, 1, "#c65d2f");
  px(x + 1, y - 31, 14, 13, "#120f1e");
  const s = Math.floor(t / (playing ? 160 : 700));
  for (let i = 0; i < 4; i++) px(x + 3 + i * 3 + (s % 2), y - 29, 2, 2, ["#ff7a8a", "#7df08a", "#8fe6e0", "#ffd86b"][i]);
  px(x + 3 + ((s * 3) % 9), y - 21, 3, 1, "#f4ead6"); px(x + 4 + ((s * 3) % 9), y - 23 - (s % 3), 1, 1, "#ffffff");
  px(x, y - 18, 16, 4, "#2b2140"); px(x + 3, y - 19, 1, 2, "#d8d2e4"); px(x + 3, y - 20, 1, 1, "#e0604d"); px(x + 9, y - 17, 2, 1, "#e0604d"); px(x + 12, y - 17, 2, 1, "#ffc65c");
  px(x + 5, y - 10, 6, 6, "#43296f"); px(x + 7, y - 9, 2, 1, "#ffc65c");
}

export function paintBookcase(g) {
  const px = painter(g);
  const { x, y } = spot(FURNITURE.bookcase);
  px(x, y - 1, 32, 3, SHADOW);
  px(x, y - 30, 32, 30, "#6d4526"); px(x, y - 30, 32, 3, "#8a5a33");
  px(x + 2, y - 26, 28, 10, "#3f2816"); px(x + 2, y - 14, 28, 11, "#3f2816");
  const books = ["#c65d8a", "#5a6ee0", "#f0c060", "#3f8f7a", "#d9772f", "#4aa3df"];
  for (let i = 0; i < 9; i++) {
    px(x + 3 + i * 3, y - 24 + (i % 3), 2, 8 - (i % 3), books[i % 6]);
    if (i !== 4 && i !== 5) px(x + 3 + i * 3, y - 12 + ((i + 1) % 3), 2, 9 - ((i + 1) % 3), books[(i + 2) % 6]);
  }
  px(x + 15, y - 7, 5, 4, "#c9a56a"); // a small box in the gap
  px(x + 4, y - 35, 5, 5, "#4a78b5"); px(x + 5, y - 34, 2, 2, "#6ac95a"); px(x + 5, y - 31, 4, 1, "#c9a56a"); // globe
  px(x + 21, y - 36, 5, 5, "#f0c060"); px(x + 20, y - 35, 7, 2, "#f0c060"); px(x + 23, y - 31, 1, 1, "#c9942f"); // trophy
}

export function paintCat(g, t, petted) {
  const px = painter(g);
  const { x, y: floor } = spot(FURNITURE.cat);
  const y = floor - 2;
  px(x - 1, y - 3, 18, 4, "#8a3d4a"); px(x, y - 4, 16, 2, "#b0596a");
  const breath = Math.floor(t / 900) % 2;
  px(x + 3, y - 9 - breath, 10, 6 + breath, "#e0a45c"); px(x + 6, y - 9 - breath, 1, 3, "#b87a3a"); px(x + 9, y - 9 - breath, 1, 3, "#b87a3a");
  px(x + 1, y - 12, 6, 6, "#e0a45c"); px(x + 1, y - 13, 1, 1, "#e0a45c"); px(x + 6, y - 13, 1, 1, "#e0a45c"); px(x + 3, y - 8, 2, 1, "#f7e3c4");
  const blink = petted || t % 4000 < 200;
  px(x + 2, y - 10, 1, 1, blink ? "#b87a3a" : "#2a1f16"); px(x + 5, y - 10, 1, 1, blink ? "#b87a3a" : "#2a1f16");
  px(x + 13, y - 7 - (Math.floor(t / 600) % 2), 2, 4, "#b87a3a");
}

export function paintHeart(g, x, y) {
  const px = painter(g);
  px(x, y, 2, 2, "#ff7a8a"); px(x + 3, y, 2, 2, "#ff7a8a"); px(x, y + 1, 5, 2, "#ff7a8a"); px(x + 1, y + 3, 3, 1, "#ff7a8a"); px(x + 2, y + 4, 1, 1, "#ff7a8a");
}

export function paintDock(g) {
  const px = painter(g);
  const { x, y } = spot(DOCK);
  px(x + 3, y - 13, 10, 7, "#2b3036"); px(x + 3, y - 13, 10, 1, "#4a525c"); px(x + 7, y - 11, 2, 1, "#7df08a");
}

export function paintRobot(g, robot, t) {
  const px = painter(g);
  const x = Math.round(robot.x);
  const y = Math.round(robot.y) - 2;
  px(x - 6, y, 12, 2, SHADOW);
  px(x - 6, y - 5, 12, 5, "#d6dcdc"); px(x - 5, y - 6, 10, 1, "#eef4f4"); px(x - 6, y - 2, 12, 2, "#7d888a");
  const eye = robot.facing === "left" ? -4 : robot.facing === "right" ? 2 : -1;
  px(x + eye, y - 4, 2, 1, robot.path.length && Math.floor(t / 400) % 2 ? "#5fd0ff" : "#2f7fa6");
}
