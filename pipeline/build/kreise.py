"""Per-Kreis metrics shared by lenses.json (spread onto hexes) and counties.json (the Explorer's table).

Figures Eurostat publishes only for the 38 NUTS 2 regions (household income, unemployment, degrees, life
expectancy) are given to each Kreis from its region, and the field says so ("region_" prefix, a `level` of "NUTS 2"),
so a lens never pretends to show a Kreis-level number it does not have.
"""

from __future__ import annotations

import math

from ..core.geo import MapProjection
from .econ import Stats


def ring_area_km2(ring, proj: MapProjection) -> float:
    pts = [proj(lon, lat) for lon, lat in ring]
    return abs(sum(x0 * y1 - x1 * y0 for (x0, y0), (x1, y1) in zip(pts, pts[1:] + pts[:1]))) / 2


def kreis_area_km2(rings, proj: MapProjection) -> float:
    """Area of a (multi)polygon on the equal-area map projection. Holes are rings inside the outer ring; GISCO's
    outlines have no holes for German Kreise except enclaves, which are separate Kreise anyway."""
    return sum(ring_area_km2(r, proj) for r in rings)


def _div(a, b, digits=4):
    return round(a / b, digits) if a is not None and b else None


# key → field metadata (the lens/Explorer column), in display order. `lens` = the lens id when the metric is a lens.
FIELDS = [
    {"key": "population", "label": "Population", "format": "int", "unit": "people", "higher_is": "neutral",
     "source": "eurostat_population", "description": "Residents on 1 January (demo_r_pjanaggr3)."},
    {"key": "land_km2", "label": "Area", "format": "km2", "unit": "km²", "higher_is": "neutral", "source": "gisco_nuts",
     "description": "Area of the Kreis outline (GISCO NUTS 2021, 1:3M, measured on the equal-area map projection)."},
    {"key": "density", "label": "Density", "format": "int", "unit": "people / km²", "higher_is": "neutral",
     "source": "eurostat_population", "description": "Residents ÷ area."},
    {"key": "growth", "label": "Population change", "format": "pct", "unit": "change since 1 Jan 2023",
     "higher_is": "neutral", "source": "eurostat_population", "lens": "growth",
     "description": "Population change from 1 January 2023 to the latest 1 January (demo_r_pjanaggr3). Starts in 2023, "
                    "the first year on the 2022 census basis: earlier figures are not comparable."},
    {"key": "median_age", "label": "Median age", "format": "years", "unit": "years", "higher_is": "neutral",
     "source": "eurostat_population", "lens": "age", "description": "Median age of residents (demo_r_pjanind3)."},
    {"key": "old_age", "label": "Old-age ratio", "format": "pct", "unit": "people 65+ per person aged 15-64",
     "higher_is": "neutral", "source": "eurostat_population", "lens": "old_age",
     "description": "Old-age dependency ratio: residents aged 65+ ÷ residents aged 15-64 (demo_r_pjanind3 OLDDEP1)."},
    {"key": "fertility", "label": "Fertility", "format": "float", "unit": "children per woman", "higher_is": "neutral",
     "source": "eurostat_population", "lens": "fertility",
     "description": "Total fertility rate: children a woman would have at this year's age-specific birth rates (demo_r_find3)."},
    {"key": "gdp", "label": "GDP", "format": "eur", "unit": "€ per year", "higher_is": "good", "source": "eurostat_economy",
     "description": "Gross domestic product at current prices, where the work is done (nama_10r_3gdp)."},
    {"key": "gdp_per_capita", "label": "GDP per resident", "format": "eur", "unit": "€ per resident", "higher_is": "good",
     "source": "eurostat_economy", "lens": "gdp_capita",
     "description": "GDP ÷ residents (nama_10r_3gdp EUR_HAB). High in places many people commute into, low in commuter suburbs."},
    {"key": "employed", "label": "Jobs", "format": "int", "unit": "persons employed", "higher_is": "good",
     "source": "eurostat_economy", "description": "Persons employed, counted at the place of work (nama_10r_3empers)."},
    {"key": "jobs_ratio", "label": "Jobs per resident", "format": "float", "unit": "jobs per resident",
     "higher_is": "neutral", "source": "eurostat_economy", "lens": "jobs_ratio",
     "description": "Jobs located in the Kreis ÷ its residents. Above ~0.6 the Kreis draws commuters in; below ~0.4 "
                    "its residents mostly work elsewhere."},
    {"key": "manufacturing", "label": "Manufacturing jobs", "format": "pct", "unit": "share of jobs", "higher_is": "neutral",
     "source": "eurostat_economy", "lens": "manufacturing", "description": "Manufacturing (NACE C) ÷ all jobs."},
    {"key": "science_share", "label": "Knowledge-service jobs", "format": "pct", "unit": "share of jobs", "higher_is": "neutral",
     "source": "eurostat_economy", "lens": "science",
     "description": "Finance, real estate, professional, scientific, technical and support services (NACE K-N) ÷ all jobs."},
    {"key": "public_share", "label": "Public-service jobs", "format": "pct", "unit": "share of jobs", "higher_is": "neutral",
     "source": "eurostat_economy", "lens": "public",
     "description": "Public administration, education, health, arts and other services (NACE O-U) ÷ all jobs."},
    {"key": "tourism", "label": "Tourist nights", "format": "float", "unit": "nights per resident per year",
     "higher_is": "neutral", "source": "eurostat_society", "lens": "tourism",
     "description": "Nights spent in hotels, holiday homes and campsites (tour_occ_nin3, establishments with 10+ beds) ÷ residents."},
    {"key": "region_income", "label": "Household income (region)", "format": "eur", "unit": "€ per resident per year",
     "higher_is": "good", "source": "eurostat_economy", "lens": "income", "level": "NUTS 2",
     "description": "Disposable income of private households per resident, of the Kreis's NUTS 2 region (nama_10r_2hhinc)."},
    {"key": "region_unemployment", "label": "Unemployment (region)", "format": "pct", "unit": "share of the labour force",
     "higher_is": "bad", "source": "eurostat_economy", "lens": "unemployment", "level": "NUTS 2",
     "description": "Unemployment rate, ages 15-74, of the Kreis's NUTS 2 region (lfst_r_lfu3rt, Labour Force Survey)."},
    {"key": "region_tertiary", "label": "Degrees (region)", "format": "pct", "unit": "share of 25-64 year-olds",
     "higher_is": "good", "source": "eurostat_society", "lens": "bachelors", "level": "NUTS 2",
     "description": "Share of 25-64 year-olds with tertiary education (ISCED 5-8: university, Meister/Techniker and "
                    "similar), of the Kreis's NUTS 2 region (edat_lfse_04)."},
    {"key": "region_life_exp", "label": "Life expectancy (region)", "format": "years", "unit": "years at birth",
     "higher_is": "good", "source": "eurostat_population", "lens": "life", "level": "NUTS 2",
     "description": "Life expectancy at birth of the Kreis's NUTS 2 region (demo_r_mlifexp)."},
]


