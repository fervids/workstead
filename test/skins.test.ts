import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OfficeHost } from "../src/host.ts";
import { startOfficeServer } from "../src/server.ts";
import { loadSkins } from "../src/skins.ts";
import { DEMO_TEAM } from "../scripts/demo-team.ts";

/** Only the header matters to the loader: signature, then width and height at bytes 16 and 20. */
function png(width: number, height: number): Buffer {
  const b = Buffer.alloc(32);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b);
  b.writeUInt32BE(width, 16);
  b.writeUInt32BE(height, 20);
  return b;
}

const good = {
  name: "Oak", author: "Someone", atlas: "sheet.png", secret: "C:\\Users\\me",
  frames: { d: { x: 0, y: 0, w: 48, h: 28 }, m: { x: 0, y: 28, w: 20, h: 16 }, out: { x: 60, y: 0, w: 48, h: 28 } },
  roles: { desk: "d", monitor: "m", spaceship: "d" }, ornaments: ["m"], screen: { x: 1, y: 2, w: 18, h: 8 }, seatLift: 99,
};

function folder(t: TestContext, skins: Record<string, { manifest: unknown; atlas?: Buffer }>): string {
  const dir = mkdtempSync(join(tmpdir(), "workstead-skins-"));
  t.after(() => rmSync(dir, { recursive: true }));
  for (const [id, s] of Object.entries(skins)) {
    mkdirSync(join(dir, id));
    writeFileSync(join(dir, id, "manifest.json"), typeof s.manifest === "string" ? s.manifest : JSON.stringify(s.manifest));
    if (s.atlas) writeFileSync(join(dir, id, "sheet.png"), s.atlas);
  }
  return dir;
}

test("a skin is reduced to known roles and frames, and broken skins are skipped with a reason", (t) => {
  const atlas = png(64, 64);
  const dir = folder(t, {
    oak: { manifest: good, atlas },
    "bad-json": { manifest: "{", atlas },
    "bad-atlas": { manifest: { ...good, atlas: "../oak/sheet.png" }, atlas },
    "bad-frame": { manifest: { ...good, roles: { desk: "out" } }, atlas },
    "bad-proto": { manifest: { ...good, roles: { desk: "constructor" } }, atlas },
    "not-png": { manifest: good, atlas: Buffer.from("<svg onload=alert(1)>".repeat(4)) },
    "no-atlas": { manifest: good },
    "Bad Name": { manifest: good, atlas },
  });
  const messages: string[] = [];
  const skins = loadSkins(dir, (m) => messages.push(m));
  assert.deepEqual([...skins.keys()], ["oak"]);
  assert.equal(messages.length, 6);
  assert.deepEqual(skins.get("oak")!.skin, {
    id: "oak", name: "Oak", author: "Someone",
    roles: { desk: good.frames.d, monitor: good.frames.m }, ornaments: [good.frames.m], screen: good.screen, seatLift: 12,
  });
  assert.equal(loadSkins(join(dir, "missing")).size, 0);
});

test("a linked atlas is refused", { skip: process.platform === "win32" }, (t) => {
  const dir = folder(t, { oak: { manifest: good } });
  writeFileSync(join(dir, "outside.png"), png(64, 64));
  symlinkSync(join(dir, "outside.png"), join(dir, "oak", "sheet.png"));
  assert.equal(loadSkins(dir).size, 0);
});

test("the server lists skins and serves only their atlas", async (t) => {
  const dir = folder(t, { oak: { manifest: good, atlas: png(64, 64) } });
  const other = folder(t, { oak: { manifest: { ...good, name: "Shadowed" }, atlas: png(64, 64) }, pine: { manifest: good, atlas: png(64, 64) } });
  const server = await startOfficeServer(new OfficeHost(DEMO_TEAM), { port: 0, host: "127.0.0.1", webDir: join(import.meta.dirname, "..", "web"), skinsDirs: [dir, other] });
  t.after(() => server.close());
  const get = (path: string) => fetch(new URL(path, server.url));
  const listed = await (await get("/api/skins")).text();
  const names = Object.fromEntries(JSON.parse(listed).skins.map((s: { id: string; name: string }) => [s.id, s.name]));
  assert.deepEqual(names, { oak: "Oak", pine: "Oak" }); // the first folder wins
  assert.equal(listed.includes("Users"), false);
  const atlas = await get("/skins/oak.png");
  assert.equal(atlas.headers.get("content-type"), "image/png");
  assert.equal((await atlas.arrayBuffer()).byteLength, 32);
  for (const path of ["/skins/none.png", "/skins/oak/manifest.json", "/skins/..%2Foak.png", "/skins/oak"]) assert.equal((await get(path)).status, 404, path);
});
