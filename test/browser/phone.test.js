// A phone: fingers instead of the stylus, and Khan Academy's keypad under the answer field.
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, COURSE } = require("./harness.js");
const at = `https://www.khanacademy.org${COURSE}/u1/l/e/a`;
const run = (name, cfg, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at, cfg, phone: true }); try { await fn(h, fingers(h)); } finally { await h.close(); } });

// Like the real field: the focus is on it, and only its React component can be written to.
const FIELD = `<div class="keypad-input" id="answer" tabindex="0" style="width:64px;height:44px;border:1px solid"><div class="mq-editable-field" style="width:100%;height:100%"></div></div>
  <img src="x" alt="" style="display:none" onerror="(() => {
    const el = document.getElementById('answer'), state = window.phoneField ??= { latex: '', saved: '' };
    const component = { mathField: { mathField: { write: (s) => { state.latex += s; } }, getContent: () => state.latex }, props: { onChange: (v) => { state.saved = v; } } };
    if (!window.CFG.changed) el.__reactFiber$fixture = { stateNode: el, return: { stateNode: component, return: null } };
    el.onclick = () => el.focus();
  })()">`;

const fingers = (h) => {
  const touch = (type, ...points) => h.cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([x, y], id) => ({ x, y, id })) });
  return {
    touch,
    async line(x, y, dx = 100) {
      await touch("touchStart", [x, y]);
      for (let i = 1; i <= 10; i++) { await touch("touchMove", [x + dx * i / 10, y + i]); await sleep(12); }
      await touch("touchEnd");
      await sleep(250);
    },
    async two(dy = 0) {
      await touch("touchStart", [100, 300]);
      await sleep(20);
      await touch("touchStart", [100, 300], [200, 310]);
      for (let i = 1; dy && i <= 10; i++) { await touch("touchMove", [100, 300 + dy * i / 10], [200, 310 + dy * i / 10]); await sleep(12); }
      await sleep(40);
      await touch("touchEnd");
      await sleep(250);
    },
    async tap(sel) {
      const b = await h.page.locator(sel).first().boundingBox();
      await touch("touchStart", [b.x + b.width / 2, b.y + b.height / 2]);
      await sleep(40);
      await touch("touchEnd");
      await sleep(250);
    },
  };
};
const drawn = (h) => h.page.evaluate(() => document.querySelectorAll("#drawing-area-shapes-group > path").length);
const focusMode = (h) => until(() => h.page.evaluate(() => document.documentElement.classList.contains("ka-stylus-focus")), 5000, "focus mode");
const status = (h) => h.page.locator("[data-ka-dictate] [role=status]").innerText();
async function say(h, f, latex, wait) {
  await (await h.worker()).evaluate((latex) => {
    globalThis.fetch = async (url) => String(url).endsWith("/transcribe") ? new Response("null")
      : new Response(`${JSON.stringify({ t: "done", result: { transcript: "said", ops: [{ op: "add", line: 0, latex, uncertain: false, note: "" }] } })}\n`);
  }, latex);
  const b = await h.page.locator("[data-ka-dictate] [part=talk]").boundingBox();
  const tap = async () => { await f.touch("touchStart", [b.x + b.width / 2, b.y + b.height / 2]); await f.touch("touchEnd"); };
  await tap();
  await until(async () => /Listening/.test(await status(h)), 5000, "listening");
  await sleep(900); // less than the pause that would end a take by itself
  await tap();
  await until(async () => wait.test(await status(h)), 8000, `the note to say ${wait}`);
}
const field = (h) => h.page.evaluate(() => window.phoneField);

run("a finger's first line opens the scratchpad and is drawn whole", { undo: true }, async (h, f) => {
  await focusMode(h);
  await f.line(60, 300);
  await until(async () => await drawn(h) === 1, 3000, "the line");
  const [points] = await h.strokes();
  assert.deepEqual([points[0], points.at(-1)], [[60, 300], [160, 310]]);
  assert.ok(points.every(([x, y]) => x >= 60 && y >= 300), JSON.stringify(points));
});

run("two fingers: a tap is one Undo, a drag scrolls, and neither leaves a mark", { undo: true, panel: 300, tall: 900 }, async (h, f) => {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(200);
  await f.line(60, 200);
  await f.line(60, 240);
  assert.equal(await drawn(h), 2);
  await f.two();
  assert.equal(await drawn(h), 1);
  await f.two(-120);
  assert.equal(await drawn(h), 1);
  assert.ok(await h.page.evaluate(() => document.querySelector("#panel").scrollTop) > 80);
  await f.line(60, 200);
  assert.equal(await drawn(h), 2, "one finger draws again");
});

run("speech goes into the phone's answer field, which a tap reaches through the scratchpad", { undo: true, question: FIELD }, async (h, f) => {
  await f.tap("#answer");
  await say(h, f, "\\frac{1}{2}", /Heard/);
  assert.deepEqual(await field(h), { latex: "\\frac{1}{2}", saved: "\\frac{1}{2}" });
  assert.equal(await h.page.locator('[data-testid="drawing-area"]').isVisible(), false);

  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(200);
  await f.line(100, 300);
  await f.tap("#answer");
  assert.equal(await drawn(h), 1, "the tap leaves no dot");
  await say(h, f, "x", /Heard/);
  assert.equal((await field(h)).saved, "\\frac{1}{2}x");

  await f.line(100, 340);
  await say(h, f, "y=2", /Heard/);
  assert.equal((await field(h)).saved, "\\frac{1}{2}x", "after drawing, speech is for the scratchpad");
  assert.equal(await h.page.locator("[data-ka-latex]").count(), 1);
});

