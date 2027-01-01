// Khan Academy counts video time as wall time * playbackRate, using the rate
// from YouTube's IFrame API. Extensions like Skip Silence change
// video.playbackRate directly on the <video> element inside the YouTube
// iframe, which YouTube's API never reports, so Khan Academy undercounts
// secondsWatched and the video doesn't mark as completed.
//
// YouTube's infoDelivery messages still carry the real currentTime every
// ~250 ms (and the HTML5 fallback player fires timeupdate). Track the media
// time that actually played while PLAYING (ignoring seeks) and substitute it
// into updateUserVideoProgress when Khan Academy undercounted.
(() => {
  if (window !== window.top) return;
  const YT_ORIGIN = /^https:\/\/(?:www\.)?youtube(?:-nocookie)?\.com$/;
  const RELOADED = "ka-stylus-eraser:reloaded";
  const HOOK = Symbol.for("ka-stylus-eraser:video-fetch");
  const VIDEO_EVENTS = ["playing", "pause", "waiting", "ended", "timeupdate"];
  const MAX_RATE = 16, SEEK_SLACK = 1, MAX_WALL_DT = 30, END_GRACE_MS = 1500;

  let source = undefined, videoId = "", state = -1;
  let lastCt = null, lastWall = 0, lastPos = null, watched = 0;
  let endTimer = 0, lastReq = null;

  function reset(src, id) {
    clearTimeout(endTimer);
    endTimer = 0;
    source = src;
    videoId = id;
    state = -1;
    lastCt = null;
    lastWall = 0;
    lastPos = null;
    watched = 0;
    lastReq = null;
  }

  function advance(ct, now) {
    lastPos = ct;
    if (state === 1 && lastCt !== null) {
      const wallDt = (now - lastWall) / 1000, dct = ct - lastCt;
      if (wallDt > 0 && wallDt < MAX_WALL_DT && dct > 0 && dct <= wallDt * MAX_RATE + SEEK_SLACK) watched += dct;
    }
    lastCt = ct;
    lastWall = now;
  }

  function scheduleEndFlush() {
    clearTimeout(endTimer);
    endTimer = setTimeout(() => {
      endTimer = 0;
      if (watched < 0.5 || !lastReq || lastReq.completed) return;
      const body = structuredClone(lastReq.body), inp = body.variables.input;
      inp.secondsWatched = watched;
      if (lastPos !== null) inp.lastSecondWatched = lastPos;
      watched = 0;
      hook.orig.call(window, lastReq.url, {
        method: "POST",
        headers: lastReq.headers,
        credentials: lastReq.credentials,
        body: JSON.stringify(body),
      }).catch(() => {});
    }, END_GRACE_MS);
  }

  function onMessage(e) {
    if (typeof e.data !== "string" || !YT_ORIGIN.test(e.origin)) return;
    let d;
    try { d = JSON.parse(e.data); } catch { return; }
    const info = d?.info;
    if (!info || typeof info !== "object") return;
    const vid = info.videoData?.video_id || "";
    if (e.source !== source || (vid && videoId && vid !== videoId)) reset(e.source, vid);
    else if (vid && !videoId) videoId = vid;
    const now = Date.now();
    if (typeof info.currentTime === "number" && Number.isFinite(info.currentTime)) advance(info.currentTime, now);
    if (typeof info.playerState === "number") {
      state = info.playerState;
      if (state !== 1) lastCt = null;
      if (state === 0) scheduleEndFlush();
      else { clearTimeout(endTimer); endTimer = 0; }
    }
  }

  function onVideoEvent(e) {
    const v = e.target;
    if (!(v instanceof HTMLVideoElement)) return;
    const src = v.currentSrc || v.src || "";
    if (v !== source || (src && videoId && src !== videoId)) reset(v, src);
    const now = Date.now();
    if ((e.type === "timeupdate" || e.type === "ended" || e.type === "pause") && Number.isFinite(v.currentTime)) {
      advance(v.currentTime, now);
    }
    if (e.type === "playing") { state = 1; lastCt = v.currentTime; lastWall = now; clearTimeout(endTimer); endTimer = 0; }
    else if (e.type === "pause" || e.type === "waiting") { state = 2; lastCt = null; }
    else if (e.type === "ended") { state = 0; lastCt = null; scheduleEndFlush(); }
  }

  function copyHeaders(h) {
    const out = {};
    if (!h) return out;
    if (h instanceof Headers) h.forEach((v, k) => { out[k] = v; });
    else if (Array.isArray(h)) for (const [k, v] of h) out[k] = v;
    else Object.assign(out, h);
    return out;
  }

  async function handleFetch(orig, self, input, init) {
    const url = typeof input === "string" ? input : input?.url || "";
    if (!url.includes("updateUserVideoProgress")) return orig.call(self, input, init);
    const rawBody = typeof init?.body === "string" ? init.body : (input instanceof Request ? await input.clone().text().catch(() => null) : null);
    let contentId = "";
    if (rawBody) {
      try {
        const body = JSON.parse(rawBody);
        const inp = body?.operationName === "updateUserVideoProgress" ? body?.variables?.input : null;
        if (inp && typeof inp.secondsWatched === "number") {
          contentId = inp.contentId || "";
          clearTimeout(endTimer);
          endTimer = 0;
          const sameContent = lastReq?.body?.variables?.input?.contentId === contentId;
          lastReq = {
            url,
            headers: copyHeaders(init?.headers || (input instanceof Request ? input.headers : null)),
            credentials: init?.credentials || (input instanceof Request ? input.credentials : "same-origin"),
            body: structuredClone(body),
            completed: sameContent ? lastReq.completed : false,
          };
          if (watched > inp.secondsWatched + 0.5) {
            inp.secondsWatched = watched;
            if (lastPos !== null && lastPos > (inp.lastSecondWatched ?? 0)) inp.lastSecondWatched = lastPos;
            watched = 0;
            const nextBody = JSON.stringify(body);
            if (typeof init?.body === "string") init = { ...init, body: nextBody };
            else input = new Request(input, { body: nextBody });
          } else if (inp.secondsWatched > 0) {
            watched = 0;
          }
        }
      } catch { /* leave untouched */ }
    }
    const res = await orig.call(self, input, init);
    if (contentId && res?.ok) {
      res.clone().json().then((j) => {
        if (j?.data?.updateUserVideoProgress?.videoItemProgress?.completed && lastReq?.body?.variables?.input?.contentId === contentId) {
          lastReq.completed = true;
        }
      }).catch(() => {});
    }
    return res;
  }

  let hook = window[HOOK];
  if (!hook) {
    const orig = window.fetch;
    hook = window[HOOK] = { orig, fn: null };
    window.fetch = function(input, init) {
      return hook.fn ? hook.fn(orig, this, input, init) : orig.call(this, input, init);
    };
  }
  hook.fn = handleFetch;

  window.addEventListener("message", onMessage);
  for (const t of VIDEO_EVENTS) document.addEventListener(t, onVideoEvent, true);
  document.addEventListener(RELOADED, () => {
    clearTimeout(endTimer);
    window.removeEventListener("message", onMessage);
    for (const t of VIDEO_EVENTS) document.removeEventListener(t, onVideoEvent, true);
    if (hook.fn === handleFetch) hook.fn = null;
  }, { once: true });
})();
