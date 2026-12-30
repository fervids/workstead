import test from "node:test";
import assert from "node:assert/strict";
import { DEMO_TEAM } from "../scripts/demo-team.ts";
import { OfficeStore, QUIET_MS } from "../src/store.ts";

const ev = (type: string, data: Record<string, unknown> = {}) => ({ type, data });
const seat = (store: OfficeStore, id: string) => store.snapshot().staff.find((m) => m.id === id)!;

test("session lifecycle drives desk status, streaming text and idle bubble", () => {
  const store = new OfficeStore(DEMO_TEAM);
  assert.equal(store.snapshot().staff.length, DEMO_TEAM.length);
  assert.equal(seat(store, "designer").activity, "idle");
  assert.equal(seat(store, "designer").sessionID, undefined);

  store.apply(ev("session.created", { sessionID: "s1", agent: "designer", title: "Lena — Designer" }));
  assert.equal(seat(store, "designer").sessionID, "s1");
  assert.equal(seat(store, "designer").bubble, "");

  store.apply(ev("session.execution.started", { sessionID: "s1" }));
  assert.equal(seat(store, "designer").activity, "busy");
  assert.equal(seat(store, "designer").bubble, "Working…");

  store.apply(ev("session.tool.input.started", { sessionID: "s1", name: "edit" }));
  assert.equal(seat(store, "designer").tool, "edit");
  assert.equal(seat(store, "designer").bubble, "Working with edit…");

  store.apply(ev("session.tool.success", { sessionID: "s1" }));
  assert.equal(seat(store, "designer").tool, undefined);

  store.apply(ev("session.text.started", { sessionID: "s1" }));
  store.apply(ev("session.text.delta", { sessionID: "s1", delta: "Hel" }));
  assert.equal(seat(store, "designer").streaming, true);
  assert.equal(seat(store, "designer").bubble, "Hel");

  store.apply(ev("session.text.ended", { sessionID: "s1", text: "Hello there" }));
  store.apply(ev("session.execution.succeeded", { sessionID: "s1" }));
  assert.equal(seat(store, "designer").activity, "idle");
  assert.equal(seat(store, "designer").streaming, false);
  assert.equal(seat(store, "designer").bubble, "Hello there");
});

test("execution failure surfaces the error and the next run clears it", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "s1", agent: "qa" }));
  store.apply(ev("session.execution.started", { sessionID: "s1" }));
  store.apply(ev("session.execution.failed", { sessionID: "s1", error: { message: "provider timeout" } }));
  assert.equal(seat(store, "qa").activity, "error");
  assert.equal(seat(store, "qa").bubble, "Failed: provider timeout");

  store.apply(ev("session.execution.started", { sessionID: "s1" }));
  assert.equal(seat(store, "qa").activity, "busy");
  assert.equal(seat(store, "qa").bubble, "Working…");
});

test("permission and form requests wait on the desk until answered", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "s1", agent: "ops" }));

  store.apply(ev("permission.asked", { id: "perm_1", sessionID: "s1", action: "bash", resources: ["npm install"] }));
  assert.equal(seat(store, "ops").permission?.requestID, "perm_1");
  assert.match(seat(store, "ops").bubble, /Needs approval: bash/);

  store.apply(ev("permission.replied", { sessionID: "s1", requestID: "perm_1", reply: "once" }));
  assert.equal(seat(store, "ops").permission, undefined);

  store.apply(ev("form.created", { form: { id: "form_1", sessionID: "s1", title: "Scope?", fields: [{ key: "scope", type: "string", title: "Scope", required: true }, { key: "depth", type: "string", options: [{ value: "brief", label: "Brief" }] }] } }));
  assert.equal(seat(store, "ops").form?.id, "form_1");
  assert.equal(seat(store, "ops").form?.fields.length, 2);
  assert.equal(seat(store, "ops").bubble, "Question: Scope?");

  store.apply(ev("form.replied", { sessionID: "s1", id: "form_1", answer: { scope: "docs" } }));
  assert.equal(seat(store, "ops").form, undefined);
});

