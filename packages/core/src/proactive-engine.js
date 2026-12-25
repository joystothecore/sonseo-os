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

const KOR_WEEKDAY_MAP = {
  일: 0,
  월: 1,
  화: 2,
  수: 3,
  목: 4,
  금: 5,
  토: 6
};

export function parseKoreanDateHintWithMeta(text, baseKstDate) {
  const s = String(text || "");
  const isoMatch = s.match(/\b(20\d{2})-(\d{2})-(\d{2})\b/);
  if (isoMatch) return { date: `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`, needsConfirmation: false };

  const mdMatch = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
  if (mdMatch) {
    const year = String(baseKstDate || "2026-12-11").slice(0, 4);
    return {
      date: `${year}-${String(mdMatch[1]).padStart(2, "0")}-${String(mdMatch[2]).padStart(2, "0")}`,
      needsConfirmation: false
    };
  }

  const baseMs = Date.parse(`${baseKstDate || "2026-12-11"}T00:00:00Z`);
  if (/내일/.test(s) && Number.isFinite(baseMs)) {
    return { date: new Date(baseMs + 86400 * 1000).toISOString().slice(0, 10), needsConfirmation: false };
  }
  if (/모레/.test(s) && Number.isFinite(baseMs)) {
    return { date: new Date(baseMs + 2 * 86400 * 1000).toISOString().slice(0, 10), needsConfirmation: false };
  }
  if (/오늘/.test(s)) {
    return { date: baseKstDate || null, needsConfirmation: false };
  }

  const wdMatch = s.match(/(다음\s*주\s*|이번\s*주\s*)?([월화수목금토일])요일/);
  if (wdMatch && Number.isFinite(baseMs)) {
    const prefix = (wdMatch[1] || "").replace(/\s+/g, "");
    const targetDow = KOR_WEEKDAY_MAP[wdMatch[2]];
    const baseDow = new Date(baseMs).getUTCDay();
    let diff = (targetDow - baseDow + 7) % 7;
    if (prefix === "다음주") {
      diff = diff === 0 ? 7 : diff + (targetDow <= baseDow ? 0 : 7);
      // Ensure "다음주 X요일" always lands in next calendar week (Mon..Sun) or at least +7 if ambiguous
      const daysToNextMon = ((1 - baseDow + 7) % 7) || 7;
      const offsetFromMon = (targetDow + 6) % 7;
      diff = daysToNextMon + offsetFromMon;
    } else if (diff === 0) {
      diff = 7; // e.g. on Friday saying "금요일에 다시 연락" proposes next Friday for confirmation
    }
    return {
      date: new Date(baseMs + diff * 86400 * 1000).toISOString().slice(0, 10),
      needsConfirmation: true
    };
  }

  if (/다음\s*주/.test(s) && Number.isFinite(baseMs)) {
    const baseDow = new Date(baseMs).getUTCDay();
    const daysToNextMon = ((1 - baseDow + 7) % 7) || 7;
    return {
      date: new Date(baseMs + daysToNextMon * 86400 * 1000).toISOString().slice(0, 10),
      needsConfirmation: true
    };
  }

  return { date: null, needsConfirmation: false };
}

