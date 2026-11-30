/**
 * SONSEO OS — Dust Mist Mobile & PC PWA Client (Figma Design System + M0-05 v2)
 * Same-origin `/api/*` via Cloudflare Pages Functions Service Binding on *.pages.dev,
 * with clean synthetic offline fallback. Memory-only state (never uses browser storage).
 */

const DEFAULT_API_BASE =
  typeof window !== "undefined" && window.location.hostname.endsWith(".pages.dev")
    ? ""
    : "http://127.0.0.1:8787";

const ENERGY_COPY = {
  normal: "오늘은 핵심 1개만 끝내도 충분해요",
  low: "저에너지 모드 · 5분 워밍업 1개만 가볍게 해봐요",
  rest: "휴식 모드 · 오늘은 회복이 가장 중요한 일정이에요"
};

const state = {
  apiBase: DEFAULT_API_BASE,
  devJwt: "", // Memory-only (never persisted)
  theme: "light", // "light" (Dust Mist) | "dark" (Purple Dark)
  energyMode: "normal", // "normal" | "low" | "rest"
  liveConnected: false,
  sessionId: null,
  activeTab: "today",
  selectedEvent: null,
  subTodosByEvent: {
    evt_m5_test: [
      { text: "M5-01 Shared Profile 생성 (비민감 전용 확인)", done: false },
      { text: "M5-02 작업별 Context Package 포함/제외 확인 및 승인", done: false },
      { text: "M5-03/04 ChatGPT·Gemini 공식 앱에 붙여넣기 후 이어가기", done: false },
      { text: "M5-05 작업 결과 2~3줄 기억 후보(pending)로 환류", done: false }
    ]
  },
  events: [
    {
      id: "evt_syn_001",
      start: "09:30",
      end: "11:00",
      summary: "M1 백엔드 API 스키마 점검",
      category: "work",
      isFocus: false,
      location: null
    },
    {
      id: "evt_syn_002",
      start: "13:00",
      end: "14:30",
      summary: "UI 테마 토큰 & 피그마 뼈대 커스텀",
      category: "work",
      isFocus: false,
      location: "근처 카페 (합성)"
    },
    {
      id: "evt_m5_test",
      start: "15:00",
      end: "16:00",
      summary: "[M5 테스트] 공식 AI 앱 맥락 공유 시나리오 점검",
      category: "focus",
      isFocus: true,
      location: null
    },
    {
      id: "evt_syn_003",
      start: "16:30",
      end: "17:30",
      summary: "동네 산책 & 커피 리프레시",
      category: "health",
      isFocus: false,
      location: null
    }
  ],
  approvals: [],
  recovery: {
    id: null,
    title: "못 시작해도 괜찮아요. 딱 5분만 열어봐요.",
    last_checkpoint: "완벽하게 끝낼 필요 없이, 화면만 켜고 첫 줄만 보는 게 오늘 목표예요.",
    first_tiny_step: "이것만 5분 시작하면 → 따뜻한 음료 + 10분 휴식!",
    reward_hint: "작은 보상과 연결하면 뇌의 시작 저항이 절반으로 줄어들어요."
  },
  memories: [],
  candidates: [],
  chatHistory: [
    {
      role: "assistant",
      time: "지금",
      content: "안녕하세요! AI 호출 없이도 일정·할 일·메모·기억 검색이 즉시 작동합니다. (/브리핑, /메모, 내일 오후 3시 치과 예약 등)"
    }
  ],
  timerHandle: null,
  timerRemainingSec: 300
};

function $(id) {
  return document.getElementById(id);
}

function escapeHtml(str) {
  return String(str ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
}

function applyTheme(nextTheme) {
  const mode = nextTheme === "dark" ? "dark" : "light";
  state.theme = mode;
  document.documentElement.setAttribute("data-theme", mode);
  const meta = $("metaThemeColor");
  if (meta) meta.setAttribute("content", mode === "dark" ? "#211c2d" : "#e2e3e9");

  document.querySelectorAll("[data-theme-choice]").forEach((tile) => {
    const isAct = tile.dataset.themeChoice === mode;
    tile.classList.toggle("active", isAct);
  });

  const sideName = $("sidebarThemeName");
  if (sideName) {
    sideName.textContent = mode === "dark" ? "🌙 Purple Dark (Active)" : "☀️ Dust Mist Light (Active)";
  }
}

function applyEnergyMode(mode) {
  state.energyMode = mode;
  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.classList.toggle("active", btn.dataset.energy === mode);
  });
  if (!state.liveConnected) {
    $("heroHeadline").textContent = ENERGY_COPY[mode] || ENERGY_COPY.normal;
  }
}

