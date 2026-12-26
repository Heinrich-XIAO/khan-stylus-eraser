// The Desmos calculator in the question history (desmos.js, recorder.js, viewer.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until } = require("./harness.js");
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: "https://www.khanacademy.org/math/c/u1/l/e/a", ...opts }); try { await sleep(500); await fn(h); } finally { await h.close(); } });

// The calculator as Khan Academy has it (looked up 2026-12-26): beside the
// exercise, its object only in the React state of a component above it.
const addCalculator = (h) => h.page.evaluate(() => {
  const el = document.body.appendChild(document.createElement("div"));
  el.dataset.testid = "desmos-calculator";
  el.style.cssText = "position:fixed;left:0;bottom:0;width:200px;height:150px;display:none";
  el.innerHTML = "<button>Help</button>";
  const seen = new Set();
  const calc = window.calc = { list: [], expressionAnalysis: {}, getExpressions: () => calc.list, getState: () => ({ graph: {}, expressions: { list: calc.list } }),
    observeEvent: (_, f) => seen.add(f), unobserveEvent: () => seen.clear(), screenshot: () => `data:image/gif;base64,R0lGODlhAQABAAAAACw=#${calc.list.length}`,
    set(list, values = {}) { calc.list = list; calc.expressionAnalysis = values; seen.forEach((f) => f()); } };
  el.__reactFiber$x = { memoizedState: null, return: { memoizedState: { memoizedState: 1, next: { memoizedState: { current: calc }, next: null } }, return: null } };
});
const open = (h, on) => h.page.evaluate((on) => { document.querySelector('[data-testid="desmos-calculator"]').style.display = on ? "block" : "none"; }, on);
const timelines = async (h) => (await h.worker()).evaluate(async () => {
  const [s] = await HistoryDB.sessions();
  return (await HistoryDB.problems(s.id)).sort((a, b) => a.startedAt - b.startedAt).length && (await HistoryDB.timelines(s.id)).sort((a, b) => a.events[0].t - b.events[0].t).map((t) => t.events);
});
const calculator = (events) => events.filter((e) => e.type === "calculator").map((e) => [e.open, ...(e.formulas ?? []).map((f) => f.latex)]);

run("what the calculator shows is in the history, for each question it was open on", {}, async (h) => {
  await addCalculator(h);
  await sleep(700);
  await open(h, true);
  await sleep(700);
  await h.page.evaluate(() => { calc.set([{ id: "1", latex: "y=x", color: "#c00" }]); calc.set([{ id: "1", latex: "y=x^{2}", color: "#c00" }]); }); // one change, once it settles
  await sleep(600);
  await h.page.click('[data-testid="desmos-calculator"] button'); // not a hint of Khan Academy's
  await h.page.evaluate(() => calc.set([{ id: "1", latex: "y=x^{2}", color: "#c00" }, { id: "2", latex: "\\frac{8}{3}", color: "#00c" }], { 2: { evaluation: { value: 8 / 3 } } }));
  await sleep(600);
  await h.answer("7");
  await h.page.click('button:text-is("Next question")');
  await sleep(600);
  await open(h, false);
  await sleep(800);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  const [first, second] = await timelines(h);
  assert.deepEqual(calculator(first), [[true], [true, "y=x^{2}"], [true, "y=x^{2}", "\\frac{8}{3}"]]);
  assert.deepEqual(calculator(second), [[true, "y=x^{2}", "\\frac{8}{3}"], [false]]);
  assert.ok(!first.some((e) => e.type === "hint"));

  const v = await h.context.newPage(), errors = [];
  v.on("pageerror", (e) => errors.push(e.message));
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click(".row");
  const box = v.locator(".calc").first();
  await box.waitFor();
  assert.deepEqual(await box.locator("li").allInnerTexts(), ["y=x^2", "(8)/(3) = 2.6666667"]);
  // Back to before the first formula.
  await v.locator(".tl-slider").first().evaluate((s, t) => { s.value = t; s.dispatchEvent(new Event("input")); }, first.filter((e) => e.type === "calculator")[1].t - 50);
  assert.deepEqual([await box.isVisible(), await box.locator("li").count()], [true, 0]);
  assert.deepEqual(errors, []);
});

run("a calculator that's never opened leaves nothing in the history", {}, async (h) => {
  await addCalculator(h);
  await sleep(700);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  assert.deepEqual(calculator((await timelines(h))[0]), []);
});
