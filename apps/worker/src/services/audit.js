

export function createAuditService({ nowFn }) {
  // Requests that already have a line saying what went wrong, until they are answered.
  const told = new Set();

  async function safeAudit(store, entry) {
    if (entry.decision !== "ALLOW") told.add(entry.requestId);
    if (!store || typeof store.recordAudit !== "function") return;
    try {
      await store.recordAudit({ ...entry, nowIso: new Date(nowFn()).toISOString() });
    } catch {
      // Audit storage failure must never crash fail-closed responses.
    }
  }

  function wasTold(requestId) {
    return told.delete(requestId);
  }

  return { safeAudit, wasTold };
}
