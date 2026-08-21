"""Step 4 of the Fix flow: turn accepted manual cases into a Playwright spec,
then actually run it.

GROUNDED, NOT INVENTED. A spec written from the manual steps alone reads
convincingly and fails immediately, because every selector in it is a guess. The
estate already knows better: data/playwright/automation_inventory.json carries
the real routes, data-t selectors and page objects for each surface, and 94
existing specs establish the house style. Both go into the prompt, so the
generated spec uses selectors that exist and looks like the ones beside it.

EXECUTION IS REAL. `npx playwright test` runs the generated file and the report
is parsed from Playwright's own JSON output -- pass, fail, duration and error
text are measured, not narrated. That means it can fail, and a failure is the
honest answer: the config's baseURL is http://localhost:5173 with no webServer
block, so the Vite dev server and the API on :3001 must already be running.
Nothing here starts them, and nothing here pretends a run happened that did not.
"""
from __future__ import annotations

import json
import re
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
INVENTORY = ROOT / "data" / "playwright" / "automation_inventory.json"
GENERATED = ROOT / "tests" / "generated"

MAX_SURFACES = 3
MAX_SELECTORS = 24
RUN_TIMEOUT = 300          # the suite's own per-test timeout is 20s
WEB_URL = "http://localhost:5173"

_WORD = re.compile(r"[a-z][a-z0-9]+")
_STOP = {"the", "and", "for", "with", "that", "this", "from", "when", "then",
         "given", "must", "should", "able", "user", "users", "page", "data"}


def _tokens(text: str) -> set[str]:
    return {w for w in _WORD.findall((text or "").lower()) if w not in _STOP and len(w) > 3}


