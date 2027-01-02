// Runs the real extension in a throwaway Chromium profile against
// khan-fixture.js. Nothing reaches the network: every request is answered here
// or refused. Needs playwright-core and a Chromium build:
//   PLAYWRIGHT_CORE  path of the playwright-core package (default: a normal require, then npx's downloads)
//   CHROME           path of the browser (default: Playwright's newest download)
//   KA_TMP           where the throwaway profiles go (default: the system temp folder)
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const ROOT = path.join(__dirname, "../..");
const FILES = ["manifest.json", "background.js", "history-db.js", "takes-db.js", "ui.js", "content.js", "previous.js", "ztable.js", "space.js", "restart.js", "recorder.js", "progress.js", "work.js", "sheet.js", "feed-core.js", "feed.js", "tabs.js", "dictate-core.js", "dictate.js", "mathjax", "bluebook.js", "desmos.js", "pad.js", "video.js",
  "feed.html", "feed-page.js", "viewer.html", "viewer.js", "replay.js", "replay.css", "sync.js", "sync.html", "sync-view.js", "sync-tick.js", "qr", "icons", "fonts"];

function playwright() {
  const known = path.join(os.homedir(), ".local/share/playwright-mcp/node_modules/playwright-core");
  const npx = path.join(os.homedir(), ".npm/_npx");
  const fetched = fs.existsSync(npx) ? fs.readdirSync(npx).map((d) => path.join(npx, d, "node_modules/playwright-core")) : [];
  for (const p of [process.env.PLAYWRIGHT_CORE, "playwright-core", known, ...fetched]) {
    try { if (p) return require(p); } catch { /* next */ }
  }
  throw new Error("playwright-core not found: set PLAYWRIGHT_CORE");
}
function chrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const mac = process.platform === "darwin", dir = path.join(os.homedir(), mac ? "Library/Caches/ms-playwright" : ".cache/ms-playwright");
  const exe = mac ? `chrome-mac-${process.arch}/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing` : "chrome-linux64/chrome";
  if (!fs.existsSync(dir)) return;
  const builds = fs.readdirSync(dir).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.split("-")[1] - a.split("-")[1]);
  return builds.map((b) => path.join(dir, b, exe)).find(fs.existsSync);
}

const COURSE = "/math/c";
const skill = (slug, unit = "u1", level = 0) => ({ slug, unit, level, levelAt: 0, title: `Skill ${slug}`, path: `${COURSE}/${unit}/l/e/${slug}` });
const course = (skills) => ({ [COURSE]: { id: COURSE, path: COURSE, title: "Course", on: true, seenAt: 1, skills } });

