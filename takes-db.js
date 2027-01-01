// Dictated takes with their sound, kept in the browser for benchmarks. Shared
// by background.js, which stores them, and viewer.js, which hands them out.
//   takes: { id, at, path, into, audio, lines, target, context, early, transcript, ops, model, heard, sttMs, modelMs, totalMs, error }
//          audio: the WAV that was sent, a Blob; lines: the scratchpad's before it; target: the number of the one it's about, or 0; early: transcribed before the
//          key was let go; ops: the edits that came back; error: instead of them, if it failed
const TakesDB = (() => {
  let db;
  const open = () => db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("ka-takes", 1);
    req.onupgradeneeded = () => req.result.createObjectStore("takes", { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  const run = async (mode, act) => {
    const t = (await open()).transaction("takes", mode), req = act(t.objectStore("takes"));
    return new Promise((resolve, reject) => { t.oncomplete = () => resolve(req.result); t.onerror = t.onabort = () => reject(t.error); });
  };

  // A tar archive of [{ name, data: Uint8Array }]: a header and the data, each filled up to 512 bytes.
  function tar(files) {
    const parts = [], text = new TextEncoder();
    for (const { name, data } of files) {
      const head = new Uint8Array(512), put = (at, s) => head.set(text.encode(s), at);
      const octal = (n, digits) => n.toString(8).padStart(digits, "0");
      put(0, name); put(100, "0000644"); put(108, "0000000"); put(116, "0000000"); put(124, octal(data.length, 11)); put(136, octal(0, 11));
      put(148, "        "); put(156, "0"); put(257, "ustar"); put(263, "00");
      put(148, `${octal(head.reduce((a, b) => a + b, 0), 6)}\0 `);
      parts.push(head, data, new Uint8Array(-data.length & 511));
    }
    return new Blob([...parts, new Uint8Array(1024)], { type: "application/x-tar" });
  }

  return {
    put: (take) => run("readwrite", (s) => s.put(take)),
    all: async () => (await run("readonly", (s) => s.getAll())).sort((a, b) => a.at - b.at),
    ids: () => run("readonly", (s) => s.getAllKeys()),
    get: (id) => run("readonly", (s) => s.get(id)),
    remove: (id) => run("readwrite", (s) => s.delete(id)),
    clear: () => run("readwrite", (s) => s.clear()),
    // clips/<id>.wav for each take, and takes.json with the rest.
    async archive() {
      const takes = await this.all();
      const clips = await Promise.all(takes.map(async ({ id, audio }) => ({ name: `clips/${id}.wav`, data: new Uint8Array(await audio.arrayBuffer()) })));
      const list = takes.map(({ audio, ...take }) => ({ ...take, at: new Date(take.at).toISOString(), clip: `clips/${take.id}.wav` }));
      return tar([...clips, { name: "takes.json", data: new TextEncoder().encode(JSON.stringify(list, null, 1)) }]);
    },
  };
})();
