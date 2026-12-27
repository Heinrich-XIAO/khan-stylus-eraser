// The lasso: a loop around part of the drawing, then the pen held still (content.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep } = require("./harness.js");
const EX = "https://www.khanacademy.org/math/c/u1/l/e/a";
const cfg = { undo: true, hints: 200 };
const run = (name, fn) => test(name, { timeout: 60000, skip }, async () => {
  const h = await launch({ at: EX, cfg });
  try {
    await h.page.click('[data-testid="toggle-drawing-area"]');
    await sleep(300);
    await line(h, [300, 200], [340, 200]);
    await line(h, [300, 230], [340, 230]);
    await line(h, [600, 200], [640, 200]);
    await fn(h);
  } finally { await h.close(); }
});

async function line(h, [x0, y0], [x1, y1], opts) {
  await h.pen("mousePressed", x0, y0, opts);
  for (let i = 1; i <= 5; i++) await h.pen("mouseMoved", x0 + (x1 - x0) * i / 5, y0 + (y1 - y0) * i / 5, opts);
  await h.pen("mouseReleased", x1, y1, { ...opts, force: 0 });
  await sleep(60);
}
async function loop(h, x, y, rx, ry, { holdMs = 650, ...opts } = {}) {
  const at = (i) => [x + rx * Math.cos(i * Math.PI / 12), y + ry * Math.sin(i * Math.PI / 12)];
  await h.pen("mousePressed", ...at(0), opts);
  for (let i = 1; i < 24; i++) await h.pen("mouseMoved", ...at(i), opts);
  await sleep(holdMs);
  await h.pen("mouseReleased", ...at(23), { ...opts, force: 0 });
  await sleep(60);
}
// Each stroke's box on the screen, in the order drawn.
const boxes = (h) => h.page.evaluate(() => [...document.querySelectorAll("#drawing-area-shapes-group > *")].map((el) => {
  const { x, y, width, height } = el.getBoundingClientRect();
  return [x, y, width, height].map(Math.round);
}));
const lassoed = (h) => h.page.locator("[data-ka-lasso]").count();
const moved = (box, dx, dy) => [box[0] + dx, box[1] + dy, box[2], box[3]];

for (const pointerType of ["pen", "mouse"]) run(`a held loop with the ${pointerType} selects the strokes in it, to drag again and again`, async (h) => {
  const [a, b, c] = await boxes(h);
  await loop(h, 320, 215, 50, 45, { pointerType });
  assert.equal(await lassoed(h), 1);
  assert.deepEqual(await boxes(h), [a, b, c], "the loop is gone");
  await line(h, [320, 215], [420, 265], { pointerType });
  assert.deepEqual(await boxes(h), [moved(a, 100, 50), moved(b, 100, 50), c]);
  await line(h, [420, 265], [400, 255], { pointerType });
  assert.deepEqual(await boxes(h), [moved(a, 80, 40), moved(b, 80, 40), c]);
  await line(h, [800, 300], [801, 300], { pointerType });
  assert.equal(await lassoed(h), 0);
  assert.equal((await boxes(h)).length, 3, "the tap outside leaves no dot");
  await h.page.click('[aria-label="Undo"]');
  assert.deepEqual(await boxes(h), [moved(a, 100, 50), moved(b, 100, 50), c], "one drag undone");
  await h.page.click('[aria-label="Undo"]');
  assert.deepEqual(await boxes(h), [a, b, c]);
});

run("a stroke the loop only touches is selected whole", async (h) => {
  const [a, b, c] = await boxes(h);
  await loop(h, 290, 215, 25, 40); // the left quarter of the two lines
  await line(h, [300, 215], [300, 315]);
  assert.deepEqual(await boxes(h), [moved(a, 0, 100), moved(b, 0, 100), c]);
});

run("a stroke outside the selection ends it and is drawn", async (h) => {
  await loop(h, 320, 215, 50, 45);
  await line(h, [320, 215], [320, 235]);
  await line(h, [700, 300], [760, 300]);
  assert.equal(await lassoed(h), 0);
  const last = (await boxes(h)).at(-1);
  assert.equal((await boxes(h)).length, 4);
  assert.deepEqual([last[0], last[2]], [700, 60], "from where the pen came down");
});

run("what isn't a lasso stays ink", async (h) => {
  await loop(h, 320, 215, 50, 45, { holdMs: 50 }); // not held
  await loop(h, 800, 215, 30, 45); // a zero: nothing in it
  await h.pen("mousePressed", 290, 195); await h.pen("mouseMoved", 350, 235); await sleep(650); await h.pen("mouseReleased", 350, 235);
  assert.equal(await lassoed(h), 0);
  assert.equal((await boxes(h)).length, 6);
});

