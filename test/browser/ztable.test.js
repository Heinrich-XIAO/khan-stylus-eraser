// "Show Z-table" (ztable.js) on the exercises of AP Statistics.
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, differing } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", STATS = `${KHAN}/math/ap-statistics/u1/l/e/a`;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: STATS, ...opts }); try { await sleep(500); await fn(h); } finally { await h.close(); } });

const button = (h) => h.page.locator("[data-ka-ztable] button"), panel = (h) => h.page.locator("[data-ka-ztable-window]");
const cell = (h, z, hundredths) => panel(h).locator("tbody tr").filter({ has: h.page.locator(`th:text-is("${z}")`) }).locator("td").nth(hundredths);

run("the Z-table opens and closes, with the proportions below each z-score", {}, async (h) => {
  assert.equal(await button(h).textContent(), "Show Z-table");
  await button(h).click();
  assert.equal(await button(h).textContent(), "Hide Z-table");
  assert.equal(await panel(h).locator("tbody tr").count(), 70);
  // As printed in Khan Academy's own solutions and in the AP exam's table.
  for (const [z, hundredths, value] of [["\u22123.4", 9, ".0002"], ["\u22122.3", 5, ".0094"], ["\u22121.5", 0, ".0668"], ["\u22120.0", 1, ".4960"], ["0.0", 0, ".5000"], ["0.3", 3, ".6293"], ["1.6", 0, ".9452"], ["1.9", 6, ".9750"], ["3.4", 9, ".9998"]]) assert.equal(await cell(h, z, hundredths).textContent(), value, `z = ${z}${hundredths}`);
  // It opens at the top of the exam's sheet, and again where it was left.
  assert.match(await panel(h).locator("h3").first().textContent(), /Table A.*Standard normal probabilities/);
  const inView = async (el) => { const view = await panel(h).locator(".scroll").boundingBox(), b = await el.boundingBox(); return b.y >= view.y && b.y + b.height <= view.y + view.height; };
  assert.ok(await inView(panel(h).locator("h3").first()), "the first page's title is in view");
  await cell(h, "1.9", 6).scrollIntoViewIfNeeded();
  await button(h).click();
  assert.equal(await panel(h).count(), 0);
  await button(h).click();
  assert.ok(await inView(cell(h, "1.9", 6)), "1.96 is still in view");
  await panel(h).locator("header button").click();
  assert.deepEqual([await panel(h).count(), await button(h).textContent()], [0, "Show Z-table"]);
});

run("the row and the column of the number pointed at are marked", {}, async (h) => {
  await button(h).click();
  await cell(h, "0.1", 4).hover();
  await cell(h, "0.3", 3).hover();
  const marked = await panel(h).evaluate((p) => [...p.shadowRoot.querySelectorAll(".on")].map((c) => c.textContent));
  assert.equal(marked.length, 11 + 36 - 1);
  assert.ok(marked.includes("0.3") && marked.includes(".03"));
  assert.deepEqual(await panel(h).locator(".at").allTextContents(), [".6293"]);
});

run("the Z-table's window can be dragged, and stays inside the page", {}, async (h) => {
  await button(h).click();
  const from = await panel(h).boundingBox(), drag = async (x, y) => { const b = await panel(h).boundingBox(); await h.page.mouse.move(b.x + 100, b.y + 20); await h.page.mouse.down(); await h.page.mouse.move(b.x + 100 + x, b.y + 20 + y, { steps: 4 }); await h.page.mouse.up(); };
  await drag(-50, 10);
  const to = await panel(h).boundingBox();
  assert.deepEqual([to.x - from.x, to.y - from.y], [-50, 10]);
  await drag(-3000, -3000);
  const corner = await panel(h).boundingBox();
  assert.ok(corner.x >= 0 && corner.y >= 0, "still in view");
  // Closed and opened again, it's where it was left.
  await button(h).evaluate((b) => { b.click(); b.click(); });
  assert.deepEqual(await panel(h).boundingBox(), corner);
});

// Khan Academy's row of tools, under the question and under the open scratchpad.
const addTools = (h) => h.page.evaluate(() => document.querySelector("#ex").insertAdjacentHTML("afterend", `<div id="tools" style="position:absolute;left:300px;top:200px;display:flex"><div><button>Show Calculator</button></div></div>`));

run("the button stands beside the exercise's calculator, and comes back when the page redraws", {}, async (h) => {
  await addTools(h);
  const inRow = () => h.page.evaluate(() => document.querySelector("#tools").lastElementChild.matches("[data-ka-ztable]"));
  await until(inRow, 3000, "the button in the calculator's row");
  await h.page.evaluate(() => document.querySelector("[data-ka-ztable]").remove());
  await until(inRow, 3000, "the button back");
});

