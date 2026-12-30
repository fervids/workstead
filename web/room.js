// Draws the office: a cached background plus everything that moves, all code-drawn pixels.
// Works in logical pixels (ROOM_W x ROOM_H) scaled by a whole number, so pixels stay square.

import { NOBODY, resolveLook } from "./looks.js";
import { DESKS, FURNITURE, TILE } from "./sim.js";
import {
  ROOM_H, ROOM_W, SKIES, WALL_H, glow, paintArcade, paintBackground, paintBins, paintBookcase, paintCafe, paintCat, paintClock, paintCoffee,
  paintCooler, paintDock, paintFishTank, paintFoosball, paintFridge, paintGarland, paintHeart, paintHedge, paintJukebox, paintLamp, paintLights, paintMeeting, paintPingpong, paintPlant, paintPlanter, paintPrinter,
  paintRack, paintRobot, paintSky, paintSofa, paintStool, paintTable, painter, phaseOf,
} from "./decor.js";

export { ROOM_H, ROOM_W };

/** Monitor colours by what the agent is really doing: [screen, ink]. */
const SCREENS = {
  idle: ["#33443c", "#3f5449"],
  waiting: ["#ffd27a", "#8a5a1c"],
  error: ["#ff9a8a", "#7a2c22"],
  think: ["#9be27a", "#3d7a35"],
  read: ["#a9d4f5", "#2f5f8a"],
  write: ["#f4ead6", "#7c5a34"],
  shell: ["#16241a", "#7df08a"],
  search: ["#ffe28a", "#806019"],
  web: ["#8fe6e0", "#1f6f74"],
  delegate: ["#d3b5ff", "#5c3b94"],
};
const TOOL_SCREEN = {
  read: "read", list: "read", edit: "write", write: "write", patch: "write", apply_patch: "write",
  bash: "shell", shell: "shell", grep: "search", glob: "search", websearch: "web", webfetch: "web",
  task: "delegate", subagent: "delegate",
};

function paintChair(g, desk, look) {
  const px = painter(g);
  const x = desk.col * TILE;
  const y = desk.row * TILE - 22;
  px(x + 16, y + 9, 16, 17, "#2b2521"); px(x + 17, y + 8, 14, 1, "#2b2521"); px(x + 18, y + 10, 12, 13, look.shade); px(x + 18, y + 10, 12, 1, look.shirt);
}

/** Colours and moving lines on a monitor: what the agent is really doing. */
function paintScreen(px, x, y, w, h, status, tool, t) {
  const [screen, ink] = SCREENS[status === "busy" ? (TOOL_SCREEN[tool] ?? "think") : status];
  px(x, y, w, h, screen);
  const roll = status === "busy" ? Math.floor(t / 350) : 0;
  for (let i = 0; i * 2 + 1 < h - 1; i++) px(x + 1, y + 1 + i * 2, Math.min(w - 2, Math.round((w * (3 + ((i + roll) * 5) % 6)) / 10)), 1, ink);
}

