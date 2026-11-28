# SONSEO OS — Stage 1 Technical Architecture

## 4-Layer Architecture

1. **Interface Layer (`apps/web` & Telegram Bot)**
   - **Web App (Cloudflare Pages PWA)**: Mobile-first UI for Morning Briefing, Quick Capture, Schedule/Tasks, Memory Review, and Recovery.
   - **Telegram Bot**: Real-time proactive notifications and fast one-line capture synchronized with the same backend.
2. **Backend & Guardrail Layer (`apps/worker`)**
   - **Cloudflare Worker + D1**: Single real-time source of operational state, webhook ingestion, authentication checks, approval workflow, and idempotency/duplicate protection.
3. **Core & Storage Layer (`packages/core`, `packages/google-bridge`)**
   - Deterministic life-support engine that works **100% independently without LLM calls**.
   - Connects to Cloudflare D1 for operational state and Google Workspace (Memory Core Sheets, Calendar, Tasks) behind explicit owner approval and least-privilege boundaries.
4. **Pluggable AI Adapter Layer (`packages/ai-adapters`)**
   - Tier 1: Deterministic code (`₩0`, no model call)
   - Tier 2: Optional local AI (e.g., Ollama on PC) + budget-capped cloud API (OpenAI API prepaid credits, auto-reload OFF, monthly hard limit)
   - Tier 3: Official ChatGPT / Gemini apps via approved minimal Context Packages (M5)
   - Free Gemini API is permanently blocked for personal data.
