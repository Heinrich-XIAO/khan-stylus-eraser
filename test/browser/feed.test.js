// The problem feed on the page (feed.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`;
const run = (name, opts, fn) => test(name, { timeout: 90000, skip }, async () => { const h = await launch({ at: KHAN + COURSE, ...opts }); try { await fn(h); } finally { await h.close(); } });
const path = (h) => new URL(h.page.url()).pathname;
const start = async (h) => { await h.feed(".launch").click(); await h.page.waitForSelector("#answer"); await until(() => h.feed(".left").innerText().then((t) => /%/.test(t)), 5000, "the feed's bar"); };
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

run("Continue the feed on a course it doesn't know yet adds that course", {
  storage: {
    courses: { "/math/other": { id: "/math/other", path: "/math/other", title: "Other", on: true, seenAt: 1, skills: [] } },
    session: { id: 1, startedAt: Date.now(), lastAt: Date.now(), activeMs: 0, past: false, current: null, cards: [], queue: [], fails: {}, skipped: [], by: "test" },
  },
}, async (h) => {
  assert.equal(await h.feed(".launch").innerText(), "Continue the feed");
  await h.feed(".launch").click();
  await until(() => path(h) === EX("a"), 5000, "a skill of the course");
  const courses = await h.storage("courses");
  assert.equal(courses[COURSE]?.on, true, "the course is in the feed");
  assert.equal(courses[COURSE].skills.length, 4);
  assert.equal(courses["/math/other"].on, true, "the other course stays");
});

run("Start the problem feed on an exercise page starts at that exercise and adds an unknown course", {
  at: KHAN + EX("b"),
  cfg: { letsGo: true },
}, async (h) => {
  assert.equal(await h.feed(".launch").innerText(), "Start the problem feed");
  await h.feed(".launch").click();
  await h.page.waitForSelector("#answer");
  await until(async () => (await h.feed(".bar").isVisible()) && (await h.feed(".bar .title").innerText()) === "Skill b", 5000, "the bar on Skill b");
  assert.equal(path(h), EX("b"), "stays on the exercise");
  await h.doSet(0);
  await sheet(h, /4 of 4/);
  await h.feed("[data-primary]").click();
  await until(() => path(h) === EX("c"), 8000, "the next skill after b");
  const courses = await h.storage("courses");
  assert.equal(courses[COURSE]?.on, true, "the course was added");
  assert.equal(courses[COURSE].skills.length, 4);
});

run("on an exercise page with a session open, offers starting a new feed here or continuing the previous one", {
  at: KHAN + EX("b"),
  storage: {
    courses: course(["a", "b", "c", "d"].map((s) => skill(s))),
    session: {
      id: 1, startedAt: Date.now() - 60e3, lastAt: Date.now(), activeMs: 30e3, past: false,
      current: { slug: "a", path: EX("a"), title: "Skill a", course: COURSE, reason: "new", set: { right: 1, answered: 1, total: 4 }, before: 0, fromMs: 0 },
      cards: [], queue: [], fails: {}, skipped: [], by: "test",
    },
  },
}, async (h) => {
  await h.page.waitForSelector("#answer");
  assert.equal(await h.feed(".launch-here").innerText(), "Start new feed on this exercise");
  assert.equal(await h.feed(".launch").innerText(), "Continue previous feed");
  await h.feed(".launch-here").click();
  await until(async () => (await h.feed(".bar").isVisible()) && (await h.feed(".bar .title").innerText()) === "Skill b", 5000, "new feed on Skill b");
  assert.equal(path(h), EX("b"), "stays on b");
  const log = await h.storage("log");
  assert.equal(log.length, 1, "previous session was logged");
  assert.equal(log[0].left.slug, "a", "previous partial set was kept");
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
  await h.page.click('button:text-is("Show summary")');
  await sheet(h, /4 of 4/);
  await sleep(700);
  assert.equal(path(h), EX("a"));
  assert.ok(await h.feed(".sheet").isVisible(), "the sheet is still there");
  await h.tablet("bottom");
  await until(() => path(h) === EX("b"), 3000, "a later press goes on");
});

