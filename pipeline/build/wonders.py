"""wonders.json: wonders chosen by published rules, from Wikidata.

* UNESCO World Heritage sites in Germany (one point per site; transnational sites get their German point).
* Germany's national parks.
* The German U15 universities (the association of large, research-intensive universities).
"""

from __future__ import annotations

import json
import re

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web
from .placement import KreisLocator, nearest_land

REQUIRES = ["_world", "gisco_nuts", "wikidata", "cities.json"]
PRODUCES = ["wonders.json"]

RULES = [
    {"id": "national_park", "kind": "natural", "kinds": ["natural", "coastal"], "year": None,
     "text": "Germany's national parks (Nationalparks) as listed in Wikidata, ranked alphabetically. Wadden Sea parks "
             "are drawn at their coast."},
    {"id": "research_university", "kind": "university", "year": None,
     "text": "The members of German U15, the association of fifteen large research universities, ranked by students "
             "(Wikidata). Members without coordinates in Wikidata are left out."},
    {"id": "landmark", "kind": "landmark", "kinds": ["landmark", "monument"], "curated": False,
     "text": "UNESCO World Heritage sites in Germany (Wikidata, one point per site id), ranked alphabetically. Sites "
             "made of many places (the Limes, the Wadden Sea, beech forests) are shown at one German point."},
]
SHORT = re.compile(r"\s+(National Park|Nationalpark)$")


def build() -> None:
    world = load_interim("_world")
    wd = load_interim("wikidata")
    nuts = load_interim("gisco_nuts")
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner, county, counties = world["owner"], world["county"], world["counties"]
    abbr_of = [next(s["abbr"] for s in nuts["states"] if s["id"] == f) for f in world["states"]]
    abbr = {s["id"]: s["abbr"] for s in nuts["states"]}
    kreis_at = KreisLocator(nuts["counties"], proj)
    cities = {c["id"] for c in json.loads((WEB_DATA / "cities.json").read_text())}

    def place(lon, lat, rings=4):
        x, y = proj(lon, lat)
        cell = grid.cell_at(x, y)
        if cell < 0:
            return None
        if owner[cell] < 0:
            cell = nearest_land(grid, owner, cell, x, y, -1, max_rings=rings)
            if cell < 0:
                return None
        geo = kreis_at(x, y) or (counties[county[cell]] if county[cell] >= 0 else None)
        return {"x": round(x, 1), "y": round(y, 1), "cell": cell, "cells": None, "county": geo,
                "cbsa": geo if geo in cities else None, "state": abbr[geo[:3]] if geo else abbr_of[owner[cell]]}

    wonders = []
    parks = {}
    for r in wd["national_parks"]:
        if "lon" in r and ("National Park" in r["label"] or "Nationalpark" in r["label"]):
            parks.setdefault(r["qid"], r)
    for r in sorted(parks.values(), key=lambda r: r["label"]):
        at = place(r["lon"], r["lat"], rings=8)
        if not at:
            continue
        coastal = "Wadden" in r["label"] or "Lagoon" in r["label"] or "Jasmund" in r["label"]
        wonders.append({"id": f"np-{r['qid']}", "name": r["label"], "short": SHORT.sub("", r["label"]),
                        "kind": "coastal" if coastal else "natural", "rule": "national_park",
                        "metrics": {"visits": None, "year": None, "area_km2": None, "unit_type": "National Park"},
                        "curated": False, "wikidata": r["qid"], **at})
    unis = sorted((r for r in wd["u15"] if "lon" in r), key=lambda r: -float(r.get("students") or 0))
    for r in unis:
        at = place(r["lon"], r["lat"])
        if not at:
            continue
        students = int(float(r["students"])) if r.get("students") else None
        wonders.append({"id": f"uni-{r['qid']}", "name": r["label"], "short": r["label"].replace("University of ", ""),
                        "kind": "university", "rule": "research_university",
                        "metrics": {"enrollment": students, "enrollment_year": None, "rd_usd": None, "federal_usd": None,
                                    "year": None, "r1": True, "med_school": None},
                        "curated": False, "wikidata": r["qid"], **at})
    sites: dict[str, dict] = {}
    for r in wd["unesco"]:
        base = re.match(r"\d+", r["whs"])
        if not base or "lon" not in r:
            continue
        x, y = proj(r["lon"], r["lat"])
        c = grid.cell_at(x, y)
        home = c >= 0 and owner[c] >= 0
        cur = sites.get(base.group())
        # Prefer a point on German land, then the shortest label (the site's name rather than a component's).
        if cur is None or (home and not cur["_home"]) or (home == cur["_home"] and len(r["label"]) < len(cur["label"])):
            sites[base.group()] = {**r, "_home": home}
    for wid, r in sorted(sites.items(), key=lambda kv: kv[1]["label"]):
        at = place(r["lon"], r["lat"])
        if not at:
            continue
        name = re.sub(r"\s+UNESCO World Heritage Site$", "", r["label"])
        name = name[0].upper() + name[1:]
        wonders.append({"id": f"whs-{wid}", "name": name, "short": name if len(name) <= 28 else name[:26].rstrip() + "…",
                        "kind": "landmark", "rule": "landmark",
                        "metrics": {"whs_id": int(wid), "designated": None},
                        "curated": False, "wikidata": r["qid"], **at})
    for rule in ("national_park", "research_university", "landmark"):
        for i, w in enumerate((w for w in wonders if w["rule"] == rule), 1):
            w["rank"] = i
    write_web("wonders.json", {
        "version": 1,
        "vintage": {"parks": "Wikidata", "universities": "Wikidata (German U15 membership)", "landmarks": "Wikidata (UNESCO World Heritage)"},
        "sources": ["wikidata"],
        "rules": RULES,
        "national": {"national_parks": sum(w["rule"] == "national_park" for w in wonders),
                     "u15_universities": sum(w["rule"] == "research_university" for w in wonders),
                     "world_heritage_sites": sum(w["rule"] == "landmark" for w in wonders)},
        "wonders": wonders,
    })
    print(f"    {len(wonders)} wonders: " + ", ".join(f"{r['id']} {sum(w['rule'] == r['id'] for w in wonders)}" for r in RULES))
