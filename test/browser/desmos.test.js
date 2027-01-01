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
  await v.click("a.row");
  await v.locator(".calc").first().waitFor();
  return v;
}
// A line's words: typeset, they're its label.
const words = (lines) => lines.evaluateAll((all) => all.map((x) => x.querySelector("[aria-label]")?.ariaLabel ?? x.textContent));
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
  await v.click("a.row");
  const box = v.locator(".calc").first();
  await box.waitFor();
  assert.deepEqual(await words(box.locator("li")), ["y=x^2", "(8)/(3) = 2.666666667"]);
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
    assert.deepEqual(await words(line), [e.formulas[0].latex]);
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
  assert.deepEqual(await box.locator("tr").evaluateAll((rows) => rows.map((r) => [...r.cells].map((c) => c.querySelector("[aria-label]")?.ariaLabel ?? c.textContent))), [["x_1", "y_1"], ["1", "2"], ["2", "(1)/(2)"]]);
  assert.match((await words(box.locator("li")))[1], /m = 2\.5, b = -0\.66667/);
  assert.equal((await words(box.locator("li")))[2], "y_1\\sim cx_1".replace("\\", "")); // no fit
});

run("a calculator that's never opened leaves nothing in the history", {}, async (h) => {
  await addCalculator(h);
  await sleep(700);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  assert.deepEqual(calculator((await timelines(h))[0]), []);
});

// The scientific and four-function calculators (looked up 2026-12-30): no
// graph, and none of the graphing one's getExpressions, expressionAnalysis,
// screenshot or observe. Results are in the model.
const addBasicCalculator = (h) => h.page.evaluate(() => {
  const el = document.body.appendChild(document.createElement("div"));
  el.dataset.testid = "desmos-calculator";
  el.style.cssText = "position:fixed;left:0;bottom:0;width:200px;height:150px;visibility:hidden"; // as on a small screen
  const seen = new Set();
  const calc = window.calc = { list: [], controller: { model: { _evaluations: {} } }, getState: () => ({ expressions: { list: calc.list }, settings: { degreeMode: true } }),
    observeEvent: (_, f) => seen.add(f), unobserveEvent: () => seen.clear(),
    set(lines) {
      calc.list = [...lines.map(([latex], i) => ({ id: `${i + 1}`, latex, displayAsFraction: false })), { id: `${lines.length + 1}`, latex: "", displayAsFraction: false }];
      calc.controller.model._evaluations = Object.fromEntries(lines.map(([, value], i) => [i + 1, { typedConstantValue: { value } }]));
      seen.forEach((f) => f());
    } };
  el.__reactFiber$x = { memoizedState: { memoizedState: { current: calc }, next: null }, return: null };
});
const see = (h, on) => h.page.evaluate((on) => { document.querySelector('[data-testid="desmos-calculator"]').style.visibility = on ? "visible" : "hidden"; }, on);

run("the scientific and four-function calculators are in the history, with their results and without a graph", {}, async (h) => {
  await addBasicCalculator(h);
  await sleep(700);
  await see(h, true);
  await sleep(700);
  await h.page.evaluate(() => calc.set([["3\\times4.5", 13.5]]));
  await sleep(600);
  await h.page.evaluate(() => calc.set([["3\\times4.5", 13.5], ["\\operatorname{ans}\\div7", 13.5 / 7], ["\\frac{1}{0}", Infinity]]));
  await sleep(600);
  await see(h, false);
  await sleep(800);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(400);
  const [first] = await timelines(h);
  assert.deepEqual(calculator(first), [[true], [true, "3\\times4.5"], [true, "3\\times4.5", "\\operatorname{ans}\\div7", "\\frac{1}{0}"], [false]]);

  const v = await openHistory(h), box = v.locator(".calc").first();
  assert.deepEqual(await words(box.locator("li")), ["3×4.5 = 13.5", "ans÷7 = 1.928571429", "(1)/(0)"]);
  assert.equal(await box.locator("img").isVisible(), false);
  await until(async () => await box.locator("li svg").count() === 3, 5000, "the lines typeset");
  await scrub(v, first.filter((e) => e.formulas?.length)[0].t + 1);
  assert.deepEqual(await words(box.locator("li")), ["3×4.5 = 13.5"]);
});

