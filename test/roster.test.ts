import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEMO_TEAM } from "../scripts/demo-team.ts";
import { createMockHost } from "../scripts/mock-ctx.ts";
import { OfficeHost } from "../src/host.ts";
import { DESK_COUNT, Roster } from "../src/roster.ts";
import { startOfficeServer } from "../src/server.ts";
import { randomName } from "../web/names.js";
import { DESKS, createSim } from "../web/sim.js";

const SHOP = "C:\\work\\shop";
const LOOK = { skin: "#c98f62", hair: "#2a2b33", shirt: "#8a5ac9", cut: "curly", extra: "glasses" } as const;
const NEW = { name: "Ada", role: "Security", blurb: "secrets", instructions: "Look for leaked secrets.", look: LOOK };

function dataFile(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), "workstead-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return join(dir, "deep", "office.json");
}

test("the room draws a desk for every desk number", () => assert.equal(DESKS.length, DESK_COUNT));

test("hired people, desks and the chosen project survive a restart", (t) => {
  const file = dataFile(t);
  const saved = new Roster({ file, staff: DEMO_TEAM });
  const roster = saved.team(SHOP);
  assert.deepEqual(roster.seated().map((p) => [p.id, p.desk]), [["designer", 0], ["docs", 1], ["ops", 2], ["qa", 3], ["researcher", 4], ["lead-developer", 5]]);
  const ada = roster.hire(NEW, { desk: 7 });
  assert.equal(ada.id, "security");
  roster.move("ops", 0); // swaps with the designer
  roster.sendHome("qa");
  saved.pin(SHOP);

  const reloaded = new Roster({ file, staff: DEMO_TEAM });
  const again = reloaded.team("c:\\WORK\\shop\\"); // the same folder, spelled another way
  assert.deepEqual(again.seated().map((p) => [p.id, p.desk]), [["ops", 0], ["docs", 1], ["designer", 2], ["researcher", 4], ["lead-developer", 5], ["security", 7]]);
  assert.deepEqual(again.get("security"), { id: "security", name: "Ada", role: "Security", blurb: "secrets", desk: 7, look: LOOK, instructions: NEW.instructions, model: undefined });
  assert.equal(reloaded.project, SHOP);
  again.bringBack("qa");
  assert.equal(again.get("qa")?.desk, 3);
});

test("a new office has only the lead developer, who needs no agent of the user's own", async (t) => {
  const file = dataFile(t);
  const mock = createMockHost({ directory: "/work/alpha", agents: ["build", "plan"] });
  t.after(() => mock.stop());
  const office = new OfficeHost(undefined, undefined, file);
  await office.addLocation(mock.ctx);
  assert.deepEqual(office.store.snapshot().staff.map((m) => [m.name, m.desk]), [["Nora", 0]]);
  assert.ok(((await mock.ctx.agent!.list()) as { data: any[] }).data.some((a) => a.id === "lead-developer" && a.instructions));

  // an office that already has a team keeps it, in the projects still to come too
  new Roster({ file, staff: DEMO_TEAM }).save();
  assert.equal(new Roster({ file }).team("/work/new").seated().length, 6);
});

test("instructions can be given to someone who uses the user's own agent, and taken back", async (t) => {
  const mock = createMockHost({ directory: "/work/alpha" });
  t.after(() => mock.stop());
  const office = new OfficeHost(DEMO_TEAM);
  // the user's own setup, applied before the office's
  await mock.ctx.agent!.transform((editor) => {
    editor.update("ops", (a) => { a.instructions = "From the file."; a.description = "mine"; });
    editor.update("qa", (a) => { a.instructions = { selected: "Here.", unselected: "Away." }; });
  });
  await office.addLocation(mock.ctx);
  const agent = async (id: string) => ((await mock.ctx.agent!.list()) as { data: any[] }).data.find((a) => a.id === id);

  const kai = (await office.changeStaff({ action: "update", id: "ops", employee: { instructions: "Ask before a release." } }))!;
  assert.equal(kai.ownAgent, true);
  const { instructions, description } = await agent("ops");
  assert.deepEqual([instructions, description], ["From the file.\n\nAsk before a release.", "mine"]);
  await office.changeStaff({ action: "update", id: "qa", employee: { instructions: "Test twice." } });
  assert.deepEqual((await agent("qa")).instructions, { selected: "Here.\n\nTest twice.", unselected: "Away." });

  await office.changeStaff({ action: "update", id: "ops", employee: { name: "Kay" } }); // nothing about instructions
  assert.match((await agent("ops")).instructions, /release/);
  await office.changeStaff({ action: "update", id: "ops", employee: { instructions: " " } });
  assert.equal((await agent("ops")).instructions, "From the file.");
  assert.equal(office.roster.team("/work/alpha").get("ops")?.ownAgent, undefined);
  await assert.rejects(office.changeStaff({ action: "update", id: "lead-developer", employee: { instructions: "" } }), /instructions is required/);
});

