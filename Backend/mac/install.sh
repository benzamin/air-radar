#!/bin/bash
# Pairs with the TV and starts the companion whenever you log in to this Mac:  bash install.sh 192.168.1.50
set -e
cd "$(dirname "$0")"
IP="$1"; [ -n "$IP" ] || read -r -p "TV IP address: " IP
case "$(uname -m)" in arm64) BIN=radar-companion-arm64;; *) BIN=radar-companion-intel;; esac
# Runs from here because macOS blocks background programs from Desktop, Documents and Downloads.
HOME_DIR="$HOME/Library/Application Support/AirRadar"; PLIST="$HOME/Library/LaunchAgents/studio.redgreen.airradar.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null || true
mkdir -p "$HOME_DIR" "$HOME/Library/LaunchAgents"
cp "$BIN" "$HOME_DIR/radar-companion"; chmod +x "$HOME_DIR/radar-companion"
xattr -d com.apple.quarantine "$HOME_DIR/radar-companion" 2>/dev/null || true   # the program is not signed by Apple
if [ -f devmode-token.txt ]; then cp devmode-token.txt "$HOME_DIR/"; chmod 600 "$HOME_DIR/devmode-token.txt"; fi
"$HOME_DIR/radar-companion" pair "$IP"
cat > "$PLIST" <<P
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
  <key>Label</key><string>studio.redgreen.airradar</string>
  <key>ProgramArguments</key><array><string>$HOME_DIR/radar-companion</string><string>run</string></array>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>ThrottleInterval</key><integer>30</integer>
</dict></plist>
P
launchctl bootstrap "gui/$(id -u)" "$PLIST"
echo "Installed. If macOS asks to let radar-companion find devices on your local network, choose Allow."
echo "Activity is written to: $HOME_DIR/companion.log"
