-- SONSEO OS Stage 1 M3-09/M3-10 Migration (0008): Recovery Dialogue Sessions & Optional Feedback
-- Stores ONLY operational recovery session state and reference IDs (zero memory body duplication).

CREATE TABLE IF NOT EXISTS recovery_sessions (
  id TEXT PRIMARY KEY,
  owner_id TEXT NOT NULL,
  stall_type TEXT NOT NULL CHECK (stall_type IN (
    'lost_purpose', 'confidence_drop', 'overwhelmed',
    'execution_barrier', 'low_energy', 'other'
  )),
  user_input TEXT NOT NULL DEFAULT '',
  energy_mode TEXT NOT NULL DEFAULT 'normal' CHECK (energy_mode IN ('normal', 'low', 'recovery')),
  linked_goal_id TEXT,
  referenced_memory_ids_json TEXT NOT NULL DEFAULT '[]',
  response_mode TEXT NOT NULL DEFAULT 'deterministic_fallback' CHECK (response_mode IN ('cloud_ai', 'deterministic_fallback', 'safety_first')),
  ai_provider TEXT NOT NULL DEFAULT 'deterministic',
  guidance_text TEXT NOT NULL DEFAULT '',
  chosen_action_type TEXT NOT NULL DEFAULT 'none' CHECK (chosen_action_type IN (
    'none', 'tiny_step', 'reduce_scope', 'rest', 'reschedule_candidate', 'save_checkpoint'
  )),
  chosen_action_text TEXT NOT NULL DEFAULT '',
  used_timer INTEGER NOT NULL DEFAULT 0,
  feedback TEXT CHECK (feedback IS NULL OR feedback IN ('helpful', 'not_helpful', 'later')),
  feedback_note TEXT NOT NULL DEFAULT '',
  feedback_candidate_id TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_recovery_sessions_owner_created
  ON recovery_sessions (owner_id, created_at DESC);
