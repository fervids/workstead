import test from "node:test";
import assert from "node:assert/strict";
// @ts-ignore plain browser module
import { inline, parse, plain } from "../web/markdown.js";

test("the usual shape of an answer becomes blocks", () => {
  const text = "It's **Hub**:\n\n- `a.lua` loader\n  continued\n  - nested\n1. one\n\n2. two\n\nEnd\n## More\n```lua\n- not *a* list\n```\n| A | B |\n|---|---|\n| 1 | 2 |";
  assert.deepEqual(parse(text).map((b: any) => [b.type, b.text ?? b.rows ?? b.items.map((x: any) => [x.text, x.depth, x.number])]), [
    ["p", "It's **Hub**:"],
    ["ul", [["`a.lua` loader\ncontinued", 0, undefined], ["nested", 1, undefined]]],
    ["ol", [["one", 0, 1], ["two", 0, 2]]],
    ["p", "End"],
    ["h", "More"],
    ["pre", "- not *a* list"],
    ["table", [["A", "B"], ["1", "2"]]],
  ]);
});

test("marks inside words, code and unfinished text are left alone", () => {
  assert.deepEqual(inline("a_b_c 2 * 3 * 4 `**x**` **open"), [["text", "a_b_c 2 * 3 * 4 "], ["code", "**x**"], ["text", " **open"]]);
  assert.deepEqual(inline("[bad](javascript:alert(1)) [ok](https://x.dev/a)"), [["text", "[bad](javascript:alert(1)) "], ["a", "ok", "https://x.dev/a"]]);
  assert.deepEqual(parse("```\nstill streaming"), [{ type: "pre", text: "still streaming" }]);
});

test("a bubble gets the words without the marks", () => {
  assert.equal(plain("**Polaris Hub** is `v1`\n\n- one\n- *two*"), "Polaris Hub is v1 one · two");
});
