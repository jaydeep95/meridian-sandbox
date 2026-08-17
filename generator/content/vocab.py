"""Shared domain vocabulary for the Meridian commercial-lending sandbox.

Every list here is concrete/realistic (real-sounding borrower names, facility
codes, document types, roles) so that generated records read as authored
content rather than lorem-ipsum filler. Kept deterministic-friendly: callers
supply a seeded random.Random instance and pick from these lists.
"""

MODULES = {
    "M1": "Customer & Party",
    "M2": "Exposure & Limits",
    "M3": "Document Management",
    "M4": "Workflow & Approvals",
    "M5": "Covenants & Monitoring",
    "M6": "Reporting & Dashboard",
    "M7": "Administration & Access",
}

ROLES = [
    "Relationship Manager",
    "Credit Analyst",
    "Senior Credit Analyst",
    "Underwriter",
    "Operations Officer",
    "Compliance Officer",
    "Portfolio Manager",
    "Risk Officer",
    "Branch Manager",
    "System Administrator",
]

TEAMS = ["Team-Falcon", "Team-Harrier", "Team-Osprey", "Team-Kestrel", "Team-Merlin"]

PEOPLE = [
    "A. Kapoor", "R. Chen", "M. Alvarez", "S. Njoroge", "J. Whitfield",
    "P. Yamamoto", "L. Bergstrom", "D. Okafor", "N. Petrov", "K. Sundaram",
    "T. Doyle", "E. Marchetti", "F. Haddad", "C. Larsen", "V. Reyes",
    "B. Kowalski", "H. Nassar", "G. Lindqvist", "O. Adeyemi", "W. Tanaka",
]

BORROWERS = [
    "Northgate Manufacturing LLC", "Prairie Crest Foods Inc.", "Cobalt Ridge Logistics",
    "Summit Fabrication Group", "Harborline Industrial Supply", "Redwood Valley Farms Co-op",
    "Alderbrook Construction Partners", "Meridian Steel & Alloy", "Silverpine Timber Products",
    "Fenwick Cold Storage LLC", "Union Yard Freight Corp", "Blackstone Aggregates Ltd.",
    "Coastal Grain Exporters", "Ironbridge Auto Components", "Wexford Textile Mills",
    "Granite Peak Mining Co.", "Elmhurst Packaging Solutions", "Delta Basin Energy Partners",
    "Northfield Dairy Cooperative", "Cascade Ridge Hospitality Group",
]

GUARANTORS = [
    "Northgate Holdings Trust", "Alvarez Family Trust", "Prairie Crest Parent Co.",
    "Cobalt Ridge Sponsor LLC", "Summit Fabrication Guaranty Corp",
]

FACILITY_TYPES = [
    "revolving credit facility", "term loan facility", "letter of credit facility",
    "equipment finance facility", "trade finance facility", "bridge facility",
]

DOCUMENT_TYPES = [
    ("Financial Statement", "PDF"), ("Financial Statement", "Excel"),
    ("Tax Return", "PDF"), ("Credit Memo", "PowerPoint"), ("Credit Memo", "Rich Text"),
    ("Covenant Compliance Certificate", "PDF"), ("Covenant Note", "Rich Text"),
    ("Board Resolution", "PDF"), ("KYC Identification", "PDF"),
    ("Collateral Appraisal", "Excel"), ("Insurance Certificate", "PDF"),
    ("Loan Agreement", "PDF"), ("Guarantee Agreement", "PDF"),
]

COVENANT_TYPES = [
    "Debt Service Coverage Ratio", "Leverage Ratio", "Current Ratio",
    "Minimum Tangible Net Worth", "Fixed Charge Coverage Ratio",
    "Maximum Capital Expenditure", "Minimum EBITDA",
]

REPORT_TYPES = [
    "Portfolio Exposure Report", "Covenant Status Report", "Approval Pipeline Report",
    "Group Concentration Report", "Past-Due Facility Report", "New Business Report",
]

KYC_ITEMS = [
    "beneficial ownership disclosure", "government-issued ID verification",
    "sanctions screening", "source-of-funds declaration", "PEP screening",
    "registered address verification",
]

STAGES = ["Onboarding", "Underwriting", "Approval", "Activation", "Servicing"]

RELEASES = ["R1.0", "R1.1", "R1.2", "R1.3", "R2.0"]

SPRINTS = [f"S{i}" for i in range(1, 13)]

ENVIRONMENTS = ["QA", "Staging", "UAT", "Prod-Mirror"]

BROWSERS = ["Chrome 121", "Chrome 124", "Firefox 118", "Edge 122"]

PERMISSION_ROLES = ["RelationshipManager", "CreditAnalyst", "Underwriter", "OperationsOfficer",
                     "ComplianceOfficer", "PortfolioManager", "Administrator"]
