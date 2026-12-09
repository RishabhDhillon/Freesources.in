import assert from "node:assert/strict";
import { test } from "node:test";

import { hammingDistance, simhash64, textShingles } from "../../lib/acquisition/dedupe";

const NOTES = [
  "Unit 1 Introduction to data structures arrays linked lists stacks queues",
  "Unit 2 Trees binary search trees heaps graphs traversal breadth depth first",
  "Unit 3 Sorting searching algorithms hashing collision resolution",
  "Unit 4 Complexity analysis asymptotic notations recurrence relations",
].join(" ");

test("the same text produces the same SimHash", () => {
  assert.equal(simhash64(NOTES), simhash64(NOTES));
  assert.equal(simhash64(NOTES).length, 16);
});

test("a near-copy stays within the near-duplicate distance", () => {
  const copy = `${NOTES} Page 2 revision question answer solution`;
  assert.ok(hammingDistance(simhash64(NOTES), simhash64(copy)) <= 8, "a small edit must not change most bits");
});

test("different documents are far apart", () => {
  const other = "Cost accounting depreciation ledgers trial balance partnership admission of a partner";
  assert.ok(hammingDistance(simhash64(NOTES), simhash64(other)) > 8);
});

test("empty text has no fingerprint", () => {
  assert.equal(simhash64(""), "0".repeat(16));
  assert.deepEqual(textShingles(""), []);
});

test("shingles are deterministic three-token windows", () => {
  const shingles = textShingles("alpha beta gamma delta");
  assert.deepEqual(shingles, ["alpha beta gamma", "beta gamma delta"]);
});

test("hamming distance counts differing bits", () => {
  assert.equal(hammingDistance("0000000000000000", "0000000000000000"), 0);
  assert.equal(hammingDistance("0000000000000000", "000000000000000f"), 4);
  assert.equal(hammingDistance("00", "0000"), Number.MAX_SAFE_INTEGER);
});