/** The thing on each desk that says whose it is. (x, y) is the desk top's back edge. */
function paintProp(px, prop, x, y, t) {
  if (prop === "swatches") { // colour cards and a pen pot
    px(x, y - 7, 3, 8, "#e0604d"); px(x + 2, y - 8, 3, 9, "#ffc65c"); px(x + 4, y - 7, 3, 8, "#5fbf4f");
    px(x + 8, y - 3, 4, 5, "#4a525c"); px(x + 8, y - 6, 1, 3, "#8fe6e0"); px(x + 10, y - 7, 1, 4, "#ff9ab0");
  } else if (prop === "papers") { // books with a page on top
    px(x, y - 1, 11, 3, "#4a78b5"); px(x + 1, y - 4, 10, 3, "#c65d5a"); px(x, y - 6, 9, 2, "#f0c060"); px(x + 1, y - 8, 7, 2, "#f7f3e8");
  } else if (prop === "terminal") { // a second little screen
    px(x, y - 9, 12, 9, "#1d2126"); px(x + 1, y - 8, 10, 7, "#16241a"); px(x + 5, y, 2, 2, "#1d2126");
    px(x + 2, y - 7, 5, 1, "#4f9a57"); px(x + 2, y - 5, 7, 1, "#4f9a57"); if (t % 1200 < 700) px(x + 2, y - 3, 2, 1, "#7df08a");
  } else if (prop === "bugjar") { // a caught bug
    px(x + 1, y - 7, 8, 9, "#a9cfd6"); px(x + 2, y - 6, 6, 7, "#cfe8ec"); px(x + 1, y - 9, 8, 2, "#b5653c");
    const crawl = Math.floor(t / 800) % 3;
    px(x + 3 + crawl, y - 3, 3, 2, "#e0604d"); px(x + 4 + crawl, y - 3, 1, 2, "#3a2412"); px(x + 2, y - 6, 1, 4, "#ffffff");
  } else if (prop === "cactus") {
    px(x + 2, y - 3, 7, 5, "#b5653c"); px(x + 4, y - 10, 3, 7, "#4aa34b"); px(x + 2, y - 8, 2, 3, "#57b84a"); px(x + 7, y - 7, 2, 2, "#57b84a"); px(x + 5, y - 11, 1, 1, "#ff9ab0");
  } else if (prop === "duck") { // rubber duck, for debugging
    px(x + 1, y - 3, 9, 4, "#ffd23f"); px(x + 2, y + 1, 7, 1, "#d9a51f"); px(x + 5, y - 7, 5, 5, "#ffd23f"); px(x + 10, y - 5, 2, 1, "#e8772e"); px(x + 8, y - 6, 1, 1, "#2a1f16");
  } else if (prop === "globe") {
    px(x + 2, y - 8, 7, 7, "#4a78b5"); px(x + 1, y - 7, 9, 5, "#4a78b5"); px(x + 3, y - 7, 3, 3, "#6ac95a"); px(x + 6, y - 4, 3, 2, "#6ac95a");
    px(x + 5, y - 1, 1, 2, "#c9a56a"); px(x + 3, y + 1, 5, 1, "#c9a56a"); px(x + 10, y - 7, 1, 5, "#c9a56a");
  }
}

function paintDesk(g, desk, look, status, tool, seated, t) {
  const px = painter(g);
  const x = desk.col * TILE;
  const y = desk.row * TILE - 22;
  const at = (dx, dy, w, h, color) => px(x + dx, y + dy, w, h, color);
  at(2, 36, 45, 3, "rgba(30, 18, 8, 0.35)");
  at(1, 21, 46, 5, "#c98a52"); at(1, 21, 46, 1, "#e6b27c"); at(1, 25, 46, 1, "#7a4c2a");
  at(2, 26, 44, 10, "#8a5a33"); at(2, 26, 44, 1, "#6d4526");
  for (const dx of [4, 32]) { at(dx, 28, 12, 7, "#a06b3e"); at(dx, 28, 12, 1, "#b87f4c"); at(dx + 5, 31, 3, 1, "#f0c060"); }
  at(18, 28, 12, 8, "#6d4526"); // knee space panel
  at(3, 36, 3, 2, "#5b3a20"); at(42, 36, 3, 2, "#5b3a20");
  paintProp(px, look.prop, x + 3, y + 21, t);
  // monitor
  at(31, 10, 15, 11, "#1d2126"); at(31, 10, 15, 1, "#3b4048");
  paintScreen(px, x + 32, y + 11, 13, 9, status, tool, t);
  at(37, 21, 3, 1, "#1d2126"); at(35, 22, 7, 1, "#3b4048");
  // keyboard, hands, mug
  at(18, 23, 11, 2, "#ece6d8"); for (const dx of [19, 21, 23, 25, 27]) at(dx, 23, 1, 1, "#b3a996");
  if (seated && status === "busy") {
    const tap = Math.floor(t / 140) % 2;
    at(19, 21 + tap, 3, 2, look.skin); at(25, 22 - tap, 3, 2, look.skin);
    if (t % 1500 < 900) at(43, 18 - (Math.floor(t / 300) % 3), 1, 1, "rgba(255, 255, 255, 0.45)");
  }
  if (look.prop) { at(42, 21, 3, 3, look.accent); at(45, 22, 1, 1, look.accent); } // mug
}

