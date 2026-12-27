// Hints, videos, reloads and slow answers in the middle of a question (recorder.js, viewer.js, content.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + EX("a"), ...opts }); try { await sleep(400); await fn(h); } finally { await h.close(); } });
const all = async (h) => (await h.worker()).evaluate(async () => {
  const s = await HistoryDB.sessions(), get = async (k) => (await Promise.all(s.map((x) => HistoryDB[k](x.id)))).flat(), drawings = await get("drawings");
  return (await get("problems")).sort((a, b) => a.startedAt - b.startedAt).map((p) => ({ index: p.index, tries: p.attempts.map((a) => a.status), paths: drawings.find((d) => d.problemId === p.id)?.shapes.match(/<path/g)?.length ?? 0 }));
});
const pad = async (h) => { await h.page.click('[data-testid="toggle-drawing-area"]'); await sleep(300); };
const line = async (h, y) => { await h.pen("mousePressed", 200, y); await h.pen("mouseMoved", 240, y); await h.pen("mouseReleased", 240, y); await sleep(500); };
const result = async (h, n) => { await until(async () => (await all(h)).flatMap((p) => p.tries).length >= n, 1500, "").catch(() => {}); await sleep(200); };
const next = async (h) => { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(400); await h.page.click('[data-testid="exercise-next-question"]'); await sleep(500); };
const miss = async (h) => { await h.answer("1"); await h.page.waitForSelector('button:text-is("Try again")'); await sleep(400); await h.page.click('button:text-is("Try again")'); };

run("watching a video in the middle of a question keeps what was drawn before it", {}, async (h) => {
  await pad(h); await line(h, 150); await line(h, 180); await line(h, 210);
  assert.equal((await all(h))[0].paths, 3, "stored before leaving");
  await h.page.evaluate(() => window.__fixture.go("/math/c/u1/l/v/a-video")); await sleep(900); // a link in the content list: no page load
  await h.page.evaluate((p) => window.__fixture.go(p), EX("a")); await sleep(900); // and back: the same question, with an empty scratchpad
  assert.match(await h.page.innerText("#text"), /Question 1 of a/);
  await pad(h); await line(h, 250);
  assert.equal((await all(h)).reduce((n, p) => n + p.paths, 0), 4);
});

run("the last question, missed and then answered after a reload, stays in the same practice", { cfg: { loadDots: true, total: 2 } }, async (h) => {
  await next(h); await miss(h); await sleep(300);
  assert.deepEqual((await all(h)).map((p) => p.tries), [["correct"], ["incorrect"]], "before the reload");
  await h.page.reload(); await sleep(800);
  await pad(h); await line(h, 150); await line(h, 180); await pad(h);
  await h.answer("7"); await result(h, 3);
  const practices = await (await h.worker()).evaluate(async () => Promise.all((await HistoryDB.sessions()).sort((a, b) => a.startedAt - b.startedAt).map(async (s) => (await HistoryDB.problems(s.id)).sort((a, b) => a.startedAt - b.startedAt).map((p) => p.attempts.map((x) => x.status)))));
  assert.deepEqual(practices, [[["correct"], ["incorrect", "correct"]]]);
});

run("a second miss on a question reopened after its first is recorded", { cfg: { loadDots: true } }, async (h) => {
  await miss(h); await sleep(300);
  await h.page.reload(); await sleep(800);
  await miss(h); await next(h); await miss(h); await sleep(300); // question 1: missed again, then right; question 2: missed
  assert.deepEqual((await all(h)).map((p) => [p.index, p.tries]), [[0, ["incorrect", "incorrect", "correct"]], [1, ["incorrect"]]]);
});

// Whether focus mode went off at any time since, even if it came back.
const watchFocus = async (h) => {
  const on = () => document.documentElement.classList.contains("ka-stylus-focus");
  await until(() => h.page.evaluate(on), 3000, "focus mode");
  await h.page.evaluate(() => new MutationObserver(() => { window.__ended ||= !document.documentElement.classList.contains("ka-stylus-focus"); }).observe(document.documentElement, { attributeFilter: ["class"] }));
  return () => h.page.evaluate(() => !!window.__ended);
};

run("an answer that takes 3 seconds to send doesn't end focus mode", { cfg: { postMs: 3000 } }, async (h) => {
  const ended = await watchFocus(h);
  await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(300);
  assert.equal(await ended(), false);
});

run("'Start over', then 'Keep going', with a drawing on the scratchpad, keeps the set one practice", { cfg: { startOver: true, nextGapMs: 500 } }, async (h) => {
  await next(h); await sleep(400);
  await pad(h); await line(h, 150); await pad(h);
  await h.page.click('[data-testid="start-over-button"]'); await h.page.click("#keep"); await sleep(300);
  for (let i = 0; i < 3; i++) { await next(h); await sleep(400); }
  const tries = await (await h.worker()).evaluate(async () => Promise.all((await HistoryDB.sessions()).map(async (s) => (await HistoryDB.problems(s.id)).flatMap((p) => p.attempts).length)));
  assert.deepEqual(tries, [4], "one practice with four answers");
});

run("Check with the tablet key after thinking for a few seconds doesn't end focus mode", { cfg: { postMs: 400 } }, async (h) => {
  const ended = await watchFocus(h);
  await h.page.fill("#answer", "7"); await sleep(3500);
  await h.tablet("bottom"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(300);
  assert.equal(await ended(), false);
});

run("looking at the solution doesn't move the drawing away from the question in the history", { cfg: { real: 450, hints: 900 } }, async (h) => {
  const gap = (page) => page.evaluate(() => Math.round(document.querySelector('[data-testid="drawing-area"] svg > g path').getBoundingClientRect().top - document.querySelector("#text").getBoundingClientRect().top));
  await pad(h); await line(h, 300);
  const drawn = await gap(h.page); // under the question's first line, where it was written
  await pad(h); await miss(h);
  await h.page.click('[data-testid="exercise-skip-button"]'); await sleep(500); // "Hints"
  await next(h);
  const id = await (await h.worker()).evaluate(async () => (await HistoryDB.sessions())[0].id), v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html?ids=${encodeURIComponent(id)}`);
  await v.waitForSelector("iframe", { state: "attached" }); await sleep(1200);
  assert.equal(await gap(v.frames()[1]), drawn);
});

run("Skip on a question reopened after its miss goes on to the next one", { cfg: { loadDots: true } }, async (h) => {
  await miss(h); await sleep(300);
  await h.page.reload(); await sleep(800);
  await h.page.click('[data-testid="exercise-skip-button"]'); await sleep(500);
  await next(h);
  assert.deepEqual((await all(h)).filter((p) => p.tries.length).map((p) => [p.index, p.tries]), [[0, ["incorrect"]], [1, ["correct"]]]);
});

run("the next question, worded the same, isn't taken for the missed one after a reload", { cfg: { wording: "What is the slope of the line?" } }, async (h) => {
  await miss(h); await sleep(300);
  await h.page.click('[data-testid="exercise-skip-button"]'); // the solution
  await h.page.click('[data-testid="exercise-next-question"]'); await sleep(500); // offered with the solution, without a right answer
  await h.page.reload(); await sleep(800);
  await next(h);
  assert.deepEqual((await all(h)).map((p) => [p.index, p.tries]), [[0, ["incorrect"]], [1, ["correct"]]]);
});
