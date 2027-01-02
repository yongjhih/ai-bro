#!/usr/bin/env bash
set -euo pipefail

# Builds a signed, verifiable macOS Desktop App bundle (ai-chat.app) and drag-to-Applications DMG.
#
# Usage:
#   ./scripts/build-macos-dmg.sh [--bundle-node] [--arch arm64|x86_64]
#
# Signing environment variables (optional — falls back to verified ad-hoc signing when unset):
#   APPLE_SIGNING_IDENTITY="Developer ID Application: Your Name (TEAMID)"
#   APPLE_NOTARY_PROFILE="ai-chat-notary"
#   (or CI notarization env vars: APPLE_ID, APPLE_TEAM_ID, APPLE_APP_SPECIFIC_PASSWORD)

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
VERSION="$(node -e "console.log(JSON.parse(require('fs').readFileSync('$ROOT_DIR/package.json','utf8')).version)")"
ARCH="$(uname -m)"
BUNDLE_NODE=0
NODE_BUNDLE_VERSION="${AI_CHAT_NODE_VERSION:-22.14.0}"

while [ "$#" -gt 0 ]; do
  case "$1" in
    --bundle-node)
      BUNDLE_NODE=1
      shift
      ;;
    --arch)
      ARCH="${2:?Missing arch value}"
      shift 2
      ;;
    *)
      echo "Unknown option: $1" >&2
      exit 1
      ;;
  esac
done

case "$ARCH" in
  arm64|aarch64)
    SWIFT_TARGET="arm64-apple-macos13.0"
    NODE_ARCH="arm64"
    DMG_ARCH="arm64"
    ;;
  x86_64|x64)
    SWIFT_TARGET="x86_64-apple-macos13.0"
    NODE_ARCH="x64"
    DMG_ARCH="x64"
    ;;
  *)
    echo "Unsupported macOS arch: $ARCH" >&2
    exit 1
    ;;
esac

if [ ! -d "$ROOT_DIR/web/dist" ]; then
  echo "Building Web UI first..."
  npm --prefix "$ROOT_DIR/web" run build
fi

DIST_DIR="$ROOT_DIR/dist"
STAGE_DIR="$(mktemp -d "${TMPDIR:-/tmp}/ai-chat-dmg-stage.XXXXXX")"
trap 'rm -rf "$STAGE_DIR"' EXIT

APP_DIR="$STAGE_DIR/ai-chat.app"
CONTENTS_DIR="$APP_DIR/Contents"
MACOS_DIR="$CONTENTS_DIR/MacOS"
RESOURCES_DIR="$CONTENTS_DIR/Resources"
SERVER_DIR="$RESOURCES_DIR/server"

mkdir -p "$DIST_DIR" "$MACOS_DIR" "$RESOURCES_DIR" "$SERVER_DIR"

echo "==> Generating AppIcon.icns from docs/assets/icon-512.png"
ICONSET_DIR="$STAGE_DIR/AppIcon.iconset"
mkdir -p "$ICONSET_DIR"
SRC_ICON="$ROOT_DIR/docs/assets/icon-512.png"
for sz in 16 32 128 256 512; do
  sips -z "$sz" "$sz" "$SRC_ICON" --out "$ICONSET_DIR/icon_${sz}x${sz}.png" >/dev/null
  sz2=$((sz * 2))
  if [ "$sz2" -le 512 ]; then
    sips -z "$sz2" "$sz2" "$SRC_ICON" --out "$ICONSET_DIR/icon_${sz}x${sz}@2x.png" >/dev/null
  else
    cp "$SRC_ICON" "$ICONSET_DIR/icon_${sz}x${sz}@2x.png"
  fi
done
iconutil -c icns "$ICONSET_DIR" -o "$RESOURCES_DIR/AppIcon.icns"

echo "==> Writing Info.plist (version $VERSION)"
sed "s/__VERSION__/$VERSION/g" "$ROOT_DIR/desktop/macos/Info.plist.template" > "$CONTENTS_DIR/Info.plist"
printf 'APPL????' > "$CONTENTS_DIR/PkgInfo"

echo "==> Compiling native Swift desktop launcher ($SWIFT_TARGET)"
swiftc -O \
  -target "$SWIFT_TARGET" \
  -framework AppKit \
  -framework WebKit \
  "$ROOT_DIR/desktop/macos/Sources/main.swift" \
  -o "$MACOS_DIR/ai-chat"
chmod +x "$MACOS_DIR/ai-chat"

