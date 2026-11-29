"""counties.json: one row per Kreis (column-oriented), for the Explorer and the advisors' tables.

The metrics are computed by kreise.metrics(), exactly as the lenses use them. Land shares are the mean of the hex
shares over the Kreis's sample points. `cbsa` keeps usaciv's column name: the cities.json id of the city the Kreis
is (its own NUTS code) or null. `cell` is a representative land cell (the one under the Kreis centroid, else the
nearest land cell in its Land).
"""

from __future__ import annotations

import json
from collections import defaultdict

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, write_web
from .cities import centroid
from .econ import Stats
from .kreise import FIELDS
from .lenses import kreis_table
from .placement import nearest_land

REQUIRES = ["_world", "gisco_nuts", "eurostat_population", "eurostat_economy", "eurostat_society", "cities.json"]
PRODUCES = ["counties.json"]
LAND_KEYS = ["forest", "crop", "pasture", "developed"]


def build() -> None:
    world = load_interim("_world")
    nuts = load_interim("gisco_nuts")
    stats = Stats()
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner, pct = world["owner"], world["pct"]
    state_index = {fips: i for i, fips in enumerate(world["states"])}
    abbr = {s["id"]: s["abbr"] for s in nuts["states"]}
    by_id = {c["id"]: c for c in nuts["counties"]}
    cities = {c["id"] for c in json.loads((WEB_DATA / "cities.json").read_text())}

    kreise = kreis_table(world, nuts, stats, proj)
    land_sum = defaultdict(lambda: defaultdict(float))
    land_n = defaultdict(int)
    for i, s in enumerate(world["county_samples"]):
        if not world["cover"][i]:
            continue
        for k in s:
            if k >= 0:
                land_n[k] += 1
                for key in LAND_KEYS:
                    land_sum[k][key] += pct[key][i]

    keys = [f["key"] for f in FIELDS]
    rows = []
    for k, geoid in enumerate(world["counties"]):
        x, y = proj(*centroid(by_id[geoid]["rings"]))
        cell = grid.cell_at(x, y)
        if cell < 0 or owner[cell] != state_index.get(geoid[:3]):
            cell = nearest_land(grid, owner, max(cell, 0), x, y, state_index.get(geoid[:3], -1))
        land = [round(land_sum[k][key] / land_n[k] / 100, 3) if land_n[k] else None for key in LAND_KEYS]
        rows.append([geoid, by_id[geoid]["name"], abbr[geoid[:3]], *[kreise[k][key] for key in keys], *land,
                     geoid if geoid in cities else None, cell if cell >= 0 else None])

    land_fields = [{"key": key, "label": label, "format": "pct", "unit": "share of land", "higher_is": "neutral",
                    "source": "worldcover", "description": f"{label} share of the Kreis's land (ESA WorldCover 2021, mean over its hexes)."
                   + (" Counts every tree crown, including street trees, parks and gardens." if key == "forest" else "")
                   + (" Buildings and sealed surfaces only: gardens and parks are not counted." if key == "developed" else "")}
                   for key, label in zip(LAND_KEYS, ["Tree cover", "Cropland", "Grassland", "Built-up"])]
    text = lambda key, label, desc: {"key": key, "label": label, "format": "text", "unit": "", "higher_is": "neutral",
                                     "source": "gisco_nuts", "description": desc}
    fields = [text("geoid", "NUTS code", "NUTS 2021 code of the Kreis."), text("name", "Kreis", "Name of the Kreis."),
              text("state", "Land", "The Land (federal state) the Kreis belongs to."),
              *[{k: v for k, v in f.items() if k != "lens"} for f in FIELDS], *land_fields,
              text("cbsa", "City", "The city the Kreis is (kreisfreie Stadt), or empty."),
              {"key": "cell", "label": "Cell", "format": "int", "unit": "", "higher_is": "neutral", "source": "gisco_nuts",
               "description": "A representative map cell."}]
    write_web("counties.json", {
        "vintage": f"Eurostat regional statistics (population {stats.years['population']}, jobs {stats.years['jobs']}, GDP {stats.years['gdp']})",
        "fields": fields, "columns": [f["key"] for f in fields], "rows": rows,
    })
    print(f"    {len(rows)} Kreise × {len(fields)} columns")
