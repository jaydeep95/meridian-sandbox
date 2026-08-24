#!/usr/bin/env bash
set -euo pipefail

# Undoes the demo change with a NEW commit rather than rewriting history.
#
# IT FINDS THE COMMIT, IT DOES NOT ASSUME IT IS HEAD. The brief asks for a
# revert that is safe even when other commits have landed on top since, and the
# first version refused in exactly that case -- which is the normal case, since
# the demo is usually followed by more work before anyone resets.
#
# IT DECIDES FROM THE FILE, NOT FROM HISTORY. The second version searched the
# log for a matching "Revert ..." subject, which broke the moment the demo had
# been run twice: both demo commits carry the same subject, so one revert looked
# like it had undone both and the script refused while the change was still
# applied. What the tree currently contains is unambiguous; commit subjects are
# not.
#
# The change list reads git log, so a revert appears there immediately. There is
# no cached graph state to resync -- the failure the brief warns about in its
# final demo step cannot happen here.

cd "$(dirname "$0")/../.."

TARGET_FILE="src/shared/ExposureCalcService.ts"
APPLIED="const EXPOSURE_STATES = \['Active'\];"

if ! grep -q "$APPLIED" "$TARGET_FILE"; then
  echo "The demo change is not applied — nothing to revert."
  exit 0
fi

SHA=$(git log -1 --format=%H --grep='^demo: exclude Suspended facilities')
if [ -z "$SHA" ]; then
  echo "ERROR: the change is applied but no demo commit was found to revert." >&2
  echo "       Undo it by hand: git checkout -- $TARGET_FILE" >&2
  exit 1
fi

git revert --no-edit "$SHA"
echo "Reverted $(git rev-parse --short "$SHA"). Working tree restored to pre-demo state."
