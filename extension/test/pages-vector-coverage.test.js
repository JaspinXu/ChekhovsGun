import test from "node:test";
import assert from "node:assert/strict";
import { MemoryIndex } from "../core/index-memory.js";

test("an empty library is fully covered, not 0% rebuilt", () => {
  const index = new MemoryIndex([], []);
  assert.equal(index.vectorCoverage, 1);
});
