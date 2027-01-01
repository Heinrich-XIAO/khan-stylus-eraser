// Dictation (dictate.js), with a microphone that beeps and MathTex's server stood in for.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { execFileSync } = require("node:child_process");
const { encodeWav } = require("../../dictate-core.js");
const { skip, launch, sleep, until, COURSE } = require("./harness.js");
const at = `https://www.khanacademy.org${COURSE}/u1/l/e/a`;
const run = (name, cfg, fn, mic) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at, cfg, mic }); try { await fn(h); } finally { await h.close(); } });

const add = (latex, more) => ({ op: "add", line: 0, latex, uncertain: false, note: "", ...more });
// What the server answers next, and what it was sent.
const server = async (h, ops, { transcript = "said", fail, slow = 0, early = null } = {}) => (await h.worker()).evaluate(([ops, transcript, fail, slow, early]) => {
  globalThis.fetched ??= globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    if (!String(url).startsWith("https://mathtex.vercel.app/")) return fetched(url, init);
    if (String(url).endsWith("/transcribe")) { globalThis.paused = true; return new Response(JSON.stringify(early && { text: early })); }
    globalThis.sent = { ...JSON.parse(init.body.get("meta")), bytes: init.body.get("audio")?.size };
    await new Promise((r) => setTimeout(r, slow));
    if (fail) return new Response(JSON.stringify({ error: fail }), { status: 400 });
    return new Response(`{"t":"delta","text":"{"}\n${JSON.stringify({ t: "done", result: { transcript, ignore: !ops.length, ops } })}\n`);
  };
}, [ops, transcript, fail, slow, early]);
const sent = async (h) => (await h.worker()).evaluate(() => globalThis.sent);
const pill = (h) => h.page.locator("[data-ka-dictate] span");
const says = (h, re) => until(async () => (await pill(h).count()) && re.test(await pill(h).innerText()), 8000, `the pill to say ${re}`);
async function say(h, wait = /Heard/) {
  await h.page.keyboard.down("Space");
  await says(h, /Listening/);
  await sleep(1300);
  await h.page.keyboard.up("Space");
  await says(h, wait);
}
const lines = (h) => h.page.evaluate(() => [...document.querySelectorAll("#drawing-area-shapes-group > path")].map((p) => p.getAttribute("data-ka-latex")));
const blur = (h) => h.page.evaluate(() => document.activeElement.blur());

run("holding Space writes on the scratchpad, and the next take edits those lines", { undo: true }, async (h) => {
  await blur(h);
  await server(h, [add("x^{2}+1"), add("\\frac{dy}{dx}=\\sqrt{x}")]);
  await say(h);
  assert.deepEqual(await lines(h), ["x^{2}+1", "\\frac{dy}{dx}=\\sqrt{x}"]);
  const meta = await sent(h);
  assert.deepEqual(meta.lines, []);
  assert.match(meta.context, /Work it out/);
  assert.ok(meta.bytes > 16000);
  const boxes = await h.page.evaluate(() => [...document.querySelectorAll("#drawing-area-shapes-group > path")].map((p) => { const b = p.getBBox(); return [b.x, b.y, b.width, b.height]; }));
  assert.ok(boxes[0][2] > 20 && boxes[0][3] > 10 && boxes[0][1] > 50 && boxes[1][1] > boxes[0][1] + boxes[0][3], JSON.stringify(boxes));
  if (process.env.SHOT) await h.page.screenshot({ path: process.env.SHOT });

  await server(h, [{ op: "replace", line: 1, latex: "x^{3}+1", uncertain: false, note: "" }, { op: "delete", line: 2, latex: "", uncertain: false, note: "" }]);
  await say(h);
  assert.deepEqual((await sent(h)).lines, ["x^{2}+1", "\\frac{dy}{dx}=\\sqrt{x}"]);
  assert.deepEqual(await lines(h), ["x^{3}+1"]);
  const now = await h.page.evaluate(() => { const b = document.querySelector("#drawing-area-shapes-group > path").getBBox(); return [b.x, b.y]; });
  assert.ok(Math.hypot(now[0] - boxes[0][0], now[1] - boxes[0][1]) < 0.1, "a changed line stays in its place");
  const kept = () => h.worker().then((w) => w.evaluate(async () => (await HistoryDB.drawings((await HistoryDB.sessions())[0].id)).map((d) => d.shapes).join()));
  await until(async () => (await kept()).includes('data-ka-latex="x^{3}+1"'), 3000, "the line in the question history");
  await h.page.click('[aria-label="Undo"]');
  assert.deepEqual(await lines(h), ["x^{2}+1", "\\frac{dy}{dx}=\\sqrt{x}"], "one take is one Undo");
});

