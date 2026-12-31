// Pen, keys and focus mode (content.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until } = require("./harness.js");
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

for (const pointerType of ["pen", "mouse"]) {
  // Move from one place to another in 80 ms, press there, and tell whether the scratchpad opened.
  const pressAfter = async (h, [x0, y0], [x, y], restMs = 0) => {
    await sleep(500); // times from before the page loaded don't count
    const start = Date.now() - 450, at = (ms) => ({ pointerType, timestamp: (start + ms) / 1000 }); // set times, so a slow computer doesn't change the speed
    for (let i = 0; i <= 5; i++) await h.pen("mouseMoved", x0 + (x - x0) * i / 5, y0 + (y - y0) * i / 5, { ...at(16 * i), button: "none", buttons: 0, force: 0 });
    await stroke(h, x, y, [], at(88 + restMs));
    await sleep(400);
    return h.page.locator('[data-testid="drawing-area"]').isVisible();
  };
  const cfg = { question: `<input type="text" id="answer" style="position:absolute;left:300px;top:200px;width:100px;height:30px;box-sizing:border-box">` };
  for (const [what, from, to, rest, opens] of [
    ["just beside an answer field", [100, 0], [-15, 15], 300, false],
    ["on the way to an answer field", [-200, 15], [-80, 15], 0, false],
    ["on a way that crosses an answer field", [50, -200], [50, -50], 0, false],
    ["at rest away from an answer field", [-200, 15], [-80, 15], 300, true],
    ["moving away from an answer field", [-40, 15], [-150, 15], 0, true],
    ["moving past an answer field", [-200, -60], [-80, -60], 0, true],
  ]) run(`a ${pointerType} press ${what} ${opens ? "opens" : "doesn't open"} the scratchpad`, { cfg }, async (h) => {
    const b = await h.page.locator("#answer").boundingBox();
    assert.equal(await pressAfter(h, [b.x + from[0], b.y + from[1]], [b.x + to[0], b.y + to[1]], rest), opens);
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

// Two strokes on the open scratchpad, then right presses; which strokes are left, by where they begin.
async function afterRight(h, ...presses) {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(200);
  await stroke(h, 200, 150);
  await stroke(h, 200, 250);
  for (const [x, y, forces, restMs = 120] of presses) { await stroke(h, x, y, forces, { button: "right" }); await sleep(restMs); }
  await sleep(300);
  assert.equal(await h.page.getAttribute('[aria-label="Pen Tool"]', "aria-checked"), "true", "the pen is back");
  return h.page.evaluate(() => [...document.querySelectorAll("#drawing-area-shapes-group > path")].map((p) => p.getAttribute("d").match(/^M(\d+ \d+)/)[1]));
}
for (const [what, presses, left] of [
  ["a double right click undoes the last stroke", [[500, 350, []], [500, 350, []]], ["200 150"]],
  ["on a stroke too, which it leaves alone", [[210, 150, []], [212, 151, []]], ["200 150"]],
  ["two double right clicks undo two strokes", [[500, 350, []], [500, 350, []], [500, 350, []], [500, 350, []]], []],
  ["a right tap and then a right drag erases", [[180, 350, []], [180, 250, [1, 1, 1]]], ["200 150"]],
  ["a right tap and then a right drag from the same place erases", [[165, 250, []], [165, 250, [1, 1, 1]]], ["200 150"]],
  ["two slow right clicks aren't a double click", [[500, 350, [], 600], [500, 350, []]], ["200 150", "200 250"]],
]) run(`right button: ${what}`, { cfg: { undo: true } }, async (h) => assert.deepEqual(await afterRight(h, ...presses), left));

// Khan Academy's exercise tools: one button, whose label changes.
const TOOL = `<button id="tool" style="position:absolute;left:300px;top:200px;width:150px;height:40px"
  onclick="window.__clicks=(window.__clicks||0)+1;this.textContent=this.textContent==='Show Calculator'?'Hide Calculator':'Show Calculator'">Show Calculator</button>`;
for (const pointerType of ["pen", "mouse"]) run(`a ${pointerType} tap on "Show Calculator", and on "Hide Calculator", goes through the open scratchpad`, { cfg: { question: TOOL } }, async (h) => {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(300);
  const b = await h.page.locator("#tool").boundingBox(), x = b.x + 40, y = b.y + 20;
  const state = async () => [await h.page.evaluate(() => window.__clicks ?? 0), await h.page.locator("#tool").textContent(), (await h.strokes()).length];
  const cursor = () => h.page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="drawing-area"] svg')).cursor);
  const hover = () => h.pen("mouseMoved", x, y, { pointerType, button: "none", buttons: 0, force: 0 });
  await hover();
  assert.equal(await cursor(), "pointer");
  await stroke(h, x, y, [], { pointerType });
  assert.deepEqual(await state(), [1, "Hide Calculator", 0]);
  await hover();
  assert.equal(await cursor(), "pointer");
  await stroke(h, x, y, [], { pointerType });
  assert.deepEqual(await state(), [2, "Show Calculator", 0]);
});

run("the scratchpad's grid has a gap at the exercise's tools, wherever they move", { cfg: { question: TOOL } }, async (h) => {
  const clip = () => h.page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="drawing-area"] > svg > svg > rect')).clipPath);
  // Whether the grid shows on the button, right beside it, and further away.
  const grid = async () => h.page.evaluate((clip) => {
    const path = clip.match(/"(.*)"/)?.[1], b = document.querySelector("#tool").getBoundingClientRect(), area = document.querySelector('[data-testid="drawing-area"]').getBoundingClientRect();
    const at = (x, y) => !path || new OffscreenCanvas(1, 1).getContext("2d").isPointInPath(new Path2D(path), x - area.left, y - area.top, "evenodd");
    return [at(b.left + 20, b.top + 20), at(b.right + 8, b.top + 20), at(b.left - 4, b.top + 20), at(b.left - 20, b.top + 20)].join();
  }, await clip());
  const gap = (what) => until(async () => (await grid()) === "false,false,false,true", 3000, what);
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await gap("a gap at the button");
  await h.page.evaluate(() => Object.assign(document.querySelector("#tool").style, { top: "320px", width: "190px" }));
  await gap("a gap where the button went");
  // Beside another one, whose gap overlaps its own.
  await h.page.evaluate(() => { const b = document.querySelector("#tool"), other = b.cloneNode(true); Object.assign(other, { id: "other", textContent: "Show table" }); other.style.left = "506px"; b.after(other); });
  await until(async () => (await clip()).match(/M/g)?.length === 2, 3000, "one gap for both");
  await gap("no grid between them");
  // Above a narrower one: the gap is as wide as each, not as the wider one.
  await h.page.evaluate(() => Object.assign(document.querySelector("#other").style, { left: "300px", top: "376px", width: "80px" }));
  await until(async () => (await clip()).match(/M/g)?.length === 4, 3000, "gaps that overlap as three rectangles");
  await gap("a gap at the upper one");
  assert.deepEqual(await h.page.evaluate((clip) => {
    const path = new Path2D(clip.match(/"(.*)"/)[1]), b = document.querySelector("#other").getBoundingClientRect(), area = document.querySelector('[data-testid="drawing-area"]').getBoundingClientRect();
    return [[20, 20], [20, -8], [120, 20]].map(([x, y]) => new OffscreenCanvas(1, 1).getContext("2d").isPointInPath(path, b.left + x - area.left, b.top + y - area.top, "evenodd"));
  }, await clip()), [false, false, true]);
  await h.page.evaluate(() => document.querySelectorAll("#tool, #other").forEach((b) => b.remove()));
  await until(async () => (await clip()) === "none", 3000, "the whole grid without the button");
});

// Perseus's explanation widget: its label is the question's own, and its arrow flips.
const FOLD = `<button id="tool" aria-expanded="false" aria-controls="constants" style="position:absolute;left:300px;top:200px;width:300px;height:32px"
  onclick="this.setAttribute('aria-expanded',this.getAttribute('aria-expanded')==='false')">AP Chemistry equations and constants</button><div id="constants"></div>`;
run("something that unfolds in the question can be tapped through the open scratchpad, and the grid has a gap there", { cfg: { question: FOLD } }, async (h) => {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await until(() => h.page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="drawing-area"] > svg > svg > rect')).clipPath.match(/M/g)?.length === 2), 3000, "a gap in the grid");
  const b = await h.page.locator("#tool").boundingBox(), x = b.x + 40, y = b.y + 16;
  const state = async () => [await h.page.locator("#tool").getAttribute("aria-expanded"), (await h.strokes()).length];
  await stroke(h, x, y, []);
  assert.deepEqual(await state(), ["true", 0]);
  await stroke(h, x, y, []);
  assert.deepEqual(await state(), ["false", 0]);
  await stroke(h, x, y);
  await sleep(100);
  assert.deepEqual(await state(), ["false", 1]);
});

// Khan Academy's hints: the button for the next one is under them.
const HINTS = `<div style="position:absolute;left:300px;top:200px"><div class="perseus-hint-renderer" style="height:60px">The first hint</div><button id="tool" rel="button" style="width:200px;height:40px"
  onclick="this.insertAdjacentHTML('beforebegin','<div class=&quot;perseus-hint-renderer&quot; style=&quot;height:60px&quot;>One more</div>')">Get another hint (1/5)</button></div>`;
run('"Get another hint" can be tapped through the open scratchpad, and its gap in the grid follows it down', { cfg: { question: HINTS } }, async (h) => {
  const hole = () => h.page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="drawing-area"] > svg > svg > rect')).clipPath.match(/M/g)?.length === 2
    && getComputedStyle(document.querySelector('[data-testid="drawing-area"] > svg > svg > rect')).clipPath.split("M")[2]);
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await until(hole, 3000, "a gap in the grid");
  const before = await hole(), b = await h.page.locator("#tool").boundingBox();
  await stroke(h, b.x + 40, b.y + 20, []);
  assert.deepEqual([await h.page.locator(".perseus-hint-renderer").count(), (await h.strokes()).length], [2, 0]);
  await until(async () => { const now = await hole(); return now && now !== before; }, 3000, "the gap where the button went");
  const c = await h.page.locator("#tool").boundingBox();
  assert.equal(c.y, b.y + 60);
  await stroke(h, c.x + 40, c.y + 20);
  await sleep(100);
  assert.deepEqual([await h.page.locator(".perseus-hint-renderer").count(), (await h.strokes()).length], [2, 1]);
});

run('a line from "Show Calculator" is drawn whole on the open scratchpad', { cfg: { question: TOOL } }, async (h) => {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(300);
  const b = await h.page.locator("#tool").boundingBox(), x = b.x + 40, y = b.y + 20;
  await stroke(h, x, y);
  await sleep(100);
  const [line, ...more] = await h.strokes();
  assert.deepEqual([line[0], line.at(-1), more], [[x, y], [x + 40, y], []]);
  assert.equal(await h.page.locator("#tool").textContent(), "Show Calculator");
});
