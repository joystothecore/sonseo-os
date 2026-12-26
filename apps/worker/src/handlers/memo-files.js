import { SECURITY_HEADERS, jsonResponse } from "../security.js";

// Cloudflare takes 100 MB at most in one request.
const MAX_BYTES = 90 * 1024 * 1024;
const MONTH = 30 * 86_400;
const TYPE = /^[a-z0-9][a-z0-9.+-]*\/[a-z0-9][a-z0-9.+-]*$/;
// Only plain pictures are shown on our own address. Anything else could run as a page there.
const SHOWN = /^image\/(png|jpeg|webp|gif)$/;
const fileName = (s) => String(s || "").replace(/[\u0000-\u001f\u007f/\\]+/g, " ").trim().slice(0, 120);

// Passed on as a stream; the length is what the page said, and Cloudflare stops when it differs.
function exactly(body, size) {
  if (typeof FixedLengthStream !== "function") return body;
  const { readable, writable } = new FixedLengthStream(size);
  body.pipeTo(writable).catch(() => {});
  return readable;
}

export async function handleMemoUpload({ method, request, url, requestId, drive }) {
  const fail = (status, code) => jsonResponse({ ok: false, code, request_id: requestId }, { status, requestId });
  if (method !== "POST") return fail(405, "METHOD_NOT_ALLOWED");
  if (!drive) return fail(503, "DRIVE_NOT_CONNECTED");
  // Not a type a form on another site can send.
  if (request.headers.get("content-type") !== "application/octet-stream") return fail(415, "INVALID_FILE");
  const name = fileName(url.searchParams.get("name"));
  const asked = String(url.searchParams.get("type") || "").toLowerCase();
  const size = Number(url.searchParams.get("size"));
  if (!name || !Number.isInteger(size) || size < 1 || !request.body) return fail(400, "INVALID_FILE");
  if (size > MAX_BYTES) return fail(413, "FILE_TOO_LARGE");
  try {
    const { id } = await drive.upload({ name, type: TYPE.test(asked) ? asked : "application/octet-stream", size, body: exactly(request.body, size) });
    return jsonResponse({ ok: true, id, request_id: requestId }, { status: 201, requestId });
  } catch (err) {
    return fail(err?.status || 502, err?.code || "DRIVE_UNAVAILABLE");
  }
}

export async function handleMemoFile({ method, url, requestId, drive, fileId }) {
  const fail = (status, code) => jsonResponse({ ok: false, code, request_id: requestId }, { status, requestId });
  if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED");
  if (!drive) return fail(503, "DRIVE_NOT_CONNECTED");
  const save = url.searchParams.get("save") === "1";
  try {
    const { res, small } = await drive.open({ id: fileId, small: !save && url.searchParams.get("small") === "1" });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const shown = !save && SHOWN.test(type);
    const name = fileName(url.searchParams.get("name")) || "file";
    const length = res.headers.get("content-length");
    return new Response(res.body, {
      headers: {
        ...SECURITY_HEADERS,
        "content-type": shown || save && TYPE.test(type) ? type : "application/octet-stream",
        "content-disposition": shown ? "inline" : `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/g, (c) => "%" + c.charCodeAt(0).toString(16))}`,
        "content-security-policy": "default-src 'none'; sandbox",
        // A stand-in for a picture Drive has not made yet is not kept.
        "cache-control": save || (url.searchParams.get("small") === "1" && !small) ? "no-store" : `private, max-age=${MONTH}`,
        ...(length && !res.headers.get("content-encoding") && { "content-length": length }),
        "x-request-id": requestId
      }
    });
  } catch (err) {
    return fail(err?.status || 502, err?.code || "DRIVE_UNAVAILABLE");
  }
}

