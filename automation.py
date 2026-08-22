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
import shutil
import subprocess
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent
INVENTORY = ROOT / "data" / "playwright" / "automation_inventory.json"
GENERATED = ROOT / "tests" / "generated"

MAX_SURFACES = 3
MAX_SELECTORS = 24
MAX_COMPONENT_CHARS = 9000
# Milliseconds between actions when someone is WATCHING. Playwright drives a
# browser faster than a person can follow -- a full spec is over in a blink
# and the audience sees a flash, not a walkthrough. 600ms is about the pace
# of a person using the app deliberately.
WATCH_SLOW_MO = 600
RUN_TIMEOUT = 300          # the suite's own per-test timeout is 20s
WEB_URL = "http://localhost:5173"
APP_DB = ROOT / "app" / "meridian-app.db"
FIXTURE_TABLES = ("facilities", "borrowers", "covenants", "applications")
MAX_FIXTURE_ROWS = 5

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


def surfaces_for(ev: dict, record: dict, data=None) -> dict:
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

    # THE INVENTORY UNDER-REPORTS. It lists the selectors each existing asset
    # HAPPENS to drive, which is a subset of what the components declare --
    # seven against fifteen on the covenant surface. Everything absent from
    # that list becomes a test.fixme(), so a thin list does not make the spec
    # wrong, it makes it empty. declares_selector is the authoritative set:
    # it comes from parsing the components themselves.
    if data is not None:
        wanted_objects = set(page_objects)
        for record in getattr(data, "code_nodes", []) or []:
            node = record["id"] if isinstance(record, dict) else record
            if node.rsplit("#", 1)[-1] not in wanted_objects:
                continue
            for other, edge, _direction in data.neighbours(node, rel="declares_selector",
                                                           direction="out"):
                selectors.append(other.replace("selector:", ""))

    # THE PLATFORM HAS THE UI SOURCE. WITHOUT IT THIS WAS GUESSWORK.
    #
    # Working from a selector list alone, the generator could tell that a case
    # was not expressible but never why, so twelve cases produced ten
    # test.fixme("no selector exposes it") -- true, unhelpful, and easily read
    # as the platform being unable to do its job.
    #
    # The components say far more than their selector list. CovenantGrid
    # renders exactly six columns and one input, for RESULTS; there is no
    # operator field, no threshold field and no save-covenant button anywhere,
    # because no covenant DEFINITION form exists. That is not a missing
    # selector, it is a missing feature, and only the source distinguishes the
    # two. It also lets the model target elements that have no data-t at all
    # via getByRole/getByText, which the selector list cannot express.
    components = []
    spent = 0
    if data is not None:
        for record in getattr(data, "code_nodes", []) or []:
            symbol = record.get("symbol") or record["id"].rsplit("#", 1)[-1]
            if symbol not in set(page_objects) or spent >= MAX_COMPONENT_CHARS:
                continue
            file = ROOT / (record.get("path") or "")
            if not file.is_file():
                continue
            body = file.read_text(encoding="utf-8", errors="replace")
            body = body[:MAX_COMPONENT_CHARS - spent]
            spent += len(body)
            components.append({"path": record.get("path"), "symbol": symbol,
                               "source": body})

    return {"routes": sorted(set(routes)), "selectors": sorted(set(selectors))[:MAX_SELECTORS],
            "page_objects": sorted(set(page_objects)), "matched": [a["id"] for a in best],
            "exemplar": exemplar, "exemplar_path": path, "components": components}


