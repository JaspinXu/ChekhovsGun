#!/usr/bin/env node
/**
 * Put the on-device encoder into `extension/`: the onnxruntime-web runtime
 * (11 MB) and the packed sentence encoder (73 MB). Neither belongs in git;
 * both land in gitignored folders and `scripts/build-extension.mjs` packages
 * them when they are there.
 *
 * Skipping this step is a supported state, not a broken one: the extension runs
 * on its hashed embedder plus BM25 and says so in the popup. What you lose is
 * the same idea told in other words, and matches between Chinese and English
 * (`eval/README.md` has the numbers).
 *
 * Every file is pinned by its SHA-256, so each release ships the same bytes.
 * The encoder comes from this repository's own release page, where
 * `scripts/model/convert.py` output is kept; to change it, convert, upload
 * under a new tag, and rerun `node scripts/eval-relevance.mjs --model`.
 */

import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { copyFile, mkdir, rename, rm, stat } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const EXTENSION = join(ROOT, "extension");
const MODEL = "https://github.com/JaspinXu/ChekhovsGun/releases/download/model-bekko-a8m-1/";
const RUNTIME = "https://cdn.jsdelivr.net/npm/onnxruntime-web@1.22.0/dist/";

const FILES = [
  [RUNTIME, "vendor/ort.wasm.min.mjs", "6ef726f355b791129f7ddf3f62e7877a16b9b777abe87004b8ab306e6b9cf265"],
  [RUNTIME, "vendor/ort-wasm-simd-threaded.mjs", "30dd851d9c00622940500f71ddd2ff8820c5cb65270816080175b958705385a8"],
  [RUNTIME, "vendor/ort-wasm-simd-threaded.wasm", "71aef04959c5c1b6de461b6538e2058e306610034a85aad2742d0c7fd4533fe4"],
  [MODEL, "models/bekko-a8m/encoder.onnx", "4f24869758c482dcbb1220e3912320e5e02ed003f2ed74e24debcd44f22c4344"],
  [MODEL, "models/bekko-a8m/embeddings.bin", "b592b38569070f0744b6fa6b53bc25007034fcaeaf3e2842a6c548c185ee0811"],
  [MODEL, "models/bekko-a8m/tokenizer.bin", "948d440aa44acd9502dcf1d0f04f33248a708a39849db1b8921b958b97395870"],
];

/** License texts travel with the files they cover; neither source ships one of its own. */
const LICENSES = [
  ["onnxruntime-web.txt", "vendor/LICENSE-onnxruntime-web.txt"],
  ["bekko-a8m.txt", "models/bekko-a8m/LICENSE.txt"],
];

/** What this script put there up to 0.9.1. Left in place, it would be packaged too. */
const RETIRED = [
  "models/multilingual-e5-small",
  "vendor/transformers.min.js",
  "vendor/LICENSE-transformers.txt",
  "vendor/ort-wasm-simd-threaded.jsep.mjs",
  "vendor/ort-wasm-simd-threaded.jsep.wasm",
];

/** Give up when nothing has arrived for this long. Not a limit on the whole file. */
const STALL_MS = 60 * 1000;

const human = (bytes) => (bytes > 1 << 20 ? `${(bytes / (1 << 20)).toFixed(1)} MB` : `${(bytes / 1024).toFixed(0)} KB`);

async function digest(path) {
  const hash = createHash("sha256");
  try {
    await pipeline(createReadStream(path), hash);
  } catch (error) {
    if (error.code === "ENOENT") return "";
    throw error;
  }
  return hash.digest("hex");
}

async function download([base, file, sha256]) {
  const target = join(EXTENSION, file);
  if ((await digest(target)) === sha256) {
    console.log(`  have      ${file}`);
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  const controller = new AbortController();
  const giveUp = () => controller.abort(new Error(`nothing arrived for ${STALL_MS / 1000} s while fetching ${file}`));
  let timer = setTimeout(giveUp, STALL_MS);
  const partial = `${target}.part`;
  try {
    const response = await fetch(base + file.split("/").pop(), { signal: controller.signal });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${file}`);
    // Under a temporary name first: half a model that looks complete would
    // fail at load time and read as a broken one.
    await pipeline(
      Readable.fromWeb(response.body),
      async function* alive(chunks) {
        for await (const chunk of chunks) {
          clearTimeout(timer);
          timer = setTimeout(giveUp, STALL_MS);
          yield chunk;
        }
      },
      createWriteStream(partial)
    );
    const got = await digest(partial);
    if (got !== sha256) throw new Error(`${file} is not the file this version expects (SHA-256 ${got})`);
    await rm(target, { force: true });
    await rename(partial, target);
    console.log(`  fetched   ${file.padEnd(38)} ${human((await stat(target)).size)}`);
  } finally {
    clearTimeout(timer);
    await rm(partial, { force: true }).catch(() => {});
  }
}

async function main() {
  console.log("\nFetching the on-device encoder into extension/ (84 MB, once)");
  await Promise.all(FILES.map(download));
  for (const [from, to] of LICENSES) await copyFile(join(ROOT, "scripts", "licenses", from), join(EXTENSION, to));
  for (const old of RETIRED) await rm(join(EXTENSION, old), { recursive: true, force: true });
  console.log(
    "\nDone. Reload the extension at chrome://extensions and it will pick the\n" +
      "encoder up on its next start, then re-index your library in the background.\n"
  );
}

main().catch((error) => {
  console.error(`\nCould not install the encoder: ${error.message}`);
  console.error(
    "The extension still works without it — keyword retrieval stays on and the\n" +
      "popup will say so. Re-run `npm run fetch-model` whenever you like.\n"
  );
  process.exitCode = 1;
});
