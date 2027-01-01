#!/usr/bin/env bash
set -euo pipefail

# Placeholder for Apple Developer ID signing & notarization when packaging the macOS Desktop App.
# Required environment variables when signing locally or in CI:
#   APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
#   APPLE_NOTARY_PROFILE="ai-chat-notary"
#
# Usage: ./scripts/codesign-macos.sh path/to/ai-chat.app

APP_PATH="${1:-}"
if [ -z "$APP_PATH" ] || [ ! -e "$APP_PATH" ]; then
  echo "Usage: $0 <path-to-app-or-dmg>" >&2
  exit 1
fi

: "${APPLE_SIGNING_IDENTITY:?Set APPLE_SIGNING_IDENTITY to your Developer ID Application certificate}"

codesign --deep --force --options runtime --timestamp \
  --sign "$APPLE_SIGNING_IDENTITY" "$APP_PATH"

codesign --verify --deep --strict --verbose=2 "$APP_PATH"

if [ -n "${APPLE_NOTARY_PROFILE:-}" ]; then
  xcrun notarytool submit "$APP_PATH" --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
  xcrun stapler staple "$APP_PATH"
fi

echo "Signed and verified: $APP_PATH"
