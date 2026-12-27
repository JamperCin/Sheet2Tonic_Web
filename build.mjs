import { copyFile, cp, mkdir, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const endpoint = process.env.API_ORIGIN || (process.argv.includes("--local") && "http://127.0.0.1:8001");
if (!endpoint) throw new Error("Set API_ORIGIN to the public HTTPS backend origin.");

const url = new URL(endpoint);
const local = ["localhost", "127.0.0.1"].includes(url.hostname);
if (
  (url.protocol !== "https:" && !(local && url.protocol === "http:")) ||
  (local && !process.argv.includes("--local")) ||
  url.username || url.password || url.pathname !== "/" || url.search || url.hash
) {
  throw new Error("API_ORIGIN must be an HTTPS origin without credentials, path, query or fragment.");
}

await mkdir("dist", { recursive: true });
await copyFile("index.html", "dist/index.html");
await copyFile("tonic-to-sheet.html", "dist/tonic-to-sheet.html");
await cp("assets", "dist/assets", { recursive: true });
await writeFile("dist/config.js", `window.SHEET2TONIC_API_ORIGIN = ${JSON.stringify(url.origin)};\n`);
