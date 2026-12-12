

export function createUsageEventsService({ nowFn }) {
  async function persistLatestUsageEvent(store, usageLimiter) {
    if (!store || typeof store.recordUsageEvent !== "function") return;
    try {
      const snap = usageLimiter.snapshot(nowFn());
      const latest = snap.recentEvents[snap.recentEvents.length - 1];
      if (latest) {
        await store.recordUsageEvent(latest);
      }
    } catch {
      // Usage persistence error must not break fail-closed responses.
    }
  }

  return { persistLatestUsageEvent };
}

// Reservations are mirrored by the local limiter and D1. Adding them would double count.
export async function readUsageBudget(store, usageLimiter, nowMs, kstDay, loggedCents) {
  const local = usageLimiter.snapshot(nowMs);
  const shared = await store.readAiQuota?.({ kstDay, kstMonth: kstDay.slice(0, 7) });
  const dollars = Math.max(local.monthlySpentUsd, shared?.monthlySpentUsd ?? 0);
  // Match D1 micro-USD precision. Round up once on the cumulative total,
  // never per request (and avoid floating-point overshoot at whole cents).
  const reservedMicros = Math.round(dollars * 1_000_000);
  return {
    spentCents: Math.max(Number(loggedCents || 0), Math.ceil(reservedMicros / 10_000)),
    dailyReserved: Math.max(local.used, shared?.used ?? 0),
    dailyLimit: local.limit
  };
}
