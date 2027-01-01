// Video progress tracking when an extension like Skip Silence speeds up the
// <video> element inside YouTube's iframe (video.js).
const test = require("node:test");
const assert = require("node:assert/strict");
const { skip, launch, sleep, until, COURSE } = require("./harness.js");

const KHAN = "https://www.khanacademy.org";
const VID = `${KHAN}${COURSE}/u1/l/v/sample-video`;

async function launchVideo() {
  const sent = [];
  let completedReply = false;
  const h = await launch({ at: VID });
  await h.context.route("**/api/internal/graphql/updateUserVideoProgress*", async (route) => {
    const body = JSON.parse(route.request().postData());
    sent.push(body.variables.input);
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        data: { updateUserVideoProgress: { videoItemProgress: { completed: completedReply, secondsWatched: body.variables.input.secondsWatched } } },
      }),
    });
  });
  const yt = (info) => h.page.evaluate((info) => {
    window.dispatchEvent(new MessageEvent("message", {
      origin: "https://www.youtube-nocookie.com",
      data: JSON.stringify({ event: "infoDelivery", info }),
    }));
  }, info);
  const progress = (input) => h.page.evaluate((input) => fetch("/api/internal/graphql/updateUserVideoProgress", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ operationName: "updateUserVideoProgress", variables: { input }, query: "mutation updateUserVideoProgress($input: UserVideoProgressInput!) { updateUserVideoProgress(videoProgressUpdate: $input) { videoItemProgress { completed } } }" }),
  }).then((r) => r.json()), input);
  return { ...h, sent, yt, progress, setCompleted: (v) => { completedReply = v; } };
}

const run = (name, fn) => test(name, { timeout: 60000, skip }, async () => {
  const h = await launchVideo();
  try { await fn(h); } finally { await h.close(); }
});

run("replaces undercounted secondsWatched and lastSecondWatched during accelerated playback", async (h) => {
  await h.yt({ videoData: { video_id: "vid1" }, playerState: 1, currentTime: 0, playbackRate: 1 });
  // Simulate 5x playback over ~1.25 s of wall time -> ~6.25 s of video watched.
  for (let i = 1; i <= 5; i++) {
    await sleep(250);
    await h.yt({ currentTime: i * 1.25, playbackRate: 1 });
  }
  await h.yt({ currentTime: 6.25, playerState: 2 });
  await h.progress({ contentId: "x1", secondsWatched: 1.25, lastSecondWatched: 1.25, durationSeconds: 60 });
  assert.equal(h.sent.length, 1);
  assert.ok(h.sent[0].secondsWatched > 6 && h.sent[0].secondsWatched < 6.5, `expected ~6.25, got ${h.sent[0].secondsWatched}`);
  assert.equal(h.sent[0].lastSecondWatched, 6.25);
});

run("ignores forward seeks and leaves normal 1x playback untouched", async (h) => {
  await h.yt({ videoData: { video_id: "vid2" }, playerState: 1, currentTime: 0, playbackRate: 1 });
  await sleep(250);
  await h.yt({ currentTime: 0.25, playbackRate: 1 });
  // Big seek forward (+60 s in 250 ms) must not count as watched.
  await sleep(250);
  await h.yt({ currentTime: 60.25, playbackRate: 1 });
  await sleep(250);
  await h.yt({ currentTime: 60.5, playbackRate: 1 });
  await h.progress({ contentId: "x2", secondsWatched: 0.75, lastSecondWatched: 60.5, durationSeconds: 120 });
  assert.equal(h.sent.length, 1);
  assert.equal(h.sent[0].secondsWatched, 0.75);
});

run("resets watched time when switching to a different video", async (h) => {
  await h.yt({ videoData: { video_id: "vidA" }, playerState: 1, currentTime: 0 });
  await sleep(250);
  await h.yt({ currentTime: 2.0 });
  await sleep(250);
  await h.yt({ currentTime: 4.0 });
  // Switch to vidB without flushing vidA.
  await h.yt({ videoData: { video_id: "vidB" }, playerState: 1, currentTime: 0 });
  await sleep(250);
  await h.yt({ currentTime: 1.0 });
  await h.progress({ contentId: "xB", secondsWatched: 0.25, lastSecondWatched: 0.25, durationSeconds: 60 });
  assert.equal(h.sent.length, 1);
  assert.ok(h.sent[0].secondsWatched >= 0.9 && h.sent[0].secondsWatched <= 1.1, `expected ~1.0, got ${h.sent[0].secondsWatched}`);
});

run("flushes leftover watched time after ENDED when Khan Academy skips the final save", async (h) => {
  await h.yt({ videoData: { video_id: "vidEnd" }, playerState: 1, currentTime: 0 });
  await h.progress({ contentId: "xEnd", secondsWatched: 0, lastSecondWatched: 0, durationSeconds: 10 });
  for (let i = 1; i <= 4; i++) {
    await sleep(200);
    await h.yt({ currentTime: i * 2.5 });
  }
  await h.yt({ currentTime: 10, playerState: 0 });
  await until(() => h.sent.length === 2, 4000, "fallback flush after ENDED");
  assert.ok(h.sent[1].secondsWatched >= 9.5 && h.sent[1].secondsWatched <= 10.5, `expected ~10, got ${h.sent[1].secondsWatched}`);
  assert.equal(h.sent[1].lastSecondWatched, 10);
});

run("still works after a hot reload", async (h) => {
  await h.hotReload();
  await h.yt({ videoData: { video_id: "vidReload" }, playerState: 1, currentTime: 0 });
  await sleep(250);
  await h.yt({ currentTime: 2.0 });
  await sleep(250);
  await h.yt({ currentTime: 4.0 });
  await h.progress({ contentId: "xR", secondsWatched: 0.5, lastSecondWatched: 0.5, durationSeconds: 60 });
  assert.equal(h.sent.length, 1);
  assert.ok(h.sent[0].secondsWatched >= 3.9 && h.sent[0].secondsWatched <= 4.1, `expected ~4, got ${h.sent[0].secondsWatched}`);
});
