// Full replay: smooth mid-stroke drawing + cursor, live page/answer state,
// and scroll viewport (recorder.js, viewer.js, viewer.html).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = `${KHAN}${COURSE}/u1/l/e/a`;
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: EX, ...opts }); try { await sleep(400); await fn(h); } finally { await h.close(); } });

const pad = async (h) => { await h.page.click('[data-testid="toggle-drawing-area"]'); await sleep(300); };
const timelines = async (h) => (await h.worker()).evaluate(async () => {
  const s = (await HistoryDB.sessions()).sort((a, b) => a.startedAt - b.startedAt);
  return (await Promise.all(s.map((x) => HistoryDB.timelines(x.id)))).flat();
});
async function openViewer(h) {
  const id = await (await h.worker()).evaluate(async () => (await HistoryDB.sessions()).sort((a, b) => a.startedAt - b.startedAt).at(-1).id);
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html?ids=${encodeURIComponent(id)}`);
  await v.waitForSelector(".tl-slider", { timeout: 5000 });
  await sleep(800);
  return v;
}
const scrub = (v, t) => v.evaluate((t) => {
  const s = document.querySelector(".tl-slider");
  s.value = String(t);
  s.dispatchEvent(new Event("input", { bubbles: true }));
}, t);

run("replays a stroke smoothly mid-stroke with a live pen cursor", {}, async (h) => {
  await pad(h);
  await h.pen("mousePressed", 120, 180);
  for (let i = 1; i <= 6; i++) {
    await sleep(40);
    await h.pen("mouseMoved", 120 + 30 * i, 180);
  }
  await sleep(40);
  await h.pen("mouseReleased", 300, 180, { force: 0 });
  await sleep(500);

  const [tl] = await timelines(h);
  const st = tl.events.find((e) => e.type === "stroke");
  const sh = tl.events.find((e) => e.type === "shape" && e.op === "add");
  assert.ok(st && st.points.length >= 3, `stroke has pointer samples: ${JSON.stringify(st?.points)}`);
  assert.ok(sh && sh.end > sh.t, `shape has stroke end time: ${JSON.stringify(sh)}`);

  const v = await openViewer(h);
  await scrub(v, (st.t + st.end) / 2);
  const mid = await v.evaluate(() => {
    const doc = document.querySelector("iframe").contentDocument;
    const path = doc.querySelector('[data-testid="drawing-area"] svg > g path');
    const cur = doc.querySelector('[data-testid="drawing-area"] .ka-replay-cursor');
    return {
      len: path?.getTotalLength() ?? 0,
      dash: parseFloat(path?.style.strokeDasharray || "0"),
      offset: parseFloat(path?.style.strokeDashoffset || "0"),
      cx: cur ? parseFloat(cur.getAttribute("cx")) : null,
    };
  });
  assert.ok(mid.len > 100, `path length measured (${mid.len})`);
  assert.ok(mid.dash > 0 && mid.offset > 0 && mid.offset < mid.len, `partially drawn mid-stroke: ${JSON.stringify(mid)}`);
  assert.ok(mid.cx !== null && mid.cx > 120 && mid.cx < 300, `cursor near midpoint: ${JSON.stringify(mid)}`);

  await scrub(v, st.end + 1000);
  const end = await v.evaluate(() => {
    const doc = document.querySelector("iframe").contentDocument;
    const path = doc.querySelector('[data-testid="drawing-area"] svg > g path');
    return {
      hasCursor: !!doc.querySelector('[data-testid="drawing-area"] .ka-replay-cursor'),
      offset: path?.style.strokeDashoffset || "",
    };
  });
  assert.deepEqual(end, { hasCursor: false, offset: "" });
});

run("replays typed answers and hints as the page changed over time", { cfg: { hints: 180 } }, async (h) => {
  await sleep(250);
  const tStart = Date.now() - 100;
  await h.page.fill("#answer", "1");
  await sleep(300);
  const tFirst = Date.now();
  await h.page.click('[data-testid="exercise-check-answer"]');
  await h.page.waitForSelector('button:text-is("Try again")');
  await sleep(250);
  await h.page.click('[data-testid="exercise-skip-button"]'); // Hints after a miss
  await sleep(300);
  const tHint = Date.now();
  await h.page.click('button:text-is("Try again")');
  await h.answer("7");
  await h.page.waitForSelector('[data-testid="exercise-next-question"]');
  await sleep(400);

  const v = await openViewer(h);
  const read = () => v.evaluate(() => {
    const doc = document.querySelector("iframe").contentDocument;
    return { val: doc.querySelector("#answer")?.value ?? "", hint: !!doc.querySelector(".perseus-hint-renderer") };
  });

  await scrub(v, tStart);
  assert.deepEqual(await read(), { val: "", hint: false }, "blank at start");

  await scrub(v, tFirst);
  assert.deepEqual(await read(), { val: "1", hint: false }, "first typed answer");

  await scrub(v, tHint);
  assert.deepEqual(await read(), { val: "1", hint: true }, "hint visible after opening");

  const max = await v.evaluate(() => +document.querySelector(".tl-slider").max);
  await scrub(v, max);
  assert.deepEqual(await read(), { val: "7", hint: true }, "final answer at end");
});

run("replays scroll viewport position over a tall question", { cfg: { real: 450, tall: 900 } }, async (h) => {
  await sleep(300);
  const tBefore = Date.now();
  await h.page.evaluate(() => { document.querySelector("#panel").scrollTop += 220; });
  await sleep(300);
  const tAfter = Date.now();
  await h.answer("7");
  await sleep(500);

  const [tl] = await timelines(h);
  const scrolls = tl.events.filter((e) => e.type === "scroll");
  assert.ok(scrolls.length >= 2, `recorded scroll events: ${JSON.stringify(scrolls)}`);
  assert.ok(scrolls.some((s) => s.y >= 200), `scrolled y recorded: ${JSON.stringify(scrolls)}`);

  const v = await openViewer(h);
  const vp = () => v.evaluate(() => {
    const el = document.querySelector(".replay-viewport");
    return { display: getComputedStyle(el).display, top: parseFloat(el.style.top || "0"), height: parseFloat(el.style.height || "0") };
  });

  await scrub(v, tBefore);
  const before = await vp();
  assert.equal(before.display, "block");
  assert.equal(before.top, 0);

  await scrub(v, tAfter);
  const after = await vp();
  assert.equal(after.display, "block");
  assert.ok(after.top >= 200, `viewport moved down: ${JSON.stringify(after)}`);

  const max = await v.evaluate(() => +document.querySelector(".tl-slider").max);
  await scrub(v, max);
  assert.equal((await vp()).display, "none", "hidden at end");
});

run("replays erasures one by one as the stylus eraser sweeps across strokes", {}, async (h) => {
  await pad(h);
  // Draw two horizontal strokes at y=140 and y=260.
  for (const y of [140, 260]) {
    await h.pen("mousePressed", 140, y);
    await h.pen("mouseMoved", 220, y);
    await h.pen("mouseReleased", 220, y, { force: 0 });
    await sleep(120);
  }
  await sleep(200);

  // Sweep down with the stylus side button (right-click eraser) across both strokes.
  await h.pen("mousePressed", 180, 100, { button: "right" });
  await sleep(120);
  await h.pen("mouseMoved", 180, 140, { button: "right" }); // erases first stroke
  await sleep(200);
  await h.pen("mouseMoved", 180, 200, { button: "right" }); // between strokes
  await sleep(200);
  await h.pen("mouseMoved", 180, 260, { button: "right" }); // erases second stroke
  await sleep(120);
  await h.pen("mouseReleased", 180, 290, { button: "right", force: 0 });
  await sleep(500);

  const [tl] = await timelines(h);
  const removes = tl.events.filter((e) => e.type === "shape" && e.op === "remove");
  const eraseStroke = tl.events.find((e) => e.type === "stroke" && /eras/i.test(e.tool || ""));
  assert.equal(removes.length, 2, `two removals recorded: ${JSON.stringify(removes)}`);
  assert.ok(removes[1].t - removes[0].t >= 150, `erased at distinct times, not batched: ${JSON.stringify(removes)}`);
  assert.ok(eraseStroke && eraseStroke.points.length >= 3, `eraser stroke has points: ${JSON.stringify(eraseStroke)}`);

  const v = await openViewer(h);
  const state = () => v.evaluate(() => {
    const doc = document.querySelector("iframe").contentDocument;
    return {
      paths: doc.querySelectorAll('[data-testid="drawing-area"] svg > g path').length,
      erasingCursor: !!doc.querySelector('[data-testid="drawing-area"] .ka-replay-cursor.erasing'),
    };
  });

  // Just after eraser starts, before touching first stroke: 2 paths + eraser cursor.
  await scrub(v, (eraseStroke.t + removes[0].t) / 2);
  assert.deepEqual(await state(), { paths: 2, erasingCursor: true }, "before first erase");

  // Midpoint between first and second erase: 1 path left + eraser cursor.
  await scrub(v, (removes[0].t + removes[1].t) / 2);
  assert.deepEqual(await state(), { paths: 1, erasingCursor: true }, "between first and second erase");

  // At the end: both erased, cursor gone.
  const max = await v.evaluate(() => +document.querySelector(".tl-slider").max);
  await scrub(v, max);
  assert.deepEqual(await state(), { paths: 0, erasingCursor: false }, "all erased at end");
});


const line = async (h, y, opts) => {
  await h.pen("mousePressed", 140, y, opts);
  await h.pen("mouseMoved", 220, y, opts);
  await h.pen("mouseReleased", 220, y, { ...opts, force: 0 });
  await sleep(500);
};
const shapeOps = async (h) => (await timelines(h))[0].events.filter((e) => e.type === "shape").map((e) => e.op);
const pathsAt = async (v, t) => { await scrub(v, t); return v.evaluate(() => document.querySelector("iframe").contentDocument.querySelectorAll('[data-testid="drawing-area"] svg > g path').length); };

run("an eraser stroke that hits nothing leaves the drawing in the replay", { cfg: { undo: true } }, async (h) => {
  await pad(h);
  await line(h, 140);
  await line(h, 200);
  await line(h, 330, { button: "right" });
  await line(h, 260);
  assert.deepEqual(await shapeOps(h), ["add", "add", "add"]);
  // The copies are still the shapes they stand for.
  await line(h, 140, { button: "right" });
  assert.deepEqual(await shapeOps(h), ["add", "add", "add", "remove"]);
  const [{ events }] = await timelines(h), eraser = events.find((e) => e.type === "stroke" && /eras/i.test(e.tool));
  const v = await openViewer(h);
  assert.equal(await pathsAt(v, eraser.end + 200), 2, "after the miss");
  assert.equal(await pathsAt(v, events.findLast((e) => e.op === "remove").t - 1), 3, "before the hit");
});

run("an old recording that has the drawing removed by such a stroke replays without it", {}, async (h) => {
  await pad(h);
  await line(h, 140);
  await line(h, 200);
  await line(h, 260);
  // As it was recorded: the first two gone, then added again with the third.
  const gone = await (await h.worker()).evaluate(async () => {
    const [s] = await HistoryDB.sessions(), [tl] = await HistoryDB.timelines(s.id);
    const [a, b, c] = tl.events.filter((e) => e.type === "shape");
    const at = (b.end + c.t) / 2;
    await HistoryDB.appendEvents({ problemId: tl.problemId, sessionId: s.id, events: [
      ...[a, b].map(({ id }) => ({ t: at, type: "shape", op: "remove", id })),
      ...[a, b].map((e, i) => ({ ...e, t: c.t, end: c.end, id: `copy${i}` })),
      { t: c.end + 50, type: "shape", op: "remove", id: "copy0" }] }); // then really erased
    return { at, last: c.end + 50 };
  });
  await (await h.worker()).evaluate(async () => {
    const [s] = await HistoryDB.sessions(), [d] = await HistoryDB.drawings(s.id);
    await HistoryDB.saveDrawing({ ...d, shapes: d.shapes.replace(/<path[^>]*>(<\/path>)?/, "") });
  });
  const v = await openViewer(h);
  assert.equal(await pathsAt(v, gone.at + 1), 2, "after the miss");
  assert.equal(await pathsAt(v, gone.last - 1), 3, "with the third");
  assert.equal(await pathsAt(v, gone.last + 0.5), 2, "a real erase still shows");
});

run("a question whose styles come late isn't left as tall as it was without them", {}, async (h) => {
  await h.page.fill("#answer", "7");
  await sleep(900);
  await h.context.route("**/late.css", async (route) => { await sleep(1000); await route.fulfill({ contentType: "text/css", body: "#tall { height: 300px !important }" }); });
  const v = await h.context.newPage();
  await v.goto(`chrome-extension://${new URL((await h.worker()).url()).hostname}/viewer.html`);
  const height = await v.evaluate(async () => {
    const problem = { index: 0, width: 600, viewportWidth: 600, load: "a", html: '<div id="tall" style="height:9000px"></div>', attempts: [] };
    const view = questionView(problem, { loads: { a: [{ href: "https://www.khanacademy.org/late.css" }] } }, null, null);
    document.body.append(view.wrap);
    const at = Date.now();
    while (Date.now() - at < 2500) { view.seek(null); await new Promise((r) => setTimeout(r, 50)); }
    return view.wrap.querySelector("iframe").offsetHeight;
  });
  assert.equal(height, 400); // at least
});
