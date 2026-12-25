// The problem feed on the page (feed.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`;
const run = (name, opts, fn) => test(name, { timeout: 90000, skip }, async () => { const h = await launch({ at: KHAN + COURSE, ...opts }); try { await fn(h); } finally { await h.close(); } });
const path = (h) => new URL(h.page.url()).pathname;
const start = async (h) => { await h.feed(".launch").click(); await h.page.waitForSelector("#answer"); await until(() => h.feed(".left").innerText().then((t) => /left|last/.test(t)), 5000, "the feed's bar"); };
const sheet = (h, re) => until(async () => (await h.feed(".sheet").isVisible()) && re.test(await h.feed(".sheet").innerText()), 4000, `the sheet to say ${re}`);

run("Stop, then Done, while the next exercise loads: the feed doesn't pull you back to it", { cfg: { routeMs: 2500 } }, async (h) => {
  await h.feed(".launch").click();
  await until(() => path(h) === EX("a"), 3000, "the route to a");
  await h.feed(".stop").click();
  await h.feed("[data-primary]").click(); // Done
  await until(() => path(h) === COURSE, 3000, "the course page");
  assert.equal(await h.storage("session"), null, "the session is over");
  await sleep(16000);
  assert.equal(path(h), COURSE);
});

run("the last Check pressed twice quickly still ends the set", {}, async (h) => {
  await start(h);
  for (let i = 0; i < 3; i++) { await h.answer("7"); await sleep(250); await h.page.click('button:text-is("Next question")'); }
  await h.page.fill("#answer", "7");
  // The second press comes as soon as Check turns into "Show summary", before the feed has seen that.
  await h.page.evaluate(() => { const o = new MutationObserver(() => { const b = [...document.querySelectorAll("button")].find((b) => b.textContent === "Show summary"); if (b) { o.disconnect(); b.click(); } }); o.observe(document.querySelector("#main"), { childList: true }); });
  await h.tablet("bottom");
  await sleep(1500);
  assert.ok((await h.log()).includes("summary"), (await h.log()).join("; "));
  assert.ok(await h.feed(".sheet").isVisible(), "the feed says how the set went and what's next");
});

run("a press just as the sheet comes up doesn't skip it unseen", {}, async (h) => {
  await start(h);
  for (let i = 0; i < 3; i++) { await h.answer("7"); await sleep(250); await h.page.click('button:text-is("Next question")'); }
  // Pressed again the moment the sheet is there, however slow the machine is.
  await h.page.evaluate(() => {
    const sheet = document.querySelector("[data-ka-feed]").shadowRoot.querySelector(".sheet");
    new MutationObserver((_, o) => { if (!sheet.hidden) { o.disconnect(); sheet.querySelector("[data-primary]").click(); } }).observe(sheet, { attributes: true });
  });
  await h.answer("7");
  await sheet(h, /4 of 4/);
  await sleep(700);
  assert.equal(path(h), EX("a"));
  assert.ok(await h.feed(".sheet").isVisible(), "the sheet is still there");
  await h.tablet("bottom");
  await until(() => path(h) === EX("b"), 3000, "a later press goes on");
});

run("skipping the last question still ends the set", {}, async (h) => {
  await start(h);
  for (let i = 0; i < 3; i++) { await h.answer("7"); await sleep(250); await h.page.click('button:text-is("Next question")'); }
  await h.page.click('[data-testid="exercise-skip-button"]');
  await sheet(h, /3 of 4/);
  assert.ok((await h.log()).includes("summary"));
});

run("keys do nothing while the feed goes to the next set", { cfg: { routeMs: 1200 } }, async (h) => {
  await start(h);
  await h.doSet(0);
  await sheet(h, /4 of 4/);
  await h.feed("[data-primary]").click();
  await sleep(300);
  await h.tablet("bottom");
  await h.page.keyboard.press("Enter");
  await until(() => path(h) === EX("b"), 3000, "b");
  assert.ok(!(await h.log()).includes("again"), "Try again on the old summary");
});

run("a mistake is still named after looking at the hints", { cfg: { answer: "14" } }, async (h) => {
  await start(h);
  await h.answer("-14");
  await h.page.waitForSelector('button:text-is("Try again")');
  await sleep(300);
  await h.page.click('button:text-is("Hints")');
  await h.page.click('button:text-is("Try again")');
  await h.answer("14");
  await until(async () => /wrong sign/.test(await h.feed(".note").textContent()), 3000, "the mistake's name");
});