run("in the answer box it's typed there, and a tap of Space is a space", {}, async (h) => {
  await h.page.click("#answer");
  await server(h, [add("1\\frac{3}{4}")]);
  await say(h);
  assert.equal(await h.page.inputValue("#answer"), "1 3/4");
  assert.equal(await h.page.locator('[data-testid="drawing-area"]').isVisible(), false);
  await h.page.keyboard.press("Space");
  await sleep(300);
  assert.equal(await h.page.inputValue("#answer"), "1 3/4 ");
  await server(h, [add("\\int x\\,dx")]);
  await say(h, /can’t hold that/);
  assert.equal(await h.page.inputValue("#answer"), "1 3/4 ");
});

run("the tablet's third key starts and ends a take", {}, async (h) => {
  await blur(h);
  await server(h, [add("y=2", { uncertain: true, note: "two or to" })]);
  await h.tablet("third");
  await says(h, /Listening/);
  await sleep(1300);
  await h.tablet("third");
  await says(h, /Not sure: two or to/);
  assert.deepEqual(await lines(h), ["y=2"]);
});

run("a take that ends on the next question isn't written on it", {}, async (h) => {
  await blur(h);
  await server(h, [add("x")], { slow: 1500 });
  await say(h, /Writing/);
  await h.answer("7");
  await h.page.click('button:text-is("Next question")');
  await says(h, /question changed/);
  assert.deepEqual(await lines(h), []);
});

run("a failed take can be sent again, Escape drops one, and noise changes nothing", {}, async (h) => {
  await blur(h);
  await server(h, [], { fail: "overloaded" });
  await say(h, /Couldn’t write that/);
  await server(h, [add("z")]);
  await h.page.locator("[data-ka-dictate] button").click();
  await says(h, /Heard/);
  assert.deepEqual(await lines(h), ["z"]);
  await server(h, [], { fail: "no words" });
  await say(h, /any words/);
  await h.page.keyboard.down("Space");
  await says(h, /Listening/);
  await h.page.keyboard.press("Escape");
  await says(h, /Cancelled/);
  await h.page.keyboard.up("Space");
  assert.deepEqual(await lines(h), ["z"]);
});

// A second of sound, then silence.
const spoken = path.join(os.tmpdir(), `ka-spoken-${process.pid}.wav`);
fs.writeFileSync(spoken, encodeWav(Float32Array.from({ length: 16000 * 20 }, (_, i) => (i < 16000 ? 0.4 * Math.sin(i / 6) : 0)), 16000));
test.after(() => fs.rmSync(spoken));
run("what was said before a pause is transcribed while the key is still held", {}, async (h) => {
  await blur(h);
  await server(h, [add("x")], { early: "ex" });
  await h.page.keyboard.down("Space");
  await until(async () => (await h.worker()).evaluate(() => globalThis.paused), 8000, "the early transcript");
  await h.page.keyboard.up("Space");
  await says(h, /Heard/);
  const meta = await sent(h);
  assert.equal(meta.transcript, "ex");
  assert.equal(meta.bytes, undefined);
  assert.deepEqual(await lines(h), ["x"]);
}, spoken);

run("Space works from the scratchpad's tools, and keeps its job in a note", { text: true }, async (h) => {
  await blur(h);
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await h.page.locator('[aria-label="Text Tool"]').click();
  await h.page.mouse.click(300, 300);
  await h.page.locator("foreignObject textarea").click();
  await h.page.keyboard.type("a b");
  assert.equal(await h.page.inputValue("foreignObject textarea"), "a b");
  await h.page.evaluate(() => { const bar = document.querySelector("[role=radiogroup]"); bar.setAttribute("role", "toolbar"); });
  await h.page.keyboard.press("Tab");
  await h.page.locator('[aria-label="Text Tool"]').focus();
  await server(h, [add("x")]);
  await say(h);
  assert.deepEqual(await h.page.evaluate(() => [...document.querySelectorAll("[data-ka-latex]")].map((p) => p.getAttribute("data-ka-latex"))), ["x"]);
  assert.equal(await h.page.locator('[aria-label="Text Tool"]').getAttribute("aria-checked"), "true", "the tool is as it was");
  assert.equal(await h.page.locator("foreignObject").count(), 1);
});

