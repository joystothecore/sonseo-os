// The bones of the memo tab and of its windows.
import { toolRow } from "./memo-tools.js";

export const MEMO_HTML = `<link rel="stylesheet" href="/now.css"><link rel="stylesheet" href="/memo.css">
<main id="memo"><section id="desk">
<header id="mh"><h2>메모</h2><button type="button" id="left" class="tx" hidden></button><button type="button" id="sb" class="tx">검색</button></header>
<div id="sk" hidden><input id="sq" class="in" type="search" maxlength="100" autocomplete="off" enterkeyhint="search" placeholder="제목이나 내용으로 검색" aria-label="메모 검색"><button type="button" id="sx" class="tx">닫기</button></div>
<div id="sr" aria-live="polite" hidden></div>
<div id="tl" class="tl" role="toolbar" aria-label="메모에 넣기">${toolRow()}</div>
<div id="cmp"><input id="mt" maxlength="100" autocomplete="off" placeholder="제목" aria-label="제목"><textarea id="mb" rows="2" placeholder="떠오른 것이나, 통화와 메일에서 나온 말" aria-label="내용"></textarea><div id="cu"></div></div>
<div class="bt"><button type="button" class="pb" id="save">저장하기</button></div>
<p id="mnote" role="status" hidden><span></span><button type="button" class="tx">다시 부르기</button></p>
<div id="brd"><div id="wld"><svg id="ln" aria-hidden="true"></svg></div><p id="none" hidden>적어 둔 메모가 여기에 붙어요</p>
<div id="mapbar"><b>관계 지도</b><button type="button" class="pb sub" id="back">메모 보기</button></div>
<div id="zm"><button type="button" class="pb sub" id="zin" aria-label="확대">+</button><button type="button" class="pb sub" id="zout" aria-label="축소">−</button></div></div>
</section>
<section id="one" hidden></section></main>
<div id="tgs" role="listbox" hidden></div>
<input type="file" id="mpi" accept="image/*" multiple hidden><input type="file" id="mpf" hidden>
<div id="cmsg" role="status" hidden><span></span><button type="button"></button></div>
<dialog id="fs" class="sheet" aria-labelledby="fsh"><div class="hd"><h2 id="fsh"></h2><button type="button" data-close aria-label="닫기">✕</button></div><div id="fsl"></div><p class="hint" id="fsm" role="status"></p><p class="hint">누르면 날짜와 시간을 고칠 수 있어요. 글은 외부 AI로 보내지 않아요.</p></dialog>
<dialog id="lk" class="sheet" aria-labelledby="lkh"><div class="hd"><h2 id="lkh">어느 메모로 이을까요?</h2><button type="button" data-close aria-label="닫기">✕</button></div><input id="lq" class="in" type="search" maxlength="100" autocomplete="off" placeholder="검색" aria-label="메모 검색"><div id="ll"></div></dialog>
<dialog id="mp" class="sheet" aria-labelledby="mph"><div class="hd"><h2 id="mph">주소 넣기</h2><button type="button" data-close aria-label="닫기">✕</button></div>
<form id="mpu" novalidate><label for="mpa" class="hint">유튜브, SNS, 웹 페이지 주소. 메모 글에 바로 붙여도 똑같이 보여요</label><input id="mpa" class="in" type="url" inputmode="url" maxlength="1000" autocomplete="off" placeholder="https://"><p class="hint" id="mpe" role="status"></p><button type="submit" class="pb">주소 넣기</button></form></dialog>
<dialog id="mv" class="sheet" aria-labelledby="mvh"><div class="hd"><h2 id="mvh"></h2><button type="button" data-close aria-label="닫기">✕</button></div><div id="mvi"></div><a class="mpk" id="mvs" download>내려받기</a><a class="mpk" id="mvd" target="_blank" rel="noopener noreferrer">구글 드라이브에서 열기</a><button type="button" class="mpk" id="mvx">메모에서 빼기<small>구글 드라이브의 파일은 남아요</small></button></dialog>
<dialog id="fe" class="sheet" aria-labelledby="feh"><div class="hd"><h2 id="feh">고치기</h2><button type="button" data-close aria-label="닫기">✕</button></div><form id="fef">
<input id="fet" class="in" maxlength="160" autocomplete="off" aria-label="제목">
<div class="ch two2" id="fek"><button type="button" data-k="schedule_candidate">약속</button><button type="button" data-k="task_candidate">할 일</button></div>
<div class="two2"><input id="fed" class="in" type="date" aria-label="날짜"><input id="fes" class="in" type="time" aria-label="시간"></div>
<p class="hint" id="fee" role="status"></p><button class="go" type="submit">이대로 넣기</button></form></dialog>`;
