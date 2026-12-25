// Failing tests from the overnight review: the question history (recorder.js, progress.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { launch, sleep, until, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`;
const run = (name, opts, fn) => test(name, { timeout: 60000 }, async () => { const h = await launch({ at: KHAN + EX("a"), ...opts }); try { await sleep(400); await fn(h); } finally { await h.close(); } });
const problems = async (h) => (await h.worker()).evaluate(async () =>
  (await Promise.all((await HistoryDB.sessions()).map((s) => HistoryDB.problems(s.id)))).flat().sort((a, b) => a.startedAt - b.startedAt).map((p) => [p.index, p.attempts.map((a) => a.status)]));

run("Next pressed right after the result: the right answer is still recorded", {}, async (h) => {
  await h.page.fill("#answer", "7");
  await h.tablet("bottom");
  await sleep(70);
  await h.tablet("bottom"); // Next question
  await sleep(800);
  assert.deepEqual((await problems(h)).find(([i]) => i === 0), [0, ["correct"]]);
});

run("Check on an unfinished answer, then on the finished one, is one try", { cfg: { incomplete: true } }, async (h) => {
  await h.page.click('[data-testid="exercise-check-answer"]'); // Khan Academy: "Your answer is not complete"
  await sleep(700);
  await h.answer("1");
  await sleep(900);
  assert.deepEqual(await problems(h), [[0, ["incorrect"]]]);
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
