// What a memo holds besides words: pictures and files in the owner's Drive, videos and posts.
// In the text a picture is `![name](drive:id "size")`, a file the same without the "!",
// and a video or post is just its web address.
import { esc } from "./now-model.js";

const TOKEN = /(!?)\[([^[\]]*)\]\(drive:([\w-]{10,120})(?: "([^"()]*)")?\)/g;
const URLS = /https?:\/\/[^\s<>"']+/g;

// Which video or post an address is. `id` is what the server asks about.
export function site(address) {
  let u;
  try {
    u = new URL(address);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(?:www|m|mobile)\./, "");
  const p = u.pathname.replace(/^\/%40/, "/@").split("/").filter(Boolean);
  const url = u.href;
  if (/^(?:youtube(?:-nocookie)?\.com|music\.youtube\.com|youtu\.be)$/.test(host)) {
    const id = host === "youtu.be" ? p[0] : /^(?:shorts|live|embed)$/.test(p[0]) ? p[1] : u.searchParams.get("v");
    if (!/^[\w-]{11}$/.test(id || "")) return null;
    const t = (u.searchParams.get("t") || u.searchParams.get("start") || "").match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/);
    const at = t ? Number(t[1] || 0) * 3600 + Number(t[2] || 0) * 60 + Number(t[3] || 0) : 0;
    return { kind: "yt", name: "유튜브", id, url, at, tall: p[0] === "shorts" };
  }
  if (/^(?:x|twitter)\.com$/.test(host) && p[1] === "status" && /^\w{1,20}$/.test(p[0]) && /^\d{1,25}$/.test(p[2] || "")) {
    return { kind: "x", name: "X", id: `${p[0]}/${p[2]}`, url };
  }
  if (host === "instagram.com") {
    // Some addresses have the account in front: /name/p/code
    const at = p.findIndex((s) => /^(?:p|reel|reels|tv)$/.test(s));
    if (at < 0 || at > 1 || !/^[\w-]{5,40}$/.test(p[at + 1] || "")) return null;
    return { kind: "ig", name: "인스타그램", id: p[at + 1], url, frame: `https://www.instagram.com/${p[at] === "p" || p[at] === "tv" ? "p" : "reel"}/${p[at + 1]}/embed/captioned/` };
  }
  if (/^threads\.(?:com|net)$/.test(host) && p[0] === "t" && /^[\w-]{5,40}$/.test(p[1] || "")) {
    return { kind: "th", name: "스레드", id: p[1], url, frame: `https://www.threads.com/t/${p[1]}/embed` };
  }
  if (/^threads\.(?:com|net)$/.test(host) && /^@[\w.]{1,40}$/.test(p[0] || "") && p[1] === "post" && /^[\w-]{5,40}$/.test(p[2] || "")) {
    return { kind: "th", name: "스레드", id: p[2], url, frame: `https://www.threads.com/${p[0]}/post/${p[2]}/embed` };
  }
  if (host === "tiktok.com" && /^@[\w.]{1,40}$/.test(p[0] || "") && p[1] === "video" && /^\d{1,25}$/.test(p[2] || "")) {
    return { kind: "tt", name: "틱톡", id: `${p[0].slice(1)}/${p[2]}`, url, frame: `https://www.tiktok.com/player/v1/${p[2]}`, tall: true };
  }
  return null;
}

const files = (line) => [...line.matchAll(TOKEN)].map(([, bang, name, id, size]) => ({ kind: bang ? "pic" : "file", name: name || (bang ? "사진" : "파일"), id, size: size || "" }));

// One line, as the words in it and the things it shows below them.
export function split(line) {
  const items = files(line);
  let words = line.replace(TOKEN, "");
  const alone = words.trim();
  words = words.replace(URLS, (address) => {
    const known = site(address);
    if (known) return items.push(known), "";
    // Any other address gets a line of its own only when nothing else is written there.
    if (address !== alone) return address;
    try {
      items.push({ kind: "link", name: new URL(address).hostname.replace(/^www\./, ""), url: new URL(address).href });
      return "";
    } catch {
      return address;
    }
  });
  return { words: items.length ? words.trimEnd() : line, items };
}
// The words of a memo without its files, for finding things to do and for titles.
export const bare = (text) => text.replace(TOKEN, (_, bang, name) => (bang ? "" : name));
export const holdsPicture = (text) => files(text).some((f) => f.kind === "pic");
// The picture a card on the board shows: the first photo or video.
export function cover(text) {
  for (const line of text.split("\n")) {
    const found = split(line).items.find((i) => i.kind === "pic" || i.kind === "yt");
    if (found) return found;
  }
  return null;
}

