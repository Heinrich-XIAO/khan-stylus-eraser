// The notice when Khan Academy is open in more than one tab (tabs.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, COURSE } = require("./harness.js");
const KHAN = "https://www.khanacademy.org", EX = `${KHAN}${COURSE}/u1/l/e/a`;
const run = (name, fn) => test(name, { timeout: 60000, skip }, async () => { const h = await launch({ at: KHAN + COURSE }); try { await fn(h); } finally { await h.close(); } });
const notice = (page) => page.locator("[data-ka-tabs]");
const open = async (h, url = EX) => { const page = await h.context.newPage(); await page.goto(url); return page; };
const told = (page) => until(() => notice(page).isVisible(), 3000, "the notice");
const quiet = async (page) => { await sleep(600); assert.equal(await notice(page).count(), 0); };

run("the second tab says Khan Academy is already open, the first says nothing", async (h) => {
  await quiet(h.page);
  const two = await open(h);
  await told(two);
  assert.equal(await notice(two).locator("span").innerText(), "Khan Academy is already open in another tab.");
  await quiet(h.page);
  await h.page.reload();
  await quiet(h.page);
  const three = await open(h);
  await told(three);
  assert.match(await notice(three).locator("span").innerText(), /in 2 other tabs/);
});

run("the notice stays through page loads until it's dismissed, then stays away", async (h) => {
  const two = await open(h);
  await told(two);
  await two.goto(KHAN + COURSE);
  await told(two);
  await notice(two).getByLabel("Dismiss").click();
  await quiet(two);
  await two.goto(EX);
  await quiet(two);
  await h.hotReload();
  await quiet(two);
  await quiet(h.page);
});

run("its button goes to the other tab and keeps this one", async (h) => {
  const two = await open(h);
  await told(two);
  const active = async () => (await h.worker()).evaluate(async () => (await chrome.tabs.query({ active: true, url: "*://*.khanacademy.org/*" })).map((t) => t.url));
  assert.deepEqual(await active(), [EX]);
  await notice(two).getByText("Go to that tab").click();
  await until(async () => (await active())[0] === KHAN + COURSE, 3000, "the first tab in front");
  assert.equal(two.isClosed(), false);
});

run("the notice goes once the other tab is closed", async (h) => {
  const two = await open(h);
  await told(two);
  await h.page.close();
  await h.hide(two, true);
  await h.hide(two, false);
  await until(async () => !(await notice(two).count()), 3000, "the notice to go");
});

run("a pen press on the notice doesn't open the scratchpad", async (h) => {
  const two = await open(h);
  await told(two);
  const box = await notice(two).locator("span").boundingBox();
  const cdp = await h.context.newCDPSession(two);
  const pen = (type, x) => cdp.send("Input.dispatchMouseEvent", { type, x, y: box.y + 8, button: "left", buttons: type === "mouseReleased" ? 0 : 1, force: 0.6, pointerType: "pen", clickCount: 1 });
  await pen("mousePressed", box.x + 10); await pen("mouseMoved", box.x + 60); await pen("mouseReleased", box.x + 60);
  await sleep(500);
  assert.equal(await two.locator('[data-testid="drawing-area"]').isVisible(), false);
  if (process.env.SHOT) await two.screenshot({ path: process.env.SHOT });
});
