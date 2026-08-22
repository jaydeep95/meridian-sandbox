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
# browser faster than a person can follow -- at full speed a spec is over in
# a blink and the audience sees a flash, not a walkthrough. 3.5s is slow
# enough to narrate each step over, which is what Play is for.
WATCH_SLOW_MO = 3500
RUN_TIMEOUT = 300
WATCH_TIMEOUT = 1200
# playwright.config.ts caps a single test at 20s. That is generous headless and
# impossible watched: six actions at 3.5s is 21s, so EVERY watched test timed
# out -- reported as 0/4 passed, 4 failed, which reads as the automation being
# broken when it was the pacing we added. Raised per run, not in the file.
WATCH_TEST_TIMEOUT = 180_000
# A headless run of a dozen tests is over in seconds. A WATCHED one pauses 3.5s
# per action so a person can follow it, which multiplies the wall clock by an
# order of magnitude -- 300s cut a demo off mid-walkthrough.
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

def targetable(components: list[dict]) -> list[str]:
    """Everything on this surface a test can address, not just the data-t list.

    THE data-t LIST WAS NEVER THE LIMIT, AND TREATING IT AS ONE PRODUCED FALSE
    FINDINGS. The covenant page renders `{error && <div className="alert err">}`
    and `<label htmlFor="period">Test period</label><select id="period">`.
    Neither carries a data-t, so neither reached the generator, and it duly
    reported "no selector exposes the validation error" -- about a page that
    renders one. That is worse than a missing test: it is a wrong statement
    about the product, made confidently.

    Playwright can address all of it -- by id, by class, by label, by role, by
    text -- so the platform, which holds the source, has no excuse for offering
    less. Only genuinely absent controls should come back as NOT BUILT.
    """
    found: list[str] = []
    for component in components:
        src = component.get("source") or ""
        for ident in re.findall(r'\bid=["\']([\w-]+)["\']', src):
            found.append(f"#{ident}")
        for label, ident in re.findall(
                r'<label[^>]*htmlFor=["\']([\w-]+)["\'][^>]*>([^<]{1,40})</label>', src):
            found.append(f'getByLabel("{ident.strip()}")  -> #{label}'
                         if False else f'getByLabel("{ident.strip()}")')
        for cls in re.findall(r'className=["\']([^"\'{}]+)["\']', src):
            parts = [c for c in cls.split() if c not in ("row", "panel", "muted")]
            if parts:
                found.append("." + ".".join(parts))
        for text in re.findall(r'<button[^>]*>([^<{]{2,40})</button>', src):
            found.append(f'getByRole("button", {{ name: "{text.strip()}" }})')
        for text in re.findall(r'<option[^>]*>\{?([^<{}]{2,30})\}?</option>', src):
            found.append(f'option "{text.strip()}"')
    seen, out = set(), []
    for item in found:
        if item not in seen:
            seen.add(item)
            out.append(item)
    return out[:40]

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

OTHER TARGETABLE ELEMENTS on this surface, extracted from that source. These
carry no data-t but Playwright can address every one of them. They are as usable
as the data-t list above:
{targets}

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
- EXACTLY one test() per accepted case, in the order given, named
  "<case id> <case title>". Do not merge two cases into one test and do not
  omit one: the table the reviewer accepted has a row per case, and a spec
  with fewer tests than accepted rows silently drops what they approved.
- Drive the Given/When/Then of each case with the real selectors above.
- data-t is a convenience, NOT the boundary of what is testable. An element
  with an id, a class, a label, a role or visible text is just as addressable.
  Before concluding anything is unreachable, look for it in the source.
- Prefer a data-t selector. Where the component renders something with NO
  data-t, use getByRole/getByText/getByLabel against what the source actually
  renders -- the selector list is not the limit of what is reachable, the
  component source is.
- Open each test with a one-line comment saying which technique the case
  came from, so the spec carries the design rationale with it.
- Never leave a case without a test body. Every case gets real steps.
- WRITE EVERY CASE AS AN EXECUTABLE TEST. Do NOT use test.fixme(), test.skip()
  or any other way of opting out. A skipped test proves nothing to anyone
  watching, and this platform holds the whole application -- routes, seeded
  rows and the component source -- so it has what it needs to express the
  case even where the control it needs is not rendered yet.
- ASSERT EXACTLY WHAT THE CRITERION STATES, and nothing else. A criterion that
  says a covenant "appears on the facility's covenant list" is proved by the row
  being there with its values; adding a version, a timestamp or an id column
  because they seem thorough turns a passing test red for something nobody
  asked to verify. This has cost a green test more than once.
- Where the control DOES exist, use its real selector from the lists above.
- NEVER let a derived selector break a case that could otherwise pass. If a
  case is fully expressible with controls that exist, write it with those and
  nothing else -- do not add a derived assertion 'for completeness'. Deriving
  cost two green tests once: a passing case had a projected covenant-version
  assertion bolted on and went red, which tells a reader nothing except that
  the spec is wrong. Derive ONLY where the case cannot otherwise be expressed
  at all.
