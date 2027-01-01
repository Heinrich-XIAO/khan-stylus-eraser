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
    observeEvent: (_, f) => seen.add(f), unobserveEvent: () => seen.clear(),
    set(list, values = {}) { calc.list = list; calc.expressionAnalysis = values; seen.forEach((f) => f()); } };
  el.__reactFiber$x = { memoizedState: null, return: { memoizedState: { memoizedState: 1, next: { memoizedState: { current: calc }, next: null } }, return: null } };
});
const open = (h, on) => h.page.evaluate((on) => { document.querySelector('[data-testid="desmos-calculator"]').style.display = on ? "block" : "none"; }, on);
const timelines = async (h) => (await h.worker()).evaluate(async () => {
  const [s] = await HistoryDB.sessions();
  return (await HistoryDB.problems(s.id)).sort((a, b) => a.startedAt - b.startedAt).length && (await HistoryDB.timelines(s.id)).sort((a, b) => a.events[0].t - b.events[0].t).map((t) => t.events);
});
// The history as it was kept before 2027: the formulas without the windows, and the graph now and then.
const asBefore = async (h, image) => (await h.worker()).evaluate(async (image) => {
  for (const id of await HistoryDB.problemIds()) {
    const { timeline } = await HistoryDB.record(id);
    await HistoryDB.putRecord({ timeline: { ...timeline, events: timeline.events.filter((e) => e.type !== "window").map((e) => e.type === "calculator" && e.open && image ? { ...e, image } : e) } });
  }
}, image);
async function openHistory(h, image) {
  await asBefore(h, image);
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click("a.row");
  await v.locator(".calc").first().waitFor();
  return v;
}
// A line's words: typeset, they're its label.
const words = (lines) => lines.evaluateAll((all) => all.map((x) => x.querySelector("[aria-label]")?.ariaLabel ?? x.textContent));
const scrub = (v, t) => v.locator(".tl-slider").first().evaluate((s, t) => { s.value = t; s.dispatchEvent(new Event("input")); }, t);
// What it showed, one after another.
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

  await asBefore(h);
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

  const v = await openHistory(h, "data:image/gif;base64,R0lGODlhAQABAAAAACw=");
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
  const financial = (events) => events.filter((e) => e.type === "calculator" && e.which === "financial").map((e) => [e.open, ...(e.formulas ?? []).map((f) => f.text)]);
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
  await asBefore(h);
  const last = await h.context.newPage();
  await last.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await last.click("a.row");
  const box = last.locator(".calc").nth(1);
  await box.waitFor();
  assert.deepEqual(await words(box.locator("li")), ["2+2 = 4"]);
  assert.equal(await box.locator("img").isVisible(), false);
});

// The window Khan Academy has a calculator in, with what a copy of it could get wrong: a border whose color is a
// variable, a graph, a list that's scrolled, a field's text, and styles that depend on what's around it.
const addWindow = (h) => h.page.evaluate(() => {
  document.head.append(Object.assign(document.createElement("style"), { textContent: `
    .around { --line: #7a5; } .around .win { position: absolute; left: 300px; top: 60px; width: 260px; height: 320px; color: #21242c; background: #fff; border: 1px solid #999; border-radius: 8px; box-shadow: 0 4px 8px #0004; transform: translate(20px, 10px); }
    .win .keys { border: 1px solid var(--line); border-top: none; padding: 7px; } .win img { height: auto; max-width: 50%; border: 9px solid red; } .win canvas { width: 200px; height: 80.5px; }
    .win .list { height: 60px; overflow: auto; } .win p { margin: 0; height: 25px; } @keyframes in { from { opacity: 0; } } .win .keys { animation: in 5s both; }` }));
  const around = document.body.appendChild(document.createElement("div"));
  around.className = "around";
  around.innerHTML = '<div class="win" role="dialog"><canvas width="400" height="161"></canvas><div class="list"></div><input><div class="keys">keys</div></div>';
  const el = document.querySelector('[data-testid="desmos-calculator"]'), win = around.firstChild, list = win.querySelector(".list");
  win.append(el);
  Object.assign(el.style, { position: "static", height: "30px", display: "block" });
  win.querySelector(".keys").getAnimations().forEach((a) => a.finish());
  window.lines = (texts) => { // as Desmos does: it draws, then tells
    list.replaceChildren(...texts.map((text) => Object.assign(document.createElement("p"), { textContent: text })));
    list.scrollTop = 999;
    const g = win.querySelector("canvas").getContext("2d");
    g.fillStyle = "#06c"; g.fillRect(0, 0, 400, 161); g.fillStyle = "#fc0"; g.fillRect(10, 10, 30 * texts.length, 50);
    calc.set(texts.map((latex, i) => ({ id: `${i}`, latex, color: "#c00" })));
  };
});

