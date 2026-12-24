#!/usr/bin/env node
/**
 * Put the on-device encoder into `extension/`.
 *
 * Two things are needed and neither belongs in git: the transformers.js runtime
 * (~1MB) which is vendored out of node_modules, and the quantised encoder
 * (~120MB) which is downloaded once. Both land in gitignored directories and
 * are picked up by `scripts/build-extension.mjs` when packaging a release.
 *
 * Skipping this step is a supported state, not a broken one: the extension runs
 * on its hashed embedder plus BM25 and says so in the popup. What you lose is
 * paraphrase matching — the same idea told in other words — which lifts the hit
 * rate on eval/ from 55% to 82%, and cross-language matching (about half of
 * cross-language pages).
 */

import { createWriteStream } from "node:fs";
import { mkdir, copyFile, rename, stat, rm } from "node:fs/promises";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VENDOR = join(ROOT, "extension", "vendor");
const MODEL_DIR = join(ROOT, "extension", "models", "multilingual-e5-small");

const REPO = "Xenova/multilingual-e5-small";
// Pinned so every release ships the same weights; bump deliberately and rerun
// `node scripts/eval-relevance.mjs --model` when you do.
const REVISION = "761b726dd34fb83930e26aab4e9ac3899aa1fa78";

/** Everything transformers.js needs to load this model with `dtype: "q8"`. */
const MODEL_FILES = [
  "config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "special_tokens_map.json",
  "onnx/model_quantized.onnx",
];

/** Vendored from node_modules so no CDN is involved at runtime. */
const VENDOR_FILES = [
  // The .web build externalises onnxruntime-* as bare imports; an unbundled
  // extension needs the standalone browser build with those dependencies in it.
  ["dist/transformers.min.js", "transformers.min.js"],
  ["dist/ort-wasm-simd-threaded.jsep.mjs", "ort-wasm-simd-threaded.jsep.mjs"],
  ["dist/ort-wasm-simd-threaded.jsep.wasm", "ort-wasm-simd-threaded.jsep.wasm"],
];

/**
 * License texts that travel with the files above. transformers.js ships its
 * Apache-2.0 text; the onnxruntime-web package and the model repositories have
 * none, so those two are kept in scripts/licenses/.
 */
const LICENSES = [
  [join(ROOT, "node_modules", "@huggingface", "transformers", "LICENSE"), join(VENDOR, "LICENSE-transformers.txt")],
  [join(ROOT, "scripts", "licenses", "onnxruntime-web.txt"), join(VENDOR, "LICENSE-onnxruntime-web.txt")],
  [join(ROOT, "scripts", "licenses", "multilingual-e5-small.txt"), join(MODEL_DIR, "LICENSE.txt")],
];

function human(bytes) {
  if (bytes > 1 << 20) return `${(bytes / (1 << 20)).toFixed(1)} MB`;
  return `${(bytes / 1024).toFixed(0)} KB`;
}

async function exists(path) {
  try {
    await stat(path);
    return true;
  } catch {
    return false;
  }
}

async function vendorRuntime() {
  const pkg = join(ROOT, "node_modules", "@huggingface", "transformers");
  if (!(await exists(pkg))) {
    throw new Error(
      "@huggingface/transformers is not installed.\n" +
        "  Run:  npm install --no-save --ignore-scripts @huggingface/transformers@3.7.2"
    );
  }
  await mkdir(VENDOR, { recursive: true });
  for (const [from, to] of VENDOR_FILES) {
    const source = join(pkg, from);
    if (!(await exists(source))) throw new Error(`missing ${from} in the installed package`);
    await copyFile(source, join(VENDOR, to));
    const { size } = await stat(join(VENDOR, to));
    console.log(`  vendored  ${to.padEnd(36)} ${human(size)}`);
  }
}

/** Give up when nothing has arrived for this long. Not a limit on the whole file: 120 MB may take a while. */
const STALL_MS = 60 * 1000;

async function download(file) {
  const target = join(MODEL_DIR, file);
  if (await exists(target)) {
    const { size } = await stat(target);
    console.log(`  have      ${file.padEnd(36)} ${human(size)}`);
    return;
  }
  await mkdir(dirname(target), { recursive: true });
  const url = `https://huggingface.co/${REPO}/resolve/${REVISION}/${file}`;
  const controller = new AbortController();
  const giveUp = () => controller.abort(new Error(`nothing arrived for ${STALL_MS / 1000} s while fetching ${file}`));
  let timer = setTimeout(giveUp, STALL_MS);
  const partial = `${target}.part`;
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error(`${response.status} ${response.statusText} for ${file}`);
    // The length of a compressed answer is not the file's.
    const expectedHeader = response.headers.get("content-encoding") ? null : response.headers.get("content-length");
    const expectedBytes = expectedHeader && /^\d+$/.test(expectedHeader.trim())
      ? Number(expectedHeader.trim())
      : null;

    // Write to a temporary name first: a half-downloaded .onnx that looks
    // complete would fail at load time with a confusing error, and the popup
    // would report a broken model rather than a missing one.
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
    const { size } = await stat(partial);
    if (expectedBytes !== null && size !== expectedBytes) {
      throw new Error(`incomplete download for ${file}: got ${size} bytes, expected ${expectedBytes}`);
    }
    await rm(target, { force: true });
    await rename(partial, target);
    console.log(`  fetched   ${file.padEnd(36)} ${human(size)}`);
  } catch (error) {
    await rm(partial, { force: true }).catch(() => {});
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  console.log(`\nVendoring the transformers.js runtime into extension/vendor/`);
  await vendorRuntime();

  console.log(`\nFetching ${REPO} into extension/models/ (about 120 MB, once)`);
  for (const file of MODEL_FILES) await download(file);

  for (const [from, to] of LICENSES) {
    if (!(await exists(from))) throw new Error(`missing license text ${from}`);
    await mkdir(dirname(to), { recursive: true });
    await copyFile(from, to);
  }
  console.log(`\nCopied ${LICENSES.length} license texts next to the files they cover`);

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
