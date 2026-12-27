const test = require("node:test");
const assert = require("node:assert/strict");
const D = require("../dictate-core.js");

const tone = (n, loud) => Float32Array.from({ length: n }, (_, i) => loud * Math.sin(i / 5));

test("a quiet room is no voice", () => {
  assert.equal(D.hasVoice(tone(48000, 0.002)), false);
  assert.equal(D.hasVoice(new Float32Array(0)), false);
  assert.equal(D.hasVoice(tone(48000, 0.2)), true);
});

test("the WAV is 16 kHz mono, as long as the sound", () => {
  const wav = D.encodeWav(tone(48000, 0.5), 48000), v = new DataView(wav.buffer);
  assert.equal(new TextDecoder().decode(wav.slice(0, 4)), "RIFF");
  assert.equal(new TextDecoder().decode(wav.slice(8, 16)), "WAVEfmt ");
  assert.equal(v.getUint32(24, true), 16000);
  assert.equal(v.getUint32(40, true), 32000);
  assert.equal(wav.length, 44 + 32000);
});

test("edits go to the lines as they were sent", () => {
  const lines = ["a", "b", "c"].map((latex) => ({ latex }));
  const ops = [{ op: "delete", line: 1 }, { op: "replace", line: 3, latex: "c^{3}" }, { op: "add", line: 0, latex: "d" }, { op: "delete", line: 9 }];
  const plan = D.plan(ops, lines, () => true);
  assert.deepEqual(plan, { remove: [lines[0]], replace: new Map([[lines[2], "c^{3}"]]), add: ["d"] });
  assert.deepEqual(D.plan(ops, lines, (l) => l === lines[0]), { remove: [lines[0]], replace: new Map(), add: ["d"] });
  assert.equal(D.plan([{ op: "replace", line: 1, latex: "a" }], lines, () => true).replace.size, 0);
});

test("LaTeX for a plain answer box", () => {
  for (const [latex, plain] of [["-7", "-7"], ["\\frac{3}{4}", "3/4"], ["1\\frac{1}{2}", "1 1/2"], ["\\frac{x+1}{2}", "(x+1)/2"], ["2\\pi", "2pi"], ["\\sqrt{3}", "sqrt(3)"],
    ["x^{2}", "x^2"], ["e^{-x}", "e^(-x)"], ["\\frac{x^{2}}{3}", "(x^2)/3"], ["12{,}000", "12,000"], ["0.5", "0.5"], ["\\left(2,3\\right)", "(2,3)"], ["50\\%", "50%"]]) assert.equal(D.toPlain(latex), plain, latex);
  for (const latex of ["\\int_{0}^{1} x\\,dx", "x_{1}", "\\alpha"]) assert.equal(D.toPlain(latex), null, latex);
});

test("an outline has only M, L and Q, with x y pairs", () => {
  const same = { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  assert.equal(D.outline("M0 0H10V5Z", same), "M 0 0 L 10 0 L 10 5 L 0 0");
  assert.equal(D.outline("M0 0Q5 5 10 0T20 0", same), "M 0 0 Q 5 5 10 0 Q 15 -5 20 0");
  assert.equal(D.outline("M1-2L3 4", { a: 2, b: 0, c: 0, d: -2, e: 10, f: 20 }), "M 12 24 L 16 12");
  assert.throws(() => D.outline("M0 0C1 1 2 2 3 3", same));
});

test("a line goes under the last one, or to free room", () => {
  const area = { x: 0, y: 0, width: 400, height: 300 }, size = { width: 100, height: 30 };
  const text = { x: 0, y: 0, width: 400, height: 100 };
  assert.deepEqual(D.freeSpot(size, area, [text], { x: 20, y: 150 }), { x: 20, y: 150 });
  const { x, y } = D.freeSpot(size, area, [text]);
  assert.equal(x, 0);
  assert.ok(y >= 110 && y < 120);
  const beside = D.freeSpot(size, area, [text, { x: 0, y: 100, width: 150, height: 200 }], { x: 0, y: 290 });
  assert.ok(beside.x >= 160 && beside.y >= 110);
  assert.ok(D.freeSpot(size, area, [{ x: 0, y: 100, width: 60, height: 60 }], { x: 0, y: 120 }).y >= 170, "not back up at the top");
  assert.deepEqual(D.freeSpot(size, area, [area], { x: 20, y: 0 }), { x: 20, y: 270 });
});
