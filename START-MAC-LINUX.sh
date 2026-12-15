#!/bin/sh
cd "$(dirname "$0")"
command -v node >/dev/null || { echo "Install Node.js 22 or newer from https://nodejs.org"; exit 1; }
[ -d node_modules ] || npm install --omit=dev
[ -n "$ADMIN_PASSWORD" ] || { printf "Choose an admin password: "; read ADMIN_PASSWORD; export ADMIN_PASSWORD; }
exec node server.js