/** Draw a skin's frame with its bottom centre at (cx, bottom). False when the skin has no such frame. */
function sprite(g, look, frame, cx, bottom) {
  if (!frame) return false;
  g.drawImage(look.image, frame.x, frame.y, frame.w, frame.h, Math.round(cx - frame.w / 2), Math.round(bottom - frame.h), frame.w, frame.h);
  return true;
}

const DESK_DROP = 3; // skin desks reach a little into the name plate row, leaving more of the person visible

function paintSkinDesk(g, look, desk, index, status, tool, seated, t, skin) {
  const px = painter(g);
  const { roles, ornaments, screen } = look.skin;
  const x = desk.col * TILE;
  const bottom = (desk.row + 1) * TILE + DESK_DROP;
  const top = bottom - roles.desk.h;
  px(x + 2, bottom - 2, 44, 3, "rgba(30, 18, 8, 0.35)");
  sprite(g, look, roles.desk, x + 24, bottom);
  if (ornaments.length) sprite(g, look, ornaments[index % ornaments.length], x + 8, top + 12);
  else sprite(g, look, roles.mug, x + 7, top + 13);
  if (sprite(g, look, roles.monitor, x + 37, top + 12) && screen && status !== "idle") {
    const left = Math.round(x + 37 - roles.monitor.w / 2);
    paintScreen(px, left + screen.x, top + 12 - roles.monitor.h + screen.y, screen.w, screen.h, status, tool, t);
  }
  sprite(g, look, roles.keyboard, x + 21, top + 12);
  if (seated && status === "busy") {
    const tap = Math.floor(t / 140) % 2;
    px(x + 16, top + 5 + tap, 3, 3, skin); px(x + 23, top + 6 - tap, 3, 3, skin);
  }
}

