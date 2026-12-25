import test from "node:test";
import assert from "node:assert/strict";
import { placeName } from "../public/places.js";
import { readForecast, sky, weatherHtml } from "../public/weather.js";
import { ideas } from "../public/suggest-model.js";

test("a place gets the name of its district, on this device", () => {
  assert.equal(placeName(37.5563, 126.9236), "서울 마포구");
  assert.equal(placeName(37.2636, 127.0286), "경기 수원시");
  assert.equal(placeName(35.68, 139.76), "");
});

const time = Array.from({ length: 48 }, (_, i) => `2026-12-${26 + Math.floor(i / 24)}T${String(i % 24).padStart(2, "0")}:00`);
const answer = () => ({
  current: { time: "2026-12-26T21:15", temperature_2m: -4.4, apparent_temperature: -8.2, weather_code: 0, is_day: 0 },
  hourly: { time, temperature_2m: time.map((_, i) => (i === 23 ? null : i)), weather_code: time.map(() => 71), precipitation_probability: time.map(() => 19), is_day: time.map(() => 1) },
  daily: { time: ["2026-12-26", "2026-12-27"], weather_code: [0, 61], temperature_2m_min: [-9, null], temperature_2m_max: [-2, 3], precipitation_probability_max: [0, 70] }
});

test("the forecast starts at the current hour and invents no number", () => {
  const f = readForecast(answer());
  assert.deepEqual(f.now, { text: "맑음", art: "moon", temp: -4, feel: -8 });
  assert.equal(f.hours.length, 24);
  assert.deepEqual([f.hours[0].hour, f.hours[0].temp, f.hours[2].temp, f.hours[3].hour], [21, -4, null, 0]);
  const html = weatherHtml({ ...f, name: "서울 마포구", from: "here" });
  assert.match(html, /지금 있는 곳, 서울 마포구/);
  assert.match(html, /<small>내일<\/small>/);
  assert.doesNotMatch(html, /19%|null|NaN|undefined/);
  assert.match(weatherHtml({ ...f, name: "", from: "seoul" }), /서울 기준, 위치 켜기/);
  assert.throws(() => readForecast({ current: { temperature_2m: null } }));
  assert.equal(sky(86).text, "눈");
  assert.equal(sky(null).text, "");
});

const today = "2026-12-26";
const item = (id, t, d = "", len = 20, more = {}) => ({ id, t, d, time: "", dl: "", m: "", rank: 0, star: false, sub: [], len, arc: false, ...more });
const items = [
  item("a", "책 반납"), item("b", "대청소", "", 120), item("c", "지난 일", "2026-12-24", 45), item("d", "미룬 일"),
  item("e", "내일 일", "2026-12-27"), item("f", "모레 일", "2026-12-28"), item("g", "보관한 일", "", 10, { arc: true })
];
const memos = [{ content: "# 여행\n- [ ] 여권 사진\n- [x] 표 예매\n- [ ] 책 반납\n- [ ] 이미 넣은 일" }];

test("suggestions come from what is written down, in the agreed order", () => {
  const args = { items, memos, put: { d: today }, used: ["이미 넣은 일"], today };
  assert.deepEqual(ideas(args).map((x) => x.t), ["책 반납", "지난 일", "미룬 일", "여권 사진", "내일 일"]);
  assert.equal(ideas(args)[3].from, "메모 '여행'에서");
  assert.deepEqual(ideas({ ...args, mode: "low" }).map((x) => x.t), ["여권 사진", "책 반납", "미룬 일"]);
  assert.deepEqual(ideas({ items: [], today }), []);
});
