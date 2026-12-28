// The pomodoro timer (pomodoro.js) on the page, across tabs and in the feed.
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = `${KHAN}${COURSE}/u1/l/e/a`;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: EX, ...opts }); try { await fn(h); } finally { await h.close(); } });
const pill = (page) => page.locator("[data-ka-pomodoro] div");
const press = (page, label) => pill(page).getByText(label).click();
const says = (page, want) => until(async () => want.test(await pill(page).innerText({ timeout: 300 }).catch(() => "")), 3000, `${want}`);
const setTimer = async (h, timer) => (await h.worker()).evaluate((pomodoro) => chrome.storage.local.set({ pomodoro }), timer);
const over = (kind, round = 1) => ({ kind, round, endsAt: Date.now() - 1000 });
// Counts the notes each tab's scripts play.
const listen = async (h) => (await h.worker()).evaluate(async () => {
  for (const { id } of await chrome.tabs.query({ url: "*://*.khanacademy.org/*" })) {
    await chrome.scripting.executeScript({ target: { tabId: id }, func: () => {
      const start = OscillatorNode.prototype.start;
      OscillatorNode.prototype.start = function (at) { document.documentElement.dataset.notes = 1 + +(document.documentElement.dataset.notes ?? 0); return start.call(this, at); };
    } });
  }
});
const notes = (page) => page.evaluate(() => +(document.documentElement.dataset.notes ?? 0));

run("start, pause, resume and stop, the same in every tab and after a load", {}, async (h) => {
  await press(h.page, "Pomodoro");
  await says(h.page, /^Work 24:5\d$/);
  const two = await h.context.newPage();
  await two.goto(KHAN + COURSE);
  await says(two, /^Work 24:/);
  await press(two, "Work");
  await press(two, "Pause");
  await says(h.page, /^Resume 24:/);
  const left = await pill(h.page).innerText();
  await sleep(1500);
  await h.page.reload();
  await says(h.page, /^Resume 24:/);
  assert.equal(await pill(h.page).innerText(), left);
  await press(h.page, "Resume");
  await says(two, /^Work 24:/);
  await press(h.page, "Work");
  await press(h.page, "Stop");
  await says(h.page, /^Pomodoro$/);
  await until(async () => !(await pill(two).count()), 3000, "no timer on a page without a question");
});

run("one tab rings when a block runs out, and the next waits for a press", {}, async (h) => {
  const two = await h.context.newPage();
  await two.goto(EX);
  for (const page of [h.page, two]) { await page.bringToFront(); await page.click("#answer"); }
  await listen(h);
  await setTimer(h, { kind: "work", round: 4, endsAt: Date.now() + 1500 });
  await until(async () => await notes(h.page) + await notes(two), 8000, "the sound");
  await sleep(1000);
  assert.deepEqual([await notes(h.page), await notes(two)], [0, 2], "the tab last used");
  await says(two, /^Take a 15 min break/);
  await press(two, "Take a");
  await says(two, /^Break 14:5\d$/);
  await setTimer(h, over("break"));
  await press(two, "back to work");
  await says(two, /^Work 24:/);
});

run("pressing the pill keeps the answer field and leaves the scratchpad closed", {}, async (h) => {
  await h.page.click("#answer");
  const box = await pill(h.page).boundingBox();
  await h.pen("mousePressed", box.x + 20, box.y + 15);
  await h.pen("mouseReleased", box.x + 20, box.y + 15);
  await says(h.page, /^Work 24:/);
  assert.equal(await h.page.evaluate(() => document.activeElement.id), "answer");
  assert.equal(await h.page.locator('[data-testid="drawing-area"]').isVisible(), false);
});

run("the feed offers the break after a set, on its main button", { at: KHAN + COURSE, storage: { courses: course([skill("a"), skill("b")]) } }, async (h) => {
  await h.feed(".launch").click();
  await h.page.waitForSelector("#answer");
  await setTimer(h, over("work"));
  await says(h.page, /^Take a 5 min break/);
  const corner = (await pill(h.page).boundingBox()).y;
  await h.doSet(0);
  await until(() => h.feed(".sheet").isVisible(), 4000, "the sheet");
  assert.equal(await h.feed("[data-primary]").innerText(), "Take a 5 min break");
  await sleep(700);
  const [timer, sheet] = [await pill(h.page).boundingBox(), await h.feed(".sheet").boundingBox()];
  assert.ok(timer.y + timer.height < sheet.y, "the timer is above the sheet");
  await h.tablet("bottom");
  await says(h.page, /^Break 4:5\d$/);
  assert.equal(await h.feed("[data-primary]").innerText(), "Next", "the set after the break waits there");
  await sleep(600);
  await h.tablet("bottom");
  await until(async () => (await h.page.innerText("#text").catch(() => "")).includes("of b"), 6000, "the next set");
  assert.equal((await pill(h.page).boundingBox()).y, corner, "back in its corner");
});