run("a pen tap opens the Z-table through the open scratchpad, and a line across the button is a line", {}, async (h) => {
  await addTools(h);
  await h.page.locator("#tools [data-ka-ztable]").waitFor();
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(300);
  const b = await button(h).boundingBox(), x = b.x + 30, y = b.y + 20;
  await h.pen("mousePressed", x, y);
  for (let i = 1; i <= 8; i++) await h.pen("mouseMoved", x + 5 * i, y);
  await h.pen("mouseReleased", x + 40, y);
  await sleep(100);
  assert.deepEqual([(await h.strokes()).length, await panel(h).count()], [1, 0]);
  await h.pen("mousePressed", x, y);
  await h.pen("mouseReleased", x, y);
  await panel(h).waitFor();
  assert.equal((await h.strokes()).length, 1);
});

run("no Z-table in another course", { at: `${KHAN}/math/c/u1/l/e/a` }, async (h) => {
  await sleep(500);
  assert.equal(await button(h).count(), 0);
});

run("the Z-table, where it was dragged and the mouse are in the replay", {}, async (h) => {
  const now = () => h.page.evaluate(() => Date.now()), root = await h.page.evaluate(() => {
    let el = document.querySelector('[data-testid="drawing-area"]').parentElement;
    while (getComputedStyle(el).position === "static" && el.parentElement !== document.body) el = el.parentElement;
    return { x: el.getBoundingClientRect().x, y: el.getBoundingClientRect().y };
  });
  const before = await now();
  await sleep(50);
  await button(h).click();
  await cell(h, "1.9", 6).scrollIntoViewIfNeeded();
  await cell(h, "1.9", 6).hover();
  const from = await panel(h).boundingBox();
  await sleep(700);
  const at = () => panel(h).locator(".at").allTextContents(), marked = { t: await now(), box: from, at: await at() };
  assert.deepEqual(marked.at, [".9750"]);
  await h.page.mouse.move(from.x + 100, from.y + 20, { steps: 5 });
  await h.page.mouse.down();
  await h.page.mouse.move(from.x + 40, from.y + 50, { steps: 20 });
  await sleep(700);
  const box = await panel(h).boundingBox(), dragged = { t: await now(), box, at: await at(), mouse: [from.x + 40, from.y + 50] };
  const live = await h.page.screenshot({ clip: { x: box.x + 12, y: box.y + 60, width: box.width - 24, height: box.height - 72 } }); // the table: the rest has the pointer
  await h.page.mouse.up();
  await panel(h).locator("header button").click();
  await sleep(300);
  const closed = await now();
  await sleep(50);
  await h.page.fill("#answer", "7");
  await h.page.click('[data-testid="exercise-check-answer"]');
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(800);

  const v = await h.context.newPage(), errors = [];
  v.on("pageerror", (e) => errors.push(e.message));
  await v.setViewportSize({ width: 1500, height: 1500 });
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click("a.row");
  const over = v.locator(".window-over").last(), stage = v.locator(".frame-stage").first(), arrow = v.locator(".replay-pointer").first();
  await stage.waitFor();
  const scrub = async (t) => { await v.locator(".tl-slider").first().evaluate((s, t) => { s.value = t; s.dispatchEvent(new Event("input")); }, t); await sleep(600); };
  assert.equal(await over.isVisible(), false); // at the end
  await scrub(before);
  assert.equal(await over.isVisible(), false);
  const table = over.locator("iframe").contentFrame().locator("[data-ka-ztable-window]");
  const near = (a, b, what) => a.forEach((n, i) => assert.ok(Math.abs(n - b[i]) <= 1, `${what}: ${a} for ${b}`));
  for (const { t, box, at: number, mouse } of [marked, dragged]) {
    await scrub(t);
    const at = await stage.boundingBox(), shown = await table.boundingBox();
    near([shown.x - at.x, shown.y - at.y, shown.width, shown.height], [box.x - root.x, box.y - root.y, box.width, box.height], "the window");
    assert.deepEqual(await table.locator(".at").allTextContents(), number);
    if (!mouse) continue;
    const tip = await arrow.boundingBox();
    near([tip.x + 1 - at.x, tip.y + 1 - at.y], [mouse[0] - root.x, mouse[1] - root.y], "the mouse");
    assert.match(await arrow.getAttribute("class"), /pressed/);
    const picture = await v.screenshot({ clip: { x: shown.x + 12, y: shown.y + 60, width: shown.width - 24, height: shown.height - 72 } });
    assert.equal(await differing(v, live, picture), 0);
  }
  await scrub(closed);
  assert.equal(await over.isVisible(), false);
  assert.deepEqual(errors, []);
});
