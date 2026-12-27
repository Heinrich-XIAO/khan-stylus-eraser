// Focus mode, the tablet keys, and the site in another language (content.js, background.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until } = require("./harness.js");
const EX = "https://www.khanacademy.org/math/c/u1/l/e/a";
const run = (name, opts, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: EX, ...opts }); try { await fn(h); } finally { await h.close(); } });
const focusOn = (h) => h.page.evaluate(() => document.documentElement.classList.contains("ka-stylus-focus"));
const padOpen = (h) => h.page.evaluate(() => document.querySelector('[data-testid="drawing-area"]').style.display !== "none");
const windowState = async (h) => (await h.worker()).evaluate(async () => (await chrome.windows.getAll())[0].state);

async function stroke(h, x, y, opts = {}) {
  await h.pen("mousePressed", x, y, opts);
  for (let i = 1; i < 5; i++) await h.pen("mouseMoved", x + 10 * i, y, opts);
  await h.pen("mouseReleased", x + 40, y, { force: 0, ...opts });
}

// The labels es.khanacademy.org shows (looked up 2026-12-24).
const ES = { pen: "Herramienta de pluma", text: "Herramienta de texto", eraser: "Herramienta borrador", draw: "Ejercicio de dibujar", check: "Comprobar", skip: "Saltar" };
run("on the Spanish site, the pen draws on the open scratchpad", { at: EX.replace("www", "es"), cfg: { names: ES } }, async (h) => {
  await h.page.click('[data-testid="toggle-drawing-area"]');
  await sleep(300);
  await stroke(h, 200, 150);
  await sleep(1500);
  assert.deepEqual([await padOpen(h), (await h.strokes()).length], [true, 1], "[scratchpad still open, strokes drawn]");
});

run("focus mode never goes fullscreen, by a click, a key or the tablet", { cfg: { letsGo: true } }, async (h) => {
  const full = async () => [await h.page.evaluate(() => !!document.fullscreenElement), await windowState(h)];
  await h.page.waitForSelector("#go");
  await h.page.click("#go"); await h.page.waitForSelector("#answer"); await sleep(500);
  assert.equal(await focusOn(h), true);
  await h.page.mouse.click(600, 700); await h.page.keyboard.press("a"); await sleep(800);
  assert.deepEqual(await full(), [false, "normal"], "after a click and a key");
  await h.tablet("second"); await sleep(300);
  assert.deepEqual([await focusOn(h), await h.page.locator("#ka-stylus-focus-button").count()], [false, 1]);
  await h.tablet("second"); await sleep(800);
  assert.deepEqual([await focusOn(h), ...await full()], [true, false, "normal"], "after the tablet key");
  await h.tablet("second"); await sleep(300);
  await h.page.click("#ka-stylus-focus-button"); await sleep(800);
  assert.deepEqual([await focusOn(h), ...await full()], [true, false, "normal"], "after the Focus button");
});

run("the tablet's bottom key does nothing while the browser isn't the app in front", {}, async (h) => {
  await h.page.fill("#answer", "12"); // a half-typed answer
  await (await h.worker()).evaluate(async () => { const [w] = await chrome.windows.getAll(); await chrome.windows.update(w.id, { state: "minimized" }); });
  await until(async () => (await windowState(h)) === "minimized", 3000, "a minimized window");
  await h.tablet("bottom"); // pressed for a drawing app; the helper reads the keys whatever app is in front
  await sleep(500);
  assert.deepEqual((await h.log()).filter((l) => /^check/.test(l)), []);
});

run("in focus mode a finger scrolls a long question", { cfg: { panel: 450, tall: 1200 } }, async (h) => {
  assert.ok(await focusOn(h));
  const swipe = async () => {
    await h.cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 500, y: 400 }] });
    for (let i = 1; i <= 12; i++) { await h.cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: 500, y: 400 - 25 * i }] }); await sleep(16); }
    await h.cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await sleep(900);
  };
  await swipe();
  const first = await h.page.evaluate(() => document.querySelector("#panel").scrollTop);
  await swipe();
  const second = await h.page.evaluate(() => document.querySelector("#panel").scrollTop);
  assert.deepEqual([await padOpen(h), first > 150, second > first + 150], [false, true, true], `scratchpad still closed, both swipes scroll (${first}, ${second})`);
});