// ---- What a link shows before it is opened. For these sites the address is built here from a checked id ----
const SITES = {
  yt: { id: /^[A-Za-z0-9_-]{11}$/, ask: (id) => `https://www.youtube.com/oembed?format=json&url=${encodeURIComponent("https://www.youtube.com/watch?v=" + id)}`, keep: 7 },
  x: { id: /^[A-Za-z0-9_]{1,20}\/\d{1,25}$/, ask: (id) => `https://publish.x.com/oembed?omit_script=1&dnt=true&url=${encodeURIComponent("https://x.com/" + id.replace("/", "/status/"))}`, keep: 7 },
  // Its picture has an address that stops working after a while.
  tt: { id: /^[A-Za-z0-9_.]{1,40}\/\d{1,25}$/, ask: (id) => `https://www.tiktok.com/oembed?url=${encodeURIComponent("https://www.tiktok.com/@" + id.replace("/", "/video/"))}`, keep: 0.2 }
};
const NAMED = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", mdash: "—", hellip: "…" };
const decode = (s) =>
  s.replace(/&(?:#(\d{1,7})|#x([0-9a-f]{1,6})|([a-z]+));/gi, (all, d, h, n) => {
    if (n) return NAMED[n.toLowerCase()] ?? all;
    const code = d ? Number(d) : parseInt(h, 16);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
  });
// The words of a post, out of the little page that X answers with.
function words(html) {
  const p = String(html || "").match(/<p\b[^>]*>([\s\S]*?)<\/p>/i)?.[1] || "";
  return decode(p.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]*>/g, "")).replace(/\s*pic\.(?:twitter|x)\.com\/\w+\s*$/, "").trim();
}
const line = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);

// ---- Any other page: what it says about itself in its head ----
const MAX_PAGE = 512 * 1024;
const LOGIN = /^\/(?:accounts\/)?log-?in\b/i;
// A public web address, and never a machine named by its number or on a private name.
export function webPage(address, base) {
  let u;
  try {
    u = new URL(address, base);
  } catch {
    return null;
  }
  if (u.protocol === "http:") u.protocol = "https:";
  const host = u.hostname.replace(/\.$/, "");
  if (u.protocol !== "https:" || u.port || u.username || u.password) return null;
  if (!/^(?:[a-z0-9_-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/i.test(host) || /\.(?:local|localhost|internal|intranet|lan|home|corp|arpa)$/i.test(host)) return null;
  u.hash = "";
  return u;
}
// Reads until the head ends, so a long page is not read whole.
async function headOf(res) {
  const reader = res.body?.getReader();
  if (!reader) return "";
  const latin = new TextDecoder("latin1");
  const parts = [];
  let size = 0;
  let tail = "";
  while (size < MAX_PAGE) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.length;
    const text = tail + latin.decode(value);
    if (/<\/head\s*>/i.test(text)) break;
    tail = text.slice(-12);
  }
  reader.cancel().catch(() => {});
  const all = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  // Older Korean pages are not in UTF-8 and say so in one of two places.
  const said = /charset=["']?([\w-]+)/i;
  const name = res.headers.get("content-type")?.match(said)?.[1] || latin.decode(all.subarray(0, 4096)).match(said)?.[1] || "utf-8";
  try {
    return new TextDecoder(name).decode(all);
  } catch {
    return new TextDecoder().decode(all);
  }
}
export function pageSays(html) {
  const head = html.replace(/<(script|style)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, "");
  const said = {};
  for (const [tag] of head.matchAll(/<meta\b(?:"[^"]*"|'[^']*'|[^'">])*>/gi)) {
    const get = (name) => {
      const m = tag.match(new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, "i"));
      return m ? decode(m[1] ?? m[2] ?? m[3]) : "";
    };
    const key = (get("property") || get("name")).toLowerCase();
    if (key) said[key] ||= get("content");
  }
  return {
    title: line(said["og:title"] || said["twitter:title"] || decode(head.match(/<title\b[^>]*>([\s\S]*?)<\/title/i)?.[1] || ""), 300),
    text: String(said["og:description"] || said["twitter:description"] || said.description || "").replace(/\r/g, "").replace(/[^\S\n]+/g, " ").replace(/\s*\n\s*/g, "\n").trim().slice(0, 1000),
    picture: said["og:image:secure_url"] || said["og:image"] || said["og:image:url"] || said["twitter:image"] || ""
  };
}
async function askPage(address, own, fetchFn) {
  const signal = AbortSignal.timeout(8000);
  let at = webPage(address);
  let page = at;
  for (let i = 0; i < 6; i++) {
    if (!at || at.hostname === own) return null;
    const res = await fetchFn(at.href, {
      // Each step of the way is checked like the first address.
      redirect: "manual", signal,
      headers: { accept: "text/html,application/xhtml+xml", "accept-language": "ko,en;q=0.8", "user-agent": "Mozilla/5.0 (compatible; LinkPreview/1.0)" }
    });
    if (!LOGIN.test(at.pathname)) page = at;
    if (res.status >= 300 && res.status < 400) {
      const next = res.headers.get("location");
      res.body?.cancel().catch(() => {});
      at = next && webPage(next, at);
      continue;
    }
    const none = { url: page.href, title: "", text: "", picture: "" };
    if (!res.ok || page !== at || !/^(?:text\/html|application\/xhtml)/i.test(res.headers.get("content-type") || "")) {
      res.body?.cancel().catch(() => {});
      return none;
    }
    const says = pageSays(await headOf(res));
    // These two answer with a page about themselves when they want a login.
    if (/(?:^|\.)(?:instagram|threads)\.(?:com|net)$/.test(at.hostname) && (!says.text || /log ?in|로그인/i.test(says.title))) return none;
    return { ...says, url: page.href, picture: says.picture ? webPage(says.picture, at)?.href || "" : "" };
  }
  return null;
}

