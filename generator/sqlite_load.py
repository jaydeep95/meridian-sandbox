"""Optional SQLite load layer for convenient graph queries.

The source of record stays JSON per source directory (FOUNDATION_MODEL section 5);
this is a derived convenience index, rebuilt from scratch on every run. It exists so
the eval harness and ad-hoc analysis can run joins instead of hand-rolling traversal
in Python.

Ground truth is deliberately NOT loaded here. The database is fabric-readable, and
loading ground truth into it would put the answers one JOIN away from the system
under test.
"""

import json
import sqlite3

SCHEMA = """
DROP TABLE IF EXISTS pbis;
DROP TABLE IF EXISTS acceptance_criteria;
DROP TABLE IF EXISTS test_cases;
DROP TABLE IF EXISTS test_case_ac_coverage;
DROP TABLE IF EXISTS defects;
DROP TABLE IF EXISTS code_nodes;
DROP TABLE IF EXISTS code_edges;
DROP TABLE IF EXISTS playwright_assets;
DROP TABLE IF EXISTS relationships;
DROP TABLE IF EXISTS history;

CREATE TABLE pbis (
  id TEXT PRIMARY KEY, title TEXT, type TEXT, module TEXT,
  priority TEXT, business_criticality TEXT, dev_team TEXT,
  status TEXT, sprint TEXT, release TEXT, version INTEGER,
  quality_flags TEXT, depends_on TEXT
);
CREATE TABLE acceptance_criteria (
  id TEXT PRIMARY KEY, pbi_id TEXT, kind TEXT, text TEXT,
  FOREIGN KEY (pbi_id) REFERENCES pbis(id)
);
CREATE TABLE test_cases (
  id TEXT PRIMARY KEY, title TEXT, test_type TEXT, functional_area TEXT,
  priority TEXT, risk TEXT, automation_status TEXT, environment TEXT,
  version INTEGER, quality_flags TEXT, pbi_mapping TEXT, automation_mapping TEXT
);
CREATE TABLE test_case_ac_coverage (
  test_case_id TEXT, ac_id TEXT,
  PRIMARY KEY (test_case_id, ac_id)
);
CREATE TABLE defects (
  id TEXT PRIMARY KEY, title TEXT, severity TEXT, priority TEXT, status TEXT,
  category TEXT, component TEXT, team TEXT, version INTEGER,
  pbi_relationship TEXT, test_case_relationship TEXT, automation_relationship TEXT
);
CREATE TABLE code_nodes (
  id TEXT PRIMARY KEY, type TEXT, module TEXT, path TEXT, symbol TEXT, summary TEXT
);
CREATE TABLE code_edges (
  src TEXT, dst TEXT, edge_type TEXT
);
CREATE TABLE playwright_assets (
  id TEXT PRIMARY KEY, title TEXT, spec_path TEXT, health TEXT,
  problems TEXT, tc_mapping TEXT, routes TEXT, apis TEXT, selectors TEXT,
  version INTEGER
);
CREATE TABLE relationships (
  id TEXT PRIMARY KEY, src TEXT, dst TEXT, rel TEXT, source TEXT,
  confidence REAL, provenance TEXT, status TEXT, version INTEGER
);
CREATE TABLE history (
  artifact TEXT, version INTEGER, release TEXT, date TEXT, actor TEXT,
  change_type TEXT, note TEXT
);

CREATE INDEX idx_ac_pbi ON acceptance_criteria(pbi_id);
CREATE INDEX idx_cov_ac ON test_case_ac_coverage(ac_id);
CREATE INDEX idx_edges_src ON code_edges(src);
CREATE INDEX idx_edges_dst ON code_edges(dst);
CREATE INDEX idx_rel_src ON relationships(src);
CREATE INDEX idx_rel_dst ON relationships(dst);
CREATE INDEX idx_hist_artifact ON history(artifact);
"""


def _j(value):
    return json.dumps(value, separators=(",", ":"))


def load_sqlite(db_path, pbis, test_cases, defects, code_nodes, code_edges,
                assets, relationships, history):
    connection = sqlite3.connect(db_path)
    try:
        connection.executescript(SCHEMA)

        connection.executemany(
            "INSERT INTO pbis VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)",
            [(p["id"], p["title"], p["type"], p["module"], p["priority"],
              p["business_criticality"], p["dev_team"], p["status"], p["sprint"],
              p["release"], p["version"], _j(p["quality_flags"]), _j(p["depends_on"]))
             for p in pbis],
        )
        connection.executemany(
            "INSERT INTO acceptance_criteria VALUES (?,?,?,?)",
            [(ac["id"], p["id"], ac["kind"], ac["text"])
             for p in pbis for ac in p["acceptance_criteria"]],
        )
        connection.executemany(
            "INSERT INTO test_cases VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            [(t["id"], t["title"], t["test_type"], t["functional_area"], t["priority"],
              t["risk"], t["automation_status"], t["environment"], t["version"],
              _j(t["quality_flags"]), _j(t["pbi_mapping"]), _j(t["automation_mapping"]))
             for t in test_cases],
        )
        connection.executemany(
            "INSERT OR IGNORE INTO test_case_ac_coverage VALUES (?,?)",
            [(t["id"], ac) for t in test_cases for ac in t["ac_coverage"]],
        )
        connection.executemany(
            "INSERT INTO defects VALUES (?,?,?,?,?,?,?,?,?,?,?,?)",
            [(d["id"], d["title"], d["severity"], d["priority"], d["status"],
              d["category"], d["component"], d["team"], d["version"],
              _j(d["pbi_relationship"]), _j(d["test_case_relationship"]),
              _j(d["automation_relationship"]))
             for d in defects],
        )
        connection.executemany(
            "INSERT INTO code_nodes VALUES (?,?,?,?,?,?)",
            [(n["id"], n["type"], n["module"], n["path"], n["symbol"], n["summary"])
             for n in code_nodes],
        )
        connection.executemany(
            "INSERT INTO code_edges VALUES (?,?,?)",
            [(e["from"], e["to"], e["edge_type"]) for e in code_edges],
        )
        connection.executemany(
            "INSERT INTO playwright_assets VALUES (?,?,?,?,?,?,?,?,?,?)",
            [(a["id"], a["title"], a["spec_path"], a["health"], _j(a["problems"]),
              _j(a["tc_mapping"]), _j(a["surface"]["routes"]), _j(a["surface"]["apis"]),
              _j(a["surface"]["selectors"]), a["version"])
             for a in assets],
        )
        connection.executemany(
            "INSERT INTO relationships VALUES (?,?,?,?,?,?,?,?,?)",
            [(r["id"], r["from"], r["to"], r["rel"], r["source"], r["confidence"],
              r["provenance"], r["status"], r["version"]) for r in relationships],
        )
        connection.executemany(
            "INSERT INTO history VALUES (?,?,?,?,?,?,?)",
            [(h["artifact"], h["version"], h["release"], h["date"], h["actor"],
              h["change_type"], h["note"]) for h in history],
        )
        connection.commit()
    finally:
        connection.close()
