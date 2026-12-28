// Says so when Khan Academy is opened while another tab already has it. Only
// the new tab does, until it's dismissed or the others are closed.
(() => {
  if (window !== window.top || !chrome.runtime?.sendMessage) return;
  // The tab's id, once it was the only one or was told: it stays quiet through
  // page loads. A duplicated tab gets a copy, but has an id of its own.
  const TOLD = "kaStylusEraserTab";
  let id, others = [];

  const host = document.createElement("div");
  host.setAttribute("data-ka-tabs", "");
  const root = host.attachShadow({ mode: "open" });
  root.innerHTML = `<style>
    :host { all: initial; position: fixed; left: 16px; bottom: 136px; z-index: 2147483645; font: 15px/1.45 system-ui, -apple-system, "Segoe UI", sans-serif; user-select: none; }
    div { box-sizing: border-box; display: flex; flex-wrap: wrap; align-items: center; gap: 4px 8px; max-width: min(640px, calc(100vw - 32px)); padding: 8px 8px 8px 16px; border-radius: 12px;
      background: #21242c; color: #fff; box-shadow: 0 2px 10px rgba(0, 0, 0, .22); }
    button { font: 600 14px/1.2 system-ui, -apple-system, "Segoe UI", sans-serif; padding: 10px; border: 0; border-radius: 8px; background: none; color: #a9c7ff; cursor: pointer; }
    button:hover { background: #3b3f4a; }
    button:focus-visible { outline: 2px solid #a9c7ff; }
  </style><div role="status"><span></span><button class="go" type="button">Go to that tab</button><button class="ok" type="button">Dismiss</button></div>`;
  const $ = (sel) => root.querySelector(sel);

  function done() {
    sessionStorage.setItem(TOLD, id);
    host.remove();
  }

  async function check() {
    const seen = await chrome.runtime.sendMessage({ type: "tabs:others" }).catch(() => null);
    if (!seen?.others || kaLifetime.aborted) return;
    ({ id, others } = seen);
    if (sessionStorage.getItem(TOLD) === String(id)) return;
    if (!others.length) return done();
    $("span").textContent = others.length === 1 ? "Khan Academy is already open in another tab." : `Khan Academy is already open in ${others.length} other tabs.`;
    $(".go").textContent = others.length === 1 ? "Go to that tab" : "Go to the last one used";
    if (!host.isConnected) document.documentElement.append(host);
  }

  $(".ok").addEventListener("click", done);
  $(".go").addEventListener("click", () => chrome.runtime.sendMessage({ type: "tabs:go", id: others[0] }).then(check, () => {}));
  // The others may have been closed since.
  document.addEventListener("visibilitychange", () => { if (!document.hidden && host.isConnected) check(); }, { signal: kaLifetime });
  kaLifetime.addEventListener("abort", () => host.remove());
  check();
})();
