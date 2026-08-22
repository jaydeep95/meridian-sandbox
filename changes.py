"""Recent changes, read from git rather than a fixture.

The Impact Analysis screen opens by asking which change to analyse. That list
has to be real: a demo where the revert script runs and the change card still
shows the old commit undercuts everything after it, which is the failure the
build brief warns about in its final step. Reading git log at request time means
there is no ingested graph state to resync -- apply and revert are visible
immediately because there is nothing cached in between.

Each change is joined back to the fabric the same way the rest of the system
works: changed FILES are matched to code nodes by path, and those node ids are
what the impact traversal seeds from. A commit touching a file the graph does
not know about is still listed, with an empty seed set and a reason, rather than
being silently dropped.
"""
from __future__ import annotations

import re
import subprocess
from pathlib import Path

ROOT = Path(__file__).resolve().parent
MAX_CHANGES = 25
FIELD = "\x1f"          # unit separator: safe inside commit subjects
RECORD = "\x1e"

# Work items named in a commit subject or body. The convention is already in use
# across the estate, so a message mentioning PBI-017 links itself.
ARTIFACT = re.compile(r"\b(PBI-\d{3}|DEF-\d{3}|TC-\d{3}|PW-\d{3})\b")


def _git(*args: str) -> str:
    try:
        out = subprocess.run(["git", *args], cwd=ROOT, capture_output=True,
                             text=True, timeout=20, shell=False)
    except (OSError, subprocess.TimeoutExpired):
        return ""
    return out.stdout if out.returncode == 0 else ""


def recent(data=None, limit: int = MAX_CHANGES) -> list[dict]:
    """Recent commits, joined to the code nodes their files correspond to."""
    # THE SEPARATOR LEADS EACH RECORD, it does not trail it. With --name-only
    # git prints the formatted header and THEN the file list, so a trailing
    # separator lands before the files and attaches them to the next commit --
    # which read six commits as one, with no files on any of them.
    raw = _git("log", f"-{limit}",
               f"--pretty=format:{RECORD}%h{FIELD}%an{FIELD}%aI{FIELD}%s{FIELD}%b",
               "--name-only")
    if not raw:
        return []

    # index path -> code node id once, rather than per commit
    by_path: dict[str, str] = {}
    for node in (getattr(data, "code_nodes", []) or []):
        path = (node.get("path") or "").replace("\\", "/")
        if path:
            by_path[path] = node["id"]

    changes = []
    for block in raw.split(RECORD):
        block = block.strip("\n")
        if not block.strip():
            continue
        head, _, files_blob = block.partition("\n")
        parts = head.split(FIELD)
        if len(parts) < 4:
            continue
        sha, author, when, subject = parts[0], parts[1], parts[2], parts[3]
        body = parts[4] if len(parts) > 4 else ""

        files = [f.strip().replace("\\", "/") for f in files_blob.splitlines() if f.strip()]
        seeds, unknown = [], []
        for path in files:
            node = by_path.get(path)
            (seeds.append(node) if node else unknown.append(path))

        changes.append({
            "id": sha,
            "developer": author,
            "when": when,
            "summary": subject,
            "files": files,
            # Deterministic: these are the code nodes the traversal will seed
            # from. An empty list is reported, not hidden -- a commit touching
            # only files outside the graph cannot be analysed, and saying so is
            # better than an impact map built from nothing.
            "seeds": sorted(set(seeds)),
            "unmapped_files": unknown,
            "linked": sorted(set(ARTIFACT.findall(subject + " " + body))),
        })
    return changes


def find(change_id: str, data=None) -> dict | None:
    for change in recent(data):
        if change["id"].startswith(change_id) or change_id.startswith(change["id"]):
            return change
    return None