run("in focus mode dragging the question's scrollbar scrolls it", { cfg: { panel: 450, tall: 1200 }, scrollbars: true }, async (h) => {
  assert.ok(await focusOn(h));
  const b = await h.page.evaluate(() => { const p = document.querySelector("#panel"), r = p.getBoundingClientRect(); return { x: r.right - 6, y: r.top + 60, bar: p.offsetWidth - p.clientWidth }; });
  assert.ok(b.bar > 0, "a scrollbar that takes room");
  await h.page.mouse.move(b.x, b.y); await h.page.mouse.down();
  for (let i = 1; i <= 8; i++) await h.page.mouse.move(b.x, b.y + 15 * i);
  await h.page.mouse.up();
  await sleep(700);
  assert.deepEqual([await h.page.evaluate(() => document.querySelector("#panel").scrollTop > 100), await padOpen(h), await h.strokes()], [true, false, []]);
});

run("a page opened on a long question starts at its first line in focus mode", { cfg: { real: 450, tall: 1200 } }, async (h) => {
  assert.ok(await focusOn(h));
  await sleep(500);
  const [text, panel] = await h.page.evaluate(() => [document.querySelector("#text").getBoundingClientRect().top, document.querySelector("#panel").getBoundingClientRect().top]);
  assert.ok(text >= panel, `the first line is ${panel - text} px above the visible part`);
});

run("the tablet's bottom key doesn't press Check behind an open dialog", { cfg: { startOver: true } }, async (h) => {
  await h.page.fill("#answer", "12"); // a half-typed answer
  await h.page.click('[data-testid="start-over-button"]'); // "Don't give up yet!", with a Keep going button
  await h.page.waitForSelector("[role=dialog]");
  await h.tablet("bottom");
  await sleep(400);
  assert.deepEqual((await h.log()).filter((l) => /^check/.test(l)), []);
});

run("focus mode turned off with the tablet key stays off for the next set of the feed", { at: "https://www.khanacademy.org/math/c", cfg: { routeMs: 2600 } }, async (h) => {
  await h.feed(".launch").click(); await h.page.waitForSelector("#answer"); await sleep(500);
  await h.tablet("second"); await sleep(500);
  assert.equal(await focusOn(h), false);
  await h.doSet(0); await h.feed(".sheet [data-primary]").click(); // Next
  await until(async () => /of b/.test(await h.page.innerText("#text", { timeout: 200 }).catch(() => "")), 8000, "the next set"); await sleep(500);
  assert.equal(await focusOn(h), false);
});

// above: the strip the Mac keeps over a fullscreen page, next to a notch.
for (const [above, covered] of [[0, 62], [30, 32]]) run(`the whole page moves down by the ${covered} px the Mac's bars cover, with ${above} px above it`, {}, async (h) => {
  await h.page.waitForSelector("#answer");
  await h.page.mouse.move(500, 300);
  await h.page.click("#answer");
  // Headless Chromium on a Mac doesn't go fullscreen: tell the extension's scripts it did.
  await (await h.worker()).evaluate(async ([url, above]) => {
    const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [above], func: (above) => {
      window.matchMedia = (q) => ({ matches: q === "(display-mode: fullscreen)" });
      Object.defineProperty(window, "outerWidth", { configurable: true, get: () => innerWidth });
      Object.defineProperty(screen, "height", { configurable: true, get: () => innerHeight + above });
    } });
  }, [h.page.url(), above]);
  await h.page.evaluate(() => { const b = document.body.appendChild(document.createElement("b")); b.id = "fixed"; b.style.cssText = "position:fixed;top:10px"; });
  const tops = () => h.page.evaluate(() => ["#answer", "#fixed"].map((s) => Math.round(document.querySelector(s).getBoundingClientRect().top)));
  const before = await tops(), moved = before.map((y) => y + covered);
  await h.page.mouse.move(500, 30);
  assert.deepEqual(await tops(), before, "near the top, not at it");
  await h.page.mouse.move(500, 0);
  assert.deepEqual(await tops(), moved);
  await h.page.mouse.move(500, covered - 5);
  assert.deepEqual(await tops(), moved, "still on the bars");
  await h.page.mouse.move(500, covered + 5);
  assert.deepEqual(await tops(), before);
});
