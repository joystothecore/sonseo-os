// One request to Google, with a time limit and the owner's sign-in.
export async function fetchWithTimeout(fetchFn, url, init = {}, timeoutMs = 12000) {
  const controller = typeof AbortController === "function" ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    return await fetchFn(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {})
    });
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

export async function googleApiFetch(oauthClient, fetchFn, url, opts = {}) {
  const timeoutMs = opts.timeoutMs ?? 12000;
  const allowSingleAuthRetry = opts.allowSingleAuthRetry === true;

  async function attempt(forceRefresh) {
    const token = await oauthClient.getAccessToken({ forceRefresh });
    return fetchWithTimeout(
      fetchFn,
      url,
      {
        method: opts.method || "GET",
        redirect: "error",
        headers: {
          authorization: `Bearer ${token}`,
          ...(opts.body ? { "content-type": "application/json" } : {}),
          ...(opts.headers || {})
        },
        body: opts.body ? JSON.stringify(opts.body) : undefined
      },
      timeoutMs
    );
  }

  let res = await attempt(false);
  if (res.status === 401 && allowSingleAuthRetry) {
    oauthClient.invalidate();
    res = await attempt(true);
  }
  return res;
}