run("a circled answer comes back when the selection isn't used", async (h) => {
  for (const end of [() => line(h, [800, 300], [801, 300]), () => h.page.keyboard.press("a"), () => h.tablet("third")]) {
    const before = (await boxes(h)).length;
    await loop(h, 320, 215, 50 + before, 45 + before);
    assert.equal((await boxes(h)).length, before);
    await end();
    await sleep(60);
    assert.equal(await lassoed(h), 0);
    assert.equal((await boxes(h)).length, before + 1);
  }
});

run("a corner resizes, and the opposite one stays", async (h) => {
  await loop(h, 320, 215, 50, 45);
  const grip = await h.page.locator('[data-corner="3"] rect').last().boundingBox();
  const box = await h.page.locator("[data-ka-lasso] .box").boundingBox();
  const [x, y] = [grip.x + grip.width / 2, grip.y + grip.height / 2];
  await line(h, [x, y], [x + box.width, y + box.height]);
  const [a, b] = await boxes(h);
  for (const [is, want] of [[a[2], 80], [b[2], 80], [b[1] - a[1], 60]]) assert.ok(Math.abs(is - want) <= 1, `${is}: twice as wide and as far apart`);
  const now = await h.page.locator("[data-ka-lasso] .box").boundingBox();
  assert.ok(Math.abs(now.x - box.x) <= 13 && Math.abs(now.y - box.y) <= 13);
});

run("Duplicate copies the selection and selects the copy", async (h) => {
  const [a, b, c] = await boxes(h);
  await loop(h, 320, 215, 50, 45);
  const button = await h.page.locator("[data-ka-lasso] button").boundingBox();
  await line(h, [button.x + 20, button.y + 10], [button.x + 20, button.y + 10]);
  assert.deepEqual(await boxes(h), [a, b, c, moved(a, 20, 20), moved(b, 20, 20)]);
  await line(h, [340, 235], [340, 285]);
  assert.deepEqual(await boxes(h), [a, b, c, moved(a, 20, 70), moved(b, 20, 70)]);
  await h.page.click('[aria-label="Undo"]');
  await h.page.click('[aria-label="Undo"]');
  assert.deepEqual(await boxes(h), [a, b, c]);
});

run("the stylus button still erases with something selected", async (h) => {
  await loop(h, 320, 215, 50, 45);
  await line(h, [320, 215], [320, 235]); // used, so the loop is gone
  await line(h, [600, 200], [640, 200], { button: "right" });
  assert.equal(await lassoed(h), 0);
  assert.equal((await boxes(h)).length, 2);
});

run("the stylus button erases what is selected, too", async (h) => {
  const [, b, c] = await boxes(h);
  await loop(h, 320, 215, 50, 45);
  await line(h, [320, 215], [320, 235]); // used, so the loop is gone
  await line(h, [295, 220], [345, 220], { button: "right" });
  await sleep(100);
  assert.equal(await lassoed(h), 0);
  assert.deepEqual(await boxes(h), [moved(b, 0, 20), c]);
});

run("the next question drops the selection and the loop", async (h) => {
  await h.page.fill("#answer", "7");
  await loop(h, 320, 215, 50, 45);
  await h.tablet("bottom");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await h.page.click('[data-testid="exercise-next-question"]');
  await sleep(500);
  assert.equal(await lassoed(h), 0);
  assert.equal((await boxes(h)).length, 0);
});

run("the question history has the move, and no stroke the learner didn't make", async (h) => {
  await loop(h, 320, 215, 50, 45);
  await line(h, [320, 215], [420, 265]);
  await line(h, [420, 265], [430, 265]);
  await line(h, [800, 300], [801, 300]);
  await h.answer("7");
  await sleep(700);
  const { events, shapes } = await (await h.worker()).evaluate(async () => {
    const [s] = await HistoryDB.sessions(), [d] = await HistoryDB.drawings(s.id);
    return { events: (await HistoryDB.timelines(s.id)).flatMap((t) => t.events), shapes: d.shapes };
  });
  assert.equal(events.filter((e) => e.type === "stroke").length, 4, "three lines and the loop");
  assert.ok(events.some((e) => e.op === "change"));
  const now = await h.page.evaluate(() => [...document.querySelectorAll("#drawing-area-shapes-group > *")].map((el) => el.getAttribute("d")));
  for (const d of now) assert.ok(shapes.includes(d));
});
