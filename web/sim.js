// Cosmetic office life: a tile map, a pathfinder and one small state machine per character.
// Pure module (no DOM, no clock, no Math.random unless passed in), so it runs in node tests.
// Real state always wins: only an idle character ever leaves the desk.

export const TILE = 16;
export const COLS = 32;
export const ROWS = 25;

/** Desk slots: `col` is the left tile of a 3-tile desk, `row` the desk's own row. The seat is the tile behind its middle. */
export const DESKS = [
  { col: 1, row: 6 }, { col: 7, row: 6 }, { col: 13, row: 6 },
  { col: 1, row: 11 }, { col: 7, row: 11 }, { col: 13, row: 11 },
  { col: 1, row: 16 }, { col: 7, row: 16 }, { col: 13, row: 16 },
  { col: 1, row: 21 }, { col: 7, row: 21 }, { col: 13, row: 21 },
];

/** Where new employees come in. */
export const DOOR = { col: 17, row: 3 };

/** Places to spend a break. `solid` spots sit on furniture: a walk may end there but never pass through. */
export const SPOTS = [
  { id: "coffee", activity: "coffee", col: 28, row: 4, facing: "up" },
  { id: "fridge", activity: "fridge", col: 26, row: 4, facing: "up" },
  { id: "stool-left", activity: "snack", col: 27, row: 6, facing: "right", solid: true },
  { id: "stool-right", activity: "snack", col: 30, row: 6, facing: "left", solid: true },
  { id: "water", activity: "water", col: 5, row: 3, facing: "left" },
  { id: "meeting-left", activity: "meeting", col: 25, row: 11, facing: "down", solid: true },
  { id: "meeting-right", activity: "meeting", col: 27, row: 11, facing: "down", solid: true },
  { id: "sofa-left", activity: "sofa", col: 24, row: 16, facing: "down", solid: true },
  { id: "sofa-right", activity: "sofa", col: 26, row: 16, facing: "down", solid: true },
  { id: "window-left", activity: "window", col: 7, row: 3, facing: "up" },
  { id: "window-middle", activity: "window", col: 13, row: 3, facing: "up" },
  { id: "window-right", activity: "window", col: 20, row: 3, facing: "up" },
  { id: "whiteboard", activity: "whiteboard", col: 10, row: 3, facing: "up" },
  { id: "plant", activity: "plant", col: 30, row: 8, facing: "right" },
  { id: "fish", activity: "fish", col: 28, row: 17, facing: "up" },
  { id: "arcade", activity: "arcade", col: 30, row: 17, facing: "up" },
  { id: "foosball", activity: "foosball", col: 20, row: 14, facing: "left" },
  { id: "books", activity: "book", col: 29, row: 19, facing: "right" },
  { id: "pingpong-left", activity: "pingpong", col: 23, row: 23, facing: "right" },
  { id: "pingpong-right", activity: "pingpong", col: 28, row: 23, facing: "left" },
  { id: "jukebox", activity: "music", col: 30, row: 23, facing: "up" },
  { id: "cat", activity: "cat", col: 26, row: 19, facing: "right" },
];

/** Solid pieces: `col` is the left tile, `row` the tile they stand on, `w` the width in tiles. */
export const FURNITURE = {
  cornerPlant: { col: 0, row: 3, w: 1 },
  cooler: { col: 4, row: 3, w: 1 },
  rack: { col: 23, row: 3, w: 2 },
  fridge: { col: 26, row: 3, w: 1 },
  coffee: { col: 27, row: 3, w: 3 },
  bins: { col: 30, row: 3, w: 1 },
  stoolLeft: { col: 27, row: 6, w: 1 },
  cafe: { col: 28, row: 6, w: 2 },
  stoolRight: { col: 30, row: 6, w: 1 },
  plant: { col: 31, row: 8, w: 1 },
  printer: { col: 18, row: 8, w: 1 },
  chairLeft: { col: 25, row: 11, w: 1 },
  chairRight: { col: 27, row: 11, w: 1 },
  meeting: { col: 24, row: 12, w: 5 },
  meetingPlant: { col: 30, row: 12, w: 1 },
  foosball: { col: 18, row: 14, w: 2 },
  lamp: { col: 23, row: 16, w: 1 },
  sofa: { col: 24, row: 16, w: 3 },
  fishTank: { col: 28, row: 16, w: 2 },
  arcade: { col: 30, row: 16, w: 1 },
  table: { col: 24, row: 18, w: 2 },
  cat: { col: 27, row: 19, w: 1 },
  bookcase: { col: 30, row: 19, w: 2 },
  pingpong: { col: 24, row: 23, w: 4 },
  jukebox: { col: 30, row: 22, w: 1 },
  gamesPlant: { col: 31, row: 24, w: 1 },
  hedgeLeft: { col: 1, row: 24, w: 3 },
  hedgeMiddle: { col: 7, row: 24, w: 3 },
  hedgeRight: { col: 13, row: 24, w: 3 },
};

