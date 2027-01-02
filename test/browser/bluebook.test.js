// The AP exams' calculator in place of Khan Academy's (bluebook.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", STATS = "/math/ap-statistics/u1/l/e/a", PHYSICS = "/science/ap-physics-2/u1/l/e/a";
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + STATS, ...opts }); try { await sleep(500); await fn(h); } finally { await h.close(); } });

// Khan Academy's calculator (looked up 2027-01-01): its window is on the page
// from the start, hidden by a class of the element around it, or, on a phone,
// by its own. Desmos is the page's, and loads when it's first needed.
const addDesmos = (h) => h.page.evaluate(() => {
  const make = (kind) => (el, options) => {
    const seen = new Set();
    el.innerHTML = `<div class="fake-${kind}" style="height:100%;overflow:hidden"><button>Help</button><canvas width="20" height="20"></canvas><p></p></div>`;
    const calc = { kind, options, list: [], getExpressions: () => calc.list, getState: () => ({ graph: {}, expressions: { list: calc.list } }), expressionAnalysis: {},
      observeEvent: (_, f) => seen.add(f), unobserveEvent: () => seen.clear(), destroy: () => { el.innerHTML = ""; }, focusFirstExpression: () => el.querySelector("button").focus(),
      type(latex) { calc.list = [{ id: "1", latex, color: "#c00" }]; el.querySelector("p").textContent = latex; seen.forEach((f) => f()); } };
    return calc;
  };
  window.Desmos = { GraphingCalculator: make("graphing"), ScientificCalculator: make("scientific"), FourFunctionCalculator: make("four-function") };
  document.querySelector('[data-testid="desmos-calculator"]')?.append(document.createElement("i"));
});
const addKhans = (h, phone) => h.page.evaluate((phone) => {
  document.head.insertAdjacentHTML("beforeend", "<style>.shut-away { display: none } .shut { visibility: hidden }</style>");
  document.body.insertAdjacentHTML("beforeend", `<div><div id="khans" class="${phone ? "" : "shut-away"}"><div role="dialog" class="${phone ? "shut" : ""}" style="position:fixed;left:0;top:0;background:#fff"><p><button aria-label="Hide Calculator">x</button></p><div data-testid="desmos-calculator">Khan's</div></div></div></div><button id="toggle" style="position:fixed;right:0;top:0">Calculator</button>`);
  const press = () => phone ? document.querySelector("#khans > div").classList.toggle("shut") : document.querySelector("#khans").classList.toggle("shut-away");
  document.querySelector("#toggle").onclick = document.querySelector("#khans button").onclick = press;
}, phone);
async function addCalculator(h, phone) { await addKhans(h, phone); await addDesmos(h); }
const press = (h) => h.page.evaluate(() => document.querySelector("#toggle").click());
const ours = (h) => h.page.locator("[data-ka-calculator]");
const visit = (h, path) => h.page.evaluate((path) => { history.pushState(null, "", path); document.body.append(document.createElement("i")); }, path);
// What opens: the kinds of calculator, as named on its switch, and the one that shows.
const offered = (h) => h.page.evaluate(() => {
  const el = document.querySelector("[data-ka-calculator]"), shown = el?.querySelector("[data-ka-desmos]:not([hidden])");
  const khans = getComputedStyle(document.querySelector("#khans > div")).opacity !== "0" && document.querySelector("#khans > div").checkVisibility({ visibilityProperty: true });
  return { khans, ours: !el?.checkVisibility() ? null : shown.kaCalculator.kind, switch: [...el?.querySelectorAll("[data-kind]") ?? []].map((b) => b.textContent) };
});

