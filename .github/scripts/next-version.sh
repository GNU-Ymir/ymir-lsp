#!/usr/bin/env bash
# Prints the version the release of HEAD gets, from the pull requests merged since the last release
# tag (see changelog.sh --print-bump): a minor for a feature or a breaking change, a patch for fixes
# only, nothing when none makes a release. The first release has the version of gyllir.toml.
#
#   usage: next-version.sh [--bump major|minor|patch]
#
#   --bump   the part bumped, whatever the pull requests merged since say
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
BUMP=""

while [ $# -gt 0 ]; do
  case "$1" in
    --bump) BUMP="${2-}"; shift 2 ;;
    *) echo "next-version.sh: unknown argument: $1" >&2; exit 1 ;;
  esac
done

case "$BUMP" in
  ""|major|minor|patch) ;;
  *) echo "next-version.sh: --bump takes major, minor or patch, not '$BUMP'" >&2; exit 1 ;;
esac

BASE="$(bash "$HERE/changelog.sh" --print-base)"
if [ -z "$BASE" ]; then
  sh "$HERE/../../tools/version.sh"
  exit 0
fi

if [ -z "$BUMP" ]; then
  BUMP="$(bash "$HERE/changelog.sh" --since "$BASE" --print-bump)"
fi

IFS=. read -r MAJOR MINOR PATCH <<< "$BASE"
case "$BUMP" in
  major) echo "$((MAJOR + 1)).0.0" ;;
  minor) echo "${MAJOR}.$((MINOR + 1)).0" ;;
  patch) echo "${MAJOR}.${MINOR}.$((PATCH + 1))" ;;
esac
