/**
 * Lightweight static checks over shipped JS: valid syntax, no literal NUL bytes,
 * and no duplicate top-level / IIFE-level function declarations that silently
 * shadow each other (like the landing-page `function fly` collision).
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SKIP_DIRS = new Set(["test", "vendor", "models"]);

function collectJs(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      collectJs(join(dir, entry.name), out);
    } else if (entry.name.endsWith(".js")) {
      out.push(join(dir, entry.name));
    }
  }
  return out;
}

const JS_FILES = [
  join(ROOT, "site", "site.js"),
  ...collectJs(join(ROOT, "extension")),
];

/** Strip comments and string/template contents while keeping newlines and braces intact. */
function stripLiterals(source) {
  let out = "";
  let i = 0;
  const n = source.length;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === "/" && next === "/") {
      while (i < n && source[i] !== "\n") i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      i += 2;
      while (i < n && !(source[i] === "*" && source[i + 1] === "/")) {
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      i += 2;
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      const quote = ch;
      out += quote;
      i += 1;
      while (i < n && source[i] !== quote) {
        if (source[i] === "\\") {
          i += 2;
          continue;
        }
        if (source[i] === "\n") out += "\n";
        i += 1;
      }
      out += quote;
      i += 1;
      continue;
    }
    out += ch;
    i += 1;
  }
  return out;
}

/**
 * Find duplicate `function name(` declarations sharing the same brace depth in
 * top-level or outer IIFE scopes (depths 0 and 1).
 */
function findDuplicateFunctions(source) {
  const clean = stripLiterals(source);
  const scopes = [new Set()];
  const duplicates = [];
  const tokenRe = /[{}]|\b(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\s*\(/g;
  let match;
  while ((match = tokenRe.exec(clean)) !== null) {
    const token = match[0];
    if (token === "{") {
      scopes.push(new Set());
    } else if (token === "}") {
      if (scopes.length > 1) scopes.pop();
    } else {
      const name = match[1];
      const depth = scopes.length - 1;
      if (depth <= 1) {
        const current = scopes[depth];
        if (current.has(name)) duplicates.push(name);
        else current.add(name);
      }
    }
  }
  return duplicates;
}

test("shipped JS files contain no literal NUL bytes", () => {
  for (const file of JS_FILES) {
    const buf = readFileSync(file);
    assert.equal(buf.includes(0), false, `literal NUL byte found in ${file}`);
  }
});

test("shipped JS files parse cleanly and have no duplicate top/IIFE function declarations", () => {
  for (const file of JS_FILES) {
    const src = readFileSync(file, "utf-8");
    const duplicates = findDuplicateFunctions(src);
    assert.deepEqual(duplicates, [], `duplicate function declaration(s) in ${file}: ${duplicates.join(", ")}`);
    // Classic scripts parse with vm.Script; ES modules are checked by stripping import/export keywords.
    if (!/\b(?:import|export)\b/.test(stripLiterals(src))) {
      assert.doesNotThrow(() => new vm.Script(src, { filename: file }), `syntax error in ${file}`);
    }
  }
});

test("landing page demo fly animation, accessibility and RedNote naming are intact", () => {
  const siteJs = readFileSync(join(ROOT, "site", "site.js"), "utf-8");
  const siteHtml = readFileSync(join(ROOT, "site", "index.html"), "utf-8");
  assert.equal((siteJs.match(/\bfunction\s+fly\s*\(/g) || []).length, 1, "only the demo gull fly() should exist");
  assert.match(siteJs, /\bfunction\s+syncFlight\s*\(/);
  assert.match(siteJs, /Pause animation/);
  assert.match(siteJs, /"小红书",\s*"RedNote"/);
  assert.doesNotMatch(siteHtml, /<video[^>]*loading="lazy"/i);
});