run("if Khan Academy's field has changed, it says that nothing was written", { question: FIELD, changed: true }, async (h, f) => {
  await f.tap("#answer");
  await say(h, f, "5", /can’t hold that/);
  assert.equal((await field(h)).saved, "");
});

test("the problem feed fits a phone: its bar has the skill's name and Stop, and the microphone keeps off its sheet", { timeout: 60000, skip }, async () => {
  const h = await launch({ at: `https://www.khanacademy.org${COURSE}`, phone: true });
  try {
    await h.feed(".launch").click();
    await h.page.waitForSelector("#answer");
    await until(() => h.feed(".left").innerText().then((t) => /%/.test(t)), 5000, "the feed's bar");
    const width = await h.page.evaluate(() => innerWidth), title = await h.feed(".title").boundingBox(), stop = await h.feed(".stop").boundingBox();
    assert.ok(title.width > 10 && title.x + title.width <= stop.x, `the name ${JSON.stringify(title)} beside Stop ${JSON.stringify(stop)}`);
    assert.ok(stop.x + stop.width <= width, "all of Stop is on the screen");
    const mic = h.page.locator("[data-ka-dictate] [part=talk]");
    await until(() => mic.isVisible(), 3000, "the microphone");
    await h.feed(".stop").click();
    await until(() => h.feed(".sheet").isVisible(), 3000, "the sheet");
    assert.ok(!await mic.isVisible(), "the microphone isn't over the sheet's buttons");
  } finally { await h.close(); }
});

run("holding a dictated line highlights it and edits that line only, and a stroke from it is still a stroke", { undo: true }, async (h, f) => {
  await h.page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div role="dialog" aria-modal="true" class="ta-hide ta-display-hide" style="display:none"></div>')); // the cookie banner, answered
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(200);
  await f.line(60, 400);
  await say(h, f, "x^{2}", /Heard/);
  await say(h, f, "y=1", /Heard/);
  const latex = () => h.page.locator("[data-ka-latex]").evaluateAll((els) => els.map((el) => el.getAttribute("data-ka-latex")));
  const held = h.page.locator("[data-ka-held]");
  assert.deepEqual(await latex(), ["x^{2}", "y=1"]);
  const before = await drawn(h);
  const middle = async () => { const b = await h.page.locator("[data-ka-latex]").first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2]; };

  await (await h.worker()).evaluate(() => {
    globalThis.fetch = async (url, init) => {
      if (String(url).endsWith("/transcribe")) return new Response("null");
      globalThis.sent = JSON.parse(init.body.get("meta"));
      return new Response(`${JSON.stringify({ t: "done", result: { transcript: "make it cubed", ops: [{ op: "replace", line: sent.target, latex: "x^{3}", uncertain: false, note: "" }] } })}\n`);
    };
  });
  await f.touch("touchStart", await middle());
  await until(async () => /Listening/.test(await status(h)), 5000, "listening");
  const mark = await held.boundingBox(), line = await h.page.locator("[data-ka-latex]").first().boundingBox();
  assert.ok(mark.x < line.x && mark.y < line.y && mark.x + mark.width > line.x + line.width && mark.y + mark.height > line.y + line.height, "the highlight is around the line");
  await sleep(1300);
  if (process.env.SHOT) await h.page.screenshot({ path: process.env.SHOT });
  await f.touch("touchEnd");
  await until(async () => /make it cubed/.test(await status(h)), 8000, "the edit");
  const { lines, target } = await (await h.worker()).evaluate(() => globalThis.sent);
  assert.deepEqual([lines, target], [["x^{2}", "y=1"], 1]);
  assert.deepEqual(await latex(), ["x^{3}", "y=1"]);
  assert.equal(await held.count(), 0, "the highlight goes");
  assert.equal(await drawn(h), before, "the hold leaves no dot");

  const [x, y] = await middle();
  await f.line(x, y);
  assert.equal(await drawn(h), before + 1, "a stroke that starts on a line is drawn");
  assert.deepEqual((await h.strokes()).at(-1)[0].map(Math.round), [x, y].map(Math.round), "from its start");
  await f.two();
  await f.two();
  assert.deepEqual(await latex(), ["x^{2}", "y=1"], "the edit is one Undo");

  // With the microphone on, a hold is about its line too, and the microphone is still on after it.
  const button = h.page.locator("[data-ka-dictate] [part=talk]"), mic = await button.boundingBox();
  const tap = async () => { await f.touch("touchStart", [mic.x + 25, mic.y + 25]); await f.touch("touchEnd"); };
  await (await h.worker()).evaluate(() => { const answer = globalThis.fetch; globalThis.fetch = (url, init) => !String(url).endsWith("/transcribe") && !JSON.parse(init.body.get("meta")).target ? new Response(`${JSON.stringify({ t: "done", result: { transcript: "hm", ops: [] } })}\n`) : answer(url, init); });
  await tap();
  await until(async () => /Listening/.test(await status(h)), 5000, "listening");
  await f.touch("touchStart", await middle());
  await until(() => held.count(), 5000, "the highlight");
  await sleep(1300);
  await f.touch("touchEnd");
  await until(async () => (await latex())[0] === "x^{3}", 8000, "the edit of the held line");
  await until(async () => !(await held.count()), 8000, "the highlight to go");
  assert.equal(await button.getAttribute("aria-pressed"), "true");
  await tap();
  assert.equal(await button.getAttribute("aria-pressed"), "false");
});
