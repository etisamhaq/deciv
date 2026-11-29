"""Lenses: Kreis metrics spread onto hexes, plus land-cover lenses from the hexes themselves.

A hex's value is the population-weighted mean of the Kreise its 7 sample points fall in (usaciv's method): each
Kreis's population is spread over its hexes in proportion to how many of its sample points each hex holds, and a
Kreis no sample hits goes to the hex holding its centre.
"""

from __future__ import annotations

import math
from collections import Counter

from ..core.geo import MapProjection
from ..core.hexgrid import HexGrid
from ..core.store import load_interim, write_web
from .econ import Stats
from .kreise import FIELDS, kreis_area_km2, metrics
from .placement import nearest_land

REQUIRES = ["_world", "gisco_nuts", "eurostat_population", "eurostat_economy", "eurostat_society"]
PRODUCES = ["lenses.json"]

GROUPS = [
    {"id": "people", "name": "People"},
    {"id": "prosperity", "name": "Prosperity"},
    {"id": "work", "name": "Work"},
    {"id": "knowledge", "name": "Knowledge"},
    {"id": "life", "name": "Daily life"},
    {"id": "land", "name": "Land"},
]
REGION_NOTE = "Published only for the 38 NUTS 2 regions (Regierungsbezirke and similar): every Kreis shows its region's value."

# lens id → (metrics key, lens metadata). The FIELDS entry supplies unit, format, higher_is, source, description.
LENSES = {
    "growth": ("growth", {"group": "people", "name": "Growth", "icon": "l-density", "emoji": "📈", "scale": "linear",
                          "ramp": ["#67001f", "#d6604d", "#f4a582", "#f7f7f7", "#92c5de", "#4393c3", "#053061"],
                          "diverging": True}),
    "age": ("median_age", {"group": "people", "name": "Median age", "icon": "l-age", "emoji": "🎂", "scale": "linear",
                           "ramp": ["#00224e", "#35456c", "#666970", "#948e77", "#c8b866", "#fee838"]}),
    "old_age": ("old_age", {"group": "people", "name": "Old-age ratio", "icon": "l-age", "emoji": "👵", "scale": "linear",
                            "ramp": ["#0d0887", "#5c01a6", "#9c179e", "#cc4778", "#ed7953", "#fdb42f", "#f0f921"]}),
    "fertility": ("fertility", {"group": "people", "name": "Fertility", "icon": "l-people", "emoji": "👶", "scale": "linear",
                                "ramp": ["#2d004b", "#542788", "#8073ac", "#b2abd2", "#d8daeb", "#fee0b6"]}),
    "income": ("region_income", {"group": "prosperity", "name": "Income", "icon": "y-gold", "emoji": "💶",
                                 "scale": "linear", "note": REGION_NOTE,
                                 "ramp": ["#3a1c0b", "#7a4413", "#b8781f", "#e3b23c", "#f6e27f", "#fffbe0"]}),
    "gdp_capita": ("gdp_per_capita", {"group": "prosperity", "name": "GDP per resident", "icon": "i-finance", "emoji": "💰",
                                      "scale": "log",
                                      "note": "Counts output where the work is done but divides by residents: cities "
                                              "with many in-commuters look rich, their suburbs poor.",
                                      "ramp": ["#2a1a05", "#5c3a0a", "#93621a", "#c99733", "#ecc95e", "#fff3b5"]}),
    "unemployment": ("region_unemployment", {"group": "prosperity", "name": "Unemployment", "icon": "l-poverty",
                                             "emoji": "📉", "scale": "linear", "note": REGION_NOTE,
                                             "ramp": ["#03051a", "#4c1d4b", "#a11a5b", "#e83f3f", "#f69c73", "#faebdd"]}),
    "jobs_ratio": ("jobs_ratio", {"group": "work", "name": "Jobs per resident", "icon": "l-commute", "emoji": "🏢",
                                  "scale": "linear",
                                  "ramp": ["#2b0b1e", "#5e1742", "#93275f", "#c84f7c", "#ea8fa8", "#fbd9e1"]}),
    "manufacturing": ("manufacturing", {"group": "work", "name": "Manufacturing", "icon": "y-production", "emoji": "🏭",
                                        "scale": "linear",
                                        "ramp": ["#1a0e05", "#4a250c", "#80431a", "#b86b2d", "#e09a57", "#f8d5a8"]}),
    "public": ("public_share", {"group": "work", "name": "Public services", "icon": "l-uninsured", "emoji": "🏛️",
                                "scale": "linear",
                                "ramp": ["#081d2b", "#0f3b57", "#1d6087", "#3f8bb5", "#86bddb", "#dcf0fa"]}),
    "bachelors": ("region_tertiary", {"group": "knowledge", "name": "Degrees", "icon": "l-degrees", "emoji": "🎓",
                                      "scale": "linear", "note": REGION_NOTE,
                                      "ramp": ["#08203e", "#0f4c81", "#2a7fc1", "#5fa8e0", "#a6d1f2", "#eaf5ff"]}),
    "science": ("science_share", {"group": "knowledge", "name": "Knowledge jobs", "icon": "y-science", "emoji": "🔬",
                                  "scale": "linear",
                                  "ramp": ["#1a0a2e", "#3f1d6b", "#6a3fa0", "#9a72c9", "#c9a9e6", "#f3e8ff"]}),
    "life": ("region_life_exp", {"group": "life", "name": "Life expectancy", "icon": "l-amenities", "emoji": "❤️",
                                 "scale": "linear", "note": REGION_NOTE,
                                 "ramp": ["#1a0505", "#4a0f0f", "#80201a", "#b8452b", "#e07b54", "#f9c9a8"]}),
    "tourism": ("tourism", {"group": "life", "name": "Tourism", "icon": "l-tourism", "emoji": "🧳", "scale": "log",
                            "ramp": ["#04202a", "#0b4a5c", "#127a8a", "#3fa9a8", "#8fd3c1", "#e5f7ee"]}),
}
LAND_LENSES = {
    "forest": (["forest"], {"name": "Tree cover", "icon": "l-forest", "emoji": "🌲",
                            "ramp": ["#0b1f0f", "#14401c", "#1f6b2b", "#3a9443", "#7fc07a", "#d5efcd"],
                            "description": "Share of the hex's land under tree crowns (ESA WorldCover class 10): forests, "
                                           "but also street trees, parks and gardens, so leafy cities such as Berlin "
                                           "score high."}),
    "farmland": (["crop", "pasture"], {"name": "Farmland", "icon": "l-farmland", "emoji": "🚜",
                                       "ramp": ["#141d05", "#2f4510", "#557019", "#84a02a", "#b8cf55", "#eef7b8"],
                                       "description": "Share of the hex's land that is cropland or grassland (WorldCover 40 + 30; "
                                                      "in Germany grassland is almost all meadow and pasture)."}),
    "developed": (["developed"], {"name": "Built-up", "icon": "l-developed", "emoji": "🏙️",
                                  "ramp": ["#121218", "#2c2c3c", "#4b4b66", "#727294", "#a3a3c2", "#e2e2f0"],
                                  "description": "Share of the hex's land covered by buildings, roads and other sealed "
                                                 "surfaces (WorldCover 50). Gardens and parks are not counted."}),
}
DOMAIN_NOTE = " Colours span the 2nd–98th percentile of hexes; values beyond are drawn at the end colours."


