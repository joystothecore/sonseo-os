/**
 * SONSEO OS — SIWC-Compatible Usage & Budget Limiter (M1-02 / BL-102)
 *
 * Preserves the existing SIWC bridge-usage-store accounting contract:
 * - KST daily call cap (1..500, default 30) with fail-closed `gpt_internal_limit`.
 * - Monthly USD hard budget cap (default $2.00) with fail-closed `MONTHLY_BUDGET_EXCEEDED`.
 * - Synchronous atomic reservation before model invocation; reservations are NEVER refunded
 *   on timeout, rate-limit, or uncertain errors (zero auto-retry safety).
 */

export const DEFAULT_DAILY_LIMIT = 30;
export const MIN_DAILY_LIMIT = 1;
export const MAX_DAILY_LIMIT = 500;
export const DEFAULT_MONTHLY_BUDGET_USD = 2.0;
const MAX_RECENT_EVENTS = 200;
const MAX_STORED_DAYS = 60;
const KST_OFFSET_MS = 9 * 3600 * 1000;

export function toKstDay(nowMs = Date.now()) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 10);
}

export function toKstMonth(nowMs = Date.now()) {
  return new Date(nowMs + KST_OFFSET_MS).toISOString().slice(0, 7);
}

export function parseDailyLimit(value) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < MIN_DAILY_LIMIT || n > MAX_DAILY_LIMIT) {
    return null;
  }
  return n;
}

export function parseMonthlyBudgetUsd(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 100) {
    return null;
  }
  return Math.round(n * 10000) / 10000;
}

function emptyModelBucket() {
  return {
    total: 0,
    success: 0,
    failure: 0,
    tokensProvided: 0,
    inputTokens: 0,
    outputTokens: 0,
    estimatedCostUsd: 0
  };
}

function emptyDayBucket() {
  return {
    reserved: 0,
    success: 0,
    failure: 0,
    estimatedCostUsd: 0,
    byModel: {},
    byError: {}
  };
}

function emptyMonthBucket() {
  return {
    reserved: 0,
    estimatedCostUsd: 0
  };
}

function generateId() {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `usage-${Date.now()}-${Math.random().toString(16).slice(2, 10)}`;
}

function roundUsd(amount) {
  return Math.round(amount * 1000000) / 1000000;
}

