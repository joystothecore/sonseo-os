import { jsonResponse, readSafeJsonBody } from "../security.js";
import { HHMM_REGEX } from "../request-helpers.js";

export async function handleProactivePrefs({ method, store, ownerId, requestId, request, nowFn }) {
  if (method === "GET") {
    const prefs =
      typeof store.getProactivePrefs === "function"
        ? await store.getProactivePrefs({ ownerId })
        : {
            owner_id: ownerId,
            morning_time_kst: "06:30",
            evening_time_kst: "21:30",
            dnd_start_kst: "22:30",
            dnd_end_kst: "06:30",
            max_non_essential_per_day: 2,
            default_core_task_count: 1,
            channel_prefs: { web: true, telegram: true }
          };
    return jsonResponse({ ok: true, prefs, request_id: requestId }, { status: 200, requestId });
  }
  if (method === "PATCH") {
    const parsed = await readSafeJsonBody(request);
    if (!parsed.ok) {
      return jsonResponse({ ok: false, code: parsed.code, request_id: requestId }, { status: parsed.status, requestId });
    }
    const patch = {};
    for (const field of ["morning_time_kst", "evening_time_kst", "dnd_start_kst", "dnd_end_kst"]) {
      if (parsed.data[field] !== undefined) {
        const val = String(parsed.data[field]).trim();
        if (!HHMM_REGEX.test(val)) {
          return jsonResponse({ ok: false, code: "INVALID_TIME_FORMAT", field, request_id: requestId }, { status: 400, requestId });
        }
        patch[field] = val;
      }
    }
    if (parsed.data.max_non_essential_per_day !== undefined) {
      patch.max_non_essential_per_day = Number(parsed.data.max_non_essential_per_day);
    }
    if (parsed.data.default_core_task_count !== undefined) {
      patch.default_core_task_count = Number(parsed.data.default_core_task_count);
    }
    if (parsed.data.channel_prefs && typeof parsed.data.channel_prefs === "object") {
      const existingPrefs = await store.getProactivePrefs({ ownerId });
      const cur = existingPrefs?.channel_prefs && typeof existingPrefs.channel_prefs === "object" ? existingPrefs.channel_prefs : {};
      const cp = parsed.data.channel_prefs;
      patch.channel_prefs = {
        web: cp.web !== undefined ? Boolean(cp.web) : cur.web !== false,
        telegram: cp.telegram !== undefined ? Boolean(cp.telegram) : cur.telegram !== false,
        email_extraction_enabled:
          cp.email_extraction_enabled !== undefined
            ? Boolean(cp.email_extraction_enabled)
            : Boolean(cur.email_extraction_enabled),
        enabled_channels: Array.isArray(cp.enabled_channels)
          ? cp.enabled_channels.map((c) => String(c).slice(0, 32)).slice(0, 5)
          : Array.isArray(cur.enabled_channels)
            ? cur.enabled_channels
            : ["web"],
        muted_types: Array.isArray(cp.muted_types)
          ? cp.muted_types.map((t) => String(t).slice(0, 64)).slice(0, 20)
          : Array.isArray(cur.muted_types)
            ? cur.muted_types
            : [],
        paused_until_kst_date:
          cp.paused_until_kst_date !== undefined
            ? cp.paused_until_kst_date
              ? String(cp.paused_until_kst_date).slice(0, 16)
              : null
            : cur.paused_until_kst_date || null
      };
    }
    const nowIso = new Date(nowFn()).toISOString();
    const prefs = await store.upsertProactivePrefs({ ownerId, patch, nowIso });
    return jsonResponse({ ok: true, prefs, request_id: requestId }, { status: 200, requestId });
  }
  return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", request_id: requestId }, { status: 405, requestId });
}