def nice(v: float, up: bool) -> float:
    if v == 0:
        return 0.0
    mag = 10 ** math.floor(math.log10(abs(v)))
    step = mag / 4
    return (math.ceil if up else math.floor)(v / step) * step


def percentile_domain(values: list, log: bool) -> list[float] | None:
    vals = sorted(v for v in values if v is not None and (v > 0 or not log))
    if not vals:
        return None
    lo, hi = vals[int(0.02 * (len(vals) - 1))], vals[int(0.98 * (len(vals) - 1))]
    lo, hi = round(nice(lo, False), 6), round(nice(hi, True), 6)
    return [lo, hi] if hi > lo else [lo, round(nice(vals[-1], True), 6)]


def kreis_table(world, nuts, stats, proj) -> list[dict | None]:
    """metrics() for every world county, aligned with world["counties"]."""
    by_id = {c["id"]: c for c in nuts["counties"]}
    return [metrics(stats, g, kreis_area_km2(by_id[g]["rings"], proj)) for g in world["counties"]]


def hex_weights(world, nuts, kreise, proj, grid):
    """Per hex, [(county index, population share)], plus the residents per km² of each hex."""
    owner, samples = world["owner"], world["county_samples"]
    hex_area = 1.5 * math.sqrt(3) * grid.radius**2
    total_hits = Counter(k for s in samples for k in s if k >= 0)
    state_index = {fips: i for i, fips in enumerate(world["states"])}
    by_id = {c["id"]: c for c in nuts["counties"]}
    small_by_cell: dict[int, list[int]] = {}
    for k, geoid in enumerate(world["counties"]):
        if total_hits[k] or not kreise[k]["population"]:
            continue
        from .cities import centroid
        x, y = proj(*centroid(by_id[geoid]["rings"]))
        cell = grid.cell_at(x, y)
        if cell < 0 or not samples[cell]:
            cell = nearest_land(grid, owner, max(cell, 0), x, y, state_index.get(geoid[:3], -1))
        if cell >= 0:
            small_by_cell.setdefault(cell, []).append(k)
    weights = [[] for _ in range(grid.size)]
    density = [None] * grid.size
    for i, s in enumerate(samples):
        if not s:
            continue
        parts = [(k, kreise[k]["population"] * hits / total_hits[k])
                 for k, hits in Counter(x for x in s if x >= 0).items() if kreise[k]["population"]]
        parts += [(k, kreise[k]["population"]) for k in small_by_cell.get(i, [])]
        land = sum(1 for x in s if x >= 0) or 1
        weights[i] = parts
        if parts:
            density[i] = round(sum(p for _, p in parts) / (hex_area * land / len(s)), 2)
    return weights, density, sum(len(v) for v in small_by_cell.values())


