// The extension as khan-app/bundle.py puts it into Khan Academy's Android app, with no
// extension in the browser: a stand-in for KaPatch.java answers its calls, and the
// extension's own pages come from the bundle, as SiteActivity.java hands them out.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { skip, playwright, chrome, sleep, until, COURSE, skill, course } = require("./harness.js");
const ROOT = path.join(__dirname, "../.."), KHAN = "https://www.khanacademy.org", TOKEN = "t0ken";
const EXERCISE = `${KHAN}${COURSE}/u1/l/e/a`, HISTORY = `${KHAN}/ka-stylus/viewer.html`;
const TYPES = { html: "text/html", js: "text/javascript", woff2: "font/woff2", png: "image/png" };

const run = (name, fn) => test(name, { timeout: 60000, skip }, async () => {
  const dir = fs.mkdtempSync(path.join(process.env.KA_TMP || os.tmpdir(), "ka-app-")), out = path.join(dir, "ka");
  execFileSync("python3", [path.join(ROOT, "khan-app/bundle.py"), ROOT, out]);
  const script = (name) => `(KA_TOKEN => {${fs.readFileSync(path.join(out, name), "utf8")}\n})("${TOKEN}");`;
  const context = await playwright().chromium.launchPersistentContext(path.join(dir, "profile"), { executablePath: chrome(), headless: true, viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  const errors = [], native = [], answers = {};
  await context.exposeFunction("kaCalled", async (name, args) => {
    native.push([name, ...args]);
    const id = args[0];
    if (name === "script") return { id, script: fs.readFileSync(path.join(out, "ext", args[1]), "utf8") };
    if (name === "http") return { id, text: JSON.stringify(answers[new URL(args[2]).hostname](...args.slice(1))) };
  });
  await context.addInitScript((token) => {
    window.KaNative = Object.fromEntries(["script", "open", "http", "ready", "save"].map((name) => [name, (given, ...args) => {
      if (given !== token) return;
      kaCalled(name, args).then((said) => { if (said?.script) (0, eval)(said.script); if (said) kaNativeReply(said.id, null, said.text ?? ""); });
    }]));
  }, TOKEN);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== KHAN) return route.abort();
    const own = url.pathname.match(/^\/ka-stylus\/(.+)/)?.[1];
    if (own) {
      const body = fs.readFileSync(path.join(out, "ext", own)), kind = own.split(".").pop();
      return route.fulfill({ contentType: TYPES[kind], body: kind === "html" ? body.toString().replace("<head>", () => `<head><script>${script("pages.js")}</script>`) : body });
    }
    return route.fulfill({ contentType: "text/html", body: `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width"><title>Adding (practice) | Khan Academy</title></head><body><div id="app"></div><script>window.CFG={}</script><script>${fs.readFileSync(path.join(__dirname, "khan-fixture.js"), "utf8")}</script></body></html>` });
  });
  const open = async (url, bundle) => {
    const page = await context.newPage();
    page.on("pageerror", (e) => errors.push(e.stack));
    await page.goto(url);
    if (bundle) { await page.evaluate(script(bundle)); await page.evaluate(script(bundle)); await sleep(400); } // twice: onPageFinished may come again
    return page;
  };
  const answer = async (page, value) => { await page.fill("#answer", value); await page.click('[data-testid="exercise-check-answer"]'); await sleep(300); };
  try {
    await fn({ open, answer, native, answers });
    assert.deepEqual(errors, []);
  } finally { await context.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); }
});