// The financial calculators as Khan Academy has them (looked up 2026-12-30):
// a form each, all but one folded away with visibility.
const addFinancial = (h) => h.page.evaluate(() => {
  const el = document.body.appendChild(document.createElement("div"));
  el.id = "financial";
  el.style.cssText = "position:fixed;right:0;top:80px;width:300px;display:none";
  const field = (id, label) => `<label for="${id}">${label}</label><input id="${id}" type="number">`;
  el.innerHTML = `<form id="monthlyPayment">${field(":r1:loanAmount-field", "Loan Amount")}${field(":r1:interestRate-field", "Interest Rate")}${field(":r1:loanTerm-field", "Loan Term")}
      <button type="button" role="combobox">Years</button><output><h3>Monthly Payment</h3><span>$</span></output></form>
    <form id="timeToPayOff" style="visibility:hidden">${field(":r2:loanAmount-field", "Loan Amount")}<output><h3>Time to Pay Off (Months)</h3><span>\u200b</span></output></form>`;
});

run("the financial calculators are in the history, beside Desmos", {}, async (h) => {
  await addCalculator(h);
  await addFinancial(h);
  await sleep(700);
  await open(h, true);
  await h.page.evaluate(() => { document.getElementById("financial").style.display = "block"; });
  await sleep(700);
  await h.page.evaluate(() => calc.set([{ id: "1", latex: "y=x", color: "#c00" }]));
  await h.page.fill("#monthlyPayment input >> nth=0", "2000");
  await sleep(700);
  await h.page.fill("#monthlyPayment input >> nth=1", "5");
  await h.page.fill("#monthlyPayment input >> nth=2", "24");
  await h.page.evaluate(() => { document.querySelector("#monthlyPayment button").textContent = "Months"; document.querySelector("#monthlyPayment span").textContent = "$87.74"; });
  await sleep(700);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await h.page.click('button:text-is("Next question")');
  await sleep(500);
  await h.page.evaluate(() => { document.getElementById("financial").style.display = "none"; });
  await sleep(800);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(400);
  const filled = ["Loan Amount: 2000", "Interest Rate: 5", "Loan Term: 24 Months", "Monthly Payment: $87.74"];
  const financial = (events) => events.filter((e) => e.which === "financial").map((e) => [e.open, ...(e.formulas ?? []).map((f) => f.text)]);
  const [first, second] = await timelines(h);
  assert.deepEqual([financial(first)[0], financial(first)[1], financial(first).at(-1)], [[true], [true, "Loan Amount: 2000"], [true, ...filled]]);
  assert.deepEqual(financial(second), [[true, ...filled], [false]]);
  assert.deepEqual(calculator(first.filter((e) => !e.which)), [[true], [true, "y=x"]]);
  assert.ok(calculator(second.filter((e) => !e.which)).every(([on]) => on)); // hiding the one isn't hiding the other

  const v = await openHistory(h), boxes = v.locator(".timeline").first().locator(".calc");
  assert.deepEqual(await boxes.locator("strong").allInnerTexts(), ["Calculator", "Financial Calculators"]);
  assert.deepEqual(await words(boxes.nth(1).locator("li")), filled);
  assert.deepEqual(await words(boxes.nth(0).locator("li")), ["y=x"]);
});

run("a question that comes with another kind of calculator doesn't keep the last one's graph", {}, async (h) => {
  await addCalculator(h);
  await sleep(700);
  await open(h, true);
  await sleep(700);
  await h.page.evaluate(() => calc.set([{ id: "1", latex: "y=x", color: "#c00" }]));
  await sleep(600);
  await h.answer("7");
  await h.page.click('button:text-is("Next question")');
  await sleep(300);
  await h.page.evaluate(() => document.querySelector('[data-testid="desmos-calculator"]').remove());
  await addBasicCalculator(h);
  await see(h, true);
  await sleep(800);
  await h.page.evaluate(() => calc.set([["2+2", 4]]));
  await sleep(600);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(400);
  const second = (await timelines(h))[1].filter((e) => e.type === "calculator");
  assert.deepEqual(calculator(second), [[true, "y=x"], [false], [true], [true, "2+2"]]);
  const last = await h.context.newPage();
  await last.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await last.click("a.row");
  const box = last.locator(".calc").nth(1);
  await box.waitFor();
  assert.deepEqual(await words(box.locator("li")), ["2+2 = 4"]);
  assert.equal(await box.locator("img").isVisible(), false);
});
