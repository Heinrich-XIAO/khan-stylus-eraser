// Two browsers with the extension, kept the same by sync.js. The phone's side is in app.test.js.
const test = require("node:test");
const assert = require("node:assert/strict");
const relay = require("./relay.js");
const { skip, launch, sleep, until, skill, course, COURSE } = require("./harness.js");
const EXERCISE = `https://www.khanacademy.org${COURSE}/u1/l/e/a`;

const run = (name, storages, fn) => test(name, { timeout: 120000, skip }, async () => {
  const store = relay(), two = [];
  for (const storage of storages) two.push(await launch({ storage }));
  try {
    const [a, b] = await Promise.all(two.map(async (h) => {
      const worker = await h.worker();
      await store.serve(worker);
      return Object.assign(h, { ask: (msg) => worker.evaluate((msg) => ({ run: () => KaSync.run({ all: true }), code: () => KaSync.code(), stop: () => KaSync.stop(), status: () => KaSync.status() })[msg](), msg),
        do: (f, x) => worker.evaluate(f, x), join: (code) => worker.evaluate((c) => KaSync.join(c), code) });
    }));
    const settle = async () => { for (const h of [a, b, a, b]) await h.ask("run"); };
    const connect = async () => { await b.join((await a.ask("code")).code); await settle(); };
    await fn({ a, b, store, settle, connect });
  } finally { await Promise.all(two.map((h) => h.close())); }
});
const set = (at, right) => ({ path: "/x", title: "x", course: COURSE, sets: [{ at, right, total: 4 }] });

run("the feed: each part is the one changed last, wherever that was", [
  { courses: course([skill("a")]), skills: { a: set(10, 1), b: set(30, 4) }, log: [{ startedAt: 1, endedAt: 2, cards: [] }] },
  { skills: { a: set(20, 3) }, log: [{ startedAt: 5, endedAt: 6, cards: [] }], sheetUrl: "https://docs.google.com/spreadsheets/d/x" },
], async ({ a, b, settle, connect }) => {
  await connect();
  for (const h of [a, b]) {
    assert.deepEqual(Object.entries(await h.storage("skills")).map(([k, s]) => [k, s.sets[0].right]).sort(), [["a", 3], ["b", 4]]);
    assert.deepEqual((await h.storage("log")).map((l) => l.startedAt), [1, 5]);
    assert.match(await h.storage("sheetUrl"), /docs\.google/);
    assert.equal((await h.storage("courses"))[COURSE].on, true);
  }
  // Both change something meanwhile.
  await a.do(async () => { const { courses } = await chrome.storage.local.get("courses"); courses["/math/c"].on = false; await chrome.storage.local.set({ courses }); });
  await b.do(() => chrome.storage.local.set({ session: { id: "one", startedAt: 7, lastAt: Date.now(), activeMs: 0, cards: [], queue: [], fails: {}, skipped: [], current: null }, sheetUrl: "" }));
  await settle();
  for (const h of [a, b]) {
    assert.equal((await h.storage("courses"))[COURSE].on, false);
    assert.equal((await h.storage("session")).id, "one");
    assert.equal(await h.storage("sheetUrl"), "");
  }
  // Ended on the other one.
  await a.do(() => chrome.storage.local.set({ session: null }));
  await settle();
  assert.equal(await b.storage("session"), null);
});

run("the history: with its page and drawing, a deletion too, and nothing goes back and forth", [{}, {}], async ({ a, b, store, settle, connect }) => {
  await a.page.goto(EXERCISE);
  await a.answer("1");
  await sleep(600);
  await a.do(async () => {
    const [p] = await HistoryDB.problems((await HistoryDB.sessions())[0].id);
    await HistoryDB.saveDrawing({ problemId: p.id, sessionId: p.sessionId, shapes: '<path d="M0,0L9,9"/>' });
    await TakesDB.put({ id: "take", at: 1, path: "/", into: "field", audio: new Blob([new Uint8Array([82, 73, 70, 70, 0, 255])], { type: "audio/wav" }) });
  });
  await connect();
  const all = (h) => h.do(async () => {
    const [s] = await HistoryDB.sessions();
    const [take] = await TakesDB.all();
    return s && { s, styles: await HistoryDB.styles(s.id), rest: await Promise.all((await HistoryDB.problemIds()).map(HistoryDB.record)), sound: take && [...new Uint8Array(await take.audio.arrayBuffer())] };
  });
  await a.page.close(); // it records on
  await settle();
  const [here, there] = [await all(a), await all(b)];
  assert.ok(here.rest[0].problem.html && here.rest[0].timeline.events.length && here.styles);
  assert.deepEqual(there, here);
  assert.deepEqual(there.sound, [82, 73, 70, 70, 0, 255]);

  const puts = () => store.calls.filter((c) => c.op === "put").length, before = puts();
  await settle();
  assert.equal(puts(), before, "nothing new, nothing sent");
  assert.ok(!store.calls.some((c) => /Skill|khanacademy/.test(Buffer.from(c.records?.[0]?.data ?? "", "base64").toString("latin1"))));

  const viewer = await b.context.newPage();
  await viewer.goto(`chrome-extension://${new URL((await b.worker()).url()).hostname}/viewer.html`);
  viewer.on("dialog", (d) => d.accept());
  await viewer.click("a.row");
  await viewer.click('button:text-is("Delete")');
  await viewer.waitForSelector("text=Nothing recorded yet");
  await settle();
  assert.equal(await a.do(async () => (await HistoryDB.sessions()).length + (await HistoryDB.problemIds()).length), 0);

  await a.ask("stop");
  await b.ask("run");
  assert.equal((await b.ask("status")).on, false, "stopping is for all of them");
  assert.equal((await b.do(() => TakesDB.ids())).length, 1, "what's there stays");
  await assert.rejects(b.join("https://example.com"), /isn’t the code/);
});