echo "==> Bundling zero-dependency ai-chat server & web/dist"
for item in bin src skills package.json README.md GLOSSARY.md LICENSE; do
  cp -R "$ROOT_DIR/$item" "$SERVER_DIR/$item"
done
mkdir -p "$SERVER_DIR/web"
cp -R "$ROOT_DIR/web/dist" "$SERVER_DIR/web/dist"

if [ "$BUNDLE_NODE" -eq 1 ]; then
  echo "==> Bundling standalone official Node.js v$NODE_BUNDLE_VERSION (darwin-$NODE_ARCH)"
  NODE_CACHE_DIR="${TMPDIR:-/tmp}/ai-chat-node-cache"
  mkdir -p "$NODE_CACHE_DIR"
  NODE_TAR="node-v${NODE_BUNDLE_VERSION}-darwin-${NODE_ARCH}.tar.gz"
  NODE_URL="https://nodejs.org/dist/v${NODE_BUNDLE_VERSION}/${NODE_TAR}"
  SHASUMS_URL="https://nodejs.org/dist/v${NODE_BUNDLE_VERSION}/SHASUMS256.txt"

  if [ ! -f "$NODE_CACHE_DIR/$NODE_TAR" ]; then
    curl -fsSL "$NODE_URL" -o "$NODE_CACHE_DIR/$NODE_TAR"
  fi
  curl -fsSL "$SHASUMS_URL" -o "$NODE_CACHE_DIR/SHASUMS256.txt"
  EXPECTED_SHA="$(grep "  ${NODE_TAR}\$" "$NODE_CACHE_DIR/SHASUMS256.txt" | awk '{print $1}')"
  ACTUAL_SHA="$(shasum -a 256 "$NODE_CACHE_DIR/$NODE_TAR" | awk '{print $1}')"
  if [ -z "$EXPECTED_SHA" ] || [ "$EXPECTED_SHA" != "$ACTUAL_SHA" ]; then
    echo "ERROR: Node.js tarball SHA-256 verification failed!" >&2
    exit 1
  fi

  mkdir -p "$RESOURCES_DIR/runtime/bin"
  tar -xzf "$NODE_CACHE_DIR/$NODE_TAR" -C "$STAGE_DIR" "node-v${NODE_BUNDLE_VERSION}-darwin-${NODE_ARCH}/bin/node"
  cp "$STAGE_DIR/node-v${NODE_BUNDLE_VERSION}-darwin-${NODE_ARCH}/bin/node" "$RESOURCES_DIR/runtime/bin/node"
  chmod +x "$RESOURCES_DIR/runtime/bin/node"

  # Ensure zero Homebrew/non-system dylib dependencies!
  if otool -L "$RESOURCES_DIR/runtime/bin/node" | grep -E '/opt/homebrew|/usr/local'; then
    echo "ERROR: Bundled node binary links against non-system dylibs!" >&2
    exit 1
  fi
fi

echo "==> Code-signing ai-chat.app"
"$ROOT_DIR/scripts/codesign-macos.sh" "$APP_DIR"

DMG_NAME="ai-chat-desktop-${VERSION}-macos-${DMG_ARCH}.dmg"
DMG_PATH="$DIST_DIR/$DMG_NAME"
DMG_SRC="$STAGE_DIR/dmg-root"
mkdir -p "$DMG_SRC"
cp -R "$APP_DIR" "$DMG_SRC/ai-chat.app"
ln -s /Applications "$DMG_SRC/Applications"

rm -f "$DMG_PATH"
echo "==> Creating compressed DMG: $DMG_PATH"
hdiutil create \
  -volname "ai-chat" \
  -srcfolder "$DMG_SRC" \
  -ov \
  -format UDZO \
  "$DMG_PATH" >/dev/null

echo "==> Code-signing & verifying DMG"
"$ROOT_DIR/scripts/codesign-macos.sh" "$DMG_PATH"

# Refresh SHA256SUMS.txt covering all release artifacts in dist/
node -e "
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const distDir = process.argv[1];
const files = fs.readdirSync(distDir)
  .filter((f) => /\.(dmg|tar\.gz)$/.test(f))
  .sort();
const lines = files.map((f) => {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(path.join(distDir, f))).digest('hex');
  return hash + '  ' + f;
});
fs.writeFileSync(path.join(distDir, 'SHA256SUMS.txt'), lines.join('\n') + '\n', 'utf8');
" "$DIST_DIR"

echo "==> Built & verified macOS Desktop DMG:"
ls -lh "$DMG_PATH"
cat "$DIST_DIR/SHA256SUMS.txt"