async function apiFetch(path, opts = {}) {
  const headers = { "content-type": "application/json", ...(opts.headers || {}) };
  if (state.devJwt) {
    headers["cf-access-jwt-assertion"] = state.devJwt;
  }
  const res = await fetch(`${state.apiBase}${path}`, {
    ...opts,
    headers,
    signal: AbortSignal.timeout(8000)
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, status: res.status, data };
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("active", p.id === `tab-${tabName}`);
  });
  document.querySelectorAll(".nav-btn, .side-nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  $("chatForm").classList.toggle("hidden", tabName !== "chat");
}

function categoryBadgeLabel(cat, isFocus) {
  if (isFocus || cat === "focus") return "FOCUS";
  if (cat === "work") return "DEV";
  if (cat === "health") return "REST";
  if (cat === "life") return "LIFE";
  return "PLAN";
}

function renderTimetable() {
  const container = $("timetableList");
  container.innerHTML = "";
  if (state.events.length === 0) {
    container.innerHTML = `<div class="item-row">오늘 등록된 일정이 없습니다.</div>`;
    return;
  }
  for (const evt of state.events) {
    const row = document.createElement("div");
    row.className = "slot-row";

    const rail = document.createElement("div");
    rail.className = `slot-rail-time${evt.isFocus ? " is-focus" : ""}`;
    rail.textContent = evt.start || "09:00";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `slot-card cat-${evt.category || "general"}${evt.isFocus ? " focus-glow" : ""}`;

    const todos = state.subTodosByEvent[evt.id] || [];
    const metaParts = [`${evt.start}-${evt.end}`];
    if (evt.location) metaParts.push(`🚌 ${evt.location}`);
    if (todos.length > 0) metaParts.push(`서브할일 ${todos.filter((t) => t.done).length}/${todos.length}`);

    const catText = categoryBadgeLabel(evt.category, evt.isFocus);
    btn.innerHTML = `
      <span class="slot-bar" aria-hidden="true"></span>
      <div class="slot-body">
        <div class="slot-badges">
          <span class="cat-badge">${escapeHtml(catText)}</span>
          ${evt.isFocus ? `<span class="cat-badge focus">FOCUS GLOW</span>` : ""}
        </div>
        <div class="slot-title">${escapeHtml(evt.summary)}</div>
        <div class="slot-meta">${escapeHtml(metaParts.join(" · "))}</div>
        ${evt.isFocus ? `<span class="slot-checkin-chip">⏰ 30분 전 상황 체크 &amp; 일정 자동 조정</span>` : ""}
      </div>
    `;
    btn.addEventListener("click", () => openEventModal(evt));

    row.appendChild(rail);
    row.appendChild(btn);
    container.appendChild(row);
  }
}

function renderApprovals() {
  const list = $("approvalList");
  $("approvalCount").textContent = `${state.approvals.length}건`;
  list.innerHTML = "";
  if (state.approvals.length === 0) {
    list.innerHTML = `<div class="item-row">승인 대기 중인 요청이 없습니다.</div>`;
    return;
  }
  for (const appr of state.approvals) {
    const row = document.createElement("div");
    row.className = "item-row";
    const label = appr.payload?.summary || appr.payload?.title || appr.action_type;
    row.innerHTML = `
      <div>
        <strong>${escapeHtml(label)}</strong>
        <div class="slot-meta">${escapeHtml(appr.action_type)} · 10분 만료</div>
      </div>
      <div class="btn-row">
        <button class="btn primary sm" data-act="approve" type="button">승인</button>
        <button class="btn outline sm" data-act="reject" type="button">취소</button>
      </div>
    `;
    row.querySelector('[data-act="approve"]').addEventListener("click", () => handleApproval(appr.id, "approve"));
    row.querySelector('[data-act="reject"]').addEventListener("click", () => handleApproval(appr.id, "reject"));
    list.appendChild(row);
  }
}

