#!/usr/bin/env bash
set -euo pipefail

# Signs and verifies a macOS .app bundle or .dmg image.
#
# Signing modes:
#   1. Apple Developer ID / Development cert:
#        APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
#        Optional notarization (for Developer ID):
#          APPLE_NOTARY_PROFILE="ai-chat-notary"
#          OR APPLE_ID + APPLE_TEAM_ID + APPLE_APP_SPECIFIC_PASSWORD
#   2. Ad-hoc fallback (when APPLE_SIGNING_IDENTITY is unset or "-"):
#        Signs with "-" so codesign --verify --deep --strict passes cleanly;
#        combined with SHA256SUMS.txt + GitHub Build Provenance Attestation (Sigstore).
#
# Usage: ./scripts/codesign-macos.sh <path-to-app-or-dmg>

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
ENTITLEMENTS="$ROOT_DIR/desktop/macos/entitlements.plist"
TARGET_PATH="${1:-}"

if [ -z "$TARGET_PATH" ] || [ ! -e "$TARGET_PATH" ]; then
  echo "Usage: $0 <path-to-app-or-dmg>" >&2
  exit 1
fi

IDENTITY="${APPLE_SIGNING_IDENTITY:--}"
IS_ADHOC=0
if [ "$IDENTITY" = "-" ]; then
  IS_ADHOC=1
fi

sign_binary() {
  local bin_path="$1"
  if [ "$IS_ADHOC" -eq 1 ]; then
    codesign --force --sign - --entitlements "$ENTITLEMENTS" "$bin_path"
  else
    codesign --force --options runtime --timestamp --sign "$IDENTITY" --entitlements "$ENTITLEMENTS" "$bin_path"
  fi
}

if [[ "$TARGET_PATH" == *.app ]]; then
  # Sign bundled runtime binary first (inside-out signing required by Apple Hardened Runtime)
  if [ -x "$TARGET_PATH/Contents/Resources/runtime/bin/node" ]; then
    sign_binary "$TARGET_PATH/Contents/Resources/runtime/bin/node"
  fi

  if [ "$IS_ADHOC" -eq 1 ]; then
    echo "Signing $TARGET_PATH with ad-hoc signature (-)"
    codesign --deep --force --sign - --entitlements "$ENTITLEMENTS" "$TARGET_PATH"
  else
    echo "Signing $TARGET_PATH with identity: $IDENTITY"
    codesign --deep --force --options runtime --timestamp --sign "$IDENTITY" --entitlements "$ENTITLEMENTS" "$TARGET_PATH"
  fi

  codesign --verify --deep --strict --verbose=2 "$TARGET_PATH"
else
  # Disk image (.dmg)
  if [ "$IS_ADHOC" -eq 1 ]; then
    echo "Signing $TARGET_PATH with ad-hoc signature (-)"
    codesign --force --sign - "$TARGET_PATH"
  else
    echo "Signing $TARGET_PATH with identity: $IDENTITY"
    codesign --force --timestamp --sign "$IDENTITY" "$TARGET_PATH"
  fi

  codesign --verify --verbose=2 "$TARGET_PATH"
fi

# Optional Apple Notarization + Stapling (only for Developer ID signed artifacts)
if [ "$IS_ADHOC" -eq 0 ]; then
  if [ -n "${APPLE_NOTARY_PROFILE:-}" ]; then
    echo "Submitting $TARGET_PATH to Apple Notary Service (profile: $APPLE_NOTARY_PROFILE)..."
    xcrun notarytool submit "$TARGET_PATH" --keychain-profile "$APPLE_NOTARY_PROFILE" --wait
    xcrun stapler staple "$TARGET_PATH"
  elif [ -n "${APPLE_ID:-}" ] && [ -n "${APPLE_TEAM_ID:-}" ] && [ -n "${APPLE_APP_SPECIFIC_PASSWORD:-}" ]; then
    echo "Submitting $TARGET_PATH to Apple Notary Service (Apple ID)..."
    xcrun notarytool submit "$TARGET_PATH" \
      --apple-id "$APPLE_ID" \
      --team-id "$APPLE_TEAM_ID" \
      --password "$APPLE_APP_SPECIFIC_PASSWORD" \
      --wait
    xcrun stapler staple "$TARGET_PATH"
  fi
fi

echo "Signed and verified: $TARGET_PATH"