def spread(weights, cvals: list, digits: int) -> list:
    out = [None] * len(weights)
    for i, parts in enumerate(weights):
        vals = [(cvals[k], p) for k, p in parts if cvals[k] is not None]
        wsum = sum(p for _, p in vals)
        if wsum:
            out[i] = round(sum(v * p for v, p in vals) / wsum, digits)
    return out


def build() -> None:
    world = load_interim("_world")
    nuts = load_interim("gisco_nuts")
    stats = Stats()
    proj = MapProjection(**world["projection"])
    grid = HexGrid(**world["grid"])
    owner = world["owner"]

    kreise = kreis_table(world, nuts, stats, proj)
    weights, density, small = hex_weights(world, nuts, kreise, proj, grid)
    on_hexes = sum(p for parts in weights for _, p in parts)
    total = sum(k["population"] or 0 for k in kreise)
    print(f"    population on hexes {on_hexes:,.0f} of {total:,.0f} ({on_hexes / total:.4%}); {small} Kreise smaller than their samples")

    field = {f["key"]: f for f in FIELDS}
    lenses = [{
        "id": "density", "group": "people", "name": "Population", "icon": "l-people", "emoji": "👥",
        "unit": "people / km²", "format": "int", "scale": "log", "higher_is": "neutral",
        "ramp": ["#1b1035", "#4b2377", "#9a3b8a", "#e0645e", "#f9b24a", "#fff3a8"],
        "source": "eurostat_population",
        "description": "Residents per km² of land. Each Kreis's population (Eurostat demo_r_pjanaggr3) is spread over "
                       "its hexes in proportion to how much of the Kreis each hex covers.",
        "values": density,
    }]
    for lid, (key, meta) in LENSES.items():
        f = field[key]
        digits = 4 if f["format"] == "pct" else (0 if f["format"] == "eur" else 2)
        lens = {"id": lid, **meta, "unit": f["unit"], "format": f["format"], "higher_is": f["higher_is"],
                "source": f["source"], "description": f["description"],
                "values": spread(weights, [k[key] for k in kreise], digits)}
        if meta.get("diverging"):
            vals = [abs(v) for v in lens["values"] if v is not None]
            m = sorted(vals)[int(0.98 * (len(vals) - 1))] if vals else 0.05
            m = round(nice(m, True), 4)
            lens["domain"] = [-m, m]
            lens.pop("diverging")
            lens["description"] += f" Colours are centred on zero and span ±{m:.0%} (98% of hexes)."
        lenses.append(lens)
    pct, cover = world["pct"], world["cover"]
    for lid, (keys, meta) in LAND_LENSES.items():
        values = [round(sum(pct[k][i] for k in keys) / 100, 2) if owner[i] >= 0 and cover[i] else None
                  for i in range(grid.size)]
        lenses.append({"id": lid, "group": "land", **meta, "unit": "share of land", "format": "pct", "scale": "linear",
                       "higher_is": "neutral", "source": "worldcover", "values": values})
    for lens in lenses:
        if "domain" not in lens:
            lens["domain"] = percentile_domain(lens["values"], lens["scale"] == "log")
            lens["description"] += DOMAIN_NOTE
    empty = [l["id"] for l in lenses if not l["domain"]]
    if empty:
        print(f"    ! lenses without values dropped: {empty}")
        lenses = [l for l in lenses if l["domain"]]
    groups = [g for g in GROUPS if any(l["group"] == g["id"] for l in lenses)]
    write_web("lenses.json", {
        "vintage": f"Eurostat regional statistics (population {stats.years['population']}, jobs {stats.years['jobs']}, "
                   f"GDP {stats.years['gdp']}); ESA WorldCover 2021",
        "groups": groups, "lenses": lenses,
    })
    print(f"    {len(lenses)} lenses")


def check(web_dir) -> list[tuple[str, str]]:
    import json
    d = json.loads((web_dir / "lenses.json").read_text())
    out = []
    for l in d["lenses"]:
        n = sum(v is not None for v in l["values"])
        out.append(("PASS" if n else "FAIL", f"lens {l['id']}: {n} hexes with values"))
    return out
