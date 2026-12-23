#!/bin/sh
#
# Packages the ./ymir-lsp of this tree into <out-dir>/ymir-lsp_<version>_amd64.deb, depending on the
# packages of the shared libraries it is linked with, and prints its path.
#
#   usage: tools/make-deb.sh <out-dir>
set -eu

mkdir -p "${1:?usage: tools/make-deb.sh <out-dir>}"
OUT=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
VERSION=$(sh tools/version.sh)
test -x ymir-lsp || { echo "make-deb: no ./ymir-lsp, run gyllir build --release first" >&2; exit 1; }

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT
PKG="$WORK/debian/ymir-lsp"

install -D -m 0755 ymir-lsp "$PKG/usr/bin/ymir-lsp"

# dpkg-shlibdeps reads the debian/control of a source package
printf 'Source: ymir-lsp\n\nPackage: ymir-lsp\nArchitecture: amd64\n' > "$WORK/debian/control"
DEPENDS=$(cd "$WORK" && dpkg-shlibdeps -O debian/ymir-lsp/usr/bin/ymir-lsp | sed -n 's/^shlibs:Depends=//p')
test -n "$DEPENDS" || { echo "make-deb: could not find the dependencies of ymir-lsp" >&2; exit 1; }

mkdir "$PKG/DEBIAN"
sed -e "s/@VERSION@/$VERSION/" -e "s/@DEPENDS@/$DEPENDS/" packaging/control.in > "$PKG/DEBIAN/control"
DEB="$OUT/ymir-lsp_${VERSION}_amd64.deb"
dpkg-deb --build --root-owner-group "$PKG" "$DEB" > /dev/null
echo "$DEB"
