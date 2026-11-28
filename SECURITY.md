# Security Policy & Public Repository Boundary

This repository is **public**. Every commit and its full history are visible to anyone.

## What Belongs in This Repository
- Application source code (`apps/`, `packages/`)
- Automated tests using **synthetic / dummy data only**
- Non-sensitive architecture docs and `.env.example` placeholders

## What Is Strictly Forbidden in This Repository
- API keys, OAuth client secrets, Telegram bot tokens, HMAC secrets
- `.env`, `.dev.vars`, `.dpapi-store/`, private keys (`*.pem`, `*.key`)
- Personal memories, schedules, emails, financial/health records, or private Google Drive documents
- Real production Google Sheet IDs, personal Drive URLs, or raw production logs

## Mandatory Pre-Push Safety Checks (P0)
1. Run `npm run scan:secrets` and verify **0 findings** before committing or pushing.
2. Keep GitHub **Secret scanning** and **Push protection** enabled in repository settings.
3. Never commit personal data; keep all live personal records isolated in owner-only Google Drive / encrypted local storage.
