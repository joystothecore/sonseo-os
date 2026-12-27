// The made-up memories the store starts with, and its default permissions and sync status.
import { MEMORY_CATEGORIES, CATEGORY_DEFAULT_SENSITIVITY, PROHIBITED_CATEGORIES } from "../constants.js";

export function buildDefaultPermissions() {
  return MEMORY_CATEGORIES.map((category) => ({
    category,
    default_sensitivity: CATEGORY_DEFAULT_SENSITIVITY[category],
    storage_allowed: !PROHIBITED_CATEGORIES.has(category),
    external_ai_send_allowed: false,
    free_gemini_send_allowed: false
  }));
}

export function buildDefaultSyncStatus() {
  return [
    { path_id: "chatgpt_web", status: "manual_context_pack_only", enabled: false },
    { path_id: "chatgpt_bridge_siwc", status: "synthetic_only", enabled: false },
    { path_id: "gemini_free_api", status: "permanently_blocked_pii", enabled: false },
    { path_id: "gemini_app", status: "manual_context_pack_only", enabled: false },
    { path_id: "SYNC_GEMINI_PAID_API", status: "disabled_unpaid", enabled: false }
  ];
}

export function createSyntheticFixtures(nowMs) {
  const recentIso = new Date(nowMs - 5 * 86400 * 1000).toISOString();
  const staleIso = new Date(nowMs - 400 * 86400 * 1000).toISOString();

  return {
    ENTITIES: [
      {
        entity_id: "ent_syn_os",
        canonical_name: "SONSEO OS",
        entity_type: "project",
        aliases: ["손서오에스", "sonseo", "os", "비서"]
      },
      {
        entity_id: "ent_syn_self",
        canonical_name: "SYNTHETIC_DEMO_USER",
        entity_type: "person",
        aliases: ["나", "사용자", "본인", "demo_user"]
      }
    ],
    MEMORIES: [
      {
        memory_id: "mem_syn_001",
        category: "project_dev",
        subject: "project_sonseo_os",
        attribute: "architecture_stack",
        key: "project_sonseo_os.architecture_stack",
        value: "[합성] Cloudflare Pages PWA + Worker + D1 + Telegram 실시간 동기화, AI 독립 결정적 코어",
        confirmation_status: "confirmed",
        sensitivity_level: "non_sensitive",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_os",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #1"
      },
      {
        memory_id: "mem_syn_002",
        category: "work_study_goal",
        subject: "self",
        attribute: "stage1_primary_goal",
        key: "self.stage1_primary_goal",
        value: "[합성] Stage 1 MVP에서 아침 브리핑, 빠른 입력, 중단 업무 재시작을 AI 없이도 안정적으로 작동시키기",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #2"
      },
      {
        memory_id: "mem_syn_003",
        category: "profile_preference",
        subject: "self",
        attribute: "morning_drink",
        key: "self.morning_drink",
        value: "[합성] 아침 집중 시간에는 디카페인 보리차 또는 따뜻한 물을 선호함",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #3"
      },
      {
        memory_id: "mem_syn_004_stale",
        category: "profile_preference",
        subject: "self",
        attribute: "old_commute_note",
        key: "self.old_commute_note",
        value: "[합성-오래된기억] 1년 전 기록된 합성 통근 메모 (재확인 필요 대상)",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: staleIso,
        source_label: "Synthetic Fixture #4 (Stale)"
      },
      {
        memory_id: "mem_syn_005_conflict",
        category: "work_study_goal",
        subject: "self",
        attribute: "weekly_exercise_target",
        key: "self.weekly_exercise_target",
        value: "[합성-충돌기억] 주 3회 가벼운 산책 목표 (열린 충돌 존재)",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: false,
        version: 2,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #5 (Conflicted)"
      },
      {
        memory_id: "mem_syn_006_revoked",
        category: "profile_preference",
        subject: "self",
        attribute: "revoked_habit",
        key: "self.revoked_habit",
        value: "[합성-철회됨] 철회된 항목이므로 절대 검색 결과에 노출되면 안 됨",
        confirmation_status: "confirmed",
        sensitivity_level: "personal",
        is_revoked: true,
        version: 2,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #6 (Revoked)"
      },
      {
        memory_id: "mem_syn_007_sensitive",
        category: "health_medication",
        subject: "self",
        attribute: "synthetic_checkup_note",
        key: "self.synthetic_checkup_note",
        value: "[합성-민감등급] 정기 건강검진 참고 메모 (sensitive_personal 접근 등급 격리 검증용)",
        confirmation_status: "confirmed",
        sensitivity_level: "sensitive_personal",
        is_revoked: false,
        version: 1,
        entity_id: "ent_syn_self",
        last_verified_at: recentIso,
        source_label: "Synthetic Fixture #7 (Sensitive)"
      }
    ],
    CANDIDATES: [
      {
        candidate_id: "cand_syn_pending_001",
        idempotency_key: "seed-pending-001",
        category: "profile_preference",
        subject: "self",
        attribute: "evening_reward",
        key: "self.evening_reward",
        value: "[합성-미승인후보] 승인 전에는 검색 결과에 절대 포함되면 안 됨",
        status: "pending",
        confirmation_status: "unconfirmed",
        sensitivity_level: "personal",
        fact_type: "ai_inferred",
        expected_base_version: 0,
        created_at: recentIso
      }
    ],
    CONFLICTS: [
      {
        conflict_id: "conf_syn_001",
        memory_id: "mem_syn_005_conflict",
        key: "self.weekly_exercise_target",
        status: "open",
        reason: "synthetic_value_mismatch",
        created_at: recentIso
      }
    ]
  };
}
