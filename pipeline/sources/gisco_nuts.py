"""Eurostat GISCO NUTS 2021 region outlines: Länder (NUTS 1) and Kreise (NUTS 3)."""

from ..core.country import COUNTRY_CODE
from ..core.geo import geojson_rings, load_geojson
from ..core.source import Source, SourceInfo

YEAR = 2021
SCALE = "03M"  # 1:3 million
BASE = "https://gisco-services.ec.europa.eu/distribution/v2/nuts/geojson"
LEVELS = {1: "states", 3: "counties"}

# Usual two-letter abbreviations of the Länder, by NUTS 1 code.
LAND_ABBR = {
    "DE1": "BW", "DE2": "BY", "DE3": "BE", "DE4": "BB", "DE5": "HB", "DE6": "HH", "DE7": "HE", "DE8": "MV",
    "DE9": "NI", "DEA": "NW", "DEB": "RP", "DEC": "SL", "DED": "SN", "DEE": "ST", "DEF": "SH", "DEG": "TH",
}


def _file(level: int) -> str:
    return f"NUTS_RG_{SCALE}_{YEAR}_4326_LEVL_{level}.geojson"


class GiscoNuts(Source):
    info = SourceInfo(
        id="gisco_nuts",
        title=f"NUTS {YEAR} region outlines (1:3 million)",
        publisher="Eurostat GISCO",
        homepage="https://ec.europa.eu/eurostat/web/gisco/geodata/statistical-units/territorial-units-statistics",
        license="© EuroGeographics for the administrative boundaries; free reuse with this acknowledgement "
        "(Eurostat GISCO terms)",
        description=f"Generalised outlines of the NUTS {YEAR} regions. NUTS 1 are the 16 Länder, NUTS 3 the 400 "
        "Kreise and kreisfreie Städte. Used to decide which Land and Kreis each hex belongs to, and where the "
        "coast is.",
        used_for=["Map: land vs. water", "Land borders", "Kreis lookup for lenses"],
    )

    def fetch(self, force=False):
        for level in LEVELS:
            self.download(f"{BASE}/{_file(level)}", _file(level), force=force)

    def process(self):
        out = {"vintage": f"NUTS {YEAR}, 1:3M", "_files": [_file(l) for l in LEVELS]}
        for level, key in LEVELS.items():
            rows = []
            for f in load_geojson(self.raw_dir / _file(level)):
                p = f["properties"]
                if p.get("CNTR_CODE") != COUNTRY_CODE:
                    continue
                nid = p["NUTS_ID"]
                row = {"id": nid, "name": p.get("NAME_LATN") or p.get("NUTS_NAME"), "rings": geojson_rings(f["geometry"])}
                if level == 1:
                    row["abbr"] = LAND_ABBR.get(nid, nid)
                else:
                    row["state"] = nid[:3]
                rows.append(row)
            out[key] = sorted(rows, key=lambda r: r["id"])
        print(f"    {len(out['states'])} Länder, {len(out['counties'])} Kreise")
        return out
