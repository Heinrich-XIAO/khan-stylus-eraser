#!/bin/bash
# release.sh <khan-academy.xapk> <notes.md>: builds the last commit and releases it, and the app on the phone offers it as its update. See README.md.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); xapk=$(realpath "$1"); notes=$(realpath "$2")
export REPOSITORY=${REPOSITORY:-Heinrich-XIAO/khan-finger-app}
[ "$(gh repo view "$REPOSITORY" --json visibility -q .visibility)" = PRIVATE ] || { echo "$REPOSITORY isn't private: the app isn't yours to publish" >&2; exit 1; }
UPDATES=${UPDATES:-Heinrich-XIAO/khan-app-updates}; export RELEASES=https://github.com/$UPDATES/releases
export UPDATE_KEY=${UPDATE_KEY:-$HOME/.config/khan-app/update-key} # keep it: installed apps can't read updates made with another
[ -s "$UPDATE_KEY" ] || (umask 077; openssl rand -hex 32 > "$UPDATE_KEY")
w=$(mktemp -d); trap 'rm -rf "$w"' EXIT
unzip -q "$xapk" org.khanacademy.android.apk -d "$w"
bt=$(ls -d "${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"/build-tools/* | sort -V | tail -1)
version=$("$bt/aapt2" dump badging "$w/org.khanacademy.android.apk" | sed -n "s/^package:.* versionName='\([^']*\)'.*/\1/p")
export TAG=$version-$(git -C "$here" rev-parse --short=7 HEAD)
git -C "$here/.." archive --prefix=src/ HEAD | tar -x -C "$w"
export TOOLS=${TOOLS:-$here/tools}
"$w/src/khan-app/build.sh" "$xapk" "$w/khan-finger-$TAG.apk"
gh release create "$TAG" -R "$REPOSITORY" --latest --title "$TAG" --notes-file "$notes" "$w/khan-finger-$TAG.apk"
openssl enc -aes-256-ctr -pbkdf2 -iter 1 -md sha256 -pass "file:$UPDATE_KEY" -in "$w/khan-finger-$TAG.apk" -out "$w/app.enc" # the key is random, so more rounds add nothing
gh release create "$TAG" -R "$UPDATES" --latest --title "$TAG" --notes "" "$w/app.enc"
