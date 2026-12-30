// The question history (recorder.js, progress.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + EX("a"), ...opts }); try { await sleep(400); await fn(h); } finally { await h.close(); } });
const problems = async (h) => (await h.worker()).evaluate(async () =>
  (await Promise.all((await HistoryDB.sessions()).map((s) => HistoryDB.problems(s.id)))).flat().sort((a, b) => a.startedAt - b.startedAt).map((p) => [p.index, p.attempts.map((a) => a.status)]));
// Saves take a moment, more on a busy machine.
const recorded = async (h, want) => {
  let all;
  await until(async () => (all = await problems(h)).some((p) => JSON.stringify(p) === JSON.stringify(want)), 10000, "the try").catch(() => assert.deepEqual(all, [want]));
};

run("Next pressed right after the result: the right answer is still recorded", {}, async (h) => {
  await h.page.fill("#answer", "7");
  await h.tablet("bottom");
  await sleep(70);
  await h.tablet("bottom"); // Next question
  await recorded(h, [0, ["correct"]]);
});

run("a Check before the background has answered is still recorded", {}, async (h) => {
  await (await h.worker()).evaluate(() => {
    const { sessions } = HistoryDB;
    HistoryDB.sessions = async () => { await new Promise((r) => setTimeout(r, 2500)); return sessions(); };
  });
  await h.page.goto(KHAN + EX("b"));
  await sleep(400);
  await h.answer("7");
  await sleep(250);
  await h.page.click('button:text-is("Next question")');
  await recorded(h, [0, ["correct"]]);
});

run("Check on an unfinished answer, then on the finished one, is one try", { cfg: { incomplete: true } }, async (h) => {
  await h.page.click('[data-testid="exercise-check-answer"]'); // Khan Academy: "Your answer is not complete"
  await sleep(700);
  await h.answer("1");
  await recorded(h, [0, ["incorrect"]]);
  assert.equal((await problems(h)).length, 1);
});

run("the progress page links a practice done since it was last open", { cfg: {} }, async (h) => {
  await (await h.worker()).evaluate((path) => HistoryDB.save({ id: "z-1", slug: "z", path, title: "Skill z", startedAt: 1, updatedAt: 1 }, { id: "z-1:0", sessionId: "z-1", index: 0, startedAt: 1, updatedAt: 1, html: "", attempts: [] }), EX("z"));
  const go = async (p) => { await h.page.evaluate((p) => window.__fixture.go(p), p); await sleep(900); };
  await go("/profile/me/progress");
  await go(EX("a"));
  await h.answer("7");
  await sleep(500);
  await go("/profile/me/progress");
  assert.equal(await h.page.locator('button:text-is("Questions")').count(), 1);
});

run("a number in an exercise's title isn't its row's date", {}, async (h) => {
  const at = new Date(2026, 11, 26, 12).getTime();
  await (await h.worker()).evaluate(([path, at]) => HistoryDB.save({ id: "z-1", slug: "z", path, title: "Decimals 2", startedAt: at, updatedAt: at },
    { id: "z-1:0", sessionId: "z-1", index: 0, startedAt: at, updatedAt: at, html: "", attempts: [] }), [EX("z"), at]);
  await h.page.evaluate((p) => window.__fixture.go(p), "/profile/me/progress");
  await h.page.evaluate((path) => {
    const row = (day) => `<tr><td><a href="${path}">Decimals 2</a></td><td>${day}</td></tr>`;
    document.body.insertAdjacentHTML("beforeend", `<table id="rows">${["Dec 26, 2026", "December 26, 2026", "Dec 2, 2026"].map(row).join("")}</table>`);
  }, EX("z"));
  await sleep(900);
  assert.deepEqual(await h.page.locator("#rows tr").evaluateAll((rows) => rows.map((r) => r.querySelectorAll("button").length)), [1, 1, 0]);
});

run("Previous question shows the ones before, each with its drawing and solution", {
  cfg: { solution: ["Question #: isolate $\\blueD{x}$ in **$2x = 4$**.", "Divide by $2$."], undo: true },
}, async (h) => {
  const button = h.page.locator("[data-ka-prev] button"), modal = h.page.locator("[data-ka-prev-modal]"), page = h.page.frameLocator("[data-ka-prev-modal] iframe");
  assert.equal(await button.count(), 0, "nothing to go back to on question 1");
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(200);
  await h.pen("mousePressed", 200, 250); await h.pen("mouseMoved", 260, 260); await h.pen("mouseReleased", 260, 260);
  await sleep(500);
  await h.page.click('[data-testid="toggle-drawing-area"]');
  for (let i = 0; i < 2; i++) {
    await h.answer("7");
    await h.page.click('[data-testid="exercise-next-question"]');
    await until(() => h.page.locator(`[data-testid^="exercise-progress-${i + 1}-"][data-testid$="-current"]`).count(), 3000, "the next question");
    await sleep(400);
  }
  await button.click();
  const steps = page.locator(".perseus-hint-renderer");
  await until(async () => await steps.count() === 2, 5000, "the solution");
  assert.equal(await modal.locator("h2").textContent(), "Question 2 of 4");
  assert.match(await steps.first().textContent(), /^1 \/ 2Question 2: isolate/);
  assert.equal(await page.locator('[data-testid="drawing-area"] path').count(), 0);
  assert.equal(await steps.first().locator("strong svg").count(), 1, "math in bold text");
  assert.equal(await steps.first().locator('[fill="ka-blue"]').evaluate((el) => getComputedStyle(el).fill), "rgb(61, 117, 134)");

  // Nothing behind the dialog is pressed.
  const before = (await h.log()).length;
  await h.tablet("bottom");
  await sleep(300);
  assert.equal((await h.log()).length, before);

  await modal.locator(".earlier").click();
  await until(async () => /Question 1: isolate/.test(await steps.first().textContent().catch(() => "")), 5000, "question 1");
  assert.equal(await page.locator('[data-testid="drawing-area"] path').count(), 1);
  assert.ok(await modal.locator(".earlier").isDisabled());
  assert.equal(await page.locator("#answer").getAttribute("value"), "7");
  // The solution comes under the drawing.
  const ink = await page.locator('[data-testid="drawing-area"] path').boundingBox(), step = await steps.first().boundingBox();
  assert.ok(step.y >= ink.y + ink.height, `${step.y} is under ${ink.y + ink.height}`);

  await h.page.keyboard.press("Escape");
  await until(async () => !(await modal.count()), 2000, "Escape closes it");
});

run("Previous question is gone in a new exercise", { cfg: {} }, async (h) => {
  await h.answer("7");
  await h.page.click('[data-testid="exercise-next-question"]');
  await until(() => h.page.locator("[data-ka-prev] button").count(), 5000, "the button");
  await h.page.evaluate((path) => window.__fixture.go(path), EX("b"));
  await until(async () => !(await h.page.locator("[data-ka-prev]").count()), 5000, "no button");
});
