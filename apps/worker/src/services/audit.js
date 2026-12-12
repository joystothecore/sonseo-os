

export function createAuditService({ nowFn }) {
  async function safeAudit(store, entry) {
    if (!store || typeof store.recordAudit !== "function") return;
    try {
      await store.recordAudit({ ...entry, nowIso: new Date(nowFn()).toISOString() });
    } catch {
      // Audit storage failure must never crash fail-closed responses.
    }
  }

  return { safeAudit };
}