async function handleApproval(approvalId, verb) {
  if (!state.liveConnected) {
    state.approvals = state.approvals.filter((a) => a.id !== approvalId);
    renderApprovals();
    showToast(verb === "approve" ? "합성 데모: 승인 반영 완료" : "합성 데모: 취소 완료");
    return;
  }
  const res = await apiFetch(`/api/approvals/${approvalId}/${verb}`, { method: "POST" });
  if (res.ok) {
    showToast(verb === "approve" ? "승인 반영 완료!" : "요청이 취소되었습니다.");
    await syncWithBackend();
  } else {
    showToast(`처리 실패: ${res.data?.code || res.status}`);
  }
}

function openEventModal(evt) {
  state.selectedEvent = evt;
  $("modalEventTitle").textContent = evt.summary;
  $("modalEventMeta").textContent = `${evt.start} ~ ${evt.end} · 카테고리: ${evt.category || "general"}`;

  const transitEl = $("modalEventTransit");
  if (evt.location) {
    transitEl.textContent = `🚌 현위치에서 ${evt.location}까지 대중교통 약 22분 · 출발 권장: ${evt.start} 25분 전`;
    transitEl.classList.remove("hidden");
  } else {
    transitEl.classList.add("hidden");
  }

  $("checkinSituation").value = "";
  $("reschedulePreview").classList.add("hidden");
  renderSubTodos();
  $("eventModal").showModal();
}

function renderSubTodos() {
  const evt = state.selectedEvent;
  if (!evt) return;
  const todos = state.subTodosByEvent[evt.id] || [];
  $("subTodoCount").textContent = `${todos.length}/5`;
  const list = $("subTodoList");
  list.innerHTML = "";
  if (todos.length === 0) {
    list.innerHTML = `<div class="item-row">세부 투두가 없습니다 (0개 허용).</div>`;
    return;
  }
  todos.forEach((todo, idx) => {
    const row = document.createElement("div");
    row.className = "item-row";
    row.innerHTML = `
      <label style="display:flex;align-items:center;gap:8px;flex:1;cursor:pointer;">
        <input type="checkbox" ${todo.done ? "checked" : ""} />
        <span style="${todo.done ? "text-decoration:line-through;opacity:0.6" : ""}">${escapeHtml(todo.text)}</span>
      </label>
      <button class="btn outline sm" type="button">삭제</button>
    `;
    row.querySelector("input").addEventListener("change", (e) => {
      todo.done = e.target.checked;
      renderSubTodos();
      renderTimetable();
    });
    row.querySelector("button").addEventListener("click", () => {
      todos.splice(idx, 1);
      renderSubTodos();
      renderTimetable();
    });
    list.appendChild(row);
  });
}

function renderChatList(targetEl) {
  if (!targetEl) return;
  targetEl.innerHTML = "";
  for (const m of state.chatHistory) {
    const div = document.createElement("div");
    div.className = `bubble ${m.role}`;
    const meta = document.createElement("div");
    meta.className = "bubble-meta";
    meta.textContent = m.role === "user" ? `ME · ${m.time || "지금"}` : `SONSEO OS · ${m.time || "지금"}`;
    const body = document.createElement("div");
    body.textContent = m.content;
    div.appendChild(meta);
    div.appendChild(body);
    targetEl.appendChild(div);
  }
  targetEl.scrollTop = targetEl.scrollHeight;
}

function renderChat() {
  renderChatList($("chatMessages"));
  renderChatList($("dockChatPreview"));
}

async function submitChatMessage(rawText) {
  const message = String(rawText || "").trim();
  if (!message) return;
  const nowStr = new Date().toTimeString().slice(0, 5);
  state.chatHistory.push({ role: "user", time: nowStr, content: message });
  renderChat();

  if (state.liveConnected) {
    const res = await apiFetch("/api/chat", {
      method: "POST",
      body: JSON.stringify({ session_id: state.sessionId, message })
    });
    if (res.ok) {
      state.sessionId = res.data.session_id;
      state.chatHistory.push({ role: "assistant", time: nowStr, content: res.data.reply });
      renderChat();
      await syncWithBackend();
      return;
    }
  }
  state.chatHistory.push({
    role: "assistant",
    time: nowStr,
    content: `[오프라인 ₩0 응답] "${message}" 입력을 기록했습니다. 백엔드와 연결되면 D1에 실시간 저장됩니다.`
  });
  renderChat();
}

