// Retry only status reads. Repeating the upload could create a second job.
async function readJobStatus(url, jobToken, deadline, onRetry) {
  const delays = [1000, 2000, 4000];
  const transient = [408, 429, 500, 502, 503, 504];
  const timeout = () => new Error("Conversion timed out. Try a shorter score or MusicXML.");

  for (let attempt = 0; ; attempt++) {
    const remaining = deadline - Date.now();
    if (remaining <= 0) throw timeout();
    let response;
    let payload;
    try {
      response = await Sheet2TonicAccess.request(url, { headers: {"X-Job-Token":jobToken}, cache:"no-store", redirect:"error", signal: AbortSignal.timeout(Math.min(20000, remaining)) });
      if (!transient.includes(response.status)) {
        payload = await response.json();
      }
    } catch (error) {
      if (error.name === "SyntaxError") {
        throw new Error("The server returned an unreadable conversion status.");
      }
      if (!["TypeError", "TimeoutError"].includes(error.name)) throw error;
      response = null;
    }

    if (response && !transient.includes(response.status)) {
      if (!response.ok) throw new Error(payload?.detail || "Unable to read conversion progress.");
      return payload;
    }

    if (Date.now() >= deadline) throw timeout();
    if (attempt === delays.length) {
      throw new Error("Lost contact with the conversion service. The score may still be processing.");
    }
    const retryAfter = response?.headers.get("Retry-After");
    const seconds = Number(retryAfter);
    const requested = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
    const delay = Math.max(delays[attempt], requested || 0);
    if (delay >= deadline - Date.now()) throw timeout();
    onRetry(Math.ceil(delay / 1000));
    await new Promise(resolve => setTimeout(resolve, delay));
  }
}


// The terminal result is already in client memory. Best-effort removal of
// the server copy; fixed server expiry covers loss of connection.
async function releaseJobResult(url, jobToken) {
  try {
    await Sheet2TonicAccess.request(url, {method:"DELETE", headers:{"X-Job-Token":jobToken},
                      cache:"no-store", redirect:"error", signal:AbortSignal.timeout(4000)});
  } catch { /* Retention expiry remains in effect. */ }
}
