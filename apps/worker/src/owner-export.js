// Static identifiers only. The order also respects restore dependencies.
export const included = [
  "sessions", "messages", "memos", "goals", "recovery_tasks", "recovery_sessions",
  "timer_sessions", "shared_profiles", "context_packages", "notifications", "proactive_prefs",
  "daily_cycles", "daily_core_tasks", "daily_reviews", "proactive_events", "proactive_candidates",
  "now_state", "now_events"
];
export const excluded = [
  "approvals", "ai_usage_events", "audit_logs", "telegram_updates",
  "ai_daily_quota", "ai_monthly_quota", "ai_router_logs"
];

export function orderKey(table) {
  return table === "proactive_prefs" || table === "now_state" ? "owner_id" : "id";
}

export function snapshotCounts(data) {
  if (!data || Object.keys(data).length !== included.length) throw Error("Invalid table set");
  return Object.fromEntries(included.map(table => {
    if (!Array.isArray(data[table])) throw Error("Missing table");
    return [table, data[table].length];
  }));
}
