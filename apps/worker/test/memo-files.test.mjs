import assert from "node:assert/strict";
import test from "node:test";
import { onRequest } from "../../web/functions/api/[[path]].js";
import { createWorkerApp } from "../src/app.js";
import { signDevJwtHs256 } from "../src/security.js";

const KEY = "synthetic-memo-files-key-2026-12-26";
const OWNER = "owner@sonseo.test";
const ID = "syntheticFile_0001";

// A made-up Google: it remembers what it was asked and answers as Drive does.
function setup({ env = {}, answer } = {}) {
  const seen = [];
  const fetchFn = async (url, init = {}) => {
    url = String(url);
    const call = { url, method: init.method || "GET", headers: init.headers || {}, body: init.body };
    if (init.body instanceof ReadableStream) call.body = await new Response(init.body).text();
    seen.push(call);
    const own = answer?.(call);
    if (own) return own;
    if (url.startsWith("https://oauth2.googleapis.com/")) return Response.json({ access_token: "syn", expires_in: 3600 });
    if (url.includes("/upload/") && call.method === "POST") return new Response("{}", { headers: { location: "https://www.googleapis.com/upload/drive/v3/files?upload_id=1" } });
    if (url.includes("/upload/")) return Response.json({ id: ID });
    if (url.includes("?q=")) return Response.json({ files: [] });
    if (call.method === "POST") return Response.json({ id: "folder_1" });
    if (url.includes("fields=thumbnailLink")) return Response.json({ thumbnailLink: "https://lh3.googleusercontent.com/syn=s220" });
    if (url.startsWith("https://lh3.")) return new Response("small", { headers: { "content-type": "image/jpeg" } });
    if (url.includes("alt=media")) return new Response("<script>1</script>", { headers: { "content-type": "text/html" } });
    throw new Error("unexpected " + url);
  };
  const app = createWorkerApp({ fetchFn });
  const all = { APP_ENV: "development", AUTH_MODE: "strict", OWNER_ALLOWED_EMAIL: OWNER, DEV_JWT_HS256_SECRET: KEY, EMERGENCY_KILL_SWITCH: "false",
    GOOGLE_OAUTH_CLIENT_ID: "syn-client", GOOGLE_OAUTH_CLIENT_SECRET: "syn", GOOGLE_DRIVE_REFRESH_TOKEN: "syn-drive", ...env };
  const req = async (method, path, { body, type = "application/octet-stream", signed = true } = {}) => {
    const sec = Math.floor(Date.now() / 1000);
    const token = await signDevJwtHs256({ email: OWNER, iat: sec - 60, exp: sec + 3600 }, KEY);
    return app.fetch(new Request("https://api.test/api/memos/" + path, { method, body, headers: { "content-type": type, ...(signed && { "Cf-Access-Jwt-Assertion": token }) } }), all);
  };
  return { req, seen, app, all };
}

test("a file goes into the app's own Drive folder, and the folder is made once", async () => {
  const { req, seen } = setup();
  for (let i = 0; i < 2; i++) {
    const res = await req("POST", "files?name=" + encodeURIComponent("견본 사진.jpg") + "&type=image/jpeg&size=5", { body: "bytes" });
    assert.equal(res.status, 201);
    assert.equal((await res.json()).id, ID);
  }
  const drive = seen.filter((c) => !c.url.startsWith("https://oauth2"));
  assert.equal(drive.filter((c) => c.url.includes("?q=")).length, 1);
  const begun = drive.filter((c) => c.url.includes("uploadType=resumable"));
  assert.deepEqual(JSON.parse(begun[0].body), { name: "견본 사진.jpg", mimeType: "image/jpeg", parents: ["folder_1"] });
  assert.equal(begun[0].headers["x-upload-content-length"], "5");
  assert.equal(drive.filter((c) => c.method === "PUT")[0].body, "bytes");
  assert.equal(seen.find((c) => c.url.startsWith("https://oauth2")).body.includes("syn-drive"), true);
});