// The summary's own footer, which the fixture doesn't have.
const footer = (h) => h.page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<div data-testid="content-library-footer" style="position:fixed;left:0;right:0;bottom:0;height:66px"><button>Try again</button></div>`));
for (const [wrong, says, instead] of [[0, /4 of 4/, true], [1, /3 of 4/, false]]) run(`the sheet waits for the summary, and ${instead ? "takes the place of" : "sits above"} its footer after ${wrong} misses`, {}, async (h) => {
  await start(h);
  for (let i = 0; i < 4; i++) {
    if (i < wrong) { await h.answer("1"); await h.page.click('button:text-is("Try again")'); }
    await h.answer("7");
    await h.page.waitForSelector('[data-testid="exercise-next-question"]');
    await sleep(300);
    if (i < 3) await h.page.click('button:text-is("Next question")');
  }
  await sleep(1000);
  assert.equal(await h.feed(".sheet").isVisible(), false, "no sheet beside Show summary");
  await h.page.click('button:text-is("Show summary")');
  await sheet(h, says);
  await footer(h);
  await h.page.evaluate(() => document.querySelector('[data-testid="content-library-footer"] button').focus()); // as Khan Academy does
  assert.equal(await h.page.evaluate(() => document.activeElement.hasAttribute("data-ka-feed")), true, "Enter is for the sheet");
  await sleep(500);
  const box = await h.feed(".sheet").boundingBox();
  assert.deepEqual([await h.page.locator('[data-testid="content-library-footer"] button').isVisible(), Math.round(box.y + box.height), await h.feed("[data-primary]").getAttribute("class")],
    instead ? [false, 760, "primary"] : [true, 694, "secondary"]);
  await h.feed("[data-primary]").click();
  await until(() => path(h) === EX("b"), 4000, "b");
  assert.equal(await h.page.locator('[data-testid="content-library-footer"] button').isVisible(), true, "the footer is back for the next set");
});

run("a set left before its summary still counts, by Stop or by a link", {}, async (h) => {
  await start(h);
  for (let i = 0; i < 4; i++) { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(300); if (i < 3) await h.page.click('button:text-is("Next question")'); }
  await h.page.goto(KHAN + COURSE);
  await sleep(500);
  await h.feed(".launch").click(); // Continue the feed
  await until(() => path(h) === EX("b"), 5000, "b, not a again");
  await h.page.waitForSelector("#answer");
  await sleep(500);
  for (let i = 0; i < 4; i++) { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(300); if (i < 3) await h.page.click('button:text-is("Next question")'); }
  await h.feed(".stop").click();
  assert.match(await h.feed(".sheet").innerText(), /You can now do Skill a and Skill b/);
  await h.feed('.do button:text-is("Done")').click();
  await until(async () => !(await h.storage("session")), 3000, "the end");
  const { a, b } = await h.storage("skills");
  assert.deepEqual([a, b].map((s) => s.sets.map((x) => [x.right, x.total])), [[[4, 4]], [[4, 4]]]);
});

run("skipping the last question still ends the set", {}, async (h) => {
  await start(h);
  for (let i = 0; i < 3; i++) { await h.answer("7"); await sleep(250); await h.page.click('button:text-is("Next question")'); }
  await h.page.click('[data-testid="exercise-skip-button"]');
  await sheet(h, /3 of 4/);
  assert.ok((await h.log()).includes("summary"));
});

run("starting over from the last question isn't the set's end, however long the new one loads, and the new one starts by itself", { cfg: { startOver: true, startOverMs: 2500, letsGo: true } }, async (h) => {
  await start(h);
  for (let i = 0; i < 3; i++) { await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(220); await h.page.click('button:text-is("Next question")'); }
  await h.page.waitForSelector('[data-testid="exercise-progress-3-incomplete-current"]'); await sleep(300);
  await h.page.click('[data-testid="start-over-button"]');
  await h.page.click("[data-ka-restart] button");
  await h.page.waitForSelector('[data-testid="exercise-progress-0-incomplete-current"]'); await sleep(900);
  assert.equal(await h.feed(".sheet").isVisible(), false, "no sheet");
  const { current, cards } = await h.storage("session");
  assert.deepEqual([current.slug, current.set.answered, cards.length], ["a", 0, 0]);
  await h.answer("7"); await h.page.waitForSelector('[data-testid="exercise-next-question"]'); await sleep(220); await h.page.click('button:text-is("Next question")'); await sleep(300);
  await h.page.click('[data-testid="start-over-button"]'); // and from the second
  await h.page.click("[data-ka-restart] button");
  await h.page.waitForSelector('[data-testid="exercise-progress-0-incomplete-current"]');
  await h.doSet(0);
  await sheet(h, /4 of 4/);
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

// Google, as the extension's service worker sees it: the sheet, and the script that writes to it.
const sheetWith = (target) => async (h) => {
  await (await h.worker()).evaluate((target) => {
    const day = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" });
    self.cell = "";
    self.written = [];
    const real = self.fetch;
    self.fetch = async (url, init) => {
      if (String(url).startsWith("https://docs.google.com/")) return new Response(`,Course,Course Target\r\nInitial,0%,0%\r\n${day},${self.cell},${target}%`, { headers: { "content-type": "text/csv" } });
      if (!String(url).startsWith("https://script.google.com/")) return real(url, init);
      self.written.push(JSON.parse(init.body));
      self.cell = `${self.written.at(-1).value}%`;
      return new Response('{"ok":true}');
    };
  }, target);
};
const LINKS = { sheetUrl: "https://docs.google.com/spreadsheets/d/abc/edit?gid=5#gid=5", scriptUrl: "https://script.google.com/macros/s/xyz/exec" };

run("the bar counts down to the sheet's target, the feed stops there, and the cell is written only once confirmed", { cfg: { levels: {} }, storage: LINKS }, async (h) => {
  await sheetWith(25)(h); // one of the four skills
  await start(h);
  assert.match(await h.feed(".left").innerText(), /^0% of today done, about \d+ min of work left$/);
  await h.answer("7");
  await until(async () => /^25% of today done/.test(await h.feed(".left").innerText()), 3000, "a quarter of the set");
  await h.page.click('button:text-is("Next question")');
  await h.doSet(0, 3);
  await sheet(h, /target is reached/);
  await h.page.evaluate(() => { window.CFG.levels.a = "proficient"; });
  await h.feed('.do button:text-is("Done")').click();
  await sheet(h, /Write Course 25% to your sheet\?\s*Today's cell is empty/);
  const written = async () => (await h.worker()).evaluate(() => self.written);
  assert.deepEqual(await written(), []);
  await h.feed("[data-primary]").click();
  await until(async () => (await written()).length, 3000, "the write");
  const now = new Date();
  assert.deepEqual(await written(), [{ gid: 5, course: "Course", day: `${now.getMonth() + 1}-${now.getDate()}`, was: null, value: 25 }]);
  await until(async () => /25% is in your sheet/.test(await h.feed(".note").textContent()), 3000, "the note");
});

run("'Not now' writes nothing; 'Keep going' goes on past the target", { cfg: { levels: {} }, storage: LINKS }, async (h) => {
  await sheetWith(25)(h);
  await start(h);
  await h.doSet(0);
  await sheet(h, /target is reached/);
  await h.feed('.do button:text-is("Keep going")').click();
  await until(() => path(h) === EX("b"), 3000, "b");
  await until(async () => /100% of today done/.test(await h.feed(".left").innerText()), 3000, "the bar");
  await h.page.evaluate(() => { window.CFG.levels.a = "proficient"; });
  await h.feed(".stop").click();
  await h.feed('.do button:text-is("Done")').click();
  await sheet(h, /Write Course 25%/);
  await h.feed('.do button:text-is("Not now")').click();
  await sleep(500);
  assert.deepEqual(await (await h.worker()).evaluate(() => self.written), []);
});

run("the feed's page shows today's target and that the sheet couldn't be read", { storage: { courses: course([skill("a")]) } }, async (h) => {
  await sheetWith(79)(h);
  const p = await h.context.newPage(), errors = [];
  p.on("pageerror", (e) => errors.push(e.message));
  await p.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/feed.html#${new URLSearchParams({ sheet: LINKS.sheetUrl, script: LINKS.scriptUrl })}`);
  await p.getByText("Target today 79%. In the sheet: empty.").waitFor();
  assert.equal(await h.storage("scriptUrl"), LINKS.scriptUrl);
  assert.equal(await p.getByText("Minutes before it stops").count(), 0);
  await (await h.worker()).evaluate(() => { self.fetch = async () => new Response("<html>", { status: 401 }); });
  await (await h.worker()).evaluate(() => readSheet(true));
  await p.reload();
  await p.getByText("Google didn't let this browser read the sheet").waitFor();
  await p.getByText("Target today 79%").waitFor(); // the last plan still counts
  assert.deepEqual(errors, []);
});

