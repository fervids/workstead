import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createMockHost } from "../scripts/mock-ctx.ts";
import type plugin from "../src/plugin.ts";

type Setup = (ctx: any) => Promise<() => Promise<void>>;

/** A query makes Node evaluate the file again, which is what an OpenCode hot reload does. */
async function generation(n: number): Promise<Setup> {
  const mod = (await import(`../src/plugin.ts?generation=${n}`)) as { default: typeof plugin };
  return mod.default.setup as unknown as Setup;
}

async function freePort(): Promise<number> {
  const probe = createServer().listen(0, "127.0.0.1");
  await new Promise((resolve) => probe.once("listening", resolve));
  const { port } = probe.address() as AddressInfo;
  await new Promise((resolve) => probe.close(resolve));
  return port;
}

async function office(t: TestContext) {
  const port = await freePort();
  const project = (name: string, agent: string, id: string) => {
    const host = createMockHost({ directory: `/work/${name}`, options: { port, host: "127.0.0.1", dataFile: join(tmpdir(), `workstead-test-${port}.json`) } });
    host.seed({ id, agent });
    t.after(() => host.stop());
    return host;
  };
  const state = async () => (await fetch(`http://127.0.0.1:${port}/api/state`)).json() as Promise<any>;
  /** Whether a request raised in a project still reaches the office. */
  const hears = async (host: ReturnType<typeof project>, sessionID: string, ask: string) => {
    host.emit({ type: "permission.asked", data: { id: ask, sessionID, action: "shell", resources: [] } });
    for (let i = 0; i < 30; i++) {
      if ((await state()).attention.some((x: any) => x.id === ask)) return true;
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    return false;
  };
  return { home: project("home", "docs", "h"), app: project("app", "ops", "a"), state, hears };
}

test("a project that did not reload stays in the office, also when the reloaded one reloads again", async (t) => {
  const { home, app, state, hears } = await office(t);
  const first = await generation(1);
  await first(home.ctx);
  const closeApp = await first(app.ctx);

  const second = await generation(2);
  const closeHome = await second(home.ctx); // only home reloads
  assert.equal(await hears(app, "a", "p1"), true);

  await closeHome(); // home reloads once more, without new plugin code
  const closeHomeAgain = await second(home.ctx);
  assert.equal(await hears(app, "a", "p2"), true, "app disappeared on the second reload");
  assert.equal(await hears(home, "h", "p3"), true);

  // Once every project is closed, whichever generation it came from, the office closes too.
  await closeApp();
  assert.equal(await hears(home, "h", "p4"), true);
  await closeHomeAgain();
  await assert.rejects(state());
});