def seeded_fixtures() -> str:
    """The ids that actually exist in the running app.

    THE FIRST REAL RUN FAILED ON THIS. The design step is asked for concrete
    input values and duly produced Facility{id:'FAC-1001'} -- a plausible id
    that exists nowhere. The generated spec navigated to /facilities/FAC-1001/
    covenants, the page rendered no grid, and all three tests failed on a
    selector that is perfectly real. Seeded ids are F-1, B-001, COV-1.

    The exemplar already showed the convention and was not enough: a rule in
    the prompt loses to a concrete value in the case data. So the real rows go
    in, and the rule points at them.
    """
    if not APP_DB.is_file():
        return "the application database is not present; use ids from the exemplar"
    import sqlite3
    lines = []
    try:
        conn = sqlite3.connect(f"file:{APP_DB}?mode=ro", uri=True)
        conn.row_factory = sqlite3.Row
        for table in FIXTURE_TABLES:
            try:
                rows = conn.execute(
                    f"select * from {table} limit {MAX_FIXTURE_ROWS}").fetchall()
            except sqlite3.Error:
                continue
            for row in rows:
                data = dict(row)
                keep = {k: v for k, v in list(data.items())[:6] if v is not None}
                lines.append(f"  {table}: {keep}")
    except sqlite3.Error as exc:
        return f"could not read the application database ({exc})"
    finally:
        try:
            conn.close()
        except Exception:
            pass
    return "\n".join(lines) or "no seeded rows found"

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

THE REAL SEEDED DATA. These rows exist in the running application right now.
Every id you navigate to or assert on MUST come from here.
{fixtures}

THE COMPONENT SOURCE that renders this surface. This is the ground truth for
what the page does and does not contain -- read it before deciding anything is
unreachable.
{components}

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
- Prefer a data-t selector. Where the component renders something with NO
  data-t, use getByRole/getByText/getByLabel against what the source actually
  renders -- the selector list is not the limit of what is reachable, the
  component source is.
- Before writing test.fixme(), decide from the SOURCE which case you are in,
  and say which in the reason:
    NOT BUILT     - the component renders no such control at all, so the
                    behaviour is unimplemented in the UI. Say what is absent.
    NOT REACHABLE - it is rendered but cannot be driven or asserted from here
                    (needs a state no seeded row has, or another surface).
  "no selector exposes it" is not an acceptable reason on its own.
- Every locator must use a selector from the list. If a case cannot be expressed
  with them, still write the test and mark the unreachable assertion with
  test.fixme() rather than inventing a selector.
- test.fixme() MUST be the FIRST statement in the test body when a case
  cannot be fully expressed. Placed after an assertion it never runs: the
  assertion fails first and the test reports as FAILED rather than skipped.
- Read the seeded rows for RELATIONSHIPS, not just ids. A covenant belongs to
  one facility; a facility with no covenant row renders no covenant grid, so
  asserting the grid is visible there fails for a reason that has nothing to
  do with the criterion under test. Pick the facility that carries the data
  the case needs.
- The ids in the case `data` above describe the SCENARIO and are illustrative.
  They are NOT real. Navigate and assert using ids from THE REAL SEEDED DATA;
  where a case needs a state no seeded row has, set that state up through the
  UI first, or mark it test.fixme() with the reason.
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
        exemplar_path=surface["exemplar_path"] or "n/a",
        fixtures=seeded_fixtures(),
        components="\n\n".join(
            f"--- {c['path']} ---\n{c['source']}" for c in surface.get("components", []))
            or "no component source resolved for this surface")

    raw = client.generate(prompt, num_predict=max_tokens, timeout=600.0)
    if raw is None:
        return {"error": f"no completion ({client.last_error})"}

    source = raw.strip()
    if source.startswith("```"):                    # strip a fence if one appears
        source = re.sub(r"^```[a-z]*\n", "", source)
        source = re.sub(r"\n```\s*$", "", source)

    # THE EXEMPLAR'S HEADER IS A LIE ON THIS FILE. Every spec in tests/ opens
    # with "GENERATED by scripts/emit-specs.ts ... re-run `pnpm emit:specs`",
    # and the model copies it faithfully, because it was told to match the
    # house style. On a spec built from accepted test cases that header claims
    # the wrong provenance and points the next reader at a command that would
    # not reproduce this file -- and could overwrite it. Replace it here rather
    # than hoping a prompt rule holds.
    source = re.sub(r"^/\*\*.*?\*/\s*", "", source, count=1, flags=re.DOTALL)
    head = [
        "/**",
        f" * GENERATED by the Coverage Fix flow from accepted test cases for {ev['story']}.",
        " * NOT produced by scripts/emit-specs.ts, and not in the automation inventory.",
        " *",
    ]
    for case in cases:
        head.append(f" *   {case.get('id')}  [{case.get('type')}] {case.get('title')}")
    head.append(" *")
    head.append(f" * surface {', '.join(surface['routes']) or 'unmatched'}")
    if surface["exemplar_path"]:
        head.append(f" * styled on {surface['exemplar_path']}")
    head.append(" */")
    source = "\n".join(head) + "\n" + source

    # TELL THE CALLER UP FRONT WHAT WILL NOT RUN. Discovering after execution
    # that ten of twelve cases skipped reads as a broken feature; knowing
    # before you press Run that the surface exposes no validation error and no
    # audit entry reads as the finding it actually is.
    return {"source": source, "surface": surface, "prompt_chars": len(prompt),
            "will_skip": skip_reasons(source)}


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