function renderRecovery() {
  const r = state.recovery;
  $("recoveryTitle").textContent = r.title || "못 시작해도 괜찮아요. 딱 5분만 열어봐요.";
  $("recoveryCheckpoint").textContent = r.last_checkpoint ? `중단 지점: ${r.last_checkpoint}` : "";
  const firstStep = r.first_tiny_step || r.firstTinyStep || "가벼운 5분 첫 행동을 시작해 보세요.";
  const reward = r.reward_hint || r.rewardHint || "5분만 끝내도 충분합니다!";
  $("recoveryFirstStep").textContent = firstStep;
  $("recoveryReward").textContent = reward;
  if ($("dockRecoveryHint")) {
    $("dockRecoveryHint").textContent = firstStep;
  }
}

function formatSec(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function updateTimerDisplays() {
  const txt = formatSec(Math.max(0, state.timerRemainingSec));
  $("timerDisplay").textContent = txt;
  if ($("dockTimerDisplay")) $("dockTimerDisplay").textContent = txt;
}

function startTimer(seconds) {
  clearInterval(state.timerHandle);
  state.timerRemainingSec = seconds;
  updateTimerDisplays();
  state.timerHandle = setInterval(() => {
    state.timerRemainingSec -= 1;
    updateTimerDisplays();
    if (state.timerRemainingSec <= 0) {
      clearInterval(state.timerHandle);
      $("abortReasonBox").classList.add("hidden");
      $("recoveryModal").showModal();
    }
  }, 1000);
}

function renderMemoryTab() {
  const resBox = $("memoryResults");
  resBox.innerHTML = "";
  if (state.memories.length === 0) {
    resBox.innerHTML = `<div class="item-row">검색어를 입력해 승인된 기억을 조회하세요.</div>`;
  } else {
    for (const m of state.memories) {
      const card = document.createElement("div");
      card.className = "card";
      card.innerHTML = `
        <div class="micro-label">${escapeHtml(String(m.category || "MEMORY").toUpperCase())} · CONFIRMED</div>
        <strong>${escapeHtml(m.value)}</strong>
        <div class="slot-meta">v${escapeHtml(m.version)} · ${escapeHtml(m.sensitivity_level)}</div>
      `;
      resBox.appendChild(card);
    }
  }

  $("candidateCount").textContent = `PENDING: ${state.candidates.length}`;
  const candBox = $("candidateList");
  candBox.innerHTML = "";
  if (state.candidates.length === 0) {
    candBox.innerHTML = `<div class="item-row">검토 대기 중인 기억 후보가 없습니다.</div>`;
  } else {
    for (const c of state.candidates) {
      const card = document.createElement("div");
      card.className = "candidate-card";
      card.innerHTML = `
        <div class="micro-label accent-rose-text">CANDIDATE · ${escapeHtml(String(c.category || "PREFERENCE").toUpperCase())}</div>
        <strong>${escapeHtml(c.value)}</strong>
        <div class="slot-meta">소유자 승인 전까지 기억 DB에 반영되지 않음</div>
        <div class="btn-row">
          <button class="btn primary" data-dec="approve" type="button">승인 확정</button>
          <button class="btn outline" data-dec="reject" type="button">거절</button>
        </div>
      `;
      card.querySelector('[data-dec="approve"]').addEventListener("click", () => reviewCandidate(c.candidate_id, "approve"));
      card.querySelector('[data-dec="reject"]').addEventListener("click", () => reviewCandidate(c.candidate_id, "reject"));
      candBox.appendChild(card);
    }
  }
}

async function reviewCandidate(candidateId, decision) {
  if (!state.liveConnected) {
    state.candidates = state.candidates.filter((c) => c.candidate_id !== candidateId);
    renderMemoryTab();
    showToast(decision === "approve" ? "합성 데모: 기억 승인 완료" : "합성 데모: 후보 거절 완료");
    return;
  }
  const res = await apiFetch(`/api/memory/candidates/${candidateId}/review`, {
    method: "POST",
    body: JSON.stringify({ decision })
  });
  if (res.ok) {
    showToast(decision === "approve" ? "기억으로 승인 반영되었습니다." : "후보가 거절되었습니다.");
    await syncWithBackend();
  } else {
    showToast(`검토 실패: ${res.data?.code || res.status}`);
  }
}

function renderStatus(healthData = null) {
  const g = healthData?.guardrails || {
    authEnforced: true,
    externalSendEnabled: false,
    freeGeminiPiiBlocked: true
  };
  const rows = [
    { label: "Cloudflare Access", val: g.authEnforced ? "OWNER ONLY" : "OFF", cls: "ok" },
    { label: "Telegram ↔ Web 동기화", val: state.liveConnected ? "LIVE · D1" : "DEMO", cls: state.liveConnected ? "ok" : "" },
    { label: "Google Memory Core", val: healthData?.memoryBackend === "google_live_sheets" ? "LIVE · SHEETS" : "SYNTHETIC", cls: healthData?.memoryBackend === "google_live_sheets" ? "ok" : "" },
    { label: "Open-Meteo 날씨 API", val: "₩0 · FREE", cls: "ok" },
    { label: "OpenAI 선불 월 한도", val: g.externalSendEnabled ? "ACTIVE / $2 CAP" : "₩0 / ₩3,000", cls: "" },
    { label: "무료 Gemini PII 전송", val: g.freeGeminiPiiBlocked ? "LOCKED 🔒" : "WARN", cls: "locked" }
  ];
  $("statusGrid").innerHTML = rows
    .map(
      (r) =>
        `<div class="guardrail-row"><span>${escapeHtml(r.label)}</span><span class="guardrail-badge ${r.cls}">${escapeHtml(r.val)}</span></div>`
    )
    .join("");
}

async function loadWeather() {
  try {
    const url =
      "https://api.open-meteo.com/v1/forecast?latitude=37.5665&longitude=126.9780&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min&timezone=Asia%2FSeoul&forecast_days=5";
    const res = await fetch(url, { signal: AbortSignal.timeout(5000) });
    if (!res.ok) throw new Error("weather_http");
    const data = await res.json();
    const temp = Math.round(data.current?.temperature_2m ?? 12);
    const code = Number(data.current?.weather_code ?? 0);
    const isRain = code >= 51;
    const isCloudy = code >= 2 && code < 51;
    $("weatherIcon").textContent = isRain ? "비" : isCloudy ? "흐림" : "맑음";
    $("weatherTemp").textContent = `${temp}°C`;
    const days = (data.daily?.time || []).map(
      (d, i) => `<div class="item-row"><span>${d}</span><strong>${Math.round(data.daily.temperature_2m_min[i])}° / ${Math.round(data.daily.temperature_2m_max[i])}°</strong></div>`
    );
    $("weatherDetailBody").innerHTML =
      `<div class="item-row"><span>서울 현재 기온</span><strong>${temp}°C</strong></div>` + days.join("");
  } catch {
    $("weatherIcon").textContent = "맑음";
    $("weatherTemp").textContent = "12°C";
    $("weatherDetailBody").innerHTML = `<div class="item-row">오프라인/합성 폴백: 서울 맑음 12°C (Open-Meteo 무료 API)</div>`;
  }
}

async function syncWithBackend() {
  try {
    const health = await apiFetch("/api/health");
    if (!health.ok) throw new Error("health_failed");

    const brief = await apiFetch("/api/briefing");
    if (brief.ok) {
      state.liveConnected = true;
      $("connectionBadge").textContent = "LIVE";
      $("connectionBadge").className = "conn-badge live";
      $("headerDate").textContent = `${brief.data.date_kst} · DAY ESSENCE`;
      $("heroHeadline").textContent = brief.data.headline;
      if (brief.data.goals?.[0]) {
        $("heroGoal").textContent = `본질 목표: ${brief.data.goals[0].title}`;
      }
      if (Array.isArray(brief.data.events)) {
        state.events = brief.data.events;
      }
      if (brief.data.paused_recovery) {
        state.recovery = brief.data.paused_recovery;
      }
      const appr = await apiFetch("/api/approvals?status=pending");
      if (appr.ok) state.approvals = appr.data.items || [];
      const cands = await apiFetch("/api/memory/candidates");
      if (cands.ok) state.candidates = cands.data.candidates || [];
      renderStatus(health.data);
      renderTimetable();
      renderApprovals();
      renderRecovery();
      renderMemoryTab();
      return true;
    }
    renderStatus(health.data);
  } catch {
    // Keep clean offline synthetic mode
  }
  state.liveConnected = false;
  $("connectionBadge").textContent = "합성";
  $("connectionBadge").className = "conn-badge demo";
  renderStatus(null);
  return false;
}

function triggerVoiceInput(targetInputId) {
  const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SpeechRec) {
    showToast("이 브라우저는 Web Speech API 음성인식을 지원하지 않습니다.");
    return;
  }
  const rec = new SpeechRec();
  rec.lang = "ko-KR";
  rec.onresult = (ev) => {
    const transcript = ev.results?.[0]?.[0]?.transcript || "";
    if (transcript && $(targetInputId)) $(targetInputId).value = transcript;
  };
  rec.onerror = () => showToast("음성인식을 시작할 수 없습니다.");
  rec.start();
  showToast("🎤 듣고 있습니다...");
}

