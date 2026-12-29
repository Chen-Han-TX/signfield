#!/bin/sh
# Usage: scripts/api.sh METHOD /path [json-body]
# Reads the key from the macOS keychain at call time. Never prints it.
export SIGN_SPEAK_API_KEY="${SIGN_SPEAK_API_KEY:-$(security find-generic-password -a signfield -s sign-speak-api -w)}"
M=$1; P=$2; B=$3
if [ -n "$B" ]; then
  curl -sS -m 60 -X "$M" "https://api.sign-speak.com/v1$P" -H "Authorization: Bearer $SIGN_SPEAK_API_KEY" -H "Content-Type: application/json" -d "$B"
else
  curl -sS -m 60 -X "$M" "https://api.sign-speak.com/v1$P" -H "Authorization: Bearer $SIGN_SPEAK_API_KEY"
fi