def _inventory() -> list[dict]:
    raw = json.loads(INVENTORY.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        raw = raw.get("assets") or next(iter(raw.values()))
    return raw


def surfaces_for(ev: dict, record: dict) -> dict:
    """The routes, selectors and page objects most likely to be this story's.

    Ranked by vocabulary overlap, because an uncovered story has no automation
    chain to follow -- that is what makes it uncovered.
    """
    wanted = _tokens(" ".join([
        ev.get("title", ""), record.get("description", ""), record.get("module", ""),
        " ".join(a["text"] for a in ev.get("acs", []))]))

    scored = []
    for asset in _inventory():
        surface = asset.get("surface") or {}
        text = " ".join([asset.get("title", ""), " ".join(asset.get("page_objects") or []),
                         " ".join(surface.get("routes") or [])])
        overlap = len(wanted & _tokens(text))
        if overlap:
            scored.append((overlap, asset))
    scored.sort(key=lambda pair: (-pair[0], pair[1]["id"]))
    best = [asset for _score, asset in scored[:MAX_SURFACES]]

    routes, selectors, page_objects = [], [], []
    for asset in best:
        surface = asset.get("surface") or {}
        routes += surface.get("routes") or []
        selectors += surface.get("selectors") or []
        page_objects += asset.get("page_objects") or []

    # A healthy spec is the right thing to imitate; the estate deliberately
    # contains broken and flaky ones and copying those would be a poor exemplar.
    exemplar, path = "", ""
    for asset in best + [a for a in _inventory() if a.get("health") == "healthy"]:
        candidate = ROOT / (asset.get("spec_path") or "")
        if asset.get("health") == "healthy" and candidate.is_file():
            exemplar, path = candidate.read_text(encoding="utf-8")[:2000], asset["spec_path"]
            break

    return {"routes": sorted(set(routes)), "selectors": sorted(set(selectors))[:MAX_SELECTORS],
            "page_objects": sorted(set(page_objects)), "matched": [a["id"] for a in best],
            "exemplar": exemplar, "exemplar_path": path}


PROMPT = """Write ONE Playwright spec file in TypeScript for these accepted manual
test cases. Output ONLY the file contents -- no markdown fence, no commentary.

STORY {story} -- {title}

ACCEPTED CASES (one `test(...)` block each, in this order):
{cases}

THE REAL SURFACE. These routes and selectors exist in the application. Use them.
Do NOT invent a selector.
routes:       {routes}
selectors:    {selectors}
page objects: {page_objects}

HOUSE STYLE -- an existing spec from this repository ({exemplar_path}).
Match its imports, its login fixture, and its assertion style:
```
{exemplar}
```

RULES
- import {{ test, expect }} from '@playwright/test' and the login fixture the
  exemplar uses, with the same relative path depth as a file in tests/generated/.
- One test() per accepted case, named "<case id> <case title>".
- Drive the Given/When/Then of each case with the real selectors above.
- Every locator must use a selector from the list. If a case cannot be expressed
  with them, still write the test and mark the unreachable assertion with
  test.fixme() rather than inventing a selector.
- No comments explaining what Playwright is.
"""


def generate(client, ev: dict, cases: list[dict], surface: dict,
             max_tokens: int = 4000) -> dict:
    """One call. Returns the spec source, or an error."""
    listing = "\n".join(
        f'- {c.get("id")} [{c.get("type")}] {c.get("title")}\n'
        f'    data: {c.get("data")}\n'
        f'    steps: {" | ".join(c.get("steps") or [])}'
        for c in cases)

    prompt = PROMPT.format(
        story=ev["story"], title=ev["title"], cases=listing,
        routes=", ".join(surface["routes"]) or "none matched",
        selectors=", ".join(surface["selectors"]) or "none matched",
        page_objects=", ".join(surface["page_objects"]) or "none matched",
        exemplar=surface["exemplar"] or "(no exemplar found)",
        exemplar_path=surface["exemplar_path"] or "n/a")

    raw = client.generate(prompt, num_predict=max_tokens, timeout=600.0)
    if raw is None:
        return {"error": f"no completion ({client.last_error})"}

    source = raw.strip()
    if source.startswith("```"):                    # strip a fence if one appears
        source = re.sub(r"^```[a-z]*\n", "", source)
        source = re.sub(r"\n```\s*$", "", source)
    return {"source": source, "surface": surface, "prompt_chars": len(prompt)}


def app_is_up(url: str = WEB_URL, timeout: float = 2.0) -> bool:
    """Playwright's baseURL has no webServer block, so nothing starts the app."""
    import urllib.error
    import urllib.request
    try:
        with urllib.request.urlopen(url, timeout=timeout) as response:
            return response.status < 500
    except urllib.error.HTTPError:
        return True                                  # answering at all is enough
    except Exception:
        return False


def run(story: str, source: str, timeout: int = RUN_TIMEOUT) -> dict:
    """Write the spec and actually execute it. The report is measured."""
    if not app_is_up():
        return {"error": f"the Meridian app is not answering on {WEB_URL}. "
                         "Playwright's baseURL points there and the config has no "
                         "webServer block, so nothing starts it. Run `npm start` "
                         "(:3001) and `npm run web` (:5173), then Play again.",
                "app_down": True}

    GENERATED.mkdir(parents=True, exist_ok=True)
    slug = re.sub(r"[^A-Za-z0-9_-]", "-", story).strip("-").lower()
    spec = GENERATED / f"{slug}.spec.ts"
    spec.write_text(source, encoding="utf-8")
    relative = spec.relative_to(ROOT).as_posix()

    started = time.time()
    try:
        proc = subprocess.run(
            ["npx", "playwright", "test", relative, "--reporter=json"],
            cwd=ROOT, capture_output=True, text=True, timeout=timeout, shell=False)
    except subprocess.TimeoutExpired:
        return {"error": f"the run exceeded {timeout}s", "spec_path": relative}
    except FileNotFoundError:
        return {"error": "npx was not found on PATH -- Node is required to run specs",
                "spec_path": relative}

    elapsed = round(time.time() - started, 1)
    report = _parse(proc.stdout)
    if report is None:
        return {"error": "Playwright produced no JSON report",
                "spec_path": relative, "elapsed_s": elapsed,
                "stderr": (proc.stderr or "")[-1500:],
                "stdout": (proc.stdout or "")[-1500:]}
    return {**report, "spec_path": relative, "elapsed_s": elapsed,
            "exit_code": proc.returncode}


def _parse(stdout: str) -> dict | None:
    """Playwright prints its JSON report to stdout; other output can precede it."""
    start = stdout.find("{")
    while start != -1:
        try:
            data = json.loads(stdout[start:])
            break
        except json.JSONDecodeError:
            start = stdout.find("{", start + 1)
    else:
        return None
    if start == -1:
        return None

    tests = []
    def walk(suite):
        for spec in suite.get("specs") or []:
            for test in spec.get("tests") or []:
                result = (test.get("results") or [{}])[-1]
                tests.append({
                    "title": spec.get("title"),
                    "status": result.get("status", test.get("status", "unknown")),
                    "duration_ms": result.get("duration"),
                    "error": ((result.get("error") or {}).get("message") or "")[:800],
                })
        for child in suite.get("suites") or []:
            walk(child)

    for suite in data.get("suites") or []:
        walk(suite)

    passed = sum(1 for t in tests if t["status"] == "passed")
    return {"tests": tests, "passed": passed, "failed": len(tests) - passed,
            "total": len(tests)}
