import test from "node:test";
import assert from "node:assert/strict";
import { DEMO_TEAM } from "../scripts/demo-team.ts";
import { OfficeStore } from "../src/store.ts";

const ev = (type: string, data: Record<string, unknown> = {}) => ({ type, data });
const rows = (store: OfficeStore) => store.feed().map((e) => [e.name, e.kind, e.status]);

function office() {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "o", agent: "ops", title: "Fix the build" }), "/work/alpha");
  return store;
}

test("a run is one row that turns into its result", () => {
  const store = office();
  store.apply(ev("session.execution.started", { sessionID: "o" }));
  store.apply(ev("session.execution.started", { sessionID: "o" }));
  assert.deepEqual(rows(store), [["Kai", "run", "working"]]);
  const before = store.snapshot().feedRev;
  store.apply(ev("session.execution.succeeded", { sessionID: "o" }));
  assert.deepEqual(rows(store), [["Kai", "run", "done"]]);
  assert.ok(store.snapshot().feedRev > before);
  const [row] = store.feed();
  assert.equal(row.title, "Fix the build");
  assert.equal(row.seat, "ops");
  assert.ok(row.durationMs! >= 0);
});

test("a run that only goes idle is not claimed as finished", () => {
  const store = office();
  store.apply(ev("session.execution.started", { sessionID: "o" }));
  const before = store.snapshot().feedRev;
  store.apply(ev("session.idle", { sessionID: "o" }));
  assert.equal(store.feed()[0].status, "ended");
  assert.ok(store.snapshot().feedRev > before);
});

test("asks keep one row that shows how they were settled", () => {
  const store = office();
  const ask = (id: string) => store.apply({ type: "permission.asked", created: 1000, data: { id, sessionID: "o", action: "shell", resources: ["secret command"] } });
  const reply = (id: string, ms: number, how: string) => store.apply({ type: "permission.replied", created: 1000 + ms, data: { sessionID: "o", requestID: id, reply: how } });
  for (const id of ["p1", "p1", "p2", "p3", "p4"]) ask(id);
  reply("p1", 5000, "once");
  reply("p2", 5000, "reject");
  reply("p3", 9, "once");
  store.apply(ev("form.created", { form: { id: "f", sessionID: "o", title: "Scope?", fields: [] } }));
  store.apply(ev("form.cancelled", { sessionID: "o", id: "f" }));
  store.apply(ev("session.execution.interrupted", { sessionID: "o" }));
  assert.deepEqual(store.feed().map((e) => e.status), ["stopped", "skipped", "dropped", "auto", "rejected", "approved"]);
  assert.doesNotMatch(JSON.stringify(store.feed()), /secret|Scope/);
});

test("helpers only make news when they fail; handoffs are listed; deleted sessions disappear", () => {
  const store = office();
  store.apply(ev("session.created", { sessionID: "kid", parentID: "o", agent: "explore" }), "/work/alpha");
  store.apply(ev("session.execution.started", { sessionID: "kid" }));
  store.apply(ev("session.execution.succeeded", { sessionID: "kid" }));
  assert.deepEqual(rows(store), []);
  store.apply(ev("session.execution.failed", { sessionID: "kid", error: "boom" }));
  assert.equal(store.feed()[0].helper, "explore");
  store.addHandoff("o", "o", "qa");
  assert.equal(store.feed()[0].toName, "Sana");
  store.apply(ev("session.deleted", { sessionID: "o" }));
  assert.deepEqual(rows(store), []);
});

test("other projects are named, minimal privacy hides titles and projects, and the list is capped", () => {
  const store = office();
  store.apply(ev("session.execution.succeeded", { sessionID: "o" }));
  store.apply(ev("session.created", { sessionID: "d", agent: "docs", title: "Private title" }), "/work/beta");
  for (let i = 0; i < 98; i++) store.apply(ev("session.execution.succeeded", { sessionID: "d" }));
  const far = store.feed().at(-1)!;
  assert.deepEqual([far.name, far.project, far.seat], ["Kai", "alpha", undefined]);
  store.privacy = "minimal";
  assert.doesNotMatch(JSON.stringify(store.feed()), /alpha|beta|Private title|Fix the build/);
  for (let i = 0; i < 20; i++) store.apply(ev("session.execution.succeeded", { sessionID: "d" }));
  assert.equal(store.feed().length, 100);
});
