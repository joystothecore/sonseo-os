// The conversation, the requests waiting for approval, and which AI answers.
import { $, apiFetch, escapeHtml, MEMORY_CATEGORIES_META, readOr, showToast, state } from "./app-base.js";
import { syncWithBackend } from "./app.js";

export function renderApprovals() {
  const list = $("approvalList");
  $("approvalCount").textContent = `${state.approvals.length}건`;
  $("approvalCard").classList.toggle("hidden", !state.approvals.length);
  list.innerHTML = "";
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
    return true;
  }
  const res = await apiFetch(`/api/approvals/${approvalId}/${verb}`, { method: "POST" }).catch(() => null);
  if (!res) {
    showToast("결과를 확인하지 못했어요. 이미 들어갔는지 먼저 확인해 주세요");
    return false;
  }
  if (res.ok) {
    showToast(verb === "approve" ? "승인 반영 완료!" : "요청이 취소되었습니다.");
    await syncWithBackend();
  } else {
    showToast(`처리 실패: ${res.data?.code || res.status}`);
  }
  return res.ok;
}

function renderChatList(targetEl) {
  if (!targetEl) return;
  targetEl.innerHTML = "";
  for (const m of state.chatHistory) {
    const div = document.createElement("div");
    div.className = `bubble ${m.role}`;
    const body = document.createElement("p");
    body.textContent = m.content;
    div.append(body);
    if (m.approval && !m.settled) {
      const yes = document.createElement("button");
      yes.type = "button";
      yes.className = "btn primary";
      yes.textContent = m.approval.action_type === "task_create" ? "할 일에 넣기" : "캘린더에 넣기";
      yes.addEventListener("click", async () => {
        yes.disabled = true;
        const ok = await handleApproval(m.approval.id, "approve").catch(() => null);
        if (ok === null) showToast("결과를 확인하지 못했어요. 캘린더와 할 일을 먼저 봐 주세요");
        m.settled = true;
        if (ok) state.chatHistory.push({ role: "assistant", content: "넣었어요." });
        renderChat();
      });
      div.append(yes);
    }
    targetEl.appendChild(div);
  }
  targetEl.scrollTop = targetEl.scrollHeight;
}

export function renderChat() {
  renderChatList($("chatMessages"));
  renderChatList($("dockChatPreview"));
}

export function renderChatAiControls() {
  const model = $("chatAiModelSelect");
  model.value = state.aiDefaultProvider;
  model.querySelector('option[value="gemini_paid_api"]').textContent =
    !state.liveConnected || !state.aiServerAvailable || state.geminiPaidAvailable ? "Gemini 2.5 Flash (유료)" : "Gemini (준비 중)";
  $("toggleAiLifeMemories").checked = state.aiUseAllLifeMemories;
  $("chatAiState").textContent = state.aiServerAvailable
    ? '"지피티야", "제미나이야"로 말을 시작하면 그 AI가 바로 답해요. 일정과 메모 명령은 돈이 들지 않아요.'
    : "지금은 대화 AI가 꺼져 있어서 일정, 할 일, 메모, 기억 찾기에만 답해요. 돈은 들지 않아요.";
}

// The month's AI spending as the server counts it, for every AI feature together.
export async function loadAiCost() {
  const res = state.liveConnected ? await apiFetch("/api/ai/router/status").catch(() => null) : null;
  state.aiCost = res?.ok && Number.isFinite(res.data?.spent_cents)
    ? `${res.data.spent_cents ? `$${(res.data.spent_cents / 100).toFixed(2)}` : "₩0"} / $${res.data.cap_cents / 100}`
    : null;
  $("chatAiCost").textContent = state.aiCost ?? "확인하지 못했어요";
}

function detectClientWakeProvider(rawText) {
  const txt = String(rawText || "").trim();
  if (/^(?:지피티야|지피티|gpt야|@gpt)(?:[,:：\s]+|\s*$)/i.test(txt)) return "openai_api";
  if (/^(?:제미나이야|제미나아|제미나이|gemini야|@gemini)(?:[,:：\s]+|\s*$)/i.test(txt)) return "gemini_paid_api";
  return null;
}

