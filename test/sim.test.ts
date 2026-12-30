import test from "node:test";
import assert from "node:assert/strict";
import { DESKS, DOCK, SPOTS, buildGrid, createSim, findPath, seatTile } from "../web/sim.js";

const IDS = ["designer", "docs", "ops", "qa", "researcher"];
/** Small deterministic generator (mulberry32). */
function seeded(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

test("every break spot and every visit is reachable from every desk without crossing furniture", () => {
  const grid = buildGrid();
  const goals = [...SPOTS, ...DESKS.map((d) => ({ col: d.col, row: d.row - 1 }))];
  for (const desk of DESKS) {
    for (const goal of goals) {
      const path = findPath(grid, seatTile(desk), goal);
      assert.ok(path, `no path to ${JSON.stringify(goal)}`);
      for (const [i, t] of path.entries()) {
        if (i > 0) assert.equal(Math.abs(t.col - path[i - 1].col) + Math.abs(t.row - path[i - 1].row), 1);
        if (i > 0 && i < path.length - 1) assert.equal(grid[t.row][t.col], false);
      }
    }
  }
});

test("spots are solid only when marked, and a walled-in goal has no path", () => {
  const grid = buildGrid();
  for (const s of SPOTS) assert.equal(grid[s.row][s.col], Boolean(s.solid), s.id);
  const boxed = buildGrid();
  for (const [c, r] of [[9, 8], [11, 8], [10, 7], [10, 9]]) boxed[r][c] = true;
  assert.equal(findPath(boxed, { col: 5, row: 8 }, { col: 10, row: 8 }), null);
});

test("idle characters take breaks, never share a spot, and never empty the room", () => {
  const sim = createSim(IDS, { rng: seeded(7) });
  const seen = new Set<string>();
  for (let t = 0; t < 40 * 60_000; t += 100) {
    sim.step(100);
    const spots = sim.actors.map((a) => a.spot).filter(Boolean);
    assert.equal(new Set(spots).size, spots.length);
    assert.ok(sim.actors.filter((a) => a.mode !== "desk").length <= 3);
    for (const a of sim.actors) if (a.mode === "activity" && a.activity) seen.add(a.activity);
  }
  assert.deepEqual([...seen].sort(), ["arcade", "book", "cat", "coffee", "fish", "foosball", "fridge", "meeting", "music", "pingpong", "plant", "snack", "sofa", "visit", "water", "whiteboard", "window"]);
});

test("real work brings a character back within a second, and only idle ones leave", () => {
  for (const status of ["busy", "waiting", "error"]) {
    const sim = createSim(IDS, { rng: seeded(3) });
    const kai = sim.actors[2];
    for (let i = 0; i < 6000 && kai.mode !== "activity"; i++) sim.step(100);
    assert.equal(kai.mode, "activity");
    sim.setStatus("ops", status);
    assert.equal(kai.activity, undefined);
    for (let t = 0; t < 1000; t += 33) sim.step(33);
    assert.equal(kai.mode, "desk", status);
    assert.deepEqual(kai.tile, kai.home);
    for (let t = 0; t < 5 * 60_000; t += 100) {
      sim.step(100);
      assert.equal(kai.mode, "desk");
      assert.equal(kai.activity, undefined);
    }
  }
});

test("the robot vacuum stays on open floor, returns to its dock, and rests with reduced motion", () => {
  const sim = createSim(IDS, { rng: seeded(9) });
  const grid = buildGrid();
  let trips = 0;
  let out = false;
  for (let t = 0; t < 30 * 60_000; t += 100) {
    sim.step(100);
    const { tile } = sim.robot;
    assert.equal(grid[tile.row][tile.col], false);
    const home = tile.col === DOCK.col && tile.row === DOCK.row;
    if (out && home && !sim.robot.path.length) trips++;
    out = !home;
  }
  assert.ok(trips >= 2, `${trips} trips`);
  for (let t = 0; t < 10 * 60_000 && !sim.robot.path.length; t += 100) sim.step(100);
  assert.ok(sim.robot.path.length);
  sim.setStill(true);
  for (let t = 0; t < 5 * 60_000; t += 100) sim.step(100);
  assert.deepEqual(sim.robot.tile, DOCK);
  assert.equal(sim.robot.path.length, 0);
});

test("a visitor leaves when their colleague starts working", () => {
  const sim = createSim(IDS, { rng: seeded(11) });
  let visitor;
  for (let i = 0; i < 40_000 && !visitor; i++) {
    sim.step(100);
    visitor = sim.actors.find((a) => a.mode === "activity" && a.activity === "visit");
  }
  assert.ok(visitor);
  sim.setStatus(visitor.spot!.slice(6), "busy");
  sim.step(33);
  assert.equal(visitor.mode, "return");
});

test("reduced motion seats everyone at once and keeps them seated", () => {
  const sim = createSim(IDS, { rng: seeded(5) });
  for (let i = 0; i < 6000 && !sim.moving(); i++) sim.step(100);
  assert.ok(sim.moving());
  sim.setStill(true);
  for (let t = 0; t < 10 * 60_000; t += 100) {
    sim.step(100);
    assert.ok(sim.actors.every((a) => a.mode === "desk" && !a.activity));
  }
});