// Two words of a second each, with the pause between them and after them that ends a take.
const twoWords = path.join(os.tmpdir(), `ka-two-words-${process.pid}.wav`);
fs.writeFileSync(twoWords, encodeWav(Float32Array.from({ length: 16000 * 30 }, (_, i) => (i % 64000 >= 16000 && i % 64000 < 32000 && i < 128000 ? 0.4 * Math.sin(i / 6) : 0)), 16000));
test.after(() => fs.rmSync(twoWords));
const pressed = (h) => h.page.locator("[data-ka-dictate] [part]").getAttribute("aria-pressed");
run("the button turns the microphone on, and each thing said is written at its pause until it's turned off", {}, async (h) => {
  const box = await until(() => h.page.locator("[data-ka-dictate] [part]").boundingBox(), 3000, "the button");
  assert.equal(await pill(h).innerText(), "Talk");
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await blur(h);
  await server(h, [add("x")]);
  await h.pen("mousePressed", x, y);
  await h.pen("mouseReleased", x, y);
  await until(async () => (await lines(h)).length === 1, 8000, "the first thing said");
  assert.equal(await pressed(h), "true");
  await server(h, [add("y")]);
  await until(async () => (await lines(h)).length === 2, 8000, "the second, with nothing touched");
  const meta = await sent(h);
  assert.deepEqual(meta.lines, ["x"]);
  assert.ok(meta.bytes < 32000 * 3.3, `without the silence before it: ${meta.bytes} bytes`);
  await says(h, /Heard/);
  await says(h, /Listening/);
  await h.page.mouse.click(x, y);
  await says(h, /^Talk$/);
  assert.equal(await pressed(h), "false");
  await sleep(1500);
  assert.deepEqual(await lines(h), ["x", "y"], "silence writes nothing");
  await h.page.evaluate(() => window.__fixture.go("/math/c"));
  await until(async () => !(await pill(h).count()), 8000, "no button without a question");
}, twoWords);

run("with the microphone on, speech goes into the answer field it was begun in, and turning it off writes the rest", {}, async (h) => {
  await h.page.click("#answer");
  await server(h, [add("7")]);
  await h.page.locator("[data-ka-dictate] [part]").click({ position: { x: 20, y: 20 } });
  await says(h, /Listening/);
  await sleep(1700);
  await h.page.locator("[data-ka-dictate] [part]").click({ position: { x: 20, y: 20 } });
  await says(h, /Heard/);
  assert.equal(await h.page.inputValue("#answer"), "7");
  assert.equal(await pressed(h), "false");
}, twoWords);

run("the microphone goes off when the tab is hidden, and at Escape", {}, async (h) => {
  await blur(h);
  await server(h, []);
  const button = h.page.locator("[data-ka-dictate] [part]");
  for (const off of [() => h.page.keyboard.press("Escape"), () => h.hide(h.page, true)]) {
    await button.click({ position: { x: 20, y: 20 } });
    await says(h, /Listening/);
    await off();
    await until(async () => (await pressed(h)) === "false", 3000, "the microphone to go off");
    await says(h, /^Talk$/);
  }
  assert.deepEqual(await lines(h), []);
}, spoken);

run("takes are kept with their sound, to download from the history page", {}, async (h) => {
  await blur(h);
  await server(h, [add("x^{2}")], { transcript: "x squared" });
  await say(h);
  await server(h, [], { fail: "overloaded" });
  await say(h, /Couldn’t write that/);
  await server(h, [add("z")], { transcript: "z" });
  await h.page.locator("[data-ka-dictate] button").click(); // the same take again
  await says(h, /Heard/);
  const id = new URL((await h.worker()).url()).host, history = await h.context.newPage();
  await history.goto(`chrome-extension://${id}/viewer.html`);
  const row = history.locator(".row", { hasText: "Dictation recordings" });
  assert.match(await row.innerText(), /2 takes · [2-6] s/);
  const [file] = await Promise.all([history.waitForEvent("download"), row.getByText("Download").click()]);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ka-takes-"));
  try {
    await file.saveAs(path.join(dir, "t.tar"));
    execFileSync("tar", ["xf", "t.tar"], { cwd: dir });
    const takes = JSON.parse(fs.readFileSync(path.join(dir, "takes.json"), "utf8"));
    assert.deepEqual(takes.map((t) => [t.transcript, t.ops[0].latex, t.lines, t.into, t.error]), [["x squared", "x^{2}", [], "scratchpad", undefined], ["z", "z", ["x^{2}"], "scratchpad", undefined]]);
    for (const t of takes) {
      const wav = fs.readFileSync(path.join(dir, t.clip));
      assert.equal(wav.toString("latin1", 0, 4), "RIFF");
      assert.equal(wav.length, 44 + wav.readUInt32LE(40));
      assert.ok(wav.length > 32000);
    }
  } finally { fs.rmSync(dir, { recursive: true }); }
  history.on("dialog", (d) => d.accept());
  await row.getByText("Delete").click();
  await until(async () => !(await row.count()), 3000, "the row to go");
  assert.equal(await (await h.worker()).evaluate(async () => (await TakesDB.all()).length), 0);
});
