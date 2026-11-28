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
# Scan workspace for accidentally staged secrets or forbidden files
npm run scan:secrets
```

## Current Status

- **Stage**: `STAGE 1 · M0` (Repository foundation initialized)
- **Progress**: Product implementation starting cleanly from M0 after architecture decisions (`DEC-01`, `DEC-02`).
