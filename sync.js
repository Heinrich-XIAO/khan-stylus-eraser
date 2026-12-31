// Keeps the question history, the problem feed and the dictation recordings the
// same on the learner's devices. Runs in the background script, in the browser
// and in the Android app (khan-app/). sync.html connects the devices: one shows
// a code, the other scans it.
//
// Between them is a store on MathTex's server that can't read what it holds: the
// code is a secret that only the devices have, and from it come the store's name,
// the records' names and the key they are encrypted with. A record is
//   device/<id>  { name, kind, at }          kind: "computer" or "phone"
//   feed/<id>    { key: { v, t } }           the feed as that device has it, and when each part changed there
//   sheet/<hash> a stylesheet                the history keeps the page's styles with every set, mostly the same ones
//   s/<id>       { session, styles }         a session, its styles as the sheets' hashes
//   p/<id>       { problem, drawing, timeline }
//   t/<id>       a dictation take, its sound as base64
//   or { gone: true } for one that was deleted.
// Everything can be done again without harm, so a device that was cut off just goes on.
const KaSync = (() => {
  const SERVER = "https://mathtex.vercel.app/api/sync", CODE = "ka-sync:";
  const BATCH_BYTES = 2.8e6, MAX_BYTES = 3.2e6, BATCH = 60; // a request holds 4.5 MB, in base64
  const QUIET_MS = 20e3, LONGEST_MS = 180e3, FULL_MS = 600e3, TRIES = 5; // a question still being worked on isn't sent at every stroke
  const FEED = ["courses", "skills", "log", "session", "sheetUrl", "scriptUrl"], KEEP_LOG = 500;

  // ---- What this device remembers: kv { link, feed, gone }, dirty { key, n, since, after }, sheets { hash: css } ----

  let db;
  const open = () => db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("ka-sync", 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore("kv");
      req.result.createObjectStore("dirty", { keyPath: "key" });
      req.result.createObjectStore("sheets");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  async function tx(store, mode, act) {
    const t = (await open()).transaction(store, mode), req = act(t.objectStore(store));
    return new Promise((resolve, reject) => { t.oncomplete = () => resolve(req?.result); t.onerror = t.onabort = () => reject(t.error); });
  }
  const get = (key) => tx("kv", "readonly", (s) => s.get(key));
  const put = (key, value) => tx("kv", "readwrite", (s) => s.put(value, key));
  // Not if syncing was stopped meanwhile.
  const update = (change) => tx("kv", "readwrite", (s) => {
    const was = s.get("link");
    was.onsuccess = () => { if (was.result) s.put({ ...was.result, ...change(was.result) }, "link"); };
  });
  const gone = async () => await get("gone") ?? {};
  const addGone = (ids) => tx("kv", "readwrite", (s) => {
    const was = s.get("gone");
    was.onsuccess = () => s.put({ ...was.result, ...Object.fromEntries(ids.map((id) => [id, true])) }, "gone");
  });
  // In the app this database is Khan Academy's website's too, so there the code's secret is kept by the app (shim.js).
  const vault = typeof KaVault === "undefined" ? null : KaVault;
  const secretOf = (link) => (vault ? vault.get() : link.secret);

  // ---- Encryption ----

  const text = new TextEncoder(), hex = (buffer) => [...new Uint8Array(buffer)].map((b) => b.toString(16).padStart(2, "0")).join("");
  const keysOf = {};
  const keys = (secret) => keysOf[secret] ??= (async () => {
    const from = await crypto.subtle.importKey("raw", Uint8Array.fromBase64(secret), "HKDF", false, ["deriveBits", "deriveKey"]);
    const how = (info) => ({ name: "HKDF", hash: "SHA-256", salt: new Uint8Array(), info: text.encode(info) });
    const names = await crypto.subtle.deriveKey(how("names"), from, { name: "HMAC", hash: "SHA-256", length: 256 }, false, ["sign"]);
    return {
      room: hex(await crypto.subtle.deriveBits(how("room"), from, 256)),
      data: await crypto.subtle.deriveKey(how("data"), from, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
      nameOf: async (key) => hex(await crypto.subtle.sign("HMAC", names, text.encode(key))),
    };
  })();
  const through = async (bytes, stream) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
  async function pack(k, key, value) {
    const name = await k.nameOf(key), iv = crypto.getRandomValues(new Uint8Array(12));
    const plain = await through(text.encode(JSON.stringify({ key, value })), new CompressionStream("gzip"));
    const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: text.encode(name) }, k.data, plain));
    const data = new Uint8Array(12 + sealed.length);
    data.set(iv); data.set(sealed, 12);
    return { key: name, data };
  }
  async function unpack(k, { key: name, data }) {
    const bytes = Uint8Array.fromBase64(data);
    const plain = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: bytes.subarray(0, 12), additionalData: text.encode(name) }, k.data, bytes.subarray(12)));
    return JSON.parse(new TextDecoder().decode(await through(plain, new DecompressionStream("gzip"))));
  }

  async function call(op, k, rest) {
    let res;
    try { res = await fetch(SERVER, { method: "POST", body: JSON.stringify({ op, room: k.room, ...rest }), signal: AbortSignal.timeout(60e3) }); }
    catch { throw new Error("You’re offline. Syncing goes on when you’re connected again."); }
    const said = await res.json().catch(() => null);
    if (said?.error === "full") throw Object.assign(new Error("There’s no more room to sync. Delete some old questions or recordings."), { full: true });
    if (!res.ok || !said || said.error) throw new Error("Syncing isn’t working right now. We’ll try again.");
    return said;
  }

  // ---- The feed: each part goes by when it last changed ----

  // JSON with its keys in order: Chrome's storage puts them in an order of its own.
  const canon = (v) => JSON.stringify(v, (_, o) => (o && typeof o === "object" && !Array.isArray(o) ? Object.fromEntries(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1))) : o));
  function partsOf({ courses = {}, skills = {}, log = [], ...rest }) {
    const parts = {};
    for (const [id, { on, ...course }] of Object.entries(courses)) { parts[`course:${id}`] = course; parts[`on:${id}`] = !!on; }
    for (const [slug, skill] of Object.entries(skills)) parts[`skill:${slug}`] = skill;
    for (const done of log) parts[`log:${done.startedAt}`] = done;
    for (const k of ["session", "sheetUrl", "scriptUrl"]) parts[k] = rest[k] || null;
    return parts;
  }
  // When a part changed, by what's in it: a change can be noticed long after it was made. An old session that
  // ends once the page is opened again mustn't end the one that's going on elsewhere.
  const madeAt = (key, v) => (key.startsWith("skill:") ? v.sets?.at(-1)?.at : v?.lastAt ?? v?.endedAt ?? v?.seenAt) ?? 0;
  function changedAt(key, v, was, courses) {
    if (key === "session" && was && v?.id !== was.v?.id) return v ? madeAt(key, v) : was.t + 1;
    const made = madeAt(key, v) || (was || !courses ? Date.now() : key.startsWith("on:") ? courses[key.slice(3)].seenAt ?? 0 : 0);
    return Math.max(made, (was?.t ?? -1) + 1);
  }

  // The feed as it is here now: { parts, changed: a part isn't as it was }.
  async function lookAtFeed() {
    const stored = await chrome.storage.local.get(FEED), was = await get("feed"), parts = { ...was };
    let changed = !was;
    for (const [key, v] of Object.entries(partsOf(stored))) {
      if (parts[key] ? canon(parts[key].v) === canon(v) : v === null) continue;
      parts[key] = { v, t: changedAt(key, v, parts[key], was ? null : stored.courses ?? {}) };
      changed = true;
    }
    if (changed) await put("feed", parts);
    return { parts, changed };
  }
  async function mergeFeed(theirs) {
    const { parts, changed } = await lookAtFeed();
    if (changed) await mark(["feed"]);
    const news = Object.entries(theirs).filter(([key, { v, t }]) => !parts[key] || t > parts[key].t || (t === parts[key].t && canon(v) > canon(parts[key].v)));
    if (!news.length) return false;
    const { courses = {}, skills = {}, log = [] } = await chrome.storage.local.get(["courses", "skills", "log"]), write = {};
    for (const [key, part] of news) {
      parts[key] = part;
      const [, kind, id] = key.match(/^(\w+):?(.*)$/);
      if (kind === "course" || kind === "on") {
        const course = parts[`course:${id}`]?.v;
        if (course) { courses[id] = { ...course, on: parts[`on:${id}`]?.v ?? true }; write.courses = courses; }
      } else if (kind === "skill") { skills[id] = part.v; write.skills = skills; }
      else if (kind === "log") write.log = [...(write.log ?? log).filter((l) => l.startedAt !== part.v.startedAt), part.v];
      else if (FEED.includes(kind)) write[kind] = part.v ?? (kind === "session" ? null : "");
    }
    if (write.log) write.log = write.log.sort((a, b) => a.startedAt - b.startedAt).slice(-KEEP_LOG);
    await chrome.storage.local.set(write);
    await put("feed", parts);
    return true;
  }

  // ---- The history and the recordings ----

  const hashOf = async (css) => hex(await crypto.subtle.digest("SHA-256", text.encode(css))).slice(0, 32);
  const eachSheet = async (styles, change) => {
    const list = (sheets) => Promise.all(sheets.map(change));
    if (!styles) return null;
    const loads = Object.fromEntries(await Promise.all(Object.entries(styles.loads ?? {}).map(async ([load, sheets]) => [load, await list(sheets)])));
    return { ...styles, loads, ...(styles.sheets && { sheets: await list(styles.sheets) }) };
  };

  // What to send for a key: [[key, value]], a session's new sheets before it. Null for nothing.
  async function read(key, link) {
    const [, kind, id] = key.match(/^(\w+)\/?(.*)$/);
    if (kind === "device") return [[`device/${link.device}`, { name: link.name, kind: link.kind, at: link.since }]];
    if (kind === "feed") return [[`feed/${link.device}`, (await lookAtFeed()).parts]];
    if ((await gone())[id]) return [[key, { gone: true }]];
    if (kind === "p") {
      const found = await HistoryDB.record(id);
      if ((await gone())[found.problem?.sessionId]) return [[key, { gone: true }]];
      return found.problem ? [[key, found]] : null;
    }
    if (kind === "t") {
      const take = await TakesDB.get(id);
      return take ? [[key, { ...take, audio: new Uint8Array(await take.audio.arrayBuffer()).toBase64() }]] : null;
    }
    const session = await HistoryDB.session(id), fresh = new Map();
    if (!session) return null;
    const styles = await eachSheet(await HistoryDB.styles(id), async ({ css, ...sheet }) => {
      if (css === undefined) return sheet;
      const hash = await hashOf(css);
      if (!fresh.has(hash) && !(await tx("sheets", "readonly", (s) => s.getKey(hash)))) fresh.set(hash, css);
      return { ...sheet, hash };
    });
    return [...[...fresh].map(([hash, css]) => [`sheet/${hash}`, css]), [key, { session, styles }]];
  }

  const lastOf = (timeline) => timeline?.events.at(-1)?.t ?? 0;
  const better = (a, b, ...by) => {
    if (!a || !b) return a ?? b;
    for (const f of [...by, canon]) if (f(a) !== f(b)) return f(a) > f(b) ? a : b;
    return a;
  };
  // Takes in what another device sent. True if something here changed; what differs from both goes out again.
  async function apply(key, value, link) {
    const [, kind, id] = key.match(/^(\w+)\/(.*)$/);
    if (kind === "device") {
      if (id !== link.device) await update(({ devices }) => ({ devices: { ...devices, [id]: value } }));
      return true;
    }
    if (kind === "feed") return id !== link.device && mergeFeed(value);
    if (kind === "sheet") { await tx("sheets", "readwrite", (s) => s.put(value, id)); return false; }
    if (value.gone) {
      await addGone([id]);
      if (kind === "s") await HistoryDB.deleteSession(id);
      if (kind === "t") await TakesDB.remove(id);
      return true;
    }
    const deleted = await gone();
    if (deleted[id]) return false;
    if (kind === "t") {
      if (await TakesDB.get(id)) return false;
      await TakesDB.put({ ...value, audio: new Blob([Uint8Array.fromBase64(value.audio)], { type: "audio/wav" }) });
      return true;
    }
    if (kind === "s") {
      const [here, had] = await Promise.all([HistoryDB.session(id), HistoryDB.styles(id)]);
      const theirs = await eachSheet(value.styles, async ({ hash, ...sheet }) => (hash ? { ...sheet, css: await tx("sheets", "readonly", (s) => s.get(hash)) ?? "" } : sheet));
      // A page load only ever adds to its styles.
      const loads = { ...theirs?.loads }, long = (sheets) => sheets.reduce((n, { css, href }) => n + (css ?? href ?? "").length, 0);
      for (const [load, sheets] of Object.entries(had?.loads ?? {})) loads[load] = better(sheets, loads[load], long);
      const session = better(here, value.session, (s) => s.updatedAt), styles = had || theirs ? { ...had, ...theirs, sessionId: id, loads } : null;
      if (canon([session, loads]) !== canon([value.session, theirs?.loads ?? {}])) await mark([key]);
      if (here && canon([here, had]) === canon([session, styles ?? undefined])) return false;
      await HistoryDB.putSession(session, styles);
      return true;
    }
    if (kind !== "p" || deleted[value.problem?.sessionId]) return false;
    const here = await HistoryDB.record(id);
    const problem = better(here.problem, value.problem, (p) => p.attempts.length, (p) => p.updatedAt);
    // The drawing belongs with the timeline that goes on the longest. cut: when one too long to send ended.
    const { cut } = value, end = (r) => r.cut ?? lastOf(r.timeline);
    const from = here.timeline || here.drawing ? better({ ...here, problem: null }, { ...value, problem: null }, end, (r) => r.timeline?.events.length ?? 0) : value;
    const best = { problem, drawing: from.drawing, timeline: from.cut === undefined ? from.timeline : here.timeline };
    if (canon([best.problem, best.drawing]) !== canon([value.problem, value.drawing])
      || (cut === undefined ? canon([best.timeline]) !== canon([value.timeline]) : lastOf(best.timeline) > cut)) await mark([key]);
    if (canon(best) === canon(here)) return false;
    await HistoryDB.putRecord(best);
    return true;
  }

  // ---- What's still to send ----

  // since: when it first changed; after: not before then.
  async function mark(list, { quiet = false } = {}) {
    if (!(await get("link"))) return;
    const now = Date.now();
    await tx("dirty", "readwrite", (s) => {
      for (const key of list) {
        const was = s.get(key);
        was.onsuccess = () => {
          const since = was.result?.since ?? now;
          s.put({ key, n: crypto.randomUUID(), since, after: quiet ? Math.min(now + QUIET_MS, since + LONGEST_MS) : 0 });
        };
      }
    });
    soon(quiet ? QUIET_MS + 200 : 1500);
  }
  const everything = async () => ["device", "feed", ...(await HistoryDB.sessions()).map(({ id }) => `s/${id}`), ...(await HistoryDB.problemIds()).map((id) => `p/${id}`), ...(await TakesDB.ids()).map((id) => `t/${id}`)];

  // ---- A round: take in what's new, then send ----

  let timer = 0, due = Infinity;
  function soon(ms) {
    if (Date.now() + ms >= due) return;
    due = Date.now() + ms;
    clearTimeout(timer);
    timer = setTimeout(() => { due = Infinity; run(); }, ms);
  }
  let running = null, again = false;
  // all: also the question being worked on.
  function run({ all = false } = {}) {
    if (running) { again ||= all; return running; }
    // One page of the app at a time.
    return running = navigator.locks.request("ka-sync", () => round(all)).catch((e) => console.warn("sync:", e)).finally(() => { running = null; if (again) { again = false; run({ all: true }); } });
  }
  async function round(all) {
    const link = await get("link");
    if (!link) return;
    try {
      const k = await keys(await secretOf(link));
      if ((await lookAtFeed()).changed) await mark(["feed"]);
      if (!(await pull(k))) return;
      await push(k, all);
      const waits = (await tx("dirty", "readonly", (s) => s.getAll())).some((d) => d.full);
      await update(({ error }) => ({ at: Date.now(), error: waits ? error : null }));
    } catch (e) { if (e.full) await postpone(); await update(() => ({ error: e.message })); throw e; }
    finally {
      await tell();
      const now = await get("link"), left = others(now).length ? await tx("dirty", "readonly", (s) => s.getAll()) : [];
      if (left.length) soon(now.error ? 30e3 : Math.max(0, Math.min(...left.map((d) => d.after)) - Date.now()) + 200);
    }
  }

  async function pull(k) {
    let news = false;
    try {
      for (;;) {
        const { cursor } = await get("link") ?? {};
        if (cursor === undefined) return false;
        const said = await call("changes", k, { since: cursor });
        // Unknown: this device hasn't stored its first record yet.
        if (said.state === "closed" || (said.state === "unknown" && cursor)) { await forget(); return false; }
        const list = said.records ?? [];
        while (list.length) {
          const batch = [list.shift()];
          for (let size = batch[0].size; list.length && batch.length < BATCH && (size += list[0].size) <= BATCH_BYTES;) batch.push(list.shift());
          const link = await get("link");
          if (!link) return false;
          const got = new Map((await call("get", k, { keys: batch.map((r) => r.key) })).map((r) => [r.key, r]));
          for (const { key, seq } of batch) {
            const record = got.has(key) && await unpack(k, got.get(key)).catch((e) => { console.warn("sync: a record can't be read:", e); });
            if (record) {
              // Such as a full disk: the next round tries again, but not forever.
              try { news = await apply(record.key, record.value, link) || news; }
              catch (e) {
                const n = link.stuck?.seq === seq ? link.stuck.n + 1 : 1;
                console.warn("sync: a record wasn't taken in:", record.key, e);
                if (n < TRIES) { await update(() => ({ stuck: { seq, n } })); throw new Error("Something couldn’t be saved on this device. We’ll try again."); }
              }
            }
            await update(() => ({ cursor: seq }));
          }
        }
        if (!said.more) return true;
      }
    } finally { if (news) await tell(true); }
  }

  const ORDER = ["device", "feed", "s", "p", "t"], order = ({ key }) => ORDER.indexOf(key.match(/^\w+/)[0]), startedAt = ({ key }) => +(key.match(/\d{13}/)?.[0] ?? 0);
  async function push(k, all) {
    // Until another device has joined, there's nobody to send anything to.
    const alone = !others(await get("link")).length;
    const deleted = await gone(), last = ({ key }) => (deleted[key.slice(2)] ? 0 : 1); // deletions first: they make room
    const list = (await tx("dirty", "readonly", (s) => s.getAll())).filter(({ key, after }) => (key === "device" || !alone) && (all || after <= Date.now()))
      .sort((a, b) => last(a) - last(b) || order(a) - order(b) || startedAt(b) - startedAt(a)); // the latest first
    let batch = [], sheets = new Map(), free = 0; // batch: [{ item, records }]
    const sizeOf = (units) => units.reduce((n, { records }) => n + records.reduce((n, { data }) => n + data.length, 0), 0);
    // Throws once the store is full: nothing after it is sent, as it may need a stylesheet that didn't fit.
    async function send(units) {
      const records = units.flatMap((u) => u.records);
      if (records.length) {
        // The server's database takes 4 MB a second, from everyone.
        const wait = free - Date.now();
        if (wait > 0) await new Promise((r) => setTimeout(r, wait));
        free = Date.now() + sizeOf(units) / 2500;
        let said;
        try { said = await call("put", k, { records: records.map(({ key, data }) => ({ key, data: data.toBase64() })) }); }
        catch (e) {
          if (!e.full || units.length === 1) throw e;
          for (const unit of units) await send([unit]);
          return;
        }
        if (said.state === "closed") { await forget(); throw new Error("Syncing was stopped on another device."); }
        const n = records.length; // nothing of another device's in between: these needn't come back
        await update(({ cursor }) => (said.seq - n === cursor ? { cursor: said.seq } : {}));
      }
      const mine = units.flatMap((u) => u.sheets);
      await tx("sheets", "readwrite", (s) => { for (const [hash, css] of mine) s.put(css, hash); });
      // Not if it changed again meanwhile.
      await tx("dirty", "readwrite", (s) => { for (const { item: { key, n } } of units) { const now = s.get(key); now.onsuccess = () => { if (now.result?.n === n) s.delete(key); }; } });
    }
    const flush = async () => { const units = batch; batch = []; sheets = new Map(); await send(units); };
    for (const item of list) {
      const link = await get("link");
      if (!link) return;
      let unit = { item, records: [], sheets: [] };
      for (const [key, value] of await read(item.key, link) ?? []) {
        const hash = key.startsWith("sheet/") && key.slice(6);
        if (hash && sheets.has(hash)) continue;
        let record = await pack(k, key, value);
        if (record.data.length > MAX_BYTES && value.timeline) record = await pack(k, key, { ...value, timeline: undefined, cut: lastOf(value.timeline) });
        if (record.data.length > MAX_BYTES) { console.warn("sync: too big to send:", key, record.data.length); continue; }
        // Many new sheets: they go ahead of the session.
        if (unit.records.length && sizeOf([unit]) + record.data.length > BATCH_BYTES) {
          await flush();
          await send([{ ...unit, item: { key: "", n: "" } }]);
          unit = { item, records: [], sheets: [] };
        }
        unit.records.push(record);
        if (hash) { unit.sheets.push([hash, value]); sheets.set(hash, value); }
      }
      if (batch.length && (sizeOf(batch) + sizeOf([unit]) > BATCH_BYTES || batch.length >= BATCH)) await flush();
      batch.push(unit);
    }
    await flush();
  }
  // What didn't fit isn't tried again soon: it's a lot to upload for nothing.
  async function postpone() {
    const deleted = await gone(), after = Date.now() + FULL_MS;
    await tx("dirty", "readwrite", (s) => { s.getAll().onsuccess = ({ target }) => { for (const d of target.result) if (!deleted[d.key.slice(2)]) s.put({ ...d, after, full: true }); }; });
  }

  // ---- Connecting ----

  const others = (link) => Object.entries(link?.devices ?? {}).map(([id, d]) => ({ id, ...d }));
  const me = () => {
    const ua = navigator.userAgent, kind = /Android|iPhone/.test(ua) ? "phone" : "computer";
    return { kind, name: /Android/.test(ua) ? "Android phone" : /iPhone/.test(ua) ? "iPhone" : /Mac/.test(ua) ? "Mac" : /Windows/.test(ua) ? "Windows computer" : /CrOS/.test(ua) ? "Chromebook" : "Computer" };
  };
  async function connect(secret) {
    await forget();
    await (vault ? vault.set(secret) : null);
    await put("link", { ...(!vault && { secret }), device: crypto.randomUUID(), ...me(), since: Date.now(), cursor: 0, devices: {}, at: 0, error: null });
    await mark(await everything());
  }
  // The code for the other device to scan.
  async function code() {
    if (!(await get("link"))) await connect(crypto.getRandomValues(new Uint8Array(32)).toBase64());
    if (!(await get("link")).at) await run(); // it works once the store has this device's name
    const link = await get("link");
    if (!link?.at) throw new Error(link?.error ?? "Syncing isn’t working right now. We’ll try again.");
    return { code: CODE + await secretOf(link) };
  }
  async function join(code) {
    const secret = code.startsWith(CODE) ? code.slice(CODE.length) : "";
    if (!/^[A-Za-z0-9+/]{43}=$/.test(secret)) throw new Error("That isn’t the code from your computer.");
    const link = await get("link");
    if (!link || await secretOf(link) !== secret) {
      const { state } = await call("changes", await keys(secret), { since: 0 });
      if (state !== "open") throw new Error("That code doesn’t work anymore. Get a new one on your computer.");
      await connect(secret);
    }
    run();
    return { ok: true };
  }
  // For every device: what's on each of them stays there.
  async function stop() {
    const link = await get("link");
    if (link) await call("close", await keys(await secretOf(link)));
    await forget();
    return { ok: true };
  }
  async function forget() {
    await tx("kv", "readwrite", (s) => { s.delete("link"); s.delete("feed"); });
    await vault?.set("");
    await tx("dirty", "readwrite", (s) => s.clear());
    await tx("sheets", "readwrite", (s) => s.clear());
    await tell();
  }
  // For the pages, through chrome.storage: sync { others, news }, news being when something came in.
  async function tell(news) {
    const { sync: was } = await chrome.storage.local.get("sync"), now = { others: others(await get("link")).length, news: news ? Date.now() : was?.news ?? 0 };
    if (canon(now) !== canon(was)) await chrome.storage.local.set({ sync: now });
  }
  async function status() {
    const link = await get("link"), dirty = link ? await tx("dirty", "readonly", (s) => s.getAll()) : [];
    return { on: !!link, me: link ? { name: link.name, kind: link.kind } : me(), others: others(link), at: link?.at ?? 0, error: link?.error ?? null, left: dirty.filter(({ key }) => /^[pt]/.test(key)).length };
  }

  // ---- What changes here ----

  chrome.storage.onChanged.addListener((changes, area) => { if (area === "local" && FEED.some((k) => changes[k])) get("link").then((link) => link && soon(5000)); });
  const tries = new Map(); // problem -> how many attempts it was last stored with
  return {
    run, code, join, stop, status,
    async saved(session, problem) {
      const news = tries.get(problem.id) !== problem.attempts.length && problem.attempts.length > 0;
      tries.set(problem.id, problem.attempts.length);
      await mark([`s/${session.id}`, `p/${problem.id}`], { quiet: !news });
    },
    working: (problemId) => mark([`p/${problemId}`], { quiet: true }),
    kept: (takeId) => mark([`t/${takeId}`]),
    async deleted(...list) {
      if (!(await get("link"))) return;
      await addGone(list.map((key) => key.slice(2)));
      await mark(list);
    },
  };
})();
