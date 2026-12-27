// Made-up tasks, shown until the app is connected.
import { iso } from "./tasks-model.js";

export function demoTasks() {
  const T = (t, d, time, rank, o = {}) => ({
    t,
    d: d == null ? "" : iso(d),
    time,
    rank,
    star: !!o.s,
    dl: o.dl == null ? "" : iso(o.dl),
    m: o.m || "",
    sub: o.sub || [],
    u: o.u,
  });
  const init = {
    mode: 1,
    tab: 0,
    open: [],
    chk: ["2"],
    groups: [],
    box: false,
    items: [
      T("공연 의상 고르기", 0, "12:00", 1, { s: 1, dl: 0, u: 5 }),
      T("은행 서류 보내기", 0, "12:00", 1, { u: 9 }),
      T("악기 수리점 전화", 0, "12:00", 2, {
        m: "픽업 가능한 날짜 물어보기",
        u: 12,
      }),
      T("택배 접수", 0, "12:00", 2, { u: 3 }),
      T("합주곡 정리하기", 0, "14:00", 1, {
        s: 1,
        dl: 3,
        m: "세트리스트 초안을 보고 순서를 정한다.\n1. 첫 곡은 템포가 빠른 곡으로\n2. 중간에 쉬어가는 곡 하나\n3. 마지막 곡 후보 두 개 비교",
        sub: [
          ["후보곡 여섯 개 듣기", 1],
          ["멤버에게 순서 공유", 0],
        ],
        u: 11,
      }),
      T("메일함 정리", 0, "", 3, { u: 7 }),
      T("장보기", 1, "19:00", 2, {
        sub: [
          ["우유", 0],
          ["달걀", 0],
          ["세제", 0],
        ],
        u: 10,
      }),
      T("합주실 예약", 1, "", 1, { dl: 1, u: 8 }),
      T("공연 포스터 확인", 3, "15:00", 1, {
        s: 1,
        dl: 5,
        m: "인쇄소에 보내기 전에 날짜와 장소 확인",
        u: 6,
      }),
      T("서랍 정리", 4, "", 3, { u: 2 }),
      T("책장 정리", null, "", 0, { u: 4 }),
      T("신청서 제출", -2, "", 1, {
        dl: -1,
        m: "증명사진 파일 첨부하기",
        u: 1,
      }),
      T("기타 줄 주문", -3, "", 2, { s: 1, u: 0 }),
      T("사진 백업", -5, "", 0, { u: -1 }),
      { ...T("겨울 옷 정리", -12, "", 3, { u: -2 }), arc: true },
    ],
  };

  init.items.forEach((x, i) => {
    x.id = String(i + 1);
    x.len = null;
    x.createdAt = String(x.u + 20);
    x.sub = x.sub.map(([t, rank], j) => ({
      id: x.id + "-" + j,
      t,
      rank,
      sub: [],
      parentId: x.id,
    }));
  });
  return init;
}
