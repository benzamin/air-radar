#!/bin/bash
# Installs Air Radar on your LG TV from a Mac or Linux computer:  bash deploy.sh 192.168.1.50
cd "$(dirname "$0")" || exit 1
command -v node >/dev/null || { echo "Node.js 20 or newer is needed. Get it from https://nodejs.org, then run this again."; exit 1; }
exec node LgApp/tools/deploy.js "$@"
