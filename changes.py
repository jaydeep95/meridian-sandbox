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
MAX_CHANGES = 40

# THE SYSTEM UNDER TEST, not the tool looking at it. Everything under src/ is
# the Meridian application; everything else in this repository -- web/, the
# Python services, docs, scripts -- is QCF itself. A commit that changes only
# QCF has no code node to seed from and cannot be analysed, so listing it puts
# rows in front of a QA Lead that do nothing when clicked.
MERIDIAN_ROOT = "src/"
MAX_DIFF_FILES = 6      # a commit touching more than this is summarised, not shown
MAX_HUNK_LINES = 60     # per file, so one reformatting commit cannot flood the panel

# The id used for edits that are in the working tree but not committed. Real
# commits are 7-char hex, so this can never collide with one.
WORKING = "working"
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


def _parse_patch(raw: str) -> list[dict]:
    """A unified diff, split into per-file before/after line lists.

    Kept structural rather than pre-rendered: the panel decides how to show a
    change, and a caller that wants only the changed lines can take `before`
    and `after` without re-parsing text.
    """
    files: list[dict] = []
    cur: dict | None = None
    hunk: dict | None = None

    for line in raw.splitlines():
        if line.startswith("diff --git "):
            cur = {"path": line.split(" b/")[-1].strip(), "hunks": [], "truncated": False}
            files.append(cur)
            hunk = None
            continue
        if cur is None:
            continue
        if line.startswith("@@"):
            # "@@ -10,7 +10,7 @@ trailing context" -- keep the whole marker
            hunk = {"header": line.split("@@")[1].strip(), "before": [], "after": [], "context": []}
            cur["hunks"].append(hunk)
            continue
        if hunk is None or line.startswith(("--- ", "+++ ", "index ", "new file", "deleted file",
                                            "similarity ", "rename ", "old mode", "new mode",
                                            "Binary files")):
            continue
        used = sum(len(h["before"]) + len(h["after"]) for h in cur["hunks"])
        if used >= MAX_HUNK_LINES:
            cur["truncated"] = True
            continue
        if line.startswith("-"):
            hunk["before"].append(line[1:])
        elif line.startswith("+"):
            hunk["after"].append(line[1:])
        elif line.startswith(" "):
            hunk["context"].append(line[1:])

    # a file whose hunks are all context carries no change worth showing
    return [f for f in files if any(h["before"] or h["after"] for h in f["hunks"])]


def diff(change_id: str) -> dict:
    """Before/after for one change. `WORKING` means the uncommitted tree."""
    if change_id == WORKING:
        raw = _git("diff", "--unified=3", "--no-color", "--", ".")
        label = "Uncommitted working-tree changes"
    else:
        raw = _git("show", "--format=", "--unified=3", "--no-color", change_id)
        label = ""
    files = _parse_patch(raw)
    return {
        "id": change_id,
        "label": label,
        "files": files[:MAX_DIFF_FILES],
        "more_files": max(0, len(files) - MAX_DIFF_FILES),
        # Reported rather than faked. An empty diff is a real state -- a merge
        # commit, or a working tree with nothing modified -- and saying so beats
        # showing an empty panel that looks broken.
        "empty": not files,
    }


def _working_change(by_path: dict[str, str]) -> dict | None:
    """Uncommitted edits, as a change you can analyse before committing.

    A demo where you have to commit before the map will look at your edit puts a
    git step in the middle of the story. Reading the working tree removes it:
    edit the file, reload, analyse.
    """
    status = _git("status", "--porcelain", "--", ".")
    files = []
    for line in status.splitlines():
        if len(line) < 4 or line[:2] == "??":
            continue
        path = line[3:].strip().replace("\\", "/")
        # a rename prints "old -> new"; the new path is the one that exists
        if " -> " in path:
            path = path.split(" -> ")[-1]
        files.append(path)
    if not files:
        return None

    seeds, unknown = [], []
    for path in files:
        node = by_path.get(path)
        (seeds.append(node) if node else unknown.append(path))

    return {
        "id": WORKING,
        "source": "git",
        "developer": (_git("config", "user.name").strip() or "you"),
        "when": "",
        "summary": f"Uncommitted working-tree changes ({len(files)} file"
                   f"{'' if len(files) == 1 else 's'})",
        "files": files,
        "seeds": sorted(set(seeds)),
        "unmapped_files": unknown,
        "linked": sorted(set(ARTIFACT.findall(" ".join(files)))),
        "uncommitted": True,
    }


def _touches_meridian(files: list[str]) -> bool:
    return any(f.startswith(MERIDIAN_ROOT) for f in files)


def recent(data=None, limit: int = MAX_CHANGES, scope: str = "meridian") -> list[dict]:
    """Recent commits, joined to the code nodes their files correspond to.

    `scope` is "meridian" (default) or "all". The default is not a filter for
    tidiness: a commit outside src/ has no seeds, so analysing it can only
    report that there was nothing to traverse from.
    """
    # THE SEPARATOR LEADS EACH RECORD, it does not trail it. With --name-only
    # git prints the formatted header and THEN the file list, so a trailing
    # separator lands before the files and attaches them to the next commit --
    # which read six commits as one, with no files on any of them.
    # AND THE BODY IS TERMINATED BY A SEPARATOR, not by a newline. %b is
    # multi-line, so splitting the block on its first newline put every line of
    # the message after the first into the file list -- a three-file commit with
    # a fifteen-line message reported eighteen changed files, and every one of
    # those lines was then checked against the code graph as a path. Ending the
    # format with a trailing FIELD makes the files simply whatever follows the
    # last separator, and a body of any shape passes through untouched.
    raw = _git("log", f"-{limit}",
               f"--pretty=format:{RECORD}%h{FIELD}%an{FIELD}%aI{FIELD}%s{FIELD}%b{FIELD}",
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
        parts = block.split(FIELD)
        if len(parts) < 4:
            continue
        sha, author, when, subject = parts[0], parts[1], parts[2], parts[3]
        body = parts[4] if len(parts) > 4 else ""
        files_blob = parts[5] if len(parts) > 5 else ""

        files = [f.strip().replace("\\", "/") for f in files_blob.splitlines() if f.strip()]
        seeds, unknown = [], []
        for path in files:
            node = by_path.get(path)
            (seeds.append(node) if node else unknown.append(path))

        if scope == "meridian" and not _touches_meridian(files):
            continue

        changes.append({
            "id": sha,
            "source": "git",
            "uncommitted": False,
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

    # Uncommitted work leads the list: it is the most recent thing that happened,
    # and during a walkthrough it is usually the edit just made on screen.
    working = _working_change(by_path)
    if working and scope == "meridian" and not _touches_meridian(working["files"]):
        working = None
    return ([working] + changes) if working else changes


def find(change_id: str, data=None) -> dict | None:
    # scope="all": a change can be selected before the list is filtered, and a
    # lookup that could not find its own id would be worse than a wide search
    for change in recent(data, scope="all"):
        if change["id"].startswith(change_id) or change_id.startswith(change["id"]):
            return change
    return None
