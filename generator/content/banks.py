"""Aggregates the seven per-module scenario banks in fixed module order."""

from . import pbi_m1, pbi_m2, pbi_m3, pbi_m4, pbi_m5, pbi_m6, pbi_m7
from .surfaces import MODULE_ORDER

_BANKS = {
    "M1": pbi_m1.SCENARIOS,
    "M2": pbi_m2.SCENARIOS,
    "M3": pbi_m3.SCENARIOS,
    "M4": pbi_m4.SCENARIOS,
    "M5": pbi_m5.SCENARIOS,
    "M6": pbi_m6.SCENARIOS,
    "M7": pbi_m7.SCENARIOS,
}


def by_module():
    """[(module, scenarios), ...] in MODULE_ORDER -- the PBI id assignment order."""
    return [(m, _BANKS[m]) for m in MODULE_ORDER]


def all_scenarios():
    return [s for _, scenarios in by_module() for s in scenarios]


def by_key():
    return {s["key"]: s for s in all_scenarios()}
