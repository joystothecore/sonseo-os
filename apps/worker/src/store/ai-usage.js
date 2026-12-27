// AI quota, usage events and the routing log.

import { generateId } from "./shared.js";

export function memoryAiUsage({ usageEvents }) {
  return {
    async readAiQuota({ kstDay, kstMonth }) {
      return {
        used: this._dailyQuota?.get(kstDay) ?? 0,
        monthlySpentUsd: (this._monthlyQuota?.get(kstMonth) ?? 0) / 1_000_000
      };
    },

    async reserveAiQuotaAtomic({ kstDay, kstMonth, dailyLimit = 30, monthlyBudgetUsd = 2, estimatedCostUsd = 0.002, nowIso }) {
      const parsedLimit = Number(dailyLimit);
      const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? Math.min(500, Math.floor(parsedLimit)) : 30;
      const microCost = Math.max(0, Math.round(Number(estimatedCostUsd || 0) * 1_000_000));
      const microBudget = Math.max(0, Math.round(Number(monthlyBudgetUsd ?? 2) * 1_000_000));
      const dayUsed = Number(this._dailyQuota?.get(kstDay) || 0);
      if (dayUsed >= limit) {
        return { ok: false, code: "gpt_internal_limit" };
      }
      const monthUsed = Number(this._monthlyQuota?.get(kstMonth) || 0);
      if (microCost > 0 && monthUsed + microCost > microBudget) {
        return { ok: false, code: "MONTHLY_BUDGET_EXCEEDED" };
      }
      if (!this._dailyQuota) this._dailyQuota = new Map();
      if (!this._monthlyQuota) this._monthlyQuota = new Map();
      this._dailyQuota.set(kstDay, dayUsed + 1);
      this._monthlyQuota.set(kstMonth, monthUsed + microCost);
      return { ok: true, code: "QUOTA_RESERVED", dayUsed: dayUsed + 1, monthSpentUsd: (monthUsed + microCost) / 1_000_000, nowIso };
    },

    async recordUsageEvent(event) {
      usageEvents.push({ ...event });
    },

    async recordAiRouterLog({ ownerId, kstMonth, logEntry }) {
      if (!this._aiRouterLogs) this._aiRouterLogs = [];
      const row = {
        id: generateId("arl"),
        owner_id: ownerId,
        kst_month: String(kstMonth || String(logEntry.ts || "").slice(0, 7)),
        route: String(logEntry.route || "deterministic_code").slice(0, 40),
        provider: String(logEntry.provider || "none").slice(0, 40),
        task_type: String(logEntry.task_type || "unknown").slice(0, 64),
        reason_code: String(logEntry.reason_code || "UNKNOWN").slice(0, 64),
        estimated_cost_cents: Math.max(0, Math.floor(Number(logEntry.estimated_cost_cents) || 0)),
        input_hash: String(logEntry.input_hash || "").slice(0, 12),
        created_at: String(logEntry.ts || new Date().toISOString())
      };
      this._aiRouterLogs.push(row);
      return structuredClone(row);
    },

    async getAiRouterMonthlySummary({ ownerId, kstMonth, limit = 20 }) {
      const logs = (this._aiRouterLogs || []).filter((l) => l.owner_id === ownerId && l.kst_month === kstMonth);
      let spentCents = 0;
      const byProvider = {};
      for (const l of logs) {
        if (l.route === "cloud_ai") {
          spentCents += Number(l.estimated_cost_cents || 0);
          byProvider[l.provider] = (byProvider[l.provider] || 0) + Number(l.estimated_cost_cents || 0);
        }
      }
      return {
        kst_month: kstMonth,
        spent_cents: spentCents,
        by_provider: byProvider,
        recent_logs: logs.slice(-Math.min(50, Math.max(1, limit))).reverse().map((l) => structuredClone(l))
      };
    }
  };
}

