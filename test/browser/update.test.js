// The extension updating itself while it is in use, as after a git pull (background.js's file watcher).
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), path = require("node:path");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = (s) => `${COURSE}/u1/l/e/${s}`;
const run = (name, opts, fn) => test(name, { timeout: 90000, skip }, async () => { const h = await launch({ at: KHAN + EX("a"), ...opts }); try { await fn(h); } finally { await h.close(); } });
const focused = (h) => h.page.evaluate(() => [document.documentElement.classList.contains("ka-stylus-focus"), !!document.fullscreenElement]);

run("an update caught halfway doesn't leave the extension dead", {}, async (h) => {
  await sleep(1300);
  const file = path.join(h.ext, "manifest.json"), whole = fs.readFileSync(file, "utf8");
  fs.writeFileSync(file, whole.slice(0, 400)); // half written when the watcher looks
  await sleep(1500);
  fs.writeFileSync(file, whole); // the pull is done
  await sleep(6000);
  await h.page.reload();
  await sleep(1000);
  assert.equal(await h.page.locator("[data-ka-feed]").count(), 1, "the extension runs on a freshly loaded page");
});

run("after an update in fullscreen, Esc still ends focus mode", {}, async (h) => {
  await h.page.mouse.click(600, 600);
  await until(async () => (await focused(h)).every(Boolean), 3000, "fullscreen focus mode");
  await h.hotReload();
  assert.deepEqual(await focused(h), [true, true], "focus mode carries on over the update");
  await h.page.evaluate(() => document.exitFullscreen()); // what the browser does on Esc
  await sleep(500);
  assert.deepEqual([(await focused(h))[0], await h.page.locator("#ka-stylus-focus-button").count()], [false, 1]);
});

run("after an update, the tablet key still leaves the fullscreen it made", {}, async (h) => {
  const win = async () => (await h.worker()).evaluate(async () => (await chrome.windows.getAll())[0].state);
  await sleep(500);
  await h.tablet("second"); await sleep(300); await h.tablet("second"); // focus is on by itself: off, then on with fullscreen
  await until(async () => (await win()) === "fullscreen", 4000, "a fullscreen window");
  await sleep(1700);
  await h.hotReload();
  await h.tablet("second");
  await sleep(800);
  assert.deepEqual([(await focused(h))[0], await win()], [false, "normal"]);
});

run("after an update, going back to a skill still loads the page", {
  at: KHAN + COURSE,
  storage: { courses: course([skill("a"), skill("b"), skill("c")]), skills: { a: { path: EX("a"), title: "Skill a", course: COURSE, sets: [{ at: Date.now() - 864e5, right: 4, total: 4 }] } } },
}, async (h) => {
  const on = (s) => until(async () => new RegExp(`of ${s}\\b`).test(await h.page.innerText("#text", { timeout: 200 }).catch(() => "")), 8000, `exercise ${s}`);
  const sheet = () => until(() => h.feed(".sheet").isVisible(), 4000, "the sheet");
  await h.feed(".launch").click();
  await on("b");
  await sleep(500);
  await h.doSet(4); // 0 of 4: an easier one first
  await sheet();
  await h.feed('.do button:text-is("Easier one first")').click();
  await on("a");
  await sleep(500);
  await h.hotReload();
  await h.doSet(0);
  await sheet();
  await h.feed("[data-primary]").click(); // back to b
  await on("b");
  assert.deepEqual((await h.log()).filter((l) => /^stale/.test(l)), [], "Khan Academy rejects answers to a set it still has in memory");
});

run("strokes drawn just before an update are in the question history", {}, async (h) => {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(500);
  const line = async (y) => { await h.pen("mousePressed", 200, y); await h.pen("mouseMoved", 240, y); await h.pen("mouseReleased", 240, y); };
  await line(150);
  await sleep(600);
  const old = await h.worker(), gone = new Promise((r) => old.once("close", r));
  await sleep(600);
  fs.appendFileSync(path.join(h.ext, "feed-core.js"), "\n// new\n");
  await gone;
  await line(200); // while the extension restarts
  await h.worker();
  await sleep(1500);
  assert.equal((await h.strokes()).length, 2);
  await h.page.click('[data-testid="toggle-drawing-area"]'); // put it away and answer
  await h.answer("7");
  await sleep(500);
  await h.page.click('button:text-is("Next question")');
  await sleep(600);
  const drawings = await (await h.worker()).evaluate(async () => (await Promise.all((await HistoryDB.sessions()).map((s) => HistoryDB.drawings(s.id)))).flat());
  assert.equal(Math.max(...drawings.map((d) => d.shapes.match(/<path/g)?.length ?? 0)), 2);
});

run("a page loaded while the extension updates gets one copy of it", {}, async (h) => {
  // The install event goes through the open tabs one by one, and waits for a
  // tab that is still loading. The exercise is loaded afresh in that time.
  h.state.html = async (url) => {
    if (url.pathname === "/held.js") { await sleep(6000); return "//"; }
    return url.pathname === "/slow" && `<!DOCTYPE html><body>slow<script src="/held.js"></script></body>`;
  };
  const exercise = await h.context.newPage();
  await exercise.goto(KHAN + EX("a"));
  await sleep(1200);
  const old = await h.worker(), gone = new Promise((r) => old.once("close", r));
  h.page.goto(KHAN + "/slow").catch(() => {}); // the first tab
  await sleep(300);
  fs.appendFileSync(path.join(h.ext, "feed-core.js"), "\n// new\n");
  await gone;
  await h.worker();
  await sleep(500);
  await exercise.reload();
  await sleep(700);
  assert.equal(await exercise.locator("[data-ka-feed]").count(), 1, "one copy from the page load");
  await sleep(6000);
  assert.equal(await exercise.locator("[data-ka-feed]").count(), 1, "still one after the install event reached the tab");
});

run("an update that renames a script is taken in", {}, async (h) => {
  await sleep(1300);
  const old = await h.worker(), gone = new Promise((r) => old.once("close", r));
  fs.renameSync(path.join(h.ext, "progress.js"), path.join(h.ext, "progress2.js"));
  const file = path.join(h.ext, "manifest.json");
  fs.writeFileSync(file, fs.readFileSync(file, "utf8").replace("progress.js", "progress2.js"));
  await Promise.race([gone, sleep(8000).then(() => { throw new Error("no reload"); })]);
  await h.worker();
  await h.page.reload();
  await sleep(800);
  assert.equal(await h.page.locator("[data-ka-feed]").count(), 1);
});
