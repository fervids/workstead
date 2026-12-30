import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createMockHost } from "../scripts/mock-ctx.ts";
import { OfficeHost } from "../src/host.ts";
import { startOfficeServer } from "../src/server.ts";
import { DEMO_TEAM } from "../scripts/demo-team.ts";
import { OfficeStore } from "../src/store.ts";

const ev = (type: string, data: Record<string, unknown> = {}) => ({ type, data });
const model = { id: "big", providerID: "p" };
const seat = (store: OfficeStore, id = "ops") => store.snapshot().staff.find((m) => m.id === id)!;

test("usage adds up every conversation of a specialist in this project, helpers included", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.upsert({ id: "a", agent: "ops", cost: 1, tokens: { input: 100, output: 10, cache: { read: 9000, write: 0 } } }, "/work/a");
  store.upsert({ id: "b", agent: "ops", cost: 2, tokens: { input: 200, output: 20 } }, "/work/a");
  store.upsert({ id: "kid", agent: "explore", parentID: "b", cost: 0.5, tokens: { input: 5, output: 5 } }, "/work/a");
  store.upsert({ id: "x", agent: "build", cost: 4, tokens: { input: 1, output: 1 } }, "/work/a");
  store.upsert({ id: "far", agent: "ops", cost: 50, time: { updated: 1 } }, "/work/b");
  store.setPin("/work/a");
  assert.deepEqual(seat(store).usage, { conversations: 2, tokens: 340, cost: 3.5 });
  assert.deepEqual(store.snapshot().otherUsage, { conversations: 1, tokens: 2, cost: 4 });
  store.apply(ev("session.usage.updated", { sessionID: "a", cost: 1.5, tokens: { input: 150, output: 10 } }));
  assert.deepEqual(seat(store).usage, { conversations: 2, tokens: 390, cost: 4 });
  store.privacy = "minimal";
  const snap = store.snapshot();
  assert.deepEqual([snap.otherUsage, seat(store).usage, seat(store).context, seat(store).usedModel], [undefined, undefined, undefined, undefined]);
});

test("context size comes from the last step, not the running total, and is unknown after a summary", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.upsert({ id: "a", agent: "ops", model, tokens: { input: 900_000, output: 1 } });
  assert.equal(seat(store).context, undefined);
  store.apply(ev("session.step.ended", { sessionID: "a", tokens: { input: 1000, output: 500, reasoning: 77, cache: { read: 150_000, write: 500 } } }));
  assert.deepEqual(seat(store).context, { used: 152_000, limit: undefined });
  store.setModels({ data: [{ ...model, limit: { context: 200_000 } }] });
  assert.deepEqual(seat(store).context, { used: 152_000, limit: 200_000 });
  store.apply(ev("session.compaction.started", { sessionID: "a" }));
  assert.equal(seat(store).compacting, true);
  store.apply(ev("session.compaction.failed", { sessionID: "a" }));
  assert.deepEqual([seat(store).compacting, seat(store).context?.used], [false, 152_000]);
  store.apply(ev("session.compaction.ended", { sessionID: "a" }));
  assert.equal(seat(store).context, undefined);
});

test("older conversations get their size from the history, but not from before a summary", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.upsert({ id: "a", agent: "ops" });
  const reply = { type: "assistant", tokens: { input: 40, output: 2 } };
  store.noteHistory("a", [reply, { type: "compaction" }, { type: "user" }]);
  assert.equal(seat(store).context, undefined);
  store.noteHistory("a", { data: [reply, { type: "assistant" }, { type: "user" }] });
  assert.equal(seat(store).context?.used, 42);
  store.noteHistory("a", [{ type: "assistant", tokens: { input: 1 } }]);
  assert.equal(seat(store).context?.used, 42);
});

test("listed sessions bring their usage, and a summary can be asked for once at a time", async (t) => {
  const host = createMockHost({ directory: "/demo/project" });
  host.seed({ id: "a", agent: "ops", cost: 0.25, tokens: { input: 10, output: 5 }, model: { id: "local-coder", providerID: "ollama" } });
  const office = new OfficeHost(DEMO_TEAM);
  const detach = await office.addLocation(host.ctx);
  const server = await startOfficeServer(office, { port: 0, host: "127.0.0.1", webDir: join(import.meta.dirname, "..", "web") });
  t.after(async () => {
    host.stop();
    detach();
    await server.close();
  });
  assert.deepEqual(seat(office.store).usage, { conversations: 1, tokens: 15, cost: 0.25 });
  assert.equal(seat(office.store).usedModel, "ollama/local-coder");
  const compact = () => fetch(`${server.url}/api/control`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "compact", sessionID: "a" }) });
  assert.equal((await compact()).status, 200);
  await new Promise((resolve) => setTimeout(resolve, 20));
  assert.equal((await compact()).status, 409);
  assert.deepEqual(host.calls.compacts, ["a"]);
  assert.equal((await fetch(`${server.url}/usage.js`)).status, 200);
});