/** One character. `y` is the feet line; seated characters sit lower and hide their legs behind the desk. */
function paintPerson(g, a, look, t, lift = 0) {
  const px = painter(g);
  const x = Math.round(a.x);
  const desk = a.mode === "desk";
  const y = Math.round(a.y) - (desk ? lift : 0);
  const doing = a.mode === "activity" ? a.activity : undefined;
  const onSofa = doing === "sofa";
  const onStool = doing === "snack" || doing === "meeting";
  const walking = a.mode === "walk" || a.mode === "return";
  const step = walking ? Math.floor(t / 130) % 4 : 0;
  const slump = desk && a.status === "error" ? 3 : 0;
  const bob = walking && step % 2 ? 1 : 0;
  const top = y - (desk ? 17 : onSofa ? 21 : onStool ? 25 : 22) + bob;
  const { skin, jaw } = look;

  if (!desk) {
    px(x - 5, y - 1, 11, 2, "rgba(30, 18, 8, 0.3)");
    if (onSofa) { px(x - 4, y - 5, 3, 5, "#33302c"); px(x + 2, y - 5, 3, 5, "#33302c"); }
    else if (onStool) { px(x - 3, top + 18, 3, 4, "#33302c"); px(x + 1, top + 18, 3, 4, "#33302c"); }
    else {
      px(x - 3, top + 18, 3, 4 - (step === 1 ? 1 : 0) - bob, "#33302c");
      px(x + 1, top + 18, 3, 4 - (step === 3 ? 1 : 0) - bob, "#33302c");
    }
  }
  // torso and arms
  px(x - 5, top + 10, 11, 8, look.shirt); px(x + 4, top + 10, 2, 8, look.shade); px(x - 5, top + 17, 11, 1, look.shade);
  if (a.facing === "down") { px(x - 2, top + 10, 1, 2, look.accent); px(x + 1, top + 10, 1, 2, look.accent); }
  const stretch = desk && a.activity === "stretch";
  if (desk && a.status === "waiting") {
    const wave = Math.floor(t / 260) % 2;
    px(x - 8, top + 2, 3, 10, look.shirt); px(x - 8 - wave, top - 1, 3, 3, skin);
  } else if (stretch) {
    px(x - 8, top + 1, 3, 11, look.shirt); px(x + 6, top + 1, 3, 11, look.shirt);
    px(x - 8, top - 2, 3, 3, skin); px(x + 6, top - 2, 3, 3, skin);
  } else if (doing === "arcade" || doing === "foosball" || doing === "pingpong") {
    const hit = Math.floor(t / 180) % 2;
    px(x - 7, top + 9 + hit, 2, 5, look.shirt); px(x + 6, top + 10 - hit, 2, 5, look.shirt); px(x - 7, top + 8 + hit, 2, 2, skin); px(x + 6, top + 9 - hit, 2, 2, skin);
  } else if (!desk) {
    px(x - 6, top + 11, 2, 6, look.shirt); px(x + 5, top + 11, 2, 6, look.shirt);
    px(x - 6, top + 17, 2, 1, skin); px(x + 5, top + 17, 2, 1, skin);
  }
  // head
  const h = top + slump;
  const turn = a.facing === "left" ? -1 : a.facing === "right" ? 1 : 0;
  if (look.cut === "bun") { px(x - 2, h - 3, 5, 4, look.hair); px(x - 1, h - 3, 2, 1, look.shine); }
  const bald = look.cut === "bald";
  const crown = bald ? skin : look.hair;
  px(x - 4, h, 9, 3, crown); px(x - 2, h, 4, 1, bald ? "#ffffff44" : look.shine);
  if (look.cut === "curly") { px(x - 5, h - 1, 3, 4, look.hair); px(x - 1, h - 2, 3, 3, look.hair); px(x + 3, h - 1, 3, 4, look.hair); px(x - 6, h + 2, 2, 4, look.hair); px(x + 5, h + 2, 2, 4, look.hair); px(x, h - 2, 1, 1, look.shine); }
  const long = look.cut === "long" ? 10 : look.cut === "bun" ? 5 : look.cut === "curly" ? 6 : bald ? 0 : 4;
  if (a.facing === "up") {
    px(x - 5, h + 2, 11, look.cut === "long" ? 10 : 7, crown); if (!bald) px(x - 3, h + 3, 1, 4, look.shine);
    if (look.cut !== "long") px(x - 2, h + 9, 5, 1, jaw);
  } else {
    px(x - 5, h + 2, 2, long, look.hair); px(x + 4, h + 2, 2, long, look.hair);
    px(x - 3 + turn, h + 3, 7, 6, skin); px(x - 3 + turn, h + 8, 7, 1, jaw); px(x - 3 + turn, h + 2, 5, 1, crown);
    const shut = slump || stretch || (t + x * 97) % 4200 < 140;
    const eye = shut ? jaw : "#3a2a22";
    if (bald) { px(x - 4, h + 2, 1, 5, skin); px(x + 4, h + 2, 1, 5, skin); }
    if (look.extra === "glasses") { px(x - 3 + turn, h + 4, 3, 3, "#f3ead8"); px(x + 1 + turn, h + 4, 3, 3, "#f3ead8"); px(x + turn, h + 5, 1, 1, "#5b4a3a"); }
    if (turn <= 0) px(x - 2 + turn, h + 5, 1, 1, eye);
    if (turn >= 0) px(x + 2 + turn, h + 5, 1, 1, eye);
    if (turn > 0) px(x + turn, h + 5, 1, 1, eye);
    if (turn < 0) px(x + turn, h + 5, 1, 1, eye);
  }
  if (look.cut === "cap") {
    px(x - 5, h - 1, 11, 4, look.shirt); px(x - 3, h - 2, 7, 1, look.shirt); px(x - 5, h + 2, 11, 1, look.shade);
    if (a.facing !== "up") px(x + (turn < 0 ? -8 : turn > 0 ? 2 : -4), h + 3, turn ? 7 : 9, 1, look.shade);
  }
  if (look.extra === "headphones") { px(x - 4, h - 1, 9, 1, "#e8e2d4"); px(x - 6, h + 3, 2, 4, "#e0604d"); px(x + 5, h + 3, 2, 4, "#e0604d"); }
  // what they are holding or doing on a break
  if (doing) {
    if (doing === "water") { px(x - 8, top + 12, 3, 4, "#cfeaf5"); px(x - 8, top + 12, 3, 1, "#8fcbe6"); }
    if (doing === "snack") { const bite = t % 2400 < 700 ? 3 : 0; px(x + (a.facing === "left" ? -7 : 5), top + 12 - bite, 3, 3, "#d9a05a"); }
    if (doing === "book") { px(x - 5, top + 13, 5, 4, "#f7f3e8"); px(x + 1, top + 13, 5, 4, "#f7f3e8"); px(x, top + 13, 1, 4, "#c65d8a"); px(x - 4, top + 14, 3, 1, "#b3a996"); px(x + 2, top + 14, 3, 1, "#b3a996"); }
    if (a.activity === "coffee" || a.activity === "sofa") px(x + 4, top + 13, 3, 3, "#f4ead6");
    if (a.activity === "plant") {
      px(x + 5, top + 12, 5, 4, "#7d8fa3"); px(x + 10, top + 12, 2, 1, "#7d8fa3");
      px(x + 11, top + 14 + (Math.floor(t / 200) % 3), 1, 1, "#8ec8e8");
    }
    if (a.activity === "visit") { // a coffee icon, never invented speech
      px(x - 5, top - 13, 11, 9, "#f4ead6"); px(x - 1, top - 4, 2, 2, "#f4ead6");
      px(x - 3, top - 10, 5, 4, "#8a5a33"); px(x + 2, top - 9, 1, 2, "#8a5a33");
    }
  }
}

