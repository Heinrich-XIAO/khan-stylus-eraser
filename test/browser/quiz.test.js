// Starting a quiz starts the feed at that quiz (feed.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`, QUIZ = `${COURSE}/u1/l/quiz/u1-quiz-1`;
const KNOWN = { storage: { courses: course(["a", "b", "c", "d"].map((s) => skill(s))) } };
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + QUIZ, ...opts }); try { await fn(h); } finally { await h.close(); } });
const path = (h) => new URL(h.page.url()).pathname;
const onQuiz = (h) => until(async () => (await h.feed(".bar").isVisible()) && (await h.feed(".tag").innerText()) === "Quiz", 4000, "the feed's bar on the quiz");
const sheet = (h, re) => until(async () => (await h.feed(".sheet").isVisible()) && re.test(await h.feed(".sheet").innerText()), 4000, `the sheet to say ${re}`);

run("the feed waits for the quiz to start, then goes on from it to a skill", { ...KNOWN, cfg: { letsGo: true } }, async (h) => {
  await sleep(500);
  assert.ok(!(await h.storage("session")), "only looking at the quiz doesn't start it");
  await h.page.click("#go"); await onQuiz(h);
  assert.equal(await h.feed(".swap").isVisible(), false);
  await h.doSet(2); await sheet(h, /2 of 4 on the quiz/);
  await h.feed("[data-primary]").click();
  await until(() => path(h) === EX("a"), 4000, "the first skill");
});

run("a quiz of a course the feed doesn't know: it gets the course, then goes on", {}, async (h) => {
  await onQuiz(h); await h.doSet(0); await sheet(h, /4 of 4 on the quiz/);
  await h.feed("[data-primary]").click();
  await until(() => path(h) === EX("a"), 8000, "the first skill");
  assert.equal(Object.keys(await h.storage("courses"))[0], COURSE);
});

run("a quiz opened by a link from a skill of the feed takes over, with its own set; the skill comes after", { ...KNOWN, at: KHAN + COURSE, cfg: { routeMs: 900 } }, async (h) => {
  await h.feed(".launch").click(); await h.page.waitForSelector("#answer");
  await until(async () => /%/.test(await h.feed(".left").innerText()), 5000, "the bar");
  await h.answer("7"); await sleep(400);
  await h.page.evaluate((p) => window.__fixture.go(p), QUIZ);
  await onQuiz(h); await sleep(300);
  const { current } = await h.storage("session");
  assert.deepEqual([current.set, current.before], [{ right: 0, answered: 0, total: 4 }, 0], "not the skill's dots");
  await h.doSet(0); await sheet(h, /Skill a/);
});

run("stopped on a quiz, the feed stays stopped", KNOWN, async (h) => {
  await onQuiz(h);
  await h.feed(".stop").click(); await h.feed('.do button:text-is("Done")').click();
  await until(() => path(h) === COURSE, 4000, "the course page"); await sleep(1200);
  assert.ok(!(await h.storage("session")));
});

run("a unit test doesn't start the feed", { ...KNOWN, at: `${KHAN}${COURSE}/u1/test/u1-test` }, async (h) => {
  await sleep(1200);
  assert.ok(!(await h.storage("session")));
});

run("a quiz opened from an exercise starts the feed even when .perseus-renderer is reused in place", { ...KNOWN, at: KHAN + EX("a") }, async (h) => {
  await h.page.waitForSelector("#answer");
  await sleep(300);
  // Simulate client-side navigation to a quiz where React reuses the same
  // .perseus-renderer element and updates its text in place.
  await h.page.evaluate((p) => {
    history.pushState(null, "", p);
    const r = document.querySelector(".perseus-renderer");
    document.querySelector("#text").textContent = "Quiz question 1";
    document.querySelector('[data-testid="content-library-content-title"]').textContent = "Quiz 1";
    r.dataset.reused = "1";
  }, QUIZ);
  await onQuiz(h);
  assert.equal((await h.storage("session")).current.slug, "u1-quiz-1");
});