def _runner() -> list[str] | None:
    """The command that runs Playwright, resolved for this machine.

    ON WINDOWS npx IS npx.cmd. subprocess with shell=False does not apply
    PATHEXT, so a bare "npx" raises FileNotFoundError even though it works
    in every terminal -- which is exactly how the first real run failed.
    shutil.which does apply PATHEXT, and the locally installed CLI is
    preferred over npx anyway: it cannot pause to install anything.
    """
    local = ROOT / "node_modules" / "@playwright" / "test" / "cli.js"
    node = shutil.which("node")
    if local.is_file() and node:
        return [node, str(local)]
    for name in ("playwright", "npx"):
        found = shutil.which(name)
        if found:
            return [found] + (["playwright"] if name == "npx" else [])
    return None

def _with_artifacts(source: str, slow_mo: int = 0) -> str:
    """Insert test.use(...) after the last import so artifacts are captured."""
    opts = ["screenshot: 'only-on-failure'", "trace: 'retain-on-failure'",
            "video: 'off'"]
    if slow_mo:
        opts.append("launchOptions: { slowMo: %d }" % slow_mo)
    setting = "test.use({ " + ", ".join(opts) + " });"
    lines = source.splitlines()
    last = max((i for i, l in enumerate(lines)
                if l.startswith("import ") or l.startswith("const ")
                and " require(" in l), default=-1)
    if last < 0:
        return setting + "\n\n" + source
    lines.insert(last + 1, "")
    lines.insert(last + 2, setting)
    return "\n".join(lines)

def run(story: str, source: str, timeout: int = RUN_TIMEOUT,
        watch: bool = False) -> dict:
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
    # ARTIFACTS ARE TURNED ON IN THE FILE, NOT ON THE COMMAND LINE. The
    # suite config sets screenshot and trace to "off" deliberately --
    # verify:health asserts each asset's real runtime outcome and artifacts
    # would only slow it -- so this must not change globally. Playwright
    # 1.62 has --trace but no --screenshot flag, and passing one fails the
    # whole run with "unknown option". test.use() is version-proof and
    # scoped to exactly this file.
    #
    # It earns its place on failure: "expected visible, received not found"
    # does not tell you whether the page 404'd, the login bounced, or the
    # element simply has another name. The screenshot does.
    if "test.use(" not in source:
        source = _with_artifacts(source, WATCH_SLOW_MO if watch else 0)
    spec.write_text(source, encoding="utf-8")
    relative = spec.relative_to(ROOT).as_posix()

    runner = _runner()
    if runner is None:
        return {"error": "could not find a Playwright CLI or node on PATH",
                "spec_path": relative}

    # WATCHING MEANS A REAL WINDOW. --headed opens the browser Playwright is
    # driving, and workers=1 keeps it to one window stepping through in order
    # rather than four racing each other across the screen. It closes itself
    # when the run ends, and the report is the same either way.
    args = ["test", relative, "--reporter=json", "--output=test-results/generated"]
    if watch:
        args += ["--headed", "--workers=1"]

    started = time.time()
    try:
        proc = subprocess.run(
            runner + args,
            cwd=ROOT, capture_output=True, text=True, timeout=timeout, shell=False)
    except subprocess.TimeoutExpired:
        return {"error": f"the run exceeded {timeout}s", "spec_path": relative}
    except FileNotFoundError:
        return {"error": f"could not execute {runner[0]}", "spec_path": relative}

    elapsed = round(time.time() - started, 1)
    report = _parse(proc.stdout, source)
    if report is None:
        return {"error": "Playwright produced no JSON report",
                "spec_path": relative, "elapsed_s": elapsed,
                "stderr": (proc.stderr or "")[-1500:],
                "stdout": (proc.stdout or "")[-1500:]}
    return {**report, "spec_path": relative, "elapsed_s": elapsed, "watched": watch,
            "exit_code": proc.returncode}