test("child sessions show as helpers on their parent's desk", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "root", agent: "researcher" }));
  store.apply(ev("session.created", { sessionID: "kid", parentID: "root", agent: "explore", title: "Look something up" }));
  store.apply(ev("session.execution.started", { sessionID: "kid" }));

  const mira = seat(store, "researcher");
  assert.equal(mira.sessionID, "root");
  assert.equal(mira.helpers.length, 1);
  assert.equal(mira.helpers[0].id, "kid");
  assert.equal(mira.helpers[0].activity, "busy");
  assert.equal(store.seatOf("kid"), "researcher");
  // the child must not steal another seat or show up as an unrelated session
  assert.equal(seat(store, "designer").sessionID, undefined);
  assert.equal(store.snapshot().others.length, 0);
});

test("busy session wins over a newer idle one for the same seat", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "old", agent: "docs" }));
  store.apply(ev("session.execution.started", { sessionID: "old" }));
  store.apply(ev("session.created", { sessionID: "new", agent: "docs" }));
  let docs = seat(store, "docs");
  assert.equal(docs.sessionID, "old");
  assert.equal(docs.sessions, 2);

  store.apply(ev("session.execution.succeeded", { sessionID: "old" }));
  store.apply(ev("session.renamed", { sessionID: "new", title: "Theo — newer" }));
  docs = seat(store, "docs");
  assert.equal(docs.sessionID, "new");
});

test("session deletion, unknown events and other agents are handled", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "s1", agent: "designer" }));
  store.apply(ev("session.created", { sessionID: "boss", agent: "build", title: "Main" }));
  assert.equal(store.snapshot().others.length, 1);
  assert.equal(store.snapshot().others[0].agent, "build");

  store.apply(ev("session.deleted", { sessionID: "s1" }));
  assert.equal(seat(store, "designer").sessionID, undefined);

  // must not throw or invent state
  store.apply(ev("session.text.delta", { sessionID: "ghost", delta: "boo" }));
  store.apply(ev("something.unknown", { sessionID: "s1" }));
  store.apply(null);
  store.apply({ type: "session.execution.started" });
  assert.equal(store.snapshot().staff.length, DEMO_TEAM.length);
});

test("locations: events carry a location, focus follows the latest activity, snapshot filters to it", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "a1", agent: "designer" }), "C:\\a");
  store.apply(ev("session.created", { sessionID: "b1", agent: "docs" }), "C:\\b");
  assert.equal(store.focusDirectory(), "C:\\b");
  assert.equal(store.locationOf("a1"), "C:\\a");

  let snap = store.snapshot();
  assert.equal(snap.directory, "C:\\b");
  assert.equal(snap.staff.find((m) => m.id === "docs")!.sessionID, "b1");
  assert.equal(snap.staff.find((m) => m.id === "designer")!.sessionID, undefined);

  // an explicit event location wins over the stream it arrived on, and activity moves the focus
  store.apply({ type: "session.execution.started", data: { sessionID: "a1" }, location: { directory: "C:\\a" } });
  snap = store.snapshot();
  assert.equal(store.focusDirectory(), "C:\\a");
  assert.equal(snap.directory, "C:\\a");
  assert.equal(snap.staff.find((m) => m.id === "designer")!.activity, "busy");
  assert.equal(snap.staff.find((m) => m.id === "docs")!.sessionID, undefined);

  // children stay on the same floor and show as helpers with agent + title
  store.apply(ev("session.created", { sessionID: "a2", parentID: "a1", agent: "explore", title: "Find the docs" }), "C:\\a");
  snap = store.snapshot();
  const lena = snap.staff.find((m) => m.id === "designer")!;
  assert.equal(lena.helpers.length, 1);
  assert.equal(lena.helpers[0].agent, "explore");
  assert.equal(lena.helpers[0].title, "Find the docs");
});

