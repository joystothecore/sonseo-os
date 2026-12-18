# 2026-12-19 — Personal OAuth cutover verification pending

- Owner reports new Personal OAuth client, Calendar/Tasks/Sheets API enablement, refresh grant, local Google refresh preflight PASS and Wrangler bulk update PASS. Actual deployment status and traffic independently unverified.
- 03:39 KST app screenshot still shows GOOGLE_OAUTH_REAUTH_REQUIRED and MEMORY_LIST_FALLBACK. Do not declare restored or redo token rotation without evidence.
- Reviewed main: `apps/web/wrangler.jsonc` binds SONSEO_API to `sonseo-os-worker`; proxy passes /api requests to binding. PWA service worker excludes /api/ and navigation from cache. Worker runtime reconstructs OAuth client when any credential changes; refresh client latches reauthRequired after failed refresh for that instance.
- Next read-only checks: production deployment history/traffic, browser fresh navigation and filtered Worker logs. Determine if requests reach the expected active version and whether fresh token endpoint errors or API permission errors occur. Preserve all secrets/DB/Access and do not redeploy speculatively. No secret values or personal data captured.
