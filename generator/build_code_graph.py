"""Build the code node/edge graph from the authored surface bank.

Emits git/code_nodes.json and git/code_edges.json following the fixed layering in
FOUNDATION_MODEL section 4:

    ui_component/page -> api_endpoint -> controller -> service -> business_rule
                                             -> repository -> db_entity
                                             -> shared_service
                                             -> external_client

Every node is derived from content/surfaces.py, which Phase 2's real backend must
match symbol-for-symbol. Nothing here is random: the code graph is fully authored,
so impact analysis over it is checkable by hand.
"""

from .common import code_id
from .content.surfaces import (
    EXTERNAL_CLIENTS,
    MODULE_ORDER,
    MODULE_SURFACES,
    SHARED_SERVICES,
    UTILS,
)


def build_code_graph():
    nodes = []
    edges = []
    index = {}  # symbol -> node id, for cross-referencing from other builders

    def add_node(node_type, module, path, symbol, exports, summary):
        nid = code_id(path, symbol)
        nodes.append({
            "id": nid,
            "type": node_type,
            "module": module,
            "path": path,
            "symbol": symbol,
            "exports": exports,
            "summary": summary,
        })
        index[symbol] = nid
        return nid

    def add_edge(src, dst, edge_type):
        edges.append({"from": src, "to": dst, "edge_type": edge_type})

    # --- Shared services, external clients and utils (cross-module, added first) ---
    for spec in SHARED_SERVICES:
        add_node("shared_service", "shared", spec["path"], spec["symbol"],
                 spec["exports"], spec["summary"])
    for spec in EXTERNAL_CLIENTS:
        add_node("external_client", "shared", spec["path"], spec["symbol"],
                 spec["exports"], spec["summary"])
    for spec in UTILS:
        add_node("util", "shared", spec["path"], spec["symbol"],
                 spec["exports"], spec["summary"])

    # ExposureCalcService itself leans on the money util -- a real inbound dependency
    # that makes the shared service a genuine hub rather than a leaf.
    add_edge(index["ExposureCalcService"], index["money"], "delegates_to")
    add_edge(index["NotificationService"], index["dateWindow"], "delegates_to")

    # --- Per-module layers ---
    for module in MODULE_ORDER:
        surface = MODULE_SURFACES[module]

        page_ids = []
        for page in surface["pages"]:
            nid = add_node(
                "page", module, page["path"], page["symbol"], [page["symbol"]],
                f"{surface['area']} screen at route {page['route']}. "
                f"Test selectors: {', '.join(page['selectors'])}.",
            )
            page_ids.append(nid)

        component_ids = []
        for comp in surface["components"]:
            nid = add_node(
                "ui_component", module, comp["path"], comp["symbol"], [comp["symbol"]],
                f"{surface['area']} component. Test selectors: {', '.join(comp['selectors'])}.",
            )
            component_ids.append(nid)
            # Components are rendered by the module's detail/primary page.
            add_edge(page_ids[-1], nid, "renders")

        controller = surface["controller"]
        controller_id = add_node(
            "controller", module, controller["path"], controller["symbol"],
            controller["exports"],
            f"{surface['area']} controller. Asserts permissions then delegates to services.",
        )

        api_ids = []
        for api in surface["apis"]:
            nid = add_node(
                "api_endpoint", module, surface["api_file"], api["symbol"],
                [api["symbol"]],
                f"{api['method']} {api['path']} -- {surface['area']} endpoint.",
            )
            api_ids.append(nid)
            add_edge(nid, controller_id, "handled_by")
            # Every page calls every endpoint of its own module: over-connected and
            # unrealistic. Pages call the endpoints, distributed round-robin instead.
        for i, nid in enumerate(api_ids):
            add_edge(page_ids[i % len(page_ids)], nid, "calls")

        service_ids = []
        for svc in surface["services"]:
            nid = add_node("service", module, svc["path"], svc["symbol"],
                           svc["exports"], svc["summary"])
            service_ids.append(nid)
            add_edge(controller_id, nid, "delegates_to")

        rule_ids = []
        for rule in surface["rules"]:
            nid = add_node("business_rule", module, rule["path"], rule["symbol"],
                           rule["exports"], rule["summary"])
            rule_ids.append(nid)
        for i, rid in enumerate(rule_ids):
            add_edge(service_ids[i % len(service_ids)], rid, "uses_rule")

        repo = surface["repository"]
        repo_id = add_node(
            "repository", module, repo["path"], repo["symbol"], repo["exports"],
            f"{surface['area']} persistence. Applies team scoping via permissionScope.",
        )
        for sid in service_ids:
            add_edge(sid, repo_id, "delegates_to")
        add_edge(repo_id, index["permissionScope"], "delegates_to")

        for entity in surface["entities"]:
            eid = add_node("db_entity", module, entity["path"], entity["symbol"],
                           [entity["symbol"]],
                           f"{surface['area']} persisted entity.")
            add_edge(repo_id, eid, "reads_writes")

        # Shared-service and external-client dependencies: the blast-radius edges.
        for shared_symbol in surface["shared"]:
            for sid in service_ids:
                add_edge(sid, index[shared_symbol], "depends_on_shared")
        for external_symbol in surface["external"]:
            add_edge(service_ids[0], index[external_symbol], "calls_external")

    return nodes, edges, index
