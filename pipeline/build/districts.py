"""districts.json: each city's real industry specialisation as strategy-game districts.

Germany publishes employment by Kreis in 7 industry groups (Eurostat nama_10r_3empers, NACE sections, jobs at
the place of work). A district stands for one or two of those groups; its location quotient (LQ) is the city's
share of jobs in them divided by the national share. Coarser than usaciv's ~40 QCEW industries, so there are no
Harbor, Aerodrome, Theater, Entertainment or Encampment districts (Eurostat publishes services only in three
broad groups at Kreis level). Field names follow docs/DATA_CONTRACTS.md ("naics" holds NACE codes here).
"""

from __future__ import annotations

import json

from ..core.paths import WEB_DATA
from ..core.store import write_web
from .econ import INDUSTRIES, Stats

REQUIRES = ["eurostat_economy", "eurostat_population", "cities.json", "_world", "gisco_nuts"]
PRODUCES = ["districts.json"]

MIN_LQ = 1.25
MIN_JOBS = 1000
MIN_SHARE = 0.01
SPECIALTY_LQ = 2.0
MAX_PER_CITY = 4
BADGE_LQ = 3.0
BADGE_SHARE = 0.05

RULE_TEXT = (
    f"A district appears when the jobs in its industries have a location quotient (the city's share of jobs in "
    f"them divided by Germany's) of at least {MIN_LQ:g} and number at least {MIN_JOBS:,} or {MIN_SHARE:.0%} of the "
    f"city's jobs. Districts are ranked by jobs above the national norm (jobs minus jobs divided by the quotient); up "
    f"to {MAX_PER_CITY} per city. The city type is named after the strongest district, or after one with a quotient "
    f"of at least {BADGE_LQ:g} and {BADGE_SHARE:.0%} of the city's jobs; Berlin's government district makes it the "
    f"'Capital city'. Jobs are counted at the place of work (Eurostat regional accounts), so commuters count where "
    f"they work."
)


def _d(id, name, color, codes, sub, badge, labels, description, caveat=None):
    return {"id": id, "name": name, "icon": "d-" + id.replace("_", "-"), "color": color, "naics": codes, "own": [],
            "sub": sub, "badge": {"id": badge[0], "label": badge[1], "labels": labels},
            "description": description, "caveat": caveat}


CATALOG = [
    _d("campus", "Campus", "#4a7bd0", ["K-N"], {"K-N": "Finance, research & business services"},
       ("scientific", "Knowledge city"), {"K-N": "Service city"},
       "Knowledge and business services: finance and insurance, real estate, and professional, scientific, technical "
       "and support services (NACE K-N).",
       "Universities count in public services (O-U): NACE cannot split them out at Kreis level."),
    _d("commercial_hub", "Commercial hub", "#d0a23a", ["G-J"], {"G-J": "Trade, transport, hospitality & ICT"},
       ("commercial", "Trade city"), {"G-J": "Trade city"},
       "Wholesale and retail trade, transport and logistics, hotels and restaurants, information and communication (NACE G-J)."),
    _d("industrial_zone", "Industrial zone", "#c2643a", ["C"], {"C": "Factories"},
       ("industrial", "Factory town"), {"C": "Factory town"},
       "Manufacturing: cars, machinery, chemicals, electrical goods, metals, food processing (NACE C)."),
    _d("government_plaza", "Government plaza", "#8a9a5b", ["O-U"], {"O-U": "Administration, schools, hospitals & arts"},
       ("governmental", "Government town"), {"O-U": "Government town"},
       "Public administration and defence, education, health and social work, arts and other services (NACE O-U): "
       "ministries, courts, universities, hospitals, theatres.",
       "A broad group: it includes universities, hospitals and the arts."),
    _d("aqueduct", "Aqueduct & dam", "#3aa0a0", ["B-E-C"], {"B-E-C": "Energy, water & mining"},
       ("utility", "Utility town"), {"B-E-C": "Power town"},
       "Mining and quarrying, electricity and gas supply, water supply and waste (NACE B, D, E)."),
]
CODE_KEY = {code: key for key, (code, _) in INDUSTRIES.items()}


