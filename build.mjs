import { copyFile, cp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const localBuild = process.argv.includes("--local");
const endpoint = process.env.API_ORIGIN || (localBuild && "http://127.0.0.1:8001");
if (!endpoint) throw new Error("Set API_ORIGIN to the public HTTPS backend origin.");

const url = new URL(endpoint);
const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
if (
  (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
  local !== localBuild ||
  url.username || url.password || url.pathname !== "/" || url.search || url.hash
) {
  throw new Error("Use --local only with a loopback API; release API_ORIGIN must be HTTPS without credentials, path, query or fragment.");
}

// Local demo uses the existing renderer CDN but never requests bearer
// tokens. For an authenticated release, verify and bundle the audited
// renderer locally instead of executing an unpinned third-party script.
let rendererScript, renderer, rendererLicense;
if (localBuild) {
  rendererScript = '<script async src="https://unpkg.com/opensheetmusicdisplay/build/opensheetmusicdisplay.min.js"></script>';
} else {
  const {OSMD_BUNDLE_PATH, OSMD_BUNDLE_SHA256, OSMD_LICENSE_PATH} = process.env;
  if (!OSMD_BUNDLE_PATH || !/^[0-9a-f]{64}$/.test(OSMD_BUNDLE_SHA256 || "") || !OSMD_LICENSE_PATH)
    throw new Error("Release build requires a reviewed local OSMD bundle, SHA-256 digest and matching license.");
  renderer = await readFile(OSMD_BUNDLE_PATH);
  rendererLicense = await readFile(OSMD_LICENSE_PATH);
  if (!renderer.length || !rendererLicense.length ||
      createHash("sha256").update(renderer).digest("hex") !== OSMD_BUNDLE_SHA256)
    throw new Error("OSMD bundle integrity or license check failed.");
  rendererScript = '<script src="/assets/vendor/osmd.js" defer></script>';
}
await mkdir("dist", { recursive: true });
await rm("dist/assets", { recursive:true, force:true });
const index = await readFile("index.html", "utf8");
if (!index.includes("<!-- OSMD_BUILD_SCRIPT -->")) throw new Error("Missing renderer build marker.");
await writeFile("dist/index.html", index.replace("<!-- OSMD_BUILD_SCRIPT -->", rendererScript));
await copyFile("tonic-to-sheet.html", "dist/tonic-to-sheet.html");
await cp("assets", "dist/assets", { recursive: true });
if (renderer) {
  await mkdir("dist/assets/vendor", { recursive:true });
  await writeFile("dist/assets/vendor/osmd.js", renderer);
  await writeFile("dist/assets/vendor/LICENSE.txt", rendererLicense);
}
await writeFile("dist/config.js", `window.SHEET2TONIC_API_ORIGIN = ${JSON.stringify(url.origin)};\nwindow.SHEET2TONIC_LOCAL_BUILD = ${JSON.stringify(localBuild)};\n`);