/** Where the robot vacuum charges. */
export const DOCK = { col: 19, row: 24 };

export const ACTIVITY_LABELS = {
  coffee: "coffee break", fridge: "at the fridge", snack: "having a snack", meeting: "at the meeting table", water: "getting water",
  sofa: "on the sofa", window: "at the window", whiteboard: "at the whiteboard",
  plant: "watering the plant", fish: "watching the fish", arcade: "at the arcade", foosball: "playing foosball", pingpong: "playing ping-pong", music: "picking a song", book: "picking a book",
  cat: "petting the cat", visit: "visiting", stretch: "stretching",
};

const WALK = 36;            // px per second when strolling
const RUSH_MS = 800;        // longest a walk back to real work may take
const FIRST_BREAK = [4_000, 14_000];
const NEXT_BREAK = [15_000, 45_000];
const STAY = [7_000, 16_000];
const COOLDOWN = 60_000;    // same activity again for the same character
const MAX_AWAY = 3;         // keep the room from emptying
const MAX_PATH = 60;
const ROBOT_SPEED = 14;
const ROBOT_REST = [20_000, 60_000];
const ROBOT_STOPS = 4;      // places it cleans before going back to charge

export const seatTile = (desk) => ({ col: desk.col + 1, row: desk.row - 1 });
const same = (a, b) => a.col === b.col && a.row === b.row;

/** Solid mask, with every desk in it whether or not someone sits there. The row under each desk is blocked too: the name plate covers it and would hide a walker. */
export function buildGrid() {
  const solid = Array.from({ length: ROWS }, (_, row) => Array.from({ length: COLS }, () => row < 3));
  const block = (col, row, w) => { for (let i = 0; i < w; i++) solid[row][col + i] = true; };
  for (const desk of DESKS) {
    block(desk.col, desk.row, 3);
    block(desk.col, desk.row + 1, 3);
    block(desk.col + 1, desk.row - 1, 1);
  }
  for (const f of Object.values(FURNITURE)) block(f.col, f.row, f.w);
  return solid;
}

/**
 * Shortest 4-directional path from `from` to `to`, both included. Start and goal may be solid
 * (chairs, sofa). Fixed neighbour order makes the result deterministic; no diagonals, so no corner cutting.
 */
export function findPath(grid, from, to) {
  if (same(from, to)) return [from];
  const key = (t) => t.row * COLS + t.col;
  const cameFrom = new Map([[key(from), null]]);
  const queue = [from];
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i];
    for (const [dc, dr] of [[0, 1], [0, -1], [-1, 0], [1, 0]]) {
      const next = { col: cur.col + dc, row: cur.row + dr };
      if (next.col < 0 || next.row < 0 || next.col >= COLS || next.row >= ROWS || cameFrom.has(key(next))) continue;
      const goal = same(next, to);
      if (grid[next.row][next.col] && !goal) continue;
      cameFrom.set(key(next), cur);
      if (goal) {
        const path = [next];
        for (let p = cur; p; p = cameFrom.get(key(p))) path.push(p);
        path.reverse();
        return path.length <= MAX_PATH ? path : null;
      }
      queue.push(next);
    }
  }
  return null;
}

/** Feet position (logical px) of someone standing on a tile. */
const feet = (t) => ({ x: t.col * TILE + TILE / 2, y: (t.row + 1) * TILE });

/**
 * @param {(string | {id: string, desk: number})[]} seats who sits where; plain ids fill the desks in order
 * @param {{ rng?: () => number, still?: boolean }} [options] `still` keeps everyone seated (reduced motion)
 */
