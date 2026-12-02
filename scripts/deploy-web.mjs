#!/usr/bin/env node
/**
 * SONSEO OS — Canonical Web Pages Deploy Entrypoint & Functions Preflight Guard
 *
 * Prevents the 2026-12-02 deployment incident (b18207ec) where deploying from the
 * repository root omitted `apps/web/functions/api/[[path]].js` and caused `/api/*`
 * to return SPA HTML (HTTP 200).
 *
 * Behavior:
 * - Always anchors project root to `<repo>/apps/web` regardless of current working directory.
 * - Explicitly enforces target `sonseo-os-web`, output dir `public`, and `SONSEO_API -> sonseo-os-worker`.
 * - Runs `wrangler pages functions build` locally and verifies `/api/*` -> `api/[[path]].js:onRequest`.
 * - Default mode is LOCAL CHECK ONLY. Actual deployment requires explicit `--deploy --confirm`.
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const REPO_ROOT = path.resolve(__dirname, "..");
export const CANONICAL_WEB_DIR = path.join(REPO_ROOT, "apps", "web");
export const EXPECTED_PAGES_PROJECT = "sonseo-os-web";
export const EXPECTED_OUTPUT_DIR = "public";
export const EXPECTED_WORKER_BINDING = "SONSEO_API";
export const EXPECTED_WORKER_SERVICE = "sonseo-os-worker";
export const EXPECTED_FUNCTION_MODULE = "api/[[path]].js:onRequest";
export const EXPECTED_ROUTE_INCLUDE = "/api/*";

function stripJsonComments(raw) {
  return String(raw || "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/^\s*\/\/.*$/gm, "");
}

export function loadWranglerConfig(projectDir = CANONICAL_WEB_DIR) {
  const configPath = path.join(projectDir, "wrangler.jsonc");
  if (!fs.existsSync(configPath)) {
    return { ok: false, code: "WRANGLER_CONFIG_MISSING", message: `Missing ${configPath}`, configPath, config: null };
  }
  let config;
  try {
    config = JSON.parse(stripJsonComments(fs.readFileSync(configPath, "utf8")));
  } catch (err) {
    return {
      ok: false,
      code: "WRANGLER_CONFIG_INVALID_JSON",
      message: `Failed to parse ${configPath}: ${err?.message || "invalid JSON"}`,
      configPath,
      config: null
    };
  }

  const errors = [];
  if (config.name !== EXPECTED_PAGES_PROJECT) {
    errors.push(`Expected name="${EXPECTED_PAGES_PROJECT}", got "${config.name || ""}"`);
  }
  if (config.pages_build_output_dir !== EXPECTED_OUTPUT_DIR) {
    errors.push(`Expected pages_build_output_dir="${EXPECTED_OUTPUT_DIR}", got "${config.pages_build_output_dir || ""}"`);
  }
  const services = Array.isArray(config.services) ? config.services : [];
  const hasApiBinding = services.some(
    (s) => s && s.binding === EXPECTED_WORKER_BINDING && s.service === EXPECTED_WORKER_SERVICE
  );
  if (!hasApiBinding) {
    errors.push(`Missing service binding ${EXPECTED_WORKER_BINDING} -> ${EXPECTED_WORKER_SERVICE}`);
  }

  const publicDir = path.join(projectDir, EXPECTED_OUTPUT_DIR);
  if (!fs.existsSync(path.join(publicDir, "index.html"))) {
    errors.push(`Missing static entry ${path.join(publicDir, "index.html")}`);
  }

  if (errors.length > 0) {
    return { ok: false, code: "WRANGLER_CONFIG_MISMATCH", message: errors.join("; "), configPath, config };
  }
  return { ok: true, code: "WRANGLER_CONFIG_OK", configPath, config, publicDir };
}

export function validateGeneratedRouting({ configJson, routesJson }) {
  const errors = [];

  const include = Array.isArray(routesJson?.include) ? routesJson.include : [];
  const exclude = Array.isArray(routesJson?.exclude) ? routesJson.exclude : [];
  if (!include.includes(EXPECTED_ROUTE_INCLUDE)) {
    errors.push(`routes.json missing include "${EXPECTED_ROUTE_INCLUDE}" (got ${JSON.stringify(include)})`);
  }
  if (exclude.includes(EXPECTED_ROUTE_INCLUDE) || exclude.includes("/*")) {
    errors.push(`routes.json excludes "${EXPECTED_ROUTE_INCLUDE}" (exclude=${JSON.stringify(exclude)})`);
  }

  const routes = Array.isArray(configJson?.routes) ? configJson.routes : [];
  const apiRoute = routes.find((r) => {
    if (!r || typeof r !== "object") return false;
    const pathMatches = r.routePath === "/api/:path*" || r.mountPath === "/api";
    const mods = Array.isArray(r.module) ? r.module : typeof r.module === "string" ? [r.module] : [];
    const modMatches = mods.includes(EXPECTED_FUNCTION_MODULE);
    return pathMatches && modMatches;
  });

  if (!apiRoute) {
    errors.push(
      `config.json missing route mapping /api/:path* -> ${EXPECTED_FUNCTION_MODULE} (got ${JSON.stringify(routes)})`
    );
  }

  if (errors.length > 0) {
    return { ok: false, code: "FUNCTIONS_ROUTE_MISSING", errors };
  }
  return {
    ok: true,
    code: "FUNCTIONS_ROUTE_VERIFIED",
    routePath: apiRoute.routePath,
    mountPath: apiRoute.mountPath,
    module: apiRoute.module,
    include
  };
}

function resolveWranglerCommand() {
  const localBin = path.join(
    REPO_ROOT,
    "node_modules",
    ".bin",
    process.platform === "win32" ? "wrangler.cmd" : "wrangler"
  );
  if (fs.existsSync(localBin)) {
    return { cmd: localBin, prefixArgs: [] };
  }
  return { cmd: process.platform === "win32" ? "npx.cmd" : "npx", prefixArgs: ["wrangler"] };
}

function runCommand(cmd, args, options = {}) {
  const isWinCmd = process.platform === "win32" && /\.(cmd|bat)$/i.test(cmd);
  if (isWinCmd) {
    const quoted = [cmd, ...args].map((a) => (/[\s"&|<>^()]/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" ");
    return spawnSync("cmd.exe", ["/d", "/s", "/c", quoted], {
      encoding: "utf8",
      ...options
    });
  }
  return spawnSync(cmd, args, {
    encoding: "utf8",
    ...options
  });
}

export function runWebDeployPreflight({ projectDir = CANONICAL_WEB_DIR } = {}) {
  const resolvedProjectDir = path.resolve(projectDir);
  const configCheck = loadWranglerConfig(resolvedProjectDir);
  if (!configCheck.ok) {
    return {
      ok: false,
      code: configCheck.code,
      project_dir: resolvedProjectDir,
      message: configCheck.message
    };
  }

  const funcFile = path.join(resolvedProjectDir, "functions", "api", "[[path]].js");
  if (!fs.existsSync(funcFile)) {
    return {
      ok: false,
      code: "FUNCTIONS_FILE_MISSING",
      project_dir: resolvedProjectDir,
      message: `Missing Pages Function handler: ${funcFile}`
    };
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "sonseo-web-preflight-"));
  const outConfigPath = path.join(tmpDir, "config.json");
  const outRoutesPath = path.join(tmpDir, "routes.json");

  try {
    const { cmd, prefixArgs } = resolveWranglerCommand();
    const args = [
      ...prefixArgs,
      "pages",
      "functions",
      "build",
      "--cwd",
      resolvedProjectDir,
      "--outdir",
      tmpDir,
      "--output-config-path",
      outConfigPath,
      "--output-routes-path",
      outRoutesPath
    ];

    const res = runCommand(cmd, args, { cwd: resolvedProjectDir });
    if (res.status !== 0) {
      return {
        ok: false,
        code: "WRANGLER_FUNCTIONS_BUILD_FAILED",
        project_dir: resolvedProjectDir,
        message: (res.stderr || res.stdout || "wrangler pages functions build failed").trim().slice(0, 800)
      };
    }

    if (!fs.existsSync(outConfigPath) || !fs.existsSync(outRoutesPath)) {
      return {
        ok: false,
        code: "WRANGLER_BUILD_OUTPUT_MISSING",
        project_dir: resolvedProjectDir,
        message: "Wrangler build succeeded but did not emit config.json or routes.json"
      };
    }

    const configJson = JSON.parse(fs.readFileSync(outConfigPath, "utf8"));
    const routesJson = JSON.parse(fs.readFileSync(outRoutesPath, "utf8"));
    const routeCheck = validateGeneratedRouting({ configJson, routesJson });
    if (!routeCheck.ok) {
      return {
        ok: false,
        code: routeCheck.code,
        project_dir: resolvedProjectDir,
        message: routeCheck.errors.join("; ")
      };
    }

    return {
      ok: true,
      code: "WEB_DEPLOY_PREFLIGHT_PASS",
      project_dir: resolvedProjectDir,
      project_name: EXPECTED_PAGES_PROJECT,
      output_dir: EXPECTED_OUTPUT_DIR,
      config_path: configCheck.configPath,
      worker_binding: `${EXPECTED_WORKER_BINDING} -> ${EXPECTED_WORKER_SERVICE}`,
      route_verified: {
        include: routeCheck.include,
        routePath: routeCheck.routePath,
        module: routeCheck.module
      }
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

export function buildDeployCommandSpec({ projectDir = CANONICAL_WEB_DIR, branch = null } = {}) {
  const resolvedProjectDir = path.resolve(projectDir);
  const { cmd, prefixArgs } = resolveWranglerCommand();
  const args = [
    ...prefixArgs,
    "pages",
    "deploy",
    EXPECTED_OUTPUT_DIR,
    "--project-name",
    EXPECTED_PAGES_PROJECT
  ];
  if (branch) {
    args.push("--branch", String(branch));
  }
  return {
    cwd: resolvedProjectDir,
    cmd,
    args,
    display: `wrangler pages deploy ${EXPECTED_OUTPUT_DIR} --project-name ${EXPECTED_PAGES_PROJECT}${branch ? ` --branch ${branch}` : ""} (cwd: ${resolvedProjectDir})`
  };
}

function parseCliArgs(argv) {
  const flags = { deploy: false, confirm: false, json: false, branch: null };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--deploy") flags.deploy = true;
    else if (a === "--confirm" || a === "--yes") flags.confirm = true;
    else if (a === "--json") flags.json = true;
    else if (a === "--branch" && argv[i + 1]) {
      flags.branch = argv[i + 1];
      i += 1;
    }
  }
  return flags;
}

function main() {
  const flags = parseCliArgs(process.argv.slice(2));
  const preflight = runWebDeployPreflight({ projectDir: CANONICAL_WEB_DIR });
  const deploySpec = buildDeployCommandSpec({ projectDir: CANONICAL_WEB_DIR, branch: flags.branch });

  if (!preflight.ok) {
    if (flags.json) {
      console.error(JSON.stringify({ ok: false, mode: flags.deploy ? "deploy" : "check_only", preflight }, null, 2));
    } else {
      console.error(`[FAIL] Web deploy preflight failed (${preflight.code})`);
      console.error(`  project_dir: ${preflight.project_dir}`);
      console.error(`  reason: ${preflight.message}`);
    }
    process.exit(1);
  }

  if (!flags.deploy) {
    const output = {
      ok: true,
      mode: "check_only",
      deployed: false,
      invoked_cwd: process.cwd(),
      preflight,
      deploy_command_when_approved: "npm run deploy:web -- --deploy --confirm",
      underlying_wrangler_command: deploySpec.display
    };
    if (flags.json) {
      console.log(JSON.stringify(output, null, 2));
    } else {
      console.log(`[PASS] Web deploy preflight verified (LOCAL CHECK ONLY — not deployed)`);
      console.log(`  invoked_cwd : ${output.invoked_cwd}`);
      console.log(`  project_dir : ${preflight.project_dir}`);
      console.log(`  target      : ${preflight.project_name} (${preflight.output_dir})`);
      console.log(`  binding     : ${preflight.worker_binding}`);
      console.log(`  route       : ${preflight.route_verified.include.join(", ")} -> ${preflight.route_verified.module.join(", ")}`);
      console.log(`  next_deploy : ${output.deploy_command_when_approved}`);
    }
    return;
  }

  if (!flags.confirm) {
    console.error("[DENY] Refusing to deploy without explicit confirmation flag.");
    console.error("  Use: npm run deploy:web -- --deploy --confirm");
    process.exit(2);
  }

  console.log(`[DEPLOY] Preflight PASS. Executing: ${deploySpec.display}`);
  const deployRes = runCommand(deploySpec.cmd, deploySpec.args, {
    cwd: deploySpec.cwd,
    stdio: "inherit"
  });
  if (deployRes.status !== 0) {
    process.exit(deployRes.status || 1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main();
}
