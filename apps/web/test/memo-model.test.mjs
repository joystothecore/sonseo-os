import test from "node:test";
import assert from "node:assert/strict";
import { SIZE, card, edges, face, firstPlaces, freeSpot, isPlan, kin, linked, markdown, parts, seek, tagAt, tagsLike, tagsOf, tick, titleOf, unsettled, when, whole } from "../public/memo-model.js";

const memo = (id, content, more = {}) => ({ id, content, links: [], ...more });

test("a memo shows its own title, its event, or its first line", () => {
  assert.equal(titleOf(memo("a", "본문", { title: "견본" })), "견본");
  assert.deepEqual(face(memo("a", "[주간 회의] 자료")), { t: "주간 회의", rest: "자료", from: 0 });
  assert.deepEqual(face(memo("a", "\n# 장보기\n- [ ] 우유")), { t: "장보기", rest: "- [ ] 우유", from: 2 });
  assert.equal(titleOf(memo("a", "")), "새 메모");
});

test("a first line too long for a title, or with a box, is still shown whole below it", () => {
  const long = "가".repeat(40);
  assert.equal(face(memo("a", long)).rest, long);
  assert.ok(face(memo("a", long)).t.endsWith("…"));
  assert.equal(face(memo("a", "- [ ] 우유\n빵")).rest, "- [ ] 우유\n빵");
});

test("nothing written in a memo becomes a tag", () => {
  const html = markdown('<img src=x onerror=alert(1)>\n[["><script>]]\n**<b onclick=x>**');
  assert.doesNotMatch(html, /<img|<script|<b onclick/);
  assert.doesNotMatch(html, /data-link="">/);
});

test("ticking a box changes that line only, also below a title taken from the text", () => {
  const m = memo("a", "# 장보기\n- [ ] 우유\n  * [x] 빵\n그냥 줄");
  const f = face(m);
  assert.match(markdown(f.rest, f.from), /data-line="1".*data-line="2"/);
  assert.equal(tick(m.content, 1), "# 장보기\n- [x] 우유\n  * [x] 빵\n그냥 줄");
  assert.equal(tick(m.content, 2), "# 장보기\n- [ ] 우유\n  * [ ] 빵\n그냥 줄");
  assert.equal(tick(m.content, 3), m.content);
  assert.equal(tick(m.content, 9), m.content);
});

test("links by id and by written title make one line between two memos", () => {
  const list = [memo("a", "여행\n[[장보기]]", { links: ["b", "gone"] }), memo("b", "# 장보기\n[[여행]]"), memo("c", "[[없는 메모]]")];
  assert.deepEqual(linked(list[0], list).map((m) => m.id), ["b"]);
  assert.equal(edges(list).length, 1);
  assert.doesNotMatch(card("줄\n[[장보기]]"), /장보기/);
});

test("new places never cover a memo that is already on the board", () => {
  const list = [memo("a", "", { board_x: 0, board_y: 0 }), memo("b", "", { created_at: "1" }), memo("c", "", { created_at: "2" }), memo("d", "", { created_at: "3" })];
  const places = firstPlaces(list);
  assert.deepEqual(places.map((p) => p.id), ["d", "c", "b"]);
  const all = [{ x: 0, y: 0 }, ...places];
  const spot = freeSpot([{ board_x: 0, board_y: 0 }], 10, 10);
  all.push(spot);
  const apart = (p, q) => Math.abs(p.x - q.x) >= SIZE || Math.abs(p.y - q.y) >= SIZE;
  for (const p of places) assert.ok(all.filter((q) => q !== p && q !== spot).every((q) => apart(p, q)));
  assert.ok(apart(spot, { x: 0, y: 0 }));
  assert.deepEqual(firstPlaces(list.slice(0, 1)), []);
});

test("an event needs a date and a time; without them it is a task", () => {
  const c = { candidate_type: "schedule_candidate", due_date_kst: "2026-12-27", due_time_kst: "15:00" };
  assert.ok(isPlan(c));
  assert.equal(when(c), "12/27 일 15:00");
  assert.ok(!isPlan({ ...c, due_time_kst: null }));
  assert.equal(when({}), "날짜 없음");
});

test("what is waiting, or was not saved lately, stays on the list", () => {
  const now = Date.parse("2026-12-26T00:00:00Z");
  const list = [
    { id: 1, review_status: "pending" },
    { id: 2, review_status: "rejected" },
    { id: 3, review_status: "approved", registration: { state: "done" }, updated_at: "2026-12-25T00:00:00Z" },
    { id: 4, review_status: "approved", registration: { state: "none" }, updated_at: "2026-12-25T00:00:00Z" },
    { id: 5, review_status: "approved", registration: { state: "none" }, updated_at: "2026-12-20T00:00:00Z" },
  ];
  assert.deepEqual(unsettled(list, now).map((c) => c.id), [1, 4]);
});

test("search needs every word, puts title matches first and shows the line that matched", () => {
  const list = [
    memo("a", "여행\n- [ ] 우유 사기", { created_at: "3" }),
    memo("b", "본문", { title: "우유 목록", created_at: "1" }),
    memo("c", `기록\n${"가".repeat(30)} Milk 우유`, { created_at: "2" }),
  ];
  assert.deepEqual(seek(list, " 우유 ").map((h) => h.m.id), ["b", "a", "c"]);
  assert.equal(seek(list, "우유")[1].line, "우유 사기");
  assert.match(seek(list, "milk 우유")[0].line, /^….*Milk 우유$/);
  assert.deepEqual(seek(list, "우유 없는말"), []);
  assert.deepEqual(seek(list, "  "), []);
});