run("the calculator's window is replayed exactly as it looked", {}, async (h) => {
  await addCalculator(h);
  await addWindow(h);
  await sleep(700);
  const moments = [], win = h.page.locator(".win");
  for (const texts of [["y=x"], ["y=x", "2+2", "y=7"], ["y=x", "2+2", "y=7", "a=1", "b=2"]]) {
    await h.page.evaluate((t) => lines(t), texts);
    if (texts.length === 5) await h.page.fill(".win input", "typed");
    await h.page.mouse.move(5, 5);
    await h.page.evaluate(() => document.activeElement.blur());
    await sleep(700);
    const { x, y, width, height } = await win.boundingBox();
    // Without the corners, where the page behind shows.
    moments.push({ t: await h.page.evaluate(() => Date.now()), last: texts.at(-1), live: await h.page.screenshot({ clip: { x: x + 8, y: y + 8, width: width - 16, height: height - 16 } }) });
  }
  // What moves by itself isn't copied over and over.
  await sleep(3000);
  const from = await h.page.evaluate(() => Date.now());
  await h.page.evaluate(async () => { for (let i = 0; i < 10; i++) { document.querySelector(".keys").textContent = `keys ${i}`; await new Promise((r) => setTimeout(r, 100)); } });
  await sleep(600);
  const to = await h.page.evaluate(() => Date.now());
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);

  const kept = (await timelines(h))[0].filter((e) => e.type === "window");
  assert.equal(kept.filter((e) => e.t > from && e.t < to).length, 0);
  assert.equal(typeof kept[0].html, "string");
  assert.ok(kept.slice(1).some((e) => Array.isArray(e.html)), "only what changed is stored");
  const v = await h.context.newPage(), errors = [];
  await v.setViewportSize({ width: 1100, height: 1400 });
  v.on("pageerror", (e) => errors.push(e.message));
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click("a.row");
  const crop = v.locator(".calc .frame-crop").first();
  await crop.waitFor();
  for (const { t, live, last } of moments) {
    await scrub(v, t);
    await sleep(500);
    assert.equal(await v.locator(".calc iframe").first().contentFrame().locator(".list p").last().textContent(), last);
    const { x, y, width, height } = await crop.boundingBox();
    const shown = await v.screenshot({ clip: { x: x + 24, y: y + 24, width: width - 48, height: height - 48 } });
    const off = await v.evaluate(async (pngs) => {
      const [a, b] = await Promise.all(pngs.map(async (png) => {
        const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), c = new OffscreenCanvas(i.width, i.height).getContext("2d");
        c.drawImage(i, 0, 0);
        return c.getImageData(0, 0, i.width, i.height);
      }));
      return a.width !== b.width || a.height !== b.height ? `${[a.width, a.height, b.width, b.height]}` : a.data.filter((n, i) => Math.abs(n - b.data[i]) > 12).length;
    }, [live, shown].map((png) => png.toString("base64")));
    assert.equal(off, 0, last);
  }
  assert.equal(await v.locator(".calc li").count(), 0); // no list beside it
  // On a phone it's smaller, rather than cut off.
  await v.setViewportSize({ width: 240, height: 900 });
  await sleep(300);
  const card = await v.locator(".problem").first().boundingBox(), small = await crop.boundingBox();
  assert.ok(small.width < 270 && small.x + small.width <= card.x + card.width + 1, `${small.x + small.width} in ${card.x + card.width}`);
  assert.deepEqual(errors, []);
});
