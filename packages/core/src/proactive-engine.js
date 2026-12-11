/**
 * SONSEO OS — Stage 2 S2-M4 Proactive Notification Control & Call/Email Candidate Extraction
 * Zero-dependency, deterministic ₩0 core.
 *
 * P0 Invariants:
 * - Default non-essential proactive budget: max 2/day (including morning/evening)
 * - Strict DND enforcement (supports midnight wrap-around, e.g. 22:30 ~ 06:30 KST)
 * - Strict deduplication via dedup_key
 * - Call transcript & email extraction NEVER send raw text to external cloud AI
 * - Call/email extraction requires explicit source_access_approved === true (and email scope opt-in)
 * - Secrets, OTPs, credentials, card/account/resident numbers, and formula prefixes are hard-blocked
 * - Extracted items ALWAYS enter isolated pending review (zero auto-calendar/task/memory mutation)
 */

import { hhmmToMinutes, isoToKstDate, isoToKstMinutes, minutesToHhmm } from "./daily-lifecycle.js";

const SECRET_PATTERNS = [
  /\bsk-(?:proj-)?[A-Za-z0-9_-]{16,}\b/,
  /\bAIza[0-9A-Za-z_-]{30,}\b/,
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{25,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\bBearer\s+[A-Za-z0-9._~+/=-]{16,}/i,
  /\b(?:password|passwd|pwd|pin|cvv|otp|secret_key|api[_-]?key|apikey|(?:access|refresh|auth|api)[_-]?token|client[_-]?secret|private[_-]?key)\s*(?:[:=]\s*|\s+)\S{4,}/i,
  /(?:비밀번호|비번|패스워드|카드번호|주민등록번호|인증번호|보안코드|핀번호)(?:\s*[:=는은이가]|\s)\s*\S{4,}/,
  /(?:계좌번호|계좌)(?:\s*[:=는은이가]|\s)\s*[\d*#](?:[\d*#-\s]{4,}[\d*#])/,
  /\b\d{6}-[1-4]\d{6}\b/,
  /\b(?:\d{4}[-\s]){3}\d{4}\b/,
  /\b\d{16}\b/,
  /\b\d{3}-\d{4,6}-\d{2,4}-\d{2,3}\b/,
  /\b\d{6}-\d{2}-\d{6}\b/,
  /\b(?!01[016789]-)\d{3,4}-\d{2,6}-\d{5,7}\b/
];

const FORMULA_REGEX = /^[\s\u0000-\u001f]*[=+\-@]/;

const SENSITIVE_AUTH_EMAIL_REGEX =
  /(?:인증번호|보안코드|일회용\s*비밀번호|비밀번호\s*재설정|password\s*reset|verification\s*code|one-time\s*password|2fa\s*code|\botp\b)/i;

export function hasProactiveSecret(text) {
  const s = String(text ?? "");
  return SECRET_PATTERNS.some((p) => p.test(s));
}

export function hasProactiveFormula(text) {
  return FORMULA_REGEX.test(String(text ?? ""));
}

export function sanitizeCandidateTitle(text, maxLen = 120) {
  let cleaned = String(text ?? "")
    .replace(/<<<OWNER_MEMORY_DATA_(?:BEGIN|END)>>>/gi, "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  while (FORMULA_REGEX.test(cleaned)) {
    cleaned = cleaned.replace(/^[\s\u0000-\u001f]*[=+\-@]+/, "").trim();
  }
  return cleaned.slice(0, maxLen);
}

/**
 * Checks whether kstHhmm (e.g. "23:15") falls inside [dndStart, dndEnd).
 * Supports overnight wrap-around (e.g. 22:30 ~ 06:30).
 */
export function isWithinDndWindow(kstHhmm, dndStart = "22:30", dndEnd = "06:30") {
  const cur = hhmmToMinutes(kstHhmm, -1);
  const start = hhmmToMinutes(dndStart, 22 * 60 + 30);
  const end = hhmmToMinutes(dndEnd, 6 * 60 + 30);
  if (cur < 0) return false;
  if (start === end) return false;
  if (start < end) {
    return cur >= start && cur < end;
  }
  // Overnight wrap (e.g. 22:30..24:00 or 00:00..06:30)
  return cur >= start || cur < end;
}

/**
 * S2-M4-01 & S2-M4-02:
 * Deterministic event evaluation pipeline:
 * event -> secret/formula check -> pause/mute/channel check -> dedup -> DND -> daily non-essential budget -> allow.
 */
export function evaluateProactiveEvent({
  event = {},
  prefs = {},
  sentTodayCount = 0,
  existingDedupKeys = [],
  nowIso = new Date().toISOString()
}) {
  const kstDate = isoToKstDate(nowIso);
  const nowKstMin = isoToKstMinutes(nowIso);
  const nowKstHhmm = minutesToHhmm(nowKstMin);

  const eventType = String(event.event_type || "general_nudge").trim();
  const channel = String(event.channel || "web").trim();
  const isEssential = Boolean(event.is_essential);
  const dedupKey = String(event.dedup_key || `${kstDate}:${eventType}:${channel}`).trim();
  const title = String(event.title || "").trim();
  const summary = String(event.summary || "").trim();

  if (!title) {
    return {
      decision: "reject",
      reason_code: "EMPTY_TITLE",
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  if (hasProactiveSecret(title) || hasProactiveSecret(summary)) {
    return {
      decision: "blocked_secret",
      reason_code: "SECRET_CONTENT_BLOCKED",
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  if (hasProactiveFormula(title) || hasProactiveFormula(summary)) {
    return {
      decision: "blocked_formula",
      reason_code: "FORMULA_INJECTION_BLOCKED",
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  if (prefs.paused_until_kst_date && String(prefs.paused_until_kst_date) >= kstDate && !isEssential) {
    return {
      decision: "suppressed_paused",
      reason_code: "PROACTIVE_PAUSED_BY_OWNER",
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  const mutedTypes = Array.isArray(prefs.muted_types) ? prefs.muted_types : [];
  if (mutedTypes.includes(eventType) && !isEssential) {
    return {
      decision: "suppressed_muted",
      reason_code: "EVENT_TYPE_MUTED",
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  const enabledChannels = Array.isArray(prefs.enabled_channels) && prefs.enabled_channels.length > 0
    ? prefs.enabled_channels
    : ["web"];
  if (!enabledChannels.includes(channel)) {
    return {
      decision: "suppressed_channel",
      reason_code: "CHANNEL_DISABLED",
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  const dedupSet = existingDedupKeys instanceof Set ? existingDedupKeys : new Set(existingDedupKeys || []);
  if (dedupSet.has(dedupKey)) {
    return {
      decision: "suppressed_duplicate",
      reason_code: "DUPLICATE_EVENT_DEDUPED",
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  const dndStart = prefs.dnd_start_kst || "22:30";
  const dndEnd = prefs.dnd_end_kst || "06:30";
  if (!isEssential && isWithinDndWindow(nowKstHhmm, dndStart, dndEnd)) {
    return {
      decision: "suppressed_dnd",
      reason_code: "DND_WINDOW_ACTIVE",
      defer_until_kst: dndEnd,
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  const maxNonEssential = Number.isFinite(Number(prefs.max_non_essential_per_day))
    ? Math.max(0, Math.min(10, Number(prefs.max_non_essential_per_day)))
    : 2;
  if (!isEssential && Number(sentTodayCount || 0) >= maxNonEssential) {
    return {
      decision: "suppressed_budget",
      reason_code: "DAILY_NON_ESSENTIAL_BUDGET_EXHAUSTED",
      budget_used: Number(sentTodayCount || 0),
      budget_cap: maxNonEssential,
      kst_date: kstDate,
      now_kst_hhmm: nowKstHhmm,
      dedup_key: dedupKey,
      external_auto_send: false,
      auto_mutated: false
    };
  }

  return {
    decision: "allow",
    reason_code: "ALLOWED",
    kst_date: kstDate,
    now_kst_hhmm: nowKstHhmm,
    dedup_key: dedupKey,
    budget_used_after: isEssential ? Number(sentTodayCount || 0) : Number(sentTodayCount || 0) + 1,
    budget_cap: maxNonEssential,
    external_auto_send: false,
    auto_mutated: false,
    requires_user_approval: true
  };
}

function parseKoreanDateHint(text, baseKstDate) {
  const isoMatch = text.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  const mdMatch = text.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (mdMatch) {
    const year = String(baseKstDate || "2026-12-11").slice(0, 4);
    return `${year}-${String(mdMatch[1]).padStart(2, "0")}-${String(mdMatch[2]).padStart(2, "0")}`;
  }

  const baseMs = Date.parse(`${baseKstDate || "2026-12-11"}T00:00:00Z`);
  if (/내일/.test(text) && Number.isFinite(baseMs)) {
    return new Date(baseMs + 86400 * 1000).toISOString().slice(0, 10);
  }
  if (/모레/.test(text) && Number.isFinite(baseMs)) {
    return new Date(baseMs + 2 * 86400 * 1000).toISOString().slice(0, 10);
  }
  if (/오늘/.test(text)) {
    return baseKstDate || null;
  }
  return null;
}

function parseKoreanTimeHint(text) {
  const hhmm = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (hhmm) {
    return `${String(hhmm[1]).padStart(2, "0")}:${hhmm[2]}`;
  }
  const ko = text.match(/(오전|오후|저녁|아침)?\s*(\d{1,2})\s*시(?:\s*(\d{1,2})\s*분|(\s*반))?/);
  if (ko) {
    const period = ko[1] || "";
    let h = Number(ko[2]);
    const m = ko[4] ? 30 : ko[3] ? Number(ko[3]) : 0;
    if ((period === "오후" || period === "저녁") && h >= 1 && h <= 11) h += 12;
    if (period === "오전" && h === 12) h = 0;
    if (h >= 0 && h <= 23 && m >= 0 && m <= 59) {
      return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
    }
  }
  return null;
}

const ACTION_CUE_REGEX =
  /(?:약속|미팅|회의|통화|전화|보내|전달|제출|마감|확인|예약|결제|방문|계약|수정|검토|공유|회신|답장|준비|만나|deadline|meeting|follow[\s-]?up|invoice|due)/i;
const SCHEDULE_CUE_REGEX = /(?:약속|미팅|회의|예약|방문|만나|meeting|시\b|\d{1,2}:\d{2})/i;

/**
 * S2-M4-03: Call transcript follow-up & promise candidate extraction (P0 boundary).
 * Deterministic ₩0 local parsing only — zero external AI transmission.
 */
export function extractCallTranscriptCandidates({
  transcript = "",
  callMeta = {},
  sourceAccessApproved = false,
  kstDate = isoToKstDate()
}) {
  if (sourceAccessApproved !== true) {
    return {
      ok: false,
      code: "SOURCE_ACCESS_NOT_APPROVED",
      message: "접근 승인된 통화 텍스트에서만 후보를 추출할 수 있습니다.",
      external_ai_sent: false,
      auto_mutated: false,
      candidates: []
    };
  }

  const raw = String(transcript || "").trim();
  if (!raw) {
    return {
      ok: true,
      code: "EMPTY_TRANSCRIPT",
      external_ai_sent: false,
      auto_mutated: false,
      candidates: []
    };
  }

  if (hasProactiveSecret(raw)) {
    return {
      ok: false,
      code: "SECRET_CONTENT_BLOCKED",
      message: "비밀번호·계좌·카드·인증번호 등 민감 보안 정보가 포함되어 추출을 차단했습니다.",
      external_ai_sent: false,
      auto_mutated: false,
      candidates: []
    };
  }

  const sentences = raw
    .split(/(?:[.!?\n]+|(?<=요)\s+|(?<=다)\s+)/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const candidates = [];
  const seenTitles = new Set();

  for (const s of sentences) {
    if (!ACTION_CUE_REGEX.test(s)) continue;
    const dueDate = parseKoreanDateHint(s, kstDate);
    const dueTime = parseKoreanTimeHint(s);
    const candidateType = SCHEDULE_CUE_REGEX.test(s) && (dueDate || dueTime) ? "schedule_candidate" : "task_candidate";
    const title = sanitizeCandidateTitle(s, 90);
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);

    candidates.push({
      candidate_type: candidateType,
      source_kind: "call_transcript",
      source_ref_id: callMeta.call_id ? String(callMeta.call_id).slice(0, 64) : null,
      counterpart_label: callMeta.counterpart_label ? sanitizeCandidateTitle(callMeta.counterpart_label, 40) : null,
      title,
      due_date_kst: dueDate,
      due_time_kst: dueTime,
      review_status: "pending",
      requires_user_approval: true,
      external_ai_sent: false,
      auto_mutated: false
    });
    if (candidates.length >= 5) break;
  }

  return {
    ok: true,
    code: "EXTRACTED_TO_PENDING",
    external_ai_sent: false,
    auto_mutated: false,
    raw_transcript_stored: false,
    candidates
  };
}

/**
 * S2-M4-04: Read-only email schedule/task candidate extraction (P0 boundary).
 * Fail-closed unless emailExtractionEnabled === true AND sourceAccessApproved === true.
 */
export function extractEmailCandidates({
  email = {},
  emailExtractionEnabled = false,
  sourceAccessApproved = false,
  kstDate = isoToKstDate()
}) {
  if (emailExtractionEnabled !== true) {
    return {
      ok: false,
      code: "EMAIL_SCOPE_DISABLED",
      message: "메일 후보 추출 기능이 비활성화되어 있습니다. 최소 읽기 권한과 범위를 먼저 활성화해 주세요.",
      external_ai_sent: false,
      auto_mutated: false,
      candidates: []
    };
  }

  if (sourceAccessApproved !== true) {
    return {
      ok: false,
      code: "SOURCE_ACCESS_NOT_APPROVED",
      message: "접근 승인된 메일 항목에서만 후보를 추출할 수 있습니다.",
      external_ai_sent: false,
      auto_mutated: false,
      candidates: []
    };
  }

  const subject = String(email.subject || "").trim();
  const body = String(email.snippet || email.body || "").trim();
  const combined = `${subject}\n${body}`.trim();
  if (!combined) {
    return {
      ok: true,
      code: "EMPTY_EMAIL",
      external_ai_sent: false,
      auto_mutated: false,
      candidates: []
    };
  }

  if (hasProactiveSecret(combined) || SENSITIVE_AUTH_EMAIL_REGEX.test(combined)) {
    return {
      ok: false,
      code: "SECRET_OR_SENSITIVE_EMAIL_BLOCKED",
      message: "인증번호·비밀번호·계좌·카드 등 보안 민감 메일은 추출 대상에서 영구 차단됩니다.",
      external_ai_sent: false,
      auto_mutated: false,
      candidates: []
    };
  }

  const chunks = combined
    .split(/[\n.!?]+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 4);

  const candidates = [];
  const seen = new Set();

  for (const chunk of chunks) {
    if (!ACTION_CUE_REGEX.test(chunk)) continue;
    const dueDate = parseKoreanDateHint(chunk, kstDate) || parseKoreanDateHint(subject, kstDate);
    const dueTime = parseKoreanTimeHint(chunk) || parseKoreanTimeHint(subject);
    const candidateType = SCHEDULE_CUE_REGEX.test(chunk) && (dueDate || dueTime) ? "schedule_candidate" : "task_candidate";
    const title = sanitizeCandidateTitle(chunk, 90);
    if (!title || seen.has(title)) continue;
    seen.add(title);

    candidates.push({
      candidate_type: candidateType,
      source_kind: "email_readonly",
      source_ref_id: email.message_id ? String(email.message_id).slice(0, 64) : null,
      sender_label: email.sender_domain ? sanitizeCandidateTitle(email.sender_domain, 40) : null,
      title,
      due_date_kst: dueDate,
      due_time_kst: dueTime,
      review_status: "pending",
      requires_user_approval: true,
      external_ai_sent: false,
      auto_mutated: false
    });
    if (candidates.length >= 5) break;
  }

  return {
    ok: true,
    code: "EXTRACTED_TO_PENDING",
    external_ai_sent: false,
    auto_mutated: false,
    raw_email_stored: false,
    candidates
  };
}
