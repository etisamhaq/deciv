"""The game-concept → real-data mapping for Germany, in one place (the German twin of usaciv's yields.py).

Every region's economic profile (a Kreis, a city, a Land, the nation) comes from the same Eurostat tables, so
cities, Länder and the national top bar always agree. Gold is GDP; Food, Production, Science and Culture count
persons employed by industry, **at the place of work** (regional accounts), not where workers live.
"""

from __future__ import annotations

from ..core.country import COUNTRY_CODE
from ..core.store import load_interim, load_interim_payload

# Employment and gross value added by industry. At Kreis level Eurostat publishes services only in three broad
# groups (G-J, K-N, O-U), so these seven groups are what every Kreis, city, Land and the nation share. The keys are
# disjoint and add up to the total: "mining_energy" is B-E minus manufacturing (C).
INDUSTRIES = {
    "agriculture": ("A", "Agriculture, forestry & fishing"),
    "mining_energy": ("B-E-C", "Mining, energy, water & waste"),
    "manufacturing": ("C", "Manufacturing"),
    "construction": ("F", "Construction"),
    "trade_transport_info": ("G-J", "Trade, transport, hospitality, information & communication"),
    "finance_business": ("K-N", "Finance, real estate, professional, scientific & support services"),
    "public_other": ("O-U", "Public administration, education, health, arts & other services"),
}
GVA_INDUSTRIES = INDUSTRIES

YIELDS = [
    {"key": "food", "icon": "y-food", "emoji": "🌾", "label": "Food", "color": "#7fbf3f", "unit": "workers",
     "industries": ["agriculture"],
     "description": "Persons employed in agriculture, forestry & fishing (NACE A), counted at the place of work "
                    "(Eurostat regional accounts, nama_10r_3empers)."},
    {"key": "production", "icon": "y-production", "emoji": "⚙️", "label": "Production", "color": "#d9823b",
     "unit": "workers", "industries": ["manufacturing", "mining_energy", "construction"],
     "description": "Persons employed in industry (mining, manufacturing, energy, water: NACE B-E) and construction "
                    "(F), counted at the place of work (nama_10r_3empers)."},
    {"key": "gold", "icon": "y-gold", "emoji": "💰", "label": "Gold", "color": "#f2c94c", "unit": "eur",
     "industries": [],
     "description": "Gross domestic product per year at current prices, in euro, where the work is done (Eurostat "
                    "nama_10r_3gdp). A city's GDP is that of its own Kreis."},
    {"key": "science", "icon": "y-science", "emoji": "🔬", "label": "Science", "color": "#4fa3e0",
     "unit": "workers", "industries": ["finance_business"],
     "description": "Persons employed in knowledge and business services: finance & insurance, real estate, and "
                    "professional, scientific, technical and support services (NACE K-N), counted at the place of "
                    "work (nama_10r_3empers). Eurostat does not split this group, or publish ICT jobs, at Kreis level; "
                    "university staff count in public services."},
    {"key": "culture", "icon": "y-culture", "emoji": "🎭", "label": "Culture", "color": "#b07ce0",
     "unit": "nights", "industries": [],
     "description": "Nights spent by guests in tourist accommodation per year (hotels, holiday homes, campsites with "
                    "10+ beds; Eurostat tour_occ_nin3): how many visitors a place draws."},
]


# Population figures from 1 January 2023 on are based on the 2022 census (Zensus 2022), earlier ones on the 2011
# census: Köln "lost" 5% overnight. Growth and population series therefore start in 2023, the first census-based year.
GROWTH_START = "2023"


