#!/bin/sh
#
# Prints the version of the package, the top-level `version` of gyllir.toml.
set -eu

cd "$(dirname "$0")/.."
VERSION=$(sed -nE '/^[[:space:]]*\[/q; s/^version = "([0-9]+\.[0-9]+\.[0-9]+)".*/\1/p' gyllir.toml)
test -n "$VERSION" || { echo "version: could not read 'version' from gyllir.toml" >&2; exit 1; }
echo "$VERSION"
