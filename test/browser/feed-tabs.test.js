// The problem feed across pages, tabs and signing out (feed.js, feed-core.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`, DAY = 864e5;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + COURSE, ...opts }); try { await fn(h); } finally { await h.close(); } });
const path = (h) => new URL(h.page.url()).pathname;
const start = async (h) => { await h.feed(".launch").click(); await h.page.waitForSelector("#answer"); await until(() => h.feed(".left").innerText().then((t) => /left|last/.test(t)), 5000, "the feed's bar"); };
const sheet = (h) => until(() => h.feed(".sheet").isVisible(), 4000, "the sheet");
const on = (h, s) => until(async () => new RegExp(`of ${s}\\b`).test(await h.page.innerText("#text", { timeout: 200 }).catch(() => "")), 6000, `exercise ${s}`);

run("the feed's sheet still closes when its session ended in another tab", {}, async (h) => {
  await start(h); await h.doSet(4); await sheet(h); // 0 of 4: "Try again" and "Stop here"
  // Away for lunch with the sheet on the screen...
  const session = await h.storage("session");
  await (await h.worker()).evaluate((s) => chrome.storage.local.set({ session: s }), { ...session, by: "test", lastAt: Date.now() - 31 * 60e3 });
  await sleep(200);
  const two = await h.context.newPage(); // ...then another Khan Academy page is opened, which closes the old session.
  await two.goto(KHAN + "/"); await until(async () => !(await h.storage("session")), 3000, "the session to be closed");
  for (const label of ["Try again", "Stop here", "Done", "Stop here"]) { await h.feed(`.do button:text-is("${label}")`).click({ timeout: 700 }).catch(() => {}); await sleep(300); }
  assert.equal(await h.feed(".sheet").isVisible(), false, "one of its buttons puts the sheet away");
});

run("the feed's sheet doesn't follow you to another exercise and take over its Check", {}, async (h) => {
  await start(h); await h.doSet(0); await sheet(h);
  await h.page.evaluate((p) => window.__fixture.go(p), EX("d")); // a link to another exercise, instead of Next
  await on(h, "d"); await sleep(500);
  await h.page.fill("#answer", "7");
  await h.tablet("bottom"); await sleep(1500); // Check
  assert.deepEqual([(await h.log()).at(-1), path(h)], ["check 7", EX("d")]);
});

run("opening the course page signed out doesn't make the feed forget what's mastered", {
  at: KHAN + "/",
  cfg: { signedOut: true },
  storage: { courses: course([skill("a", "u1", 2), skill("b", "u1", 4), skill("c", "u1", 3), skill("d")].map((s) => ({ ...s, levelAt: s.level ? Date.now() - 3 * DAY : 0 }))),
    skills: { a: { path: EX("a"), title: "Skill a", course: COURSE, sets: [{ at: Date.now() - DAY, right: 4, total: 4 }] } } },
}, async (h) => {
  const levels = async () => (await h.storage("courses"))[COURSE].skills.map((s) => s.level);
  assert.deepEqual(await levels(), [2, 4, 3, 0]);
  await h.page.goto(KHAN + COURSE); await sleep(800); // signed out: Khan Academy shows no levels
  h.state.cfg = { levels: { a: "familiar", b: "mastered", c: "proficient" } };
  await h.page.goto(KHAN + COURSE); await sleep(800); // signed in again
  await start(h);
  assert.equal(path(h), EX("d"), "a was answered 4 of 4 yesterday, b is mastered and c proficient: d is next");
});

run("leaving by a link while a problem loads isn't undone 15 seconds later", { cfg: { routeMs: 1200 } }, async (h) => {
  await h.feed(".launch").click();
  await until(() => path(h) === EX("a"), 3000, "the route to a");
  await h.page.evaluate((p) => window.__fixture.go(p), "/profile/me/progress");
  await sleep(17000);
  assert.equal(path(h), "/profile/me/progress");
});

