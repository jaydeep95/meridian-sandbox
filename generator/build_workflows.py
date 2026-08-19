"""Build scenarios/workflows.json -- the workflow/process source.

Until now the two multi-screen workflows existed only in content/surfaces.py, which
is generator input, not emitted data. That meant no connector could read workflow
membership, and workflow-level coverage was invisible to anything consuming /data
(the reason eval scenario SC-11 scores poorly).

This emits them as a first-class source so the fabric and the explorer can both see
which stories make up an end-to-end process, in order.

Membership and step order are AUTHORED (from surfaces.WORKFLOWS). The `covers` list
on each step is SOURCE-DERIVED -- it uses the test-case and automation mappings as
they stand after imperfection injection, so a step whose coverage was dropped or
mis-pointed genuinely shows as weak rather than being papered over.

Uses no randomness, so adding it leaves every other emitted file byte-identical.
"""

from .content.surfaces import WORKFLOWS


def build_workflows(world, key_to_id):
    """Return {WF-ID: {title, modules, pbis, steps, routes, apis}}."""
    test_cases = world["test_cases"]
    assets = world["playwright"]
    pbis_by_id = {p["id"]: p for p in world["pbis"]}

    # Source-asserted coverage: what a connector reading /data would conclude.
    tcs_by_pbi = {}
    for tc in test_cases:
        for pbi_id in tc["pbi_mapping"]:
            tcs_by_pbi.setdefault(pbi_id, []).append(tc["id"])

    pw_by_tc = {}
    for asset in assets:
        for tc_id in asset["tc_mapping"]:
            pw_by_tc.setdefault(tc_id, []).append(asset["id"])

    workflows = {}

    for wf_id, definition in WORKFLOWS.items():
        member_ids = [key_to_id[key] for key in definition["bank_keys"] if key in key_to_id]

        steps = []
        for pbi_id in member_ids:
            pbi = pbis_by_id.get(pbi_id)
            if pbi is None:
                continue
            covering_tcs = sorted(tcs_by_pbi.get(pbi_id, []))
            covering_pw = sorted({pw for tc in covering_tcs for pw in pw_by_tc.get(tc, [])})
            steps.append({
                "name": pbi["title"],
                "pbi": pbi_id,
                "module": pbi["module"],
                # Artifacts the SOURCE says cover this step. An empty list is a real
                # coverage hole, not a rendering bug.
                "covers": [pbi_id] + covering_tcs + covering_pw,
                "test_cases": covering_tcs,
                "automation": covering_pw,
            })

        workflows[wf_id] = {
            "id": wf_id,
            "title": definition["title"],
            "modules": list(definition["modules"]),
            "pbis": member_ids,
            "routes": list(definition["routes"]),
            "apis": list(definition["apis"]),
            "steps": steps,
        }

    return workflows