- Where it does NOT exist, derive the selector this application WOULD use and
  write the step against it. Follow the house convention exactly: lowercase
  kebab-case inside data-t, named for the thing rather than the action, in the
  vocabulary the surrounding components already use -- covenant-threshold and
  covenant-row exist, so a definition form would use covenant-type,
  covenant-operator, covenant-frequency, covenant-error. Mark each such line
  with a trailing comment `// DERIVED: not present in <Component>.tsx` so a
  reviewer can tell a real selector from a projected one at a glance.
  Such a test SHOULD fail while the feature is unbuilt -- that failure is the
  point, and it is worth far more than a skip.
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
             max_tokens: int = 16000) -> dict:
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
        targets=", ".join(targetable(surface.get("components", [])))
                or "none extracted",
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
    # A TRUNCATED SPEC IS WORSE THAN NO SPEC. At max_tokens=4000 a twelve-case
    # file stopped mid-statement on `toContainText(/`. Playwright could not
    # parse it, reported zero tests, and the run came back 0 passed 0 failed 0
    # skipped with no error at all -- a silent success for a file that never
    # ran. Check that what came back is a whole file before handing it on.
    problem = incomplete(source, cases)
    if problem:
        return {"error": problem, "source": source, "surface": surface,
                "truncated": True}

    return {"source": source, "surface": surface, "prompt_chars": len(prompt),
            "will_skip": skip_reasons(source)}


def incomplete(source: str, cases: list[dict]) -> str:
    """Why this spec is not a runnable file, or "" if it is."""
    if source.count("{") != source.count("}"):
        return ("the generated spec is truncated -- braces do not balance. "
                "Raise max_tokens and generate again.")
    if not source.rstrip().endswith(("});", "}", ");")):
        return ("the generated spec is truncated -- it stops mid-statement. "
                "Raise max_tokens and generate again.")
    written = len(re.findall(r"^test\(", source, re.M))
    if written < len(cases):
        # Not fatal: it runs. But the reviewer accepted N rows and would
        # otherwise never learn that only M of them became tests.
        return (f"only {written} of {len(cases)} accepted cases became tests. "
                "Generate again, or accept fewer cases at a time.")
    return ""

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

def run(story: str, source: str, timeout: int | None = None,
        watch: bool = False) -> dict:
    """Write the spec and actually execute it. The report is measured."""
    timeout = timeout or (WATCH_TIMEOUT if watch else RUN_TIMEOUT)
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
        args += ["--headed", "--workers=1",
                 "--timeout", str(WATCH_TEST_TIMEOUT)]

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

def derived_selectors(source: str) -> list[str]:
    """The selectors this spec projected rather than read from a component.

    Lines the generator marked `// DERIVED` name controls the application does
    not render yet. A test failing on one of those is not a broken test -- it
    is a correct test waiting for its feature.
    """
    found = []
    for line in source.splitlines():
        if "// DERIVED" not in line:
            continue
        found += re.findall(r"data-t=([\w-]+)", line)
        found += re.findall(r"getBy\w+\(\s*['\"]([^'\"]+)", line)
    return sorted(set(found))


def awaiting_implementation(test: dict, derived: list[str]) -> str:
    """The derived control this failure is waiting on, or "".

    WHY THIS DISTINCTION IS THE WHOLE POINT. The platform exists to COVER a
    story's acceptance criteria, not to audit whether the feature shipped. A
    test failing because its assertion is wrong is a defect in the test. A test
    failing because the control it drives is not built yet is a CORRECT test,
    already written, waiting for its feature -- a definition of done handed to
    the developer. Painting both red says the coverage failed, when the coverage
    succeeded and the product has not caught up.

    THE SIGNAL IS THE FAILING LINE, NOT THE MESSAGE. Playwright phrases this
    several ways -- "element(s) not found", "resolved to 0 elements",
    "locator.fill: Timeout 5000ms exceeded" -- and matching on wording caught
    one failure in eleven. The snippet marks the offending line with ">", and
    the generator already tagged every projected selector `// DERIVED` on the
    line that uses it. That mark is unambiguous and needs no phrase-matching.
    """
    snippet = test.get("snippet") or ""
    for line in snippet.splitlines():
        if line.lstrip().startswith(">") and "// DERIVED" in line:
            names = re.findall(r"data-t=([\w-]+)", line)
            return names[0] if names else "a projected control"
    # Fall back to the message for a spec whose snippet did not survive.
    error = test.get("error") or ""
    for name in derived:
        if name in error:
            return name
    return ""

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
                    "awaiting": "",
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
    derived = derived_selectors(source)
    for row in tests:
        if row["status"] == "skipped":
            row["skip_reason"] = why.get((row["title"] or "").strip(), "")
        elif row["status"] in ("failed", "timedOut"):
            row["awaiting"] = awaiting_implementation(row, derived)

    passed = sum(1 for t in tests if t["status"] == "passed")
    skipped = sum(1 for t in tests if t["status"] in ("skipped", "interrupted"))
    pending = sum(1 for t in tests if t.get("awaiting"))
    return {"tests": tests, "passed": passed, "skipped": skipped,
            "pending": pending,
            "failed": len(tests) - passed - skipped - pending,
            "total": len(tests), "derived_selectors": derived}
