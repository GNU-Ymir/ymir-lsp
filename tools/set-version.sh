#!/bin/sh
#
# Writes <version> in the manifests of the server and of the IntelliJ, VS Code and Emacs plugins,
# all released together.
#
#   usage: tools/set-version.sh <version>
set -eu

VERSION=${1:?usage: tools/set-version.sh <version>}
echo "$VERSION" | grep -qE '^[0-9]+\.[0-9]+\.[0-9]+$' \
    || { echo "set-version: '$VERSION' is not a <major>.<minor>.<patch>" >&2; exit 2; }
cd "$(dirname "$0")/.."

# Replaces the version of the first <count> lines of <file> matching <regex>
set_version() {
    file=$1 count=$2 regex=$3
    tmp=$(mktemp)
    awk -v new="$VERSION" -v count="$count" -v regex="$regex" '
        n < count && $0 ~ regex { sub(/[0-9]+\.[0-9]+\.[0-9]+/, new); n++ }
        { print }
        END { exit n != count }
    ' "$file" > "$tmp" || { rm -f "$tmp"; echo "set-version: no version to write in $file" >&2; exit 1; }
    cat "$tmp" > "$file"
    rm -f "$tmp"
}

set_version gyllir.toml 1 '^version = "'
set_version intellij/gradle.properties 1 '^pluginVersion = '
set_version vscode/package.json 1 '^  "version": "'
# Of the lock file and of its root package, which come before its dependencies
set_version vscode/package-lock.json 2 '^ +"version": "'
set_version emacs/ymir-lsp.el 1 '^;; Version: '
