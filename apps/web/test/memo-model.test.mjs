import test from "node:test";
import assert from "node:assert/strict";
import { SIZE, card, edges, face, firstPlaces, freeSpot, isPlan, linked, markdown, tick, titleOf, unsettled, when } from "../public/memo-model.js";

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
