# `packages/ai-adapters` — Pluggable AI Adapters

Swappable provider interface supporting:
- `deterministic` (no LLM, default for M1–M3 offline tests)
- `local_ollama` (optional PC local model)
- `openai_api` (prepaid + hard monthly budget cap, M4+ after P0 gate)
- Context Package export for official ChatGPT / Gemini apps (M5)
