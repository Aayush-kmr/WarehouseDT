#!/bin/sh
# Fetch the KTX-Software CLI (ktx) into twin/cars/.tools/ without a system install.
# prep-car.mjs needs it for KTX2 textures (UASTC normals, ETC1S color).
set -e
VER=4.4.2
ARCH=$(uname -m)
DIR="$(cd "$(dirname "$0")/.." && pwd)/.tools"
[ -x "$DIR/ktx/bin/ktx" ] && { echo "ktx already in $DIR/ktx"; exit 0; }
mkdir -p "$DIR" && cd "$DIR"
PKG="KTX-Software-$VER-Darwin-$ARCH.pkg"
curl -fsSL -o "$PKG" "https://github.com/KhronosGroup/KTX-Software/releases/download/v$VER/$PKG"
rm -rf pkg && pkgutil --expand-full "$PKG" pkg
mkdir -p ktx/bin ktx/lib
find pkg -path '*Payload*' -name 'ktx' -type f -perm -u+x -exec cp {} ktx/bin/ \;
find pkg -path '*Payload*' -name 'libktx*.dylib' -exec cp -P {} ktx/lib/ \;
rm -rf pkg "$PKG"
echo "ktx installed in $DIR/ktx"
