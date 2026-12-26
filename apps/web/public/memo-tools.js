// What can be put into a memo: the row of icons, and the list that opens after a "/".
import { keys } from "./memo-model.js";

// 12 by 12 dots, in the colour of the text around them.
const dots = (rows) => {
  let d = "";
  rows.forEach((row, y) => {
    for (const run of row.matchAll(/#+/g)) d += `M${run.index} ${y}h${run[0].length}v1h-${run[0].length}z`;
  });
  return `<svg viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true"><path fill="currentColor" d="${d}"/></svg>`;
};
const ICONS = {
  pic: dots(["", "############", "#..........#", "#.......##.#", "#.......##.#", "#..#.......#", "#.###...#..#", "#######.##.#", "############", "############", "############"]),
  file: dots([".#######", ".#.....##", ".#.....###", ".#.....####", ".#........#", ".#..####..#", ".#........#", ".#..####..#", ".#........#", ".#........#", ".##########"]),
  url: dots(["", "", "", ".####..####", "#....##....#", "#..######..#", "#..######..#", "#....##....#", ".####..####"]),
  check: dots(["##########", "#........#", "#........##", "#.......##", "#......###", "#.#...##.#", "#.##.##..#", "#..###...#", "#...#....#", "#........#", "##########"]),
  head: dots(["", "##......##", "##......##", "##......##", "##......##", "##########", "##########", "##......##", "##......##", "##......##", "##......##"]),
  list: dots(["", "##..########", "##..########", "", "", "##..########", "##..########", "", "", "##..########", "##..########"]),
  tag: dots(["", "...##..##", "...##..##", ".##########", ".##########", "...##..##", "...##..##", ".##########", ".##########", "...##..##", "...##..##"]),
  memo: dots(["#######", "#.....#", "#.....#", "#.....#", "#.....######", "#######....#", ".....#.....#", ".....#.....#", ".....#.....#", ".....#######"]),
};

// `put` is written into the text; `act` opens something. Only those with an icon are in the row.
export const TOOLS = [
  { act: "pic", name: "사진", hint: "갤러리에서 고르거나 새로 찍어요", also: "이미지 갤러리 카메라 photo", icon: ICONS.pic },
  { act: "file", name: "파일", hint: "폰이나 구글 드라이브에서 골라요", also: "드라이브 문서 file", icon: ICONS.file },
  { act: "url", name: "주소", hint: "유튜브, SNS, 웹 페이지를 카드로 보여 줘요", also: "링크 유튜브 영상 스레드 인스타 sns link", icon: ICONS.url },
  { put: "- [ ] ", name: "체크", hint: "누르면 완료되는 칸", also: "할일 투두 todo check", icon: ICONS.check },
  { put: "# ", name: "제목", hint: "큰 글씨로 보이는 줄", also: "큰글씨 title", icon: ICONS.head },
  { put: "- ", name: "목록", hint: "점으로 시작하는 줄", also: "리스트 list", icon: ICONS.list },
  { put: "#", name: "태그", hint: "같은 태그를 단 메모끼리 이어져요", also: "tag", icon: ICONS.tag },
  { act: "memo", name: "잇기", hint: "다른 메모를 골라 이어요", also: "메모 연결 링크", icon: ICONS.memo },
  { put: "**", name: "굵게", hint: "굵은 글씨", also: "볼드 bold" },
  { put: "> ", name: "인용", hint: "왼쪽에 줄이 그어진 글", also: "quote" },
  { act: "find", name: "약속과 할 일 꺼내기", hint: "이 글에 적힌 약속과 할 일을 찾아서, 고른 것만 캘린더와 할 일에 넣어요", also: "할일 일정 캘린더 찾기" },
];
export const toolRow = () => TOOLS.map((t, i) => (t.icon ? `<button type="button" data-tool="${i}">${t.icon}<span>${t.name}</span></button>` : "")).join("");

// The "/" being written right before the caret. One inside a word, a date or an address is not a command.
const OPEN_SLASH = /(?<!\S)\/(\p{L}*)$/u;
export function slashAt(text, caret) {
  const m = text.slice(0, caret).match(OPEN_SLASH);
  return m && { start: m.index, word: m[1] };
}
export function toolsLike(word) {
  const start = keys(word);
  return TOOLS.filter((t) => `${t.name} ${t.also}`.split(" ").some((w) => keys(w).startsWith(start)));
}
