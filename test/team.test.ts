import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createMockHost } from "../scripts/mock-ctx.ts";
import { OfficeHost } from "../src/host.ts";
import { startOfficeServer } from "../src/server.ts";
import { DEMO_TEAM } from "../scripts/demo-team.ts";
import { OfficeStore } from "../src/store.ts";

const ev = (type: string, data: Record<string, unknown> = {}) => ({ type, data });
const member = (store: OfficeStore, seat: string) => {
  const m = store.teamView()!.members.find((x) => x.seat === seat)!;
  return [m.status, m.answer];
};

function asked() {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "o", agent: "ops" }));
  store.apply(ev("session.text.ended", { sessionID: "o", text: "old text" }));
  const id = store.openTeam(["ops"], "Ready to ship?");
  return { store, id };
}

test("a busy specialist's current run is not taken for the answer", () => {
  const { store, id } = asked();
  store.apply(ev("session.execution.started", { sessionID: "o" }));
  store.teamSent(id, "ops", "o", "msg_1");
  store.apply(ev("session.text.ended", { sessionID: "o", text: "about the earlier work" }));
  store.apply(ev("session.execution.succeeded", { sessionID: "o" }));
  assert.deepEqual(member(store, "ops"), ["sent", undefined]);
  store.apply(ev("session.inbox.delivered", { sessionID: "o", inboxID: "msg_1" }));
  store.apply(ev("session.execution.started", { sessionID: "o" }));
  store.apply(ev("permission.asked", { sessionID: "o", id: "p", action: "shell" }));
  assert.deepEqual(member(store, "ops"), ["waiting", undefined]);
  store.apply(ev("permission.replied", { sessionID: "o", requestID: "p", reply: "once" }));
  store.apply(ev("session.text.ended", { sessionID: "o", text: "Yes, ship it" }));
  store.apply(ev("session.execution.succeeded", { sessionID: "o" }));
  assert.deepEqual(member(store, "ops"), ["done", "Yes, ship it"]);
  store.apply(ev("session.text.ended", { sessionID: "o", text: "something later" }));
  store.apply(ev("session.execution.succeeded", { sessionID: "o" }));
  assert.deepEqual(member(store, "ops"), ["done", "Yes, ship it"]);
});

test("a run without text gives no answer, and a deleted session or late receipt is handled", () => {
  const { store, id } = asked();
  store.apply(ev("session.inbox.delivered", { sessionID: "o", inboxID: "msg_1" }));
  store.teamSent(id, "ops", "o", "msg_1");
  store.apply(ev("session.execution.succeeded", { sessionID: "o" }));
  assert.deepEqual(member(store, "ops"), ["done", undefined]);
  const next = store.openTeam(["ops", "qa"], "Again?");
  store.teamSent(id, "ops", "o", "msg_1"); // belongs to the replaced question
  assert.deepEqual(member(store, "ops"), ["sent", undefined]);
  store.teamSent(next, "ops", "o", "msg_2");
  store.teamSent(next, "qa");
  store.apply(ev("session.deleted", { sessionID: "o" }));
  assert.deepEqual([member(store, "ops")[0], member(store, "qa")[0]], ["stopped", "failed"]);
});

test("POST /api/team needs confirmation, asks each specialist once and keeps text out of the live state", async (t) => {
  const host = createMockHost({ directory: "/demo/project" });
  const office = new OfficeHost(DEMO_TEAM);
  const detach = await office.addLocation(host.ctx);
  const server = await startOfficeServer(office, { port: 0, host: "127.0.0.1", webDir: join(import.meta.dirname, "..", "web") });
  t.after(async () => {
    host.stop();
    detach();
    await server.close();
  });
  const post = (body: unknown) => fetch(`${server.url}/api/team`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  const good = { seats: ["ops", "qa"], text: "Secret plan?", confirm: true };
  assert.deepEqual(await (await fetch(`${server.url}/api/team`)).json(), { round: null });
  for (const bad of [{ confirm: undefined }, { seats: [] }, { seats: ["ops", "nobody"] }, { text: " " }]) assert.equal((await post({ ...good, ...bad })).status, 400);
  assert.equal(host.calls.prompts.length, 0);

  assert.equal((await post(good)).status, 200);
  assert.deepEqual(host.calls.prompts.map((p) => [host.agentOf(p.sessionID), p.text]).sort(), [["ops", "Secret plan?"], ["qa", "Secret plan?"]]);
  const { round } = await (await fetch(`${server.url}/api/team`)).json() as { round: { question: string; members: unknown[] } };
  assert.equal(round.question, "Secret plan?");
  assert.equal(round.members.length, 2);
  const [first, second] = host.calls.prompts.map((p) => p.sessionID);
  assert.equal((await post({ ...good, continue: true })).status, 200);
  assert.deepEqual(host.calls.prompts.slice(2).map((p) => p.sessionID).sort(), [first, second].sort());
  assert.equal((await post(good)).status, 200);
  assert.ok(host.calls.prompts.slice(4).every((p) => p.sessionID !== first && p.sessionID !== second));
  assert.doesNotMatch(await (await fetch(`${server.url}/api/state`)).text(), /Secret plan/);

  for (let i = 0; i < 12; i++) assert.equal((await post(good)).status, 200);
  assert.equal((await post(good)).status, 429);
  assert.equal(host.calls.prompts.length, 30);
});
