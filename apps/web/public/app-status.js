// The status screen, the weather window and the backup download.
import { readWeather, weatherHtml } from "./weather.js";
import { $, apiFetch, boards, escapeHtml, getTodayKstString, showToast, state } from "./app-base.js";

let lastHealth = null;
export function renderStatus(healthData = lastHealth) {
  lastHealth = healthData;
  const g = healthData?.guardrails || {
    authEnforced: true,
    externalSendEnabled: false,
    freeGeminiPiiBlocked: true
  };
  const rows = [
    { label: "Cloudflare Access", val: g.authEnforced ? "OWNER ONLY" : "OFF", cls: g.authEnforced ? "ok" : "" },
    { label: "Worker ↔ D1 연결", val: state.lastSyncError || (state.liveConnected ? "LIVE · D1" : "확인 중"), cls: state.liveConnected && !state.lastSyncError ? "ok" : "" },
    { label: "Google Memory Core", val: healthData?.memoryBackend === "google_live_sheets" ? "LIVE · SHEETS" : "SYNTHETIC", cls: healthData?.memoryBackend === "google_live_sheets" ? "ok" : "" },
    { label: "Open-Meteo 날씨 API", val: "₩0 · FREE", cls: "ok" },
    { label: "이번 달 AI 비용", val: state.aiCost ?? "확인 전", cls: state.aiCost ? "ok" : "" },
    { label: "무료 Gemini PII 전송", val: g.freeGeminiPiiBlocked ? "LOCKED" : "WARN", cls: g.freeGeminiPiiBlocked ? "ok" : "" }
  ];
  $("statusGrid").innerHTML = rows
    .map(
      (r) =>
        `<div class="row"><span>${escapeHtml(r.label)}</span><small class="state-dot ${r.cls}">${escapeHtml(r.val)}</small></div>`
    )
    .join("");
}

let weatherShown = false;
export async function loadWeather(ask = false) {
  const body = $("weatherDetailBody");
  if (!weatherShown) body.innerHTML = `<p class="wx-note">날씨를 불러오고 있어요.</p>`;
  const w = await readWeather(ask);
  if (!w) return;
  if (w.failed) {
    weatherShown = false;
    body.innerHTML = `<p class="wx-note">날씨를 불러오지 못했어요.</p><button type="button" class="btn primary" data-locate>다시 불러오기</button>`;
    return;
  }
  weatherShown = true;
  boards.nowCard?.setWeather(w.now.art);
  body.innerHTML = weatherHtml(w);
  return w.from;
}

export function wireWeather() {
  $("weatherDetailBody").addEventListener("click", async (e) => {
    const button = e.target.closest("[data-locate]");
    if (!button) return;
    button.disabled = true;
    const from = await loadWeather(true);
    if (from === "seoul")
      $("weatherDetailBody").querySelector("[data-locate]").insertAdjacentHTML("afterend", `<p class="wx-note" role="status">위치를 읽지 못했어요. 폰 설정에서 이 앱의 위치를 허용해 주세요.</p>`);
  });
}

export function wireBackup() {
  // M6-04: Operational D1 Backup JSON Download
  $("btnDownloadBackup")?.addEventListener("click", async () => {
    try {
      if (!state.liveConnected) throw Error();
      const res = await apiFetch("/api/backup/export", { timeoutMs: 30000 });
      const file = res.data;
      if (!res.ok || file?.ok !== true || file.schema_version !== "sonseo-os-backup-v2" ||
          file.storage !== "cloudflare_d1") throw Error();
      const tables16 = [
        "sessions", "messages", "memos", "goals", "recovery_tasks", "recovery_sessions",
        "timer_sessions", "shared_profiles", "context_packages", "notifications", "proactive_prefs",
        "daily_cycles", "daily_core_tasks", "daily_reviews", "proactive_events", "proactive_candidates"
      ];
      const tables18 = [...tables16, "now_state", "now_events"];
      const { data, counts, checksum_sha256 } = file;
      const validSet = (tables) =>
        Object.keys(data).length === tables.length && Object.keys(counts).length === tables.length &&
        tables.every(t => Array.isArray(data[t]) && counts[t] === data[t].length &&
          data[t].every(row => row && typeof row === "object" && !Array.isArray(row)));
      if (!validSet(tables16) && !validSet(tables18)) throw Error();
      const digest = async value => {
        const bytes = new TextEncoder().encode(JSON.stringify(value));
        const hash = await crypto.subtle.digest("SHA-256", bytes);
        return Array.from(new Uint8Array(hash), b => b.toString(16).padStart(2, "0")).join("");
      };
      const { envelope_sha256, ...snapshot } = file;
      if (checksum_sha256 !== await digest(data) || envelope_sha256 !== await digest(snapshot)) throw Error();
      const blob = new Blob([JSON.stringify(file)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      try {
        const a = document.createElement("a");
        a.href = url;
        a.download = `sonseo-os-backup-${getTodayKstString()}.json`;
        a.click();
      } finally {
        URL.revokeObjectURL(url);
      }
      showToast("백업 파일을 확인하고 내려받기를 시작했어요");
    } catch {
      showToast("백업 파일을 받지 못했어요. 연결을 확인하고 다시 눌러 주세요");
    }
  });
}
