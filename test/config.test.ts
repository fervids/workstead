import test from "node:test";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { DEFAULT_HOST, DEFAULT_PORT, isOpenCodeServiceDir, loadConfig } from "../src/config.ts";

test("loadConfig: options win over env, then defaults", () => {
  const dataFile = join(homedir(), ".config", "workstead", "office.json");
  const base = { port: DEFAULT_PORT, host: DEFAULT_HOST, debug: false, privacy: "full", dataFile };
  assert.deepEqual(loadConfig(undefined, {}), base);
  assert.deepEqual(loadConfig({ port: 4800 }, { WORKSTEAD_PORT: "4900", WORKSTEAD_HOST: "0.0.0.0" }), { port: 4800, host: "0.0.0.0", debug: false, privacy: "full", dataFile });
  assert.deepEqual(loadConfig({}, { WORKSTEAD_PORT: "4900", WORKSTEAD_HOST: "localhost" }), { port: 4900, host: "localhost", debug: false, privacy: "full", dataFile });
  assert.equal(loadConfig({ privacy: "minimal" }, {}).privacy, "minimal");
  assert.equal(loadConfig({}, { WORKSTEAD_PRIVACY: "minimal" }).privacy, "minimal");
  assert.equal(loadConfig({ privacy: "full" }, { WORKSTEAD_PRIVACY: "minimal" }).privacy, "full");
  // invalid values are ignored instead of crashing the host
  assert.deepEqual(loadConfig({ port: "abc", host: "  " }, { WORKSTEAD_PORT: "99999" }), base);
  assert.equal(loadConfig({ port: 4800.5 }, {}).port, DEFAULT_PORT);
  assert.equal(loadConfig({ port: 0 }, {}).port, 0);
  assert.equal(loadConfig({ debug: true }, {}).debug, true);
  assert.equal(loadConfig({}, { WORKSTEAD_DEBUG: "1" }).debug, true);
  assert.equal(loadConfig({ debug: false }, { WORKSTEAD_DEBUG: "1" }).debug, false);
});

test("isOpenCodeServiceDir flags OpenCode's own config/data directories only", () => {
  const home = homedir();
  assert.equal(isOpenCodeServiceDir(join(home, ".config", "opencode")), true);
  assert.equal(isOpenCodeServiceDir(join(home, ".config", "opencode") + "\\"), true);
  assert.equal(isOpenCodeServiceDir(join(home, ".local", "share", "opencode")), true);
  assert.equal(isOpenCodeServiceDir(join(home, "Downloads", "Workstead")), false);
  assert.equal(isOpenCodeServiceDir(join(home, ".config", "opencode", "plugins")), false);
  assert.equal(isOpenCodeServiceDir(undefined), false);
});
