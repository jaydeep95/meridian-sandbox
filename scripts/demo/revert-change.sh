#!/usr/bin/env bash
set -euo pipefail

# Undoes the demo change with a NEW commit rather than rewriting history, so it
# is safe even if work landed on top. The change list reads git log, so the
# revert shows up there too -- there is no cached graph state to resync, which
# is the failure mode the brief warns about in demo flow step 10.

cd "$(dirname "$0")/../.."

if git log -1 --pretty=%s | grep -q "^demo: exclude Suspended facilities"; then
  git revert --no-edit HEAD
  echo "Reverted. Working tree restored to pre-demo state."
else
  echo "HEAD is not the demo commit. Find it and revert explicitly:" >&2
  echo "  git log --oneline --grep='^demo: exclude Suspended facilities'" >&2
  echo "  git revert --no-edit <sha>" >&2
  exit 1
fi
