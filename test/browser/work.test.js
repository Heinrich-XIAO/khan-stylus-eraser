// Time really worked (work.js), as the feed's clock and the history page count it.
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org";
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch(opts); try { await fn(h); } finally { await h.close(); } });

// Time passes for the extension's scripts on the page, with nothing done.
const wait = async (h, seconds) => (await h.worker()).evaluate(async ([url, ms]) => {
  const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [ms], func: (ms) => { const now = Date.now; Date.now = () => now() + ms; } });
}, [h.page.url(), seconds * 1000]);
const near = (got, want, what) => assert.ok(got >= want && got < want + 5, `${what}: ${got} s, not about ${want} s`);

run("the feed's clock counts 15 s of reading each new question, and nothing of a 12 s pause on one", {
  at: KHAN + COURSE, storage: { courses: course([skill("a"), skill("b")]) },
}, async (h) => {
  await h.feed(".launch").click();
  await h.page.waitForSelector("#answer");
  await until(() => h.feed(".left").innerText().then((t) => /%/.test(t)), 5000, "the bar");
  await sleep(1200); // it looks once a second whether the page is at the set yet
  await wait(h, 15);
  await h.page.click("#answer");
  await wait(h, 12);
  await h.page.click("#answer");
  await wait(h, 8);
  await h.answer("7");
  await h.page.click('[data-testid="exercise-next-question"]');
  await h.page.waitForSelector('[data-testid="exercise-check-answer"]');
  await wait(h, 15);
  await h.page.click("#answer");
  await h.focus(h.page, false); // saves
  near(await until(async () => { const ms = (await h.storage("session")).activeMs; return ms > 30e3 && ms / 1000; }, 5000, "the time saved"), 38, "active");
});

run("the history page counts 15 s of reading and nothing of a 12 s pause, left blank on the track", { at: `${KHAN}${COURSE}/u1/l/e/a` }, async (h) => {
  await sleep(400);
  await wait(h, 15);
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await wait(h, 12);
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await h.page.fill("#answer", "7");
  await wait(h, 8);
  await h.page.click('[data-testid="exercise-check-answer"]');
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(600);
  const id = await (await h.worker()).evaluate(async () => (await HistoryDB.sessions())[0].id);
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html?ids=${encodeURIComponent(id)}`);
  const text = await v.locator(".tl-summary").innerText();
  const [, working, entering, total] = text.match(/(\d+) sec working it out, (\d+) sec entering the answer[^]*Time on this question: (\d+) sec/) ?? assert.fail(text);
  near(+working, 15, "working it out");
  near(+entering, 8, "entering");
  near(+total, 23, "in all");
  const widths = await v.evaluate(() => Object.fromEntries(["working", "idle"].map((k) => [k, [...document.querySelectorAll(`.tl-mark.${k}`)].reduce((sum, m) => sum + parseFloat(m.style.width), 0)])));
  assert.ok(Math.abs(widths.working / widths.idle - 15 / 12) < 0.25, `the idle 12 s aren't painted as work: ${JSON.stringify(widths)}`);
  assert.match(await v.locator(".tl-legend").innerText(), /Idle/);
});

run("switching away from the browser window counts as away from the page", {
  at: KHAN + COURSE, storage: { courses: course([skill("a"), skill("b")]) },
}, async (h) => {
  await h.feed(".launch").click();
  await h.page.waitForSelector("#answer");
  await until(() => h.feed(".left").innerText().then((t) => /%/.test(t)), 5000, "the bar");
  await h.page.click("#answer");
  await wait(h, 4);
  await h.focus(h.page, false);
  await wait(h, 20); // under 30 s, so without focus tracking the feed would count this as thinking
  await h.focus(h.page, true);
  await wait(h, 4);
  await h.page.fill("#answer", "7");
  await h.page.click('[data-testid="exercise-check-answer"]');
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await h.focus(h.page, false);
  await wait(h, 16); // saved every 15 s, while unfocused so it doesn't add to the question's time
  const active = await until(async () => { const ms = (await h.storage("session")).activeMs; return ms > 7e3 && ms / 1000; }, 5000, "the time saved");
  near(active, 8, "feed active (excluding 20 s unfocused)");
  const id = await (await h.worker()).evaluate(async () => (await HistoryDB.sessions())[0].id);
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html?ids=${encodeURIComponent(id)}`);
  const text = await v.locator(".tl-summary").innerText();
  const [, total] = text.match(/Time on this question: (\d+) sec/) ?? assert.fail(text);
  near(+total, 8, "history total (excluding 20 s unfocused)");
  assert.ok(await v.locator('.tl-mark[title^="Away from the page"]').count() >= 1, "away mark in timeline");
});

run("watching a video in a new tab counts toward the feed's active time without inflating the exercise", {
  at: KHAN + COURSE, storage: { courses: course([skill("a"), skill("b")]) },
}, async (h) => {
  await h.feed(".launch").click();
  await h.page.waitForSelector("#answer");
  await until(() => h.feed(".left").innerText().then((t) => /%/.test(t)), 5000, "the bar");
  await h.focus(h.page, false);
  const v = await h.context.newPage();
  await v.goto(`${KHAN}${COURSE}/u1/l/v/intro-vid`);
  await until(() => v.locator("[data-ka-strip] .back").isVisible(), 5000, "feed strip on video tab");
  await (await h.worker()).evaluate(async (url) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => {
      const vid = document.createElement("video");
      Object.defineProperty(vid, "paused", { get: () => false });
      Object.defineProperty(vid, "ended", { get: () => false });
      document.body.append(vid);
    } });
  }, v.url());
  await sleep(1200);
  await (await h.worker()).evaluate(async ([url, ms]) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [ms], func: (ms) => { const now = Date.now; Date.now = () => now() + ms; } });
  }, [v.url(), 20000]);
  await sleep(1500);
  const s = await h.storage("session");
  near(s.activeMs / 1000, 20, "feed activeMs includes video watching");
  near(s.current.fromMs / 1000, 20, "fromMs advances so exercise estimate isn't inflated");
});
