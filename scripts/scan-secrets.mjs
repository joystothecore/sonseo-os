#!/usr/bin/env node
/**
 * SONSEO OS P0 Secret & Forbidden-File Scanner (Zero Dependencies)
 * Scans repository files (excluding .git and node_modules) before commit/push.
 */
import fs from "node:fs";
import path from "node:path";

const ROOT = process.cwd();
const IGNORED_DIRS = new Set([".git", "node_modules", ".wrangler", "dist", "build"]);

const FORBIDDEN_FILENAMES = [
  /^\.env($|\.(?!example$).*)/i,
  /^\.dev\.vars/i,
  /\.(pem|key|p12|pfx|dpapi|gsheet|gdoc|zip)$/i
];

const SECRET_PATTERNS = [
  { name: "OpenAI API Key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/g },
  { name: "Google API Key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { name: "GitHub Token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}\b/g },
  { name: "Telegram Bot Token", regex: /\b\d{8,10}:[A-Za-z0-9_-]{35}\b/g },
  { name: "Private Key Block", regex: /-----BEGIN [A-Z ]*PRIVATE KEY-----/g },
  { name: "Google Doc/Sheet Live URL", regex: /https:\/\/docs\.google\.com\/(?:spreadsheets|document)\/d\/[A-Za-z0-9_-]{20,}/g }
];

const findings = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    const rel = path.relative(ROOT, full).replace(/\\/g, "/");

    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) continue;
      if (entry.name === ".dpapi-store" || entry.name === ".test-state") {
        findings.push({ file: rel, rule: "Forbidden Secret Directory" });
        continue;
      }
      walk(full);
      continue;
    }

    for (const fnRegex of FORBIDDEN_FILENAMES) {
      if (fnRegex.test(entry.name)) {
        findings.push({ file: rel, rule: `Forbidden Filename (${entry.name})` });
      }
    }

    // Skip scanning this scanner script's own regex definitions
    if (rel === "scripts/scan-secrets.mjs") continue;

    let content;
    try {
      content = fs.readFileSync(full, "utf8");
    } catch {
      continue;
    }

    const lines = content.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      for (const pat of SECRET_PATTERNS) {
        pat.regex.lastIndex = 0;
        if (pat.regex.test(line)) {
          findings.push({ file: `${rel}:${i + 1}`, rule: pat.name });
        }
      }
    }
  }
}

walk(ROOT);

if (findings.length > 0) {
  console.error(`[FAIL] Secret/PII scan found ${findings.length} issue(s):`);
  for (const f of findings) {
    console.error(`  - ${f.file} :: ${f.rule}`);
  }
  process.exit(1);
}

console.log("[PASS] Secret/PII scan passed (0 issues found).");
