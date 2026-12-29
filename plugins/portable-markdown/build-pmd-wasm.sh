#!/bin/sh
# Compile le moteur officiel PMD puis l'intègre dans main.js.
# Prérequis : Git, rustup, Rust 1.100.1 et Node.js.
set -eu

ROOT=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
BUILD_DIR="$ROOT/.build/pmd-web"
TOOLCHAIN="1.100.1"
TARGET="wasm32-unknown-unknown"

if ! command -v git >/dev/null 2>&1; then
  echo "Git est requis." >&2
  exit 1
fi
if ! command -v rustup >/dev/null 2>&1; then
  echo "rustup est requis : https://rustup.rs" >&2
  exit 1
fi
if ! command -v node >/dev/null 2>&1; then
  echo "Node.js est requis pour intégrer le moteur au plugin." >&2
  exit 1
fi

if [ ! -d "$BUILD_DIR/pmd-rs" ]; then
  mkdir -p "$ROOT/.build"
  git clone --recurse-submodules https://github.com/portable-markdown/pmd-web.git "$BUILD_DIR"
else
  git -C "$BUILD_DIR" pull --ff-only
  git -C "$BUILD_DIR" submodule update --init --recursive
fi

rustup toolchain install "$TOOLCHAIN" --target "$TARGET"
cd "$BUILD_DIR/pmd-rs"
cargo "+$TOOLCHAIN" build -p pmd-web --target "$TARGET" --release --locked
cp "target/$TARGET/release/pmd_web.wasm" "$ROOT/vendor/pmd.wasm"

FONT_DIR="$BUILD_DIR/pmd-rs/crates/pmd-compile/fonts"
mkdir -p "$ROOT/vendor/fonts"
for font in serif-regular.ttf serif-italic.ttf serif-bold.ttf serif-bold-italic.ttf mono-regular.ttf OFL.txt; do
  if [ ! -f "$FONT_DIR/$font" ]; then
    echo "Fichier officiel manquant : $FONT_DIR/$font" >&2
    exit 1
  fi
  cp "$FONT_DIR/$font" "$ROOT/vendor/fonts/$font"
done

cd "$ROOT"
node build.js
node --test tests/test.js

if command -v sha256sum >/dev/null 2>&1; then
  sha256sum vendor/pmd.wasm
elif command -v shasum >/dev/null 2>&1; then
  shasum -a 256 vendor/pmd.wasm
fi

printf '\nTermine : main.js contient maintenant le moteur officiel, utilisable hors ligne.\n'