function wireEvents() {
  document.querySelectorAll(".nav-btn, .side-nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll("[data-theme-choice]").forEach((tile) => {
    tile.addEventListener("click", () => {
      applyTheme(tile.dataset.themeChoice);
      showToast(tile.dataset.themeChoice === "dark" ? "Purple Dark 테마 적용" : "Dust Mist Light 테마 적용");
    });
  });

  $("topThemeBtn")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });
  $("sidebarThemeToggle")?.addEventListener("click", () => {
    applyTheme(state.theme === "dark" ? "light" : "dark");
  });

  document.querySelectorAll(".energy-btn").forEach((btn) => {
    btn.addEventListener("click", () => applyEnergyMode(btn.dataset.energy));
  });

  document.querySelectorAll("[data-close-modal]").forEach((btn) => {
    btn.addEventListener("click", () => $(btn.dataset.closeModal).close());
  });

  $("weatherChip").addEventListener("click", () => $("weatherModal").showModal());

  $("subTodoForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const evt = state.selectedEvent;
    if (!evt) return;
    const text = $("subTodoInput").value.trim();
    if (!text) return;
    const list = (state.subTodosByEvent[evt.id] ||= []);
    if (list.length >= 5) {
      showToast("세부 투두는 최대 5개까지 추가할 수 있습니다.");
      return;
    }
    list.push({ text, done: false });
    $("subTodoInput").value = "";
    renderSubTodos();
    renderTimetable();
  });

  $("btnPreviewReschedule").addEventListener("click", () => {
    const sit = $("checkinSituation").value.trim() || "앞 일정 20분 지연";
    $("reschedulePreviewText").textContent =
      `[미리보기] "${sit}" 반영 시 "${state.selectedEvent?.summary}" 일정을 30분 뒤로 이동합니다. 외부 캘린더는 승인 전까지 절대 변경되지 않습니다.`;
    $("reschedulePreview").classList.remove("hidden");
  });

  $("btnApproveReschedule").addEventListener("click", async () => {
    if (state.liveConnected && state.selectedEvent) {
      await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({
          action_type: "calendar_create",
          payload: { summary: `[재조정] ${state.selectedEvent.summary}`, start: state.selectedEvent.start, end: state.selectedEvent.end }
        })
      });
      await syncWithBackend();
    }
    $("eventModal").close();
    showToast("재조정 1회용 승인 카드가 생성되었습니다.");
  });

  $("chatForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("chatInput").value.trim();
    if (!msg) return;
    $("chatInput").value = "";
    await submitChatMessage(msg);
  });

  $("dockChatForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const msg = $("dockChatInput").value.trim();
    if (!msg) return;
    $("dockChatInput").value = "";
    await submitChatMessage(msg);
  });

  $("btnVoice").addEventListener("click", () => triggerVoiceInput("chatInput"));
  $("dockBtnVoice")?.addEventListener("click", () => triggerVoiceInput("dockChatInput"));

  $("btnStartTimer").addEventListener("click", () => startTimer(300));
  $("dockBtnStartTimer")?.addEventListener("click", () => startTimer(300));
  $("btnQuickTestTimer").addEventListener("click", () => startTimer(3));

  async function completeRecovery() {
    if (state.liveConnected && state.recovery?.id) {
      await apiFetch(`/api/recovery/${state.recovery.id}/outcome`, {
        method: "POST",
        body: JSON.stringify({ outcome: "completed" })
      });
    }
    if ($("recoveryModal").open) $("recoveryModal").close();
    showToast("🎉 해냈어요! 작은 첫 행동을 완료했습니다.");
  }

  $("btnRecoveryDone").addEventListener("click", completeRecovery);
  $("btnInlineDone")?.addEventListener("click", completeRecovery);

  $("btnRecoverySkip").addEventListener("click", () => {
    $("abortReasonBox").classList.remove("hidden");
  });
  $("btnInlineSkip")?.addEventListener("click", () => {
    $("abortReasonBox").classList.remove("hidden");
    $("recoveryModal").showModal();
  });

  document.querySelectorAll(".chip-btn").forEach((chip) => {
    chip.addEventListener("click", () => {
      $("customAbortReason").value = chip.dataset.reason;
    });
  });

  $("btnSubmitAbortReason").addEventListener("click", async () => {
    const reason = $("customAbortReason").value.trim() || "지금은 잠시 쉬어감";
    if (state.liveConnected && state.recovery?.id) {
      const res = await apiFetch(`/api/recovery/${state.recovery.id}/outcome`, {
        method: "POST",
        body: JSON.stringify({ outcome: "incomplete", abort_reason: reason })
      });
      if (res.ok && res.data.task) {
        state.recovery = res.data.task;
        renderRecovery();
      }
    }
    $("recoveryModal").close();
    showToast("괜찮아요! 다음엔 더 가벼운 2분 첫 행동으로 준비해 두었습니다.");
  });

  $("memorySearchForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    const q = $("memorySearchInput").value.trim();
    if (!state.liveConnected) {
      state.memories = [{ category: "project_dev", value: `[합성 데모] "${q || "전체"}" 승인 기억 예시`, version: 1, sensitivity_level: "non_sensitive" }];
      renderMemoryTab();
      return;
    }
    const res = await apiFetch(`/api/memory/search?q=${encodeURIComponent(q)}`);
    if (res.ok) {
      state.memories = res.data.verified_items || [];
      renderMemoryTab();
    }
  });

  $("backendConfigForm").addEventListener("submit", async (e) => {
    e.preventDefault();
    state.apiBase = $("apiBaseInput").value.trim().replace(/\/+$/, "");
    state.devJwt = $("devJwtInput").value.trim();
    const ok = await syncWithBackend();
    showToast(ok ? "Worker 백엔드와 실시간 연결되었습니다!" : "연결 실패: 주소 또는 JWT를 확인하세요.");
  });

  // M5 Test Schedule Add Button (creates 1-time approval card in LIVE mode, or adds test slot locally)
  $("btnAddM5Schedule")?.addEventListener("click", async () => {
    const m5Payload = {
      summary: "[M5 테스트] 공식 AI 앱 맥락 공유 시나리오 점검",
      start: "15:00",
      end: "16:00",
      category: "focus"
    };
    if (state.liveConnected) {
      const res = await apiFetch("/api/approvals", {
        method: "POST",
        body: JSON.stringify({ action_type: "calendar_create", payload: m5Payload })
      });
      if (res.ok) {
        await syncWithBackend();
        showToast("M5 테스트 일정 승인 카드가 생성되었습니다! 아래에서 [승인]을 눌러보세요.");
        return;
      }
    }
    if (!state.events.some((ev) => ev.id === "evt_m5_test")) {
      state.events.push({ id: "evt_m5_test", ...m5Payload, isFocus: true, location: null });
      renderTimetable();
    }
    showToast("M5 테스트 일정이 타임테이블에 준비되었습니다. 눌러서 세부 투두를 확인하세요!");
  });

  // M5-01: Generate Shared Profile (non_sensitive only)
  $("btnM5GenerateProfile")?.addEventListener("click", async () => {
    const box = $("m5ProfileSummary");
    if (state.liveConnected) {
      const res = await apiFetch("/api/m5/shared-profile", { method: "POST" });
      if (res.ok && res.data?.profile) {
        const p = res.data.profile;
        box.textContent =
          `버전: ${p.version} | 접근 등급: ${p.access_tier}\n` +
          `포함 비민감 기억: ${p.included_count}건 | 활성 목표: ${(p.goals || []).length}건\n` +
          `자동 제외: ${(p.excluded_tiers || []).join(", ")}\n` +
          `정책: ${p.sync_policy}`;
        box.classList.remove("hidden");
        showToast("최신 Shared Profile (non_sensitive)이 생성되었습니다.");
        return;
      }
    }
    box.textContent =
      `[합성 테스트] 버전: sp_demo_v1 | 접근 등급: non_sensitive\n` +
      `자동 제외: personal, sensitive_personal, prohibited, pending, revoked\n` +
      `정책: 공식 앱 자동 동기화 미지원 · 소유자 승인 수동 전달 전용`;
    box.classList.remove("hidden");
    showToast("테스트 Shared Profile이 생성되었습니다.");
  });

  async function runM5ContextPackage(approved) {
    const targetApp = $("m5TargetApp")?.value || "chatgpt_app";
    const taskTitle = $("m5TaskTitle")?.value.trim() || "M5 공식 AI 앱 맥락 공유 시나리오 테스트";
    const includeGoals = Boolean($("m5IncludeGoals")?.checked);
    const includeMemories = Boolean($("m5IncludeMemories")?.checked);
    const box = $("m5PackagePreview");

    let copyText = "";
    if (state.liveConnected) {
      const res = await apiFetch("/api/m5/context-package", {
        method: "POST",
        body: JSON.stringify({
          target_app: targetApp,
          task_title: taskTitle,
          include_goals: includeGoals,
          include_memories: includeMemories,
          approved
        })
      });
      if (res.ok && res.data?.copy_text) {
        copyText = res.data.copy_text;
        box.textContent =
          `상태: ${approved ? "✅ 소유자 승인 완료" : "👀 미리보기 (승인 전)"}\n` +
          `포함 필드: ${(res.data.included_fields || []).join(", ") || "없음"}\n` +
          `제외 필드: ${(res.data.excluded_fields || []).join(", ")}\n` +
          `────────────────────\n${copyText}`;
        box.classList.remove("hidden");
      }
    }

    if (!copyText) {
      const appLabel = targetApp === "chatgpt_app" ? "ChatGPT 공식 앱" : "Gemini 공식 앱";
      copyText =
        `[SONSEO OS · Context Package (${appLabel})]\n` +
        `- 작업 주제: ${taskTitle}\n` +
        `- 허용 접근 등급: non_sensitive 전용 (개인·민감·미승인·철회 기억 제외)\n` +
        `${includeGoals ? "- 활성 목표: AI 의존 없이 안정적으로 작동하는 개인 비서 구축\n" : ""}` +
        `${includeMemories ? "- 승인된 비민감 기억: Dust Mist UI(Light+Purple Dark) + Cloudflare Worker/D1 구조\n" : ""}` +
        `\n[요청]\n위 승인된 맥락만 참고해서 작업을 이어서 도와줘. 끝나면 핵심 결정 사항 2~3줄로 요약해 줘.`;
      box.textContent = `${approved ? "✅ 소유자 승인 완료 (테스트)" : "👀 미리보기 (승인 전)"}\n────────────────────\n${copyText}`;
      box.classList.remove("hidden");
    }

    if (approved) {
      try {
        await navigator.clipboard.writeText(copyText);
        showToast("승인 완료! Context Package가 클립보드에 복사되었습니다. 공식 앱에 붙여넣으세요.");
      } catch {
        showToast("승인 완료! 아래 미리보기 텍스트를 복사해 공식 앱에 붙여넣으세요.");
      }
    } else {
      showToast("포함/제외 필드 미리보기를 확인해 주세요.");
    }
  }

  $("btnM5PreviewPkg")?.addEventListener("click", () => runM5ContextPackage(false));
  $("btnM5ApproveCopy")?.addEventListener("click", () => runM5ContextPackage(true));

  // M5-05: Feedback from official AI app -> CANDIDATES(pending)
  $("m5FeedbackForm")?.addEventListener("submit", async (e) => {
    e.preventDefault();
    const summary = $("m5FeedbackText").value.trim();
    if (!summary) {
      showToast("공식 앱에서 받은 작업 결과 요약을 먼저 입력해 주세요.");
      return;
    }
    const sourceApp = $("m5TargetApp")?.value || "chatgpt_app";
    if (state.liveConnected) {
      const res = await apiFetch("/api/m5/feedback", {
        method: "POST",
        body: JSON.stringify({ source_app: sourceApp, summary })
      });
      if (res.ok) {
        $("m5FeedbackText").value = "";
        await syncWithBackend();
        showToast("작업 결과가 기억 후보(pending)로 안전하게 환류되었습니다! 위 후보함에서 승인할 수 있어요.");
        return;
      }
      showToast(`환류 실패: ${res.data?.code || res.status}`);
      return;
    }
    state.candidates.unshift({
      candidate_id: `cand_m5_${Date.now()}`,
      category: "project_dev",
      value: `[${sourceApp}] ${summary}`,
      status: "pending"
    });
    $("m5FeedbackText").value = "";
    renderMemoryTab();
    showToast("테스트 환류 완료! 위 '승인 대기 후보'에 추가되었습니다.");
  });
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

applyTheme("light");
wireEvents();
renderTimetable();
renderApprovals();
renderChat();
renderRecovery();
renderMemoryTab();
renderStatus(null);
loadWeather();
syncWithBackend();