test("the roster refuses what would break it", (t) => {
  const roster = new Roster({ staff: DEMO_TEAM }).team();
  assert.throws(() => roster.hire({ ...NEW, name: " " }), /name is required/);
  assert.throws(() => roster.hire({ ...NEW, instructions: "" }), /instructions is required/);
  assert.throws(() => roster.move("ops", DESK_COUNT), /Unknown desk/);
  assert.throws(() => roster.remove("ops"), /home first/);
  // never the id of an agent OpenCode or the office already has
  assert.equal(roster.hire({ ...NEW, role: "Build" }, { taken: ["build", "build-2"] }).id, "build-3");
  assert.equal(roster.hire({ ...NEW, role: "Ops" }).id, "ops-2");
  while (roster.seated().length < DESK_COUNT) roster.hire(NEW);
  assert.throws(() => roster.hire(NEW), /Every desk is taken/);

  const file = dataFile(t);
  new Roster({ file, staff: DEMO_TEAM }).save();
  writeFileSync(file, "{ broken");
  assert.equal(new Roster({ file, staff: DEMO_TEAM }).team().seated().length, 6);
  assert.equal(readFileSync(`${file}.broken`, "utf8"), "{ broken");
});

test("an employee created in the office is an OpenCode agent in their own project only, and can be edited and removed", async (t) => {
  const alpha = createMockHost({ directory: "/work/alpha" });
  const beta = createMockHost({ directory: "/work/beta" });
  t.after(() => { alpha.stop(); beta.stop(); });
  const office = new OfficeHost(DEMO_TEAM);
  await office.addLocation(alpha.ctx);
  const closeBeta = await office.addLocation(beta.ctx);
  const agent = async (host: typeof alpha, id: string) => ((await host.ctx.agent!.list()) as { data: any[] }).data.find((a) => a.id === id);

  await office.showProject("/work/alpha");
  const ada = (await office.changeStaff({ action: "hire", employee: NEW }))!;
  assert.deepEqual([alpha.calls.agentReloads, beta.calls.agentReloads], [1, 0]);
  const made = await agent(alpha, ada.id);
  assert.equal(made.mode, "primary");
  assert.match(made.instructions, /You are Ada, Security.*\n\nLook for leaked secrets\./);
  assert.equal(await agent(beta, ada.id), undefined);
  const seat = office.store.snapshot().staff.find((m) => m.id === ada.id)!;
  assert.equal(seat.desk, 6);
  assert.equal(JSON.stringify(office.store.snapshot()).includes("leaked"), false); // instructions stay out of the live state

  await office.changeStaff({ action: "update", id: ada.id, employee: { ...NEW, instructions: "Check dependencies." } });
  assert.match((await agent(alpha, ada.id)).instructions, /Check dependencies/);

  // the user's own agents are left alone
  await office.changeStaff({ action: "update", id: "ops", employee: { name: "Kay" } });
  assert.equal((await agent(alpha, "ops")).instructions, undefined);
  assert.equal(office.store.snapshot().staff.find((m) => m.id === "ops")?.name, "Kay");

  assert.deepEqual((await office.availableAgents()).map((a) => a.id), ["build", "plan"]);
  await office.changeStaff({ action: "hire", employee: { name: "Bo", role: "Builder" }, agent: "build" });
  assert.equal(office.roster.team("/work/alpha").get("build")?.instructions, undefined);
  await assert.rejects(office.changeStaff({ action: "hire", employee: { name: "X", role: "X" }, agent: "nobody" }), /no agent/);

  await office.changeStaff({ action: "home", id: ada.id });
  assert.deepEqual(office.store.snapshot().bench.map((m) => m.id), [ada.id]);
  await office.changeStaff({ action: "delete", id: ada.id });
  assert.equal(await agent(alpha, ada.id), undefined);
  closeBeta();
});