run("'5 more minutes' gives five more minutes after a set that ran over", {
  storage: { courses: course(["a", "b", "c", "d"].map((s) => skill(s))), minutes: 10 },
}, async (h) => {
  await start(h);
  // The set took until minute 17 (set through storage, as another tab would).
  const session = await h.storage("session");
  await (await h.worker()).evaluate((s) => chrome.storage.local.set({ session: s }), { ...session, by: "test", activeMs: 17 * 60e3 });
  await h.doSet(0);
  await sheet(h, /17 minutes\. Done for today/);
  await h.feed('.do button:text-is("5 more minutes")').click();
  await h.page.waitForSelector("#answer");
  await until(() => h.feed(".left").innerText().then((t) => !/Loading/.test(t)), 5000, "the bar");
  assert.equal(await h.feed(".left").innerText(), "5 min left");
});

// What MathQuill builds for a typed 1/5 (mathquill.js, LatexCmds.fraction).
const MQ = `<span class="mq-editable-field"><textarea id="answer"></textarea><span class="mq-root-block" id="root">&nbsp;</span></span>`;
const fraction = (a, b) => `<span class="mq-fraction mq-non-leaf"><span class="mq-numerator"><span>${a}</span></span><span class="mq-denominator"><span>${b}</span></span><span style="display:inline-block;width:0">\u200b</span></span>`;
run("1/5 corrected to 1/4 isn't called 'off by one'", { cfg: { question: MQ, answer: "7" } }, async (h) => {
  await start(h);
  const type = (value, a, b) => h.page.evaluate(([v, html]) => { document.querySelector("#answer").value = v; document.querySelector("#root").innerHTML = html; }, [value, fraction(a, b)]);
  await type("1", 1, 5);
  await h.page.click('[data-testid="exercise-check-answer"]');
  await sleep(400); // time to read the result
  await h.page.click('button:text-is("Try again")');
  await type("7", 1, 4);
  await h.page.click('[data-testid="exercise-check-answer"]');
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(500);
  assert.equal((await h.feed(".note").textContent()) || null, null);
});

run("a wrong answer to a skipped question isn't compared with the next question's answer", { cfg: { answer: "14" } }, async (h) => {
  await start(h);
  await h.answer("-14");
  await h.page.waitForSelector('button:text-is("Try again")');
  await sleep(300);
  await h.page.evaluate(() => window.__fixture.skip());
  await until(async () => /Question 2/.test(await h.page.innerText("#text")), 3000, "question 2");
  await h.answer("14"); // right first time
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(500);
  assert.equal((await h.feed(".note").textContent()) || null, null);
});

run("a set passed with the bonus question outside the feed isn't dealt as unfinished", { cfg: { bonus: true }, at: KHAN + EX("a") }, async (h) => {
  await h.page.waitForSelector("#answer");
  await sleep(500);
  await h.doSet(1); // 3 of 4
  await sleep(300);
  await h.page.click('button:text-is("Bonus question")');
  await sleep(500);
  await h.answer("7");
  await h.page.click('button:text-is("Show summary")');
  await sleep(500);
  await h.page.goto(KHAN + COURSE);
  await sleep(500);
  await start(h);
  assert.deepEqual([(await h.storage("skills")).a.sets.at(-1).right >= 3, path(h)], [true, EX("b")]);
});

run("opening an exercise without answering doesn't hide the practice before it", {}, async (h) => {
  await (await h.worker()).evaluate(async (path) => {
    const t = Date.now() - 2 * 864e5;
    const s = { id: `a-${t}`, slug: "a", path, title: "Skill a", startedAt: t, updatedAt: t + 1000 };
    for (let i = 0; i < 4; i++) await HistoryDB.save(s, { id: `${s.id}:${i}`, sessionId: s.id, index: i, startedAt: t + i, updatedAt: t + i, html: "x", attempts: [{ at: t, status: "correct" }] });
  }, EX("a"));
  await h.page.goto(KHAN + EX("a"));
  await sleep(600);
  await h.page.click('[data-testid="toggle-drawing-area"]'); // enough to record a visit
  await sleep(400);
  await h.page.goto(KHAN + COURSE);
  await sleep(400);
  await start(h);
  assert.equal(path(h), EX("b"), "a was answered 4 of 4 two days ago");
});
