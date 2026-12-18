# Google OAuth audience observation — 2026-12-19

- User screenshot: selected Google Cloud project has External audience, Testing publishing status, one test user; Publish app disabled pending Branding configuration.
- This supports the 7-day refresh token expiration hypothesis for non-basic scopes IF this project issues the production Worker Google integration token. Production OAuth client/project association not independently confirmed; OIDC-only sign-in scopes are exempt.
- Official documentation: https://support.google.com/cloud/answer/15549945 . External production removes testing expiry but widens eligible OAuth users; new Personal mode is owner-only and exempt from testing expiry, not convertible from existing External project.
- Next: confirm the project/client used for Calendar/Sheets/Tasks, inspect branding read-only, choose recovery strategy with owner approval. Never change Cloudflare Access, grant additional scopes, or disclose credentials. No operational change, cost or deployment; record only.
