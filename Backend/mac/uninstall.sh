#!/bin/bash
# Stops the companion and removes it from this Mac, including its pairing with the TV.
PLIST="$HOME/Library/LaunchAgents/studio.redgreen.airradar.plist"
launchctl bootout "gui/$(id -u)" "$PLIST" 2>/dev/null
rm -f "$PLIST"; rm -rf "$HOME/Library/Application Support/AirRadar"
echo "Removed."