_ANSI = re.compile(r"\x1b\[[0-9;]*m")


def _clean(text: str | None) -> str:
    """Playwright colours its errors; the codes render as literal noise."""
    return _ANSI.sub("", text or "").strip()

def skip_reasons(source: str) -> dict[str, str]:
    """Why each skipped test was skipped.

    A run that reports ten skips and no reason looks like a broken feature.
    It is the opposite: the generator is forbidden from inventing selectors,
    so it marks what the surface does not expose and says why. That sentence
    is the finding -- ten cases cannot be automated against this UI because it
    exposes no validation error, no audit entry and no frequency field -- and
    it is worth more than the two that pass. Playwright's JSON report does not
    carry it, so it is read back out of the spec.
    """
    reasons: dict[str, str] = {}
    blocks = re.split(r"\btest\(", source)
    for block in blocks[1:]:
        title = re.match(r"\s*['\"`](.+?)['\"`]", block, re.S)
        fixme = re.search(r"test\.fixme\([^,)]*,\s*['\"`](.+?)['\"`]", block, re.S)
        if title and fixme:
            reasons[title.group(1).strip()] = " ".join(fixme.group(1).split())
    return reasons

def _parse(stdout: str, source: str = "") -> dict | None:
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
                error = result.get("error") or {}
                # WHAT ACTUALLY FAILED, not just that something did. The
                # message names the expectation, the snippet shows the line,
                # the call log shows what Playwright waited for, and the
                # screenshot shows the page as it was at that moment.
                attachments = []
                for item in result.get("attachments") or []:
                    path = item.get("path") or ""
                    if not path:
                        continue
                    try:
                        rel = Path(path).resolve().relative_to(ROOT).as_posix()
                    except ValueError:
                        continue
                    attachments.append({"name": item.get("name"),
                                        "type": item.get("contentType"),
                                        "url": "/" + rel})
                steps = [s.get("title") for s in (result.get("steps") or [])
                         if s.get("error")]
                tests.append({
                    "title": spec.get("title"),
                    "status": result.get("status", test.get("status", "unknown")),
                    "duration_ms": result.get("duration"),
                    "error": _clean(error.get("message"))[:1200],
                    "snippet": _clean(error.get("snippet"))[:900],
                    "stack": _clean(error.get("stack"))[:900],
                    "failed_steps": steps[:4],
                    "attachments": attachments,
                    "skip_reason": "",
                    "stdout": _clean("".join(
                        x.get("text", "") for x in (result.get("stdout") or [])
                        if isinstance(x, dict)))[:600],
                })
        for child in suite.get("suites") or []:
            walk(child)

    for suite in data.get("suites") or []:
        walk(suite)

    # SKIPPED IS NOT FAILED. The generator is told to mark an assertion
    # test.fixme() rather than invent a selector for it, so a well-behaved
    # spec routinely skips. Counting those as failures reported "1/3 passed,
    # 2 failed" for a run where nothing failed at all, which reads as a broken
    # feature rather than a surface that does not expose an error message.
    why = skip_reasons(source)
    for row in tests:
        if row["status"] == "skipped":
            row["skip_reason"] = why.get((row["title"] or "").strip(), "")

    passed = sum(1 for t in tests if t["status"] == "passed")
    skipped = sum(1 for t in tests if t["status"] in ("skipped", "interrupted"))
    return {"tests": tests, "passed": passed, "skipped": skipped,
            "failed": len(tests) - passed - skipped, "total": len(tests)}