// ---- Writing. The long id would only be in the way, so the field shows [사진: 이름] ----
export function short(text) {
  const names = new Map();
  const shown = text.replace(TOKEN, (token, bang, name) => {
    const label = (n) => `[${bang ? "사진" : "파일"}: ${name}${n > 1 ? " " + n : ""}]`;
    let n = 1;
    while ((names.has(label(n)) && names.get(label(n)) !== token) || text.includes(label(n))) n++;
    names.set(label(n), token);
    return label(n);
  });
  return { shown, names };
}
export const long = (shown, names) => shown.replace(/\[(?:사진|파일): [^[\]]*\]/g, (label) => names.get(label) ?? label);

export function sizeText(bytes) {
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))}KB`;
  return `${(bytes / 1024 / 1024).toFixed(1).replace(/\.0$/, "")}MB`;
}
export const token = ({ name, type, size }, id) =>
  `${/^image\//.test(type) ? "!" : ""}[${name.replace(/[[\]()]/g, "").replace(/\s+/g, " ").trim().slice(0, 80)}](drive:${id} "${sizeText(size)}")`;

// Takes one file out of the text. A line that held nothing else goes with it.
export function without(text, id) {
  const lines = text.split("\n");
  const at = lines.findIndex((l) => files(l).some((f) => f.id === id));
  if (at < 0) return text;
  let done = false;
  const rest = lines[at].replace(TOKEN, (all, _b, _n, own) => (own === id && !done ? ((done = true), "") : all));
  lines.splice(at, 1, ...(rest.trim() ? [rest] : []));
  return lines.join("\n");
}
// Puts `line` below the line that was being written, or on it when that is empty. When the text has
// changed since, it goes to the end.
export function insert(text, line, spot) {
  const lines = text ? text.split("\n") : [];
  const same = spot && lines[spot.at] === spot.line;
  const empty = same && !spot.line.trim();
  const at = same ? spot.at + (empty ? 0 : 1) : lines.length;
  lines.splice(at, empty ? 1 : 0, line);
  return { text: lines.join("\n"), spot: { at, line } };
}

// ---- What is drawn. Everything from outside is escaped; nothing is asked of a site until a tap,
// except what a video or post is called ----
const FILE = '<svg viewBox="0 0 14 16" shape-rendering="crispEdges" aria-hidden="true"><path fill="#1e1030" d="M1 0h8v1h1v1h1v1h1v1h1v12H1z"/><path fill="#fff" d="M2 1h6v4h4v10H2z"/><path fill="#7438ad" d="M4 7h6v1H4zM4 9h6v1H4zM4 11h4v1H4z"/></svg>';
const PLAY = '<svg viewBox="0 0 15 15" shape-rendering="crispEdges" aria-hidden="true"><path fill="#1e1030" d="M2 0h11v2h2v11h-2v2H2v-2H0V2h2z"/><path fill="#fff" d="M5 3h2v1h2v1h2v1h1v3h-1v1H9v1H7v1H5z"/></svg>';
const out = (i, text) => `<a class="mout" href="${esc(i.url)}" target="_blank" rel="noopener noreferrer">${text}</a>`;
export const thumb = (id) => `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
const img = (src, alt) => `<img src="${esc(src)}" alt="${esc(alt)}" loading="lazy" decoding="async" draggable="false" referrerpolicy="no-referrer">`;

export function show(i, fileUrl) {
  if (i.kind === "pic") return `<button type="button" class="mpic" data-file="${esc(i.id)}" aria-label="${esc(i.name)} 크게 보기">${img(fileUrl(i, "small"), i.name)}</button>`;
  if (i.kind === "file") return `<button type="button" class="mfile" data-file="${esc(i.id)}">${FILE}<span><b>${esc(i.name)}</b><small>${esc(i.size)}</small></span></button>`;
  // What the page itself says it is about: its picture, title and first words.
  const page = (more) => `<div class="msns mpage" data-pv="${esc("link:" + i.url)}"><b data-said>${esc(i.kind === "link" ? i.name : i.name + " 게시물")}</b><q hidden></q><div class="mhere">${more}</div></div>`;
  if (i.kind === "link") return page(out(i, "링크 열기"));
  if (i.frame && i.kind !== "tt") return page(`<button type="button" class="mout" data-play="${esc(i.url)}">여기서 보기</button>${out(i, "앱에서 열기")}`);
  const key = `${i.kind}:${i.id}`;
  if (i.kind === "yt") {
    return `<div class="mcard" data-pv="${esc(key)}"><div class="mvid${i.tall ? " tall" : ""}">${img(thumb(i.id), "")}<button type="button" class="mplay" data-play="${esc(i.url)}" aria-label="재생">${PLAY}</button></div><div class="mcap"><span data-said></span>${out(i, "유튜브에서 열기")}</div></div>`;
  }
  if (i.kind === "x") return `<div class="msns" data-pv="${esc(key)}"><b data-said>X 게시물</b><q hidden></q>${out(i, "원래 글 열기")}</div>`;
  return `<div class="msns" data-pv="${esc(key)}"><b data-said>${i.name} 영상</b><div class="mhere"><button type="button" class="mout" data-play="${esc(i.url)}">여기서 보기</button>${out(i, "앱에서 열기")}</div></div>`;
}
// The player or post itself, once it was asked for.
export function frame(i) {
  const src = i.kind === "yt" ? `https://www.youtube-nocookie.com/embed/${i.id}?autoplay=1&playsinline=1&rel=0${i.at ? "&start=" + i.at : ""}` : i.frame;
  // YouTube refuses to play for a page that does not say where it is.
  return `<iframe class="mf-${i.kind}" src="${esc(src)}" title="${i.name}" referrerpolicy="strict-origin-when-cross-origin" allow="autoplay; encrypted-media; fullscreen; picture-in-picture" allowfullscreen></iframe>`;
}
// Fills in what the server found out about a video, post or page.
export function fill(card, data) {
  const kind = card.dataset.pv.split(":")[0];
  const said = card.querySelector("[data-said]");
  if (kind === "link") {
    const own = card.querySelector(".mhere a").href;
    if (data.title) said.textContent = data.title;
    const q = card.querySelector("q");
    q.textContent = data.text || "";
    q.hidden = !data.text;
    if (data.picture) {
      card.insertAdjacentHTML("afterbegin", img(data.picture, ""));
      const picture = card.firstChild;
      picture.onerror = () => picture.remove();
    }
    // A post that did not tell its words is shown by the site's own small page instead. An address
    // made for sharing says only here which post it is.
    const post = site(own)?.frame ? site(own) : site(data.url || "");
    if (!data.text && post?.frame) {
      card.querySelector(".mhere").insertAdjacentHTML("beforebegin", frame(post).replace("<iframe", "<iframe data-auto"));
      card.querySelector("[data-play]")?.remove();
    }
  } else if (kind === "x") {
    if (data.author) said.textContent = `X, ${data.author}`;
    const q = card.querySelector("q");
    q.textContent = data.text;
    q.hidden = !data.text;
  } else if (data.title || data.author) said.textContent = [data.title, data.author].filter(Boolean).join("\n");
}

// Sends one file. fetch cannot say how far it is, so this is the older way.
export function send(url, file, headers, onProgress) {
  return new Promise((resolve) => {
    const x = new XMLHttpRequest();
    x.open("POST", url);
    x.setRequestHeader("content-type", "application/octet-stream");
    for (const [k, v] of Object.entries(headers)) x.setRequestHeader(k, v);
    x.upload.onprogress = (e) => e.lengthComputable && onProgress(e.loaded / e.total);
    x.onloadend = () => {
      let data = {};
      try {
        data = JSON.parse(x.responseText);
      } catch {
        // An answer that is not ours, such as a login page.
      }
      resolve({ ok: x.status === 201 && !!data.id, id: data.id, code: data.code || "" });
    };
    x.send(file);
  });
}