test("an upload is refused before anything reaches Google", async () => {
  const { req, seen } = setup();
  assert.equal((await req("POST", "files?name=a&size=5", { body: "bytes", signed: false })).status, 401);
  // What a form on another site could send.
  assert.equal((await req("POST", "files?name=a&size=5", { body: "bytes", type: "text/plain" })).status, 415);
  assert.equal((await req("POST", "files?name=a&size=0", { body: "bytes" })).status, 400);
  assert.equal((await req("POST", "files?name=a&size=99999999999", { body: "bytes" })).status, 413);
  assert.equal(seen.length, 0);
  const off = setup({ env: { GOOGLE_DRIVE_REFRESH_TOKEN: "" } });
  assert.equal((await (await off.req("POST", "files?name=a&size=5", { body: "bytes" })).json()).code, "DRIVE_NOT_CONNECTED");
});

test("a failed upload is not tried again, and says what is wrong", async () => {
  for (const [status, reason, code] of [[403, "insufficientPermissions", "DRIVE_NOT_ALLOWED"], [403, "accessNotConfigured", "DRIVE_NOT_ALLOWED"], [403, "storageQuotaExceeded", "DRIVE_FULL"], [500, "", "DRIVE_UNAVAILABLE"]]) {
    const { req, seen } = setup({ answer: (c) => c.method === "PUT" && Response.json({ error: { errors: [{ reason }] } }, { status }) });
    const res = await req("POST", "files?name=a&size=5", { body: "bytes" });
    assert.equal((await res.json()).code, code);
    assert.equal(seen.filter((c) => c.method === "PUT").length, 1);
  }
});

test("only a picture is shown here; everything else can only be saved", async () => {
  const { req, seen } = setup();
  const small = await req("GET", `files/${ID}?small=1`);
  assert.equal(small.headers.get("content-type"), "image/jpeg");
  assert.equal(small.headers.get("content-disposition"), "inline");
  assert.match(small.headers.get("cache-control"), /^private, max-age=/);
  assert.ok(seen.some((c) => c.url === "https://lh3.googleusercontent.com/syn=s900"));
  const page = await req("GET", `files/${ID}?name=` + encodeURIComponent("견본.html"));
  assert.equal(page.headers.get("content-type"), "application/octet-stream");
  assert.match(page.headers.get("content-disposition"), /^attachment; filename\*=UTF-8''%EA/);
  assert.match(page.headers.get("content-security-policy"), /sandbox/);
  assert.equal(page.headers.get("x-content-type-options"), "nosniff");
  // Before Drive has made its picture, the file stands in and is not kept.
  const late = setup({ answer: (c) => (c.url.includes("thumbnailLink") ? Response.json({}) : c.url.includes("alt=media") ? new Response("p", { headers: { "content-type": "image/png" } }) : null) });
  const stand = await late.req("GET", `files/${ID}?small=1`);
  assert.equal(stand.headers.get("content-type"), "image/png");
  assert.equal(stand.headers.get("cache-control"), "no-store");
});

test("a link preview asks only the known sites, with a checked id", async () => {
  const x = { author_name: "견본 계정", html: '<blockquote class="twitter-tweet"><p lang="ko" dir="ltr">첫 줄 &amp; &lt;b&gt;<br>둘째 <a href="https://t.co/1">#선반</a> pic.twitter.com/abc</p>&mdash; 견본</blockquote>' };
  const { req, seen } = setup({ answer: (c) => c.url.startsWith("https://publish.x.com/") && Response.json(x) });
  const res = await req("GET", "preview?kind=x&id=" + encodeURIComponent("sample/123"));
  assert.match(res.headers.get("cache-control"), /^private, max-age=604800/);
  const data = await res.json();
  assert.equal(data.text, "첫 줄 & <b>\n둘째 #선반");
  assert.equal(data.author, "견본 계정");
  for (const q of ["kind=x&id=a/b", "kind=yt&id=short", "kind=other&id=1", "kind=constructor&id=1", "kind=yt&id=" + encodeURIComponent("https://a.test")]) {
    assert.equal((await req("GET", "preview?" + q)).status, 400);
  }
  assert.equal(seen.length, 1);
  const none = setup({ answer: () => new Response("", { status: 404 }) });
  const gone = await none.req("GET", "preview?kind=yt&id=aaaaaaaaaaa");
  assert.equal(gone.status, 404);
  assert.equal(gone.headers.get("cache-control"), "no-store");
});

