// The history page against the exercise (viewer.js, recorder.js). Each test
// copies one thing Khan Academy's own page does that khan-fixture.js doesn't,
// looked up on the public site on 2026-12-24.
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = `${KHAN}/math/c/u1/l/e/a`;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: EX, ...opts }); try { await sleep(500); await fn(h); } finally { await h.close(); } });

const togglePad = async (h) => { await h.page.click('[data-testid="toggle-drawing-area"]'); await sleep(300); };
async function stroke(h, x, y) {
  await h.pen("mousePressed", x, y);
  for (let i = 1; i < 6; i++) await h.pen("mouseMoved", x + 12 * i, y);
  await h.pen("mouseReleased", x + 60, y, { force: 0 });
  await sleep(500); // the drawing is stored at most every 300 ms
}
const history = async (h) => (await h.worker()).evaluate(async () => {
  const sessions = (await HistoryDB.sessions()).sort((a, b) => a.startedAt - b.startedAt);
  return Promise.all(sessions.map(async (s) => (await HistoryDB.problems(s.id)).sort((a, b) => a.startedAt - b.startedAt).map((p) => [p.index, p.attempts.map((a) => a.status)])));
});

// Where the drawing is against the question's text, in the page or the snapshot.
const placeOf = (doc) => {
  const path = doc.querySelector('[data-testid="drawing-area"] #drawing-area-shapes-group path, [data-testid="drawing-area"] svg > g path').getBoundingClientRect();
  const svg = doc.querySelector('[data-testid="drawing-area"] svg').getBoundingClientRect(), text = doc.querySelector("#text").getBoundingClientRect();
  return { x: Math.round(path.x - text.x), y: Math.round(path.y - text.y), cutOff: path.bottom > svg.bottom + 1 || path.right > svg.right + 1 };
};
const live = (h) => h.page.evaluate(`(${placeOf})(document)`);
async function openHistory(h) {
  const id = new URL((await h.worker()).url()).host;
  await h.context.unrouteAll(); // the harness refuses the history page's own scripts too
  const page = await h.context.newPage();
  await page.goto(`chrome-extension://${id}/viewer.html`);
  await page.click("a.row");
  await page.waitForFunction(() => document.querySelector("iframe")?.contentDocument?.querySelector('[data-testid="drawing-area"] path'));
  await sleep(700);
  return page;
}

// The scratchpad covers the exercise's whole panel, which the page stretches to
// the window: 579 px high with a 388 px question at 1300 x 850. The height
// comes from the elements around it.
run("the history shows what was drawn below the question", {}, async (h) => {
  await h.page.evaluate(() => {
    const ex = document.querySelector("#ex");
    ex.parentElement.style.height = "620px"; // the buttons at the bottom of the window, as on the real page
    ex.style.height = "100%";
  });
  await togglePad(h);
  await stroke(h, 200, 450);
  const there = await live(h);
  assert.equal(there.cutOff, false, "the page shows it");
  await togglePad(h);
  await h.answer("7");
  await sleep(700);
  const view = await openHistory(h);
  const seen = await view.evaluate(`(${placeOf})(document.querySelector("iframe").contentDocument)`);
  assert.equal(seen.cutOff, false, `the stroke is outside the drawing's box: ${JSON.stringify({ there, seen })}`);
});

// With the scratchpad closed, which it has to be to type an answer, the page
// shows "Related content" under the question: links with a white background and
// z-index 2. The drawing area has no z-index.
run("the history shows the drawing over the page, not behind Related content", {
  cfg: { question: '<input type="text" id="answer"><a id="related" href="#" style="display:block;position:relative;z-index:2;background:#fff;height:120px;margin-top:20px">Related video</a>' },
}, async (h) => {
  const y = await h.page.evaluate(() => {
    const area = document.querySelector('[data-testid="drawing-area"]'), related = document.querySelector("#related");
    area.style.zIndex = "";
    new MutationObserver(() => { related.style.display = area.style.display === "none" ? "block" : "none"; }).observe(area, { attributes: true, attributeFilter: ["style"] });
    // The fixture draws at the pointer's window coordinates, inside the drawing area.
    const r = related.getBoundingClientRect();
    return r.y + r.height / 2 - document.querySelector("#ex").getBoundingClientRect().y;
  });
  await togglePad(h);
  await stroke(h, 200, y);
  await togglePad(h);
  await h.answer("7");
  await sleep(700);
  const view = await openHistory(h);
  const top = await view.evaluate(() => {
    const doc = document.querySelector("iframe").contentDocument, path = doc.querySelector('[data-testid="drawing-area"] path');
    for (let el = path; el.dataset?.testid !== "drawing-area"; el = el.parentElement) el.style.pointerEvents = "auto";
    path.style.cssText += "stroke:#000;stroke-width:6";
    const r = path.getBoundingClientRect(), el = doc.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2);
    return el.id || el.tagName;
  });
  assert.equal(top, "path", "what shows where the stroke was drawn");
});

// An answer Khan Academy can't grade yet ("almost correct, but it needs to be
// simplified", "it is missing a % at the end") isn't a try there: the dot stays empty and the next
// answer can still be right first time. The button says "Try again" while the
// message shows, as after a wrong answer, and "Check" once it's dismissed.
run("an answer Khan Academy doesn't grade isn't recorded as incorrect", {}, async (h) => {
  await h.page.evaluate(() => {
    const button = document.querySelector('[data-testid="exercise-check-answer"]'), check = button.onclick;
    const ask = () => {
      if (document.querySelector("#answer").value !== "14/2") return check();
      setTimeout(() => { button.textContent = "Try again"; button.onclick = () => { button.textContent = "Check"; button.onclick = ask; }; }, 30);
    };
    button.onclick = ask;
  });
  await h.answer("14/2");
  await sleep(700);
  assert.ok(await h.page.locator('[data-testid="exercise-progress-0-incomplete-current"]').count(), "Khan Academy didn't count it");
  await h.page.click('button:text-is("Try again")');
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-progress-0-correct-current"]');
  await sleep(900);
  assert.deepEqual(await history(h), [[[0, ["correct"]]]]);
});