const GRAPHING = { khans: false, ours: "graphing", switch: [] }, BOTH = { khans: false, ours: "graphing", switch: ["Graphing", "Scientific"] };
const SCIENTIFIC = { khans: false, ours: "scientific", switch: [] }, FOUR_FUNCTION = { khans: false, ours: "four-function", switch: [] }, KHANS = { khans: true, ours: null, switch: [] };
const COURSES = {
  "/math/ap-statistics": GRAPHING, "/math/ap-calculus-ab": GRAPHING, "/math/ap-calculus-bc": GRAPHING, "/math/ap-precalculus": GRAPHING,
  "/science/ap-chemistry-beta": BOTH, "/science/ap-college-physics-1": BOTH, "/science/ap-physics-2": BOTH, "/science/ap-physics-c-mechanics": BOTH,
  "/science/ap-biology": SCIENTIFIC, "/science/ap-college-environmental-science": SCIENTIFIC,
  "/economics-finance-domain/ap-macroeconomics": FOUR_FUNCTION, "/economics-finance-domain/ap-microeconomics": FOUR_FUNCTION,
  // Khan Academy didn't have these two on 2027-01-01.
  "/science/ap-physics-c-electricity-and-magnetism": BOTH, "/economics-finance-domain/ap-business-with-personal-finance": FOUR_FUNCTION,
  // Not AP exams, or ones without a calculator.
  "/math/statistics-probability": KHANS, "/math/get-ready-for-ap-calc": KHANS, "/math/get-ready-for-ap-statistics": KHANS, "/math/precalculus": KHANS, "/science/physics": KHANS, "/computing/ap-computer-science-principles": KHANS,
};
run("each AP course has its exam's calculator, and every other course Khan Academy's", {}, async (h) => {
  await addCalculator(h);
  await press(h);
  // It's open all along: going from one course to another changes it. A quiz, a unit test and a course challenge are the course's too.
  for (const [course, calculator] of Object.entries(COURSES)) for (const path of ["u1/l/e/a", "u1/l/quiz/q", "u1/test/t", "test/x1:course-challenge"]) {
    await visit(h, `${course}/${path}`);
    assert.deepEqual(await offered(h), calculator, `${course}/${path}`);
  }
});

for (const phone of [false, true]) run(`it opens and closes with Khan Academy's button, and keeps what's in it${phone ? ", on a phone" : ""}`, { phone }, async (h) => {
  await addCalculator(h, phone);
  assert.equal(await ours(h).count(), 0, "nothing until it's asked for");
  await press(h);
  assert.deepEqual(await offered(h), GRAPHING);
  const box = await ours(h).boundingBox();
  assert.deepEqual(phone ? box : [box.width, box.height], phone ? { x: 0, y: 0, width: 360, height: 740 } : [391, 644]);
  await h.page.evaluate(() => document.querySelector("[data-ka-desmos]").kaCalculator.type("y=x"));
  await ours(h).getByLabel("Close calculator").click();
  assert.deepEqual([await ours(h).isVisible(), await h.page.evaluate(() => document.querySelector("#khans > div").checkVisibility({ visibilityProperty: true }))], [false, false], "both are closed");
  await press(h);
  assert.equal(await ours(h).locator("p").textContent(), "y=x");
  await press(h);
  assert.equal(await ours(h).isVisible(), false);
});

run("its window is there before Desmos has loaded", {}, async (h) => {
  await addKhans(h);
  await press(h);
  assert.ok(await ours(h).isVisible());
  await addDesmos(h);
  assert.deepEqual(await offered(h), GRAPHING);
});

run("it can be dragged and resized, and stays in reach", {}, async (h) => {
  await addCalculator(h);
  await press(h);
  const drag = async (sel, dx, dy) => {
    const b = await h.page.locator(sel).boundingBox(), x = b.x + b.width / 2, y = b.y + b.height / 2;
    await h.page.mouse.move(x, y);
    await h.page.mouse.down();
    await h.page.mouse.move(x + dx, y + dy, { steps: 4 });
    await h.page.mouse.up();
  };
  const from = await ours(h).boundingBox();
  await drag(".ka-bluebook-bar", -300, 20);
  const at = await ours(h).boundingBox();
  assert.deepEqual([at.x, at.y, at.width, at.height], [from.x - 300, from.y + 20, from.width, from.height]);
  await drag(".ka-bluebook-resize", 60, -100);
  const sized = await ours(h).boundingBox();
  assert.deepEqual([sized.x, sized.y, sized.width, sized.height], [at.x, at.y, at.width + 60, at.height - 100]);
  await drag(".ka-bluebook-bar", 3000, 3000);
  const close = await ours(h).getByLabel("Close calculator").boundingBox();
  assert.ok(close.x + close.width <= 1100 && close.y + close.height <= 760, JSON.stringify(close));
});

