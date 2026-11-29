"""resources.json: power plants, offshore wind farms and lignite mines on the map.

Plants come from the OPSD conventional power plant list (BNetzA, 2020): units are grouped into plants by name
and site, only units operating in 2020 count, and a plant is shown when its units of one fuel reach the type's
threshold. Nuclear is left out: Germany's last reactors shut down on 15 April 2023. Offshore wind farms come from
Wikidata (nameplate capacity). The lignite open-pit mines are a hand-picked list (Germany publishes production by
mining district, not as open coordinates).
"""

from __future__ import annotations

import json
import math
from collections import defaultdict

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web
from .placement import KreisLocator, nearest_land

REQUIRES = ["_world", "gisco_nuts", "opsd_conventional", "wikidata", "cities.json"]
PRODUCES = ["resources.json"]

PLANT_MIN = {"coal_plant": 500, "gas_plant": 400, "hydro": 30, "pumped_storage": 150}
WIND_MIN = 100
COAL_FUELS = {"Lignite": "lignite", "Hard coal": "hard coal"}
LIGNITE_MINES = [  # (name, district, lon, lat): open-pit lignite mines producing in 2024
    ("Garzweiler", "Rhineland", 6.48, 51.06), ("Hambach", "Rhineland", 6.50, 50.91), ("Inden", "Rhineland", 6.36, 50.85),
    ("Welzow-Süd", "Lusatia", 14.20, 51.58), ("Nochten", "Lusatia", 14.60, 51.45), ("Reichwalde", "Lusatia", 14.68, 51.40),
    ("Jänschwalde", "Lusatia", 14.52, 51.83), ("Vereinigtes Schleenhain", "Central Germany", 12.40, 51.15),
    ("Profen", "Central Germany", 12.22, 51.13),
]


def _t(id, name, category, emoji, color, unit, description, source):
    return {"id": id, "name": name, "category": category, "emoji": emoji, "icon": f"r-{id}", "color": color,
            "unit": unit, "description": description, "source": source}


TYPES = [
    _t("coal_plant", "Coal power plant", "energy", "🏭", "#5b5450", "MW",
       f"Lignite and hard-coal plants with at least {PLANT_MIN['coal_plant']:,} MW of coal units operating in 2020 "
       "(OPSD / BNetzA). Several have closed or gone into reserve since under the coal phase-out (Kohleausstieg).",
       "opsd_conventional"),
    _t("gas_plant", "Gas power plant", "energy", "🔥", "#e07a3f", "MW",
       f"Natural-gas plants with at least {PLANT_MIN['gas_plant']:,} MW of gas units operating in 2020 (OPSD / BNetzA).",
       "opsd_conventional"),
    _t("hydro", "Hydro plant", "energy", "💧", "#3f8fd0", "MW",
       f"Run-of-river and reservoir hydro plants of at least {PLANT_MIN['hydro']:,} MW (OPSD / BNetzA, 2020).",
       "opsd_conventional"),
    _t("pumped_storage", "Pumped storage", "energy", "🔋", "#5aa6c9", "MW",
       f"Pumped-storage plants of at least {PLANT_MIN['pumped_storage']:,} MW (OPSD / BNetzA, 2020).", "opsd_conventional"),
    _t("wind", "Offshore wind farm", "energy", "🌬️", "#9fd6e8", "MW",
       f"Offshore wind farms of at least {WIND_MIN:,} MW nameplate capacity listed in Wikidata. Drawn at sea, where "
       "they stand. Onshore wind (about 30,000 turbines) is too spread out to show as sites.", "wikidata"),
    _t("coal_mine", "Lignite mine", "mineral", "⛏️", "#6b5a43", "sites",
       "The nine open-pit lignite mines producing in 2024 in the Rhineland, Lusatian and Central German mining "
       "districts. Hand-picked by this project; positions approximate.", "curated"),
]
RANK = {t["id"]: i for i, t in enumerate(TYPES)}


