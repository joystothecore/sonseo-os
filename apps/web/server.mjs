/**
 * SONSEO OS — Local Static Preview Server for apps/web PWA (127.0.0.1 only)
 */
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");
const PORT = Number(process.env.WEB_PORT || 8788);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
  ".json": "application/json; charset=utf-8"
};

export function createWebServer() {
  return http.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", `http://127.0.0.1:${PORT}`);
    const rel = reqUrl.pathname === "/" ? "/index.html" : reqUrl.pathname;
    const resolved = path.resolve(PUBLIC_DIR, `.${rel}`);
    if (!resolved.startsWith(PUBLIC_DIR) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8", "x-content-type-options": "nosniff" });
      res.end("Not Found");
      return;
    }
    const ext = path.extname(resolved);
    res.writeHead(200, {
      "content-type": MIME[ext] || "application/octet-stream",
      "x-content-type-options": "nosniff",
      "x-frame-options": "DENY",
      "referrer-policy": "no-referrer"
    });
    fs.createReadStream(resolved).pipe(res);
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const server = createWebServer();
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`SONSEO OS PWA dev server listening on http://127.0.0.1:${PORT}`);
  });
}
