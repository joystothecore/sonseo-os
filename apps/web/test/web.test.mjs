import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createWebServer } from "../server.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.resolve(__dirname, "../public");

test("M4-07 PWA: serves index.html, manifest, styles, app.js with security headers and blocks path traversal", async () => {
  const server = createWebServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;

  try {
    const rIndex = await fetch(`${base}/`);
    assert.equal(rIndex.status, 200);
    assert.equal(rIndex.headers.get("x-content-type-options"), "nosniff");
    assert.equal(rIndex.headers.get("x-frame-options"), "DENY");
    const html = await rIndex.text();
    for (const tabId of ["tab-today", "tab-chat", "tab-recovery", "tab-memory", "tab-status"]) {
      assert.ok(html.includes(tabId), `Missing M0-05 tab: ${tabId}`);
    }

    const rCss = await fetch(`${base}/styles.css`);
    assert.equal(rCss.status, 200);
    const css = await rCss.text();
    assert.ok(css.includes("overflow-x: hidden"), "Must enforce zero horizontal scroll");
    assert.ok(css.includes("width: 4px"), "Must enforce 4px slim vertical scrollbar");

    const rSw = await fetch(`${base}/sw.js`);
    assert.equal(rSw.status, 200);
    const sw = await rSw.text();
    assert.ok(sw.includes('url.pathname.startsWith("/api/")'), "SW must never cache /api/* responses");

    // Path traversal blocked
    const rTrav = await fetch(`${base}/../package.json`);
    assert.equal(rTrav.status, 404);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }

  // Verify PWA client never accesses localStorage API
  for (const file of fs.readdirSync(PUBLIC_DIR).filter((f) => /^app(-[a-z-]+)?\.js$/.test(f))) {
    const appJs = fs.readFileSync(path.join(PUBLIC_DIR, file), "utf8");
    assert.equal(/\blocalStorage\s*\./.test(appJs), false, `Must never store JWT or personal data in localStorage: ${file}`);
  }
});