function paintAlert(g, desk, t) {
  const px = painter(g);
  const x = desk.col * TILE + 5;
  const y = desk.row * TILE - 14 - (Math.floor(t / 400) % 2);
  px(x, y, 7, 11, "#ffc65c"); px(x + 1, y - 1, 5, 13, "#ffc65c");
  px(x + 3, y + 1, 1, 5, "#3a2412"); px(x + 3, y + 8, 1, 2, "#3a2412");
}

/** Dotted arc from the desk that sent work to the desk that has it. */
function paintHandoff(g, from, to, status, t) {
  const at = (d) => ({ x: d.col * TILE + 24, y: d.row * TILE - 20 });
  const a = at(from);
  const b = at(to);
  const lift = 22 + Math.abs(a.x - b.x) / 8;
  const color = status === "waiting" ? "#ffc65c" : status === "sent" ? "#f4ead6" : "#9be27a";
  const dots = Math.max(8, Math.round((Math.abs(a.x - b.x) + Math.abs(a.y - b.y)) / 7));
  const drift = (t / 900) % 1;
  for (let i = 0; i < dots; i++) {
    const p = (i + drift) / dots;
    const x = a.x + (b.x - a.x) * p;
    const y = a.y + (b.y - a.y) * p - Math.sin(p * Math.PI) * lift;
    g.fillStyle = color;
    g.fillRect(Math.round(x), Math.round(y), 2, 2);
  }
}

function paintName(g, a, name, selected) {
  g.font = "600 6px ui-monospace, Consolas, monospace";
  g.textAlign = "center";
  g.textBaseline = "middle";
  const w = Math.ceil(g.measureText(name).width) + 5;
  const px = painter(g);
  const y = Math.round(a.y) + 2;
  px(Math.round(a.x) - Math.floor(w / 2), y, w, 8, "rgba(20, 17, 15, 0.84)");
  g.fillStyle = selected ? "#ffcf7a" : "#f4ead6";
  g.fillText(name, Math.round(a.x) - Math.floor(w / 2) + w / 2, y + 4.5);
}

/** Draw someone's head and shoulders on a small canvas. */
export function paintPortrait(canvas, id, look) {
  const scale = 4;
  canvas.width = 20 * scale;
  canvas.height = 20 * scale;
  const g = canvas.getContext("2d");
  g.setTransform(scale, 0, 0, scale, 0, 0);
  g.clearRect(0, 0, 20, 20);
  paintPerson(g, { x: 9.5, y: 21, mode: "desk", status: "idle", facing: "down" }, resolveLook(id, look), 1000);
}

/**
 * @param {HTMLCanvasElement} canvas
 * @returns draws one frame from the sim's actors and the real seat states
 */