test("the web address passes on throwing a memo away", async () => {
  let got;
  const env = { SONSEO_API: { fetch: async (r) => ((got = r.method), new Response("{}")) } };
  await onRequest({ request: new Request("https://web.test/api/memos/memo_1", { method: "DELETE" }), env });
  assert.equal(got, "DELETE");
});

test("a page tells its title and first words, and only public addresses are asked", async () => {
  const pages = {
    "https://www.threads.com/share/AbC": new Response("", { status: 302, headers: { location: "/@sample/post/ABCdef1?x=1" } }),
    "https://www.threads.com/@sample/post/ABCdef1?x=1": new Response(`<html><head><script>var a='<meta property="og:title" content="틀림">'</script><meta property="og:title" content="견본 (&#064;sample) on Threads"/><meta content='선반은 &quot;벽 색&quot;으로.&#10;둘째 줄 > 끝' property='og:description'><meta property="og:image" content="/a.jpg?x=1&amp;y=2"></head><body>`, { headers: { "content-type": "text/html; charset=utf-8" } }),
    "https://www.instagram.com/p/ABCdef1/": new Response("", { status: 302, headers: { location: "https://www.instagram.com/accounts/login/?next=x" } }),
    "https://www.instagram.com/accounts/login/?next=x": new Response("<title>Login</title>", { headers: { "content-type": "text/html" } }),
    "https://old.test-page.kr/": new Response(new Uint8Array([...Buffer.from('<meta charset="euc-kr"><title>'), 0xb0, 0xa1, ...Buffer.from("</title>")]), { headers: { "content-type": "text/html" } }),
    "https://sly.example.com/": new Response("", { status: 302, headers: { location: "https://169.254.169.254/" } }),
  };
  const { req, seen } = setup({ answer: (c) => pages[c.url] });
  const ask = async (address) => {
    const res = await req("GET", "preview?kind=link&id=" + encodeURIComponent(address));
    return { status: res.status, ...(await res.json()) };
  };
  const post = await ask("https://www.threads.com/share/AbC");
  assert.deepEqual([post.title, post.text, post.picture], ["견본 (@sample) on Threads", '선반은 "벽 색"으로.\n둘째 줄 > 끝', "https://www.threads.com/a.jpg?x=1&y=2"]);
  assert.equal(post.url, "https://www.threads.com/@sample/post/ABCdef1?x=1");
  const closed = await ask("https://www.instagram.com/p/ABCdef1/");
  assert.deepEqual([closed.title, closed.url], ["", "https://www.instagram.com/p/ABCdef1/"]);
  assert.equal((await ask("http://old.test-page.kr/")).title, "가");
  const before = seen.length;
  assert.equal((await ask("https://sly.example.com/")).status, 404);
  assert.equal(seen.length, before + 1);
  for (const no of ["https://127.0.0.1/", "https://[::1]/", "https://2130706433/", "https://localhost/", "https://a.internal/", "https://a.example.com:8443/", "https://me:pw@a.example.com/", "ftp://a.example.com/", "javascript:1"]) {
    assert.equal((await ask(no)).status, 400, no);
  }
  assert.equal(seen.length, before + 1);
  assert.equal((await ask("https://api.test/api/memos")).status, 404);
  assert.equal(seen.length, before + 1);
});