async function submitChatMessage(rawText) {
  const message = String(rawText || "").trim();
  if (!message || state.aiSending) return;
  state.chatHistory.push({ role: "user", content: message });
  renderChat();

  if (state.liveConnected) {
    const wakeProvider = detectClientWakeProvider(message);
    const useAi = state.aiServerAvailable;
    const chosenProvider = useAi ? wakeProvider || state.aiDefaultProvider || "openai_api" : "deterministic";
    const payload = {
      session_id: state.sessionId,
      message,
      allow_ai: useAi,
      ai_provider: chosenProvider
    };
    if (useAi && state.aiUseAllLifeMemories) {
      payload.include_categories = MEMORY_CATEGORIES_META.map((c) => c.id);
    }

    let pendingIdx = -1;
    state.aiSending = true;
    if (useAi) {
      const targetName = chosenProvider === "gemini_paid_api" ? "Gemini" : "GPT";
      state.chatHistory.push({
        role: "assistant",
        content: `${targetName}가 답을 쓰고 있어요...`
      });
      pendingIdx = state.chatHistory.length - 1;
      renderChat();
    }

    try {
      const res = await apiFetch("/api/chat", {
        method: "POST",
        timeoutMs: useAi ? 30000 : 10000,
        body: JSON.stringify(payload)
      });
      if (pendingIdx >= 0) {
        state.chatHistory.splice(pendingIdx, 1);
        pendingIdx = -1;
      }
      if (res.ok) {
        state.sessionId = res.data.session_id || state.sessionId;
        const approval = res.data.data?.approval;
        const p = approval?.payload;
        state.chatHistory.push({
          role: "assistant",
          approval,
          content: !approval
            ? res.data.reply
            : approval.action_type === "task_create"
              ? `${p.title}, ${p.dueDate}. 할 일에 넣을까요?`
              : `${p.summary}, ${p.dateKst} ${p.start}~${p.end}. 캘린더에 넣을까요?`
        });
        renderChat();
        await syncWithBackend();
        return;
      }
      state.chatHistory.push({
        role: "assistant",
        content: `메시지를 처리하지 못했어요 (${res.data?.code || res.status}). 잠시 뒤에 다시 보내 주세요.`
      });
      renderChat();
      return;
    } catch {
      if (pendingIdx >= 0) {
        state.chatHistory.splice(pendingIdx, 1);
        pendingIdx = -1;
      }
      state.chatHistory.push({
        role: "assistant",
        content: "답이 오지 않았어요. 넣어 달라고 한 일이 있으면 이미 들어갔는지 먼저 확인해 주세요."
      });
      renderChat();
      return;
    } finally {
      state.aiSending = false;
    }
  }
  state.chatHistory.push({
    role: "assistant",
    content: "지금은 연결되지 않아서 저장하지 못했어요. 연결되면 다시 보내 주세요."
  });
  renderChat();
}
export async function readApprovals() {
  const appr = await readOr("/api/approvals?status=pending");
  if (appr.ok) state.approvals = appr.data.items || [];
  renderApprovals();
}
// M6-01: Automatically restore latest D1 web chat session after reload/reconnect
export async function restoreChat() {
  if (state.sessionId) return;
  const latestSess = await readOr("/api/sessions/latest?channel=web");
  // A message sent in the meantime has already started a session of its own.
  if (state.sessionId || state.aiSending || !latestSess.ok || !latestSess.data?.session) return;
  state.sessionId = latestSess.data.session.id;
  if (Array.isArray(latestSess.data.messages) && latestSess.data.messages.length > 0) {
    state.chatHistory = latestSess.data.messages.map((m) => ({
      role: m.role === "user" ? "user" : "assistant",
      content: m.content
    }));
    renderChat();
  }
}

export function wireChat() {
  $("btnChatSettings").addEventListener("click", () => {
    $("chatSettingsModal").showModal();
    loadAiCost();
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

  $("chatAiModelSelect")?.addEventListener("change", (e) => {
    state.aiDefaultProvider = e.target.value || "openai_api";
    if (state.aiDefaultProvider === "gemini_paid_api" && !state.geminiPaidAvailable) {
      showToast("제미나이는 아직 준비 중이에요");
    } else {
      showToast(
        state.aiDefaultProvider === "gemini_paid_api"
          ? "이제 Gemini 2.5 Flash가 답해요 (유료)"
          : "이제 GPT-4o-mini가 답해요"
      );
    }
  });

  $("toggleAiLifeMemories")?.addEventListener("change", (e) => {
    state.aiUseAllLifeMemories = Boolean(e.target.checked);
    showToast(
      state.aiUseAllLifeMemories
        ? "AI가 내 기억을 참고해요"
        : "AI가 민감하지 않은 기본 기억만 참고해요"
    );
  });
}
