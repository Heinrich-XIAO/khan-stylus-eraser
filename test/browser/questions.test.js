// Graphs, math fields and first pen lines (content.js), course levels, bonus question and breaks (feed.js,
// feed-core.js, background.js). The question markup copies what Perseus 96.0.1 renders.
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`, DAY = 864e5;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + (opts.cfg?.question ? EX("a") : COURSE), ...opts }); try { await fn(h); } finally { await h.close(); } });
const focusOn = (h) => h.page.evaluate(() => document.documentElement.classList.contains("ka-stylus-focus"));
const padOpen = (h) => h.page.evaluate(() => document.querySelector('[data-testid="drawing-area"]').style.display !== "none");
const path = (h) => new URL(h.page.url()).pathname;
const start = async (h) => { await h.feed(".launch").click(); await h.page.waitForSelector("#answer"); await until(() => h.feed(".left").innerText().then((t) => /left|last/.test(t)), 5000, "the feed's bar"); };

// Perseus's "add points" graph: a press anywhere on it adds a point, through the click event of this <rect>, which has
// pointer-events: all and cursor: crosshair (UnlimitedPointGraph and UnlimitedPolygonGraph, Perseus 96.0.1).
const ADD = `<svg width="400" height="300"><rect data-testid="unlimited-point-graph-add-target" id="graph" x="0" y="0" width="400" height="300" style="fill:none;pointer-events:all;cursor:crosshair"
    onclick="window.__points=(window.__points||0)+1"/></svg>`;
for (const pointerType of ["pen", "mouse"]) run(`a press with the ${pointerType} on a graph that takes points adds a point`, { cfg: { question: ADD } }, async (h) => {
  assert.ok(await focusOn(h));
  const b = await h.page.locator("#graph").boundingBox();
  await h.pen("mousePressed", b.x + 150, b.y + 100, { pointerType }); await h.pen("mouseReleased", b.x + 150, b.y + 100, { force: 0, pointerType });
  await sleep(500);
  assert.deepEqual([await h.page.evaluate(() => window.__points ?? 0), await padOpen(h)], [1, false], "[points added, scratchpad opened]");
});

// Perseus's number line puts its dot wherever it is pressed: a mousedown on a transparent <rect> that sets no cursor (addMouseLayer
// and NumberLine). Only the 48 px around the dot itself have cursor: move.
const NUMBER_LINE = `<div class="perseus-widget-interactive-number-line"><div class="graphie" style="position:relative;width:460px;height:80px"><svg width="460" height="80">
    <rect id="graph" width="460" height="80" fill="transparent" opacity="0" onmousedown="window.__dot=true"/></svg></div></div>`;
for (const pointerType of ["pen", "mouse"]) run(`a press with the ${pointerType} on a number line puts the dot there`, { cfg: { question: NUMBER_LINE } }, async (h) => {
  assert.ok(await focusOn(h));
  const b = await h.page.locator("#graph").boundingBox();
  await h.pen("mousePressed", b.x + 300, b.y + 40, { pointerType }); await h.pen("mouseReleased", b.x + 300, b.y + 40, { force: 0, pointerType });
  await sleep(500);
  assert.deepEqual([await h.page.evaluate(() => !!window.__dot), await padOpen(h)], [true, false], "[dot placed, scratchpad opened]");
});

// Perseus's math field tells the page its value 100 ms after the last change (debounce around MathQuill's edit handler).
const MATH = `<input type="hidden" id="answer" value=""><span class="perseus-math-input mq-editable-field mq-math-mode"><span class="mq-textarea"><textarea id="mq" style="width:120px;height:20px"
    oninput="clearTimeout(window.__t);window.__t=setTimeout(()=>{document.getElementById('answer').value=this.value},100)"></textarea></span></span>`;
run("Enter right after the last digit in a math field checks the whole answer", { cfg: { question: MATH, answer: "12" } }, async (h) => {
  await h.page.focus("#mq");
  await h.page.keyboard.press("1"); await sleep(250);
  await h.page.keyboard.press("2"); await sleep(30); await h.page.keyboard.press("Enter");
  await sleep(600);
  assert.equal(await h.page.inputValue("#mq"), "12");
  assert.deepEqual((await h.log()).filter((l) => /^check/.test(l)), ["check 12"]);
});

// Perseus lays a <button> over a question's picture (ZoomImageButton), and a choice is picked by a click anywhere in its row.
const PICTURE = `<figure style="margin:0;position:relative;width:400px;height:250px;background:#eef"><button type="button" id="on" aria-label="Make image bigger"
    style="position:absolute;inset:0;width:100%;height:100%;cursor:zoom-in;background:none;border:0" onclick="window.__pressed='zoom'"></button></figure>`;
const CHOICES = `<ul data-widget="radio" style="list-style:none;padding:0;width:500px"><li style="height:44px" id="on" onclick="window.__pressed='picked A'"><button type="button">A</button> 3 apples</li></ul>`;
for (const [what, question] of [["the question's picture", PICTURE], ["an answer choice", CHOICES]]) run(`a pen line drawn across ${what} is drawn`, { cfg: { question } }, async (h) => {
  const b = await h.page.locator("#on").boundingBox();
  await h.pen("mousePressed", b.x + 60, b.y + 25);
  for (let i = 1; i <= 6; i++) { await h.pen("mouseMoved", b.x + 60 + 25 * i, b.y + 25); await sleep(15); }
  await h.pen("mouseReleased", b.x + 210, b.y + 25, { force: 0 });
  await sleep(700);
  assert.deepEqual([(await h.strokes()).length, await h.page.evaluate(() => window.__pressed ?? "")], [1, ""], "[lines drawn, what the page took it for]");
});

// The real course page shows its skills, then asks for the learner's progress (seen signed out, 2026-12-24).
run("levels that show a moment after the course's skills don't make the feed forget what's done", {
  at: KHAN + "/",
  cfg: { levelsMs: 500, levels: { a: "familiar", b: "mastered" } },
  storage: { courses: course([skill("a", "u1", 2), skill("b", "u1", 4), skill("c"), skill("d")].map((s) => ({ ...s, levelAt: s.level ? Date.now() - 9 * DAY : 0 }))),
    skills: { a: { path: EX("a"), title: "Skill a", course: COURSE, sets: [{ at: Date.now() - DAY, right: 6, total: 7 }] } } },
}, async (h) => {
  await h.page.goto(KHAN + COURSE); await sleep(1500);
  const [a, b] = (await h.storage("courses"))[COURSE].skills;
  await start(h);
  assert.deepEqual([path(h), a.levelAt < Date.now() - 8 * DAY, b.levelAt < Date.now() - 8 * DAY], [EX("c"), true, true], "[the next new skill, a's and b's levels count as nine days old]");
});

run("a bonus question that takes a second to load is still part of the set", { cfg: { bonus: true, bonusMs: 1000 } }, async (h) => {
  await start(h); await h.doSet(1);
  await h.page.click('button:text-is("Bonus question")'); await sleep(2000);
  assert.equal(await h.feed(".sheet").isVisible(), false, "no sheet over the bonus question");
});

run("a set finished after a long break counts as one", { at: KHAN + EX("a") }, async (h) => {
  const next = async () => { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(300); await h.page.click('[data-testid="exercise-next-question"]'); await sleep(400); };
  await sleep(400); await next(); await next();
  await h.page.goto(KHAN + "/"); await sleep(400); // off to dinner, 70 minutes
  await (await h.worker()).evaluate(async () => { const [s] = await HistoryDB.sessions(); for (const p of await HistoryDB.problems(s.id)) await HistoryDB.save({ ...s, startedAt: s.startedAt - 42e5, updatedAt: s.updatedAt - 42e5 }, p); });
  await h.page.goto(KHAN + EX("a")); await sleep(600); // Khan Academy carries on at question 3
  await next(); await next();
  await h.page.goto(KHAN + COURSE); await sleep(400); await start(h);
  assert.deepEqual([(await h.storage("skills")).a.sets.map((s) => [s.right, s.total]), path(h)], [[[4, 4]], EX("b")]);
});

const right = async (h) => { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(400); await h.page.click('[data-testid="exercise-next-question"]'); await sleep(300); };
const stop = async (h) => { await sleep(400); await h.feed(".stop").click(); await h.feed('.do button:text-is("Done")').click(); await sleep(800); };

run("the feed goes on with a set stopped on its missed last question", {}, async (h) => {
  await start(h); for (let i = 0; i < 3; i++) await right(h);
  await h.answer("1"); await h.page.waitForSelector('button:text-is("Try again")'); // question 4, missed
  await stop(h);
  await h.page.goto(KHAN + "/"); await sleep(500); // the next session, on a freshly loaded page
  await h.feed(".launch").click(); await h.page.waitForSelector("#answer"); await sleep(3000);
  const bar = (await h.feed(".bar .left").innerText()).trim();
  await h.page.fill("#answer", "7"); await h.tablet("bottom"); await sleep(400);
  assert.deepEqual([path(h), bar, (await h.log()).filter((l) => /^check/.test(l))], [EX("a"), "10 min left", ["check 7"]], "[exercise, the feed's bar after 3 s, what the tablet key checked]");
});

run("a set stopped halfway and finished outside the feed counts as finished", {}, async (h) => {
  await start(h); await right(h); await right(h); await stop(h); // 2 of 4
  await h.page.goto(KHAN + EX("a")); await sleep(600); await right(h); await right(h); // the other two, without the feed
  const history = await (await h.worker()).evaluate(async () => (await latestResults()).map((r) => [r.slug, r.right, r.answered]));
  await h.page.goto(KHAN + "/"); await sleep(500); await start(h);
  assert.deepEqual([history, path(h)], [[["a", 4, 4]], EX("b")], "[the history's practices, what the feed deals]");
});

run("skipping the bonus question doesn't make the set worse", { cfg: { bonus: true } }, async (h) => {
  await start(h); await h.doSet(1); await sleep(300);
  await h.page.click('button:text-is("Bonus question")'); await h.page.waitForSelector("#answer"); await sleep(500);
  await h.page.click('[data-testid="exercise-skip-button"]');
  await until(() => h.feed(".sheet").isVisible(), 5000, "the sheet");
  assert.deepEqual((await h.storage("skills")).a.sets.map((s) => [s.right, s.total]), [[3, 4]]);
});

run("an update with an old course tab open doesn't bring back its old levels", { cfg: { levels: { a: "familiar" } }, storage: { courses: course([skill("a"), skill("b")]) } }, async (h) => {
  const level = async () => (await h.storage("courses"))[COURSE].skills[0].level;
  assert.equal(await level(), 2, "tab 1");
  h.state.cfg = { levels: { a: "proficient" } }; // after practising in tab 2
  const two = await h.context.newPage(); await two.goto(KHAN + COURSE); await sleep(800);
  assert.equal(await level(), 3, "tab 2");
  await two.goto(KHAN + "/"); await sleep(400);
  await h.hotReload();
  assert.equal(await level(), 3, "after an update of the extension");
});
