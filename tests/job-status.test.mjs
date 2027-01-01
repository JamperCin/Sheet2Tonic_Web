import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const source = readFileSync(new URL("../assets/job-status.js", import.meta.url), "utf8");

function simulate(...responses) {
  const urls = [];
  const waits = [];
  let now = 0;
  const read = runInNewContext(source + "\nreadJobStatus", {
    AbortSignal,
    Date: class extends Date { static now() { return now; } },
    setTimeout(resolve, ms) { now += ms; resolve(); },
    Sheet2TonicAccess: { async request(url, options) {
      assert.equal(options.headers["X-Job-Token"], "test-token");
      urls.push(url);
      const next = responses.shift();
      if (next instanceof Error) throw next;
      return next;
    } },
  });
  return { urls, waits, result: read("/jobs/42", "test-token", 240000, seconds => waits.push(seconds)) };
}

test("network, timeout and service failures recover on the original job", async () => {
  const { result, waits, urls } = simulate(new TypeError("offline"),
    new DOMException("timeout", "TimeoutError"),
    new Response("Busy", { status: 503 }), Response.json({ status: "completed" }));
  assert.equal((await result).status, "completed");
  assert.deepEqual(waits, [1, 2, 4]);
  assert.deepEqual(urls, Array(4).fill("/jobs/42"));
});

test("rate limits respect Retry-After", async () => {
  const { result, waits } = simulate(new Response(null, { status: 429, headers: { "Retry-After": "10" } }),
    Response.json({ status: "queued" }));
  assert.equal((await result).status, "queued");
  assert.deepEqual(waits, [10]);
});

test("permanent errors surface immediately", async () => {
  const { result, waits } = simulate(Response.json({ detail: "Job expired" }, { status: 404 }));
  await assert.rejects(result, /Job expired/);
  assert.deepEqual(waits, []);
});

test("persistent outages stop after three retries", async () => {
  const { result, urls } = simulate(...Array(4).fill(new TypeError("offline")));
  await assert.rejects(result, /may still be processing/);
  assert.equal(urls.length, 4);
});

test("retry cannot extend the conversion deadline", async () => {
  const { result, waits } = simulate(new Response(null, { status: 503, headers: { "Retry-After": "300" } }));
  await assert.rejects(result, /timed out/);
  assert.deepEqual(waits, []);
});
