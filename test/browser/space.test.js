// "Add space" at the end of the open scratchpad (space.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until } = require("./harness.js");
const EX = "https://www.khanacademy.org/math/c/u1/l/e/a";
const PANEL = 450;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => {
  const h = await launch({ at: EX, ...opts, cfg: { real: PANEL, hints: 200, ...opts.cfg } });
  try { await sleep(400); await toggle(h); await fn(h); } finally { await h.close(); }
});

const toggle = async (h) => { await h.page.click('[data-testid="toggle-drawing-area"]'); await sleep(400); };
const button = (h) => h.page.locator("[data-ka-space]");
const sizes = (h) => h.page.evaluate(() => {
  const panel = document.querySelector("#panel");
  return { pad: document.querySelector('[data-testid="drawing-area"]').getBoundingClientRect().height, left: panel.scrollHeight - panel.clientHeight - panel.scrollTop };
});
// Once the scrolling has stopped.
async function settled(h) {
  let was;
  await until(async () => { const now = JSON.stringify(await sizes(h)), same = now === was; was = now; await sleep(150); return same; });
  return sizes(h);
}
const middle = async (h) => { const b = await button(h).boundingBox(); return [Math.round(b.x + b.width / 2), Math.round(b.y + b.height / 2)]; };
const tap = async (h, [x, y], opts) => { await h.pen("mousePressed", x, y, opts); await h.pen("mouseReleased", x, y, { ...opts, force: 0 }); };
async function line(h, [x0, y0], [x1, y1]) {
  await h.pen("mousePressed", x0, y0);
  for (let i = 1; i <= 5; i++) await h.pen("mouseMoved", x0 + (x1 - x0) * i / 5, y0 + (y1 - y0) * i / 5);
  await h.pen("mouseReleased", x1, y1, { force: 0 });
  await sleep(100);
}
// How far each stroke is under the question's first line.
const ink = (h) => h.page.evaluate(() => {
  const top = document.querySelector(".perseus-renderer").getBoundingClientRect().top;
  return [...document.querySelectorAll("#drawing-area-shapes-group > *")].map((el) => Math.round(el.getBoundingClientRect().top - top));
});

for (const pointerType of ["pen", "mouse"]) run(`each tap with the ${pointerType} adds half a screen and scrolls there, and the drawing stays where it was`, {}, async (h) => {
  await line(h, [300, 200], [340, 210]);
  const before = await settled(h), drawn = await ink(h);
  for (const times of [1, 2]) {
    await button(h).scrollIntoViewIfNeeded();
    await settled(h);
    const at = await middle(h);
    await tap(h, at, { pointerType });
    const now = await settled(h);
    assert.equal(now.pad, before.pad + times * PANEL / 2);
    assert.ok(now.left <= 1, "at its end");
    assert.deepEqual(await middle(h), at, "the button is under the pen again");
    assert.deepEqual(await ink(h), drawn);
  }
  const [x, y] = await middle(h);
  await line(h, [x - 200, y - 100], [x - 150, y - 90]);
  assert.equal((await ink(h)).length, 2, "the new room can be drawn on, and the taps left no dot");
});

run("a line across the button is a line", {}, async (h) => {
  await button(h).scrollIntoViewIfNeeded();
  const before = await settled(h), [x, y] = await middle(h);
  await line(h, [x - 10, y], [x + 80, y - 20]);
  assert.equal((await ink(h)).length, 1);
  assert.deepEqual(await settled(h), before);
});

run("the button has room of its own under a question that fills the page", { cfg: { tall: 900 } }, async (h) => {
  const { pad } = await settled(h);
  const text = await h.page.evaluate(() => document.querySelector("#box").getBoundingClientRect().bottom), b = await button(h).boundingBox();
  assert.ok(b.y >= text + 16, "under the question");
  await toggle(h);
  assert.equal(pad - await h.page.evaluate(() => document.querySelector(".exercise-chrome-content-for-mobile-zoom").getBoundingClientRect().height), 72);
});

run("a closed scratchpad leaves the question as it was, and opened again it has its room back", {}, async (h) => {
  await line(h, [300, 200], [340, 210]);
  const drawn = await ink(h);
  await button(h).scrollIntoViewIfNeeded();
  await tap(h, await middle(h));
  const { pad } = await settled(h);
  await toggle(h);
  assert.equal(await button(h).count(), 0);
  assert.ok(await h.page.evaluate((px) => document.querySelector(".exercise-chrome-content-for-mobile-zoom").getBoundingClientRect().height <= px + 62, PANEL));
  await toggle(h);
  assert.equal((await settled(h)).pad, pad);
  assert.deepEqual(await ink(h), drawn);
});

run("the next question starts without the added room", {}, async (h) => {
  const before = await settled(h);
  await button(h).scrollIntoViewIfNeeded();
  await tap(h, await middle(h));
  assert.ok((await settled(h)).pad > before.pad);
  await h.page.evaluate(() => window.__fixture.skip());
  await sleep(500);
  await toggle(h);
  assert.equal((await settled(h)).pad, before.pad);
});

run("a hot reload keeps the added room", {}, async (h) => {
  await button(h).scrollIntoViewIfNeeded();
  await tap(h, await middle(h));
  const { pad } = await settled(h);
  await h.hotReload();
  await until(async () => await button(h).count() === 1);
  assert.equal((await settled(h)).pad, pad);
});

run("on a phone the button makes way for the drawing controls", { cfg: { menu: "react", undo: true } }, async (h) => {
  await h.page.setViewportSize({ width: 412, height: 860 });
  assert.ok(await button(h).isVisible());
  await h.page.click('[aria-label="Drawing controls"]');
  await until(async () => !await button(h).isVisible());
  await h.page.click('[aria-label="Drawing controls"]');
  await until(() => button(h).isVisible());
});
