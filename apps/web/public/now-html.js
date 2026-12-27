// The parts of the now card and of the screens above it, before anything is filled in.
import { ringSvg } from "./pixel-ui.js";
import { TODAY_CARDS, TODAY_DIALOGS } from "./today-board.js";
import { esc } from "./now-model.js";

export const icon = (name, w, h = w) => `<img src="/assets/icons/${name}.svg" width="${w}" height="${h}" alt="" />`;
export const SMALL_RING = { dots: 28, dot: 16 };
export const optBtn = (k, v, label, on) =>
    `<button type="button" data-${k}="${esc(v)}" aria-pressed="${on}">${esc(label)}</button>`;

export const CARD_HTML = `<link rel="stylesheet" href="/now.css">
<section id="now" aria-label="지금 할 일">
  <div id="win" aria-hidden="true"><div><canvas id="sky" width="192" height="344"></canvas><i id="frm"></i></div><u id="shd"></u></div>
  <div class="nt"><h2 id="nh">지금</h2><span id="ndw">
    <button type="button" id="wth" aria-label="날씨 보기"><img id="wti" src="/assets/icons/sun.svg" width="20" height="20" alt="" /></button>
    <span id="nd"></span>
    <button type="button" id="openChat" aria-label="대화 열기">
      <img src="/assets/icons/cat.svg" width="22" height="22" alt="" />
    </button>
  </span></div>
  <button id="pl" type="button" aria-label="오늘의 식물, 정원 보기">
    <img id="pli" src="/assets/icons/plant-1.svg" width="60" height="75" alt="" />
    <span><span id="plg">오늘 식물</span><b id="plt"></b><span id="pls"></span></span>
  </button>
  <p id="why"></p>
  <div class="bw">
    <button id="big" type="button"></button>
    <div class="rg xs" id="pr" role="timer" aria-label="남은 노는 시간" hidden>
      <div id="parc">${ringSvg(SMALL_RING)}</div>
      <b id="pt"></b>
    </div>
  </div>
  <p id="sub"></p>
  <div class="gain" id="g1"></div>
  <div class="nb"><button id="fin" type="button"><img id="fic" src="/assets/icons/can.svg" width="86" height="36" alt="" /><span id="fit">실행하기</span></button><button id="other" type="button" hidden>다른 일</button></div>
  <div class="low"><button id="hate" type="button" hidden>하기 싫어</button><button id="bank" type="button" hidden></button></div>
  <div id="til" hidden>
  <button type="button" data-go="0"><svg viewBox="0 0 20 20" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="M5 3.75H2.5V6.25H5zM17.5 3.75H7.5V6.25H17.5zM5 8.75H2.5V11.25H5zM17.5 8.75H7.5V11.25H17.5zM5 13.75H2.5V16.25H5zM17.5 13.75H7.5V16.25H17.5z"/></svg><span id="ti0"></span></button>
  <button type="button" data-go="3"><svg viewBox="0 0 8 8" fill="currentColor" shape-rendering="crispEdges" aria-hidden="true"><path d="M1 0h1v1h-1zM2 0h1v1h-1zM3 0h1v1h-1zM4 0h1v1h-1zM5 0h1v1h-1zM6 0h1v1h-1zM0 1h1v1h-1zM7 1h1v1h-1zM0 2h1v1h-1zM3 2h1v1h-1zM7 2h1v1h-1zM0 3h1v1h-1zM3 3h1v1h-1zM7 3h1v1h-1zM0 4h1v1h-1zM3 4h1v1h-1zM4 4h1v1h-1zM5 4h1v1h-1zM7 4h1v1h-1zM0 5h1v1h-1zM7 5h1v1h-1zM0 6h1v1h-1zM7 6h1v1h-1zM1 7h1v1h-1zM2 7h1v1h-1zM3 7h1v1h-1zM4 7h1v1h-1zM5 7h1v1h-1zM6 7h1v1h-1z"/></svg><span id="ti3"></span></button>
</div></section><div id="upl" role="status" hidden><span></span><button type="button"></button></div><div id="alr" hidden><span>제시간에 알려 줄까요?</span><button type="button">알림 켜기</button></div><div id="rps" hidden><span id="rpt"></span><button type="button" id="rpb"></button></div>${TODAY_CARDS}`;

