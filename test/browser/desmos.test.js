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
async function openHistory(h) {
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click(".row");
  await v.locator(".calc").first().waitFor();
  return v;
}
const scrub = (v, t) => v.locator(".tl-slider").first().evaluate((s, t) => { s.value = t; s.dispatchEvent(new Event("input")); }, t);
// What it showed, one after another; an event can also have only a newer picture.
const calculator = (events) => events.filter((e) => e.type === "calculator").map((e) => [e.open, ...(e.formulas ?? []).map((f) => f.latex)])
  .filter((c, i, all) => JSON.stringify(c) !== JSON.stringify(all[i - 1]));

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

run("a formula is replayed as it was typed, and the last of it isn't lost to Next or to closing", {}, async (h) => {
  await addCalculator(h);
  await sleep(700);
  await open(h, true);
  await sleep(700);
  const typed = ["y", "y=", "y=x", "y=x+", "y=x+1"];
  for (const latex of typed) { await h.page.evaluate((latex) => calc.set([{ id: "1", latex, color: "#c00" }]), latex); await sleep(220); } // never settles
  await sleep(500);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await h.page.evaluate(() => { calc.set([{ id: "1", latex: "y=9", color: "#c00" }]); document.querySelector('[data-testid="exercise-next-question"]').click(); });
  await sleep(700);
  await h.page.evaluate(() => { calc.set([{ id: "1", latex: "y=10", color: "#c00" }]); document.querySelector('[data-testid="desmos-calculator"]').style.display = "none"; });
  await sleep(900);
  const [first, second] = await timelines(h);
  assert.deepEqual(calculator(first).map((c) => c[1]).filter(Boolean), [...typed, "y=9"]);
  assert.deepEqual(calculator(second), [[true, "y=9"], [true, "y=10"], [false]]);
  const last = first.findLast((e) => e.type === "calculator");
  assert.equal(last.state.expressions.list[0].latex, "y=9"); // what Desmos' setState takes

  const v = await openHistory(h);
  const line = v.locator(".calc").first().locator("li");
  for (const e of first.filter((e) => e.formulas?.length)) {
    await scrub(v, e.t + 1);
    assert.equal(await line.innerText(), e.formulas[0].latex);
    assert.match(await v.locator(".calc img").first().getAttribute("src"), /^data:/);
  }
});

run("tables and regressions are in the history", {}, async (h) => {
  await addCalculator(h);
  await sleep(700);
  await open(h, true);
  await sleep(700);
  await h.page.evaluate(() => calc.set([
    { id: "1", type: "table", columns: [{ latex: "x_1", values: ["1", "2"], color: "#00c" }, { latex: "y_1", values: ["2", "\\frac{1}{2}"], color: "#c00" }] },
    { id: "2", latex: "y_1\\sim mx_1+b", color: "#0c0", regressionParameters: { m: 2.5, b: -2 / 3 } },
    { id: "3", latex: "y_1\\sim cx_1", color: "#0cc", regressionParameters: { c: NaN } }]));
  await sleep(600);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(400);
  const v = await openHistory(h), box = v.locator(".calc").first();
  assert.deepEqual(await box.locator("tr").evaluateAll((rows) => rows.map((r) => [...r.cells].map((c) => c.textContent))), [["x_1", "y_1"], ["1", "2"], ["2", "(1)/(2)"]]);
  assert.match(await box.locator("li").nth(1).innerText(), /m = 2\.5, b = -0\.66667/);
  assert.equal(await box.locator("li").nth(2).innerText(), "y_1\\sim cx_1".replace("\\", "")); // no fit
});

run("a calculator that's never opened leaves nothing in the history", {}, async (h) => {
  await addCalculator(h);
  await sleep(700);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  assert.deepEqual(calculator((await timelines(h))[0]), []);
});