test("usage, model, queued inbox and outcome are tracked per session and exposed on the seat", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "s1", agent: "qa" }));
  store.apply(ev("session.step.started", { sessionID: "s1", model: { id: "deepseek-v4.1-flash", providerID: "opencode-go", variant: "max" } }));
  store.apply(ev("session.usage.updated", { sessionID: "s1", cost: 0.0123, tokens: { input: 100, output: 20, reasoning: 5, cache: { read: 0, write: 0 } } }));
  store.apply(ev("session.inbox.enqueued", { sessionID: "s1", inboxID: "i1" }));
  store.apply(ev("session.inbox.enqueued", { sessionID: "s1", inboxID: "i2" }));
  let s = store.get("s1")!;
  assert.equal(s.model, "opencode-go/deepseek-v4.1-flash");
  assert.equal(s.cost, 0.0123);
  assert.deepEqual(s.tokens, { input: 100, output: 20, total: 120 });
  assert.equal(s.queued, 2);

  store.apply(ev("session.inbox.delivered", { sessionID: "s1", inboxID: "i1" }));
  assert.equal(store.get("s1")!.queued, 1);
  store.apply(ev("session.inbox.cancelled", { sessionID: "s1", inboxID: "nope" }));
  assert.equal(store.get("s1")!.queued, 0);

  store.apply(ev("session.execution.started", { sessionID: "s1" }));
  store.apply(ev("session.execution.succeeded", { sessionID: "s1" }));
  s = store.get("s1")!;
  assert.equal(s.outcome, "succeeded");
  assert.equal(s.queued, 0);
  const seat = store.snapshot().staff.find((m) => m.id === "qa")!;
  assert.equal(seat.cost, 0.0123);
  assert.equal(seat.tokens?.total, 120);

  store.apply(ev("session.execution.started", { sessionID: "s1" }));
  store.apply(ev("session.execution.failed", { sessionID: "s1", error: { message: "provider timeout" } }));
  assert.equal(store.get("s1")!.outcome, "failed");
  store.apply(ev("session.execution.interrupted", { sessionID: "s1" }));
  assert.equal(store.get("s1")!.outcome, "interrupted");
});

test("attention lists asks oldest first, then quiet sessions, and clears when answered", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "a", agent: "docs" }));
  store.apply(ev("session.created", { sessionID: "b", agent: "ops" }));
  store.apply(ev("session.execution.started", { sessionID: "a" }));
  store.apply(ev("session.execution.started", { sessionID: "b" }));
  store.apply(ev("session.retry.scheduled", { sessionID: "b", error: { message: "rate limited" } }));
  assert.equal(store.get("b")!.activity, "retry");
  assert.equal(store.get("b")!.statusText, "rate limited");

  // form on docs is raised first, permission on ops second
  store.apply(ev("form.created", { form: { id: "f1", sessionID: "a", title: "Scope?", fields: [{ key: "scope", type: "string" }] } }));
  store.apply(ev("permission.asked", { id: "p1", sessionID: "b", action: "bash", resources: ["npm install"] }));
  let snap = store.snapshot();
  assert.deepEqual(snap.attention.map((x) => `${x.kind}:${x.seat}:${x.id}`), ["form:docs:f1", "permission:ops:p1"]);
  assert.equal(snap.attention[0].label, "Theo: Scope?");
  assert.equal(snap.staff.find((m) => m.id === "docs")!.waitingSince !== undefined, true);

  // busy session with no activity for over QUIET_MS is flagged, after the asks
  store.apply(ev("session.execution.started", { sessionID: "a" }));
  store.get("a")!.lastActivityAt = Date.now() - QUIET_MS - 5;
  snap = store.snapshot();
  assert.deepEqual(snap.attention.map((x) => x.kind), ["form", "permission", "quiet"]);
  assert.equal(snap.staff.find((m) => m.id === "docs")!.quiet, true);
  assert.match(snap.attention[2].label, /Theo has been quiet for 5 min/);

  // answering clears the ask and its waitingSince; the reply itself counts as fresh activity
  store.apply(ev("form.replied", { sessionID: "a", id: "f1", answer: { scope: "x" } }));
  store.apply(ev("permission.replied", { sessionID: "b", requestID: "p1", reply: "once" }));
  snap = store.snapshot();
  assert.deepEqual(snap.attention, []);
  assert.equal(snap.staff.find((m) => m.id === "docs")!.waitingSince, undefined);
  assert.equal(snap.staff.find((m) => m.id === "docs")!.quiet, false);

  // without events for longer than QUIET_MS the busy session is flagged again
  store.get("a")!.lastActivityAt = Date.now() - QUIET_MS - 5;
  snap = store.snapshot();
  assert.deepEqual(snap.attention.map((x) => x.kind), ["quiet"]);

  // fresh activity clears quiet
  store.apply(ev("session.text.delta", { sessionID: "a", delta: "still here" }));
  assert.equal(store.snapshot().attention.length, 0);
  assert.equal(store.snapshot().staff.find((m) => m.id === "docs")!.quiet, false);
});

