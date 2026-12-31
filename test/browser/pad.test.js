// The scratchpad's tools without their buttons (pad.js), and the "Drawing controls" menu that stays closed (content.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until } = require("./harness.js");
const EX = "https://www.khanacademy.org/math/c/u1/l/e/a";
const run = (name, cfg, fn) => test(name, { timeout: 60000, skip }, async () => {
  const h = await launch({ at: EX, cfg: { undo: true, menu: "react", ...cfg } });
  try { await fn(h); } finally { await h.close(); }
});

async function stroke(h, x, y, dx, opts = {}) {
  await h.pen("mousePressed", x, y, opts);
  for (let i = 1; dx && i <= 4; i++) await h.pen("mouseMoved", x + dx * i / 4, y, opts);
  await h.pen("mouseReleased", x + dx, y, opts);
  await sleep(120);
}
const right = { button: "right" };
const starts = (h) => h.page.evaluate(() =>
  [...document.querySelectorAll("#drawing-area-shapes-group > path")].map((p) => p.getAttribute("d").match(/^M(\d+ \d+)/)[1]));
const menu = (h) => h.page.locator('[role="toolbar"]').count();
async function open(h) {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(250);
}

run("the menu doesn't open with the scratchpad, and the arrow opens it", {}, async (h) => {
  for (let i = 0; i < 2; i++) {
    await open(h);
    assert.equal(await menu(h), 0);
    assert.equal(await h.page.evaluate(() => document.activeElement.tagName), "BODY", "the arrow doesn't keep the focus");
    await h.page.click("#arrow");
    await stroke(h, 200, 150, 40);
    assert.equal(await menu(h), 1, "opened by the user, it stays");
    await open(h); // closes the scratchpad
  }
});

run("with the menu closed, the side button erases, and then the pen is back", {}, async (h) => {
  await open(h);
  await stroke(h, 200, 150, 40);
  await stroke(h, 200, 250, 40);
  await stroke(h, 190, 150, 40, right);
  assert.deepEqual(await starts(h), ["200 250"]);
  await stroke(h, 200, 300, 40);
  assert.deepEqual(await starts(h), ["200 250", "200 300"]);
  await stroke(h, 190, 250, 40, right);
  assert.deepEqual(await starts(h), ["200 300"], "a second time too");
  assert.equal(await menu(h), 0);
});

run("with the menu closed, a double right click is Undo", {}, async (h) => {
  await open(h);
  await stroke(h, 200, 150, 40);
  await stroke(h, 200, 250, 40);
  await stroke(h, 500, 350, 0, right);
  await stroke(h, 500, 350, 0, right);
  await sleep(300);
  assert.deepEqual(await starts(h), ["200 150"]);
});

run("a site pad.js doesn't know keeps its menu open, and its buttons are pressed", { menu: "changed" }, async (h) => {
  await open(h);
  assert.equal(await menu(h), 1);
  await stroke(h, 200, 150, 40);
  await stroke(h, 200, 250, 40);
  await stroke(h, 190, 150, 40, right);
  assert.deepEqual(await starts(h), ["200 250"]);
  await stroke(h, 200, 300, 40);
  assert.deepEqual(await starts(h), ["200 250", "200 300"]);
});

run("the question history knows the tool with the menu closed", {}, async (h) => {
  await open(h);
  await stroke(h, 200, 150, 40);
  await stroke(h, 190, 150, 40, right);
  await h.answer("7");
  const tools = async () => (await h.worker()).evaluate(async () =>
    (await Promise.all((await HistoryDB.sessions()).map((s) => HistoryDB.timelines(s.id)))).flat().flatMap((t) => t.events)
      .filter((e) => e.type === "stroke" || e.type === "tool").map((e) => `${e.type} ${e.tool ?? e.name}`));
  await until(async () => (await tools()).length >= 4, 10000, "the strokes").catch(() => {});
  assert.deepEqual((await tools()).sort(), ["stroke Eraser Tool", "stroke Pen Tool", "tool Eraser Tool", "tool Pen Tool"]);
});

run("answering or opening hints doesn't offset the scratchpad from the question", { hints: 400 }, async (h) => {
  const gaps = () => h.page.evaluate(() => {
    const qTop = document.querySelector("#text").getBoundingClientRect().top;
    return [...document.querySelectorAll("#drawing-area-shapes-group > path")].map((p) => Math.round(p.getBoundingClientRect().top - qTop));
  });
  await open(h);
  await stroke(h, 200, 150, 40);
  const [before] = await gaps();
  await open(h);
  await h.answer("1");
  await h.page.click('[data-testid="exercise-skip-button"]'); // "Hints": grows the exercise by 400 px
  await sleep(300);
  await open(h);
  const [after] = await gaps();
  assert.ok(Math.abs(after - before) <= 1, `existing stroke moved from ${before} to ${after}`);
  await stroke(h, 260, 150, 40);
  const [, second] = await gaps();
  assert.ok(Math.abs(second - before) <= 1, `new stroke at ${second}, expected ${before}`);
});

for (const [what, before] of [["right after the press", 0], ["in the middle", 3]])
  run(`a line keeps its shape, and its place beside the question, when the page moves up and grows ${what}`, { hints: 400 }, async (h) => {
    await h.page.evaluate(() => document.querySelector("#app").insertAdjacentHTML("beforebegin", `<div id="strip" style="height:80px">Strip</div>`));
    await open(h);
    await stroke(h, 200, 300, 40); // an earlier line
    const lines = () => h.page.evaluate(() => {
      const top = document.querySelector("#text").getBoundingClientRect().top;
      return [...document.querySelectorAll("#drawing-area-shapes-group > path")].map((p) => { const b = p.getBoundingClientRect(); return [b.left, b.top - top, b.width, b.height].map(Math.round).join(" "); });
    });
    const y = 360, x = 200, top = await h.page.evaluate(() => document.querySelector("#text").getBoundingClientRect().top), [earlier] = await lines();
    await h.pen("mousePressed", x, y);
    for (let i = 1; i <= before; i++) await h.pen("mouseMoved", x + 10 * i, y);
    await h.page.evaluate(() => { document.querySelector("#strip").remove(); document.querySelector("#ex").style.height = "462px"; });
    await sleep(200);
    for (let i = before + 1; i <= 6; i++) await h.pen("mouseMoved", x + 10 * i, y);
    await h.pen("mouseReleased", x + 60, y);
    await sleep(200);
    assert.deepEqual(await lines(), [earlier, [x, Math.round(y - top), 60, 0].join(" ")]);
    await stroke(h, 200, 400, 40); // the next one is under the pen
    const moved = await h.page.evaluate(() => document.querySelector("#text").getBoundingClientRect().top);
    assert.equal((await lines())[2], [200, Math.round(400 - moved), 40, 0].join(" "));
  });
