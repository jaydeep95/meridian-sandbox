"""ADO work-item changes, as a second change source for Impact Analysis.

WHY THIS EXISTS. Code is not the only thing that changes. A tightened acceptance
criterion moves what "correct" means, and every test asserting the old expected
result goes stale the moment it lands -- a blast radius by any reasonable
reading, and one a QA Lead is asked about more often than a refactor. The screen
could only speak about commits, so a requirement change had nowhere to appear.

WHAT IS REAL HERE, AND WHAT IS NOT.

REAL: the changes themselves. data/history/history_log.json is the estate's own
change history -- 126 entries carrying artifact, version, release, date, actor,
before/after and a note. The requirement changes surfaced here are read straight
out of it. Nothing on this screen is invented.

NOT WIRED: the blast radius. The impact traversal seeds from CODE nodes
(engine._impact rejects anything else), so a requirement seed has no path
through it yet. Rather than fake a map, a selected ADO change says so and names
what a requirement traversal would walk. A placeholder that admits what it is
beats one that quietly renders something it did not compute.

NOT LIVE: this reads a local file. A real deployment would poll the ADO REST
API for work-item revisions; the record shape is deliberately the same, so the
connector is what changes, not the screen.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent
HISTORY = ROOT / "data" / "history" / "history_log.json"

# Requirement-level edits only. status_changed and mapping_changed are also in
# the log, but they describe process and bookkeeping rather than a change to
# what the system is supposed to do, so they are not offered as impact sources.
REQUIREMENT_EVENTS = {"ac_modified", "ac_added"}

MAX_CHANGES = 25


def _load() -> list[dict]:
    try:
        with HISTORY.open(encoding="utf-8") as fh:
            return json.load(fh)
    except (OSError, json.JSONDecodeError):
        return []


def _summarise(entry: dict) -> str:
    artifact = entry.get("artifact", "?")
    if entry.get("change_type") == "ac_added":
        added = (entry.get("after") or {}).get("added_ac") or "a new criterion"
        return f"{artifact}: acceptance criterion {added} added"
    return f"{artifact}: acceptance criteria amended (v{entry.get('version', '?')})"


def recent(limit: int = MAX_CHANGES) -> list[dict]:
    """Requirement changes, newest first, in the same shape as a git change.

    `seeds` is deliberately EMPTY. The field means "code nodes the traversal can
    start from", and a requirement change has none -- saying so is what keeps
    the placeholder honest rather than letting the map try and fail.
    """
    out = []
    for i, entry in enumerate(_load()):
        if entry.get("change_type") not in REQUIREMENT_EVENTS:
            continue
        artifact = entry.get("artifact", "")
        before = (entry.get("before") or {}).get("acceptance_criteria", "")
        after = (entry.get("after") or {}).get("acceptance_criteria") \
            or (entry.get("after") or {}).get("text", "")
        out.append({
            "id": f"ado-{artifact}-v{entry.get('version', 1)}",
            "source": "ado",
            "uncommitted": False,
            "developer": entry.get("actor", "—"),
            "when": entry.get("date", ""),
            "summary": _summarise(entry),
            "release": entry.get("release", ""),
            "change_type": entry.get("change_type"),
            "note": entry.get("note", ""),
            "artifact": artifact,
            "files": [],
            "seeds": [],
            "unmapped_files": [],
            "linked": [artifact] if artifact else [],
            "before_text": before,
            "after_text": after,
        })
        if len(out) >= limit:
            break
    out.sort(key=lambda c: c["when"], reverse=True)
    return out


def find(change_id: str) -> dict | None:
    for change in recent():
        if change["id"] == change_id:
            return change
    return None


def diff(change_id: str) -> dict:
    """Before/after for a requirement change, in the git diff's shape.

    Reusing the shape means the panel that renders a code diff renders this one
    too, rather than the screen growing a second way to show a change.
    """
    change = find(change_id)
    if not change:
        return {"id": change_id, "files": [], "more_files": 0, "empty": True}
    before, after = change["before_text"], change["after_text"]
    if not before and not after:
        return {"id": change_id, "files": [], "more_files": 0, "empty": True}
    return {
        "id": change_id,
        "label": change["summary"],
        "files": [{
            "path": f"{change['artifact']} · acceptance criteria",
            "truncated": False,
            "hunks": [{
                "header": f"v{int(change['id'].rsplit('v', 1)[1]) - 1} +v{change['id'].rsplit('v', 1)[1]}",
                "before": [before] if before else [],
                "after": [after] if after else [],
                "context": [],
            }],
        }],
        "more_files": 0,
        "empty": False,
    }


# What a requirement traversal WOULD walk. Named rather than computed, because
# the traversal does not exist yet and a number here would be a claim the
# system cannot back.
PLANNED_TRAVERSAL = [
    "the amended acceptance criterion",
    "test cases whose ac_coverage names it — now asserting a superseded result",
    "automation scripts covering those tests",
    "the UI and API surfaces those specs drive",
    "defects previously raised against the same criterion",
]
