"""Saved test reports.

WHY THESE ARE KEPT. A live run depends on the Vite dev server, the API on :3001,
a database in a particular state and a network that behaves. In a demo any one
of those can be down at the wrong moment, and the honest failure message is not
the thing you want on screen in front of a client. Every run is written here, so
a previous green run can be opened instead.

Nothing is synthesised. A saved report is the real JSON of a run that actually
happened, with its own timestamp, and the UI labels it as saved rather than
letting it pass for something just executed.
"""
from __future__ import annotations

import json
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
STORE = ROOT / "runs" / "reports"
INDEX = STORE / "index.json"
MAX_KEPT = 200


def _index() -> list[dict]:
    if not INDEX.is_file():
        return []
    try:
        return json.loads(INDEX.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return []


def save(story: str, report: dict, source: str = "") -> dict:
    """Persist one run. Returns the index entry."""
    STORE.mkdir(parents=True, exist_ok=True)
    stamp = time.strftime("%Y%m%d-%H%M%S")
    slug = "".join(c if c.isalnum() or c in "-_" else "-" for c in story)[:40]
    report_id = f"{stamp}-{slug}"

    payload = {**report, "id": report_id, "story": story, "source": source,
               "saved_at": time.strftime("%Y-%m-%d %H:%M:%S")}
    (STORE / f"{report_id}.json").write_text(
        json.dumps(payload, indent=1, default=str), encoding="utf-8")

    entry = {"id": report_id, "story": story, "saved_at": payload["saved_at"],
             "passed": report.get("passed", 0), "failed": report.get("failed", 0),
             "skipped": report.get("skipped", 0), "total": report.get("total", 0),
             # Without this the list card fell back to "N/M passed" while the
             # detail beside it read "N/M verified, K awaiting build" -- the same
             # run described two different ways on one screen.
             "pending": report.get("pending", 0),
             "elapsed_s": report.get("elapsed_s"),
             "spec_path": report.get("spec_path", ""),
             "error": report.get("error")}
    index = [entry] + [row for row in _index() if row["id"] != report_id]

    # Old runs are pruned by count, not by age: a demo rehearsed the night before
    # must still be openable the next morning however many runs happened since.
    for stale in index[MAX_KEPT:]:
        (STORE / f"{stale['id']}.json").unlink(missing_ok=True)
    index = index[:MAX_KEPT]

    INDEX.write_text(json.dumps(index, indent=1), encoding="utf-8")
    return entry


def listing() -> list[dict]:
    return _index()


def load(report_id: str) -> dict | None:
    # The id becomes a filename, so a path separator in it would escape the
    # store. Reject anything that is not a plain name.
    if "/" in report_id or "\\" in report_id or ".." in report_id:
        return None
    path = STORE / f"{report_id}.json"
    if not path.is_file():
        return None
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        return None
