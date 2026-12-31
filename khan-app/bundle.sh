#!/bin/sh
# bundle.sh <repo> <folder>: the extension's scripts as one for each kind of page in the app.
# page.js is for the app's exercise pages, feed.js for its problem feed screen.
here=$(cd "$(dirname "$0")" && pwd) && cd "$1" || exit 1
bundle() {
  echo '(() => { if (window.kaPhone) return; window.kaPhone = true;'
  cat "$here/shim.js" "$@" || exit 1
  echo '})();'
}
bundle ui.js content.js dictate-core.js dictate.js pad.js > "$2/page.js" &&
bundle "$here/feed-shim.js" ui.js content.js work.js sheet.js feed-core.js feed.js dictate-core.js dictate.js pad.js > "$2/feed.js"