run("the question history has it, and its window, through a change of kind", { at: KHAN + PHYSICS }, async (h) => {
  await addCalculator(h);
  await press(h);
  const type = (latex) => h.page.evaluate((latex) => document.querySelector("[data-ka-desmos]:not([hidden])").kaCalculator.type(latex), latex);
  await sleep(700);
  await type("y=x^{2}"); // and at once to the other one
  await ours(h).getByText("Scientific").click();
  assert.equal((await offered(h)).ours, "scientific");
  await sleep(700);
  await type("2+2");
  await sleep(900);
  await ours(h).getByText("Graphing").click();
  assert.equal(await ours(h).locator(".fake-graphing p").textContent(), "y=x^{2}", "each keeps its own");
  await ours(h).locator(".fake-graphing button").click(); // not a hint of Khan Academy's
  await sleep(900);
  await ours(h).getByLabel("Close calculator").click();
  await sleep(700);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  const events = await (await h.worker()).evaluate(async () => (await HistoryDB.timelines((await HistoryDB.sessions())[0].id))[0].events);
  const shown = events.filter((e) => e.type === "calculator").map((e) => e.open ? e.formulas.map((f) => f.latex).join() : "closed").filter((x, i, all) => x && x !== all[i - 1]);
  assert.deepEqual(shown, ["y=x^{2}", "2+2", "y=x^{2}", "closed"], "another kind isn't a closed calculator");
  assert.ok(!events.some((e) => e.type === "hint"));

  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click("a.row");
  const at = (t) => v.locator(".tl-slider").first().evaluate((s, t) => { s.value = t; s.dispatchEvent(new Event("input")); }, t);
  const window = v.frameLocator(".window-over iframe").locator("[data-ka-calculator]");
  for (const [latex, kind] of [["y=x^{2}", "Graphing"], ["2+2", "Scientific"]]) {
    const last = events.findLastIndex((e) => e.formulas?.[0]?.latex === latex);
    await at(events.slice(last + 1).find((e) => e.type === "calculator").t - 1);
    await until(async () => await window.locator("[data-ka-desmos]:not([hidden]) p").textContent() === latex);
    assert.equal(await window.locator('[aria-pressed="true"]').textContent(), kind);
    assert.equal(await window.locator(".ka-bluebook-bar").evaluate((bar) => getComputedStyle(bar).backgroundColor), "rgb(30, 30, 30)", "it looks as it did");
  }
});

run("it's empty again for the next question, open or closed, and keeps its work for another try", { at: KHAN + PHYSICS }, async (h) => {
  await h.page.setViewportSize({ width: 1400, height: 1500 }); // so that it isn't over Check
  await addCalculator(h);
  await press(h);
  const type = (latex) => h.page.evaluate((latex) => document.querySelector("[data-ka-desmos]:not([hidden])").kaCalculator.type(latex), latex);
  const has = () => h.page.evaluate(() => [...document.querySelectorAll("[data-ka-desmos]")].map((p) => p.querySelector("p")?.textContent ?? null));
  await sleep(1000);
  await type("y=x");
  await ours(h).getByText("Scientific").click();
  await type("2+2");
  await sleep(900);
  await h.answer("1");
  await h.page.click('button:text-is("Try again")');
  await sleep(300);
  assert.deepEqual(await has(), ["y=x", "2+2"]);
  await h.answer("7");
  await h.page.click('[data-testid="exercise-next-question"]');
  await until(async () => !(await has())[1]);
  assert.deepEqual([await has(), (await offered(h)).ours], [[null, ""], "scientific"], "it stays open, on the kind it was");
  await type("3+3");
  await sleep(900);
  await ours(h).getByLabel("Close calculator").click();
  await h.answer("7");
  await h.page.click('[data-testid="exercise-next-question"]');
  await until(async () => !(await has())[1]);
  await press(h);
  assert.deepEqual(await has(), [null, ""]);
  const formulas = await (await h.worker()).evaluate(async () => (await HistoryDB.timelines((await HistoryDB.sessions())[0].id)).sort((a, b) => a.events[0].t - b.events[0].t).map(({ events }) => [...new Set(events.filter((e) => e.type === "calculator" && e.open).map((e) => e.formulas.map((f) => f.latex).join()))].filter(Boolean)));
  assert.deepEqual(formulas.slice(0, 2), [["y=x", "2+2"], ["3+3"]], "the history has each question's own");
});