function parseKoreanDateHint(text, baseKstDate) {
  return parseKoreanDateHintWithMeta(text, baseKstDate).date;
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
  /(?:약속|미팅|회의|통화|전화|연락|안내|요청|보내|전달|제출|마감|확인|예약|결제|방문|계약|수정|검토|공유|회신|답장|준비|만나|정리|체크|발송|deadline|meeting|follow[\s-]?up|invoice|due)/i;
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
    const dateMeta = parseKoreanDateHintWithMeta(s, kstDate);
    const dueDate = dateMeta.date;
    const dueTime = parseKoreanTimeHint(s);
    const candidateType = SCHEDULE_CUE_REGEX.test(s) && (dueDate || dueTime) ? "schedule_candidate" : "task_candidate";
    const title = sanitizeCandidateTitle(s, 90);
    if (!title || seenTitles.has(title)) continue;
    seenTitles.add(title);

    const baseRef = callMeta.call_id ? String(callMeta.call_id).slice(0, 48) : "call";
    candidates.push({
      candidate_type: candidateType,
      source_kind: "call_transcript",
      source_ref_id: dateMeta.needsConfirmation ? `${baseRef}#confirm_date` : (callMeta.call_id ? String(callMeta.call_id).slice(0, 64) : null),
      counterpart_label: callMeta.counterpart_label ? sanitizeCandidateTitle(callMeta.counterpart_label, 40) : null,
      title,
      due_date_kst: dueDate,
      due_time_kst: dueTime,
      date_needs_confirmation: dateMeta.needsConfirmation,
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

const MEMO_CUE_REGEX = new RegExp(`${ACTION_CUE_REGEX.source}|치과|병원|진료|면접|모임|수업|신청|등록|구매|주문|납부`, "i");
const MEMO_PLAN_REGEX = /약속|미팅|회의|예약|방문|만나|치과|병원|진료|면접|모임|수업|meeting/i;
const MEMO_TIME_REGEX = /(오전|오후|아침|점심|저녁|밤|새벽)?\s*(\d{1,2})\s*시(?!간)(?:\s*(\d{1,2})\s*분|(\s*반))?/;
const MEMO_MAX = 20;

function memoTime(s) {
  const clock = s.match(/(?<!\d)([01]?\d|2[0-3]):([0-5]\d)(?!\d)/);
  if (clock) return `${clock[1].padStart(2, "0")}:${clock[2]}`;
  const ko = s.match(MEMO_TIME_REGEX);
  if (!ko) return null;
  const [, part, hour, min, half] = ko;
  let h = Number(hour);
  const m = half ? 30 : Number(min || 0);
  if (/오후|저녁|점심/.test(part || "") && h < 12 && !(part === "점심" && h === 11)) h += 12;
  else if (part === "밤" && h >= 6 && h < 12) h += 12;
  else if (/오전|새벽|밤/.test(part || "") && h === 12) h = 0;
  // "3시" on its own means the afternoon.
  else if (!part && h >= 1 && h <= 7) h += 12;
  return h <= 23 && m <= 59 ? `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}` : null;
}

function memoDate(s, today) {
  const { date, needsConfirmation } = parseKoreanDateHintWithMeta(s.replace(/내일\s*모레/g, "모레"), today);
  if (!date) return { date: null, needsConfirmation: false };
  // Without a year, a day that has passed is next year's.
  const next = date < today && !/20\d{2}-/.test(s) ? `${Number(date.slice(0, 4)) + 1}${date.slice(4)}` : date;
  const real = new Date(`${next}T00:00:00Z`);
  return Number.isNaN(real.getTime()) || real.toISOString().slice(0, 10) !== next
    ? { date: null, needsConfirmation: false }
    : { date: next, needsConfirmation };
}

// The date and time have their own fields, so the title keeps only what there is to do.
function memoTitle(s) {
  const short = s
    .replace(/20\d{2}-\d{2}-\d{2}(?:에|까지)?/g, " ")
    .replace(/(?:20\d{2}\s*년\s*)?\d{1,2}\s*월\s*\d{1,2}\s*일(?:에|까지)?/g, " ")
    .replace(/(?:(?:다음|이번)\s*주\s*)?[월화수목금토일]요일(?:에|까지)?/g, " ")
    .replace(/(?:내일\s*모레|모레|내일|오늘)(?:까지)?(?=\s|$)/g, " ")
    .replace(new RegExp(MEMO_TIME_REGEX.source + "(?:에|까지|부터)?", "g"), " ")
    .replace(/(?<!\d)\d{1,2}:\d{2}(?!\d)(?:에|까지|부터)?/g, " ")
    .trim()
    .replace(/\s*(?:할게요|하기로 했어요|부탁드려요|잡기|해요)$/, "");
  return sanitizeCandidateTitle(short.length >= 2 ? short : s, 90);
}

/**
 * '할 일 찾기' on the memo tab. Reads the markdown of one memo: an unticked box is always
 * something to do, a ticked one never is, and other sentences need an action word.
 * Deterministic ₩0 local parsing only — zero external AI transmission.
 */
export function extractMemoCandidates({ text = "", memoId = null, sourceAccessApproved = false, kstDate = isoToKstDate() }) {
  const refuse = (code, message) => ({ ok: false, code, message, external_ai_sent: false, auto_mutated: false, candidates: [] });
  if (sourceAccessApproved !== true) return refuse("SOURCE_ACCESS_NOT_APPROVED", "직접 고른 글에서만 찾을 수 있어요.");
  const raw = String(text ?? "");
  if (hasProactiveSecret(raw)) {
    return refuse("SECRET_CONTENT_BLOCKED", "비밀번호나 계좌, 카드 번호 같은 글이 있어서 찾지 않았어요.");
  }
  const ref = /^memo_[A-Za-z0-9_-]{3,40}$/.test(memoId || "") ? memoId : "memo";
  const candidates = [];
  const seen = new Set();
  const add = (sentence, always) => {
    const s = sentence.trim();
    if (candidates.length >= MEMO_MAX || s.length < 2 || (!always && (s.length < 4 || !MEMO_CUE_REGEX.test(s)))) return;
    const { date, needsConfirmation } = memoDate(s, kstDate);
    const time = memoTime(s);
    const title = memoTitle(s);
    const key = [title, date, time].join("|");
    if (!title || seen.has(key)) return;
    seen.add(key);
    candidates.push({
      candidate_type: time && MEMO_PLAN_REGEX.test(s) ? "schedule_candidate" : "task_candidate",
      source_kind: "memo",
      source_ref_id: needsConfirmation ? `${ref}#confirm_date` : ref,
      title,
      due_date_kst: date,
      due_time_kst: time,
      review_status: "pending"
    });
  };
  for (const line of raw.split("\n")) {
    if (/^\s*(?:#{1,6}\s|[-*]\s+\[[xX]\])/.test(line)) continue;
    const box = /^\s*[-*]\s+\[ \]\s*/;
    const plain = line
      .replace(box, "")
      .replace(/^\s*(?:[-*>]|\d+\.)\s+/, "")
      .replace(/\[\[[^\]]*\]\]/g, " ")
      .replace(/\*\*|`/g, "");
    if (box.test(line)) add(plain, true);
    else for (const s of plain.split(/[!?]+|\.(?!\d)|(?<=(?<![필중주])요)\s+|(?<=[니했한된었았겠있없]다)\s+/)) add(s, false);
  }
  return { ok: true, code: "EXTRACTED_TO_PENDING", external_ai_sent: false, auto_mutated: false, candidates };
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
    const chunkMeta = parseKoreanDateHintWithMeta(chunk, kstDate);
    const subjMeta = chunkMeta.date ? { date: null, needsConfirmation: false } : parseKoreanDateHintWithMeta(subject, kstDate);
    const dueDate = chunkMeta.date || subjMeta.date;
    const needsConf = Boolean(chunkMeta.date ? chunkMeta.needsConfirmation : subjMeta.needsConfirmation);
    const dueTime = parseKoreanTimeHint(chunk) || parseKoreanTimeHint(subject);
    const candidateType = SCHEDULE_CUE_REGEX.test(chunk) && (dueDate || dueTime) ? "schedule_candidate" : "task_candidate";
    const title = sanitizeCandidateTitle(chunk, 90);
    if (!title || seen.has(title)) continue;
    seen.add(title);

    const baseRef = email.message_id ? String(email.message_id).slice(0, 48) : "email";
    candidates.push({
      candidate_type: candidateType,
      source_kind: "email_readonly",
      source_ref_id: needsConf ? `${baseRef}#confirm_date` : (email.message_id ? String(email.message_id).slice(0, 64) : null),
      sender_label: email.sender_domain ? sanitizeCandidateTitle(email.sender_domain, 40) : null,
      title,
      due_date_kst: dueDate,
      due_time_kst: dueTime,
      date_needs_confirmation: needsConf,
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

/**
 * Friendly Korean diagnostic mapper for Feature C (zero personal body text).
 */
export function mapProactiveReasonToKorean({ decision = "", reasonCode = "", status = "" } = {}) {
  const st = String(status || "").toLowerCase();
  const rc = String(reasonCode || "").toUpperCase();
  const dec = String(decision || "").toLowerCase();

  if (st === "snoozed" || rc === "USER_SNOOZED") return "내가 연기함";
  if (st === "dismissed" || rc === "USER_DISMISSED") return "내가 해제함";
  if (st === "failed" || rc === "TELEGRAM_SEND_FAILED" || rc === "CHANNEL_SEND_FAILED" || rc === "TELEGRAM_SEND_BLOCKED") {
    return "전송 실패";
  }
  if (dec === "suppressed_dnd" || rc === "DND_WINDOW_ACTIVE") return "방해 금지 시간";
  if (dec === "suppressed_budget" || rc === "DAILY_NON_ESSENTIAL_BUDGET_EXHAUSTED") return "오늘 안내 한도 도달";
  if (dec === "suppressed_paused" || rc === "PROACTIVE_PAUSED_BY_OWNER") return "오늘 알림 일시중지됨";
  if (dec === "suppressed_muted" || rc === "EVENT_TYPE_MUTED") return "알림 유형 꺼짐";
  if (dec === "suppressed_channel" || rc === "CHANNEL_DISABLED") return "발송 채널 꺼짐";
  if (dec === "suppressed_duplicate" || rc === "DUPLICATE_EVENT_DEDUPED") return "중복 방지(이미 처리됨)";
  if (st === "sent" || rc === "DELIVERED") return "발송됨";
  if (st === "pending" || rc === "PENDING_WAIT") return "발송 대기";
  if (dec === "allow") return st === "active" ? "발송됨" : "발송 대기";
  return rc || "기록됨";
}

function isoToKstDisplay(isoStr) {
  const ms = Date.parse(String(isoStr || ""));
  if (!Number.isFinite(ms)) return null;
  const kst = new Date(ms + 9 * 3600 * 1000).toISOString();
  return `${kst.slice(0, 10)} ${kst.slice(11, 16)} KST`;
}

/**
 * Item 1 & Feature C:
 * Computes due scheduled slots (5-min Cron compatible, e.g. 06:32 caught by 06:35 tick,
 * snoozed slots firing at snoozed_until, dismissed slots never firing) AND builds
 * sanitized delivery diagnostics (zero personal notification bodies or transcripts).
 */
export function computeScheduledProactivePlan({
  prefs = {},
  recentEvents = [],
  nowMs = Date.now(),
  catchupWindowMinutes = 20
} = {}) {
  const nowIso = new Date(nowMs).toISOString();
  const kstDate = isoToKstDate(nowIso);
  const nowKstMin = isoToKstMinutes(nowIso);
  const tomorrowKstDate = new Date(Date.parse(`${kstDate}T00:00:00Z`) + 86400 * 1000).toISOString().slice(0, 10);

  const morningHhmm = prefs.morning_time_kst || "06:30";
  const eveningHhmm = prefs.evening_time_kst || "21:30";
  const morningMin = hhmmToMinutes(morningHhmm, 390);
  const eveningMin = hhmmToMinutes(eveningHhmm, 1290);

  const slots = [
    {
      slot: "morning",
      event_type: "scheduled_morning",
      target_hhmm: morningHhmm,
      target_min: morningMin,
      dedup_key: `${kstDate}:scheduled_morning`,
      title: "정시 아침 시작 안내"
    },
    {
      slot: "evening",
      event_type: "scheduled_evening",
      target_hhmm: eveningHhmm,
      target_min: eveningMin,
      dedup_key: `${kstDate}:scheduled_evening`,
      title: "정시 저녁 마무리 안내"
    }
  ];

  const eventsList = Array.isArray(recentEvents) ? recentEvents : [];
  const byDedup = new Map();
  for (const ev of eventsList) {
    if (ev && ev.dedup_key && !byDedup.has(ev.dedup_key)) {
      byDedup.set(ev.dedup_key, ev);
    }
  }

  const dueSlots = [];
  const nextScheduled = {};

  for (const s of slots) {
    const existing = byDedup.get(s.dedup_key) || null;
    const st = existing ? String(existing.status || "").toLowerCase() : null;

    if (existing && st === "dismissed") {
      // Dismissed today -> never fire today; next is tomorrow
      nextScheduled[s.slot] = `${tomorrowKstDate} ${s.target_hhmm} KST`;
      continue;
    }

    if (existing && (st === "sent" || (existing.decision === "allow" && st === "active") || st === "failed")) {
      // Already delivered (or failed single-shot) today -> next is tomorrow
      nextScheduled[s.slot] = `${tomorrowKstDate} ${s.target_hhmm} KST`;
      continue;
    }

    if (existing && st === "snoozed" && existing.snoozed_until) {
      const snoozeMs = Date.parse(existing.snoozed_until);
      if (Number.isFinite(snoozeMs)) {
        if (nowMs >= snoozeMs) {
          dueSlots.push({ ...s, existing, trigger_reason: "snooze_due" });
          nextScheduled[s.slot] = isoToKstDisplay(existing.snoozed_until);
        } else {
          nextScheduled[s.slot] = isoToKstDisplay(existing.snoozed_until);
        }
        continue;
      }
    }

    // If previously suppressed today (e.g. DND or budget), only re-evaluate if not already recorded as terminal skip for this exact minute/window
    const inCatchupWindow = nowKstMin >= s.target_min && nowKstMin < s.target_min + catchupWindowMinutes;
    if (inCatchupWindow && !existing) {
      dueSlots.push({ ...s, existing: null, trigger_reason: "scheduled_window" });
      nextScheduled[s.slot] = `${kstDate} ${s.target_hhmm} KST`;
    } else if (nowKstMin < s.target_min) {
      nextScheduled[s.slot] = `${kstDate} ${s.target_hhmm} KST`;
    } else {
      nextScheduled[s.slot] = `${tomorrowKstDate} ${s.target_hhmm} KST`;
    }
  }

  // Sanitized diagnostics (strictly excludes personal bodies & consultation text)
  const sorted = [...eventsList].sort((a, b) =>
    String(b.updated_at || b.created_at || "").localeCompare(String(a.updated_at || a.created_at || ""))
  );

  let lastDelivery = null;
  let lastSkipped = null;
  const recentDiagnostics = [];

  for (const ev of sorted.slice(0, 15)) {
    const st = String(ev.status || "").toLowerCase();
    const dec = String(ev.decision || "").toLowerCase();
    const rc = String(ev.reason_code || "");
    const labelKo = mapProactiveReasonToKorean({ decision: dec, reasonCode: rc, status: st });
    const tsKst = isoToKstDisplay(ev.updated_at || ev.created_at) || `${ev.kst_date || kstDate} KST`;

    const diag = {
      id: ev.id,
      ts_kst: tsKst,
      event_type: ev.event_type,
      channel: ev.channel || "web",
      status: st,
      decision: dec,
      reason_code: rc,
      label_ko: labelKo
    };
    if (recentDiagnostics.length < 10) recentDiagnostics.push(diag);

    if (!lastDelivery && (st === "sent" || (dec === "allow" && st === "active") || st === "failed")) {
      lastDelivery = diag;
    }
    if (
      !lastSkipped &&
      (dec.startsWith("suppressed_") || st === "snoozed" || st === "dismissed" || st === "failed" || st === "skipped")
    ) {
      lastSkipped = diag;
    }
  }

  return {
    kst_date: kstDate,
    now_kst_hhmm: minutesToHhmm(nowKstMin),
    due_slots: dueSlots,
    delivery_status: {
      has_records: sorted.length > 0,
      empty_message_ko: sorted.length === 0 ? "아직 발송 기록이 없어요" : null,
      next_scheduled: {
        morning_kst: nextScheduled.morning,
        evening_kst: nextScheduled.evening
      },
      last_delivery: lastDelivery,
      last_skipped: lastSkipped,
      recent_diagnostics: recentDiagnostics
    }
  };
}
