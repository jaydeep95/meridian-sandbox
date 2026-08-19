#!/usr/bin/env python3
"""Read-only explorer for the Meridian relationship graph.

    python pbi_graph.py PBI-001
    python pbi_graph.py PBI-014 --max-depth 3
    python pbi_graph.py PBI-001 --summary-only

Loads data/fabric/metadata_relationships.json as the edge list and the node files
under data/ado, data/git and data/playwright for titles.

DELIBERATELY DOES NOT READ data/ground_truth. That directory holds the corrected
answers and is reserved for the evaluator; anything that reads it stops being a
view of what a connector can actually see. The guard below enforces it.

Everything printed here therefore reflects the SOURCE data, imperfections and all:
edges that are stale, low-confidence, or wrong are shown as the source asserts
them, flagged but not corrected.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from collections import Counter, defaultdict, deque
from pathlib import Path

DATA = Path(__file__).resolve().parent / "data"

# --- ground-truth guard ------------------------------------------------------
FORBIDDEN = DATA / "ground_truth"


def _read(*parts: str):
    """Read a JSON file, refusing anything under data/ground_truth."""
    path = DATA.joinpath(*parts)
    if FORBIDDEN in path.parents or path == FORBIDDEN:
        raise SystemExit(f"refusing to read ground truth: {path}")
    with path.open(encoding="utf-8") as handle:
        return json.load(handle)


# --- node typing -------------------------------------------------------------

API_RE = re.compile(r"^(GET|POST|PUT|DELETE|PATCH)\s+/")


def node_kind(node_id: str) -> str:
    if node_id.startswith("PBI-") and "-AC" in node_id:
        return "acceptance_criterion"
    if node_id.startswith("PBI-"):
        return "pbi"
    if node_id.startswith("TC-"):
        return "test_case"
    if node_id.startswith("PW-"):
        return "playwright"
    if node_id.startswith("DEF-"):
        return "defect"
    if node_id.startswith("code:"):
        return "code_node"
    if API_RE.match(node_id):
        return "api_surface"
    if node_id.startswith("/"):
        return "route_surface"
    return "unknown"


# Surface literals are endpoints of covers_surface edges. They are strings the
# Playwright layer drives, not records in any node file, so a missing title is
# expected rather than a dangling link.
SURFACE_KINDS = {"api_surface", "route_surface"}


# --- loading -----------------------------------------------------------------


def load_graph():
    edges = _read("fabric", "metadata_relationships.json")
    pbis = _read("ado", "pbis.json")
    tests = _read("ado", "test_cases.json")
    defects = _read("ado", "defects.json")
    code_nodes = _read("git", "code_nodes.json")
    assets = _read("playwright", "automation_inventory.json")

    titles: dict[str, str] = {}
    extra: dict[str, str] = {}

    for pbi in pbis:
        titles[pbi["id"]] = pbi["title"]
        extra[pbi["id"]] = f"{pbi['module']} | {pbi['priority']}/{pbi['business_criticality']} | v{pbi['version']}"
        # Acceptance criteria are nested inside the PBI, not a separate file.
        for ac in pbi.get("acceptance_criteria", []):
            titles[ac["id"]] = ac["text"]
            extra[ac["id"]] = ac["kind"]

    for tc in tests:
        titles[tc["id"]] = tc["title"]
        flags = ",".join(tc.get("quality_flags", [])) or "-"
        extra[tc["id"]] = f"{tc['test_type']} | {tc['automation_status']} | flags:{flags}"

    for defect in defects:
        titles[defect["id"]] = defect["title"]
        extra[defect["id"]] = f"{defect['severity']} | {defect['status']} | {defect['component']}"

    for node in code_nodes:
        titles[node["id"]] = f"{node['symbol']} ({node['path']})"
        extra[node["id"]] = f"{node['type']} | {node['module']}"

    for asset in assets:
        titles[asset["id"]] = asset["title"]
        problems = ",".join(asset.get("problems", [])) or "-"
        extra[asset["id"]] = f"health:{asset['health']} | problems:{problems}"

    return edges, titles, extra, {
        "pbis": pbis,
        "test_cases": tests,
        "defects": defects,
        "code_nodes": code_nodes,
        "playwright": assets,
    }


def print_schema(edges, sources):
    print("=" * 78)
    print("SCHEMA FOUND (confirm this matches what you expect)")
    print("=" * 78)
    print(f"\ndata/fabric/metadata_relationships.json  {len(edges)} edges")
    print(f"  edge fields: {', '.join(edges[0].keys())}")
    print(f"  rel types  : {', '.join(sorted({e['rel'] for e in edges}))}")
    print(f"  provenance : {', '.join(sorted({e['provenance'] for e in edges}))}")
    print(f"  status     : {', '.join(sorted({e['status'] for e in edges}))}")
    print(f"  confidence : {sorted({e['confidence'] for e in edges})}")

    files = [
        ("data/ado/pbis.json", "pbis"),
        ("data/ado/test_cases.json", "test_cases"),
        ("data/ado/defects.json", "defects"),
        ("data/git/code_nodes.json", "code_nodes"),
        ("data/playwright/automation_inventory.json", "playwright"),
    ]
    for label, key in files:
        records = sources[key]
        print(f"\n{label}  {len(records)} records")
        print(f"  fields: {', '.join(records[0].keys())}")

    print(
        "\nNOTE  acceptance criteria are NOT a separate file -- they are nested in\n"
        "      pbis[].acceptance_criteria, so AC titles come from there.\n"
        "NOTE  covers_surface targets are route/API strings (e.g. '/customers',\n"
        "      'POST /api/customers'), not ids in any node file. They are surface\n"
        "      literals, so having no title is expected, not a dangling link.\n"
        "NOTE  data/ground_truth is deliberately NOT read."
    )


# --- traversal ---------------------------------------------------------------


def build_adjacency(edges):
    """Undirected adjacency, keeping the edge and the direction it was asserted."""
    adjacency = defaultdict(list)
    for edge in edges:
        adjacency[edge["from"]].append((edge["to"], edge, "out"))
        adjacency[edge["to"]].append((edge["from"], edge, "in"))
    return adjacency


def bfs_closure(adjacency, root):
    """Every node reachable from root across ALL edges, both directions."""
    seen = {root}
    order = [root]
    queue = deque([root])
    while queue:
        current = queue.popleft()
        for neighbour, _edge, _direction in adjacency[current]:
            if neighbour not in seen:
                seen.add(neighbour)
                order.append(neighbour)
                queue.append(neighbour)
    return seen, order


# Relationship layering for the tree, in the order requested. Each entry is
# (relationship, allowed directions from the parent's point of view, label).
#
# Some relationships must be followed BOTH ways to reach the whole component:
# `raised_against` points defect -> PBI/TC, so from a PBI it is inbound but from a
# defect it is outbound; `regressed` points defect -> code node, which is the only
# bridge from the QA artifacts into the code graph. Following one direction only
# dead-ends the walk at the defects.
LAYERS = [
    ("has_ac", {"out"}, "acceptance criteria"),
    ("verified_by", {"out"}, "verified by"),
    ("automated_by", {"out"}, "automated by"),
    ("covers_surface", {"out"}, "covers surface"),
    ("handled_by", {"out"}, "handled by"),
    ("delegates_to", {"out"}, "delegates to"),
    ("depends_on_shared", {"out"}, "depends on shared"),
    ("calls_external", {"out"}, "calls external"),
    ("reads_writes", {"out"}, "reads/writes"),
    ("uses_rule", {"out"}, "uses rule"),
    ("renders", {"out"}, "renders"),
    ("calls", {"out"}, "calls"),
    ("raised_against", {"in", "out"}, "defects / raised against"),
    ("regressed", {"in", "out"}, "regressed"),
    ("depends_on", {"in", "out"}, "depends on"),
]

LOW_CONFIDENCE = 0.8


def edge_annotation(edge):
    """confidence / provenance / status, with flags for the things to worry about."""
    flags = []
    if edge["status"] == "stale":
        flags.append("STALE")
    if edge["confidence"] < LOW_CONFIDENCE:
        flags.append(f"LOW-CONF {edge['confidence']:.2f}")
    marker = f"  <-- {' , '.join(flags)}" if flags else ""
    return (
        f"[conf {edge['confidence']:.2f} | {edge['provenance']} | {edge['status']}]{marker}"
    )


def render_tree(root, adjacency, titles, extra, max_depth, counters, exhaustive=False):
    """Indented tree grouped by relationship. Each node is expanded once.

    By default the walk follows the semantic layering in LAYERS: a story descends
    to its ACs, tests, automation, surface, code and defects. It does NOT fan back
    up from a test to that test's other stories, which is why it renders fewer
    nodes than the raw BFS closure.

    --exhaustive follows every relationship in both directions instead, so the tree
    covers the whole connected component. It is complete but much less readable.
    """
    expanded: set[str] = set()
    layers = (
        [(rel, {"in", "out"}, human) for rel, _d, human in LAYERS] if exhaustive else LAYERS
    )
    known_rels = {rel for rel, _d, _h in LAYERS}

    def label(node_id):
        kind = node_kind(node_id)
        title = titles.get(node_id)
        if title is None:
            title = "(surface literal)" if kind in SURFACE_KINDS else "(NO TITLE FOUND)"
        title = title if len(title) <= 88 else title[:85] + "..."
        detail = extra.get(node_id)
        suffix = f"   {detail}" if detail else ""
        return f"{node_id}  {title}{suffix}"

    def walk(node_id, depth, indent):
        if max_depth is not None and depth >= max_depth:
            return
        if node_id in expanded:
            return
        expanded.add(node_id)
        counters["rendered"] += 1

        grouped = defaultdict(list)
        for neighbour, edge, direction in adjacency[node_id]:
            for rel, directions, _label in layers:
                if edge["rel"] == rel and direction in directions:
                    grouped[rel].append((neighbour, edge))
            # In exhaustive mode nothing is dropped, including relationships the
            # semantic layering has no opinion about.
            if exhaustive and edge["rel"] not in known_rels:
                grouped[edge["rel"]].append((neighbour, edge))

        for rel, _directions, human in layers + (
            [(r, None, r) for r in sorted(set(grouped) - known_rels)] if exhaustive else []
        ):
            children = grouped.get(rel)
            if not children:
                continue
            children.sort(key=lambda pair: pair[0])
            print(f"{indent}  {human}:")
            for neighbour, edge in children:
                seen_marker = "  (already shown)" if neighbour in expanded else ""
                print(f"{indent}    - {label(neighbour)}{seen_marker}")
                print(f"{indent}      {edge_annotation(edge)}")
                if edge["status"] == "stale":
                    counters["stale"] += 1
                if edge["confidence"] < LOW_CONFIDENCE:
                    counters["low_conf"] += 1
                if neighbour not in expanded:
                    walk(neighbour, depth + 1, indent + "      ")

    print(f"\n{label(root)}")
    walk(root, 0, "")


# --- integrity ---------------------------------------------------------------


def integrity_report(edges, titles, reachable, sources):
    """Dangling endpoints and links that are expected but absent."""
    known = set(titles)

    dangling = []
    for edge in edges:
        for side in ("from", "to"):
            node_id = edge[side]
            if node_id in known:
                continue
            if node_kind(node_id) in SURFACE_KINDS:
                continue  # route/API literal, expected to have no record
            dangling.append((edge["id"], side, node_id, edge["rel"]))

    # Asymmetric links: the artifact asserts a mapping the relationship layer
    # does not carry, or vice versa.
    verified_pairs = {(e["from"], e["to"]) for e in edges if e["rel"] == "verified_by"}
    automated_pairs = {(e["from"], e["to"]) for e in edges if e["rel"] == "automated_by"}

    missing_verified = []
    for tc in sources["test_cases"]:
        for pbi_id in tc["pbi_mapping"]:
            if (pbi_id, tc["id"]) not in verified_pairs:
                missing_verified.append((pbi_id, tc["id"]))

    missing_automated = []
    for asset in sources["playwright"]:
        for tc_id in asset["tc_mapping"]:
            if (tc_id, asset["id"]) not in automated_pairs:
                missing_automated.append((tc_id, asset["id"]))

    # Artifacts the walk never reached, i.e. outside this connected component.
    all_records = (
        {p["id"] for p in sources["pbis"]}
        | {t["id"] for t in sources["test_cases"]}
        | {d["id"] for d in sources["defects"]}
        | {c["id"] for c in sources["code_nodes"]}
        | {a["id"] for a in sources["playwright"]}
        | {ac["id"] for p in sources["pbis"] for ac in p.get("acceptance_criteria", [])}
    )
    unreached = sorted(all_records - reachable)

    return dangling, missing_verified, missing_automated, unreached


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("root", nargs="?", default="PBI-001", help="node to start from (default PBI-001)")
    parser.add_argument("--max-depth", type=int, default=None, help="limit tree depth (BFS summary is unaffected)")
    parser.add_argument("--summary-only", action="store_true", help="skip the tree, print schema + summary only")
    parser.add_argument("--no-schema", action="store_true", help="skip the schema report")
    parser.add_argument(
        "--exhaustive",
        action="store_true",
        help="follow every relationship both ways so the tree covers the whole component",
    )
    args = parser.parse_args()

    edges, titles, extra, sources = load_graph()

    if not args.no_schema:
        print_schema(edges, sources)

    adjacency = build_adjacency(edges)
    if args.root not in adjacency:
        print(f"\nerror: '{args.root}' does not appear in any edge", file=sys.stderr)
        return 1

    reachable, _order = bfs_closure(adjacency, args.root)

    counters = Counter()
    if not args.summary_only:
        print("\n" + "=" * 78)
        print(f"CONNECTED SUBGRAPH FROM {args.root}")
        print("=" * 78)
        print(
            f"\nBFS across all edges in both directions reaches {len(reachable)} nodes.\n"
            "The tree below groups those by relationship; each node is expanded on\n"
            "first appearance and marked '(already shown)' if it recurs."
        )
        render_tree(args.root, adjacency, titles, extra, args.max_depth, counters, args.exhaustive)

    dangling, missing_verified, missing_automated, unreached = integrity_report(
        edges, titles, reachable, sources
    )

    print("\n" + "=" * 78)
    print("SUMMARY")
    print("=" * 78)
    print(f"\nroot                 {args.root}")
    print(f"nodes reached (BFS)  {len(reachable)}")
    print("\nby type:")
    for kind, count in sorted(Counter(node_kind(n) for n in reachable).items()):
        note = "  (surface literal, no node record)" if kind in SURFACE_KINDS else ""
        print(f"  {kind:<22}{count:>5}{note}")

    if counters:
        # The tree follows the relationship layering in LAYERS, which is a subset
        # of the raw BFS: nodes reachable only through relationships not in that
        # layering (or only past --max-depth) are counted by BFS but never drawn.
        # Reporting both stops the tree from implying it showed everything.
        print(f"\nnodes expanded in tree   {counters['rendered']:>5}  of {len(reachable)} reached by BFS")
        if counters["rendered"] < len(reachable):
            print(
                "  (the tree walks the relationship layering; the BFS also crosses\n"
                "   edges that layering does not descend, e.g. defect -> code_node)"
            )
        print(f"\nedges rendered in tree with problems:")
        print(f"  stale                 {counters['stale']:>5}")
        print(f"  confidence < {LOW_CONFIDENCE}     {counters['low_conf']:>5}")

    stale_total = sum(1 for e in edges if e["status"] == "stale")
    low_total = sum(1 for e in edges if e["confidence"] < LOW_CONFIDENCE)
    print(f"\nacross the whole edge file:")
    print(f"  total edges           {len(edges):>5}")
    print(f"  stale                 {stale_total:>5}")
    print(f"  confidence < {LOW_CONFIDENCE}     {low_total:>5}")

    print("\ndangling / missing links:")
    print(f"  dangling edge endpoints (id in no node file)      {len(dangling):>5}")
    for edge_id, side, node_id, rel in dangling[:10]:
        print(f"    {edge_id} {rel} {side}={node_id}")
    if len(dangling) > 10:
        print(f"    ... and {len(dangling) - 10} more")

    print(f"  pbi_mapping without a verified_by edge            {len(missing_verified):>5}")
    for pbi_id, tc_id in missing_verified[:10]:
        print(f"    {pbi_id} -> {tc_id}")
    if len(missing_verified) > 10:
        print(f"    ... and {len(missing_verified) - 10} more")

    print(f"  tc_mapping without an automated_by edge           {len(missing_automated):>5}")
    for tc_id, pw_id in missing_automated[:10]:
        print(f"    {tc_id} -> {pw_id}")
    if len(missing_automated) > 10:
        print(f"    ... and {len(missing_automated) - 10} more")

    print(f"  records never reached from {args.root:<22}{len(unreached):>5}")
    for node_id in unreached[:15]:
        print(f"    {node_id}  {titles.get(node_id, '')[:60]}")
    if len(unreached) > 15:
        print(f"    ... and {len(unreached) - 15} more")

    print("\n(read-only; data/ground_truth was not opened)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