test("a tag stands on its own; headings, numbers and web addresses are not tags", () => {
  const tags = (c) => [...tagsOf(memo("a", c))];
  assert.deepEqual(tags("#여행 (#Trip) **#짐**\n- [ ] 표 #2026여름, #여행"), ["여행", "trip", "짐", "2026여름"]);
  assert.deepEqual(tags("# 제목\n#1 https://a.test/#top a#b ##"), []);
  assert.match(markdown("표 #여행"), /<a [^>]*data-tag="여행">#여행<\/a>/);
  assert.match(markdown("[[a #b]]"), /data-link="a #b">a #b<\/a>/);
  assert.match(markdown("it's"), /^<p>it&#39;s<\/p>$/);
});

test("a line of tags is not the title, and nothing is hidden for it", () => {
  assert.deepEqual(face(memo("a", "#여행\n표 예약\n짐")), { t: "표 예약", rest: "#여행\n표 예약\n짐", from: 0 });
  assert.equal(titleOf(memo("a", "#여행")), "#여행");
});

test("memos with the same tag are joined with as few lines as reach them all", () => {
  const at = (id, x, content, more) => memo(id, content, { board_x: x, board_y: 0, ...more });
  const list = [at("a", 0, "#여행"), at("d", 600, "끝 #여행"), at("b", 200, "표 #여행"), at("c", 400, "짐 #여행", { links: ["a"] }), at("e", 0, "없음")];
  assert.deepEqual(kin(list[0], list).map((m) => m.id), ["d", "b", "c"]);
  assert.deepEqual(linked(list[0], list), []);
  assert.deepEqual(edges(list).map((e) => [e[0].id, e[1].id].sort().join("") + (e[2] ? " tag" : "")).sort(), ["ab tag", "ac", "bc tag", "cd tag"]);
  assert.deepEqual(seek(list, "#여").length, 4);
  assert.deepEqual(seek(list, "#여행 짐").map((h) => h.m.id), ["c"]);
});

test("a thousand tagged memos are worked out quickly", () => {
  const list = Array.from({ length: 1000 }, (_, i) => memo("m" + i, `줄 ${i} #하나`, { board_x: (i % 32) * 160, board_y: Math.floor(i / 32) * 160 }));
  const start = performance.now();
  assert.equal(edges(list).length, 999);
  assert.ok(performance.now() - start < 1500);
});

test("the tag being written is known by the caret; a heading or an address is not one", () => {
  assert.deepEqual(tagAt("줄\n#테스 뒤", 5), { start: 2, word: "테스" });
  assert.deepEqual(tagAt("#", 1), { start: 0, word: "" });
  for (const text of ["# 제목", "a#b", "#여행 ", "https://a.test/#x"]) assert.equal(tagAt(text, text.length), null);
});

test("tags in use are offered while a syllable is still half typed, the most used first", () => {
  const list = [memo("a", "#테스트 #여행"), memo("b", "#테스트\n#테니스"), memo("c", "#Trip #테스트")];
  assert.deepEqual(tagsLike(list, ""), ["테스트", "여행", "테니스", "Trip"].sort((a, b) => (a === "테스트" ? -1 : b === "테스트" ? 1 : a.localeCompare(b, "ko"))));
  for (const typed of ["ㅌ", "테", "텟", "테ㅅ", "테스", "테슽"]) assert.equal(tagsLike(list, typed)[0], "테스트", typed);
  assert.deepEqual(tagsLike(list, "텐"), ["테니스"]);
  assert.deepEqual(tagsLike(list, "여해"), ["여행"]);
  assert.deepEqual(tagsLike(list, "tr"), ["Trip"]);
  assert.deepEqual(tagsLike(list, "테스트"), []);
});

test("empty lines below a title taken from the text are not shown, and boxes keep their line", () => {
  const m = memo("a", "장보기\n\n- [ ] 우유");
  assert.deepEqual(face(m), { t: "장보기", rest: "- [ ] 우유", from: 2 });
});

test("a memo is split for writing and put together again without losing a line", () => {
  for (const content of ["장보기\n\n- [ ] 우유", "# 장보기\n우유", "[주간 회의] 자료", "- [ ] 우유\n빵", "#여행\n표 예약\n짐", "가".repeat(40), "한 줄"]) {
    const p = parts(memo("a", content));
    assert.deepEqual(whole({ ...p, was: p.title }, p.title, p.body), { content }, content);
  }
  assert.deepEqual(parts(memo("a", "본문", { title: "제목" })), { title: "제목", head: null, body: "본문" });
  assert.deepEqual(parts(memo("a", "# 장보기\n우유")), { title: "장보기", head: "# 장보기", body: "우유" });
  assert.equal(parts(memo("a", "")).title, "");
});

test("a new title replaces the line it was read from, or becomes a real title when it cannot", () => {
  const p = parts(memo("a", "# 장보기\n우유"));
  const put = (title, body = p.body) => whole({ ...p, was: p.title }, title, body);
  assert.deepEqual(put("마트"), { content: "# 마트\n우유", head: "# 마트" });
  assert.deepEqual(put("장보기", "우유\n빵"), { content: "# 장보기\n우유\n빵" });
  assert.deepEqual(put("가".repeat(30)), { content: "우유", title: "가".repeat(30), head: null });
  assert.deepEqual(put(""), { content: "우유", head: null });
  assert.deepEqual(whole({ head: null, was: "가" }, "나", "본문"), { content: "본문", title: "나" });
});
