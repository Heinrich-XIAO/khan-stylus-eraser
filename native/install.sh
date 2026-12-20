#!/bin/sh
# Builds the tablet button helper and registers it with Chrome and Helium.
set -e
cd "$(dirname "$0")"
swiftc -O tablet_buttons.swift -o tablet_buttons
HOST="org.khanstylus.tablet_buttons"
EXT_ID="dagpndhokbkgpmkhilhmfmcehldddmgj"
for dir in "$HOME/Library/Application Support/Google/Chrome" "$HOME/Library/Application Support/net.imput.helium"; do
  [ -d "$dir" ] || continue
  mkdir -p "$dir/NativeMessagingHosts"
  cat > "$dir/NativeMessagingHosts/$HOST.json" <<JSON
{
  "name": "$HOST",
  "description": "Khan Academy Stylus tablet buttons",
  "path": "$PWD/tablet_buttons",
  "type": "stdio",
  "allowed_origins": ["chrome-extension://$EXT_ID/"]
}
JSON
  echo "registered in $dir"
done
