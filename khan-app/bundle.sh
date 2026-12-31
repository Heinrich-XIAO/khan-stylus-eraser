#!/bin/sh
# bundle.sh <repo> <out.js>: the extension's finger and voice code as one script for the app's exercise page.
cd "$(dirname "$0")" && here=$PWD && cd "$1" || exit 1
{ echo '(() => { if (window.kaPhone) return; window.kaPhone = true;'
  cat "$here/shim.js" ui.js content.js dictate-core.js dictate.js pad.js
  echo '})();'; } > "$2"
