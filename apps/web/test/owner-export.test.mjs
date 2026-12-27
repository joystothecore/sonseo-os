import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import fs from "node:fs";
import { createHash } from "node:crypto";

const src = fs.readFileSync(new URL("../public/app-status.js", import.meta.url), "utf8");
const start = src.indexOf('$("btnDownloadBackup")');
const handler = src.slice(start, src.indexOf("\n}\n", start));
const data = Object.fromEntries("sessions messages memos goals recovery_tasks recovery_sessions timer_sessions shared_profiles context_packages notifications proactive_prefs daily_cycles daily_core_tasks daily_reviews proactive_events proactive_candidates".split(" ").map(t => [t, []]));
const digest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const file = { ok: true, schema_version: "sonseo-os-backup-v2", storage: "cloudflare_d1",
  data, checksum_sha256: digest(data), counts: Object.fromEntries(Object.keys(data).map(t => [t, 0])) };
file.envelope_sha256 = digest(file);

async function run(connected, response) {
  let click, filename, blobs = 0, downloads = 0, timeout;
  const alerts = [];
  vm.runInNewContext(handler, {
    $: () => ({ addEventListener: (_, fn) => { click = fn; } }),
    state: { liveConnected: connected }, crypto, TextEncoder,
    apiFetch: async (_, opts) => {
      timeout = opts?.timeoutMs;
      if (response instanceof Error) throw response;
      return response;
    },
    Blob: class { constructor() { blobs++; } },
    URL: { createObjectURL: () => "local", revokeObjectURL() {} },
    getTodayKstString: () => "2026-12-23",
    document: { createElement: () => ({ click() { downloads++; filename = this.download; } }) },
    showToast: msg => alerts.push(msg)
  });
  await click();
  return { filename, blobs, downloads, alerts, timeout };
}

test("offline, HTTP errors, timeout and malformed exports never create a file or report success", async () => {
  const malformed = [
    null, {}, { ...file, envelope_sha256: "bad" },
    ...[{ ok: false }, { schema_version: "v1" }, { storage: "in_memory" },
      { data: {}, checksum_sha256: digest({}) }, { counts: {} },
      { counts: { ...file.counts, goals: 1 } }, { checksum_sha256: "0".repeat(64) }]
      .map(change => {
        const { envelope_sha256, ...snapshot } = { ...file, ...change };
        return { ...snapshot, envelope_sha256: digest(snapshot) };
      })
  ];
  for (const [connected, response] of [
    [false, null], [true, { ok: false, data: file }], [true, new Error("timeout")],
    ...malformed.map(data => [true, { ok: true, data }])
  ]) {
    const result = await run(connected, response);
    assert.equal(result.blobs, 0);
    assert.equal(result.downloads, 0);
    assert.equal(result.alerts.length, 1);
    assert.match(result.alerts[0], /받지 못했어요/);
  }
});

test("verified D1 export downloads once with a 30 second request timeout", async () => {
  const result = await run(true, { ok: true, data: file });
  assert.equal(result.filename, "sonseo-os-backup-2026-12-23.json");
  assert.equal(result.timeout, 30000);
  assert.equal(result.downloads, 1);
  assert.equal(result.alerts.length, 1);
  assert.doesNotMatch(result.alerts[0], /받지 못했어요/);

  const data18 = { ...data, now_state: [], now_events: [] };
  const file18 = {
    ok: true,
    schema_version: "sonseo-os-backup-v2",
    storage: "cloudflare_d1",
    data: data18,
    checksum_sha256: digest(data18),
    counts: Object.fromEntries(Object.keys(data18).map(t => [t, 0]))
  };
  file18.envelope_sha256 = digest(file18);
  const res18 = await run(true, { ok: true, data: file18 });
  assert.equal(res18.downloads, 1);
  assert.doesNotMatch(res18.alerts[0], /받지 못했어요/);

  const data17 = { ...data, now_state: [] };
  const file17 = {
    ok: true,
    schema_version: "sonseo-os-backup-v2",
    storage: "cloudflare_d1",
    data: data17,
    checksum_sha256: digest(data17),
    counts: Object.fromEntries(Object.keys(data17).map(t => [t, 0]))
  };
  file17.envelope_sha256 = digest(file17);
  const res17 = await run(true, { ok: true, data: file17 });
  assert.equal(res17.downloads, 0);
  assert.match(res17.alerts[0], /받지 못했어요/);
});