export const OVERLAY_HTML = `<link rel="stylesheet" href="/now.css">
<section id="foc" aria-label="하는 중" hidden><div class="fi">
  <div class="nt"><button class="home" id="h1" type="button">처음으로</button><span id="ft"></span></div>
  <div id="tmr" role="timer" aria-label="남은 시간" hidden>
    <div id="arc"></div>
    <img data-plant id="tpl" src="/assets/icons/plant-1.svg" width="60" height="75" alt="" />
    <b id="left"></b>
    <button type="button" class="psb pb sub" id="ps1"></button>
    <small id="cap"></small>
  </div>
  <p id="kit" hidden>${icon("kit", 34, 30)}5분 응급키트</p>
  <p id="pln" hidden><span id="plw"></span><button id="plb" class="pb sub" type="button">바꾸기</button><button type="button" class="psb pb sub" id="ps2"></button></p>
  <p id="back" role="status" hidden>하던 일이 여기 있어요. 이어서 하면 돼요.</p>
  <p id="fw"></p>
  <p id="fb" tabindex="-1"></p>
  <p id="five" class="ec" role="status" hidden>${icon("pill", 24, 26)}<span id="fvt"></span></p>
  <div id="g2"></div>
  <p id="fm"></p>
  <div id="fl"></div>
  <form id="jot"><label for="ji">딴생각이 나면 적어 두고 돌아오기</label><div><input id="ji" maxlength="160" autocomplete="off" placeholder="예: 충전기 주문"><button type="submit" class="pb sub">할 일로</button><button id="jw" type="button" class="pb sub">아이디어로</button></div><p id="js" role="status"></p></form>
  <button id="fin2" type="button" hidden>${icon("trophy", 40, 36)}<span id="f2t">내가 해냄</span></button>
  <div class="nb"><button id="more" type="button" hidden>5분 더 하기</button><button id="fd" type="button"><img id="fdi" src="/assets/icons/flower.svg" width="38" height="38" alt="" /><span id="fdt">완료</span></button><button id="fs" type="button" class="pb sub">그만하기</button></div>
</div></section>
<section id="won" aria-label="얻은 시간" hidden><div class="fi">
  <div class="nt"><button class="home" id="h2" type="button">처음으로</button><span>해냈어요</span></div>
  <div id="wsc" aria-hidden="true"><img data-plant src="/assets/icons/plant-1.svg" width="118" height="147" alt="" /><i id="wsa"></i>${icon("heart", 36, 36)}</div>
  <p id="wa"></p>
  <p id="wb" tabindex="-1"></p>
  <p id="wc"></p>
  <div class="nb"><button id="wy" type="button">지금 쓰기</button><button id="wk" type="button" class="pb sub">모아 두기</button></div>
  <button id="wu" type="button">완료 되돌리기</button>
</div></section>
<section id="aft" aria-label="타이머가 끝난 뒤" hidden><div class="fi" id="ab"></div></section>
<dialog id="tim" aria-labelledby="timh"><div class="hd"><h2 id="timh">얼마나 할까요?</h2><button type="button" id="timx" aria-label="닫기">✕</button></div><div id="tl" role="radiogroup" aria-labelledby="timh"></div><form class="ask" id="own" hidden><div class="two"><div><label for="ow">몇 분 할까요?</label><input id="ow" type="number" inputmode="numeric" min="1" max="180" required></div><div><label for="or">몇 분 쉴까요?</label><input id="or" type="number" inputmode="numeric" min="1" max="60" required></div></div><button class="go" type="submit">이 시간으로 하기</button></form></dialog>
<dialog id="no" aria-labelledby="noh"><div id="ok" aria-hidden="true"><span id="okt">괜찮아!</span><img data-plant src="/assets/icons/plant-1.svg" width="84" height="105" alt="" /></div><div class="hd"><h2>${icon("cloud", 34, 28)}<span id="noh">하기 싫어</span></h2><button type="button" id="nox" aria-label="닫기">✕</button></div>
  <div id="pick">
    <button class="w3" type="button" id="lazy"><i>${icon("drop", 40)}</i><b>그냥 귀찮아</b><span>5분 응급처방, 5분만 하고 그만해도 돼요</span></button>
    <button class="w3" type="button" id="how1"><i>${icon("plant-3", 40)}</i><b>뭐부터 할지 모르겠어</b><span>작은 첫 행동 하나만 알려 줘요</span></button>
    <button class="w3" type="button" id="want"><i>${icon("cake", 40)}</i><b>다른 게 하고 싶어</b><span>끝내고 놀 시간을 걸어 둬요</span></button>
    <button class="w3" type="button" id="skip"><i>${icon("sleep", 40)}</i><b>오늘은 안 할래</b><span id="skn"></span></button>
    <button class="again" type="button" id="again">자꾸 막힌다면 <b>다시 시작하기</b></button>
  </div>
  <form class="ask" id="fsp" hidden>
    <p class="fq" id="fsq"></p>
    <div id="fsv"><b id="fsa" tabindex="-1"></b></div>
    <p id="fsr" tabindex="0" aria-label="AI에게 줄 프롬프트" hidden></p><p id="fsh" role="status"></p>
    <div id="fse" hidden><label for="fsi">딱 하나, 바로 할 수 있는 것</label><input id="fsi" maxlength="40" autocomplete="off"><small>다음에도 이 할 일에는 이걸 보여 줘요.</small></div>
    <button class="go" id="fsg">이것만 하기</button>
    <div id="fst"><button class="go sub" type="button" id="fsm">AI에게 부탁하기</button><button class="go sub" type="button" id="fsc">내가 정하기</button></div>
    <button class="skip" type="button" id="fsb">이전으로</button>
  </form>
  <form class="ask" id="nof" hidden>
    <label for="wt">지금 하고 싶은 건 뭐예요?</label><input id="wt" maxlength="40" autocomplete="off" placeholder="예: 스듀"><div class="ch" id="wca"></div><div class="ch" id="wch"></div>
    <span class="q">끝내면 얼마나 할까요?</span><div class="ch" id="wmh"></div>
    <button class="go" id="nog" type="submit"></button><button class="skip" type="button" id="prev">이전으로</button>
  </form>
</dialog>
<dialog id="cnt" aria-label="마음 가다듬기"><img data-plant src="/assets/icons/plant-1.svg" width="100" height="125" alt="" /><p id="cq">딴거 생각하지 말고<br>이것만 하자</p><div id="cn" role="timer"></div><p id="cw"></p><p id="cdr" aria-hidden="true">${icon("drop", 38).repeat(3)}</p><button id="cx" type="button">취소</button></dialog>
<dialog id="use" aria-labelledby="ush"><form class="ask" id="usf"><div class="hd"><h2 id="ush">모은 시간</h2><button type="button" id="usx" aria-label="닫기">✕</button></div>
  <label for="ut">뭐 하면서 쓸까요?</label><input id="ut" maxlength="40" autocomplete="off" placeholder="예: 스듀"><div class="ch" id="uch"></div>
  <span class="q">얼마나 쓸까요?</span><div class="ch" id="umh"></div><button class="go" id="usg" type="submit"></button>
</form></dialog>
<dialog id="gar" aria-labelledby="gh"></dialog>
<dialog id="wis" aria-labelledby="wih"><form class="pg" id="wif"><button class="home" id="h5" type="button">처음으로</button><h2 id="wih" style="margin-top:14px">잊지 말아야 할 본질</h2><p class="ld">할 일마다 내용에 맞는 문구가 보여요.<br>한 번만 적어 두면 돼요.</p><div id="wl"></div><p class="tip"><b>이렇게 골라요</b>할 일 제목에 '기출'이 있으면 '기출'을 적어 둔 문구가 나와요. 맞는 단어가 없으면 문구를 비워 둬요.</p><button class="go" id="wis2" type="submit">저장</button></form></dialog>
<section id="rp" data-no-swipe="true" aria-label="오늘 다시 짜기" hidden><div class="fi" id="rb"></div></section>
<section id="as" data-no-swipe="true" aria-label="할 일 알림" hidden><div class="fi" id="asb"></div></section>
<section id="ov" data-no-swipe="true" aria-label="밀린 일 하나씩 고르기" hidden><div class="fi" id="ob"></div></section>
${TODAY_DIALOGS}<div id="toast" role="status" hidden><span></span><button type="button">되돌리기</button></div>`;
