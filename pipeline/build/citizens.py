"""citizens.json: per city, the figure rows of the City View.

* workforce: jobs located in the city by industry group (Eurostat nama_10r_3empers, place of work), drawn with the
  City View's occupation figures (a farmer for agriculture, a maker for factories, …). These are industries, not
  occupations: a clerk at a car maker counts as a maker.
* age: residents by age group (Eurostat demo_r_pjangrp3, 1 January).

Germany publishes no Kreis-level commuting, education or birthplace tables, so those usaciv rows are absent.
Figures use largest-remainder rounding, so each row's figures add up exactly.
"""

from __future__ import annotations

import json

from ..core.paths import WEB_DATA
from ..core.store import write_web
from .econ import Stats

REQUIRES = ["eurostat_population", "eurostat_economy", "cities.json"]
PRODUCES = ["citizens.json"]

FIGURES = {"workforce": 20, "age": 10}
WORKFORCE = [  # key (figure), label, industry codes
    ("farmer", "Farming & forestry", ["A"]),
    ("maker", "Factories, mines & utilities", ["B-E"]),
    ("builder", "Construction", ["F"]),
    ("clerk", "Trade, transport, hospitality & ICT", ["G-J"]),
    ("engineer", "Finance, research & business services", ["K-N"]),
    ("healer", "Public services, education, health & arts", ["O-U"]),
]
AGE = [
    ("child", "Under 15", ["Y_LT5", "Y5-9", "Y10-14"]),
    ("young", "15–34", ["Y15-19", "Y20-24", "Y25-29", "Y30-34"]),
    ("midlife", "35–64", ["Y35-39", "Y40-44", "Y45-49", "Y50-54", "Y55-59", "Y60-64"]),
    ("elder", "65 and over", ["Y65-69", "Y70-74", "Y75-79", "Y80-84", "Y_GE85"]),
]
RULE = {"specialist_high": 1.4, "specialist_low": 0.7, "min_share": 0.01, "max_high": 3, "max_low": 2}
RULE["text"] = (f"A group is a speciality when its share is at least {RULE['specialist_high']}× Germany's (up to "
                f"{RULE['max_high']}) or at most {RULE['specialist_low']}× (up to {RULE['max_low']}); groups under 1% both in "
                "the city and nationally are skipped.")


def largest_remainder(counts: dict, n: int) -> dict:
    tot = sum(counts.values())
    if tot <= 0:
        return {k: 0 for k in counts}
    raw = {k: v / tot * n for k, v in counts.items()}
    out = {k: int(v) for k, v in raw.items()}
    left = n - sum(out.values())
    for k in sorted(raw, key=lambda k: -(raw[k] - int(raw[k])))[:left]:
        out[k] += 1
    return out


def row(counts: dict | None, n: int | None) -> dict | None:
    if not counts or any(v is None for v in counts.values()):
        return None
    total = sum(counts.values())
    if not total:
        return None
    r = {"total": total, "counts": counts, "shares": {k: round(v / total, 3) for k, v in counts.items()}}
    if n:
        r["figures"] = largest_remainder(counts, n)
    return r


def build() -> None:
    stats = Stats()
    cities = json.loads((WEB_DATA / "cities.json").read_text())
    jy, py = stats.years["jobs"], stats.years["population"]
    age_year = stats.latest("demo_r_pjangrp3", "Y_LT5") or py

    def rows_for(geo: str) -> dict:
        wf = {}
        for key, _, codes in WORKFORCE:
            vals = [stats.at("nama_10r_3empers", c, geo, jy) for c in codes]
            wf[key] = None if any(v is None for v in vals) else round(sum(vals) * 1000)
        ag = {}
        for key, _, codes in AGE:
            vals = [stats.at("demo_r_pjangrp3", c, geo, age_year) for c in codes]
            ag[key] = None if any(v is None for v in vals) else round(sum(vals))
        a = row(ag, FIGURES["age"])
        if a:
            a["median"], _ = stats.newest("demo_r_pjanind3", "MEDAGEPOP|YR", geo)
        return {"workforce": row(wf, FIGURES["workforce"]), "age": a}

    national = rows_for("DE")
    national["specialists"] = []

    def specialists(r: dict) -> list:
        out_hi, out_lo = [], []
        for rid in ("workforce", "age"):
            if not r.get(rid) or not national.get(rid):
                continue
            for k, s in r[rid]["shares"].items():
                ns = national[rid]["shares"][k]
                if not ns or (s < RULE["min_share"] and ns < RULE["min_share"]):
                    continue
                ratio = s / ns
                item = {"row": rid, "key": k, "share": s, "national": ns, "ratio": round(ratio, 2)}
                if ratio >= RULE["specialist_high"]:
                    out_hi.append(item)
                elif ratio <= RULE["specialist_low"]:
                    out_lo.append(item)
        out_hi.sort(key=lambda i: -i["ratio"])
        out_lo.sort(key=lambda i: i["ratio"])
        return out_hi[:RULE["max_high"]] + out_lo[:RULE["max_low"]]

    out = {}
    for c in cities:
        r = rows_for(c["id"])
        r["specialists"] = specialists(r)
        r["reliable"] = True
        out[c["id"]] = r if (r["workforce"] or r["age"]) else None
    write_web("citizens.json", {
        "version": 1,
        "vintage": f"Eurostat: jobs by industry {jy}, residents by age 1 Jan {age_year}",
        "year": int(py),
        "sources": ["eurostat_economy", "eurostat_population"],
        "figures": FIGURES,
        "rows": {"workforce": "Jobs in the city by industry group (place of work)", "age": "Residents by age"},
        "groups": {
            "workforce": [{"key": k, "label": l, "icon": f"c-{k}", "lines": "NACE " + " + ".join(c)} for k, l, c in WORKFORCE],
            "age": [{"key": k, "label": l, "icon": f"c-{k}", "lines": ", ".join(c)} for k, l, c in AGE],
        },
        "rule": RULE,
        "national": national,
        "cities": out,
    })
    print(f"    {sum(1 for v in out.values() if v)} of {len(out)} cities with citizen rows")