run("the feed's page reads the sheet again when shown and every minute, but not while a link is typed", { storage: { courses: course([skill("a")]), ...LINKS } }, async (h) => {
  await sheetWith(79)(h);
  const p = await h.context.newPage(), fill = async (value) => (await h.worker()).evaluate((v) => { self.cell = v; }, value);
  const says = (value) => p.getByText(`In the sheet: ${value}.`).waitFor({ timeout: 3000 });
  await p.clock.install();
  await p.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/feed.html`);
  await says("empty");
  await fill("41%");
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await says("41%"); // well within a minute of the last read
  await fill("42%");
  await p.clock.runFor(60e3);
  await says("42%");
  await p.getByText("Google Sheet settings").click();
  await p.locator("#sheetUrl").fill("https://docs.goo");
  await fill("43%");
  await p.clock.runFor(60e3);
  await sleep(500);
  assert.equal(await p.locator("#sheetUrl").inputValue(), "https://docs.goo");
  await says("42%");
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

run("a skill link with an empty leading span still reads its title, and a cached slug title heals on the exercise page", {
  at: KHAN + EX("a"),
  storage: {
    courses: course([{ slug: "a", unit: "u1", level: 0, levelAt: 0, title: "a", path: EX("a") }]),
    session: {
      id: 1, startedAt: Date.now(), lastAt: Date.now(), activeMs: 0, past: false,
      current: { slug: "a", path: EX("a"), title: "a", course: COURSE, reason: "wildcard", set: null, fromMs: 0 },
      cards: [], queue: [], fails: {}, skipped: [], by: "test",
    },
  },
}, async (h) => {
  await h.page.waitForSelector("#answer");
  await until(async () => (await h.feed(".bar .title").innerText()) === "Skill a", 5000, "the cached slug title to heal");
  assert.equal((await h.storage("courses"))[COURSE].skills[0].title, "Skill a");
});

// Khan Academy's page: a column as high as the window, with the streak strip on
// top, then the list of lessons and the exercise side by side.
run("a strip has a row of its own: the page moves down for it, sidebar included", {
  at: KHAN + EX("b"),
  storage: {
    courses: course(["a", "b"].map((s) => skill(s))),
    session: { id: 1, startedAt: Date.now(), lastAt: Date.now(), activeMs: 0, past: false, current: { slug: "a", path: EX("a"), title: "Skill a", course: COURSE, reason: "new", set: null, fromMs: 0 },
      cards: [], queue: [], fails: {}, skipped: [], by: "test" },
  },
}, async (h) => {
  await h.page.waitForSelector("#answer");
  await h.page.evaluate(() => {
    document.body.insertAdjacentHTML("afterbegin", `<main id="main-content"><div style="display:flex;flex-direction:column;height:100vh">
      <section class="stp-animated-banner" style="flex:none;height:57px">Streak</section>
      <div id="row" style="display:flex;flex:1;min-height:0"><aside style="width:200px">Lessons</aside></div></div></main>`);
    document.querySelector("#row").append(document.querySelector("#app"));
  });
  const layout = () => h.page.evaluate(() => {
    const box = (s) => document.querySelector(s)?.getBoundingClientRect();
    const strip = box("[data-ka-strip]"), side = document.querySelector("aside"), top = box("aside").top;
    return { strips: document.querySelectorAll("[data-ka-strip]").length, height: strip?.height, gap: strip && top - strip.bottom, exercise: box("#app").top - top,
      onTop: document.elementFromPoint(20, top + 2) === side, bottom: box("#row").bottom - innerHeight, text: Math.round(box("#text").top) };
  });
  const row = { strips: 1, height: 57, gap: 0, exercise: 0, onTop: true, bottom: 0 };
  const check = async (what) => { await sleep(600); const { text, ...rest } = await layout(); assert.deepEqual(rest, row, what); return text; };
  const launching = await check("the launch strip in focus mode");
  await h.feed(".launch").click();
  await until(() => h.feed(".bar .stop").isVisible(), 5000, "the bar");
  await h.page.waitForSelector("#answer");
  assert.equal(await check("the bar in focus mode"), launching, "the question stays where it was");
  await h.feed(".stop").click();
  assert.equal(await check("under the sheet"), launching, "the question stays where it was");
  await h.page.locator("[data-ka-feed] .sheet button").last().waitFor();
  await h.tablet("second");
  await check("the bar in the streak strip's place");
});

run("the day's bar has a part per course, as wide as the skills it needs", { cfg: { levels: {} }, storage: { ...LINKS, courses: { ...course([skill("a"), skill("b"), skill("c"), skill("d")]),
  "/math/z": { id: "/math/z", path: "/math/z", title: "Zoology", on: true, seenAt: 1, skills: ["w", "x", "y", "z"].map((s) => ({ ...skill(s), path: `/math/z/u1/l/e/${s}` })) } } } }, async (h) => {
  await (await h.worker()).evaluate(() => {
    const day = new Date().toLocaleDateString("en-US", { month: "short", day: "numeric" }), real = self.fetch;
    self.fetch = async (url, init) => String(url).startsWith("https://docs.google.com/")
      ? new Response(`,Course,Course Target,Zoology,Zoology Target\r\n${day},,25%,,75%`, { headers: { "content-type": "text/csv" } }) : real(url, init);
  });
  await start(h);
  const key = async () => (await h.feed(".key span").allInnerTexts()).join();
  const share = () => h.feed(".split").evaluate((t) => { const w = (e) => e.getBoundingClientRect().width; return [...t.children].map((p) => [Math.round((4 * w(p)) / w(t)), Math.round((100 * w(p.firstChild)) / w(p))]); });
  await until(async () => await key() === "Course 0/1,Zoology 0/3", 3000, "the courses");
  assert.deepEqual(await share(), [[1, 0], [3, 0]]);
  const now = (await h.feed(".key .now").innerText()).startsWith("Course") ? 0 : 1;
  await h.doSet(0, 3);
  await until(async () => (await share())[now][1] === (now ? 25 : 75), 3000, "three right answers");
  assert.equal((await share())[1 - now][1], 0);
});

run("a new skill offers its lesson video, keeps the feed strip on the video, and comes back without re-prompting", {
  cfg: { lessonVideo: "intro-vid" },
}, async (h) => {
  await start(h);
  await h.feed(".lesson").waitFor();
  const [offer, question] = [await h.feed(".lesson").boundingBox(), await h.page.locator(".perseus-renderer").boundingBox()];
  assert.ok(offer.y + offer.height <= question.y, "the offer is above the question, not over it");
  assert.equal(await h.feed(".sheet").isVisible(), false);
  await h.feed('.lesson button:text-is("Watch video")').click();
  await until(() => path(h).endsWith("/v/intro-vid"), 5000, "video page");
  await until(() => h.feed(".bar .tag").innerText().then((t) => t === "Video"), 5000, "video strip");
  assert.equal(await h.feed(".bar .back").isVisible(), true);
  await h.feed(".bar .back").click();
  await until(() => path(h) === EX("a"), 5000, "back to exercise");
  await h.page.waitForSelector("#answer");
  await sleep(400);
  assert.equal(await h.feed(".lesson").isVisible(), false, "no second offer after watching");
  // Clicking a target="_blank" Related content link stays in the same tab as part of the feed.
  const tabsBefore = h.context.pages().length;
  await h.page.click('#content-library-content-panel a[href*="/v/"]');
  await until(() => path(h).endsWith("/v/intro-vid"), 5000, "same-tab navigation to video");
  assert.equal(h.context.pages().length, tabsBefore, "no new tab opened");
  await h.feed(".bar .back").click();
  await until(() => path(h) === EX("a"), 5000, "back to exercise again");
  await h.page.waitForSelector("#answer");
  await h.doSet(3);
  await until(() => h.feed('.sheet button:text-is("Watch video")').isVisible(), 5000, "Watch video on low-score sheet");
});

for (const [how, act] of [
  ["I know this", (h) => h.feed('.lesson button:text-is("I know this")').click()],
  ["answering the question", (h) => h.answer("7")],
]) run(`the lesson offered for a new skill goes away on ${how}, and the set counts in full`, { cfg: { lessonVideo: "intro-vid" } }, async (h) => {
  await start(h);
  await h.feed(".lesson").waitFor();
  await act(h);
  await h.feed(".lesson").waitFor({ state: "hidden" });
  if (how === "I know this") await h.doSet(0);
  else { await h.page.click('button:text-is("Next question")'); await h.doSet(0, 3); }
  await sheet(h, /4 of 4/);
});

run("a line that opens the scratchpad leaves the lesson offered for a new skill, and the question, where they are", { cfg: { lessonVideo: "intro-vid" } }, async (h) => {
  await start(h);
  await h.feed(".lesson").waitFor();
  const top = async () => (await h.page.locator(".perseus-renderer").boundingBox()).y, before = await top(), x = 700, y = before + 200;
  await h.pen("mousePressed", x, y);
  await until(() => h.page.locator('[data-testid="drawing-area"]').isVisible(), 3000, "the scratchpad");
  await until(async () => await h.page.locator("#related a").count() === 0, 3000, "the lesson's link to go");
  await sleep(500);
  assert.deepEqual([await h.feed(".lesson").isVisible(), await top()], [true, before], "nothing moves under the pen");
  await h.pen("mouseMoved", x + 10, y);
  await h.pen("mouseReleased", x + 10, y);
  await h.answer("7");
  await h.feed(".lesson").waitFor({ state: "hidden" });
});

run("the sheet stands on Khan Academy's footer, and its popover clears the sheet", {}, async (h) => {
  await start(h);
  await h.page.evaluate(() => document.body.insertAdjacentHTML("beforeend", `<div data-testid="content-library-footer" style="position:fixed;left:200px;right:0;bottom:0;height:66px;background:#fff"><div role="tooltip">Show solution</div></div>
    <div id="popover" style="position:fixed;right:0;top:0;height:100px;transform:translateY(0)"><button data-testid="popover-close-btn">x</button></div>`));
  await h.doSet(1);
  await sheet(h, /3 of 4/);
  // The page puts it in place only after adding it.
  await h.page.evaluate(() => { document.querySelector("#popover").style.transform = `translateY(${innerHeight - 170}px)`; });
  await sleep(500);
  const box = (sel) => h.page.locator(sel).boundingBox(), up = await h.feed(".sheet").boundingBox(), footer = await box('[data-testid="content-library-footer"]'), popover = await box("#popover");
  assert.deepEqual([up.x, up.y + up.height], [footer.x, footer.y]);
  assert.ok(popover.y + popover.height <= up.y, "the popover ends above the sheet");
  assert.equal(await h.feed(".sheet .primary").count(), 0, "the footer has the filled button");
  assert.equal(await h.page.locator('[role="tooltip"]').isVisible(), false, "no tooltip sticks out from under the sheet");
  // On a page without one it goes back to the bottom.
  await h.page.evaluate(() => document.querySelector('[data-testid="content-library-footer"]').remove());
  await until(async () => { const b = await h.feed(".sheet").boundingBox(); return b.y + b.height === (await h.page.evaluate(() => innerHeight)); }, 3000, "the sheet at the bottom");
});
