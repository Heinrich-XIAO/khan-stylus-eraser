// node --test
const test = require("node:test");
const assert = require("node:assert/strict");
const { workedMs } = require("../work.js");
const s = (...t) => t.map((x) => x * 1000);

test("pauses up to 30 s are thinking and count in full", () => {
  assert.equal(workedMs(s(0, 10, 40)), 40e3);
});
test("a longer pause counts for nothing, not even its first 30 s", () => {
  assert.equal(workedMs(s(0, 10, 41, 46)), 15e3);
  assert.equal(workedMs(s(0, 60)), 0);
});
test("time away doesn't count, nor make a pause longer", () => {
  assert.equal(workedMs(s(0, 100), [s(10, 90)]), 20e3);
  assert.equal(workedMs(s(0, 100), [[20e3, Infinity]]), 20e3);
});
test("a look at another tab doesn't restart the 30 s", () => {
  assert.equal(workedMs(s(0, 51), [s(25, 26)]), 0);
});
test("nothing done is no work", () => {
  assert.equal(workedMs([]), 0);
  assert.equal(workedMs([5]), 0);
});
