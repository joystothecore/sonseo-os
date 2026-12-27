// Reading approved memories and handing in candidates, without failing when the memories cannot be reached.
export function makeMemory({ memoryCore }) {
  /**
   * Safe Memory Core retrieval wrapper with access-level control & failure fallback (M2-05, M2-07).
   */
  async function searchMemory({
    query,
    maxItems = 5,
    categories = null,
    maxSensitivity = "personal",
    targetSurface = "local_owner"
  } = {}) {
    if (!memoryCore) {
      return {
        ok: false,
        code: "MEMORY_CORE_UNAVAILABLE",
        degraded: true,
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        }
      };
    }
    try {
      const res = await memoryCore.retrieveContext({
        query,
        maxItems,
        categories,
        maxSensitivity,
        targetSurface
      });

      // H-2: Validate adapter shape strictly & allowlist returned properties (no raw spread leakage)
      if (!res || typeof res !== "object") {
        return {
          ok: false,
          code: "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: maxSensitivity,
            target_surface: targetSurface,
            denied_by_access_level_count: 0
          }
        };
      }

      if (res.ok === false) {
        return {
          ok: false,
          code: typeof res.code === "string" && res.code ? res.code : "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: res.access_control?.max_sensitivity ?? maxSensitivity,
            target_surface: res.access_control?.target_surface ?? targetSurface,
            denied_by_access_level_count: Number(res.access_control?.denied_by_access_level_count || 0)
          }
        };
      }

      if (!Array.isArray(res.verified_items) || !Array.isArray(res.needs_confirmation_items)) {
        return {
          ok: false,
          code: "MEMORY_SEARCH_FAILED_FALLBACK",
          degraded: true,
          verified_items: [],
          needs_confirmation_items: [],
          access_control: {
            max_sensitivity: maxSensitivity,
            target_surface: targetSurface,
            denied_by_access_level_count: 0
          }
        };
      }

      return {
        ok: true,
        code: typeof res.code === "string" ? res.code : "OK",
        degraded: false,
        mode: typeof res.mode === "string" ? res.mode : "rule_based_zero_cost",
        verified_items: res.verified_items,
        needs_confirmation_items: res.needs_confirmation_items,
        access_control: res.access_control || {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        },
        budget: res.budget || null,
        untrusted_data_fence: res.untrusted_data_fence || null
      };
    } catch {
      // M2-07: Memory search failure must fail safely without leaking raw errors or unverified data.
      return {
        ok: false,
        code: "MEMORY_SEARCH_FAILED_FALLBACK",
        degraded: true,
        verified_items: [],
        needs_confirmation_items: [],
        access_control: {
          max_sensitivity: maxSensitivity,
          target_surface: targetSurface,
          denied_by_access_level_count: 0
        }
      };
    }
  }

  async function submitMemoryCandidate(input, opts = {}) {
    if (!memoryCore || typeof memoryCore.createCandidate !== "function") {
      return { ok: false, code: "MEMORY_CORE_UNAVAILABLE", candidate: null };
    }
    try {
      const res = await memoryCore.createCandidate(input, opts);
      if (!res || typeof res !== "object") {
        return { ok: false, code: "MEMORY_CANDIDATE_FAILED_FALLBACK", candidate: null };
      }
      return {
        ok: Boolean(res.ok),
        deduplicated: Boolean(res.deduplicated),
        code: typeof res.code === "string" ? res.code : res.ok ? "CANDIDATE_CREATED" : "MEMORY_CANDIDATE_FAILED_FALLBACK",
        message: typeof res.message === "string" ? res.message : undefined,
        candidate: res.candidate ?? null
      };
    } catch {
      return { ok: false, code: "MEMORY_CANDIDATE_FAILED_FALLBACK", candidate: null };
    }
  }

  return { searchMemory, submitMemoryCandidate };
}
