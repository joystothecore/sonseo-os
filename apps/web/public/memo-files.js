// Pictures, files and links.
import { insert, send, short, split, token, without } from "./memo-media.js";
import { face } from "./memo-model.js";
import { esc } from "./now-model.js";

export function addFiles(hub) {
  const { root, $, page, base, auth, connected, demo } = hub;

  // On their way to Drive: { key, memo, name, done }. Without a memo it is for the new one being written.
  const ups = [];
  const coming = (u) => `<div class="mup"><b>${esc(u.name)}</b><small>구글 드라이브에 올리는 중</small><span><i style="width:${u.done}%" data-up="${u.key}"></i></span></div>`;
  const drawComing = () => ($("cu").innerHTML = ups.filter((u) => !u.memo).map(coming).join(""));
  hub.below = null;
  const phone = window.SonseoPhone;
  for (const id of ["mpi", "mpf"]) {
    $(id).onchange = () => {
      const list = [...$(id).files];
      $(id).value = "";
      upload(list);
    };
  }
  // Adds one line to the new memo being written.
  function add(line) {
    const t = $("mb");
    const [old, caret] = [t.value, t.selectionStart];
    const next = insert(hub.written(), line, hub.below);
    hub.below = next.spot;
    const words = short(next.text);
    hub.held = words.names;
    t.value = words.shown;
    // The caret stays with the words it was at.
    const end = words.shown.split("\n").slice(0, next.spot.at + 1).join("\n").length;
    const to = old.slice(0, caret) === t.value.slice(0, caret) && caret < end - 1 && old.split("\n")[next.spot.at] ? caret : end;
    t.setSelectionRange(to, to);
  }
  $("mpu").onsubmit = async (e) => {
    e.preventDefault();
    const address = $("mpa").value.trim();
    if (!/^https?:\/\/[^\s<>"']+\.[^\s<>"']+$/.test(address)) return void ($("mpe").textContent = "https://로 시작하는 주소를 붙여 주세요");
    $("mp").close();
    const id = hub.open;
    if (!id) return add(address);
    if (!(await hub.finish())) return;
    hub.render();
    if (hub.get(id)) place(hub.get(id), address);
  };
  // Adds one line to a memo, whatever the memo is doing by then.
  function place(m, line) {
    if (hub.open === m.id && hub.draft?.open) {
      const t = $("nb");
      const [a, b] = [t.selectionStart, t.selectionEnd];
      hub.draft.body = hub.draft.body ? `${hub.draft.body}\n${line}` : line;
      const words = short(hub.draft.body);
      hub.draft.names = words.names;
      t.value = words.shown;
      t.setSelectionRange(a, b);
      return Promise.resolve({ ok: true });
    }
    // Only the title is being written: it is saved together with this.
    if (hub.open === m.id && hub.draft) {
      hub.draft.body = hub.draft.body ? `${hub.draft.body}\n${line}` : line;
      return hub.finish().then((ok) => (hub.render(), { ok }));
    }
    if (!hub.online()) return Promise.resolve({ ok: false });
    const old = m.content;
    const next = insert(old, line, hub.below);
    hub.below = next.spot;
    m.content = next.text;
    const sent = hub.patch(m, () => ({ content: m.content }), () => {
      if (m.content === next.text) m.content = old;
    });
    hub.render();
    if (hub.open === m.id) page.querySelectorAll("#nr > *")[Math.max(0, next.spot.at - face(m).from)]?.scrollIntoView({ block: "nearest" });
    return sent;
  }
  const WHY = {
    DRIVE_NOT_CONNECTED: "구글 드라이브가 아직 연결되지 않았어요",
    DRIVE_NOT_ALLOWED: "구글 드라이브 권한을 다시 허락해야 해요",
    DRIVE_FULL: "구글 드라이브에 남은 자리가 없어요",
    FILE_TOO_LARGE: "90MB보다 큰 파일은 올릴 수 없어요",
  };
  async function upload(list) {
    const id = hub.open;
    if (!list.length || (id && !(await hub.finish()))) return;
    if (!connected()) return void (demo() ? hub.say("연결되면 넣을 수 있어요") : hub.online());
    const redraw = () => (id ? hub.render() : drawComing());
    const mine = list.map((file) => ({ key: String(Math.random()).slice(2), memo: id, name: file.name, done: 0, file }));
    ups.push(...mine);
    redraw();
    if (id) page.querySelector(".mup")?.scrollIntoView({ block: "nearest" });
    let all = true;
    // One after another, so they stay in the order they were chosen.
    for (const u of mine) {
      const { file } = u;
      const r = file.size > 90 * 1024 * 1024
        ? { code: "FILE_TOO_LARGE" }
        : await send(`${base()}/api/memos/files?${new URLSearchParams({ name: file.name, type: file.type, size: file.size })}`, file, auth(), (part) => {
            u.done = Math.round(part * 100);
            const bar = root.querySelector(`[data-up="${u.key}"]`);
            if (bar) bar.style.width = u.done + "%";
          });
      ups.splice(ups.indexOf(u), 1);
      const m = hub.get(id);
      if (r.ok && !id) {
        add(token(file, r.id));
        redraw();
      } else if (r.ok && m) {
        const saved = await place(m, token(file, r.id));
        if (saved.ok) hub.say("구글 드라이브에 올렸어요");
      } else {
        all = false;
        redraw();
        if (!r.ok) hub.say(WHY[r.code] || `${file.name}, 올리지 못했어요. 연결을 확인하고 다시 넣어 주세요`);
      }
      // The same reason would stop the rest.
      if (WHY[r.code] && r.code !== "FILE_TOO_LARGE") {
        for (const x of mine) if (ups.includes(x)) ups.splice(ups.indexOf(x), 1);
        redraw();
        break;
      }
    }
    if (id || !hub.after || (all && ups.some((u) => !u.memo))) return;
    hub.after = false;
    $("save").textContent = "저장하기";
    // Something that did not arrive is for the owner to decide about first.
    if (all) $("save").click();
  }
  let seen = null;
  function viewFile(id) {
    const m = hub.get(hub.open);
    seen = m.content.split("\n").flatMap((l) => split(l).items).find((i) => i.id === id);
    if (!seen) return;
    $("mvh").textContent = seen.name;
    $("mv").classList.toggle("wide", seen.kind === "pic");
    // The small picture is there at once; the whole one takes its place.
    $("mvi").innerHTML = seen.kind === "pic" ? `<img src="${esc(hub.fileUrl(seen))}" style="background-image:url('${esc(hub.fileUrl(seen, "small"))}')" alt="${esc(seen.name)}">` : "";
    const large = $("mvi").firstChild;
    // A kind of picture the browser cannot draw.
    if (large) large.onerror = () => ((large.onerror = null), (large.src = hub.fileUrl(seen, "small")));
    $("mvs").href = hub.fileUrl(seen, "save");
    $("mvs").download = seen.name;
    $("mvd").href = `https://drive.google.com/file/d/${seen.id}/view`;
    $("mv").showModal();
  }
  $("mv").onclose = () => ($("mvi").textContent = "");
  $("mvx").onclick = () => {
    $("mv").close();
    const m = hub.get(hub.open);
    if (!m || !hub.online()) return;
    const old = m.content;
    const next = without(old, seen.id);
    if (!next.trim() && !m.title) return hub.say("이 메모에는 이것만 있어요. 지우려면 버리기를 눌러 주세요");
    const put = (text, before) => {
      m.content = text;
      hub.patch(m, () => ({ content: m.content }), () => m.content === text && (m.content = before));
      hub.render();
    };
    put(next, old);
    hub.say("메모에서 뺐어요", () => hub.get(m.id) && m.content === next && put(old, next));
  };

  Object.assign(hub, { coming, phone, ups, viewFile });
}
