// The app's two pages, screens.html and courses.html, which are never seen themselves: they find `chrome` as they would in
// the extension, and a download goes through Java.
window.chrome = pageChrome;
const PART_BYTES = 3 << 20;
const click = HTMLAnchorElement.prototype.click;
HTMLAnchorElement.prototype.click = async function () {
  if (!this.download || !this.href.startsWith("blob:")) return click.call(this);
  const name = this.download, bytes = new Uint8Array(await (await fetch(this.href)).arrayBuffer());
  for (let at = 0; at < bytes.length; at += PART_BYTES) KaNative.save(KA_TOKEN, name, bytes.subarray(at, at + PART_BYTES).toBase64(), at + PART_BYTES >= bytes.length);
};
