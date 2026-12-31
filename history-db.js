// IndexedDB for the question history, shared by background.js and viewer.js.
//   sessions: { id, slug, path, title, startedAt, updatedAt }
//   styles:   { sessionId, loads: { load: [{ href } | { css }] } }   the exercise page's CSS, in order, for each
//             page load the set was done in: the page adds rules as it goes, such as one for each math
//             character it draws, so no load has them all. Older ones have one list, sheets
//   problems: { id, sessionId, index, startedAt, updatedAt, attempts, html, width, load, by, seenAt }
//             by: the page load that stored it; seenAt: how new the copy was that load carried on from
//   drawings: { problemId, sessionId, shapes }   the scratchpad's SVG shapes, kept apart from the page
//             snapshot so each stroke is stored as it lands
//   timelines: { problemId, sessionId, events: [{ t, type, ... }] }   everything that happened on the
//             question, in order (see recorder.js): raw events only; anything derived is worked out when read
const HistoryDB = (() => {
  let db;
  const open = () => db ??= new Promise((resolve, reject) => {
    const req = indexedDB.open("ka-history", 3);
    req.onupgradeneeded = (e) => {
      const d = req.result;
      if (e.oldVersion < 1) {
        d.createObjectStore("sessions", { keyPath: "id" });
        d.createObjectStore("styles", { keyPath: "sessionId" });
        d.createObjectStore("problems", { keyPath: "id" }).createIndex("sessionId", "sessionId");
      }
      if (e.oldVersion < 2) d.createObjectStore("drawings", { keyPath: "problemId" }).createIndex("sessionId", "sessionId");
      if (e.oldVersion < 3) d.createObjectStore("timelines", { keyPath: "problemId" }).createIndex("sessionId", "sessionId");
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

  const done = (r) => new Promise((resolve, reject) => {
    if (r instanceof IDBTransaction) { r.oncomplete = () => resolve(); r.onerror = r.onabort = () => reject(r.error); }
    else { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }
  });

  async function tx(stores, mode, fn) {
    const t = (await open()).transaction(stores, mode);
    const result = fn(...stores.map((s) => t.objectStore(s)));
    await done(t);
    return result instanceof IDBRequest ? result.result : result;
  }

  return {
    save: (session, problem) => tx(["sessions", "styles", "problems"], "readwrite", (sessions, styles, problems) => {
      const { styles: css, ...rest } = session;
      sessions.put(rest);
      if (css) {
        const get = styles.get(session.id);
        get.onsuccess = () => styles.put({ ...get.result, sessionId: session.id, loads: { ...get.result?.loads, [css.load]: css.sheets } });
      }
      // Two tabs can have the same question. One that hasn't seen what the
      // other stored since must not put its older copy over it.
      const get = problems.get(problem.id);
      get.onsuccess = () => {
        const was = get.result, newer = was && was.by !== problem.by && was.updatedAt > (problem.seenAt ?? 0);
        if (!newer || was.attempts.length < problem.attempts.length) problems.put(problem);
      };
    }),
    saveDrawing: (drawing) => tx(["drawings"], "readwrite", (d) => d.put(drawing)),
    appendEvents: ({ problemId, sessionId, events }) => tx(["timelines"], "readwrite", (tl) => {
      const get = tl.get(problemId);
      get.onsuccess = () => tl.put({ problemId, sessionId, events: [...(get.result?.events ?? []), ...events] });
    }),
    timelines: (sessionId) => tx(["timelines"], "readonly", (tl) => tl.index("sessionId").getAll(sessionId)),
    drawings: (sessionId) => tx(["drawings"], "readonly", (d) => d.index("sessionId").getAll(sessionId)),
    sessions: () => tx(["sessions"], "readonly", (s) => s.getAll()),
    session: (id) => tx(["sessions"], "readonly", (s) => s.get(id)),
    styles: (sessionId) => tx(["styles"], "readonly", (s) => s.get(sessionId)),
    // For sync.js: a question with all that belongs to it.
    problemIds: () => tx(["problems"], "readonly", (p) => p.getAllKeys()),
    record: async (id) => {
      const of = (store) => tx([store], "readonly", (s) => s.get(id));
      const [problem, drawing, timeline] = await Promise.all(["problems", "drawings", "timelines"].map(of));
      return { problem, drawing, timeline };
    },
    putRecord: ({ problem, drawing, timeline }) => tx(["problems", "drawings", "timelines"], "readwrite", (p, d, tl) => {
      if (problem) p.put(problem);
      if (drawing) d.put(drawing);
      if (timeline) tl.put(timeline);
    }),
    putSession: (session, styles) => tx(["sessions", "styles"], "readwrite", (s, st) => { s.put(session); if (styles) st.put(styles); }),
    problems: (sessionId) => tx(["problems"], "readonly", (p) => p.index("sessionId").getAll(sessionId)),
    deleteSession: async (id) => {
      const ids = (await HistoryDB.problems(id)).map((p) => p.id);
      return tx(["sessions", "styles", "problems", "drawings", "timelines"], "readwrite", (s, st, p, d, tl) => {
        s.delete(id); st.delete(id); ids.forEach((pid) => { p.delete(pid); d.delete(pid); tl.delete(pid); });
      });
    },
  };
})();