run("beside the Z-table, the one on top is on top in the replay too", {}, async (h) => {
  await addCalculator(h);
  await press(h);
  await h.page.locator("[data-ka-ztable] button").click();
  const table = h.page.locator("[data-ka-ztable-window]"), c = await ours(h).boundingBox(), b = await table.boundingBox();
  const x = Math.max(c.x, b.x) + 20, y = Math.max(c.y, b.y) + 60; // in both
  await sleep(3500); // neither is in use any more
  const moments = [];
  for (const [which, el] of [["z-table", table], ["calculator", ours(h)], ["z-table", table]]) {
    await el.dispatchEvent("pointerdown", { button: 1, bubbles: true, composed: true });
    await sleep(800);
    assert.equal(await h.page.evaluate(([x, y]) => document.elementFromPoint(x, y).closest("[data-ka-calculator]") ? "calculator" : "z-table", [x, y]), which);
    moments.push([await h.page.evaluate(() => Date.now()), which]);
  }
  await table.locator("header button").click(); // both are over Check
  await ours(h).getByLabel("Close calculator").click();
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  const v = await h.context.newPage();
  await v.setViewportSize({ width: 1500, height: 1500 });
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click("a.row");
  for (const [t, which] of moments) {
    await v.locator(".tl-slider").first().evaluate((s, t) => { s.value = t; s.dispatchEvent(new Event("input")); }, t);
    await until(async () => await v.locator(".window-over:visible").count() === 2);
    const top = await v.evaluate(() => {
      const [a, b] = [...document.querySelectorAll(".window-over")].filter((w) => !w.hidden), [p, q] = [a, b].map((w) => w.getBoundingClientRect());
      const el = document.elementFromPoint(Math.max(p.x, q.x) + 40, Math.max(p.y, q.y) + 80);
      return el.title;
    });
    assert.equal(/z-table/i.test(top) ? "z-table" : "calculator", which, top);
  }
});

run("on a low screen it leaves Khan Academy's footer free", {}, async (h) => {
  await h.page.setViewportSize({ width: 1280, height: 620 });
  await addCalculator(h);
  await press(h);
  const box = await ours(h).boundingBox();
  assert.ok(box.y >= 0 && box.y + box.height <= 620 - 66, JSON.stringify(box));
  await h.page.setViewportSize({ width: 740, height: 360 }); // a phone on its side
  const low = await ours(h).boundingBox();
  assert.ok(low.height <= 360, JSON.stringify(low));
});

run("recorded on a phone, the whole window is replayed", { phone: true }, async (h) => {
  await addCalculator(h, true);
  await press(h);
  await sleep(700);
  await h.page.evaluate(() => document.querySelector("[data-ka-desmos]").kaCalculator.type("y=x"));
  await sleep(900);
  await ours(h).getByLabel("Close calculator").click();
  await sleep(700);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  await v.click("a.row");
  const size = () => v.frameLocator(".calc iframe").locator("[data-ka-calculator]").evaluate((el) => [el.offsetWidth, el.offsetHeight, el.querySelector("[data-ka-desmos]").offsetHeight]);
  await until(async () => (await size())[0]);
  assert.deepEqual(await size(), [360, 740, 740 - 42]);
});