def metrics(stats: Stats, geoid: str, area_km2: float | None) -> dict:
    """Every FIELDS key for one Kreis (None = no data)."""
    pop_y, jobs_y = stats.years["population"], stats.years["jobs"]
    pop = stats.at("demo_r_pjanaggr3", "TOTAL", geoid, pop_y)
    gdp_m = stats.at("nama_10r_3gdp", "MIO_EUR", geoid, stats.years["gdp"])
    emp = stats.at("nama_10r_3empers", "TOTAL", geoid, jobs_y)
    def share(*codes):
        vals = [stats.at("nama_10r_3empers", c, geoid, jobs_y) for c in codes]
        return None if emp is None or any(v is None for v in vals) else round(sum(vals) / emp, 4)
    nights, _ = stats.newest("tour_occ_nin3", "value", geoid)
    reg = geoid[:4]
    inc, _ = stats.newest("nama_10r_2hhinc", "value", reg)
    un, _ = stats.newest("lfst_r_lfu3rt", "value", reg)
    ter, _ = stats.newest("edat_lfse_04", "value", reg)
    life, _ = stats.newest("demo_r_mlifexp", "value", reg)
    age, _ = stats.newest("demo_r_pjanind3", "MEDAGEPOP|YR", geoid)
    old, _ = stats.newest("demo_r_pjanind3", "OLDDEP1|PC", geoid)
    fert, _ = stats.newest("demo_r_find3", "NR", geoid)
    return {
        "population": pop,
        "land_km2": round(area_km2, 1) if area_km2 else None,
        "density": round(pop / area_km2, 1) if pop and area_km2 else None,
        "growth": stats.growth(geoid),
        "median_age": age,
        "old_age": round(old / 100, 4) if old is not None else None,
        "fertility": fert,
        "gdp": round(gdp_m * 1e6) if gdp_m is not None else None,
        "gdp_per_capita": round(gdp_m * 1e6 / pop) if gdp_m is not None and pop else None,
        "employed": round(emp * 1000) if emp is not None else None,
        "jobs_ratio": _div(emp * 1000 if emp is not None else None, pop, 3),
        "manufacturing": share("C"),
        "science_share": share("K-N"),
        "public_share": share("O-U"),
        "tourism": round(nights / pop, 2) if nights is not None and pop else None,
        "region_income": round(inc) if inc is not None else None,
        "region_unemployment": round(un / 100, 4) if un is not None else None,
        "region_tertiary": round(ter / 100, 4) if ter is not None else None,
        "region_life_exp": life,
    }
