#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# DEMO CHANGE — one line, wide blast radius.
#
# The template shipped with the brief left TARGET_FILE/OLD/NEW as placeholders
# and asked for a real location chosen against its checklist. This is that
# choice, and the reasoning is recorded here so nobody has to re-derive it.
#
#   shared and widely called   ExposureCalcService is reached by 33 code nodes
#                              across M2, M4, M5 and M6, with 13 inbound edges.
#   referenced by tests        it sits under stories carrying TC-026, TC-042,
#                              TC-043, TC-061, TC-131, TC-132 and their
#                              Playwright assets.
#   historical defects         FIVE on this component: DEF-001, DEF-007,
#                              DEF-010, DEF-018, DEF-021 — so the QA Impact
#                              Assessment's historical indicator has real rows
#                              to point at rather than an empty list.
#   trivial diff               one array literal.
#
# AuditService has wider reach (57) and was rejected: zero defects, so the
# historical-defect half of the demo would have had nothing to show.
#
# WHAT THE CHANGE MEANS. EXPOSURE_STATES decides which facility states count
# toward a borrower's group exposure. Dropping 'Suspended' means a suspended
# facility stops contributing — which is exactly the class of regression
# DEF-018 ("undrawn committed excluded from group exposure") already records
# against this file, and interacts with DEF-021 ("suspend drawdown capability
# on covenant breach"). Small edit, real consequences, genuine history.
# =============================================================================

TARGET_FILE="src/shared/ExposureCalcService.ts"
OLD_CONDITION="const EXPOSURE_STATES = \['Active', 'Suspended'\];"
NEW_CONDITION="const EXPOSURE_STATES = \['Active'\];"
COMMIT_MESSAGE="demo: exclude Suspended facilities from group exposure (PBI-017)"

cd "$(dirname "$0")/../.."

if ! grep -q "const EXPOSURE_STATES = \['Active', 'Suspended'\];" "$TARGET_FILE"; then
  echo "ERROR: $TARGET_FILE does not contain the expected line." >&2
  echo "       It may already be applied — run scripts/demo/revert-change.sh first." >&2
  exit 1
fi

sed -i.bak "s/${OLD_CONDITION}/${NEW_CONDITION}/" "$TARGET_FILE"
rm -f "${TARGET_FILE}.bak"

git add "$TARGET_FILE"
git commit -q -m "$COMMIT_MESSAGE"

SHA=$(git rev-parse --short HEAD)
echo "Demo change committed as ${SHA}."
echo "Select it in Impact Analysis — it appears in the change list automatically,"
echo "which reads git log rather than a static fixture."
