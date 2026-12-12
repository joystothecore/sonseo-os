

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