def build() -> None:
    stats = Stats()
    cities = json.loads((WEB_DATA / "cities.json").read_text())
    from ..core.store import load_interim
    world = load_interim("_world")
    nuts = {c["id"]: c["name"] for c in load_interim("gisco_nuts")["counties"]}
    nat_jobs = stats.economy("DE")["jobs"]
    nat_total = sum(v for v in nat_jobs.values() if v)
    nat_share = {k: v / nat_total for k, v in nat_jobs.items() if v}

    def profile(geo: str, capital: bool = False) -> dict | None:
        jobs = stats.economy(geo)["jobs"]
        if any(v is None for v in jobs.values()):
            return None
        total = sum(jobs.values())
        if not total:
            return None
        top = sorted(({"naics": INDUSTRIES[k][0], "emp": v, "lq": round((v / total) / nat_share[k], 2), "avg_pay": None,
                       "oty_pct": None, "suppressed": 0, "lower_bound": False}
                      for k, v in jobs.items() if k in nat_share), key=lambda r: -r["lq"])
        ds = []
        for d in CATALOG:
            emp = sum(jobs[CODE_KEY[c]] for c in d["naics"])
            nat = sum(nat_share[CODE_KEY[c]] for c in d["naics"])
            lq = (emp / total) / nat if nat else 0
            if lq < MIN_LQ or (emp < MIN_JOBS and emp / total < MIN_SHARE):
                continue
            subs = sorted(((c, jobs[CODE_KEY[c]], (jobs[CODE_KEY[c]] / total) / nat_share[CODE_KEY[c]]) for c in d["naics"]),
                          key=lambda t: -t[2])
            sc, se, sl = subs[0]
            ds.append({"id": d["id"], "lq": round(lq, 2), "emp": emp, "share": round(emp / total, 3), "avg_pay": None,
                       "sub": sc if sl > 1 else None, "sub_lq": round(sl, 2), "sub_emp": se, "sub_lower_bound": False,
                       "via": "broad", "strength": round(emp - emp / lq), "suppressed": 0, "lower_bound": False})
        ds.sort(key=lambda d: -d["strength"])
        ds = ds[:MAX_PER_CITY]
        badge = None
        if ds:
            strong = [d for d in ds if d["lq"] >= BADGE_LQ and d["share"] >= BADGE_SHARE]
            pick = strong[0] if strong else ds[0]
            cat = next(c for c in CATALOG if c["id"] == pick["id"])
            label = cat["badge"]["labels"].get(pick["sub"]) if pick["sub"] and pick["sub_lq"] >= SPECIALTY_LQ else None
            label = label or cat["badge"]["label"]
            if capital and pick["id"] == "government_plaza":
                label = "Capital city"
            badge = {"id": cat["badge"]["id"], "label": label, "district": pick["id"], "basis": "eurostat",
                     "text": f"{cat['name']}: {pick['lq']:.1f}× the national share of jobs"}
        return {"emp": total, "avg_pay": None, "counties": [1, 1], "top": top[:8], "districts": ds, "badge": badge}

    out_cities = {c["id"]: profile(c["id"], c.get("capital")) for c in cities}
    out_counties = {}
    for geo in world["counties"]:
        p = profile(geo)
        if p:
            out_counties[geo] = {"emp": p["emp"], "districts": [[d["id"], d["lq"], d["emp"]] for d in p["districts"]]}
    write_web("districts.json", {
        "version": 1,
        "vintage": f"Eurostat nama_10r_3empers, {stats.years['jobs']}",
        "year": int(stats.years["jobs"]),
        "sources": ["eurostat_economy"],
        "rule": {"min_lq": MIN_LQ, "min_jobs": MIN_JOBS, "min_share": MIN_SHARE, "specialty_lq": SPECIALTY_LQ,
                 "max_per_city": MAX_PER_CITY, "badge_lq": BADGE_LQ, "badge_share": BADGE_SHARE,
                 "harbor_needs_water": False, "text": RULE_TEXT,
                 "county_note": "Every Kreis gets the same test; its districts are listed in `counties`."},
        "catalog": CATALOG,
        "industries": {code: {"title": label, "us_emp": nat_jobs[key]} for key, (code, label) in INDUSTRIES.items()},
        "national": {"emp": nat_total, "avg_pay": None},
        "cities": out_cities,
        "counties": out_counties,
    })
    n = sum(1 for p in out_cities.values() if p and p["districts"])
    print(f"    {n} of {len(out_cities)} cities have districts; {len(out_counties)} Kreise profiled")
