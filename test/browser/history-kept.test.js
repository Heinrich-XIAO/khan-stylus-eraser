// What the question history must not lose (recorder.js, history-db.js, viewer.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + EX("a"), ...opts }); try { await sleep(400); await fn(h); } finally { await h.close(); } });
const all = async (h) => (await h.worker()).evaluate(async () => {
  const s = await HistoryDB.sessions(), get = async (k) => (await Promise.all(s.map((x) => HistoryDB[k](x.id)))).flat();
  const drawings = await get("drawings");
  return (await get("problems")).sort((a, b) => a.startedAt - b.startedAt).map((p) => ({ slug: p.id.split("-")[0], index: p.index, tries: p.attempts.map((a) => a.status), typed: p.html.match(/id="answer" value="([^"]*)"/)?.[1], shapes: drawings.find((d) => d.problemId === p.id)?.shapes ?? "" }));
});
const paths = (s) => s.match(/<path/g)?.length ?? 0;
const pad = async (h, page = h.page) => { await page.click('[data-testid="toggle-drawing-area"]'); await sleep(300); };
const line = async (h, y) => { await h.pen("mousePressed", 200, y); await h.pen("mouseMoved", 240, y); await h.pen("mouseReleased", 240, y); await sleep(500); };

run("a note typed with the scratchpad's Text tool is in the history", { cfg: { text: true } }, async (h) => {
  await pad(h);
  await h.page.click('[aria-label="Text Tool"]');
  await h.page.mouse.click(300, 200);
  await h.page.click("foreignObject textarea");
  await h.page.keyboard.type("x = 3 because");
  await sleep(500);
  await pad(h);
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(400);
  await h.page.click('[data-testid="exercise-next-question"]'); await sleep(600);
  const [first] = await all(h);
  assert.match(first.shapes, /foreignObject/, "the note's box is there");
  assert.match(first.shapes, /x = 3 because/);
});

run("a reload in the middle of a question keeps what was drawn before it", {}, async (h) => {
  await pad(h); await line(h, 150); await line(h, 180); await line(h, 210);
  assert.equal(paths((await all(h))[0].shapes), 3, "stored before the reload");
  await h.page.reload(); await sleep(700); // Khan Academy brings the question back with an empty scratchpad
  await pad(h); await line(h, 250);
  const total = (await all(h)).reduce((n, p) => n + paths(p.shapes), 0);
  assert.equal(total, 4);
});

run("going to another exercise and its question 1 keeps the drawing on this one's question 1", {}, async (h) => {
  await pad(h); await line(h, 150); await line(h, 180);
  assert.equal(paths((await all(h))[0].shapes), 2, "stored before leaving");
  await h.page.evaluate((p) => window.__fixture.go(p), EX("b")); // a link in the content list
  await sleep(1200);
  assert.equal(paths((await all(h)).find((p) => p.slug === "a").shapes), 2);
});

run("an old tab on the same exercise doesn't overwrite the answer given in a newer one", {}, async (h) => {
  await pad(h); await line(h, 150); await pad(h); // looked at the question, drew a little: tab 1
  const two = await h.context.newPage(); // the same exercise opened again in a new tab
  await two.goto(KHAN + EX("a") + "?tab=2"); await sleep(700);
  await two.fill("#answer", "7"); await two.click('[data-testid="exercise-check-answer"]'); await sleep(700);
  const answered = async () => (await all(h)).filter((p) => p.tries.length).map((p) => [p.index, p.tries]);
  assert.deepEqual(await answered(), [[0, ["correct"]]], "recorded");
  // A look at tab 1, then away from it again.
  await h.hide(h.page, false); await h.hide(h.page, true); await sleep(500);
  assert.deepEqual(await answered(), [[0, ["correct"]]]);
});

run("a quiz's questions are in the history", { at: KHAN + "/math/c/u1/l/quiz/u1-quiz-1" }, async (h) => {
  await h.answer("7"); await sleep(700);
  assert.deepEqual((await all(h)).map((p) => p.tries), [["correct"]]);
});

run("the drawing on a skipped question is in the history", { cfg: { skipGapMs: 700 } }, async (h) => {
  await pad(h); await line(h, 150); await line(h, 180);
  await h.page.evaluate(() => document.querySelector('[data-testid="exercise-skip-button"]').click());
  await sleep(1800);
  assert.equal(paths((await all(h))[0].shapes), 2);
});

const ES = { pen: "Herramienta de pluma", eraser: "Herramienta borrador", draw: "Ejercicio de dibujar", check: "Comprobar", again: "Intenta de nuevo", next: "Siguiente pregunta", summary: "Mostrar resumen", skip: "Saltar" };
run("on the Spanish site, an answer is recorded as checked", { at: KHAN.replace("www", "es") + EX("a"), cfg: { names: ES } }, async (h) => {
  await h.answer("7"); await sleep(700);
  await h.page.click('[data-testid="exercise-next-question"]'); await sleep(600);
  assert.deepEqual((await all(h))[0]?.tries, ["correct"]);
});

run("'Start over', then 'Keep going', keeps the set one practice", { cfg: { startOver: true } }, async (h) => {
  const next = async () => { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(300); await h.page.click('[data-testid="exercise-next-question"]'); await sleep(400); };
  await next(); await next();
  await h.page.click('[data-testid="start-over-button"]'); await h.page.click("#keep"); await sleep(300);
  await next(); await next();
  const sessions = await (await h.worker()).evaluate(async () => Promise.all((await HistoryDB.sessions()).map(async (s) => (await HistoryDB.problems(s.id)).flatMap((p) => p.attempts).length)));
  assert.deepEqual(sessions, [4], "one practice with four answers");
});

run("closing the scratchpad right after Check keeps the result", { cfg: { gradeMs: 400 } }, async (h) => {
  await pad(h); await line(h, 150);
  await h.page.fill("#answer", "7");
  await h.tablet("bottom"); await sleep(200); await h.tablet("top"); // Check, then put the scratchpad away to see the result
  await sleep(1200);
  assert.deepEqual((await all(h)).map((p) => p.tries), [["correct"]]);
});

// Where the drawing is, seen from the question's first line: on the live page, and on the history page.
const where = (page) => page.evaluate(() => { const t = document.querySelector("#text").getBoundingClientRect(), m = document.querySelector('[data-testid="drawing-area"] svg > g path').getBoundingClientRect(); return { x: Math.round(m.left - t.left), y: Math.round(m.top - t.top) }; });
async function inHistory(h) {
  const id = await (await h.worker()).evaluate(async () => (await HistoryDB.sessions())[0].id);
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html?ids=${encodeURIComponent(id)}`);
  await v.waitForSelector("iframe", { state: "attached", timeout: 5000 }); await sleep(1200);
  return where(v.frames()[1]);
}
run("the history shows the drawing at the height it was drawn at", { cfg: { real: 450 } }, async (h) => {
  await pad(h); await line(h, 300); await pad(h); await sleep(400);
  const live = await where(await (async () => { await pad(h); return h.page; })());
  assert.equal((await inHistory(h)).y, live.y);
});

run("the history shows the drawing beside the same words after the window got wider", { cfg: { real: 450 } }, async (h) => {
  await pad(h); await line(h, 300);
  await h.page.setViewportSize({ width: 1500, height: 900 }); await sleep(400); // going fullscreen
  const live = await where(h.page);
  await pad(h); await sleep(400);
  assert.equal((await inHistory(h)).x, live.x);
});

const START_OVER = "[data-ka-restart] button"; // restart.js's, in "Don't give up yet!"
run("'Start over' in \"Don't give up yet!\" starts the set over, as a new practice", { cfg: { startOver: true } }, async (h) => {
  const next = async () => { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(300); await h.page.click('[data-testid="exercise-next-question"]'); await sleep(400); };
  await next(); await next();
  await h.page.click('[data-testid="start-over-button"]'); await h.page.click("#keep"); // and it's there the second time too
  await h.page.click('[data-testid="start-over-button"]');
  const [a, b] = await h.page.evaluate((s) => [document.querySelector("[data-ka-restart]").shadowRoot.querySelector("button"), document.querySelector("#keep")].map((el) => el.getBoundingClientRect().toJSON()), START_OVER);
  assert.equal(b.left - a.right, 16); assert.equal(a.top + a.height / 2, b.top + b.height / 2);
  await h.page.click(START_OVER); await sleep(900);
  assert.equal(await h.page.locator("#modal").count(), 0);
  assert.equal(await h.page.locator('[data-testid="exercise-progress-0-incomplete-current"]').count(), 1);
  await next();
  const sessions = await (await h.worker()).evaluate(async () => Promise.all((await HistoryDB.sessions()).map(async (s) => (await HistoryDB.problems(s.id)).flatMap((p) => p.attempts).length)));
  assert.deepEqual(sessions.sort(), [1, 2], "two practices");
});

run("\"Don't give up yet!\" has no 'Start over' when Khan Academy can't be asked for it", { cfg: { startOver: "changed" } }, async (h) => {
  await h.page.click('[data-testid="start-over-button"]'); await sleep(300);
  assert.equal(await h.page.locator(START_OVER).count(), 0);
  await h.page.click("#keep");
});
