// Timer sessions and their summary.

import { generateId } from "./shared.js";

function summarizeTimerSessions(items = []) {
  const total = items.length;
  const completed = items.filter((i) => i.outcome === "completed").length;
  const incomplete = total - completed;
  const reasonCounts = Object.create(null);
  for (const item of items) {
    if (item.outcome === "incomplete" && item.abort_reason) {
      const r = String(item.abort_reason).trim();
      if (r) reasonCounts[r] = (reasonCounts[r] || 0) + 1;
    }
  }
  const topAbortReasons = Object.entries(reasonCounts)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 3)
    .map(([reason, count]) => ({ reason, count }));

  return {
    total_count: total,
    completed_count: completed,
    incomplete_count: incomplete,
    completion_rate_pct: total > 0 ? Math.round((completed / total) * 100) : 0,
    top_abort_reasons: topAbortReasons
  };
}

export function memoryTimers() {
  return {
    async recordTimerSession({ ownerId, taskTitle, durationSec = 300, outcome = "completed", abortReason = null, energyMode = "normal", nowIso }) {
      if (!this._timerSessions) this._timerSessions = [];
      const row = {
        id: generateId("tmr"),
        owner_id: ownerId,
        task_title: String(taskTitle || "5분 첫 행동").slice(0, 160),
        duration_sec: Math.max(1, Math.min(7200, Math.floor(Number(durationSec) || 300))),
        outcome: outcome === "incomplete" ? "incomplete" : "completed",
        abort_reason: outcome === "incomplete" && abortReason ? String(abortReason).slice(0, 200) : null,
        energy_mode: ["normal", "low", "rest"].includes(energyMode) ? energyMode : "normal",
        finished_at: nowIso
      };
      this._timerSessions.unshift(row);
      const mine = this._timerSessions.filter((s) => s.owner_id === ownerId).slice(0, 50);
      return { ok: true, session: structuredClone(row), summary: summarizeTimerSessions(mine) };
    },

    async listTimerSessions({ ownerId, limit = 30 }) {
      const list = (this._timerSessions || [])
        .filter((s) => s.owner_id === ownerId)
        .slice(0, Math.min(Math.max(1, Number(limit) || 30), 100));
      return { items: structuredClone(list), summary: summarizeTimerSessions(list) };
    }
  };
}

export function d1Timers(db) {
  return {
    async recordTimerSession({ ownerId, taskTitle, durationSec = 300, outcome = "completed", abortReason = null, energyMode = "normal", nowIso }) {
      const id = generateId("tmr");
      const cleanTitle = String(taskTitle || "5분 첫 행동").slice(0, 160);
      const safeDur = Math.max(1, Math.min(7200, Math.floor(Number(durationSec) || 300)));
      const safeOutcome = outcome === "incomplete" ? "incomplete" : "completed";
      const safeReason = safeOutcome === "incomplete" && abortReason ? String(abortReason).slice(0, 200) : null;
      const safeEnergy = ["normal", "low", "rest"].includes(energyMode) ? energyMode : "normal";

      await db
        .prepare(
          "INSERT INTO timer_sessions (id, owner_id, task_title, duration_sec, outcome, abort_reason, energy_mode, finished_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(id, ownerId, cleanTitle, safeDur, safeOutcome, safeReason, safeEnergy, nowIso)
        .run();

      const listed = await this.listTimerSessions({ ownerId, limit: 50 });
      return {
        ok: true,
        session: {
          id,
          owner_id: ownerId,
          task_title: cleanTitle,
          duration_sec: safeDur,
          outcome: safeOutcome,
          abort_reason: safeReason,
          energy_mode: safeEnergy,
          finished_at: nowIso
        },
        summary: listed.summary
      };
    },

    async listTimerSessions({ ownerId, limit = 30 }) {
      const clamped = Math.min(Math.max(1, Number(limit) || 30), 100);
      const res = await db
        .prepare(
          "SELECT id, owner_id, task_title, duration_sec, outcome, abort_reason, energy_mode, finished_at FROM timer_sessions WHERE owner_id = ? ORDER BY finished_at DESC LIMIT ?"
        )
        .bind(ownerId, clamped)
        .all();
      const items = res?.results || [];
      return { items, summary: summarizeTimerSessions(items) };
    }
  };
}
