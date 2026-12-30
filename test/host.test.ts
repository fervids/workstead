import test from "node:test";
import assert from "node:assert/strict";
import { createMockHost } from "../scripts/mock-ctx.ts";
import type { WorksteadCtx } from "../src/context.ts";
import { OfficeHost } from "../src/host.ts";
import { DEMO_TEAM } from "../scripts/demo-team.ts";

const seat = (office: OfficeHost, id: string) => office.store.snapshot().staff.find((m) => m.id === id)!;

async function waitFor(check: () => boolean, ms = 1500): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > ms) throw new Error("timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

test("aggregates several locations, follows the latest activity and creates sessions there", async () => {
  const alpha = createMockHost({ directory: "C:\\proj\\alpha" });
  alpha.seed({ id: "a-design", agent: "designer", title: "Lena — Designer" });
  await new Promise((resolve) => setTimeout(resolve, 5)); // distinct seed clocks
  const beta = createMockHost({ directory: "C:\\proj\\beta" });
  beta.seed({ id: "b-docs", agent: "docs", title: "Theo — Docs" });
  const office = new OfficeHost(DEMO_TEAM);
  const detachAlpha = await office.addLocation(alpha.ctx);
  const detachBeta = await office.addLocation(beta.ctx);
  assert.equal(office.locationCount, 2);

  // beta was seeded last (newest updatedAt), so the office shows beta
  let snap = office.store.snapshot();
  assert.equal(snap.directory, "C:\\proj\\beta");
  assert.equal(seat(office, "docs").sessionID, "b-docs");
  assert.equal(seat(office, "designer").sessionID, undefined);

  // activity in alpha moves the office back to alpha
  alpha.emit({ type: "session.execution.started", data: { sessionID: "a-design" } });
  await waitFor(() => seat(office, "designer").activity === "busy");
  snap = office.store.snapshot();
  assert.equal(snap.directory, "C:\\proj\\alpha");
  assert.equal(seat(office, "designer").sessionID, "a-design");
  assert.equal(seat(office, "docs").sessionID, undefined);

  // a new seat session is created through the focused location's ctx
  const created = await office.createSession("qa", "Sana — QA");
  assert.equal(alpha.calls.created.length, 1);
  assert.equal(alpha.calls.created[0].agent, "qa");
  assert.equal(beta.calls.created.length, 0);
  assert.equal(office.store.locationOf(created.id), "C:\\proj\\alpha");
  await office.prompt(created.id, "Check the form");
  assert.deepEqual(alpha.calls.prompts.at(-1), { sessionID: created.id, text: "Check the form" });
  assert.equal(beta.calls.prompts.length, 0);

  detachAlpha();
  detachBeta();
  assert.equal(office.locationCount, 0);
});

test("routes control calls to the location that owns the session", async () => {
  const alpha = createMockHost({ directory: "C:\\proj\\alpha" });
  const beta = createMockHost({ directory: "C:\\proj\\beta" });
  alpha.seed({ id: "a-ops", agent: "ops" });
  beta.seed({ id: "b-ops", agent: "ops" });
  const office = new OfficeHost(DEMO_TEAM);
  await office.addLocation(alpha.ctx);
  await office.addLocation(beta.ctx);

  // beta is focused (seeded last), but control calls must go to the ctx that owns each session
  await office.interrupt("a-ops");
  assert.deepEqual(alpha.calls.interrupts, ["a-ops"]);
  assert.deepEqual(beta.calls.interrupts, []);

  await office.permissionReply("b-ops", "perm_1", "once");
  assert.equal(beta.calls.permissions[0].requestID, "perm_1");
  assert.equal(beta.calls.permissions[0].decision, "once");
  assert.equal(alpha.calls.permissions.length, 0);

  await office.formReply("a-ops", "form_1", { scope: "docs" });
  assert.deepEqual(alpha.calls.formReplies[0].answer, { scope: "docs" });

  const messages = await office.context("b-ops");
  assert.deepEqual(messages, []);
});

test("events arriving while seeding are buffered and replayed after the session list", async () => {
  let wake: (() => void) | undefined;
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const queue: unknown[] = [];
  const iterable: AsyncIterable<unknown> = {
    [Symbol.asyncIterator]() {
      return {
        next: () =>
          queue.length
            ? Promise.resolve({ value: queue.shift(), done: false })
            : new Promise((resolve) => {
                wake = () => resolve({ value: queue.shift(), done: false });
              }),
      };
    },
  };
  const emit = (event: unknown) => {
    queue.push(event);
    wake?.();
    wake = undefined;
  };
  const ctx = {
    location: { directory: "C:\\proj\\slow" },
    options: {},
    event: { subscribe: () => iterable },
    session: {
      async list() {
        await gate;
        return { data: [{ id: "slow-1", agent: "designer", title: "Seeded", time: { created: 1, updated: 2 } }], cursor: {} };
      },
      async create() {
        throw new Error("unused");
      },
      async prompt() {},
      async context() {
        return [];
      },
      async interrupt() {},
      form: { async reply() {}, async cancel() {} },
    },
    permission: { async reply() {} },
  } as unknown as WorksteadCtx;

  const office = new OfficeHost(DEMO_TEAM);
  const adding = office.addLocation(ctx);
  // the delta references a session that only exists after the seed list resolves
  emit({ type: "session.text.delta", data: { sessionID: "slow-1", delta: "streamed before seed finished" } });
  release();
  await adding;
  await waitFor(() => seat(office, "designer").bubble === "streamed before seed finished");
});

test("bootstraps permissions and forms that were already pending when the location loads", async () => {
  const host = createMockHost({ directory: "C:\\proj\\pending" });
  host.seed({ id: "p-ops", agent: "ops" });
  host.addPendingPermission("p-ops", { id: "perm_old", action: "bash", resources: ["npm test"], message: "Run tests?" });
  host.addPendingForm("p-ops", { id: "form_old", title: "Which branch?", fields: [{ key: "branch", type: "string" }] });

  const office = new OfficeHost(DEMO_TEAM);
  const detach = await office.addLocation(host.ctx);
  const ops = office.store.snapshot().staff.find((m) => m.id === "ops")!;
  assert.equal(ops.permission?.requestID, "perm_old");
  assert.equal(ops.form?.id, "form_old");
  assert.equal(office.store.snapshot().attention.length, 2);

  await office.permissionReply("p-ops", "perm_old", "once");
  await waitFor(() => !office.store.snapshot().staff.find((m) => m.id === "ops")!.permission);
  await office.formReply("p-ops", "form_old", { branch: "main" });
  await waitFor(() => !office.store.snapshot().staff.find((m) => m.id === "ops")!.form);
  assert.equal(office.store.snapshot().attention.length, 0);
  detach();
});

test("seeding follows cursor pagination and stops at the cap", async () => {
  const calls: Array<{ limit?: number; cursor?: string }> = [];
  const page = (from: number, n: number, next?: string) => ({
    data: Array.from({ length: n }, (_, i) => ({ id: `s${from + i}`, agent: "designer", time: { created: 1, updated: from + i } })),
    cursor: next ? { next } : {},
  });
  const ctx = {
    location: { directory: "C:\\proj\\paged" },
    options: {},
    event: { subscribe: () => ({ [Symbol.asyncIterator]: () => ({ next: () => new Promise(() => {}) }) }) },
    session: {
      async list(input: { directory?: string; limit?: number; cursor?: string }) {
        if (!input.directory) return page(0, 0); // looking for other projects
        calls.push({ limit: input.limit, cursor: input.cursor });
        if (!input.cursor) return page(0, 100, "c2");
        if (input.cursor === "c2") return page(100, 100, "c3");
        if (input.cursor === "c3") return page(200, 100, "c4");
        if (input.cursor === "c4") return page(300, 100, "c5");
        return page(400, 100, "c6");
      },
      async create() {
        throw new Error("unused");
      },
      async prompt() {},
      async context() {
        return [];
      },
      async interrupt() {},
      form: { async reply() {}, async cancel() {} },
    },
    permission: { async reply() {} },
  } as unknown as WorksteadCtx;

  const office = new OfficeHost(DEMO_TEAM);
  await office.addLocation(ctx);
  // 5 pages max x 100 sessions
  assert.equal(calls.length, 5);
  assert.deepEqual(calls.map((c) => c.cursor), [undefined, "c2", "c3", "c4", "c5"]);
  assert.equal(office.store.snapshot().staff.find((m) => m.id === "designer")!.sessions, 500);
});
