// The extension's own pages (viewer.html, feed.html, sync.html, and the app's courses.html) in the app: they find
// `chrome` as they would in the extension, and a download goes through Java.
window.chrome = pageChrome;
// feed.html takes links to connect in its hash, but here a website's link can lead to it.
if (location.hash) history.replaceState(null, "", location.pathname + location.search);
// The app has a bar of its own, with the page's name in it (SiteActivity.java).
document.addEventListener("DOMContentLoaded", () => {
  document.head.append(Object.assign(document.createElement("style"), { textContent: "header, .head > h1:first-child , .back { display: none; } .head > .start { margin-left: 0 !important; } .head:has(> h1:only-child) { display: none; } .head:has(> h1:only-child) + :is(p, .connect, .box) { margin-top: 16px; }" }));
  if (!location.pathname.endsWith("/courses.html")) KaNative.ready(KA_TOKEN); // Java shows something in its place
});
const PART_BYTES = 3 << 20;
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = async function () {
  if (!this.download || !this.href.startsWith("blob:")) return click.call(this);
  const name = this.download, bytes = new Uint8Array(await (await fetch(this.href)).arrayBuffer());
  for (let at = 0; at < bytes.length; at += PART_BYTES) KaNative.save(KA_TOKEN, name, bytes.subarray(at, at + PART_BYTES).toBase64(), at + PART_BYTES >= bytes.length);
};