export async function handleMemoPreview({ method, url, requestId, fetchFn, emergencyKillSwitch }) {
  const fail = (status, code) => jsonResponse({ ok: false, code, request_id: requestId }, { status, requestId });
  if (method !== "GET") return fail(405, "METHOD_NOT_ALLOWED");
  const kind = url.searchParams.get("kind");
  if (kind === "link") {
    const address = url.searchParams.get("id") || "";
    if (address.length > 2000 || !webPage(address)) return fail(400, "INVALID_PREVIEW");
    if (emergencyKillSwitch) return fail(503, "PREVIEW_OFF");
    try {
      const page = await askPage(address, url.hostname, fetchFn);
      if (!page) return fail(404, "PREVIEW_NONE");
      const kept = page.title || page.text;
      return new Response(JSON.stringify({ ok: true, ...page }), {
        // The picture's address can stop working after a while.
        headers: { ...SECURITY_HEADERS, "cache-control": kept ? "private, max-age=21600" : "no-store", "x-request-id": requestId }
      });
    } catch {
      return fail(502, "PREVIEW_NONE");
    }
  }
  const site = Object.hasOwn(SITES, kind ?? "") ? SITES[kind] : null;
  const id = url.searchParams.get("id") || "";
  if (!site || !site.id.test(id)) return fail(400, "INVALID_PREVIEW");
  if (emergencyKillSwitch) return fail(503, "PREVIEW_OFF");
  try {
    const res = await fetchFn(site.ask(id), { headers: { accept: "application/json" }, signal: AbortSignal.timeout(6000) });
    if (!res.ok) return fail(res.status === 404 ? 404 : 502, "PREVIEW_NONE");
    const data = await res.json();
    const picture = String(data.thumbnail_url || "");
    const body = {
      ok: true,
      title: kind === "x" ? "" : line(data.title, 300),
      author: line(data.author_name, 100),
      text: kind === "x" ? words(data.html).slice(0, 4000) : "",
      picture: kind === "tt" && /^https:\/\/[a-z0-9.-]+\.(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|ibyteimg)\.com\//i.test(picture) ? picture : ""
    };
    return new Response(JSON.stringify(body), {
      headers: { ...SECURITY_HEADERS, "cache-control": `private, max-age=${Math.round(site.keep * 86_400)}`, "x-request-id": requestId }
    });
  } catch {
    return fail(502, "PREVIEW_NONE");
  }
}
