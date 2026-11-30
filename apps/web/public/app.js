/**
 * SONSEO OS — Mobile-First PWA Client (M0-05 v2 Approved Spec)
 * Connects to Cloudflare Worker API when authenticated, with clean synthetic offline fallback.
 */

const DEFAULT_API_BASE =
  typeof window !== "undefined" && window.location.hostname.endsWith(".pages.dev")
    ? "https://sonseo-os-worker.sonseo99.workers.dev"
    : "http://127.0.0.1:8787";

const state = {
  apiBase: DEFAULT_API_BASE,
  devJwt: "", // Memory-only (never persisted to localStorage)
  liveConnected: false,
  sessionId: null,
  activeTab: "today",
  selectedEvent: null,
  subTodosByEvent: {},
  events: [
    {
      id: "evt_syn_001",
      start: "10:00",
      end: "11:00",
      summary: "[합성] Stage 1 MVP 핵심 점검",
      category: "work",
      isFocus: true,
      location: null
    },
    {
      id: "evt_syn_002",
      start: "14:00",
      end: "14:30",
      summary: "[합성] 가벼운 산책 및 휴식",
      category: "health",
      isFocus: false,
      location: "근처 공원 (합성)"
    }
  ],
  approvals: [],
  recovery: {
    id: null,
    title: "[합성] 중단된 문서 초안 마무리",
    last_checkpoint: "목차 2개 작성 후 잠시 중단됨",
    first_tiny_step: "[5분 첫 행동] 문서 열고 다음 한 줄만 적어보기",
    reward_hint: "5분 첫 행동만 끝내면 따뜻한 음료 한 잔 + 10분 휴식!"
  },
  memories: [],
  candidates: [],
  chatHistory: [
    {
      role: "assistant",
      content: "안녕하세요! AI 호출 없이도 일정·할 일·메모·기억 검색이 즉시 작동합니다. (/브리핑, /메모, 내일 오후 3시 치과 예약 등)"
    }
  ],
  timerHandle: null,
  timerRemainingSec: 300
};

function $(id) {
  return document.getElementById(id);
}

function showToast(msg) {
  const el = $("toast");
  el.textContent = msg;
  el.classList.remove("hidden");
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => el.classList.add("hidden"), 2600);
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
  document.querySelectorAll(".nav-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === tabName);
  });
  $("chatForm").classList.toggle("hidden", tabName !== "chat");
}

