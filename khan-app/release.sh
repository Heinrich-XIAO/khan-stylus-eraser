#!/bin/bash
# release.sh <khan-academy.xapk> <notes.md>: builds the last commit and releases it, and the app on the phone offers it as its update. See README.md.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); xapk=$(realpath "$1"); notes=$(realpath "$2")
export REPOSITORY=${REPOSITORY:-Heinrich-XIAO/khan-finger-app}
[ "$(gh repo view "$REPOSITORY" --json visibility -q .visibility)" = PRIVATE ] || { echo "$REPOSITORY isn't private: the app isn't yours to publish" >&2; exit 1; }
[ -s "${READ_KEY:-$HOME/.config/khan-app/read-key}" ] || { echo "No token for the app to read $REPOSITORY with: see README.md" >&2; exit 1; }
w=$(mktemp -d); trap 'rm -rf "$w"' EXIT
unzip -q "$xapk" org.khanacademy.android.apk -d "$w"
bt=$(ls -d "${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}"/build-tools/* | sort -V | tail -1)
version=$("$bt/aapt2" dump badging "$w/org.khanacademy.android.apk" | sed -n "s/^package:.* versionName='\([^']*\)'.*/\1/p")
export TAG=$version-$(git -C "$here" rev-parse --short=7 HEAD)
git -C "$here/.." archive --prefix=src/ HEAD | tar -x -C "$w"
export TOOLS=${TOOLS:-$here/tools}
"$w/src/khan-app/build.sh" "$xapk" "$w/khan-finger-$TAG.apk"
gh release create "$TAG" -R "$REPOSITORY" --latest --title "$TAG" --notes-file "$notes" "$w/khan-finger-$TAG.apk"