test("bubble text is capped, and minimal privacy hides free text while keeping state", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "s1", agent: "docs", title: "Secret project title" }));
  store.apply(ev("session.created", { sessionID: "boss", agent: "build", title: "Build secret" }));
  store.apply(ev("session.execution.started", { sessionID: "s1" }));
  store.apply(ev("session.text.ended", { sessionID: "s1", text: "x".repeat(500) }));
  store.apply(ev("session.execution.succeeded", { sessionID: "s1" }));
  let snap = store.snapshot();
  let seat = snap.staff.find((m) => m.id === "docs")!;
  assert.equal(seat.bubble.length, 200);
  assert.ok(seat.bubble.endsWith("…"));
  assert.equal(snap.others[0].title, "Build secret");
  assert.equal(snap.privacy, "full");

  store.privacy = "minimal";
  store.apply(ev("session.execution.started", { sessionID: "s1" }));
  store.apply(ev("permission.asked", { id: "p1", sessionID: "s1", action: "bash", resources: ["C:\\secret\\.env"], message: "secret reason" }));
  snap = store.snapshot();
  seat = snap.staff.find((m) => m.id === "docs")!;
  assert.equal(seat.bubble, "Needs approval: bash");
  assert.deepEqual(seat.permission!.resources, []);
  assert.equal(seat.permission!.message, undefined);
  assert.equal(snap.privacy, "minimal");
  assert.equal(snap.attention[0].label, "Theo: Needs approval: bash");
  assert.equal(snap.others[0].title, undefined);

  store.apply(ev("form.created", { form: { id: "f1", sessionID: "s1", title: "Secret question", fields: [{ key: "q", type: "string", description: "secret hint", default: "secret" }] } }));
  snap = store.snapshot();
  seat = snap.staff.find((m) => m.id === "docs")!;
  assert.equal(seat.form!.title, "Question");
  assert.equal(seat.form!.fields[0].description, undefined);
  assert.equal(seat.form!.fields[0].default, undefined);

  // idle in minimal mode shows no free text at all once asks are answered
  store.apply(ev("permission.replied", { sessionID: "s1", requestID: "p1", reply: "once" }));
  store.apply(ev("form.cancelled", { sessionID: "s1", id: "f1" }));
  store.apply(ev("session.execution.succeeded", { sessionID: "s1" }));
  snap = store.snapshot();
  assert.equal(snap.staff.find((m) => m.id === "docs")!.bubble, "");
});

test("deleting a session removes its descendants; archived sessions leave the desk", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "root", agent: "qa" }));
  store.apply(ev("session.created", { sessionID: "kid", parentID: "root", agent: "general" }));
  store.apply(ev("session.created", { sessionID: "grandkid", parentID: "kid", agent: "explore" }));
  assert.equal(store.snapshot().staff.find((m) => m.id === "qa")!.helpers.length, 2);

  store.apply(ev("session.deleted", { sessionID: "root" }));
  assert.equal(store.get("root"), undefined);
  assert.equal(store.get("kid"), undefined);
  assert.equal(store.get("grandkid"), undefined);

  store.apply(ev("session.created", { sessionID: "old", agent: "ops" }));
  store.apply(ev("session.archived", { sessionID: "old" }));
  assert.equal(store.snapshot().staff.find((m) => m.id === "ops")!.sessionID, undefined);
  store.apply(ev("session.unarchived", { sessionID: "old" }));
  assert.equal(store.snapshot().staff.find((m) => m.id === "ops")!.sessionID, "old");
});

test("upsert keeps the first known fields and merges updates", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.upsert({ id: "s1", agent: "designer", title: "First" });
  store.upsert({ id: "s1", title: "Renamed" });
  const s = store.get("s1")!;
  assert.equal(s.agent, "designer");
  assert.equal(s.title, "Renamed");
  assert.equal(store.seatOf("s1"), "designer");
  assert.equal(store.seatOf("missing"), undefined);
});