export function createUsageLimiter(opts = {}) {
  const parsedDaily = parseDailyLimit(opts.dailyLimit ?? DEFAULT_DAILY_LIMIT);
  const parsedBudget = parseMonthlyBudgetUsd(opts.monthlyBudgetUsd ?? DEFAULT_MONTHLY_BUDGET_USD);
  const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();
  const onEvent = typeof opts.onEvent === "function" ? opts.onEvent : null;

  const state = {
    schemaVersion: 1,
    config: {
      dailyLimit: parsedDaily ?? DEFAULT_DAILY_LIMIT,
      limitPeriod: "kst_daily",
      monthlyBudgetUsd: parsedBudget ?? DEFAULT_MONTHLY_BUDGET_USD,
      updatedAt: new Date(nowFn()).toISOString()
    },
    days: {},
    months: {},
    totals: {
      reserved: 0,
      success: 0,
      failure: 0,
      estimatedCostUsd: 0,
      byModel: {},
      byError: {}
    },
    lastError: null,
    recentEvents: []
  };

  function pruneDays() {
    const keys = Object.keys(state.days).sort();
    if (keys.length > MAX_STORED_DAYS) {
      for (const k of keys.slice(0, keys.length - MAX_STORED_DAYS)) {
        delete state.days[k];
      }
    }
  }

  function ensureDay(day) {
    if (!state.days[day]) {
      state.days[day] = emptyDayBucket();
      pruneDays();
    }
    return state.days[day];
  }

  function ensureMonth(month) {
    if (!state.months[month]) {
      state.months[month] = emptyMonthBucket();
    }
    return state.months[month];
  }

  function ensureModel(map, slug) {
    if (!map[slug]) {
      map[slug] = emptyModelBucket();
    }
    return map[slug];
  }

  function emitEvent(event) {
    if (!onEvent) return;
    try {
      onEvent(event);
    } catch {
      // Persistence hook failure must never weaken in-memory fail-closed counters.
    }
  }

  function recordRejected(code, modelSlug = null, nowMs = nowFn(), provider = "unknown") {
    const day = toKstDay(nowMs);
    const month = toKstMonth(nowMs);
    const bucket = ensureDay(day);
    bucket.byError[code] = (bucket.byError[code] || 0) + 1;
    state.totals.byError[code] = (state.totals.byError[code] || 0) + 1;
    state.lastError = {
      code,
      at: new Date(nowMs).toISOString(),
      model: modelSlug || null
    };
    emitEvent({
      id: generateId(),
      kstDay: day,
      kstMonth: month,
      provider: String(provider || "unknown"),
      model: String(modelSlug || "unknown"),
      kind: "rejected",
      outcome: "rejected",
      errorCode: code,
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: 0,
      at: new Date(nowMs).toISOString()
    });
  }

  function reserve({
    provider = "siwc",
    model = "unknown",
    kind = "chat",
    estimatedCostUsd = 0,
    nowMs = nowFn()
  } = {}) {
    const cost = Number(estimatedCostUsd);
    if (!Number.isFinite(cost) || cost < 0) {
      recordRejected("INVALID_COST_ESTIMATE", model, nowMs, provider);
      return { ok: false, code: "INVALID_COST_ESTIMATE" };
    }

    const day = toKstDay(nowMs);
    const month = toKstMonth(nowMs);
    const dayBucket = ensureDay(day);
    const monthBucket = ensureMonth(month);
    const dailyLimit = state.config.dailyLimit;
    const monthlyBudgetUsd = state.config.monthlyBudgetUsd;

    if (dayBucket.reserved >= dailyLimit) {
      recordRejected("gpt_internal_limit", model, nowMs, provider);
      return {
        ok: false,
        code: "gpt_internal_limit",
        day,
        used: dayBucket.reserved,
        limit: dailyLimit,
        remaining: 0,
        month,
        monthlySpentUsd: monthBucket.estimatedCostUsd,
        monthlyBudgetUsd
      };
    }

    const projectedMonthUsd = roundUsd(monthBucket.estimatedCostUsd + cost);
    if (cost > 0 && projectedMonthUsd > monthlyBudgetUsd) {
      recordRejected("MONTHLY_BUDGET_EXCEEDED", model, nowMs, provider);
      return {
        ok: false,
        code: "MONTHLY_BUDGET_EXCEEDED",
        day,
        used: dayBucket.reserved,
        limit: dailyLimit,
        remaining: Math.max(0, dailyLimit - dayBucket.reserved),
        month,
        monthlySpentUsd: monthBucket.estimatedCostUsd,
        monthlyBudgetUsd,
        projectedMonthUsd
      };
    }

    const id = generateId();
    const slug = String(model || "unknown");
    const prov = String(provider || "unknown");

    dayBucket.reserved += 1;
    dayBucket.estimatedCostUsd = roundUsd(dayBucket.estimatedCostUsd + cost);
    monthBucket.reserved += 1;
    monthBucket.estimatedCostUsd = projectedMonthUsd;
    state.totals.reserved += 1;
    state.totals.estimatedCostUsd = roundUsd(state.totals.estimatedCostUsd + cost);

    const dayModel = ensureModel(dayBucket.byModel, slug);
    dayModel.total += 1;
    dayModel.estimatedCostUsd = roundUsd(dayModel.estimatedCostUsd + cost);

    const totalModel = ensureModel(state.totals.byModel, slug);
    totalModel.total += 1;
    totalModel.estimatedCostUsd = roundUsd(totalModel.estimatedCostUsd + cost);

    const event = {
      id,
      at: new Date(nowMs).toISOString(),
      kstDay: day,
      kstMonth: month,
      provider: prov,
      model: slug,
      kind: String(kind || "chat"),
      outcome: "pending",
      errorCode: null,
      inputTokens: null,
      outputTokens: null,
      estimatedCostUsd: cost
    };
    state.recentEvents.push(event);
    if (state.recentEvents.length > MAX_RECENT_EVENTS) {
      state.recentEvents.splice(0, state.recentEvents.length - MAX_RECENT_EVENTS);
    }
    emitEvent({ ...event });

    return {
      ok: true,
      id,
      day,
      used: dayBucket.reserved,
      limit: dailyLimit,
      remaining: Math.max(0, dailyLimit - dayBucket.reserved),
      month,
      monthlySpentUsd: monthBucket.estimatedCostUsd,
      monthlyBudgetUsd,
      monthlyRemainingUsd: roundUsd(Math.max(0, monthlyBudgetUsd - monthBucket.estimatedCostUsd))
    };
  }

  function finalize(
    reservationId,
    { outcome, errorCode = null, inputTokens = null, outputTokens = null, actualCostUsd = null, nowMs = nowFn() } = {}
  ) {
    const ev = state.recentEvents.find((item) => item.id === reservationId);
    if (!ev || ev.outcome !== "pending") return false;

    const isSuccess = outcome === "success";
    const dayBucket = ensureDay(ev.kstDay);
    const monthBucket = ensureMonth(ev.kstMonth);
    const dayModel = ensureModel(dayBucket.byModel, ev.model);
    const totalModel = ensureModel(state.totals.byModel, ev.model);

    ev.outcome = isSuccess ? "success" : "failure";
    ev.errorCode = isSuccess ? null : String(errorCode || "gpt_unknown_error");
    ev.inputTokens = Number.isSafeInteger(inputTokens) && inputTokens >= 0 ? inputTokens : null;
    ev.outputTokens = Number.isSafeInteger(outputTokens) && outputTokens >= 0 ? outputTokens : null;

    if (actualCostUsd !== null && Number.isFinite(Number(actualCostUsd)) && Number(actualCostUsd) > ev.estimatedCostUsd) {
      const delta = roundUsd(Number(actualCostUsd) - ev.estimatedCostUsd);
      ev.estimatedCostUsd = roundUsd(Number(actualCostUsd));
      dayBucket.estimatedCostUsd = roundUsd(dayBucket.estimatedCostUsd + delta);
      monthBucket.estimatedCostUsd = roundUsd(monthBucket.estimatedCostUsd + delta);
      state.totals.estimatedCostUsd = roundUsd(state.totals.estimatedCostUsd + delta);
      dayModel.estimatedCostUsd = roundUsd(dayModel.estimatedCostUsd + delta);
      totalModel.estimatedCostUsd = roundUsd(totalModel.estimatedCostUsd + delta);
    }

    if (isSuccess) {
      dayBucket.success += 1;
      state.totals.success += 1;
      dayModel.success += 1;
      totalModel.success += 1;
      if (ev.inputTokens !== null || ev.outputTokens !== null) {
        dayModel.tokensProvided += 1;
        totalModel.tokensProvided += 1;
        dayModel.inputTokens += ev.inputTokens || 0;
        totalModel.inputTokens += ev.inputTokens || 0;
        dayModel.outputTokens += ev.outputTokens || 0;
        totalModel.outputTokens += ev.outputTokens || 0;
      }
    } else {
      dayBucket.failure += 1;
      state.totals.failure += 1;
      dayModel.failure += 1;
      totalModel.failure += 1;
      dayBucket.byError[ev.errorCode] = (dayBucket.byError[ev.errorCode] || 0) + 1;
      state.totals.byError[ev.errorCode] = (state.totals.byError[ev.errorCode] || 0) + 1;
      state.lastError = {
        code: ev.errorCode,
        at: new Date(nowMs).toISOString(),
        model: ev.model
      };
    }

    emitEvent({ ...ev, finalizedAt: new Date(nowMs).toISOString() });
    return true;
  }

  function snapshot(nowMs = nowFn()) {
    const day = toKstDay(nowMs);
    const month = toKstMonth(nowMs);
    const dayBucket = state.days[day] || emptyDayBucket();
    const monthBucket = state.months[month] || emptyMonthBucket();
    const dailyLimit = state.config.dailyLimit;
    const monthlyBudgetUsd = state.config.monthlyBudgetUsd;
    return {
      day,
      month,
      limit: dailyLimit,
      limitPeriod: state.config.limitPeriod,
      used: dayBucket.reserved,
      remaining: Math.max(0, dailyLimit - dayBucket.reserved),
      success: dayBucket.success,
      failure: dayBucket.failure,
      monthlyBudgetUsd,
      monthlySpentUsd: monthBucket.estimatedCostUsd,
      monthlyRemainingUsd: roundUsd(Math.max(0, monthlyBudgetUsd - monthBucket.estimatedCostUsd)),
      byModelToday: structuredClone(dayBucket.byModel),
      byErrorToday: structuredClone(dayBucket.byError),
      totals: structuredClone(state.totals),
      lastError: state.lastError ? { ...state.lastError } : null,
      recentEvents: state.recentEvents.slice(-20).map((item) => ({ ...item }))
    };
  }

  function remaining(nowMs = nowFn()) {
    const day = toKstDay(nowMs);
    const used = state.days[day]?.reserved || 0;
    return Math.max(0, state.config.dailyLimit - used);
  }

  function setDailyLimit(newLimit, nowMs = nowFn()) {
    const parsed = parseDailyLimit(newLimit);
    if (parsed === null) return { ok: false, reason: "invalid_limit" };
    state.config.dailyLimit = parsed;
    state.config.updatedAt = new Date(nowMs).toISOString();
    return { ok: true, limit: parsed, remaining: remaining(nowMs) };
  }

  function createSharedQuotaContract() {
    return {
      contractVerified: true,
      reserveWithinSharedLimit({ model, kind = "siwc_pilot", estimatedCostUsd = 0 }) {
        const res = reserve({ provider: "siwc_bridge", model, kind, estimatedCostUsd });
        if (!res.ok) {
          return { ok: false, code: res.code };
        }
        return { ok: true, reservationId: res.id, remaining: res.remaining };
      }
    };
  }

  return {
    reserve,
    finalize,
    snapshot,
    remaining,
    recordRejected,
    setDailyLimit,
    createSharedQuotaContract
  };
}
