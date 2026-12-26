import assert from "node:assert/strict";
import test from "node:test";
import { edges } from "../public/memo-model.js";
import { TOOLS, slashAt, toolRow, toolsLike } from "../public/memo-tools.js";

test("a slash opens the list only where it stands on its own", () => {
  assert.deepEqual(slashAt("줄\n/", 3), { start: 2, word: "" });
  assert.deepEqual(slashAt("글 /사", 4), { start: 2, word: "사" });
  for (const text of ["12/26", "https://", "https://a.test/x", "그리고/또는", "/사진 ", "/2"]) assert.equal(slashAt(text, text.length), null, text);
});

test("the list narrows while a syllable is still half typed", () => {
  const names = (word) => toolsLike(word).map((t) => t.name);
  assert.equal(names("").length, TOOLS.length);
  for (const typed of ["사", "샂", "사지", "갤러리"]) assert.deepEqual(names(typed), ["사진"], typed);
  assert.deepEqual(names("유튜"), ["주소"]);
  assert.ok(names("할").includes("약속과 할 일 꺼내기"));
  assert.deepEqual(names("없는말"), []);
  // Every tool says what it does, and those in the row have a name under the icon.
  assert.ok(TOOLS.every((t) => t.hint && (t.act || t.put)));
  assert.equal(toolRow().match(/<svg/g).length, TOOLS.filter((t) => t.icon).length);
});

test("a tag's line does not break off where two memos are also joined by hand", () => {
  const at = (id, x, content, links = []) => ({ id, content, links, board_x: x, board_y: 0 });
  const list = [at("a", 0, "가 #같은", ["b"]), at("b", 200, "나 #같은"), at("c", 400, "다 #같은", ["d"]), at("d", 600, "라 #같은")];
  const lines = edges(list);
  const reached = new Set(["a"]);
  for (const _ of list) for (const [a, b, tag] of lines) if (tag && (reached.has(a.id) || reached.has(b.id))) reached.add(a.id).add(b.id);
  assert.equal(reached.size, 4);
  // The other kind is still there, and both know they lie side by side.
  assert.deepEqual(lines.filter((l) => !l[2]).map(([a, b, , both]) => [a.id + b.id, both]), [["ab", true], ["cd", true]]);
});