run("a question answered on the app's exercise screen is in the question history", async ({ open, answer }) => {
  const page = await open(EXERCISE, "screen.js");
  await answer(page, "1");
  await page.click('button:text-is("Try again")');
  await answer(page, "7");
  assert.equal(await page.locator("[data-ka-feed], [data-ka-strip]").count(), 0, "the feed isn't on this screen");
  const history = await open(HISTORY);
  await history.waitForSelector("a.row");
  assert.match(await history.innerText("a.row"), /0\/1/);
  await history.click("a.row");
  await history.waitForSelector(".problem");
  assert.match(await history.innerText(".problem-head"), /Question 1\s+Incorrect\s+Correct/);
  assert.ok(await history.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits a phone");
  history.on("dialog", (d) => d.accept());
  await history.click('button:text-is("Delete")');
  await history.waitForSelector("text=Nothing recorded yet"); // the app's bar has no link back to the list
});

run("the feed runs on the app's screen for the website, and its settings are shared with it", async ({ open, native }) => {
  const settings = await open(`${KHAN}/ka-stylus/feed.html`);
  await settings.evaluate((courses) => chrome.storage.local.set({ courses }), course([skill("a"), skill("b")]));
  const site = await open(`${KHAN}/#ka-open`, "site.js");
  await until(() => site.locator("[data-ka-feed]").count(), 8000, "the feed");
  await until(() => native.some(([name]) => name === "ready"), 8000, "ready");
  await settings.reload();
  await settings.waitForSelector("text=Continue the feed");
  const heard = site.evaluate(() => new Promise((r) => addEventListener("storage", (e) => r(e.key), { once: true })));
  await settings.click('input[type="checkbox"]');
  assert.equal(await heard, "ka-stylus-eraser:courses");
});

run("the daily targets come from a sheet that's open to its link, and a closed one says what to do", async ({ open, answers }) => {
  const day = await (await open(HISTORY)).evaluate(() => new Date().toLocaleDateString("en-US"));
  let closed = true;
  answers["docs.google.com"] = () => closed ? { status: 200, type: "text/html; charset=utf-8", text: "<html>Sign in</html>" }
    : { status: 200, type: "text/csv", text: `Date,Course,Course Target\n${day},10%,20%\n` };
  const page = await open(`${KHAN}/ka-stylus/feed.html`);
  await page.click("summary");
  await page.fill("#sheetUrl", "https://docs.google.com/spreadsheets/d/abc123/edit#gid=0");
  await page.press("#sheetUrl", "Enter");
  await page.waitForSelector("text=anyone with the link can view");
  closed = false;
  await page.reload();
  await until(async () => (await page.evaluate(() => chrome.storage.local.get("plan"))).plan?.courses?.Course, 5000, "the plan");
});

run("a recording is kept, and is saved through the app", async ({ open, native, answers }) => {
  answers["mathtex.vercel.app"] = (method, url, type, body) => {
    assert.match(type, /^multipart\/form-data; boundary=/);
    assert.match(Buffer.from(body, "base64").toString("latin1"), /filename="take\.wav"[\s\S]*RIFF/);
    return { status: 200, type: "text/plain", text: `{"t":"x"}\n${JSON.stringify({ t: "done", result: { transcript: "5.", ops: [], model: "m" } })}` };
  };
  const page = await open(HISTORY);
  const said = await page.evaluate((wav) => chrome.runtime.sendMessage({ type: "dictate", id: "one", audio: wav, early: null, lines: [], context: "" }), Buffer.from("RIFF" + "x".repeat(4e6)).toString("base64"));
  assert.deepEqual(said, { transcript: "5.", ops: [] });
  await sleep(500); // stored after the answer
  await page.reload();
  await page.click(".save");
  await until(() => native.some(([name, , , last]) => name === "save" && last), 5000, "the file");
  const parts = native.filter(([name]) => name === "save"), file = Buffer.concat(parts.map(([, , part]) => Buffer.from(part, "base64")));
  assert.equal(parts.length, 2);
  assert.equal(file.length % 512, 0);
  assert.equal(file.toString("latin1", 0, 13), "clips/one.wav");
});

run("the page can't use the app's bridge without the token", async ({ open, native }) => {
  const page = await open(EXERCISE, "screen.js");
  await page.evaluate(() => { KaNative.open("", "https://example.com"); KaNative.http("undefined", 1, "GET", "https://docs.google.com/spreadsheets/", "", ""); });
  await sleep(200);
  assert.ok(!native.some(([name]) => name === "open" || name === "http"));
  assert.equal(await page.evaluate((t) => Object.values(window).some((v) => v === t), TOKEN), false);
});

run("a website's link to the feed's settings can't connect its own sheet", async ({ open }) => {
  const page = await open(`${KHAN}/ka-stylus/feed.html#sheet=${encodeURIComponent("https://docs.google.com/spreadsheets/d/theirs/edit")}`);
  await page.waitForSelector("summary");
  assert.deepEqual(await page.evaluate(() => chrome.storage.local.get("sheetUrl")), {});
});
