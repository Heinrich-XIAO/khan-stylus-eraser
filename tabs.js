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
  root.innerHTML = `<style>${KaUI.css}
    :host { position: fixed; left: 16px; bottom: 82px; z-index: 1070; user-select: none; }
    .banner { max-width: min(640px, calc(100vw - 32px)); }
    .ok { margin-left: -9px; color: #5f6167; }
    .ok .icon { width: 16px; height: 16px; }
  </style><div class="banner" role="status">${KaUI.icon("info")}<span></span><button class="go small tertiary" type="button">Go to that tab</button><button class="ok icon-button small" type="button" aria-label="Dismiss">${KaUI.icon("close")}</button></div>`;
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
