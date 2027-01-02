// The extension as khan-app/bundle.py puts it into Khan Academy's Android app, with no
// extension in the browser: a stand-in for KaPatch.java answers its calls, and the
// app's two pages come from the bundle, as SiteActivity.java hands them out. What they have
// the app show is the last call of KaNative.screen, and pressing it is kaDo.
const test = require("node:test");
const assert = require("node:assert/strict");
const { execFileSync } = require("node:child_process");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const relay = require("./relay.js");
const { skip, playwright, chrome, launch, sleep, until, COURSE, skill, course } = require("./harness.js");
const ROOT = path.join(__dirname, "../.."), KHAN = "https://www.khanacademy.org", TOKEN = "t0ken";
const EXERCISE = `${KHAN}${COURSE}/u1/l/e/a`, SCREENS = `${KHAN}/ka-stylus/screens.html?at=`, HISTORY = `${SCREENS}history`;
const TYPES = { html: "text/html", js: "text/javascript", css: "text/css", woff2: "font/woff2", png: "image/png" };

const run = (name, fn) => test(name, { timeout: 90000, skip }, async () => {
  const dir = fs.mkdtempSync(path.join(process.env.KA_TMP || os.tmpdir(), "ka-app-")), out = path.join(dir, "ka");
  execFileSync("python3", [path.join(ROOT, "khan-app/bundle.py"), ROOT, out]);
  const script = (name) => `(KA_TOKEN => {${fs.readFileSync(path.join(out, name), "utf8")}\n})("${TOKEN}");`;
  const context = await playwright().chromium.launchPersistentContext(path.join(dir, "profile"), { executablePath: chrome(), headless: true, viewport: { width: 360, height: 740 }, hasTouch: true, isMobile: true, userAgent: "Mozilla/5.0 (Linux; Android 14; SM-G991U; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36", args: ["--host-resolver-rules=MAP * ~NOTFOUND"] });
  const errors = [], native = [], answers = {}, screens = [];
  await context.exposeBinding("kaCalled", async ({ page }, name, args) => {
    native.push([name, ...args]);
    if (name === "screen") screens.push({ page, ...JSON.parse(args[0]) });
    const id = args[0];
    if (name === "script") return { id, script: fs.readFileSync(path.join(out, "ext", args[1]), "utf8") };
    if (name === "http") return { id, text: JSON.stringify(answers[new URL(args[2]).hostname](...args.slice(1))) };
  });
  await context.addInitScript((token) => {
    window.KaNative = Object.fromEntries(["script", "open", "http", "save", "synced", "exercise", "screen", "wait", "keepEdges"].map((name) => [name, (given, ...args) => {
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
    const all = (items) => items.flatMap((item) => [item, ...all(item.items ?? []), ...all(item.buttons ?? [])]);
    // The app's screen for a page, once it has an item with these words, or is there at all; and that item.
    const texts = (item) => Object.values(item).filter((v) => typeof v === "string");
    const shown = async (page, words = "", { ms = 8000, pressable = false } = {}) => {
      let screen, item;
      await until(() => {
        screen = screens.filter((s) => s.page === page).at(-1);
        const items = all(screen?.items ?? []).filter((i) => !pressable || i.do);
        item = items.find((i) => texts(i).includes(words)) ?? items.find((i) => texts(i).some((t) => t.includes(words)));
        return screen && (!words || item);
      }, ms, words || "a screen");
      return { ...screen, item };
    };
    const press = async (page, words, value) => { const { item } = await shown(page, words, { pressable: true }); await page.evaluate(([id, value]) => { kaDo(id, value); }, [item.do, value]); };
    await fn({ open, answer, native, answers, script, shown, press, screens });
    assert.deepEqual(errors, []);
  } finally { await context.close().catch(() => {}); fs.rmSync(dir, { recursive: true, force: true }); }
});

run("a question answered on the app's exercise screen is in the question history, and can be replayed", async ({ open, answer, shown, press, screens }) => {
  const page = await open(EXERCISE, "screen.js");
  await answer(page, "1");
  await page.click('button:text-is("Try again")');
  await answer(page, "7");
  assert.equal(await page.locator("[data-ka-feed-launch], [data-ka-strip]").count(), 0, "the feed isn't on a lesson's exercise");
  const history = await open(HISTORY);
  assert.equal((await shown(history, "0/1")).item.value, "0/1");
  await press(history, "0/1");
  const { item } = await shown(history, "Question 1");
  assert.deepEqual(item.badges.map((b) => b.text), ["Incorrect", "Correct"]);
  await press(history, "Question 1");
  await until(() => screens.at(-1).question, 5000, "the question");
  const { time, before, after } = screens.at(-1).question;
  assert.deepEqual([before, after], [null, null]);
  assert.deepEqual(time.dots.map(([key]) => key), ["incorrect", "correct"]);
  const frame = history.frameLocator("iframe");
  await frame.locator("[data-testid]").first().waitFor({ state: "attached" });
  await history.evaluate(([from, to]) => { kaSeek((from + to) / 2); kaSeek(null); }, [time.start, time.end]);
  assert.ok(await history.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits a phone");
  await history.evaluate((id) => { kaDo(id); }, screens.at(-1).other.do);
  assert.match((await shown(history, "Try 2")).item.about, /sec/);
  // Android's Back, and the same place after Android has ended the app.
  assert.equal(await history.evaluate(() => kaBack()), true);
  await until(() => screens.at(-1).question, 5000, "the question again");
  await history.reload();
  await until(() => screens.at(-1).question, 5000, "the question after a reload");
  await history.evaluate(() => kaBack());
  history.on("dialog", (d) => d.accept());
  await press(history, "Delete");
  await shown(history, "Nothing recorded yet");
  assert.equal(await history.evaluate(() => kaBack()), false, "Back leaves the history");
});

const START = `${KHAN}/ka-stylus/courses.html?open`;
const opened = (native) => native.filter(([name]) => name === "exercise").map(([, path]) => path);

run("Start opens the next problem on the app's own screen, and the feed goes on there", async ({ open, native, shown, press }) => {
  const settings = await open(`${SCREENS}feed`);
  await settings.evaluate((courses) => chrome.storage.local.set({ courses }), course([skill("a"), skill("b")]));
  const start = await open(START);
  await until(() => opened(native).length, 8000, "the first problem");
  assert.equal(opened(native)[0], new URL(EXERCISE).pathname);
  await start.close();
  const page = await open(EXERCISE, "screen.js");
  await page.waitForSelector("[data-ka-strip]");
  await settings.reload();
  await shown(settings, "Continue the feed");
  const heard = page.evaluate(() => new Promise((r) => addEventListener("storage", (e) => r(e.key), { once: true })));
  await press(settings, "Course", false);
  assert.equal(await heard, "ka-stylus-eraser:courses");
  await press(settings, "Course", true);
  await page.click(".swap");
  await until(() => opened(native).length > 1, 3000, "another problem");
  assert.match(opened(native)[1], /\/e\/b$/);
  assert.equal(new URL(page.url()).pathname, new URL(EXERCISE).pathname, "the app's screen goes nowhere itself");
  await open(START);
  await until(() => opened(native).length > 2, 3000, "the same problem");
  assert.equal(opened(native)[2], opened(native)[1], "Start goes on where the feed was");
});

run("without a course, the app lists them, and the one picked starts the feed", async ({ open, native, answers, script, shown, press }) => {
  const [, domain, slug] = COURSE.split("/");
  const page = await open(START);
  await shown(page, "Try again");
  answers.courses = { data: { user: { classPickerCourseProgresses: [], recentTopics: [{ unit: { nodeUrl: `${COURSE}/u1` } }] }, classPicker: { domains: [{ slug: domain, title: "Math", subjects: [{ slug, title: "Course " }, { slug: "other", title: "Other" }] }] } } };
  await press(page, "Try again");
  const { items } = await shown(page, "All courses");
  assert.deepEqual(items.map((i) => i.heading ?? i.title ?? i.fold), ["Your courses", "Course", "All courses", "Math"]);
  assert.deepEqual(items.at(-1).items.map((i) => i.title), ["Course", "Other"]);
  press(page, "Course").catch(() => {}); // it leaves the page
  await page.waitForURL(`${KHAN}${COURSE}#ka-course`);
  await page.evaluate(script("site.js"));
  await until(() => opened(native).length, 12000, "the first problem");
  assert.match(opened(native)[0], /\/e\/a$/);
});

run("a course that can't be used goes back to the list, and isn't kept", async ({ open, shown }) => {
  const settings = await open(`${SCREENS}feed`);
  for (const [why, message] of [["none", "Pixar has no exercises"], ["slow", "We couldn’t load Pixar"]]) {
    await settings.evaluate(() => chrome.storage.local.set({ courses: { "/computing/pixar": { id: "/computing/pixar", title: "Pixar", skills: [], on: true } } }));
    await shown(await open(`${KHAN}/ka-stylus/courses.html?${why}=%2Fcomputing%2Fpixar`), message === "none" ? message : "We couldn’t load");
    assert.deepEqual(await settings.evaluate(async () => (await chrome.storage.local.get("courses")).courses), {});
  }
});

run("Khan Academy's website is never left on the screen", async ({ open, script }) => {
  const page = await open(EXERCISE);
  page.evaluate(script("site.js")).catch(() => {});
  await page.waitForURL(`${KHAN}/ka-stylus/courses.html?add`);
});

run("the daily targets come from a sheet that's open to its link, and a closed one says what to do", async ({ open, answers, shown, press }) => {
  const day = await (await open(HISTORY)).evaluate(() => new Date().toLocaleDateString("en-US"));
  let closed = true;
  answers["docs.google.com"] = () => closed ? { status: 200, type: "text/html; charset=utf-8", text: "<html>Sign in</html>" }
    : { status: 200, type: "text/csv", text: `Date,Course,Course Target\n${day},10%,20%\n` };
  const page = await open(`${SCREENS}feed`);
  const given = ["nonsense", "https://docs.google.com/spreadsheets/d/abc123/edit#gid=0"], said = [];
  page.on("dialog", (d) => { said.push(d.message()); d.accept(d.type() === "prompt" ? given.shift() : undefined); });
  await press(page, "Paste the link of the sheet");
  await shown(page, "anyone with the link can view");
  assert.equal(said[1], "That isn’t the right kind of link.");
  closed = false;
  await page.reload();
  await until(async () => (await page.evaluate(() => chrome.storage.local.get("plan"))).plan?.courses?.Course, 5000, "the plan");
});

run("a recording is kept, and is saved through the app", async ({ open, native, answers, press }) => {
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
  await press(page, "Dictation recordings");
  await press(page, "Download");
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

run("the progress page's links open the history of what was done then", async ({ open, answer, native, shown }) => {
  for (const slug of ["a", "b"]) await answer(await open(EXERCISE.replace(/a$/, slug), "screen.js"), "7");
  const list = await open(HISTORY), ids = (await list.evaluate(() => HistoryDB.sessions())).map((s) => s.id);
  await list.evaluate((ids) => { chrome.runtime.sendMessage({ type: "history:open", ids }); }, ids);
  await until(() => native.some(([name]) => name === "open"), 3000, "the link");
  const { items } = await shown(await open(native.find(([name]) => name === "open")[1]), "Question 1");
  assert.equal(items.filter((i) => i.heading).length, 2);
});

// What the phone's camera sees of a code: size times size bytes of gray.
function picture(code) {
  const qr = require("../../qr/qrcode.js")(0, "M"), size = 480, px = 6, gray = Buffer.alloc(size * size, 235);
  qr.addData(code);
  qr.make();
  const n = qr.getModuleCount() * px, edge = (size - n) >> 1;
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) if (qr.isDark((y / px) | 0, (x / px) | 0)) gray[(edge + y) * size + edge + x] = 16;
  return [gray.toString("base64"), size];
}
const CODE = `ka-sync:${Buffer.alloc(32, 7).toString("base64")}`;

run("scanning the computer's code brings its history and feed to the phone, and the phone's back", async ({ open, answer, native, answers, shown, press }) => {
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
    await press(phone, "Sync with your computer");
    const { items } = await shown(phone, "on your phone and your computer");
    assert.ok(items.at(-1).camera);
    await phone.evaluate(([gray, size]) => kaFrame(gray, size), [Buffer.alloc(480 * 480, 90).toString("base64"), 480]); // no code in it yet
    await phone.evaluate(([gray, size]) => kaFrame(gray, size), picture(CODE));
    await shown(phone, "Connected ", { ms: 15000 });
    await page.waitForSelector("text=Android phone", { timeout: 15000 });
    await until(() => native.some(([name, on]) => name === "synced" && on === true), 3000, "the app hears of the computer");

    const history = await open(HISTORY);
    assert.equal((await shown(history, "0/1", { ms: 15000 })).item.value, "0/1");
    await until(async () => (await history.evaluate(() => chrome.storage.local.get("courses"))).courses?.[COURSE]?.skills.length === 2, 10000, "the course");

    // And back: a question answered on the phone.
    const exercise = await open(EXERCISE.replace(/a$/, "b"), "screen.js");
    await answer(exercise, "7");
    await until(async () => (await worker.evaluate(() => HistoryDB.sessions())).some((s) => s.slug === "b"), 40000, "the phone's question");
    assert.ok(store.calls.every((c) => !JSON.stringify(c).includes("Skill")), "the store sees nothing readable");

    await press(phone, "Add another device");
    const code = (await shown(phone, "Don’t share the code")).items.find((i) => i.code).code;
    assert.ok(code.length > 20 && code.every((row) => row.length === code.length));
  } finally { await desk.close(); }
});

run("a code that isn't one says so, and scanning again is offered", async ({ open, answers, shown, press }) => {
  answers["mathtex.vercel.app"] = () => ({ status: 200, type: "application/json", text: '{"state":"unknown"}' });
  const phone = await open(`${SCREENS}sync`);
  await shown(phone, "on your phone and your computer");
  await phone.evaluate(([gray, size]) => kaFrame(gray, size), picture(CODE));
  await shown(phone, "doesn’t work anymore", { ms: 15000 });
  await press(phone, "Try again");
  await shown(phone, "on your phone and your computer");
  await phone.evaluate(() => kaNoCamera(true));
  await shown(phone, "The camera is off for this app");
});

// What the app's web page has for a question with a calculator (looked up
// 2027-01-01): the words above it, and the footer in its own element. Desmos isn't there.
const AP = `${KHAN}/math/ap-statistics/u1/l/e/a`, PHYSICS = `${KHAN}/science/ap-physics-2/u1/l/e/a`;
async function addCalculator(page) {
  await page.evaluate(() => {
    const make = (kind) => (el) => {
      el.innerHTML = `<div class="fake" style="height:100%"><input><canvas width="20" height="20"></canvas></div>`;
      const input = el.querySelector("input"), list = () => (input.value ? [{ id: "1", latex: input.value }] : []);
      return { kind, getExpressions: list, getState: () => ({ graph: {}, expressions: { list: list() } }), expressionAnalysis: {}, observeEvent: (_, changed) => input.addEventListener("input", changed), unobserveEvent() {}, destroy: () => { el.innerHTML = ""; } };
    };
    window.Desmos = { GraphingCalculator: make("graphing"), ScientificCalculator: make("scientific"), FourFunctionCalculator: make("four-function") };
    window.pressed = 0;
    document.body.style.margin = 0;
    document.body.insertAdjacentHTML("beforeend", `<div id="wrapper"><main id="question" style="height:300px"><p>You might need: <img src="https://cdn.kastatic.org/images/exercise-solution-tools/calculator-icon.svg"> Calculator</p></main>
      <div id="content-library-content-footer-portal" style="position:fixed;left:0;right:0;bottom:0;height:66px;background:#fff;z-index:2"><button id="check" style="position:absolute;right:8px;top:13px;width:116px;height:40px" onclick="pressed++">Check</button><div style="position:absolute;left:0;right:0;bottom:100%;height:100px">Keypad</div></div></div>`);
  });
  await page.waitForSelector("[data-ka-swipe]");
}
// A finger along the footer, with real touches. hold: it stays down.
async function swipe(page, from, to, { ms = 120, hold = false, y = 707, steps = 8 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const touch = (type, x) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: type === "touchEnd" ? [] : [{ x, y }] });
  await touch("touchStart", from);
  for (let i = 1; i <= steps; i++) { await touch("touchMove", from + ((to - from) * i) / steps); await sleep(ms / steps); }
  const end = async () => { await touch("touchEnd"); await cdp.detach(); };
  if (hold) return end;
  await end();
}
const lefts = (page) => page.evaluate(() => {
  const el = document.querySelector("[data-ka-calculator]"), x = (e) => Math.round(e.getBoundingClientRect().left);
  return { calculator: !el ? null : el.checkVisibility({ visibilityProperty: true }) ? x(el) : "away", question: x(document.querySelector("#question")) };
});
const QUESTION = { calculator: "away", question: 0 }, CALCULATOR = { calculator: 0, question: 0 }; // under it, the question is back in its place

// Where both come to rest, a while after the finger has lifted.
async function comes(page, where) {
  await sleep(500);
  await until(async () => JSON.stringify(await lefts(page)) === JSON.stringify(where), 5000).catch(() => {});
  assert.deepEqual(await lefts(page), where);
}

run("in an AP course, a swipe along the bottom goes to the calculator, and the other way back", async ({ open, native }) => {
  const page = await open(AP, "screen.js");
  assert.deepEqual(await page.evaluate(() => document.querySelectorAll("[data-ka-calculator]").length), 0);
  await addCalculator(page);
  assert.deepEqual(await lefts(page), QUESTION);
  assert.deepEqual(native.filter(([name]) => name === "keepEdges").at(-1), ["keepEdges", 66], "Android's Back leaves the footer alone");

  // Both follow the finger, and the footer stays.
  const end = await swipe(page, 300, 120, { hold: true });
  const half = await lefts(page);
  assert.ok(half.calculator > 150 && half.calculator < 240, JSON.stringify(half));
  assert.equal(half.question, half.calculator - 360);
  assert.equal(await page.evaluate(() => document.querySelector("#content-library-content-footer-portal").getBoundingClientRect().left), 0);
  await end();
  await comes(page, CALCULATOR);
  assert.deepEqual(await page.evaluate(() => { const r = document.querySelector("[data-ka-calculator]").getBoundingClientRect(); return [r.top, r.width, r.height]; }), [0, 360, 672], "down to the footer's line");

  // Not past the calculator, and the finger's start on Check doesn't press it.
  await swipe(page, 300, 60);
  await comes(page, CALCULATOR);
  await page.fill("[data-ka-calculator] input", "1");
  await swipe(page, 60, 300);
  await comes(page, QUESTION);
  assert.equal(await page.evaluate(() => pressed), 0);

  // A slow short swipe goes back to where it was, and a flick is enough.
  await swipe(page, 300, 220, { ms: 600 });
  await comes(page, QUESTION);
  await swipe(page, 300, 150, { ms: 60, steps: 3 });
  await comes(page, CALCULATOR);
  assert.equal(await page.inputValue("[data-ka-calculator] input"), "1", "it keeps what's in it");

  // A busy phone tells of few places.
  await swipe(page, 60, 260, { ms: 300, steps: 2 });
  await comes(page, QUESTION);
  await swipe(page, 300, 100, { ms: 300, steps: 2 });
  await comes(page, CALCULATOR);

  // Check is about the question.
  await page.tap("#check");
  await comes(page, QUESTION);
  assert.equal(await page.evaluate(() => pressed), 1);

  // One above the footer isn't, such as across its keypad.
  for (const y of [500, 620]) await swipe(page, 300, 60, { y });
  await comes(page, QUESTION);
});

run("caught on its way, the calculator goes on with the finger", async ({ open }) => {
  const page = await open(AP, "screen.js");
  await addCalculator(page);
  await swipe(page, 300, 200, { ms: 40 });
  await swipe(page, 60, 300, { ms: 40 });
  await comes(page, QUESTION);
});

run("the calculator goes when the question isn't for one, and a course with two has both", async ({ open, native }) => {
  const page = await open(PHYSICS, "screen.js");
  await addCalculator(page);
  await swipe(page, 300, 60);
  await comes(page, CALCULATOR);
  const kind = () => page.evaluate(() => document.querySelector("[data-ka-desmos]:not([hidden])").kaCalculator.kind);
  assert.equal(await kind(), "graphing");
  await page.tap('[data-kind="scientific"]');
  assert.equal(await kind(), "scientific");

  await page.evaluate(() => document.querySelector("#question img").remove());
  await comes(page, QUESTION);
  assert.deepEqual(native.filter(([name]) => name === "keepEdges").at(-1), ["keepEdges", 0]);
  await swipe(page, 300, 60);
  await comes(page, QUESTION);

  await page.evaluate(() => { history.pushState(null, "", "/math/algebra/u1/l/e/a"); document.querySelector("#question p").insertAdjacentHTML("beforeend", '<img src="https://cdn.kastatic.org/images/exercise-solution-tools/calculator-icon.svg">'); });
  await sleep(300);
  assert.equal((await lefts(page)).calculator, null, "not an AP course");
});

// Until a recording has such an event, however slow the computer; store: one of the app's pages.
const recorded = (store, type, has = "") => until(() => store.evaluate(([type, has]) => new Promise((resolve) => {
  indexedDB.open("ka-history").onsuccess = ({ target: { result: db } }) => {
    db.transaction("timelines").objectStore("timelines").getAll().onsuccess = ({ target }) => { db.close(); resolve(target.result.some((t) => t.events.some((e) => e.type === type && JSON.stringify(e).includes(has)))); };
  };
}), [type, has]), 15000, `a ${type} event`);

run("a question worked on only in the calculator is in the history before it's left: Back takes its page away at once", async ({ open, press }) => {
  const store = await open(HISTORY);
  const page = await open(AP, "screen.js");
  await addCalculator(page);
  await swipe(page, 300, 60);
  await comes(page, CALCULATOR);
  await recorded(store, "window");
  await page.fill("[data-ka-calculator] input", "1+2");
  await recorded(store, "calculator", "1+2");

  const history = await open(HISTORY);
  await press(history, "0/1");
  await press(history, "Question 1");
  await history.waitForSelector(".window-over", { state: "attached" });
});

run("a typed answer is in the history without a Check, as it was last, before Back takes its page away", async ({ open, press }) => {
  const store = await open(HISTORY), page = await open(EXERCISE, "screen.js");
  await recorded(store, "page");
  await page.fill("#answer", "1");
  await recorded(store, "page", 'value=\\"1\\"');
  await page.fill("#answer", "12");
  await recorded(store, "page", 'value=\\"12\\"');

  const history = await open(HISTORY);
  await press(history, "0/1");
  await press(history, "Question 1");
  const field = history.frameLocator(".frame-stage > iframe").locator("#answer");
  await field.waitFor();
  assert.equal(await field.inputValue(), "12", "at the end");
});

run("what's typed on the phone's keypad is an answer from its first key, and the keypad is replayed as it rose and closed", async ({ open, press }) => {
  const store = await open(HISTORY), page = await open(EXERCISE, "screen.js");
  await recorded(store, "page");
  // As on the real page (read 2027-01-01): the keypad is there only while it's open, and rises in a box above the footer.
  await page.evaluate(() => {
    document.body.style.margin = 0;
    document.querySelector(".perseus-renderer").insertAdjacentHTML("beforeend", `<div class="keypad-input" tabindex="0" style="width:64px;height:44px"><span class="mq-root-block mq-hasCursor"></span></div>`);
    const text = document.querySelector(".mq-root-block"), typed = (key) => { text.querySelector(".mq-cursor")?.remove(); text.insertAdjacentHTML("beforeend", `<span>${key}</span><span class="mq-cursor mq-blink"></span>`); };
    document.head.insertAdjacentHTML("beforeend", "<style>.footer { background: #fff; }</style>");
    window.openKeypad = () => {
      document.body.insertAdjacentHTML("beforeend", `<div id="pad" class="footer" style="position:fixed;left:0;right:0;bottom:66px;height:200px"><div style="position:absolute;inset:0;overflow:hidden"><div class="keys" style="height:200px;background:#ddd;transform:translateY(100%);transition:transform .4s linear"><div><button data-testid="NUM_0">0</button><button data-testid="NUM_1">1</button></div></div></div></div>`);
      for (const key of document.querySelectorAll("#pad button")) key.onclick = () => typed(key.textContent);
      setTimeout(() => { document.querySelector(".keys").style.transform = "translateY(0)"; }, 300);
    };
  });
  const rose = await page.evaluate(() => new Promise((done) => {
    openKeypad();
    const seen = [], keys = document.querySelector(".keys"), t0 = Date.now();
    const look = () => { seen.push([Date.now(), keys.getBoundingClientRect().top - keys.parentElement.getBoundingClientRect().top]); if (Date.now() - t0 < 1200) requestAnimationFrame(look); else done(seen); };
    look();
  }));
  await page.click('[data-testid="NUM_1"]');
  await recorded(store, "answer", '"value":"1"');
  await page.click('[data-testid="NUM_0"]');
  await recorded(store, "page", "<span>0</span>");
  const open0 = await page.evaluate(() => [Date.now(), document.querySelector("#pad").getBoundingClientRect().top - document.querySelector('[data-testid="drawing-area"]').parentElement.getBoundingClientRect().top]);
  await sleep(50);
  await page.evaluate(() => document.querySelector("#pad").remove());
  await recorded(store, "window", '"open":false');
  const closed = await page.evaluate(() => Date.now());

  const history = await open(HISTORY);
  await press(history, "0/1");
  await press(history, "Question 1");
  const over = history.locator(".window-over");
  await over.waitFor({ state: "attached" });
  const field = history.frameLocator(".frame-stage > iframe").locator(".keypad-input");
  assert.equal(await field.innerText(), "10", "at the end");
  assert.equal(await field.locator(".mq-blink").count(), 0, "its caret is lit");
  assert.ok(await over.isHidden(), "the keypad isn't in the way at the end");
  const seek = (t) => history.evaluate((t) => { kaSeek(t); }, t);
  await seek(open0[0]);
  await until(() => over.isVisible(), 5000, "the keypad");
  const keys = history.frameLocator(".window-over iframe").locator("[data-ka-rise]");
  await keys.waitFor();
  const at = await over.evaluate((e) => { const r = e.getBoundingClientRect(), q = document.querySelector(".frame-stage").getBoundingClientRect(); return [r.left - q.left, r.top - q.top, r.width, r.height]; });
  assert.ok(Math.abs(at[1] - open0[1]) < 1 && at[0] === 0 && at[2] === 360 && at[3] === 200, `${at}, not at ${open0[1]}`);
  // Down, halfway and up; between two frames it may have gone on a little.
  for (const [t, down] of [seen(200), seen(100), seen(0)]) {
    await seek(t);
    const is = await keys.evaluate((e) => new DOMMatrix(getComputedStyle(e).transform).m42), near = rose.filter(([at]) => Math.abs(at - t) <= 60).map(([, down]) => down);
    assert.ok(is >= Math.min(...near) - 1 && is <= Math.max(...near) + 1, `${is} down, not ${down}`);
  }
  assert.equal(await keys.evaluate((e) => getComputedStyle(e.closest(".footer")).backgroundColor), "rgba(0, 0, 0, 0)", "the question shows behind it");
  function seen(down) { return rose.reduce((best, x) => Math.abs(x[1] - down) <= Math.abs(best[1] - down) ? x : best); }
  await seek(closed);
  assert.ok(await over.isHidden(), "closed");
});

run("the replay has the calculator and the way to it as they were on the screen, and the next question an empty one", async ({ open, answer, shown, press, screens }) => {
  const store = await open(HISTORY), page = await open(AP, "screen.js");
  await addCalculator(page);
  const moments = [], now = async (what) => moments.push([what, await page.evaluate(() => [Date.now(), document.querySelector("[data-ka-calculator]").getBoundingClientRect().left])]);
  await now("before");
  const end = await swipe(page, 320, 80, { hold: true });
  await recorded(store, "window");
  await now("on its way");
  await end();
  await comes(page, CALCULATOR);
  await page.evaluate(() => { document.querySelector("[data-ka-desmos]").kaCalculator.old = true; });
  await sleep(500);
  await now("there");
  await swipe(page, 60, 300);
  await comes(page, QUESTION);
  await sleep(700);
  await answer(page, "7");
  await page.click('[data-testid="exercise-next-question"]');
  await until(() => page.evaluate(() => { const c = document.querySelector("[data-ka-desmos]").kaCalculator; return c && !c.old; }), 5000, "a new calculator");

  const history = await open(HISTORY);
  await press(history, "1/1");
  await press(history, "Question 1");
  await until(() => screens.at(-1).question, 5000, "the question");
  await history.waitForSelector(".window-over", { state: "attached" });
  const replay = (t) => history.evaluate((t) => { kaSeek(t); }, t);
  for (const [what, [t, left]] of moments) {
    await replay(t);
    await sleep(300);
    const is = await history.evaluate(() => {
      const over = document.querySelector(".window-over"), box = (e) => { const r = e.getBoundingClientRect(); return [r.left, r.width]; };
      return { shown: !over.hidden, calculator: box(over.querySelector(".frame-crop")), question: box(document.querySelector(".frame-stage > iframe"))[0], scale: getComputedStyle(document.querySelector(".frame-crop")).transform };
    });
    assert.equal(is.scale, "matrix(1, 0, 0, 1, 0, 0)", `${what}: as large as it was`);
    assert.equal(is.shown, what !== "before", what);
    if (!is.shown) { assert.equal(is.question, 0); continue; }
    assert.ok(Math.abs(is.calculator[0] - left) < 1 && is.calculator[1] === 360, `${what}: ${JSON.stringify(is)}, not ${left}`);
    assert.ok(Math.abs(is.question - (left - 360)) < 1, `${what}: the question beside it, ${JSON.stringify(is)}`);
  }
  await replay(null);
  const last = history.locator(".calc .frame-crop");
  await last.waitFor();
  assert.deepEqual(await last.evaluate((e) => { const r = e.getBoundingClientRect(); return [r.left, r.width, r.height]; }), [0, 360, 672], "at the end it's below the question, in full");
});
