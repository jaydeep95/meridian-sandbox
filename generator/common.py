"""Shared helpers: deterministic ids, dates, and seeded picking.

Reproducibility contract: every random choice in the generator flows through a
single seeded random.Random instance created in generate.py and threaded down.
No module may call the global `random` functions, and no output may depend on
set iteration order or dict hashing -- otherwise `--seed 42` stops producing
byte-identical output, which is a Phase 1 acceptance requirement.
"""

from datetime import date, timedelta

# Project timeline. Releases are ordered and each occupies a date window; sprints
# fall inside them. All generated dates derive from this so history is coherent.
EPOCH = date(2024, 1, 8)  # a Monday; sprint 1 day 1

SPRINT_LENGTH_DAYS = 14

RELEASE_SPRINTS = {
    "R1.0": ["S1", "S2", "S3"],
    "R1.1": ["S4", "S5"],
    "R1.2": ["S6", "S7", "S8"],
    "R1.3": ["S9", "S10"],
    "R2.0": ["S11", "S12"],
}

RELEASE_ORDER = ["R1.0", "R1.1", "R1.2", "R1.3", "R2.0"]

SPRINT_ORDER = [s for r in RELEASE_ORDER for s in RELEASE_SPRINTS[r]]

SPRINT_RELEASE = {s: r for r, sprints in RELEASE_SPRINTS.items() for s in sprints}


def sprint_index(sprint):
    return SPRINT_ORDER.index(sprint)


def sprint_start(sprint):
    """First day of the given sprint."""
    return EPOCH + timedelta(days=SPRINT_LENGTH_DAYS * sprint_index(sprint))


def sprint_day(sprint, offset_days):
    """A date inside the sprint, clamped to the sprint window."""
    offset = max(0, min(offset_days, SPRINT_LENGTH_DAYS - 1))
    return sprint_start(sprint) + timedelta(days=offset)


def iso(d):
    return d.isoformat()


def pbi_id(n):
    return f"PBI-{n:03d}"


def ac_id(pbi, n):
    return f"{pbi}-AC{n}"


def tc_id(n):
    return f"TC-{n:03d}"


def def_id(n):
    return f"DEF-{n:03d}"


def pw_id(n):
    return f"PW-{n:03d}"


def rel_id(n):
    return f"REL-{n:06d}"


def code_id(path, symbol):
    """Stable file+symbol code node id, per FOUNDATION_MODEL section 5.4."""
    return f"code:meridian/{path}#{symbol}"


def pick(rng, seq):
    return seq[rng.randrange(len(seq))]


def pick_n(rng, seq, n):
    """n distinct items, order deterministic given the rng state."""
    n = min(n, len(seq))
    return rng.sample(list(seq), n)


def weighted_pick(rng, pairs):
    """pairs: [(value, weight), ...] -- deterministic weighted choice."""
    total = sum(w for _, w in pairs)
    r = rng.random() * total
    upto = 0.0
    for value, weight in pairs:
        upto += weight
        if r <= upto:
            return value
    return pairs[-1][0]


def chance(rng, probability):
    return rng.random() < probability