test("choosing a project keeps it on screen until the office follows the activity again", async (t) => {
  const alpha = createMockHost({ directory: "/work/alpha" });
  alpha.seed({ id: "a", agent: "ops" });
  const beta = createMockHost({ directory: "/work/beta" });
  beta.seed({ id: "b", agent: "docs" });
  // conversations of a project OpenCode has not opened yet
  const list = alpha.ctx.session.list;
  const closed = { id: "c", agent: "qa", location: { directory: "/work/closed" }, time: { created: 1, updated: 2 } };
  alpha.ctx.session.list = async (input) => (input?.directory === "/work/closed" ? { data: [closed] } : input?.directory ? list(input) : { data: [closed] });
  t.after(() => { alpha.stop(); beta.stop(); });
  const office = new OfficeHost(DEMO_TEAM);
  await office.addLocation(alpha.ctx);
  await office.addLocation(beta.ctx);
  const server = await startOfficeServer(office, { port: 0, host: "127.0.0.1", webDir: join(import.meta.dirname, "..", "web") });
  t.after(() => server.close());
  const post = (path: string, body: unknown) => fetch(server.url + path, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

  assert.deepEqual(office.store.snapshot().projects.map((p) => p.name), ["alpha", "beta", "closed"]);
  assert.equal((await post("/api/project", { directory: "/work/alpha" })).status, 200);
  beta.emit({ type: "session.execution.started", data: { sessionID: "b" } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  let snap = office.store.snapshot();
  assert.deepEqual([snap.directory, snap.pinned], ["/work/alpha", true]);
  assert.equal(snap.projects.find((p) => p.name === "beta")?.working, 1);

  await post("/api/project", { directory: "/work/closed" });
  snap = office.store.snapshot();
  assert.equal(snap.staff.find((m) => m.id === "qa")?.sessionID, "c");
  // work started there is created in that project, not in whichever one happens to be open
  const created = await office.createSession("ops", "Kai — Ops");
  assert.equal(office.store.locationOf(created.id), "/work/closed");

  await post("/api/project", {});
  assert.equal(office.store.snapshot().pinned, false);
  assert.equal((await post("/api/project", { directory: "/etc" })).status, 400);

  // staff changes over HTTP
  assert.equal((await post("/api/employees", { action: "move", id: "ops", desk: 8 })).status, 200);
  assert.equal(office.roster.team("/work/closed").get("ops")?.desk, 8);
  const refused = await post("/api/employees", { action: "move", id: "ops", desk: 99 });
  assert.deepEqual([refused.status, await refused.json()], [400, { error: "Unknown desk" }]);
  await post("/api/employees", { action: "home", id: "ops" });
  assert.equal((await post("/api/employees", { action: "delete", id: "ops" })).status, 400); // needs confirm
});

test("every project has its own team, and names and desks follow the project", async (t) => {
  const file = dataFile(t);
  const alpha = createMockHost({ directory: "/work/alpha" });
  alpha.seed({ id: "a", agent: "ops" });
  const beta = createMockHost({ directory: "/work/beta" });
  beta.seed({ id: "b", agent: "ops" });
  t.after(() => { alpha.stop(); beta.stop(); });
  const office = new OfficeHost(DEMO_TEAM, undefined, file);
  await office.addLocation(alpha.ctx);
  await office.addLocation(beta.ctx);
  await office.showProject("/work/alpha");
  const model = { id: "claude-opus-5-6", providerID: "anthropic" };
  await office.changeStaff({ action: "update", id: "ops", employee: { name: "Zed", model } }, "/work/beta");
  await office.changeStaff({ action: "home", id: "qa" }, "/work/beta");
  const ada = (await office.changeStaff({ action: "hire", employee: NEW }, "/work/beta"))!;
  assert.deepEqual([alpha.calls.switched.length, beta.calls.switched.map((x) => x.sessionID)], [0, ["b"]]);

  const names = () => office.store.snapshot().staff.map((m) => m.name);
  assert.ok(names().includes("Kai") && names().includes("Sana") && !names().includes("Ada") && !names().includes("Zed"));
  // an approval in the other project carries the name of the person who works there
  beta.emit({ type: "permission.asked", data: { id: "p", sessionID: "b", action: "bash", resources: ["ls"] } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.match(office.store.snapshot().attention[0].label, /^Zed: /);

  await office.showProject("/work/beta");
  assert.ok(names().includes("Zed") && names().includes("Ada") && !names().includes("Sana"));
  assert.equal(office.store.seatOf("b"), "ops");

  // beta is not open here: its created people are not offered as agents of another project
  const other = new OfficeHost(DEMO_TEAM, undefined, file);
  await other.addLocation(beta.ctx);
  assert.equal((await other.availableAgents("/work/alpha")).some((a) => a.id === ada.id), false);
  assert.equal(other.roster.team("/work/beta").get("ops")?.name, "Zed");
  assert.equal(other.roster.team("/work/alpha").get("ops")?.name, "Kai");
});

test("the one team saved before is where every project starts", (t) => {
  const file = dataFile(t);
  new Roster({ file, staff: DEMO_TEAM }).save();
  writeFileSync(file, JSON.stringify({ version: 2, project: SHOP, projects: [SHOP], employees: [{ id: "ops", name: "Kay", role: "Ops", blurb: "", desk: 4 }] }));
  const roster = new Roster({ file, staff: DEMO_TEAM });
  assert.deepEqual([roster.project, roster.projects], [SHOP, [SHOP]]);
  roster.team("/work/a").update("ops", { name: "Bo" });
  const again = new Roster({ file, staff: DEMO_TEAM });
  assert.deepEqual(["/work/a", SHOP, "/work/new"].map((d) => again.team(d).list().map((p) => [p.name, p.desk])), [[["Bo", 4]], [["Kay", 4]], [["Kay", 4]]]);
});

test("projects can be pinned, put in order, hidden and removed, also after a restart", async (t) => {
  const file = dataFile(t);
  const hosts = ["a", "b", "c", "d"].map((name) => createMockHost({ directory: `/work/${name}` }));
  hosts.forEach((h, i) => h.seed({ id: `s${i}`, agent: "ops" }));
  t.after(() => hosts.forEach((h) => h.stop()));
  const start = async () => {
    const office = new OfficeHost(DEMO_TEAM, undefined, file);
    for (const h of hosts) await office.addLocation(h.ctx);
    return office;
  };
  let office = await start();
  const server = await startOfficeServer(office, { port: 0, host: "127.0.0.1", webDir: join(import.meta.dirname, "..", "web") });
  t.after(() => server.close());
  const post = async (body: unknown) => (await fetch(`${server.url}/api/projects`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).status;
  const names = () => office.store.snapshot().projects.filter((p) => !p.hidden).map((p) => p.name).join("");

  assert.equal(await post({ action: "move", directory: "/work/d", before: "/work/b" }), 200);
  assert.equal(names(), "adbc");
  await post({ action: "move", directory: "/work/a" });
  assert.equal(names(), "dbca");
  await post({ action: "pin", directory: "/work/c" });
  assert.equal(names(), "cdba");

  // hiding the project on screen shows another one; what waits there is still asked
  await office.showProject("/work/b");
  await office.changeStaff({ action: "update", id: "ops", employee: { name: "Bea" } });
  await post({ action: "hide", directory: "/work/b" });
  hosts[1].emit({ type: "permission.asked", data: { id: "p", sessionID: "s1", action: "bash", resources: ["ls"] } });
  await new Promise((resolve) => setTimeout(resolve, 20));
  let snap = office.store.snapshot();
  assert.equal(names(), "cda");
  assert.notEqual(snap.directory, "/work/b"); // not even with the latest activity
  assert.match(snap.attention[0].label, /^Bea: /);

  await post({ action: "remove", directory: "/work/d" });
  assert.equal(await post({ action: "pin", directory: "/work/d" }), 400);
  assert.equal(await post({ action: "burn", directory: "/work/a" }), 400);
  office = await start(); // OpenCode still knows both
  snap = office.store.snapshot();
  assert.deepEqual([names(), snap.projects.some((p) => p.name === "d"), snap.projects.some((p) => p.name === "b" && p.hidden)], ["ca", false, true]);
  await office.changeProject({ action: "unhide", directory: "/work/b" });
  await office.addProject("/work/d"); // adding it again brings it back
  assert.equal(names(), "cbad");
  assert.equal(office.roster.team("/work/b").get("ops")?.name, "Bea");
});

test("on the floor, new people walk in and moved people walk to their new desk", () => {
  const sim = createSim([{ id: "a", desk: 0 }, { id: "b", desk: 1 }]);
  sim.setSeats([{ id: "a", desk: 1 }, { id: "b", desk: 0 }, { id: "c", desk: 8 }]);
  assert.deepEqual(sim.actors.map((a) => a.mode), ["return", "return", "return"]);
  for (let t = 0; t < 30_000 && sim.actors.some((a) => a.mode !== "desk"); t += 33) sim.step(33);
  assert.deepEqual(sim.actors.map((a) => [a.id, a.tile]), [["a", { col: 8, row: 5 }], ["b", { col: 2, row: 5 }], ["c", { col: 14, row: 15 }]]);
  sim.setSeats([{ id: "c", desk: 8 }]);
  assert.deepEqual(sim.actors.map((a) => a.id), ["c"]);
  sim.setSeats([{ id: "c", desk: 2 }, { id: "d", desk: 3 }], true); // another project: everyone is at work already
  assert.deepEqual(sim.actors.map((a) => [a.id, a.mode]), [["c", "desk"], ["d", "desk"]]);
});

test("a team saved before there was a lead developer gets one, once", (t) => {
  const file = dataFile(t);
  new Roster({ file, staff: DEMO_TEAM }).save();
  writeFileSync(file, JSON.stringify({ employees: [{ id: "ops", name: "Kai", role: "Ops", blurb: "", desk: 0 }] }));
  const roster = new Roster({ file, staff: DEMO_TEAM }).team(SHOP);
  assert.deepEqual(roster.seated().map((p) => [p.id, p.desk]), [["ops", 0], ["lead-developer", 1]]);
  roster.sendHome("lead-developer");
  roster.remove("lead-developer");
  assert.deepEqual(new Roster({ file, staff: DEMO_TEAM }).team(SHOP).list().map((p) => p.id), ["ops"]);
});

test("the lead developer never replaces the user's own agent with that name", async (t) => {
  const mine = createMockHost({ agents: ["lead-developer"] });
  t.after(() => mine.stop());
  const office = new OfficeHost(DEMO_TEAM);
  await office.addLocation(mine.ctx);
  const { data } = (await mine.ctx.agent!.list()) as { data: any[] };
  assert.equal(data.find((a) => a.id === "lead-developer").instructions, undefined);
});

test("everyone can be given a model, and conversations in use switch with them", async (t) => {
  const mock = createMockHost({ directory: "/work/alpha" });
  mock.seed({ id: "s1", agent: "ops" });
  t.after(() => mock.stop());
  const office = new OfficeHost(DEMO_TEAM);
  await office.addLocation(mock.ctx);
  const agentModel = async (id: string) => ((await mock.ctx.agent!.list()) as { data: any[] }).data.find((a) => a.id === id).model;
  const opus = { id: "claude-opus-5-6", providerID: "anthropic" };

  assert.equal((await office.models()).some((m) => m.id === "retired"), false);
  await office.changeStaff({ action: "update", id: "ops", employee: { model: opus } }); // an agent from the user's own files
  assert.deepEqual(await agentModel("ops"), opus);
  assert.deepEqual(mock.calls.switched, [{ sessionID: "s1", model: opus }]);
  assert.equal(office.store.snapshot().staff.find((m) => m.id === "ops")?.model?.name, "Claude Opus 5.6");

  await office.changeStaff({ action: "update", id: "ops", employee: { name: "Kay" } }); // nothing about the model
  assert.equal(mock.calls.switched.length, 1);
  const ada = (await office.changeStaff({ action: "hire", employee: { ...NEW, model: opus } }))!;
  assert.deepEqual(await agentModel(ada.id), opus);
  await office.createSession(ada.id, "Ada");
  assert.deepEqual(mock.calls.created.at(-1)?.model, opus);

  await office.changeStaff({ action: "update", id: "ops", employee: { model: null } });
  assert.equal(await agentModel("ops"), undefined);
  assert.equal(mock.calls.switched.at(-1)?.model.id, "claude-sonnet-5-6"); // back to OpenCode's default
  await assert.rejects(office.changeStaff({ action: "update", id: "ops", employee: { model: { id: "nope", providerID: "x" } } }), /does not offer/);
});

test("a specialization is written from the job, and hiring works without a model too", async (t) => {
  const mock = createMockHost({ directory: "/work/alpha" });
  t.after(() => mock.stop());
  const office = new OfficeHost(DEMO_TEAM);
  await office.addLocation(mock.ctx);

  const plain = await office.describe({ role: "Game designer" });
  assert.equal(plain.written, false);
  assert.match(plain.instructions, /Game designer/);

  mock.hooks.generate = () => 'Sure!\n```json\n{"blurb": "levels ·\\n balance", "instructions": "You design levels."}\n```';
  assert.deepEqual(await office.describe({ role: "Game designer", agent: "build" }), { blurb: "levels · balance", instructions: "You design levels.", written: true });
  assert.match(mock.calls.generated.at(-1)!.prompt, /Game designer[^]*"build"/);
  assert.equal(mock.calls.generated.at(-1)!.model?.id, "claude-sonnet-5-6");

  const hired = (await office.changeStaff({ action: "hire", employee: { name: "Gia", role: "Game designer" } }))!;
  assert.deepEqual([hired.blurb, hired.instructions], ["levels · balance", "You design levels."]);

  mock.hooks.generate = () => `{"blurb": "${"word ".repeat(60)}", "instructions": "x"}`;
  assert.ok((await office.describe({ role: "Writer" })).blurb.length <= 140);
});

test("folders can be added as projects, found by browsing, and taken off again", async (t) => {
  const file = dataFile(t);
  const root = mkdtempSync(join(tmpdir(), "workstead-projects-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "shop", ".git"), { recursive: true });
  mkdirSync(join(root, "blog"));
  writeFileSync(join(root, "notes.txt"), "");
  const mock = createMockHost({ directory: "/work/alpha" });
  t.after(() => mock.stop());
  const office = new OfficeHost(DEMO_TEAM, undefined, file);
  await office.addLocation(mock.ctx);
  const server = await startOfficeServer(office, { port: 0, host: "127.0.0.1", webDir: join(import.meta.dirname, "..", "web") });
  t.after(() => server.close());
  const post = (body: unknown) => fetch(`${server.url}/api/projects`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const browse = (path: string) => fetch(`${server.url}/api/folders?path=${encodeURIComponent(path)}`);

  const list = await (await browse(root)).json();
  assert.deepEqual(list.folders.map((f: any) => [f.name, f.project]), [["blog", false], ["shop", true]]);
  assert.equal((await browse(join(root, "nope"))).status, 400);

  const shop = join(root, "shop");
  assert.equal((await post({ action: "add", directory: `"${shop}/"` })).status, 200);
  let snap = office.store.snapshot();
  assert.deepEqual([snap.directory, snap.pinned, snap.projects.some((p) => p.name === "shop")], [shop, true, true]);
  await post({ action: "add", directory: shop }); // twice is still one
  assert.equal(office.store.snapshot().projects.length, 2);
  for (const directory of ["shop", join(root, "notes.txt"), join(root, "nope")]) assert.equal((await post({ action: "add", directory })).status, 400);

  // it is still there after a restart, and the first message starts work in it
  assert.ok(new OfficeHost(DEMO_TEAM, undefined, file).store.snapshot().projects.some((p) => p.name === "shop"));
  await post({ action: "remove", directory: shop });
  assert.deepEqual(office.store.snapshot().projects.map((p) => p.name), ["alpha"]);
  assert.equal(office.store.snapshot().pinned, false);
  await post({ action: "add", directory: shop });
  const created = await office.createSession("ops", "Kai");
  assert.equal(office.store.locationOf(created.id), shop);

  office.store.privacy = "minimal";
  assert.equal((await browse(root)).status, 403);
  assert.equal((await post({ action: "add", directory: root })).status, 403);
});

test("random names are varied and never repeat someone in the office", () => {
  const seen = new Set<string>();
  for (let i = 0; i < 100; i++) seen.add(randomName([...seen]));
  assert.equal(seen.size, 100);
  assert.ok([...seen].every((n) => n.length <= 12));
});
