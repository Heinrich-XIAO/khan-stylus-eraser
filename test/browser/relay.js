// MathTex's store for sync.js (app/api/sync and convex/khanSync.ts there), in memory:
// ask(body) answers a request.
module.exports = function relay() {
  const rooms = new Map(), calls = [], store = { rooms, calls, limit: Infinity };
  const ask = (body) => {
    const { op, room, records, since, keys } = JSON.parse(body);
    calls.push({ op, room, records });
    const it = rooms.get(room);
    if (it?.closed && op !== "get") return { state: "closed" };
    if (op === "put") {
      const now = it ?? { seq: 0, records: new Map(), closed: false };
      const size = (list) => list.reduce((n, r) => n + r.data.length * 0.75, 0), rest = [...now.records.values()].filter((r) => !records.some((n) => n.key === r.key));
      if (size([...rest, ...records]) > store.limit) return { error: "full" };
      rooms.set(room, now);
      for (const { key, data } of records) now.records.set(key, { key, data, seq: ++now.seq, size: Buffer.from(data, "base64").length });
      return { state: "open", seq: now.seq };
    }
    if (op === "changes") return !it ? { state: "unknown" } : { state: "open", more: false, records: [...it.records.values()].filter((r) => r.seq > since).sort((a, b) => a.seq - b.seq).map(({ key, seq, size }) => ({ key, seq, size })) };
    if (op === "get") return it?.closed ? [] : keys.flatMap((k) => it.records.get(k) ?? []).map(({ key, data }) => ({ key, data }));
    if (op === "close") { it.closed = true; it.records.clear(); return { state: "closed" }; }
  };
  // For the extension: its service worker's requests to MathTex come here.
  async function serve(worker) {
    await worker.evaluate(() => {
      const real = globalThis.fetch, waiting = [];
      globalThis.fetch = (url, how) => !String(url).startsWith("https://mathtex.vercel.app/api/sync") ? real(url, how)
        : new Promise((answer) => { waiting.push({ body: how.body, answer }); globalThis.relayWakes?.(); });
      globalThis.relayTake = async () => {
        if (!waiting.length) await new Promise((r) => { globalThis.relayWakes = r; setTimeout(r, 500); });
        return (globalThis.relayAsked = waiting.shift())?.body;
      };
    });
    (async () => {
      for (;;) {
        const body = await worker.evaluate(() => relayTake());
        if (body) await worker.evaluate((said) => relayAsked.answer(Response.json(said)), ask(body));
      }
    })().catch(() => {}); // the browser was closed
  }
  return Object.assign(store, { ask, serve });
};