function renderTimetable() {
  const container = $("timetableList");
  container.innerHTML = "";
  if (state.events.length === 0) {
    container.innerHTML = `<div class="item-row">오늘 등록된 일정이 없습니다.</div>`;
    return;
  }
  for (const evt of state.events) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `slot-card cat-${evt.category || "general"}${evt.isFocus ? " focus-glow" : ""}`;
    const todos = state.subTodosByEvent[evt.id] || [];
    const metaParts = [];
    if (evt.location) metaParts.push(`📍 ${evt.location}`);
    if (todos.length > 0) metaParts.push(`✅ 투두 ${todos.filter((t) => t.done).length}/${todos.length}`);
    btn.innerHTML = `
      <span class="slot-time">${evt.start}~${evt.end}</span>
      <div class="slot-body">
        <div class="slot-title">${evt.summary}</div>
        ${metaParts.length ? `<div class="slot-meta">${metaParts.join(" · ")}</div>` : ""}
      </div>
    `;
    btn.addEventListener("click", () => openEventModal(evt));
    container.appendChild(btn);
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
        <strong>${label}</strong>
        <div class="slot-meta">${appr.action_type} · 10분 만료</div>
      </div>
      <div class="btn-row">
        <button class="btn primary" data-act="approve" type="button">승인</button>
        <button class="btn danger" data-act="reject" type="button">취소</button>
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
        <span style="${todo.done ? "text-decoration:line-through;opacity:0.6" : ""}">${todo.text}</span>
      </label>
      <button class="btn danger" type="button">삭제</button>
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

function renderChat() {
  const box = $("chatMessages");
  box.innerHTML = "";
  for (const m of state.chatHistory) {
    const div = document.createElement("div");
    div.className = `bubble ${m.role}`;
    div.textContent = m.content;
    box.appendChild(div);
  }
  box.scrollTop = box.scrollHeight;
}

function renderRecovery() {
  const r = state.recovery;
  $("recoveryTitle").textContent = r.title || "중단된 업무가 없습니다";
  $("recoveryCheckpoint").textContent = r.last_checkpoint ? `중단 지점: ${r.last_checkpoint}` : "";
  $("recoveryFirstStep").textContent = r.first_tiny_step || r.firstTinyStep || "가벼운 5분 첫 행동을 시작해 보세요.";
  $("recoveryReward").textContent = r.reward_hint || r.rewardHint || "5분만 끝내도 충분합니다!";
}

function formatSec(sec) {
  const m = String(Math.floor(sec / 60)).padStart(2, "0");
  const s = String(sec % 60).padStart(2, "0");
  return `${m}:${s}`;
}

function startTimer(seconds) {
  clearInterval(state.timerHandle);
  state.timerRemainingSec = seconds;
  $("timerDisplay").textContent = formatSec(state.timerRemainingSec);
  state.timerHandle = setInterval(() => {
    state.timerRemainingSec -= 1;
    $("timerDisplay").textContent = formatSec(Math.max(0, state.timerRemainingSec));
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
      const row = document.createElement("div");
      row.className = "item-row";
      row.innerHTML = `<div><strong>[${m.category}]</strong> ${m.value}<div class="slot-meta">v${m.version} · ${m.sensitivity_level}</div></div>`;
      resBox.appendChild(row);
    }
  }

  $("candidateCount").textContent = `${state.candidates.length}건`;
  const candBox = $("candidateList");
  candBox.innerHTML = "";
  if (state.candidates.length === 0) {
    candBox.innerHTML = `<div class="item-row">검토 대기 중인 기억 후보가 없습니다.</div>`;
  } else {
    for (const c of state.candidates) {
      const row = document.createElement("div");
      row.className = "item-row";
      row.innerHTML = `
        <div><strong>[${c.category}]</strong> ${c.value}<div class="slot-meta">상태: pending</div></div>
        <div class="btn-row">
          <button class="btn primary" data-dec="approve" type="button">승인</button>
          <button class="btn danger" data-dec="reject" type="button">거절</button>
        </div>
      `;
      row.querySelector('[data-dec="approve"]').addEventListener("click", () => reviewCandidate(c.candidate_id, "approve"));
      row.querySelector('[data-dec="reject"]').addEventListener("click", () => reviewCandidate(c.candidate_id, "reject"));
      candBox.appendChild(row);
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
  const tiles = [
    { label: "인증 경계 (Cloudflare Access)", val: g.authEnforced ? "ENFORCED" : "OFF" },
    { label: "외부 전송 스위치", val: g.externalSendEnabled ? "ON" : "OFF (안전 차단)" },
    { label: "무료 Gemini PII 전송", val: g.freeGeminiPiiBlocked ? "영구 차단" : "경고" },
    { label: "OpenAI 월 예산 상한", val: "₩0 / ₩3,000 Hard Cap" },
    { label: "실시간 날씨 API", val: "Open-Meteo (₩0)" },
    { label: "음성 입력", val: "Web Speech API (₩0)" }
  ];
  $("statusGrid").innerHTML = tiles
    .map((t) => `<div class="status-tile"><div class="label">${t.label}</div><div class="val">${t.val}</div></div>`)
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
    $("weatherIcon").textContent = isRain ? "🌧️" : isCloudy ? "☁️" : "☀️";
    $("weatherTemp").textContent = `${temp}°`;
    $("heroBanner").className = `hero-banner ${isRain ? "weather-rain" : isCloudy ? "weather-cloudy" : "weather-clear"}`;
    const days = (data.daily?.time || []).map(
      (d, i) => `<div class="item-row"><span>${d}</span><strong>${Math.round(data.daily.temperature_2m_min[i])}° / ${Math.round(data.daily.temperature_2m_max[i])}°</strong></div>`
    );
    $("weatherDetailBody").innerHTML =
      `<div class="item-row"><span>서울 현재 기온</span><strong>${temp}°C</strong></div>` + days.join("");
  } catch {
    $("weatherIcon").textContent = "☀️";
    $("weatherTemp").textContent = "12°";
    $("weatherDetailBody").innerHTML = `<div class="item-row">오프라인/합성 폴백: 서울 맑음 12°C (Open-Meteo 무료 API)</div>`;
  }
}

async function syncWithBackend() {
  try {
    const health = await apiFetch("/health");
    if (!health.ok) throw new Error("health_failed");
    renderStatus(health.data);

    const brief = await apiFetch("/api/briefing");
    if (brief.ok) {
      state.liveConnected = true;
      $("connectionBadge").textContent = "Worker 실시간 연결";
      $("connectionBadge").className = "conn-badge live";
      $("headerDate").textContent = `${brief.data.date_kst} · ${health.data.storage}`;
      $("heroHeadline").textContent = brief.data.headline;
      if (brief.data.goals?.[0]) {
        $("heroGoal").textContent = `본질 목표: ${brief.data.goals[0].title}`;
      }
      state.events = brief.data.events || state.events;
      if (brief.data.paused_recovery) {
        state.recovery = brief.data.paused_recovery;
      }
      const appr = await apiFetch("/api/approvals?status=pending");
      if (appr.ok) state.approvals = appr.data.items || [];
      const cands = await apiFetch("/api/memory/candidates");
      if (cands.ok) state.candidates = cands.data.candidates || [];
      renderTimetable();
      renderApprovals();
      renderRecovery();
      renderMemoryTab();
      return true;
    }
  } catch {
    // Keep clean offline synthetic mode
  }
  state.liveConnected = false;
  $("connectionBadge").textContent = "합성 데모";
  $("connectionBadge").className = "conn-badge demo";
  renderStatus(null);
  return false;
}

function wireEvents() {
  document.querySelectorAll(".nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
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
    const message = $("chatInput").value.trim();
    if (!message) return;
    $("chatInput").value = "";
    state.chatHistory.push({ role: "user", content: message });
    renderChat();

    if (state.liveConnected) {
      const res = await apiFetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ session_id: state.sessionId, message })
      });
      if (res.ok) {
        state.sessionId = res.data.session_id;
        state.chatHistory.push({ role: "assistant", content: res.data.reply });
        renderChat();
        await syncWithBackend();
        return;
      }
    }
    state.chatHistory.push({
      role: "assistant",
      content: `[합성 오프라인 응답 · ₩0] "${message}" 입력을 기록했습니다. 상태 탭에서 Worker를 연결하면 D1에 실시간 저장됩니다.`
    });
    renderChat();
  });

  $("btnVoice").addEventListener("click", () => {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      showToast("이 브라우저는 Web Speech API 음성인식을 지원하지 않습니다.");
      return;
    }
    const rec = new SpeechRec();
    rec.lang = "ko-KR";
    rec.onresult = (ev) => {
      const transcript = ev.results?.[0]?.[0]?.transcript || "";
      if (transcript) $("chatInput").value = transcript;
    };
    rec.onerror = () => showToast("음성인식을 시작할 수 없습니다.");
    rec.start();
    showToast("🎤 듣고 있습니다...");
  });

  $("btnStartTimer").addEventListener("click", () => startTimer(300));
  $("btnQuickTestTimer").addEventListener("click", () => startTimer(3));

  $("btnRecoveryDone").addEventListener("click", async () => {
    if (state.liveConnected && state.recovery?.id) {
      await apiFetch(`/api/recovery/${state.recovery.id}/outcome`, {
        method: "POST",
        body: JSON.stringify({ outcome: "completed" })
      });
    }
    $("recoveryModal").close();
    showToast("🎉 해냈어요! 작은 첫 행동을 완료했습니다.");
  });

  $("btnRecoverySkip").addEventListener("click", () => {
    $("abortReasonBox").classList.remove("hidden");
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
}

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.register("/sw.js").catch(() => {});
}

wireEvents();
renderTimetable();
renderApprovals();
renderChat();
renderRecovery();
renderMemoryTab();
renderStatus(null);
loadWeather();
syncWithBackend();
