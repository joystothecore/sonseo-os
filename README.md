# SONSEO OS

**Personal Assistant · Second Brain · Personal Operating System**

SONSEO OS is an owner-controlled personal operating system designed to support daily life management, executive function assistance (**Morning Briefing**, **Quick Capture**, **Recovery**), and independent personal memory (**Memory Core**) without locking the user into a single AI provider.

## Core Design Principles

1. **AI-Independent Core**: Schedule, tasks, goals, memos, and approved memory lookup work deterministically even when AI is offline or over budget.
2. **Real-Time Dual Interface**:
   - **Web App (Cloudflare Pages PWA)** — Structured daily dashboard, briefing, review, and recovery view.
   - **Telegram Bot** — Real-time proactive notifications and quick one-line capture synced to the same Cloudflare Worker + D1 backend.
3. **Pluggable AI Adapters**: Clean separation between deterministic logic (`₩0`), optional local AI, budget-capped cloud API (OpenAI API with prepaid credits + hard limit), and official ChatGPT/Gemini app handoff via approved Context Packages.
4. **Strict Public-Repo Security Boundary**: This public repository contains **source code, tests, and non-sensitive documentation only**. Personal data, memories, credentials, tokens, and live spreadsheet IDs are strictly isolated outside Git.

## Repository Layout

```text
sonseo-os/
├── apps/
│   ├── web/              # Cloudflare Pages mobile-first PWA (UI)
│   └── worker/           # Cloudflare Worker + D1 API & Telegram webhook hub
├── packages/
│   ├── core/             # Deterministic life-support logic (no LLM required)
│   ├── ai-adapters/      # Pluggable LLM adapter interface
│   └── google-bridge/    # Google Memory Core / Calendar / Tasks contracts
├── docs/
│   └── ARCHITECTURE.md   # Technical architecture overview
├── workspace-template/   # Empty folder template for personal Drive/Obsidian workspace (no private data)
├── scripts/
│   └── scan-secrets.mjs  # Pre-commit secret & PII safety scanner
└── .env.example          # Safe environment variable template
```

## Quick Commands

```bash
# Install workspace dependencies (including local Wrangler CLI)
npm install

# Run all unit, integration, and P0 security tests (synthetic data only)
npm test

# Run P0 security guardrail tests only
npm run test:p0

# Apply local Cloudflare D1 schema migrations (isolated dev DB)
npm run db:migrate:local

# Start isolated local Worker dev server (http://localhost:8787)
npm run dev:worker

# Scan workspace for accidentally staged secrets or forbidden files
npm run scan:secrets
```

## Current Status

- **Stage**: `STAGE 1 · M3` (Personalization, execution support, and Memory Core selective import/review/update/revoke verified with synthetic data)
- **Completed Gates**: `M0 (6/6)` · `M1 (5/5)` · `M2 (7/7)` (`18/48 = 37.5%`)
- **Implemented in M3 (`M3-01` ~ `M3-07`)**:
  - `M3-01`: Goals CRUD (title, horizon, reason, importance, done criteria) + deterministic chat recall
  - `M3-02`: Date-aware daily briefing combining schedule, prioritized tasks, active goals, and paused recovery
  - `M3-03`: Task prioritization, 5-minute tiny-step breakdown, interruption checkpoint saving, and non-judgmental recovery outcome learning
  - `M3-04` & `M3-05`: Selective `V10.4.2-B` import from ChatGPT/Gemini exports preserving source, timestamps, version, and sensitivity level
  - `M3-06`: Candidate approve/reject with duplicate merging and explicit conflict resolution (`keep_existing` / `replace_with_candidate`)
  - `M3-07`: Approval-gated memory correction (`PRIVATE_VERSIONS` snapshot + optimistic version lock) and revocation (immediate search exclusion)
