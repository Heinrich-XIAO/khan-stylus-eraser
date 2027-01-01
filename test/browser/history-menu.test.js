// Scratchpad history menu: double right click where the second press is held (content.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep } = require("./harness.js");
const EX = "https://www.khanacademy.org/math/c/u1/l/e/a";
const run = (name, fn) => test(name, { timeout: 60000, skip }, async () => {
  const h = await launch({ at: EX, cfg: { undo: true } });
  try { await fn(h); } finally { await h.close(); }
});

async function stroke(h, x, y, dx = 40, opts = {}) {
  await h.pen("mousePressed", x, y, { force: 0.6, ...opts });
  if (dx) {
    for (let i = 1; i <= 4; i++) await h.pen("mouseMoved", x + dx * i / 4, y, { force: 0.6, ...opts });
  }
  await h.pen("mouseReleased", x + dx, y, { force: 0, ...opts });
  await sleep(140);
}

// First right tap, then second right press held for holdMs. Leaves the right button down if release is false.
async function doubleRightHold(h, x, y, { holdMs = 380, release = true } = {}) {
  await h.pen("mousePressed", x, y, { button: "right", force: 0.6 });
  await h.pen("mouseReleased", x, y, { button: "right", force: 0 });
  await sleep(100);
  await h.pen("mousePressed", x, y, { button: "right", force: 0.6 });
  await sleep(holdMs);
  if (release) {
    await h.pen("mouseReleased", x, y, { button: "right", force: 0 });
    await sleep(60);
  }
}

const starts = (h) => h.page.evaluate(() =>
  [...document.querySelectorAll("#drawing-area-shapes-group > path")].map((p) => p.getAttribute("d").match(/^M(\d+ \d+)/)[1]));
const menuOpen = (h) => h.page.locator("[data-ka-history]").count();
const menuMeta = (h) => h.page.evaluate(() => document.querySelector("[data-ka-history]")?.shadowRoot.querySelector(".meta")?.textContent);

async function drawThree(h) {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(200);
  await stroke(h, 200, 150);
  await stroke(h, 200, 220);
  await stroke(h, 200, 290);
}

run("double right click and hold opens the menu, steps back and forward, and commits on Done", async (h) => {
  await drawThree(h);
  await doubleRightHold(h, 500, 320);
  assert.equal(await menuOpen(h), 1, "menu stays open after release without dragging");
  assert.equal(await menuMeta(h), "3 of 3");

  const prev = h.page.locator('[data-ka-history] [data-dir="-1"]');
  const next = h.page.locator('[data-ka-history] [data-dir="1"]');
  await prev.click();
  assert.deepEqual(await starts(h), ["200 150", "200 220"]);
  assert.equal(await menuMeta(h), "2 of 3");

  await prev.click();
  assert.deepEqual(await starts(h), ["200 150"]);
  assert.equal(await menuMeta(h), "1 of 3");

  await next.click();
  assert.deepEqual(await starts(h), ["200 150", "200 220"]);

  await h.page.locator("[data-ka-history] .done").click();
  assert.equal(await menuOpen(h), 0);
  assert.deepEqual(await starts(h), ["200 150", "200 220"]);

  // Reopening still lets us go forward to the 3rd stroke.
  await doubleRightHold(h, 500, 320);
  assert.equal(await menuMeta(h), "2 of 3");
  await next.click();
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);
  // Tapping outside on the scratchpad commits and closes without leaving a dot.
  await stroke(h, 600, 350, 0);
  assert.equal(await menuOpen(h), 0);
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);
});

run("dragging left while holding the second right click scrubs history and commits on release", async (h) => {
  await drawThree(h);
  await doubleRightHold(h, 500, 320, { release: false });
  assert.equal(await menuOpen(h), 1);

  // Drag left to scrub back 2 steps (stepPx is clamped to 32 px for 3 steps -> ~64 px).
  await h.pen("mouseMoved", 436, 320, { button: "right", force: 0.6 });
  await sleep(40);
  assert.deepEqual(await starts(h), ["200 150"]);

  await h.pen("mouseReleased", 436, 320, { button: "right", force: 0 });
  await sleep(100);
  assert.equal(await menuOpen(h), 0, "menu closes on release after scrubbing");
  assert.deepEqual(await starts(h), ["200 150"]);
  assert.equal(await h.page.getAttribute('[aria-label="Pen Tool"]', "aria-checked"), "true", "the pen is back");
});

