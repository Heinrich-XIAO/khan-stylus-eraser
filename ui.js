// Khan Academy's own controls, for what the extension adds to its pages: the
// sizes, colors and states are measured from the site (December 2026), and the
// font is the page's Lato. What lies over the page is at z-index 1070: above
// Khan Academy's popovers (1060), under its dialogs (1080). Used inside shadow roots, which the page's own
// styles don't reach.
globalThis.KaUI = (() => {
  // A strip across the page: its height, hairline included, and <html>'s class while feed.js shows one.
  const STRIP_PX = 57, STRIP = "ka-stylus-strip";
  const FONT = 'Lato, "Noto Sans", Helvetica, Corbel, sans-serif';
  // Phosphor icons (MIT), the set Khan Academy uses.
  const PATHS = {
    mic: "M128,176a48.05,48.05,0,0,0,48-48V64a48,48,0,0,0-96,0v64A48.05,48.05,0,0,0,128,176ZM96,64a32,32,0,0,1,64,0v64a32,32,0,0,1-64,0Zm40,143.6V240a8,8,0,0,1-16,0V207.6A80.11,80.11,0,0,1,48,128a8,8,0,0,1,16,0,64,64,0,0,0,128,0,8,8,0,0,1,16,0A80.11,80.11,0,0,1,136,207.6Z",
    focus: "M216,48V88a8,8,0,0,1-16,0V56H168a8,8,0,0,1,0-16h40A8,8,0,0,1,216,48ZM88,200H56V168a8,8,0,0,0-16,0v40a8,8,0,0,0,8,8H88a8,8,0,0,0,0-16Zm120-40a8,8,0,0,0-8,8v32H168a8,8,0,0,0,0,16h40a8,8,0,0,0,8-8V168A8,8,0,0,0,208,160ZM88,40H48a8,8,0,0,0-8,8V88a8,8,0,0,0,16,0V56H88a8,8,0,0,0,0-16Z",
    left: "M168.49,199.51a12,12,0,0,1-17,17l-80-80a12,12,0,0,1,0-17l80-80a12,12,0,0,1,17,17L97,128Z",
    arrow: "M224.49,136.49l-72,72a12,12,0,0,1-17-17L187,140H40a12,12,0,0,1,0-24H187L135.51,64.48a12,12,0,0,1,17-17l72,72A12,12,0,0,1,224.49,136.49Z",
    close: "M208.49,191.51a12,12,0,0,1-17,17L128,145,64.49,208.49a12,12,0,0,1-17-17L111,128,47.51,64.49a12,12,0,0,1,17-17L128,111l63.51-63.52a12,12,0,0,1,17,17L145,128Z",
    right: "M184.49,136.49l-80,80a12,12,0,0,1-17-17L159,128,87.51,56.49a12,12,0,1,1,17-17l80,80A12,12,0,0,1,184.49,136.49Z",
    grip: "M104,60A12,12,0,1,1,92,48,12,12,0,0,1,104,60Zm60,12a12,12,0,1,0-12-12A12,12,0,0,0,164,72ZM92,116a12,12,0,1,0,12,12A12,12,0,0,0,92,116Zm72,0a12,12,0,1,0,12,12A12,12,0,0,0,164,116ZM92,184a12,12,0,1,0,12,12A12,12,0,0,0,92,184Zm72,0a12,12,0,1,0,12,12A12,12,0,0,0,164,184Z",
    x: "M205.66,194.34a8,8,0,0,1-11.32,11.32L128,139.31,61.66,205.66a8,8,0,0,1-11.32-11.32L116.69,128,50.34,61.66A8,8,0,0,1,61.66,50.34L128,116.69l66.34-66.35a8,8,0,0,1,11.32,11.32L139.31,128Z",
    info: "M108,84a16,16,0,1,1,16,16A16,16,0,0,1,108,84Zm128,44A108,108,0,1,1,128,20,108.12,108.12,0,0,1,236,128Zm-24,0a84,84,0,1,0-84,84A84.09,84.09,0,0,0,212,128Zm-72,36.68V132a20,20,0,0,0-20-20,12,12,0,0,0-4,23.32V168a20,20,0,0,0,20,20,12,12,0,0,0,4-23.32Z",
  };
  const icon = (name) => `<svg class="icon" viewBox="0 0 256 256" fill="currentColor" aria-hidden="true"><path d="${PATHS[name]}"/></svg>`;
  const css = `
    /* !important: the page's reset, which sets every element's font, wins over :host. */
    :host { all: initial; font: 14px/20px ${FONT} !important; color: #21242c !important; -webkit-font-smoothing: antialiased; }
    * { box-sizing: border-box; }
    [hidden] { display: none !important; }
    .icon { flex: none; width: 24px; height: 24px; }
    button { font: 700 16px/24px ${FONT}; height: 40px; padding: 0 16px; border: 0; border-radius: 4px; background: none; color: #1865f2; white-space: nowrap; cursor: pointer; }
    button.small { height: 32px; padding: 0 12px; font-size: 14px; line-height: 20px; }
    button.primary { background: #1865f2; color: #fff; outline-offset: 2px; }
    button.primary.small { padding: 0 16px; }
    button.primary:hover, button.primary:focus-visible { outline: 2px solid #1865f2; }
    button.primary:active { background: #1b50b3; outline-color: #1b50b3; }
    button.secondary { background: #fff; box-shadow: inset 0 0 0 1px #909296; }
    button.secondary:hover, button.secondary:focus-visible { outline: 0; box-shadow: inset 0 0 0 2px #1865f2; }
    button.secondary:active { background: #edf3fe; color: #1b50b3; box-shadow: inset 0 0 0 2px #1b50b3; }
    button.tertiary { padding: 0 7px; }
    button.tertiary:hover { text-decoration: underline 2px; text-underline-offset: 4px; }
    button.tertiary:focus-visible { outline: 2px solid #1865f2; }
    button.tertiary:active { color: #1b50b3; }
    .icon-button { display: grid; place-items: center; flex: none; width: 40px; height: 40px; padding: 0; border-radius: 4px; color: #1865f2; cursor: pointer; }
    .icon-button.small { width: 32px; height: 32px; padding: 0; }
    .icon-button:hover, .icon-button:focus-visible { outline: 0; box-shadow: inset 0 0 0 2px #1865f2; }
    .icon-button:active, .icon-button.on { background: #edf3fe; color: #1b50b3; box-shadow: inset 0 0 0 2px #1865f2; }
    button:disabled { color: #b8b9bb; box-shadow: none; outline: 0; text-decoration: none; cursor: not-allowed; }
    button.primary:disabled { background: #b8b9bb; color: #fff; }
    .popover { background: #fff; border: 1px solid #dbdcdd; border-radius: 4px; box-shadow: 0 4px 8px rgba(33, 36, 44, .16); }
    .banner { display: flex; align-items: center; gap: 16px; min-height: 56px; padding: 12px 16px 12px 8px; background: #edf3fe; border-left: 6px solid #1865f2; border-radius: 4px; font-size: 14px; line-height: 18px; }
    .banner .icon { color: #5f6167; }
    .tip { position: absolute; left: 50%; bottom: 60px; width: max-content; padding: 10px 16px; font-size: 16px; line-height: 20px; color: #21242c; }
    .tip::after { content: ""; position: absolute; left: 50%; bottom: -9px; width: 17px; height: 17px; margin-left: -8.5px; background: #fff; border: solid #dbdcdd; border-width: 0 1px 1px 0; transform: rotate(45deg); clip-path: polygon(100% 0, 100% 100%, 0 100%); }
    input[type="range"] { -webkit-appearance: none; appearance: none; height: 24px; margin: 0; background: none; cursor: pointer; }
    input[type="range"]::-webkit-slider-runnable-track { height: 6px; border-radius: 10px; background: linear-gradient(#1865f2, #1865f2) 0 / var(--fill, 0%) no-repeat rgba(33, 36, 44, .08); }
    input[type="range"]::-webkit-slider-thumb { -webkit-appearance: none; width: 14px; height: 14px; margin-top: -4px; border: 2px solid #fff; border-radius: 50%; background: #1865f2; }
    input[type="range"]:focus-visible { outline: 0; }
    input[type="range"]:focus-visible::-webkit-slider-thumb { box-shadow: 0 0 0 2px #1865f2; }
    input[type="range"]:disabled { opacity: .4; cursor: default; }`;
  // The buttons of an exercise's footer (Skip, Check, Next question...) stand
  // in one row; what the extension adds there goes at its left end.
  const FOOTER = '[data-testid="exercise-skip-button"], [data-testid="exercise-check-answer"], [data-testid="exercise-next-question"], [data-testid*="show-summary"]';
  function footerSlot() {
    return [...document.querySelectorAll(FOOTER)].find((el) => el.getClientRects().length) ?? null;
  }
  return { FONT, STRIP_PX, STRIP, css, icon, footerSlot };
})();
