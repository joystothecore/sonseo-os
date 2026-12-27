// The bones of the task screen and of its window.
export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => "&#" + c.charCodeAt(0) + ";");

export const TASKS_HTML = `<link rel="stylesheet" href="/tasks.css"><main><div class="top"><h1><button id="home">할 일</button></h1><button id="add" aria-label="할 일 추가"><svg viewBox="0 0 18 18"><path d="M9 2v14M2 9h14" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg></button></div>
<div class="dial" id="dial" role="tablist" aria-label="보기">
<div id="lbs"></div><button id="push">PUSH</button></div><div class="base"></div>
<div class="sw" id="sw" role="radiogroup" aria-label="정렬"><i id="th"></i><button role="radio" id="s0">우선순위순</button><button role="radio" id="s1">시간순</button><button role="radio" id="s2">최근 추가순</button></div><div id="notice" role="status"></div><div id="list"></div><div id="soft" hidden><p id="sfp"></p><div id="sfl"></div><button type="button" id="sfb"></button></div></main>
<div id="toast" role="status" hidden><span></span><button>되돌리기</button></div>
<dialog id="dlg"><form id="form"><div class="hd"><h2 id="dt">할 일 추가</h2><button type="button" id="x" aria-label="닫기">✕</button></div>
<div class="tt"><input id="title" aria-label="제목" placeholder="할 일 제목" required  autocomplete="off"><button type="button" id="star" aria-label="별표"><svg viewBox="0 0 24 24"><path d="M12 2.6l2.9 6 6.6.9-4.8 4.6 1.2 6.5L12 17.5l-5.9 3.1 1.2-6.5L2.5 9.5l6.6-.9z"/></svg></button></div>
<div class="f"><label for="date">날짜</label><input id="date" type="date"><div class="ch" id="dch"></div></div>
<div class="f"><label for="time">시간</label><input id="time" type="time"><div class="ch" id="tch"></div><small id="night" hidden></small></div>
<div class="f" id="lrow"><span>걸리는 시간</span><div class="ch" id="lch"></div></div>
<div class="f"><label for="dead">마감일</label><input id="dead" type="date"></div>
<div class="f"><span>우선순위</span><div class="ch" id="ranks"></div></div>
<div id="children"></div><label class="ml" for="memo">메모</label><textarea id="memo" placeholder="메모 입력"></textarea>
<div class="bt"><button type="button" id="done">완료 처리</button><button id="save">저장</button></div></form></dialog>
`;