export function createRoom(canvas) {
  const g = canvas.getContext("2d");
  const back = document.createElement("canvas");
  let backKey = "";

  function fit() {
    const scale = Math.max(1, Math.min(6, Math.ceil((canvas.clientWidth * (window.devicePixelRatio || 1)) / ROOM_W)));
    if (canvas.width !== ROOM_W * scale) {
      canvas.width = ROOM_W * scale;
      canvas.height = ROOM_H * scale;
    }
    return scale;
  }

  /** @param {{actors: any[], robot: any, seats: Record<string, {name: string, status: string, tool?: string, look?: any}>, selected: string | null, skin: any, handoffs: {fromSeat?: string, toSeat: string, status: string}[], t: number, date: Date}} view */
  return function draw({ actors, robot, seats, selected, skin, handoffs, t, date }) {
    const scale = fit();
    const phase = phaseOf(date.getHours());
    if (backKey !== `${phase}:${scale}`) {
      backKey = `${phase}:${scale}`;
      back.width = canvas.width;
      back.height = canvas.height;
      const b = back.getContext("2d");
      b.setTransform(scale, 0, 0, scale, 0, 0);
      paintBackground(b, phase);
    }
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.imageSmoothingEnabled = false; // resizing the canvas turns it back on
    g.drawImage(back, 0, 0);
    g.setTransform(scale, 0, 0, scale, 0, 0);
    paintSky(g, phase, t);
    paintGarland(g);
    paintClock(g, date);

    // Each piece uses the skin's picture when there is one and the drawn version otherwise.
    const roles = skin?.skin.roles ?? {};
    const lift = roles.desk ? skin.skin.seatLift : 0;
    const place = (role, piece, drawn, dx = 0) => {
      const cx = piece.col * TILE + (piece.w * TILE) / 2 + dx;
      if (!sprite(g, skin, roles[role], cx, (piece.row + 1) * TILE - 1)) drawn();
    };
    if (!sprite(g, skin, roles.planter, 45, WALL_H + 5)) paintPlanter(g, 30, WALL_H + 5, 30);
    const at = (activity) => actors.some((a) => a.mode === "activity" && a.activity === activity);
    const petted = at("cat");
    const people = Object.values(seats);
    const working = actors.map((a) => ({ desk: DESKS[a.desk], status: seats[a.id]?.status ?? "idle" })).filter((x) => x.status !== "idle");
    const busy = people.filter((s) => s.status === "busy");
    const writing = busy.some((s) => TOOL_SCREEN[s.tool] === "write");
    const lit = (phase === "night" || phase === "dusk") && working.length > 0;
    const standing = (piece, draw) => ({ y: (piece.row + 1) * TILE - 1, draw });

    paintDock(g);

    // Everything standing on the floor, back to front.
    const items = [
      { y: 63, draw: () => place("cornerPlant", FURNITURE.cornerPlant, () => paintPlant(g, FURNITURE.cornerPlant.col * TILE, 64), 2) },
      standing(FURNITURE.cooler, () => paintCooler(g, t)),
      standing(FURNITURE.rack, () => paintRack(g, busy.length, t)),
      standing(FURNITURE.fridge, () => paintFridge(g)),
      standing(FURNITURE.bins, () => paintBins(g)),
      standing(FURNITURE.stoolLeft, () => paintStool(g, FURNITURE.stoolLeft)),
      standing(FURNITURE.stoolRight, () => paintStool(g, FURNITURE.stoolRight)),
      standing(FURNITURE.cafe, () => paintCafe(g)),
      standing(FURNITURE.chairLeft, () => paintStool(g, FURNITURE.chairLeft)),
      standing(FURNITURE.chairRight, () => paintStool(g, FURNITURE.chairRight)),
      standing(FURNITURE.meeting, () => paintMeeting(g)),
      standing(FURNITURE.meetingPlant, () => paintPlant(g, FURNITURE.meetingPlant.col * TILE, (FURNITURE.meetingPlant.row + 1) * TILE)),
      standing(FURNITURE.printer, () => paintPrinter(g, writing, t)),
      standing(FURNITURE.lamp, () => paintLamp(g, lit)),
      standing(FURNITURE.fishTank, () => paintFishTank(g, t)),
      standing(FURNITURE.arcade, () => paintArcade(g, at("arcade"), t)),
      standing(FURNITURE.foosball, () => paintFoosball(g, at("foosball"), t)),
      standing(FURNITURE.pingpong, () => paintPingpong(g, at("pingpong"), t)),
      standing(FURNITURE.jukebox, () => paintJukebox(g, at("music"), t)),
      standing(FURNITURE.gamesPlant, () => paintPlant(g, FURNITURE.gamesPlant.col * TILE, (FURNITURE.gamesPlant.row + 1) * TILE)),
      standing(FURNITURE.hedgeLeft, () => paintHedge(g, FURNITURE.hedgeLeft)),
      standing(FURNITURE.hedgeMiddle, () => paintHedge(g, FURNITURE.hedgeMiddle)),
      standing(FURNITURE.hedgeRight, () => paintHedge(g, FURNITURE.hedgeRight)),
      standing(FURNITURE.table, () => paintTable(g)),
      { y: robot.y - 2, draw: () => paintRobot(g, robot, t) },
      { y: 64, draw: () => place("coffee", FURNITURE.coffee, () => paintCoffee(g, t)) },
      { y: (FURNITURE.plant.row + 1) * TILE, draw: () => place("plant", FURNITURE.plant, () => paintPlant(g, FURNITURE.plant.col * TILE, (FURNITURE.plant.row + 1) * TILE)) },
      { y: (FURNITURE.sofa.row + 1) * TILE - 1, draw: () => place("sofa", FURNITURE.sofa, () => paintSofa(g)) },
      { y: (FURNITURE.bookcase.row + 1) * TILE - 1, draw: () => place("bookcase", FURNITURE.bookcase, () => paintBookcase(g)) },
      { y: (FURNITURE.cat.row + 1) * TILE - 1, draw: () => {
        place("cat", FURNITURE.cat, () => paintCat(g, t, petted), 4);
        if (petted) paintHeart(g, FURNITURE.cat.col * TILE + 5, (FURNITURE.cat.row + 1) * TILE - (roles.cat ? 23 : 22) - (Math.floor(t / 400) % 2));
      } },
    ];
    DESKS.forEach((desk, i) => {
      const a = actors.find((x) => x.desk === i);
      const seat = a && seats[a.id];
      const look = a ? resolveLook(a.id, seat?.look) : NOBODY;
      const status = seat?.status ?? "idle";
      const seated = a?.mode === "desk";
      items.push({ y: desk.row * TILE - 1, draw: () => { if (!roles.desk || !sprite(g, skin, roles.chair, desk.col * TILE + 24, desk.row * TILE + 6)) paintChair(g, desk, look); } });
      if (a) items.push({ y: a.y, draw: () => paintPerson(g, a, look, t, lift) });
      items.push({ y: (desk.row + 1) * TILE, draw: () => {
        if (roles.desk) paintSkinDesk(g, skin, desk, i, status, seat?.tool, seated, t, look.skin);
        else paintDesk(g, desk, look, status, seat?.tool, seated, t);
      } });
    });
    items.sort((p, q) => p.y - q.y);
    for (const item of items) item.draw();

    if (SKIES[phase].tint) {
      g.fillStyle = SKIES[phase].tint;
      g.fillRect(0, 0, ROOM_W, ROOM_H);
      if (phase === "night" && !working.length) g.fillRect(0, WALL_H, ROOM_W, ROOM_H - WALL_H); // lights down when nobody works
    }
    paintLights(g, phase, working.length > 0);
    for (const { desk } of working) {
      glow(g, desk.col * TILE + 32, desk.row * TILE - 6, 36, "255, 220, 150", phase === "night" ? 0.4 : 0.14);
    }
    const deskOf = (id) => DESKS[actors.find((a) => a.id === id)?.desk];
    for (const h of handoffs) {
      const from = deskOf(h.fromSeat);
      const to = deskOf(h.toSeat);
      if (from && to && (h.status === "sent" || h.status === "working" || h.status === "waiting")) paintHandoff(g, from, to, h.status, t);
    }
    for (const x of working) if (x.status === "waiting") paintAlert(g, x.desk, t);
    for (const a of actors) if (a.mode === "activity" || (a.mode !== "desk" && a.id === selected)) paintName(g, a, seats[a.id]?.name ?? a.id, a.id === selected);
  };
}
