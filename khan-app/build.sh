#!/bin/bash
# build.sh <khan-academy.xapk> <out.apk>: the Khan Academy app with finger and voice input. See README.md.
# TOOLS has apktool.jar and APKEditor.jar. REPO is this extension's folder.
set -euo pipefail
here=$(cd "$(dirname "$0")" && pwd); xapk=$(realpath "$1"); out=$2
REPO=${REPO:-$here/..}; SDK=${ANDROID_HOME:-/opt/homebrew/share/android-commandlinetools}; TOOLS=${TOOLS:-$here/tools}
export JAVA_HOME=${JAVA_HOME:-/opt/homebrew/opt/openjdk@17/libexec/openjdk.jdk/Contents/Home}; export PATH=$JAVA_HOME/bin:$PATH
bt=$(ls -d "$SDK"/build-tools/* | sort -V | tail -1); jar=$(ls -d "$SDK"/platforms/android-* | sort -V | tail -1)/android.jar
KHAN=fcd024fd95aadcbd275abd7d42775f3977621522 # Khan Academy's signing certificate
KEY=${KEY:-$HOME/.config/khan-app/key.jks}    # yours: keep it, or a new build can't replace the installed one
# For Updates.java, from release.sh: TAG, the build's release, and READ_KEY, a file with a GitHub token that only reads REPOSITORY.
TAG=${TAG:-}; READ_KEY=${READ_KEY:-$HOME/.config/khan-app/read-key}; LATEST=${LATEST:-https://api.github.com/repos/${REPOSITORY:-}/releases/latest}
w=$(mktemp -d); trap 'rm -rf "$w"' EXIT
mkdir "$w/x" "$w/m"; unzip -q "$xapk" -d "$w/x"
for f in org.khanacademy.android config.arm64_v8a config.xxhdpi; do
  "$bt/apksigner" verify --print-certs "$w/x/$f.apk" 2>/dev/null | grep "^Signer #1 certificate SHA-1 digest: $KHAN" >/dev/null || { echo "$f.apk isn't signed by Khan Academy" >&2; exit 1; }
  cp "$w/x/$f.apk" "$w/m/"
done
java -jar "$TOOLS/apkeditor.jar" m -i "$w/m" -o "$w/merged.apk" >/dev/null 2>&1
java -Xmx2g -jar "$TOOLS/apktool.jar" d -o "$w/app" "$w/merged.apk" >/dev/null
python3 "$here/patch.py" "$w/app"
mkdir "$w/classes"
python3 "$here/bundle.py" "$REPO" "$w/app/assets/ka"
if [ -n "$TAG" ]; then
  python3 -c 'import json, sys; print(json.dumps({"tag": sys.argv[1], "latest": sys.argv[2], "key": open(sys.argv[3]).read().strip()}))' "$TAG" "$LATEST" "$READ_KEY" > "$w/app/assets/ka/build.json"
fi
java -Xmx2g -jar "$TOOLS/apktool.jar" b -o "$w/built.apk" "$w/app" >/dev/null
javac -nowarn -source 11 -target 11 -classpath "$jar" -d "$w/classes" "$here"/*.java
n=$(($(unzip -Z1 "$w/built.apk" | grep -c '^classes[0-9]*\.dex$') + 1))
"$bt/d8" --min-api 28 --lib "$jar" --output "$w/classes" "$w"/classes/app/kapatch/*.class
mv "$w/classes/classes.dex" "$w/classes/classes$n.dex"; (cd "$w/classes" && zip -q "$w/built.apk" "classes$n.dex")
"$bt/zipalign" -P 16 -f 4 "$w/built.apk" "$w/aligned.apk"
if [ ! -f "$KEY" ]; then
  mkdir -p "$(dirname "$KEY")"; (umask 077; keytool -genkeypair -keystore "$KEY" -storepass android -alias khan-app -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=khan-app" 2>/dev/null)
fi
"$bt/apksigner" sign --ks "$KEY" --ks-pass pass:android --out "$out" "$w/aligned.apk" 2>/dev/null
"$bt/apksigner" verify "$out" 2>/dev/null; ls -l "$out"