class Stats:
    """Eurostat tables with year selection. `at(table, slice, geo)` → value in the chosen year, or None."""

    def __init__(self):
        pop = load_interim_payload("eurostat_population")
        eco = load_interim_payload("eurostat_economy")
        soc = load_interim("eurostat_society")
        self.vintage = {"population": pop["vintage"], "economy": eco["vintage"]}
        self.t = {**pop["data"]["tables"], **eco["data"]["tables"], **soc["tables"]}
        self.years = {
            "population": self.latest("demo_r_pjanaggr3", "TOTAL"),
            "jobs": self.latest("nama_10r_3empers", "A"),  # the narrowest slice decides: every industry that year
            "tourism": self.latest("tour_occ_nin3", "value"),
            "gdp": self.latest("nama_10r_3gdp", "MIO_EUR"),
            "gva": self.latest("nama_10r_3gva", "A"),
        }

    def series(self, table: str, slc: str, geo: str) -> dict:
        return self.t.get(table, {}).get(slc, {}).get(geo, {})

    def latest(self, table: str, slc: str, min_share: float = 0.95) -> str | None:
        """The newest year in which the nation and ≥ 95% of the regions of the table's finest level have a value."""
        by_geo = self.t.get(table, {}).get(slc, {})
        if not by_geo:
            return None
        finest = max(len(g) for g in by_geo)
        regions = [g for g in by_geo if len(g) == finest]
        years = sorted({y for g in by_geo.values() for y in g}, reverse=True)
        for y in years:
            have = sum(1 for g in regions if by_geo[g].get(y) is not None)
            if have >= min_share * len(regions) and by_geo.get(COUNTRY_CODE, {}).get(y, 1) is not None:
                return y
        return None

    def at(self, table: str, slc: str, geo: str, year: str | None):
        return self.series(table, slc, geo).get(year) if year else None

    def newest(self, table: str, slc: str, geo: str) -> tuple[float | None, str | None]:
        s = self.series(table, slc, geo)
        ys = [y for y in sorted(s) if s[y] is not None]
        return (s[ys[-1]], ys[-1]) if ys else (None, None)

    # --- the economic profile ------------------------------------------------------------------------------------

    def _jobs(self, geo: str) -> dict:
        y = self.years["jobs"]
        def get(code):
            if code == "B-E-C":
                be, c = self.at("nama_10r_3empers", "B-E", geo, y), self.at("nama_10r_3empers", "C", geo, y)
                return None if be is None or c is None else max(be - c, 0.0)
            return self.at("nama_10r_3empers", code, geo, y)
        return {k: (None if (v := get(code)) is None else round(v * 1000)) for k, (code, _) in INDUSTRIES.items()}

    def _gva(self, geo: str) -> dict | None:
        y = self.years["gva"]
        def get(code):
            if code == "B-E-C":
                be, c = self.at("nama_10r_3gva", "B-E", geo, y), self.at("nama_10r_3gva", "C", geo, y)
                return None if be is None or c is None else max(be - c, 0.0)
            return self.at("nama_10r_3gva", code, geo, y)
        out = {k: (None if (v := get(code)) is None else round(v * 1e6)) for k, (code, _) in GVA_INDUSTRIES.items()}
        return out if any(v is not None for v in out.values()) else None

    def economy(self, geo: str, region_geo: str | None = None) -> dict:
        """Yields + profile for a NUTS code. `region_geo` (a NUTS 2/1 code) supplies the figures published only for
        larger regions (unemployment, household income); a Kreis gets them as `region_*` fields, never as its own."""
        jobs = self._jobs(geo)
        gdp_m = self.at("nama_10r_3gdp", "MIO_EUR", geo, self.years["gdp"])
        gdp = round(gdp_m * 1e6) if gdp_m is not None else None
        yields = {}
        nights = self.nights(geo)
        for y in YIELDS:
            if y["key"] == "gold":
                yields["gold"] = gdp
            elif y["key"] == "culture":
                yields["culture"] = round(nights) if nights is not None else None
            else:
                vals = [jobs[k] for k in y["industries"]]
                yields[y["key"]] = None if any(v is None for v in vals) else sum(vals)
        emp = self.at("nama_10r_3empers", "TOTAL", geo, self.years["jobs"])
        own = region_geo is None
        unemp, unemp_year = self.newest("lfst_r_lfu3rt", "value", region_geo or geo)
        inc, inc_year = self.newest("nama_10r_2hhinc", "value", region_geo or geo)
        pop = self.at("demo_r_pjanaggr3", "TOTAL", geo, self.years["population"])
        gva = self._gva(geo)
        return {
            "population": pop,
            "yields": yields,
            "jobs": jobs,
            "employed": round(emp * 1000) if emp is not None else None,
            "gdp": gdp,
            "gdp_year": int(self.years["gdp"]) if self.years["gdp"] else None,
            "gdp_per_capita": round(gdp / pop) if gdp and pop else None,
            "gdp_by_industry": gva,  # gross value added (excludes taxes on products), so it sums below `gdp`
            "gva_year": int(self.years["gva"]) if gva and self.years["gva"] else None,
            "gdp_undisclosed": None,
            "gdp_estimated": None,
            "unemployment": round(unemp / 100, 4) if own and unemp is not None else None,
            "unemployment_year": int(unemp_year) if own and unemp_year else None,
            "hh_income": round(inc) if own and inc is not None else None,  # disposable income per inhabitant, €
            "hh_income_year": int(inc_year) if own and inc_year else None,
            "region_unemployment": round(unemp / 100, 4) if not own and unemp is not None else None,
            "region_hh_income": round(inc) if not own and inc is not None else None,
            "region": region_geo,
            # usaciv fields with no German Kreis-level source: kept as null so shared UI code stays simple.
            "median_income": None, "median_rent": None, "home_value": None, "rent_burden": None,
        }

    def nights(self, geo: str) -> float | None:
        """Tourist nights in the tourism year; a Land or the nation without its own figure sums its Kreise."""
        y = self.years["tourism"]
        v = self.at("tour_occ_nin3", "value", geo, y)
        if v is not None or len(geo) >= 5:
            return v
        # Sum the Kreise reporting that year (the table still lists 7 Thuringian codes abolished in 2021, without data).
        vals = [v for g, s in self.t["tour_occ_nin3"]["value"].items()
                if len(g) == 5 and g.startswith(geo) and (v := s.get(y)) is not None]
        return sum(vals) if vals else None

    def growth(self, geo: str, start: str = GROWTH_START) -> float | None:
        end = self.years["population"]
        a, b = self.at("demo_r_pjanaggr3", "TOTAL", geo, start), self.at("demo_r_pjanaggr3", "TOTAL", geo, end)
        if not a or b is None:
            return None
        g = b / a - 1
        return round(g, 4) if abs(g) <= 0.25 else None

    def pop_series(self, geo: str, first: int = int(GROWTH_START)) -> dict | None:
        s = self.series("demo_r_pjanaggr3", "TOTAL", geo)
        end = int(self.years["population"])
        out = {str(y): (round(s[str(y)]) if s.get(str(y)) is not None else None) for y in range(first, end + 1)}
        return out if any(v is not None for v in out.values()) else None

    @property
    def growth_years(self) -> list[int]:
        return [int(GROWTH_START), int(self.years["population"])]
