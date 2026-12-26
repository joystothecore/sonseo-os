// Files kept with memos, in the owner's own Google Drive. The grant is `drive.file`: only files this
// app put there can be seen at all. Nothing here deletes, and an upload is never sent twice.
const API = "https://www.googleapis.com/drive/v3/files";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER = "SONSEO OS 메모";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
const PREVIEW_WIDTH = 900;

function fail(code, status) {
  return Object.assign(new Error(code), { code, status });
}

export function createDriveFiles({ oauthClient, fetchFn = (...args) => globalThis.fetch(...args) }) {
  let folder = null;

  async function call(url, init = {}) {
    let token;
    try {
      token = await oauthClient.getAccessToken();
    } catch (err) {
      throw err?.code === "GOOGLE_OAUTH_REAUTH_REQUIRED" ? fail("DRIVE_NOT_ALLOWED", 503) : fail("DRIVE_UNAVAILABLE", 502);
    }
    const res = await fetchFn(url, { ...init, headers: { ...init.headers, authorization: `Bearer ${token}` } })
      .catch(() => {
        throw fail("DRIVE_UNAVAILABLE", 502);
      });
    if (res.ok) return res;
    if (res.status === 401) oauthClient.invalidate();
    const reason = String((await res.json().catch(() => ({})))?.error?.errors?.[0]?.reason || "");
    console.error("GOOGLE_DRIVE_ERROR", res.status, reason.slice(0, 60));
    if (reason === "storageQuotaExceeded") throw fail("DRIVE_FULL", 507);
    if (res.status === 401 || /insufficientPermissions|accessNotConfigured/.test(reason)) throw fail("DRIVE_NOT_ALLOWED", 503);
    if (res.status === 404) throw fail("FILE_NOT_FOUND", 404);
    throw fail("DRIVE_UNAVAILABLE", 502);
  }
  const json = { "content-type": "application/json" };

  async function findFolder() {
    const q = `name = '${FOLDER}' and mimeType = '${FOLDER_TYPE}' and trashed = false`;
    const found = await (await call(`${API}?${new URLSearchParams({ q, fields: "files(id)", pageSize: "1", orderBy: "createdTime" })}`)).json();
    if (found.files?.[0]?.id) return found.files[0].id;
    const made = await call(`${API}?fields=id`, { method: "POST", headers: json, body: JSON.stringify({ name: FOLDER, mimeType: FOLDER_TYPE }) });
    return (await made.json()).id;
  }

  return {
    // `body` is a stream of exactly `size` bytes and is passed on without being held in memory.
    async upload({ name, type, size, body }) {
      folder ||= findFolder().catch((err) => {
        folder = null;
        throw err;
      });
      const begun = await call(`${UPLOAD}?uploadType=resumable&fields=id`, {
        method: "POST",
        headers: { ...json, "x-upload-content-type": type, "x-upload-content-length": String(size) },
        body: JSON.stringify({ name, mimeType: type, parents: [await folder] })
      }).catch((err) => {
        // The folder may have been removed since: the next upload looks again.
        folder = null;
        throw err;
      });
      const session = begun.headers.get("location") || "";
      if (!session.startsWith("https://www.googleapis.com/upload/")) throw fail("DRIVE_UNAVAILABLE", 502);
      const done = await call(session, { method: "PUT", headers: { "content-type": type }, body, duplex: "half" });
      const { id } = await done.json().catch(() => ({}));
      if (!id) throw fail("DRIVE_UNAVAILABLE", 502);
      return { id };
    },
    // `small` asks for the picture Drive makes of a file. Until there is one, it is the file itself.
    async open({ id, small }) {
      if (small) {
        const { thumbnailLink } = await (await call(`${API}/${id}?fields=thumbnailLink`)).json();
        if (thumbnailLink && new URL(thumbnailLink).hostname.endsWith(".googleusercontent.com")) {
          const res = await call(thumbnailLink.replace(/=s\d+$/, `=s${PREVIEW_WIDTH}`)).catch(() => null);
          if (res) return { res, small: true };
        }
      }
      return { res: await call(`${API}/${id}?alt=media`), small: false };
    }
  };
}
