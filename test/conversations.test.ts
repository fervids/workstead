import test from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { createMockHost } from "../scripts/mock-ctx.ts";
import { OfficeHost } from "../src/host.ts";
import { startOfficeServer } from "../src/server.ts";
import { DEMO_TEAM } from "../scripts/demo-team.ts";
import { OfficeStore } from "../src/store.ts";

const ev = (type: string, data: Record<string, unknown> = {}) => ({ type, data });

test("lists one person's conversations in this project, newest first", () => {
  const store = new OfficeStore(DEMO_TEAM);
  const add = (id: string, updated: number, extra = {}, place = "/work/a") => store.upsert({ id, agent: "ops", time: { updated }, ...extra }, place);
  add("old", 1, { title: "Fix the build" });
  add("default", 2, { title: "Kai — Ops" });
  add("other", 3, { agent: "qa" });
  add("kid", 4, { parentID: "old" });
  add("far", 5, {}, "/work/b");
  add("gone", 6);
  store.setPin("/work/a");
  store.apply(ev("session.archived", { sessionID: "gone" }));
  store.apply(ev("form.created", { form: { id: "f", sessionID: "old", title: "Which one?", fields: [] } }));
  assert.deepEqual(store.conversations("ops").map((c) => [c.sessionID, c.title, c.waiting]), [["old", "Fix the build", true], ["default", undefined, false]]);
  store.privacy = "minimal";
  assert.doesNotMatch(JSON.stringify(store.conversations("ops")), /Fix the build/);
});

test("an old error does not keep the desk once a newer conversation is there", () => {
  const store = new OfficeStore(DEMO_TEAM);
  store.upsert({ id: "bad", agent: "ops" });
  store.apply(ev("session.execution.failed", { sessionID: "bad", error: "boom" }));
  assert.equal(store.activeSession("ops")?.id, "bad");
  store.upsert({ id: "next", agent: "ops" });
  store.apply(ev("session.execution.succeeded", { sessionID: "next" }));
  assert.equal(store.activeSession("ops")?.id, "next");
});

test("a message goes to the picked conversation, a new one, or the desk's own", async (t) => {
  const host = createMockHost({ directory: "/demo/project" });
  host.seed({ id: "first", agent: "ops", title: "First" });
  host.seed({ id: "second", agent: "ops", title: "Second" });
  host.seed({ id: "sana", agent: "qa" });
  const office = new OfficeHost(DEMO_TEAM);
  const detach = await office.addLocation(host.ctx);
  const server = await startOfficeServer(office, { port: 0, host: "127.0.0.1", webDir: join(import.meta.dirname, "..", "web") });
  t.after(async () => {
    host.stop();
    detach();
    await server.close();
  });
  const chat = async (extra: object) => {
    const res = await fetch(`${server.url}/api/chat`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ seat: "ops", text: "Look at\nthe   logs", ...extra }) });
    return [res.status, (await res.json() as { sessionID?: string }).sessionID] as const;
  };
  const list = async () => (await (await fetch(`${server.url}/api/conversations?seat=ops`)).json() as { conversations: { sessionID: string; title?: string }[] }).conversations;
  assert.deepEqual((await list()).map((c) => c.sessionID).sort(), ["first", "second"]);
  assert.deepEqual(await chat({ sessionID: "first" }), [200, "first"]);
  assert.equal((await chat({ sessionID: "sana" }))[0], 409);
  assert.equal((await chat({ sessionID: "nope" }))[0], 409);
  assert.equal(host.calls.created.length, 0);
  const [status, fresh] = await chat({ fresh: true });
  assert.equal(status, 200);
  assert.equal(host.calls.created[0].title, "Look at the logs");
  assert.deepEqual(host.calls.prompts.map((p) => p.sessionID), ["first", fresh]);
  assert.equal((await list()).length, 3);
  assert.equal((await fetch(`${server.url}/conversations.js`)).status, 200);
});
