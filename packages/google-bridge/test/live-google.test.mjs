import test from "node:test";
import assert from "node:assert/strict";
import {
  createGoogleOAuthClient,
  createLiveGoogleCalendarTasks,
  createLiveGoogleMemoryCore
} from "../src/index.js";

test("M4-08 P0: Google OAuth client caches token, deduplicates refresh, and fails closed on invalid_grant", async () => {
  let tokenCalls = 0;
  let nowMs = Date.UTC(2026, 3, 10, 1, 0, 0);

  const oauth = createGoogleOAuthClient({
    clientId: "syn-client-id",
    clientSecret: "syn-client-value",
    refreshToken: "syn-refresh-value",
    now: () => nowMs,
    fetchFn: async (url) => {
      assert.equal(url, "https://oauth2.googleapis.com/token");
      tokenCalls += 1;
      return new Response(JSON.stringify({ access_token: `tok_${tokenCalls}`, expires_in: 3600 }), { status: 200 });
    }
  });

  const [t1, t2] = await Promise.all([oauth.getAccessToken(), oauth.getAccessToken()]);
  assert.equal(t1, "tok_1");
  assert.equal(t2, "tok_1");
  assert.equal(tokenCalls, 1);

  const revokedOauth = createGoogleOAuthClient({
    clientId: "syn-client-id",
    clientSecret: "syn-client-value",
    refreshToken: "syn-revoked",
    fetchFn: async () => new Response(JSON.stringify({ error: "invalid_grant" }), { status: 400 })
  });

  await assert.rejects(() => revokedOauth.getAccessToken(), (err) => err.code === "GOOGLE_OAUTH_REAUTH_REQUIRED");
  assert.equal(revokedOauth.isReauthRequired(), true);
});