run("what was done before the connection broke goes on later", [{ sheetUrl: "x" }, {}], async ({ a, b, connect, settle }) => {
  await connect();
  await b.do(() => { globalThis.online = fetch; globalThis.fetch = () => Promise.reject(new TypeError("offline")); });
  await b.do(() => chrome.storage.local.set({ sheetUrl: "y" }));
  await b.ask("run");
  assert.match((await b.ask("status")).error, /offline/);
  await b.do(() => { globalThis.fetch = online; });
  await settle();
  assert.equal(await a.storage("sheetUrl"), "y");
  assert.equal((await b.ask("status")).error, null);
});

run("a session left behind on one ends there, not the one going on elsewhere", [
  { session: { id: "old", startedAt: 1000, lastAt: 2000, activeMs: 5, cards: [{ slug: "a" }], queue: [], fails: {}, skipped: [], current: null } }, {},
], async ({ a, b, connect, settle }) => {
  await connect();
  const now = Date.now();
  await b.do((now) => chrome.storage.local.set({ session: { id: "live", startedAt: now - 9000, lastAt: now, activeMs: 5, cards: [{ slug: "b" }], queue: [], fails: {}, skipped: [], current: null } }), now);
  await b.ask("run");
  await sleep(50);
  await a.do(() => chrome.storage.local.set({ session: null, log: [{ startedAt: 1000, endedAt: 2000, cards: [] }] })); // as feed.js does when the page is opened again
  await settle();
  for (const h of [a, b]) assert.equal((await h.storage("session")).id, "live");
});

// Sessions with one question each; html can't be made smaller.
const record = (h, from, n, bytes) => h.do(async ([from, n, bytes]) => {
  for (let i = from; i < from + n; i++) {
    const at = 1.7e12 + i * 1000, session = { id: `e-${at}`, slug: "e", path: "/x", title: `t${i}`, startedAt: at, updatedAt: at };
    const html = Array.from({ length: bytes / 4e4 }, () => crypto.getRandomValues(new Uint8Array(3e4)).toBase64()).join("");
    const problem = { id: `${session.id}:0:${at}`, sessionId: session.id, index: 0, startedAt: at, updatedAt: at, attempts: [], html };
    await HistoryDB.save(session, problem);
    await KaSync.saved(session, problem);
  }
}, [from, n, bytes]);
const count = (h) => h.do(async () => (await HistoryDB.problemIds()).length);

run("when there's no more room it says so, and goes on once something is deleted", [{}, {}], async ({ a, b, store, connect, settle }) => {
  await connect();
  store.limit = 1.2e6;
  await record(a, 0, 6, 4e5);
  await a.ask("run");
  assert.match((await a.ask("status")).error, /no more room/);
  await a.ask("run");
  assert.match((await a.ask("status")).error, /no more room/, "still");
  await a.do(async () => {
    for (const { id } of (await HistoryDB.sessions()).slice(0, 4)) {
      const keys = (await HistoryDB.problems(id)).map((p) => `p/${p.id}`);
      await HistoryDB.deleteSession(id);
      await KaSync.deleted(`s/${id}`, ...keys);
    }
  });
  await settle();
  assert.equal((await a.ask("status")).error, null);
  assert.deepEqual([await count(a), await count(b)], [2, 2]);
});

run("what couldn't be saved on a device is taken in the next time", [{}, {}], async ({ a, b, connect, settle }) => {
  await connect();
  await record(a, 0, 1, 4e4);
  await a.ask("run");
  await b.do(() => { globalThis.real = HistoryDB.putRecord; HistoryDB.putRecord = () => Promise.reject(new Error("QuotaExceededError")); });
  await b.ask("run");
  assert.match((await b.ask("status")).error, /couldn’t be saved/);
  await b.do(() => { HistoryDB.putRecord = real; });
  await settle();
  assert.equal(await count(b), 1);
  assert.equal((await b.ask("status")).error, null);
});