export function createSim(seats, options = {}) {
  const rng = options.rng ?? Math.random;
  let still = options.still ?? false;
  const grid = buildGrid();
  const between = ([lo, hi]) => lo + rng() * (hi - lo);
  let now = 0;

  /** @type {(list: (string | {id: string, desk: number})[]) => {id: string, desk: number}[]} */
  const seated = (list) => list.map((s, i) => (typeof s === "string" ? { id: s, desk: i } : s)).filter((s) => DESKS[s.desk]);

  /** @param {{id: string, desk: number}} seat */
  function createActor({ id, desk }) {
    const home = seatTile(DESKS[desk]);
    return {
      id, desk, home, tile: home, ...feet(home),
      status: "idle",
      /** desk | walk | activity | return */
      mode: "desk",
      facing: "down",
      activity: /** @type {string | undefined} */ (undefined),
      spot: /** @type {string | undefined} */ (undefined),
      path: /** @type {{col: number, row: number}[]} */ ([]),
      speed: WALK,
      until: now + between(FIRST_BREAK),
      lastDone: /** @type {Record<string, number>} */ ({}),
    };
  }

  const actors = seated(seats).map(createActor);
  const byId = new Map(actors.map((a) => [a.id, a]));

  // The robot vacuum. It only drives where people can walk, so it never goes under furniture.
  const open = [];
  for (let row = 0; row < ROWS; row++) for (let col = 0; col < COLS; col++) if (!grid[row][col]) open.push({ col, row });
  const robot = {
    tile: DOCK, ...feet(DOCK), facing: "left", speed: ROBOT_SPEED,
    path: /** @type {{col: number, row: number}[]} */ ([]), stops: 0, until: between(ROBOT_REST),
  };

  function dockRobot() {
    Object.assign(robot, { tile: DOCK, ...feet(DOCK), path: [], stops: 0, until: now + between(ROBOT_REST) });
  }

  function stepRobot(ms) {
    if (still) return;
    if (robot.path.length) {
      const next = robot.path[0];
      if (actors.some((a) => a.mode !== "desk" && same(a.tile, next))) return; // let people pass
      if (!advance(robot, ms)) return;
      if (same(robot.tile, DOCK)) dockRobot();
      return;
    }
    if (robot.stops === 0) {
      if (now < robot.until) return;
      robot.stops = ROBOT_STOPS + 1;
    }
    robot.stops--;
    const goal = robot.stops ? open[Math.floor(rng() * open.length)] : DOCK;
    robot.path = (findPath(grid, robot.tile, goal) ?? []).slice(1);
    if (!robot.path.length && !robot.stops) dockRobot();
  }

  function sit(a) {
    Object.assign(a, { mode: "desk", tile: a.home, ...feet(a.home), facing: "down", activity: undefined, spot: undefined, path: [], speed: WALK });
    a.until = now + between(NEXT_BREAK);
  }

  function goHome(a, rush) {
    if (a.mode === "desk") {
      a.activity = undefined;
      return;
    }
    const path = findPath(grid, a.tile, a.home);
    if (still || !path) return sit(a);
    a.mode = "return";
    a.activity = undefined;
    a.spot = undefined;
    a.path = path;
    a.speed = rush ? Math.max(WALK, ((path.length + 1) * TILE) / (RUSH_MS / 1000)) : WALK;
  }

  function breakSpots(a) {
    const taken = new Set(actors.map((x) => x.spot).filter(Boolean));
    const list = SPOTS.filter((s) => !taken.has(s.id)).map((s) => ({ ...s, visit: undefined }));
    for (const other of actors) {
      if (other === a || other.status !== "idle" || other.mode !== "desk") continue;
      const spot = `visit:${other.id}`;
      if (!taken.has(spot)) list.push({ id: spot, activity: "visit", col: other.home.col - 1, row: other.home.row, facing: "right", visit: other.id });
    }
    return list.filter((s) => now - (a.lastDone[s.activity] ?? -Infinity) > COOLDOWN);
  }

  function takeBreak(a) {
    a.until = now + between(NEXT_BREAK);
    const away = actors.filter((x) => x.mode !== "desk").length;
    if (away >= MAX_AWAY || rng() < 0.15) {
      a.activity = "stretch";
      a.until = now + 2_500;
      return;
    }
    const list = breakSpots(a);
    // Pick the kind first, so two sofa seats do not make the sofa twice as likely.
    const kinds = [...new Set(list.map((s) => s.activity))];
    if (!kinds.length) return;
    const kind = kinds[Math.floor(rng() * kinds.length)];
    const spots = list.filter((s) => s.activity === kind);
    const spot = spots[Math.floor(rng() * spots.length)];
    const path = findPath(grid, a.tile, spot);
    if (!path) return;
    a.mode = "walk";
    a.spot = spot.id;
    a.activity = kind;
    a.path = path;
    a.speed = WALK;
    a.lastDone[kind] = now;
  }

  /** Move along the path; returns true on arrival. */
  function advance(a, ms) {
    let left = (a.speed * ms) / 1000;
    while (a.path.length && left > 0) {
      const target = feet(a.path[0]);
      const dx = target.x - a.x;
      const dy = target.y - a.y;
      const dist = Math.abs(dx) + Math.abs(dy);
      if (dist <= left) {
        a.x = target.x;
        a.y = target.y;
        a.tile = a.path.shift();
        left -= dist;
        continue;
      }
      if (Math.abs(dx) > 0.01) {
        a.facing = dx > 0 ? "right" : "left";
        a.x += Math.sign(dx) * Math.min(left, Math.abs(dx));
      } else {
        a.facing = dy > 0 ? "down" : "up";
        a.y += Math.sign(dy) * left;
      }
      left = 0;
    }
    return a.path.length === 0;
  }

  function stepActor(a, ms) {
    if (a.mode === "walk") {
      if (advance(a, ms)) {
        a.mode = "activity";
        a.facing = SPOTS.find((s) => s.id === a.spot)?.facing ?? "right";
        a.until = now + between(STAY);
      }
    } else if (a.mode === "return") {
      if (advance(a, ms)) sit(a);
    } else if (a.mode === "activity") {
      const host = a.spot?.startsWith("visit:") ? byId.get(a.spot.slice(6)) : undefined;
      if (now >= a.until || (host && (host.status !== "idle" || host.mode !== "desk"))) goHome(a, false);
    } else if (a.status === "idle" && now >= a.until) {
      if (a.activity) {
        a.activity = undefined;
        a.until = now + between(NEXT_BREAK);
      } else if (!still) takeBreak(a);
    }
  }

  return {
    actors,
    robot,
    /** Someone was hired, moved or sent home. New people walk in through the door; moved ones walk to their new desk. */
    setSeats(next, otherOffice = false) {
      const list = seated(next);
      if (otherOffice) { // another project's team: they were at work already, so nobody walks in
        actors.length = 0;
        byId.clear();
      }
      const ids = new Set(list.map((s) => s.id));
      for (let i = actors.length - 1; i >= 0; i--) {
        if (ids.has(actors[i].id)) continue;
        byId.delete(actors[i].id);
        actors.splice(i, 1);
      }
      for (const seat of list) {
        const a = byId.get(seat.id);
        if (!a) {
          const fresh = createActor(seat);
          byId.set(seat.id, fresh);
          actors.push(fresh);
          if (still || otherOffice) continue;
          Object.assign(fresh, { tile: DOOR, ...feet(DOOR), mode: "activity" });
          goHome(fresh, false);
        } else if (a.desk !== seat.desk) {
          a.desk = seat.desk;
          a.home = seatTile(DESKS[seat.desk]);
          if (a.mode === "desk") a.mode = "activity"; // no longer at the right desk: get up
          goHome(a, true);
        }
      }
    },
    /** Real state from the snapshot: idle | busy | waiting | error. Anything but idle sends the character straight back. */
    setStatus(id, status) {
      const a = byId.get(id);
      if (!a || a.status === status) return;
      a.status = status;
      if (status !== "idle") goHome(a, true);
      else a.until = now + between(NEXT_BREAK); // stay a while so the result can be read
    },
    setStill(value) {
      still = value;
      if (!still) return;
      for (const a of actors) if (a.mode !== "desk") sit(a);
      dockRobot();
    },
    step(ms) {
      now += ms;
      for (const a of actors) stepActor(a, ms);
      stepRobot(ms);
    },
    /** True while someone walks, so the renderer knows when it may slow down. The robot is slow enough for the low rate. */
    moving: () => actors.some((a) => a.mode === "walk" || a.mode === "return"),
  };
}
