// Pen, keys and focus mode (content.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep } = require("./harness.js");
const EX = "https://www.khanacademy.org/math/c/u1/l/e/a";
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: EX, ...opts }); try { await fn(h); } finally { await h.close(); } });

async function stroke(h, x, y, forces = [0.6, 0.6, 0.6, 0.6], opts = {}) {
  await h.pen("mousePressed", x, y, { force: 0.6, ...opts });
  for (const [i, force] of forces.entries()) await h.pen("mouseMoved", x + 10 * (i + 1), y, { force, ...opts });
  await h.pen("mouseReleased", x + 10 * forces.length, y, { force: 0, ...opts });
}

run("two quick strokes while the scratchpad opens: both are drawn", { cfg: { openMs: 300 } }, async (h) => {
  await stroke(h, 200, 150);
  await stroke(h, 200, 200);
  await sleep(1200);
  assert.deepEqual((await h.strokes()).map((s) => s[0]), [[200, 150], [200, 200]]);
});

// Perseus's interactive graph takes drags on this <div>: "aria-hidden and
// carries no role/tabindex" (widgets/interactive-graphs/graphs/components/hitbox.tsx).
const GRAPH = `<div style="position:relative;width:300px;height:200px"><svg width="300" height="200"></svg>
  <div aria-hidden="true" data-testid="movable-point__hitbox" id="handle" style="position:absolute;left:100px;top:80px;width:48px;height:48px;touch-action:none;cursor:grab"
    onpointerdown="window.__drag='down'" onpointermove="if(window.__drag)window.__drag='moved'"></div></div>`;
// Perseus's sorter, matcher and orderer cards (components/sortable.tsx).
const SORTER = `<ul class="perseus-sortable"><li id="handle" class="perseus-sortable-draggable" style="cursor:pointer;width:120px;height:40px"
    onmousedown="window.__drag='down'" onmousemove="if(window.__drag)window.__drag='moved'">Card</li></ul>`;
// Number lines and older graphs (interactive2/movable-point.tsx).
const LINE = `<svg width="300" height="60"><circle id="handle" cx="100" cy="30" r="20" style="cursor:move"
    onpointerdown="window.__drag='down'" onpointermove="if(window.__drag)window.__drag='moved'"/></svg>`;
for (const [what, question] of [["graph point", GRAPH], ["sorter card", SORTER], ["number line point", LINE]]) for (const pointerType of ["pen", "mouse"]) {
  run(`dragging a ${what} with the ${pointerType} moves it instead of opening the scratchpad`, { cfg: { question } }, async (h) => {
    if (pointerType === "mouse") assert.ok(await h.page.evaluate(() => document.documentElement.classList.contains("ka-stylus-focus")), "focus mode is on");
    const b = await h.page.locator("#handle").boundingBox();
    await stroke(h, b.x + 10, b.y + 10, undefined, { pointerType });
    await sleep(500);
    assert.deepEqual([await h.page.evaluate(() => window.__drag), await h.strokes()], ["moved", []]);
  });
}

run("a long light end of a stroke is kept when the page was busy", {}, async (h) => {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(300);
  await h.pen("mousePressed", 200, 150);
  await h.pen("mouseMoved", 210, 150);
  await sleep(50);
  // 400 ms of light drawing, delivered in one go after the page was busy.
  const busy = h.page.evaluate(() => { for (const t = performance.now(); performance.now() - t < 700;); });
  await sleep(150);
  const sent = [];
  for (let i = 1; i <= 20; i++) { sent.push(h.pen("mouseMoved", 210 + 10 * i, 150, { force: 0.2 })); await sleep(20); }
  sent.push(h.pen("mouseReleased", 410, 150, { force: 0 }));
  await busy; await Promise.all(sent);
  await sleep(300);
  const [line] = await h.strokes();
  assert.ok(Math.max(...line.map((p) => p[0])) >= 340, `400 ms and 200 px of line drawn with the pen down; the page got ${JSON.stringify(line)}`);
});

run("Enter on a focused 'Get a hint' button gives the hint, not Check", {}, async (h) => {
  await h.page.fill("#answer", "1");
  while (await h.page.evaluate(() => document.activeElement.id) !== "hint") await h.page.keyboard.press("Tab");
  await h.page.keyboard.press("Enter");
  await sleep(200);
  assert.deepEqual((await h.log()).filter((l) => /hint|check/.test(l)), ["hint"]);
});

run("the tablet's bottom key presses one button, not also one in an embedded frame", {
  cfg: { iframe: '<iframe src="/embedded" width="300" height="80"></iframe>' },
  html: (url) => url.pathname === "/embedded" && `<button onclick="parent.__inner = 1">Start</button>`,
}, async (h) => {
  await h.page.fill("#answer", "7");
  await h.tablet("bottom");
  await sleep(300);
  assert.ok((await h.log()).includes("check 7"));
  assert.equal(await h.page.evaluate(() => window.__inner), undefined);
});

run("a tap on a button while the scratchpad opens still works", { cfg: { openMs: 400 } }, async (h) => {
  await stroke(h, 200, 150);
  const b = await h.page.locator("#hint").boundingBox();
  await stroke(h, b.x + 5, b.y + 5, []);
  await sleep(900);
  assert.ok((await h.log()).includes("hint"));
  assert.equal((await h.strokes()).length, 1);
});

run("after a page load, the tablet key still leaves the fullscreen it made", {}, async (h) => {
  const win = async () => (await h.worker()).evaluate(async () => (await chrome.windows.getAll())[0].state);
  await sleep(500);
  await h.tablet("second"); await sleep(300); await h.tablet("second");
  for (let i = 0; i < 40 && await win() !== "fullscreen"; i++) await sleep(100);
  assert.equal(await win(), "fullscreen");
  await h.page.reload();
  await sleep(800);
  await h.tablet("second");
  await sleep(800);
  assert.equal(await win(), "normal");
});