run("Cancel and Escape revert the scratchpad to how it was before opening", async (h) => {
  await drawThree(h);
  await doubleRightHold(h, 500, 320);
  await h.page.keyboard.press("ArrowLeft");
  await h.page.keyboard.press("ArrowLeft");
  assert.deepEqual(await starts(h), ["200 150"]);

  await h.page.keyboard.press("Escape");
  assert.equal(await menuOpen(h), 0);
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);
});

run("double right click and hold on a stroke leaves that stroke intact", async (h) => {
  await drawThree(h);
  // First tap lands directly on the first stroke at (210, 150).
  await doubleRightHold(h, 210, 150);
  assert.equal(await menuOpen(h), 1);
  assert.equal(await menuMeta(h), "3 of 3");
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);
  await h.page.locator("[data-ka-history] .cancel").click();
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);
});

run("double right click on a stroke undoes the accidental erase even when Undo is async (like React)", async (h) => {
  await drawThree(h);
  // Make the Undo button update the DOM on the next animation frame, like React 18.
  await h.page.evaluate(() => {
    const btn = document.querySelector('[aria-label="Undo"]');
    const orig = btn.onclick;
    btn.onclick = () => requestAnimationFrame(orig);
  });
  // First tap erases the first stroke at (210, 150); hold opens the history menu.
  await doubleRightHold(h, 210, 150);
  await sleep(100);
  assert.equal(await menuOpen(h), 1);
  assert.equal(await menuMeta(h), "3 of 3");
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);
  await h.page.locator("[data-ka-history] .done").click();
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);

  // Quick double right click on the first stroke: undoes the accidental erase + the 3rd stroke.
  await h.pen("mousePressed", 210, 150, { button: "right", force: 0.6 });
  await h.pen("mouseReleased", 210, 150, { button: "right", force: 0 });
  await sleep(100);
  await h.pen("mousePressed", 210, 150, { button: "right", force: 0.6 });
  await h.pen("mouseReleased", 210, 150, { button: "right", force: 0 });
  await sleep(200);
  assert.deepEqual(await starts(h), ["200 150", "200 220"]);

  // Forward history still has the 3rd stroke and no accidental erase entry.
  await doubleRightHold(h, 500, 320);
  assert.equal(await menuMeta(h), "2 of 3");
  await h.page.locator("[data-ka-history] .cancel").click();
});

run("after double right click Undo, the history menu still has the undone stroke to redo", async (h) => {
  await drawThree(h);
  // Quick double right click -> Undo.
  await h.pen("mousePressed", 500, 320, { button: "right", force: 0.6 });
  await h.pen("mouseReleased", 500, 320, { button: "right", force: 0 });
  await sleep(100);
  await h.pen("mousePressed", 500, 320, { button: "right", force: 0.6 });
  await h.pen("mouseReleased", 500, 320, { button: "right", force: 0 });
  await sleep(180);
  assert.deepEqual(await starts(h), ["200 150", "200 220"]);

  await doubleRightHold(h, 500, 320);
  assert.equal(await menuMeta(h), "2 of 3");
  await h.page.locator('[data-ka-history] [data-dir="1"]').click();
  await h.page.locator("[data-ka-history] .done").click();
  assert.deepEqual(await starts(h), ["200 150", "200 220", "200 290"]);
});

run("moving to the next question resets the scratchpad history", async (h) => {
  await drawThree(h);
  await h.page.fill("#answer", "7");
  await h.page.click('[data-testid="exercise-check-answer"]');
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await h.page.click('[data-testid="exercise-next-question"]');
  await sleep(200);
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(200);
  await stroke(h, 250, 180);

  await doubleRightHold(h, 500, 320);
  assert.equal(await menuMeta(h), "1 of 1");
  await h.page.locator('[data-ka-history] [data-dir="-1"]').click();
  assert.deepEqual(await starts(h), []);
  await h.page.locator("[data-ka-history] .cancel").click();
});
