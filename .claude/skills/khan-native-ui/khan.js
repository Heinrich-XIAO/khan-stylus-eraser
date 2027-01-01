// The real Khan Academy, logged in with the test account, with or without the
// extension. See SKILL.md for the commands.
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { playwright, chrome } = require("../../../test/browser/harness.js");
const ROOT = path.join(__dirname, "../../..");
const DIR = process.env.KA_UI_DIR || path.join(os.tmpdir(), "khan-native-ui"); // the login and the screenshots: private
const profile = path.join(DIR, "profile"), shots = path.join(DIR, "shots");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A browser with a copy of the logged-in profile, so that several can run at once.
async function open({ extension = true, keep = false, width = 1280, height = 800, mic } = {}) {
  fs.mkdirSync(shots, { recursive: true });
  fs.chmodSync(DIR, 0o700);
  const dir = keep ? profile : fs.mkdtempSync(path.join(DIR, "run-"));
  if (!keep && fs.existsSync(profile)) fs.cpSync(profile, dir, { recursive: true, filter: (f) => !path.basename(f).startsWith("Singleton") });
  const context = await playwright().chromium.launchPersistentContext(dir, {
    executablePath: chrome(), headless: true, viewport: { width, height }, deviceScaleFactor: 2, ignoreDefaultArgs: ["--disable-extensions"],
    args: ["--headless=new", "--no-first-run", "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
      ...(mic ? [`--use-file-for-fake-audio-capture=${mic}%noloop`] : []), // a WAV file, played once, instead of beeps
      ...(extension ? [`--disable-extensions-except=${ROOT}`, `--load-extension=${ROOT}`] : [])],
  });
  const page = context.pages()[0] ?? await context.newPage();
  page.setDefaultTimeout(15000);
  const close = async () => { await context.close(); if (!keep) fs.rmSync(dir, { recursive: true, force: true }); };
  return { context, page, close };
}

// Khan Academy's cookie dialog and tours, which cover the page. Not by
// "Dismiss": the extension's own notice has that.
async function clear(page) {
  for (const sel of ["#onetrust-reject-all-handler", 'button:has-text("Strictly Necessary Only")', '[aria-label="Close modal"]', '[aria-label="Close"]']) {
    const el = page.locator(sel).first();
    if (await el.isVisible().catch(() => false)) await el.click({ timeout: 2000 }).catch(() => {});
  }
}
async function go(page, url) {
  await page.goto(url, { waitUntil: "domcontentloaded" });
  await sleep(6000); // the streak strip comes late
  await clear(page);
  await sleep(500);
}

const commands = {
  async login() {
    const { email, password } = JSON.parse(fs.readFileSync(path.join(ROOT, ".khan-test-account.json"), "utf8"));
    const { page, close } = await open({ extension: false, keep: true });
    try {
      await go(page, "https://www.khanacademy.org/login");
      if (page.url().includes("/login")) {
        await page.locator('input[type="text"], input[type="email"], input[name="username"]').first().fill(email);
        await page.locator('input[type="password"]').first().fill(password);
        await page.keyboard.press("Enter");
        // On the way it passes an address with a key in it: don't print addresses.
        await page.waitForURL((url) => !/login|transfer_auth/.test(url.pathname), { timeout: 20000 });
        await sleep(3000);
      }
      console.log("logged in");
    } finally { await close(); }
  },

  async measure(url, ...selectors) {
    const { page, close } = await open({ extension: false });
    try {
      await go(page, url);
      const read = (el) => el.evaluate((el) => {
        const r = el.getBoundingClientRect(), s = getComputedStyle(el), out = { box: [r.x, r.y, r.width, r.height].map((n) => Math.round(n * 10) / 10).join(" ") };
        for (const k of ["fontFamily", "fontSize", "fontWeight", "lineHeight", "color", "backgroundColor", "border", "borderRadius", "boxShadow", "outline", "outlineOffset", "textDecoration", "padding", "margin", "gap", "zIndex"]) out[k] = s[k];
        return out;
      });
      for (const sel of selectors) {
        const el = page.locator(sel).first();
        await el.waitFor();
        const rest = await read(el);
        await el.hover();
        await sleep(400);
        const hover = await read(el);
        console.log(sel, rest, "hover:", Object.fromEntries(Object.entries(hover).filter(([k, v]) => v !== rest[k])));
        await page.mouse.move(0, 0);
      }
    } finally { await close(); }
  },

  async pair(url, name, ...rest) {
    const clicks = rest.filter((_, i) => rest[i - 1] === "--click");
    await Promise.all([true, false].map(async (extension) => {
      const { page, close } = await open({ extension });
      try {
        await go(page, url);
        for (const sel of clicks) {
          const el = page.locator(sel).first();
          // What the extension adds isn't on the plain page.
          if (!extension && !await el.isVisible()) { console.log("plain: no", sel); continue; }
          await el.click();
          await sleep(1200);
        }
        const file = path.join(shots, `${name}-${extension ? "ours" : "plain"}.png`);
        await page.screenshot({ path: file });
        console.log(file);
      } finally { await close(); }
    }));
  },
};

module.exports = { open, clear, go, sleep, shots };
if (require.main === module) {
  const [name, ...args] = process.argv.slice(2);
  if (!commands[name]) { console.error("login | measure <url> <selector>... | pair <url> <name> [--click <selector>]..."); process.exit(1); }
  commands[name](...args).catch((e) => { console.error(e.message); process.exit(1); });
}