test("M4-01 & M4-08 P0: Live Google Memory Core filters revoked/prohibited/formula/secret rows and writes RAW", async () => {
  const appendedUrls = [];
  const oauth = { getAccessToken: async () => "syn_access_tok", invalidate() {} };

  const memory = createLiveGoogleMemoryCore({
    oauthClient: oauth,
    spreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    fetchFn: async (url, init = {}) => {
      if (init.method === "POST") {
        appendedUrls.push(url);
        return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
      }
      if (url.includes("MEMORIES")) {
        return new Response(
          JSON.stringify({
            values: [
              ["memory_id", "category", "subject", "attribute", "key", "value", "confirmation_status", "sensitivity_level", "is_revoked", "version", "entity_id", "last_verified_at", "source_label"],
              ["mem_ok_1", "project_dev", "sonseo", "stack", "sonseo.stack", "Cloudflare Workers + D1", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"],
              ["mem_revoked", "project_dev", "sonseo", "old", "sonseo.old", "revoked note", "confirmed", "non_sensitive", "TRUE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"],
              ["mem_prohib", "credentials", "sonseo", "pw", "sonseo.pw", "should never appear", "confirmed", "prohibited", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"],
              ["mem_formula", "project_dev", "sonseo", "bad", "sonseo.bad", "=IMPORTXML('http://evil','//a')", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Live Sheet"]
            ]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
    }
  });

  const res = await memory.retrieveContext({ query: "Cloudflare", maxSensitivity: "non_sensitive", targetSurface: "external_ai" });
  assert.equal(res.ok, true);
  assert.equal(res.items.length, 1);
  assert.equal(res.items[0].memory_id, "mem_ok_1");

  const candRes = await memory.createCandidate({
    category: "project_dev",
    subject: "sonseo",
    attribute: "m4_note",
    value: "Live Sheets candidate test",
    sensitivity_level: "non_sensitive"
  });
  assert.equal(candRes.ok, true);
  assert.equal(appendedUrls.length, 1);
  assert.match(appendedUrls[0], /valueInputOption=RAW/);
});

test("M4-08 P0 regression: H-1 revoke updates MEMORIES row, H-2 blocks CREDENTIALS/downgrade, H-3 enforces cap, M-2 blocks formula metadata", async () => {
  const sheetRows = [
    ["memory_id", "category", "subject", "attribute", "key", "value", "confirmation_status", "sensitivity_level", "is_revoked", "version", "entity_id", "last_verified_at", "source_label"],
    ["mem_rev_1", "project_dev", "sonseo", "item1", "sonseo.item1", "Alpha Cloudflare note", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"],
    ["mem_upper_cred", "CREDENTIALS", "sonseo", "pw", "sonseo.pw", "Alpha uppercase cred", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"],
    ["mem_fin_down", "finance", "sonseo", "bank", "sonseo.bank", "Alpha downgraded finance", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"],
    ["mem_cap_2", "project_dev", "sonseo", "item2", "sonseo.item2", "Alpha second note", "confirmed", "non_sensitive", "FALSE", "1", "", "2026-04-01T00:00:00Z", "Sheet"]
  ];
  const oauth = { getAccessToken: async () => "syn_access_tok", invalidate() {} };

  const memory = createLiveGoogleMemoryCore({
    oauthClient: oauth,
    spreadsheetId: "1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789",
    fetchFn: async (url, init = {}) => {
      if (init.method === "PUT" && decodeURIComponent(url).includes("MEMORIES!A2:M2")) {
        const body = JSON.parse(init.body);
        sheetRows[1] = body.values[0];
        return new Response(JSON.stringify({ updatedRows: 1 }), { status: 200 });
      }
      if (init.method === "POST") {
        return new Response(JSON.stringify({ updates: { updatedRows: 1 } }), { status: 200 });
      }
      if (url.includes("MEMORIES")) {
        return new Response(JSON.stringify({ values: sheetRows }), { status: 200 });
      }
      return new Response(JSON.stringify({ values: [] }), { status: 200 });
    }
  });

  // H-2 + H-3: external_ai only gets non_sensitive (finance downgraded row blocked, CREDENTIALS blocked), topK=1 enforced
  const r1 = await memory.retrieveContext({ query: "Alpha", maxSensitivity: "non_sensitive", targetSurface: "external_ai", topK: 1 });
  assert.equal(r1.ok, true);
  assert.equal(r1.items.length, 1);
  assert.equal(r1.items[0].memory_id, "mem_rev_1");

  // M-2: formula injection in reason rejected
  const badMeta = await memory.revokeMemory({ memoryId: "mem_rev_1", reason: "=CMD()", approved: true });
  assert.equal(badMeta.ok, false);
  assert.equal(badMeta.code, "INVALID_AUDIT_METADATA");

  // H-1: revoke updates MEMORIES row and excludes from subsequent retrieval
  const rev = await memory.revokeMemory({ memoryId: "mem_rev_1", reason: "owner_revoke", approved: true });
  assert.equal(rev.ok, true);
  const r2 = await memory.retrieveContext({ query: "Alpha", maxSensitivity: "non_sensitive", targetSurface: "external_ai" });
  assert.equal(r2.items.some((i) => i.memory_id === "mem_rev_1"), false);
  assert.equal(r2.items.length, 1);
  assert.equal(r2.items[0].memory_id, "mem_cap_2");
});

test("M4-03 & M4-08 P0: Live Calendar/Tasks enforces approvalId + single-shot no-retry on 5xx", async () => {
  let postCalls = 0;
  const oauth = { getAccessToken: async () => "syn_access_tok", invalidate() {} };

  const ws = createLiveGoogleCalendarTasks({
    oauthClient: oauth,
    fetchFn: async (url, init = {}) => {
      if (init.method === "POST") {
        postCalls += 1;
        return new Response(JSON.stringify({ error: "backend_error" }), { status: 503 });
      }
      if (url.includes("/calendar/v3/")) {
        return new Response(
          JSON.stringify({
            items: [{ id: "gcal_1", summary: "오전 집중", start: { dateTime: "2026-04-10T10:00:00+09:00" }, end: { dateTime: "2026-04-10T11:00:00+09:00" } }]
          }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ items: [{ id: "gtask_1", title: "테스트 할 일", status: "needsAction" }] }), { status: 200 });
    }
  });

  const events = await ws.listEventsByDate("2026-04-10");
  assert.equal(events.length, 1);
  assert.equal(events[0].start, "10:00");

  const unapproved = await ws.addApprovedEvent({ summary: "무승인 일정", idempotencyKey: "idem_1" });
  assert.equal(unapproved.ok, false);
  assert.equal(unapproved.code, "APPROVAL_REQUIRED");
  assert.equal(postCalls, 0);

  const uncertain = await ws.addApprovedEvent({
    summary: "승인 일정",
    approvalId: "appr_test_1",
    idempotencyKey: "idem_2"
  });
  assert.equal(uncertain.ok, false);
  assert.equal(uncertain.code, "PROVIDER_WRITE_UNCERTAIN_NO_RETRY");
  assert.equal(postCalls, 1, "Must NEVER auto-retry uncertain 5xx external writes");
});
