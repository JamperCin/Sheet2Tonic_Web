/* Account access transport. A trusted, bundled identity SDK must supply an
 * API access token on demand; this module never performs sign-in or stores it.
 */
(function (root) {
  "use strict";
  const POLICY = "/api/v1/access-policy";
  const PUBLIC_GET = new Set([
    POLICY, "/api/v1/healthz", "/api/v1/features", "/api/v1/openai/status",
    "/api/v1/openai/budget-policy", "/api/v1/tonic-to-sheet/recognition-status"
  ]);
  const LOOPBACK = new Set(["localhost", "127.0.0.1", "[::1]"]);
  const TOKEN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;
  const JOB = /^\/api\/v1\/jobs\/[0-9a-f]{32}$/;
  class AccessError extends Error {
    constructor(message) { super(message); this.name = "AccessError"; }
  }
  const unavailable = () => new AccessError("Account access policy is unavailable. This request was not sent.");
  const signIn = () => new AccessError("Account sign-in is required. Sign in through the configured identity service before continuing.");
  const exact = (value, keys) => value && typeof value === "object" &&
    !Array.isArray(value) && Object.keys(value).length === keys.length &&
    keys.every(key => Object.hasOwn(value, key));
  const limit = n => Number.isInteger(n) && n >= 1 && n <= 10000;
  function parsePolicy(value) {
    if (exact(value, ["version", "state", "account_required"]) &&
        value.version === 1 && value.state === "local_only" && value.account_required === false)
      return "local";
    if (exact(value, ["version", "state", "account_required", "minute_post_limit", "daily_post_limit"]) &&
        value.version === 1 && value.state === "configured" && value.account_required === true &&
        limit(value.minute_post_limit) && limit(value.daily_post_limit))
      return "required";
    throw unavailable();
  }
  function createClient({origin, localBuild = false, securePage = false,
                         getAccessToken = async () => null, fetchImpl = fetch}) {
    let base;
    try { base = new URL(origin); } catch { throw unavailable(); }
    const trustedLocal = localBuild === true && LOOPBACK.has(base.hostname);
    if (base.username || base.password || base.pathname !== "/" || base.search || base.hash ||
        (base.protocol !== "https:" && !(trustedLocal && base.protocol === "http:")))
      throw unavailable();

    function checkedUrl(raw) {
      let target;
      try { target = new URL(raw, base); } catch { throw unavailable(); }
      if (target.origin !== base.origin || target.username || target.password ||
          target.search || target.hash || !target.pathname.startsWith("/api/v1/"))
        throw new AccessError("The request destination is not an approved API route.");
      return target;
    }
    async function policy(signal) {
      // No bearer, job token, cookies or caller request body on this read.
      try {
        const timeout = AbortSignal.timeout(8000);
        const combined = signal && typeof AbortSignal.any === "function"
          ? AbortSignal.any([signal, timeout]) : timeout;
        const response = await fetchImpl(new URL(POLICY, base).href, {
          method:"GET", signal:combined, cache:"no-store", credentials:"omit",
          redirect:"error", referrerPolicy:"no-referrer"
        });
        if (!response.ok) throw unavailable();
        return parsePolicy(await response.json());
      } catch (_) {
        if (signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
        throw unavailable();
      }
    }
    async function request(raw, options = {}) {
      const url = checkedUrl(raw);
      const method = (options.method || "GET").toUpperCase();
      if (!["GET", "POST", "DELETE"].includes(method))
        throw new AccessError("Unsupported API request.");
      const headers = new Headers(options.headers);
      if (headers.has("Authorization") || headers.has("Cookie") ||
          (headers.has("X-Job-Token") && (!JOB.test(url.pathname) ||
            !["GET", "DELETE"].includes(method) ||
            !/^[A-Za-z0-9_-]{43}$/.test(headers.get("X-Job-Token")))))
        throw new AccessError("Unexpected request credential.");
      if (options.signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
      if (!(method === "GET" && PUBLIC_GET.has(url.pathname))) {
        const state = await policy(options.signal);
        if (options.signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
        if (state === "local") {
          if (!trustedLocal) throw new AccessError("This backend allows local development only. This request was not sent.");
        } else {
          // Never request or send an account token in local/CDN builds or on
          // HTTP pages. Required-mode sign-in uses the pinned release assets.
          if (localBuild || !securePage || base.protocol !== "https:")
            throw new AccessError("Account access requires a secure, approved web build.");
          let token;
          try {
            // Bound the adapter without repeating conversion requests; the
            // provider SDK is responsible for refresh and session revocation.
            let timeout;
            try {
              token = await Promise.race([
                Promise.resolve().then(() => getAccessToken()),
                new Promise((_, reject) => { timeout = setTimeout(() => reject(signIn()), 8000); })
              ]);
            } finally { clearTimeout(timeout); }
          } catch (_) { throw signIn(); }
          if (typeof token !== "string" || token.length > 8192 || TOKEN.exec(token)?.[0] !== token)
            throw signIn();
          headers.set("Authorization", "Bearer " + token);
        }
      }
      if (options.signal?.aborted) throw new DOMException("Request cancelled", "AbortError");
      const response = await fetchImpl(url.href, {...options, method, headers,
        cache:"no-store", credentials:"omit", redirect:"error", referrerPolicy:"no-referrer"});
      if (response.status === 401) throw signIn();
      if (response.status === 403) throw new AccessError("Your account cannot perform this operation.");
      return response;
    }
    return Object.freeze({request});
  }

  if (typeof module === "object" && module.exports) {
    module.exports = {createClient, parsePolicy, AccessError};
  } else {
    let provider = null;
    let client = null;
    root.Sheet2TonicAccess = Object.freeze({
      // Called by a future reviewed, same-origin identity adapter. The
      // callback must use its currently authenticated session, not a pasted
      // or embedded bearer token. No provider is installed by default.
      installTokenProvider(callback) {
        if (typeof callback !== "function") throw new AccessError("Invalid identity adapter.");
        if (provider !== null) throw new AccessError("Identity adapter is already configured.");
        provider = callback;
      },
      request(url, options) {
        client ??= createClient({
          origin:root.SHEET2TONIC_API_ORIGIN, localBuild:root.SHEET2TONIC_LOCAL_BUILD === true,
          securePage:root.location.protocol === "https:" && root.isSecureContext,
          getAccessToken:() => provider ? provider() : null
        });
        return client.request(url, options);
      }
    });
  }
})(globalThis);
