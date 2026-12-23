#!/bin/sh
#
# Packages yr-mode and ymir-lsp into <out-dir>/ymir-lsp-<version>.tar, which the package-install-file
# of Emacs installs, and prints its path. The files of the Doom module are left out.
#
#   usage: tools/make-emacs-tar.sh <out-dir>
set -eu

mkdir -p "${1:?usage: tools/make-emacs-tar.sh <out-dir>}"
OUT=$(cd "$1" && pwd)
cd "$(dirname "$0")/.."
VERSION=$(sh tools/version.sh)
NAME="ymir-lsp-$VERSION"

WORK=$(mktemp -d)
trap 'rm -rf "$WORK"' EXIT

mkdir "$WORK/$NAME"
cp emacs/yr-mode.el emacs/ymir-lsp.el "$WORK/$NAME/"
cat > "$WORK/$NAME/ymir-lsp-pkg.el" <<PKG
;; -*- no-byte-compile: t; lexical-binding: nil -*-
(define-package "ymir-lsp" "$VERSION" "The Ymir mode, language server and gyllir commands"
  '((emacs "29.1"))
  :url "https://github.com/GNU-Ymir/ymir-lsp"
  :keywords '("languages" "tools"))
PKG
tar -C "$WORK" --owner=0 --group=0 --numeric-owner -cf "$OUT/$NAME.tar" "$NAME"
echo "$OUT/$NAME.tar"
