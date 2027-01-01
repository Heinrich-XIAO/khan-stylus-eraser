// The extension as khan-app/bundle.py puts it into Khan Academy's Android app, with no
// extension in the browser: a stand-in for KaPatch.java answers its calls, and the
// extension's own pages come from the bundle, as SiteActivity.java hands them out.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const relay = require("./relay.js");
const { skip, playwright, chrome, launch, sleep, until, COURSE, skill, course } = require("./harness.js");
const ROOT = path.join(__dirname, "../.."), KHAN = "https://www.khanacademy.org", TOKEN = "t0ken";
const EXERCISE = `${KHAN}${COURSE}/u1/l/e/a`, HISTORY = `${KHAN}/ka-stylus/viewer.html`;
const TYPES = { html: "text/html", js: "text/javascript", woff2: "font/woff2", png: "image/png" };

const run = (name, fn, args = []) => test(name, { timeout: 90000, skip }, async () => {
  const dir = fs.mkdtempSync(path.join(process.env.KA_TMP || os.tmpdir(), "ka-app-")), out = path.join(dir, "ka");
  execFileSync("python3", [path.join(ROOT, "khan-app/bundle.py"), ROOT, out]);
  const script = (name) => `(KA_TOKEN => {${fs.readFileSync(path.join(out, name), "utf8")}\n})("${TOKEN}");`;
  const context = await playwright().chromium.launchPersistentContext(path.join(dir, "profile"), { executablePath: chrome(), headless: true, viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; SM-G991U; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36", args: ["--host-resolver-rules=MAP * ~NOTFOUND", ...args] });
  const errors = [], native = [], answers = {};
  await context.exposeFunction("kaCalled", async (name, args) => {
    native.push([name, ...args]);
    const id = args[0];
    if (name === "script") return { id, script: fs.readFileSync(path.join(out, "ext", args[1]), "utf8") };
    if (name === "http") return { id, text: JSON.stringify(answers[new URL(args[2]).hostname](...args.slice(1))) };
  });
  await context.addInitScript((token) => {
    window.KaNative = Object.fromEntries(["script", "open", "http", "ready", "save", "synced", "exercise", "courses"].map((name) => [name, (given, ...args) => {
      if (given !== token) return;
      kaCalled(name, args).then((said) => { if (said?.script) (0, eval)(said.script); if (said) kaNativeReply(said.id, null, said.text ?? ""); });
    }]));
    KaNative.secret = (given) => (given === token ? localStorage.getItem("app-secret") ?? "" : "");
    KaNative.keepSecret = (given, secret) => { if (given === token) localStorage.setItem("app-secret", secret); };
  }, TOKEN);
  await context.route("**/*", (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== KHAN) return route.abort();
    const own = url.pathname.match(/^\/ka-stylus\/(.+)/)?.[1];
    if (own) {
      const body = fs.readFileSync(path.join(out, "ext", own)), kind = own.split(".").pop();
      return route.fulfill({ contentType: TYPES[kind], body: kind === "html" ? body.toString().replace("<head>", () => `<head><script>${script("pages.js")}</script>`) : body });
    }
    if (url.pathname === "/api/internal/graphql/MyCourses") return answers.courses ? route.fulfill({ json: answers.courses }) : route.abort();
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
    await fn({ open, answer, native, answers, script });
    assert.deepEqual(errors, []);
  } finally { await context.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); }
});

run("a question answered on the app's exercise screen is in the question history", async ({ open, answer }) => {
  const page = await open(EXERCISE, "screen.js");
  await answer(page, "1");
  await page.click('button:text-is("Try again")');
  await answer(page, "7");
  assert.equal(await page.locator("[data-ka-feed-launch], [data-ka-strip]").count(), 0, "the feed isn't on a lesson's exercise");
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

const START = `${KHAN}/ka-stylus/courses.html?open`;
const opened = (native) => native.filter(([name]) => name === "exercise").map(([, path]) => path);

run("Start opens the next problem on the app's own screen, and the feed goes on there", async ({ open, answer, native }) => {
  const settings = await open(`${KHAN}/ka-stylus/feed.html`);
  await settings.evaluate((courses) => chrome.storage.local.set({ courses }), course([skill("a"), skill("b")]));
  const start = await open(START);
  await until(() => opened(native).length, 8000, "the first problem");
  assert.equal(opened(native)[0], new URL(EXERCISE).pathname);
  await start.close();
  const page = await open(EXERCISE, "screen.js");
  await page.waitForSelector("[data-ka-strip]");
  await settings.reload();
  await settings.waitForSelector("text=Continue the feed");
  const heard = page.evaluate(() => new Promise((r) => addEventListener("storage", (e) => r(e.key), { once: true })));
  await settings.click('input[type="checkbox"]');
  assert.equal(await heard, "ka-stylus-eraser:courses");
  await settings.click('input[type="checkbox"]');
  await page.click(".swap");
  await until(() => opened(native).length > 1, 3000, "another problem");
  assert.match(opened(native)[1], /\/e\/b$/);
  assert.equal(new URL(page.url()).pathname, new URL(EXERCISE).pathname, "the app's screen goes nowhere itself");
  await open(START);
  await until(() => opened(native).length > 2, 3000, "the same problem");
  assert.equal(opened(native)[2], opened(native)[1], "Start goes on where the feed was");
});

run("without a course, the app lists them, and the one picked starts the feed", async ({ open, native, answers, script }) => {
  const [, domain, slug] = COURSE.split("/"), lists = () => native.filter(([name]) => name === "courses").map(([, list]) => JSON.parse(list));
  const page = await open(START);
  await until(() => lists().length, 5000, "what's wrong");
  assert.equal(lists()[0].button, "Try again");
  answers.courses = { data: { user: { classPickerCourseProgresses: [], recentTopics: [{ unit: { nodeUrl: `${COURSE}/u1` } }] }, classPicker: { domains: [{ slug: domain, title: "Math", subjects: [{ slug, title: "Course " }, { slug: "other", title: "Other" }] }] } } };
  await page.evaluate(() => kaPressed("Try again"));
  await until(() => lists().length > 1, 5000, "the courses");
  assert.deepEqual(lists()[1].mine, [{ path: COURSE, title: "Course" }]);
  assert.deepEqual(lists()[1].groups.map((g) => [g.title, g.courses.length]), [["Math", 2]]);
  page.evaluate((path) => kaPicked(path, "Course"), COURSE).catch(() => {}); // it leaves the page
  await page.waitForURL(`${KHAN}${COURSE}#ka-course`);
  await page.evaluate(script("site.js"));
  await until(() => opened(native).length, 12000, "the first problem");
  assert.match(opened(native)[0], /\/e\/a$/);
  assert.ok(!native.some(([name]) => name === "ready"), "the website is never seen");
});

run("a course that can't be used goes back to the list, and isn't kept", async ({ open, native }) => {
  const lists = () => native.filter(([name]) => name === "courses").map(([, list]) => JSON.parse(list));
  const settings = await open(`${KHAN}/ka-stylus/feed.html`);
  for (const [why, message] of [["none", /^Pixar has no exercises/], ["slow", /^We couldn’t load Pixar/]]) {
    await settings.evaluate(() => chrome.storage.local.set({ courses: { "/computing/pixar": { id: "/computing/pixar", title: "Pixar", skills: [], on: true } } }));
    const before = lists().length;
    await (await open(`${KHAN}/ka-stylus/courses.html?${why}=%2Fcomputing%2Fpixar`));
    await until(() => lists().length > before, 5000, "the list");
    assert.deepEqual(await settings.evaluate(async () => (await chrome.storage.local.get("courses")).courses), {});
  }
});

run("Khan Academy's cookie notice doesn't cover the page", async ({ open }) => {
  const page = await open(EXERCISE, "site.js");
  await page.evaluate(() => document.body.insertAdjacentHTML("beforeend", '<div id="consent-banner"><div style="position:fixed;inset:0">Use of cookies</div></div>'));
  assert.ok(!await page.isVisible("text=Use of cookies"));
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

// The browser's arguments for a camera that sees the code.
function camera(code) {
  const qr = require("../../qr/qrcode.js")(0, "M"), n = () => qr.getModuleCount(), W = 640, H = 480, px = 6;
  qr.addData(code);
  qr.make();
  const y = Buffer.alloc(W * H, 235), left = (W - n() * px) >> 1, top = (H - n() * px) >> 1;
  for (let i = 0; i < n() * px; i++) for (let j = 0; j < n() * px; j++) if (qr.isDark((i / px) | 0, (j / px) | 0)) y[(top + i) * W + left + j] = 16;
  const file = path.join(process.env.KA_TMP || os.tmpdir(), `ka-camera-${process.pid}.y4m`);
  fs.writeFileSync(file, Buffer.concat([Buffer.from(`YUV4MPEG2 W${W} H${H} F10:1 Ip A1:1 C420mpeg2\nFRAME\n`), y, Buffer.alloc(W * H / 2, 128)]));
  process.on("exit", () => fs.rmSync(file, { force: true }));
  return ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream", `--use-file-for-fake-video-capture=${file}`];
}
const CODE = `ka-sync:${Buffer.alloc(32, 7).toString("base64")}`;

run("scanning the computer's code brings its history and feed to the phone, and the phone's back", async ({ open, answer, native, answers }) => {
  const store = relay(), desk = await launch({ storage: { courses: course([skill("a"), skill("b")]) } });
  answers["mathtex.vercel.app"] = (method, url, type, body) => ({ status: 200, type: "application/json", text: JSON.stringify(store.ask(Buffer.from(body, "base64").toString())) });
  try {
    const worker = await desk.worker();
    await store.serve(worker);
    await desk.page.goto(EXERCISE);
    await desk.answer("1");
    await sleep(500);
    const id = new URL(worker.url()).hostname, page = await desk.context.newPage();
    // The code the phone's camera sees.
    await worker.evaluate(() => { const real = crypto.getRandomValues.bind(crypto); crypto.getRandomValues = (a) => (a.length === 32 ? a.fill(7) : real(a)); });
    await page.goto(`chrome-extension://${id}/viewer.html`);
    await page.click('button:text-is("Connect")');
    await page.waitForSelector(".code svg");

    const phone = await open(HISTORY);
    await until(() => native.some(([name, on]) => name === "synced" && on === false), 3000, "the app hears that no computer is connected");
    await phone.click('button:text-is("Connect")');
    await phone.waitForSelector("text=Connected ", { timeout: 15000 });
    await page.waitForSelector("text=Android phone", { timeout: 15000 });
    await until(() => native.some(([name, on]) => name === "synced" && on === true), 3000, "the app hears of the computer");

    const history = await open(HISTORY);
    await history.waitForSelector("a.row", { timeout: 15000 });
    assert.match(await history.innerText("a.row"), /0\/1/);
    await until(async () => (await history.evaluate(() => chrome.storage.local.get("courses"))).courses?.[COURSE]?.skills.length === 2, 10000, "the course");

    // And back: a question answered on the phone.
    const exercise = await open(EXERCISE.replace(/a$/, "b"), "screen.js");
    await answer(exercise, "7");
    await until(async () => (await worker.evaluate(() => HistoryDB.sessions())).some((s) => s.slug === "b"), 40000, "the phone's question");
    assert.ok(store.calls.every((c) => !JSON.stringify(c).includes("Skill")), "the store sees nothing readable");
  } finally { await desk.close(); }
}, camera(CODE));

run("a code that isn't one says so, and scanning again is offered", async ({ open, answers }) => {
  answers["mathtex.vercel.app"] = () => ({ status: 200, type: "application/json", text: '{"state":"unknown"}' });
  const phone = await open(`${KHAN}/ka-stylus/sync.html`);
  await phone.waitForSelector("text=doesn’t work anymore", { timeout: 15000 });
  assert.equal(await phone.locator('button:text-is("Try again")').isVisible(), true);
}, camera(CODE));