async function launch({ cfg = {}, storage = {}, at = "https://www.khanacademy.org/", html, scrollbars = false, realWindow = false, mic, phone = false } = {}) {
  const tmp = fs.mkdtempSync(path.join(process.env.KA_TMP || os.tmpdir(), "ka-review-"));
  const ext = path.join(tmp, "ext");
  for (const f of FILES) fs.cpSync(path.join(ROOT, f), path.join(ext, f), { recursive: true });
  const context = await playwright().chromium.launchPersistentContext(path.join(tmp, "profile"), {
    executablePath: chrome(), headless: true, viewport: realWindow ? null : phone ? { width: 360, height: 740 } : { width: 1100, height: 760 }, ...(phone ? { hasTouch: true, isMobile: true } : {}), ignoreDefaultArgs: ["--disable-extensions", ...(scrollbars ? ["--hide-scrollbars"] : [])],
    args: ["--headless=new", `--disable-extensions-except=${ext}`, `--load-extension=${ext}`, "--host-resolver-rules=MAP * ~NOTFOUND", "--no-first-run",
      "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", // a microphone that beeps, or plays the WAV file `mic` once
      ...(mic ? [`--use-file-for-fake-audio-capture=${mic}%noloop`] : []),
      // A 1100 px window on a 1600 px screen, so going fullscreen changes the page's size as it does for the user.
      ...(realWindow ? ["--window-size=1100,760", "--screen-info={1600x900}"] : [])],
  });
  // Developer mode on, as in the user's browser: an unpacked extension can't reload without it.
  // Through the browser's own page: on a Mac it ignores the setting in a Preferences file.
  const settings = await context.newPage();
  await settings.goto("chrome://extensions");
  await settings.evaluate(() => chrome.developerPrivate.updateProfileConfiguration({ inDeveloperMode: true }));
  await settings.close();
  const state = { cfg, requests: [], html };
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.protocol === "chrome-extension:") return route.continue();
    if (!/^(www|es)\.khanacademy\.org$/.test(url.hostname)) return route.abort();
    state.requests.push(url.pathname);
    if (state.html) { const body = await state.html(url); if (body) return route.fulfill({ contentType: "text/html", body }); }
    const body = `<!DOCTYPE html><html><head><meta name="viewport" content="width=device-width"><title>Course | Khan</title><style>body{margin:0;font:16px sans-serif} #app{height:700px}</style></head><body><div id="main-content"><div><div id="app"></div></div></div>
      <script>window.CFG=${JSON.stringify(state.cfg)}</script><script>${fs.readFileSync(path.join(__dirname, "khan-fixture.js"), "utf8")}</script></body></html>`;
    return route.fulfill({ contentType: "text/html", body });
  });
  const worker = async () => {
    for (let i = 0; i < 300; i++) {
      for (const w of context.serviceWorkers().reverse()) {
        try { if (await w.evaluate(() => !!chrome.storage && typeof HistoryDB === "object")) return w; } catch { /* gone */ }
      }
      await sleep(100);
    }
    throw new Error("no service worker");
  };
  const sw = await worker();
  await sleep(300); // the install event injects into open tabs; let it pass
  await sw.evaluate((s) => chrome.storage.local.set(s), storage);
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(8000);
  await page.goto(at);
  await sleep(300);
  const cdp = await context.newCDPSession(page);
  const h = {
    context, page, cdp, ext, worker, state,
    feed: (sel) => page.locator(`:is([data-ka-feed], [data-ka-strip], [data-ka-feed-launch]) ${sel}`),
    storage: async (k) => (await (await worker()).evaluate((k) => chrome.storage.local.get(k), k))[k],
    log: () => page.evaluate(() => window.__fixture.log),
    strokes: () => page.evaluate(() => window.__fixture.strokes.map((s) => s.map((p) => [...p]))),
    tablet: async (press) => (await worker()).evaluate((press) => onPress({ press }), press),
    pen: (type, x, y, { force = 0.6, button = "left", buttons = type === "mouseReleased" ? 0 : button === "right" ? 2 : 1, pointerType = "pen", timestamp } = {}) =>
      cdp.send("Input.dispatchMouseEvent", { type, x, y, button, buttons, force, pointerType, timestamp, clickCount: type === "mouseMoved" ? 0 : 1 }),
    // Tell the extension's scripts in a tab that it was hidden or shown (Playwright keeps every tab "visible").
    hide: async (page, hidden) => (await worker()).evaluate(async ([url, hidden]) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [hidden], func: (hidden) => {
        Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
        document.hasFocus = () => !hidden;
        document.dispatchEvent(new Event("visibilitychange"));
      } });
    }, [page.url(), hidden]),
    // Tell the extension's scripts that the browser window lost or regained focus while the tab stayed visible.
    focus: async (page, focused) => (await worker()).evaluate(async ([url, focused]) => {
      const tab = (await chrome.tabs.query({})).find((t) => t.url === url);
      await chrome.scripting.executeScript({ target: { tabId: tab.id }, args: [focused], func: (focused) => {
        document.hasFocus = () => focused;
        window.dispatchEvent(new Event(focused ? "focus" : "blur"));
      } });
    }, [page.url(), focused]),
    // Answer the question showing, then press the button that follows.
    answer: async (value) => { await page.fill("#answer", value); await page.click('[data-testid="exercise-check-answer"]'); },
    // Do the whole set; wrong is how many questions are missed first.
    async doSet(wrong = 0, total = 4) {
      for (let i = 0; i < total; i++) {
        if (i < wrong) { await h.answer("1"); await page.click('button:text-is("Try again")'); }
        await h.answer("7");
        await page.waitForSelector('[data-testid="exercise-next-question"]');
        if (i < total - 1) { await sleep(220); await page.click('button:text-is("Next question")'); }
      }
      const summary = page.locator('button:text-is("Show summary")'); // not before a bonus question
      if (await summary.isVisible()) { await sleep(220); await summary.click(); }
    },
    // What git pull does: the extension's files change, and the watcher reloads it.
    async hotReload() {
      const old = await worker();
      const gone = new Promise((r) => old.once("close", r));
      await sleep(1200); // the watcher's first read
      fs.appendFileSync(path.join(ext, "feed-core.js"), `\n// ${Date.now()}\n`);
      await Promise.race([gone, sleep(8000).then(() => { throw new Error("extension did not reload"); })]);
      await worker();
      await sleep(900);
    },
    async close() { await context.close().catch(() => {}); fs.rmSync(tmp, { recursive: true, force: true }); },
  };
  return h;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(test, ms = 5000, what = "condition") {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) { const v = await test(); if (v) return v; }
  throw new Error(`timed out: ${what}`);
}

// How many color values of two PNGs are clearly different. page: any, to decode them.
const differing = (page, ...pngs) => page.evaluate(async (pngs) => {
  const [a, b] = await Promise.all(pngs.map(async (png) => {
    const i = await createImageBitmap(await (await fetch(`data:image/png;base64,${png}`)).blob()), c = new OffscreenCanvas(i.width, i.height).getContext("2d");
    c.drawImage(i, 0, 0);
    return c.getImageData(0, 0, i.width, i.height);
  }));
  return a.width !== b.width || a.height !== b.height ? `${[a.width, a.height, b.width, b.height]}` : a.data.filter((n, i) => Math.abs(n - b.data[i]) > 12).length;
}, pngs.map((png) => png.toString("base64")));

let skip = false;
try { playwright(); if (!chrome()) skip = "no Chromium found: set CHROME"; } catch (e) { skip = e.message; }

module.exports = { skip, playwright, chrome, launch, sleep, until, differing, skill, course, COURSE, ROOT };