test("asks from helpers, second sessions, deskless agents and other projects all reach the queue", () => {
  const store = new OfficeStore(DEMO_TEAM);
  const ask = (id: string, sessionID: string) => ev("permission.asked", { id, sessionID, action: "shell", resources: ["ls"] });
  store.apply(ev("session.created", { sessionID: "root", agent: "ops" }), "C:\\work\\alpha");
  store.apply(ev("session.created", { sessionID: "kid", parentID: "root", agent: "explore" }), "C:\\work\\alpha");
  store.apply(ev("session.created", { sessionID: "side", agent: "ops", title: "Side job" }), "C:\\work\\alpha");
  store.apply(ev("session.created", { sessionID: "far", agent: "qa" }), "C:\\work\\beta");
  store.apply(ev("session.created", { sessionID: "build", agent: "build" }), "C:\\work\\alpha");
  store.apply(ask("p-kid", "kid"));
  store.apply(ask("p-side", "side"));
  store.apply(ask("p-far", "far"));
  store.apply(ask("p-build", "build"));
  store.apply(ask("p-new", "never-announced"), "C:\\work\\alpha");
  store.apply(ev("session.execution.started", { sessionID: "root" }));

  const snap = store.snapshot();
  assert.deepEqual(snap.attention.map((x) => [x.id, x.seat, x.origin]), [
    ["p-kid", "ops", "helper explore"],
    ["p-side", "ops", "session “Side job”"],
    ["p-far", undefined, "project beta"],
    ["p-build", undefined, undefined],
    ["p-new", undefined, undefined],
  ]);
  assert.equal(snap.attention[0].sessionID, "kid");
  assert.equal(snap.staff.find((m) => m.id === "ops")!.permission?.requestID, "p-kid");
});

test("two asks in one session are both kept, and a finished run drops its approvals", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "s1", agent: "ops" }));
  for (const id of ["p1", "p2", "p2"]) store.apply(ev("permission.asked", { id, sessionID: "s1", action: "shell", resources: [] }));
  assert.deepEqual(store.snapshot().attention.map((x) => x.id), ["p1", "p2"]);
  store.apply(ev("permission.replied", { sessionID: "s1", requestID: "p2", reply: "once" }));
  assert.deepEqual(store.snapshot().attention.map((x) => x.id), ["p1"]);
  store.apply(ev("session.execution.interrupted", { sessionID: "s1" }));
  assert.deepEqual(store.snapshot().attention, []);
});

test("approvals granted faster than a person could are reported", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "s1", agent: "ops" }));
  const round = (id: string, ms: number, reply: string) => {
    store.apply({ type: "permission.asked", created: 1000, data: { id, sessionID: "s1", action: "shell", resources: ["secret"] } });
    store.apply({ type: "permission.replied", created: 1000 + ms, data: { sessionID: "s1", requestID: id, reply } });
  };
  round("slow", 2000, "once");
  round("rejected", 9, "reject");
  assert.equal(store.snapshot().autoApproved, undefined);
  round("auto", 9, "once");
  assert.deepEqual(store.snapshot().autoApproved, { count: 1, at: 1009, label: "Kai: shell" });
});

test("a handoff picked up before its id is known still counts as working, and stops with its session", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.apply(ev("session.created", { sessionID: "m", agent: "researcher" }));
  store.apply(ev("session.created", { sessionID: "kid", parentID: "m", agent: "explore" }));
  store.apply(ev("session.created", { sessionID: "o", agent: "ops" }));
  store.apply(ev("session.inbox.delivered", { sessionID: "o", inboxID: "msg_1" }));
  store.addHandoff("kid", "o", "ops", "msg_1");
  const view = store.snapshot().handoffs[0];
  assert.deepEqual([view.fromSeat, view.fromName, view.toSeat, view.status], ["researcher", "Mira", "ops", "working"]);
  store.apply(ev("session.execution.interrupted", { sessionID: "o" }));
  assert.equal(store.snapshot().handoffs[0].status, "stopped");
});
