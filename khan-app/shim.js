// The parts of chrome.runtime that content.js and dictate.js use, inside the
// Khan Academy app. KaNative is KaPatch.java.
const waiting = new Map(); // id -> [resolve, reject]
let lastId = 0;
const native = (call) => new Promise((resolve, reject) => {
  const id = ++lastId;
  waiting.set(id, [resolve, reject]);
  call(id);
});
window.kaNativeReply = (id, error, text) => {
  const [resolve, reject] = waiting.get(id) ?? [];
  waiting.delete(id);
  if (error) reject?.(new Error(error)); else resolve?.(text);
};
// Android's web view may be older than these.
Uint8Array.prototype.toBase64 ??= function () {
  let s = "";
  for (let i = 0; i < this.length; i += 0x8000) s += String.fromCharCode(...this.subarray(i, i + 0x8000));
  return btoa(s);
};

const mathtex = (path, { audio = "", ...meta }) => native((id) => KaNative.mathtex(id, path, audio, JSON.stringify(meta)));
const handlers = {
  "dictate:transcribe": async ({ audio }) => JSON.parse(await mathtex("transcribe", { audio })),
  async dictate({ audio, early, lines, context }) {
    const res = await mathtex("dictate", { audio: early ? undefined : audio, transcript: early?.text ?? "", lines, target: 0, context });
    const last = JSON.parse(res.trim().split("\n").at(-1));
    if (last.t !== "done") throw new Error(last.error ?? "The answer was cut off");
    return { transcript: last.result.transcript, ops: last.result.ops };
  },
  async "dictate:typesetter"() {
    if (globalThis.MathJax?.tex2svg) return { ok: true };
    globalThis.MathJax = { startup: { typeset: false }, options: { enableMenu: false }, svg: { fontCache: "none" }, tex: { packages: { "[-]": ["autoload", "require"] } } };
    await native((id) => KaNative.typesetter(id));
    return { ok: true };
  },
};
const chrome = { runtime: {
  onMessage: { addListener() {} }, // a tablet's keys and hot reload: not here
  sendMessage: async (msg) => {
    try { return await handlers[msg.type]?.(msg); } catch (e) { return { error: e.message }; }
  },
} };