def build() -> None:
    world = load_interim("_world")
    opsd = load_interim("opsd_conventional")
    wd = load_interim("wikidata")
    nuts = load_interim("gisco_nuts")
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner, county, counties = world["owner"], world["county"], world["counties"]
    abbr_of = [next(s["abbr"] for s in nuts["states"] if s["id"] == f) for f in world["states"]]
    abbr = {s["id"]: s["abbr"] for s in nuts["states"]}
    kreis_at = KreisLocator(nuts["counties"], proj)
    cities = {c["id"] for c in json.loads((WEB_DATA / "cities.json").read_text())}

    def place(lon, lat, at_sea=False):
        x, y = proj(lon, lat)
        cell = grid.cell_at(x, y)
        if cell < 0:
            return None
        if owner[cell] < 0 and not at_sea:
            cell = nearest_land(grid, owner, cell, x, y, -1, max_rings=3)
            if cell < 0:
                return None
        land = cell if owner[cell] >= 0 else nearest_land(grid, owner, cell, x, y, -1, max_rings=30)
        geo = kreis_at(x, y)
        if geo is None:  # offshore: the nearest home hex's Kreis
            geo = counties[county[land]] if land >= 0 and county[land] >= 0 else None
        return {"x": round(x, 1), "y": round(y, 1), "cell": cell,
                "state": abbr[geo[:3]] if geo else (abbr_of[owner[land]] if land >= 0 else None),
                "cbsa": geo if geo in cities else None}

    plants = defaultdict(lambda: {"units": [], "mw": defaultdict(float)})
    for u in opsd["units"]:
        if u["status"] != "operating" or u["fuel"] == "Nuclear":
            continue
        if u["technology"] == "Pumped storage":
            kind = "pumped_storage"
        elif u["fuel"] == "Hydro":
            kind = "hydro"
        elif u["fuel"] in COAL_FUELS:
            kind = "coal_plant"
        elif u["fuel"] == "Natural gas":
            kind = "gas_plant"
        else:
            continue
        key = (u["name"] or u["city"], round(u["lat"], 2), round(u["lon"], 2))
        p = plants[key]
        p["units"].append(u)
        p["mw"][kind] += u["mw"]

    items = []
    for (name, _, _), p in plants.items():
        qual = {k: mw for k, mw in p["mw"].items() if mw >= PLANT_MIN[k]}
        if not qual:
            continue
        kind = max(qual, key=qual.get)
        u0 = p["units"][0]
        lat = sum(u["lat"] for u in p["units"]) / len(p["units"])
        lon = sum(u["lon"] for u in p["units"]) / len(p["units"])
        pos = place(lon, lat)
        if not pos:
            continue
        fuels = sorted({COAL_FUELS.get(u["fuel"], u["fuel"].lower()) for u in p["units"]})
        n = sum(1 for u in p["units"])
        detail = f"{n} unit{'s' if n > 1 else ''}, {', '.join(fuels)}" + (f", {u0['company']}" if u0["company"] else "")
        others = {k: round(v) for k, v in p["mw"].items() if k != kind}
        if others:
            detail += "; also " + ", ".join(f"{v:,} MW {k.replace('_', ' ')}" for k, v in others.items())
        items.append({"type": kind, "name": name, **pos, "value": round(qual[kind]), "detail": detail})

    seen = set()
    for r in wd.get("offshore_wind", []):
        cap = float(r.get("cap") or 0)
        if cap < WIND_MIN or "lon" not in r or r["qid"] in seen:
            continue
        seen.add(r["qid"])
        pos = place(r["lon"], r["lat"], at_sea=True)
        if pos:
            items.append({"type": "wind", "name": r["label"], **pos, "value": round(cap), "detail": "Offshore wind farm"})
    for name, district, lon, lat in LIGNITE_MINES:
        pos = place(lon, lat)
        if pos:
            items.append({"type": "coal_mine", "name": f"Tagebau {name}", **pos, "value": None,
                          "detail": f"Open-pit lignite mine, {district} mining district", "curated": True})
    items.sort(key=lambda it: (RANK[it["type"]], -(it["value"] or 0)))

    national = {t["id"]: {"count": 0, "value": 0, "unit": t["unit"]} for t in TYPES}
    states: dict[str, dict] = {}
    for it in items:
        for bucket in (national, states.setdefault(it["state"], {})):
            b = bucket.setdefault(it["type"], {"count": 0, "value": 0, "unit": national[it["type"]]["unit"]})
            b["count"] += 1
            b["value"] = b["value"] + (it["value"] or 0)
    for t in TYPES:
        if t["unit"] == "sites":
            national[t["id"]]["value"] = None
            for s in states.values():
                if t["id"] in s:
                    s[t["id"]]["value"] = None
    write_web("resources.json", {
        "types": TYPES, "items": items,
        "summary": {"note": "Totals of the mapped sites only (each type's threshold applies), not Germany's total "
                            "generating capacity.", "national": national, "states": states},
    })
    print(f"    {len(items)} sites: " + ", ".join(f"{k} {v['count']}" for k, v in national.items()))