export function d1AiUsage(db) {
  return {
    async readAiQuota({ kstDay, kstMonth }) {
      const totals = await db.prepare(
        `SELECT (SELECT reserved_calls FROM ai_daily_quota WHERE kst_day = ?) AS used,
                (SELECT spent_micro_usd FROM ai_monthly_quota WHERE kst_month = ?) AS micros`
      ).bind(kstDay, kstMonth).first();
      return { used: Number(totals.used ?? 0), monthlySpentUsd: Number(totals.micros ?? 0) / 1_000_000 };
    },

    async reserveAiQuotaAtomic({ kstDay, kstMonth, dailyLimit = 30, monthlyBudgetUsd = 2, estimatedCostUsd = 0.002, nowIso }) {
      const parsedLimit = Number(dailyLimit);
      const limit = Number.isFinite(parsedLimit) && parsedLimit >= 0 ? Math.min(500, Math.floor(parsedLimit)) : 30;
      const microCost = Math.max(0, Math.round(Number(estimatedCostUsd || 0) * 1_000_000));
      const microBudget = Math.max(0, Math.round(Number(monthlyBudgetUsd ?? 2) * 1_000_000));

      await db
        .prepare("INSERT OR IGNORE INTO ai_daily_quota (kst_day, reserved_calls, updated_at) VALUES (?, 0, ?)")
        .bind(String(kstDay), nowIso)
        .run();
      await db
        .prepare("INSERT OR IGNORE INTO ai_monthly_quota (kst_month, reserved_calls, spent_micro_usd, updated_at) VALUES (?, 0, 0, ?)")
        .bind(String(kstMonth), nowIso)
        .run();

      const dayUpd = await db
        .prepare("UPDATE ai_daily_quota SET reserved_calls = reserved_calls + 1, updated_at = ? WHERE kst_day = ? AND reserved_calls < ?")
        .bind(nowIso, String(kstDay), limit)
        .run();
      if (Number(dayUpd?.meta?.changes ?? 0) === 0) {
        return { ok: false, code: "gpt_internal_limit" };
      }

      const monthUpd = await db
        .prepare(
          "UPDATE ai_monthly_quota SET reserved_calls = reserved_calls + 1, spent_micro_usd = spent_micro_usd + ?, updated_at = ? WHERE kst_month = ? AND spent_micro_usd + ? <= ?"
        )
        .bind(microCost, nowIso, String(kstMonth), microCost, microBudget)
        .run();
      if (Number(monthUpd?.meta?.changes ?? 0) === 0) {
        return { ok: false, code: "MONTHLY_BUDGET_EXCEEDED" };
      }

      return { ok: true, code: "QUOTA_RESERVED" };
    },

    async recordUsageEvent(event) {
      await db
        .prepare(
          "INSERT OR REPLACE INTO ai_usage_events (id, kst_day, kst_month, provider, model, kind, outcome, error_code, input_tokens, output_tokens, estimated_cost_usd, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        )
        .bind(
          event.id,
          event.kstDay,
          event.kstMonth,
          event.provider,
          event.model,
          event.kind,
          event.outcome,
          event.errorCode,
          event.inputTokens,
          event.outputTokens,
          event.estimatedCostUsd ?? 0,
          event.at
        )
        .run();
    },

    async recordAiRouterLog({ ownerId, kstMonth, logEntry }) {
      const id = generateId("arl");
      const row = {
        id,
        owner_id: ownerId,
        kst_month: String(kstMonth || String(logEntry.ts || "").slice(0, 7)),
        route: String(logEntry.route || "deterministic_code").slice(0, 40),
        provider: String(logEntry.provider || "none").slice(0, 40),
        task_type: String(logEntry.task_type || "unknown").slice(0, 64),
        reason_code: String(logEntry.reason_code || "UNKNOWN").slice(0, 64),
        estimated_cost_cents: Math.max(0, Math.floor(Number(logEntry.estimated_cost_cents) || 0)),
        input_hash: String(logEntry.input_hash || "").slice(0, 12),
        created_at: String(logEntry.ts || new Date().toISOString())
      };
      await db
        .prepare(
          `INSERT INTO ai_router_logs (
            id, owner_id, kst_month, route, provider, task_type, reason_code, estimated_cost_cents, input_hash, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.id,
          row.owner_id,
          row.kst_month,
          row.route,
          row.provider,
          row.task_type,
          row.reason_code,
          row.estimated_cost_cents,
          row.input_hash,
          row.created_at
        )
        .run();
      return row;
    },

    async getAiRouterMonthlySummary({ ownerId, kstMonth, limit = 20 }) {
      const clamped = Math.min(50, Math.max(1, Number(limit) || 20));
      const allRes = await db
        .prepare("SELECT route, provider, estimated_cost_cents FROM ai_router_logs WHERE owner_id = ? AND kst_month = ?")
        .bind(ownerId, kstMonth)
        .all();
      let spentCents = 0;
      const byProvider = {};
      for (const l of allRes?.results || []) {
        if (l.route === "cloud_ai") {
          spentCents += Number(l.estimated_cost_cents || 0);
          byProvider[l.provider] = (byProvider[l.provider] || 0) + Number(l.estimated_cost_cents || 0);
        }
      }
      const recentRes = await db
        .prepare("SELECT * FROM ai_router_logs WHERE owner_id = ? AND kst_month = ? ORDER BY created_at DESC LIMIT ?")
        .bind(ownerId, kstMonth, clamped)
        .all();
      return {
        kst_month: kstMonth,
        spent_cents: spentCents,
        by_provider: byProvider,
        recent_logs: recentRes?.results || []
      };
    }
  };
}
