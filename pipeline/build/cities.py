"""Cities = the Kreise that are cities: kreisfreie Städte, Stadtkreise, the city-states and the three city-regions.

Germany publishes its economic statistics by Kreis (NUTS 3). A kreisfreie Stadt is a city and a Kreis at once, so
its population, jobs and GDP are exactly the city's. Large towns inside a Landkreis (Neuss, Paderborn, Göttingen…)
have no Kreis of their own and so no banner; their numbers are part of their Landkreis. The three city-regions
(Region Hannover, Städteregion Aachen, Regionalverband Saarbrücken) merged a city with its surrounding Kreis: they are
mapped as Hannover, Aachen and Saarbrücken and say so in `full`.

Each city keeps its true position (the Wikidata coordinate of the city, else the Kreis centroid) and gets one land
cell for its banner, nudged to a free neighbour when a bigger city already holds it (same rules as usaciv).
"""

from __future__ import annotations

import re

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.store import load_interim, write_web
from .econ import GVA_INDUSTRIES, INDUSTRIES, YIELDS, Stats
from .placement import add_ranks, footprints, free_cell, nearest_land

REQUIRES = ["_world", "gisco_nuts", "eurostat_population", "eurostat_economy", "eurostat_society", "wikidata"]
PRODUCES = ["cities.json", "nation.json"]

CAPITAL = "DE300"  # Berlin
CITY_STATES = {"DE300": "Berlin", "DE600": "Hamburg"}
CITY_REGIONS = {"DE929": "Hannover", "DEA2D": "Aachen", "DEC01": "Saarbrücken"}
CITY_SUFFIX = re.compile(r", (Kreisfreie Stadt|Stadtkreis)$")
# Map labels: drop the river / region qualifier ("Frankfurt am Main" → "Frankfurt"), except where it tells two
# cities apart (Frankfurt (Oder)).
SHORT_KEEP = {"Frankfurt (Oder)"}
SHORT_RULE = re.compile(r" (am|an der|im|in der|i\. ?d\.|a\. ?d\.|i\.|a\.) .*$| \([^)]*\)$")


def short_name(name: str) -> str:
    return name if name in SHORT_KEEP else SHORT_RULE.sub("", name).strip()


def city_kreise(counties: list[dict]) -> dict[str, tuple[str, str]]:
    """NUTS 3 id → (official name, kind) for every Kreis that is a city."""
    out = {}
    for c in counties:
        cid, name = c["id"], c["name"]
        if cid in CITY_STATES:
            out[cid] = (CITY_STATES[cid], "City-state")
        elif cid in CITY_REGIONS:
            out[cid] = (CITY_REGIONS[cid], name)
        elif m := CITY_SUFFIX.search(name):
            out[cid] = (CITY_SUFFIX.sub("", name), m.group(1))
    return out


def centroid(rings) -> tuple[float, float]:
    """Area-weighted centroid (lon, lat) of the largest ring."""
    ring = max(rings, key=len)
    a = cx = cy = 0.0
    for (x0, y0), (x1, y1) in zip(ring, ring[1:] + ring[:1]):
        f = x0 * y1 - x1 * y0
        a += f
        cx += (x0 + x1) * f
        cy += (y0 + y1) * f
    if abs(a) < 1e-12:
        return ring[0]
    return cx / (3 * a), cy / (3 * a)


def build() -> None:
    world = load_interim("_world")
    nuts = load_interim("gisco_nuts")
    wd = load_interim("wikidata")
    stats = Stats()
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner = world["owner"]
    state_index = {fips: i for i, fips in enumerate(world["states"])}
    land_names = {s["id"]: s for s in nuts["states"]}

    coords: dict[str, tuple[float, float]] = {}
    for r in wd["nuts3"]:
        if "lon" in r:
            coords.setdefault(r["nuts"], (r["lon"], r["lat"]))  # first (usually the current) item wins
    kinds = city_kreise(nuts["counties"])
    by_id = {c["id"]: c for c in nuts["counties"]}

    cities, no_coord = [], []
    for cid, (name, kind) in kinds.items():
        econ = stats.economy(cid, region_geo=cid[:4])
        if not econ["population"]:
            continue
        lon, lat = coords.get(cid) or centroid(by_id[cid]["rings"])
        if cid not in coords:
            no_coord.append(name)
        x, y = proj(lon, lat)
        land = land_names[cid[:3]]
        cities.append({
            "id": cid,
            "name": short_name(name),
            "full": name if kind in ("Kreisfreie Stadt", "Stadtkreis", "City-state") else f"{name} ({kind})",
            "kind": kind,
            "states": [land["abbr"]],
            "metro": True,
            "capital": cid == CAPITAL,
            "x": round(x, 1),
            "y": round(y, 1),
            "cell": grid.cell_at(x, y),
            **econ,
            "growth": stats.growth(cid),
            "growth_years": stats.growth_years,
            "counties": [cid],
            "pop_series": stats.pop_series(cid),
        })
    cities.sort(key=lambda c: -c["population"])

    taken: set[int] = set()
    snapped, moved, shared = [], [], []
    for c in cities:
        state = state_index.get(c["id"][:3], -1)
        cell = c["cell"]
        if cell < 0 or owner[cell] < 0:
            cell = nearest_land(grid, owner, max(cell, 0), c["x"], c["y"], state)
            snapped.append(c["name"])
        if cell in taken:
            alt = free_cell(grid, owner, taken, cell, c["x"], c["y"], state)
            if alt is None:
                shared.append(c["name"])
            else:
                cell = alt
                moved.append(c["name"])
        taken.add(cell)
        c["cell"] = cell

    feet = footprints(world, {c["id"]: c["counties"] for c in cities})
    for c in cities:
        c["footprint"] = sorted(feet.get(c["id"], set()) | {c["cell"]})
    add_ranks(cities)

    print(f"    {len(cities)} cities (Kreise that are cities); population year {stats.years['population']}, "
          f"jobs {stats.years['jobs']}, GDP {stats.years['gdp']}")
    for label, items in (("placed at the Kreis centroid (no Wikidata point)", no_coord),
                         ("snapped off water/foreign cells", snapped), ("moved to a free neighbouring cell", moved),
                         ("still sharing a cell", shared)):
        if items:
            print(f"    {len(items)} {label}: {', '.join(items[:8])}{' …' if len(items) > 8 else ''}")

    nation = stats.economy("DE")
    nation["growth"] = stats.growth("DE")
    nation["growth_years"] = stats.growth_years
    write_web("cities.json", cities)
    write_web("nation.json", {
        "vintage": f"Eurostat regional statistics · population 1 Jan {stats.years['population']}",
        "year": int(stats.years["population"]),
        "jobs_year": int(stats.years["jobs"]),
        "gdp_vintage": f"Eurostat nama_10r_3gdp, {stats.years['gdp']}",
        "currency": "EUR",
        "nation": nation,
        "yields": YIELDS,
        "industries": {k: label for k, (_, label) in INDUSTRIES.items()},
        "gdp_industries": {k: label for k, (_, label) in GVA_INDUSTRIES.items()},
    })
