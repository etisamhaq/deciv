"""Open Power System Data: conventional power plants in Germany (BNetzA power plant list + UBA, geocoded)."""

from __future__ import annotations

import csv

from ..core.source import Source, SourceInfo

RELEASE = "2020-10-01"
URL = f"https://data.open-power-system-data.org/conventional_power_plants/{RELEASE}/conventional_power_plants_DE.csv"
FILE = f"conventional_power_plants_DE_{RELEASE}.csv"


def _num(v):
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


class OpsdConventional(Source):
    info = SourceInfo(
        id="opsd_conventional",
        title=f"Conventional power plants in Germany (release {RELEASE})",
        publisher="Open Power System Data (from the Bundesnetzagentur Kraftwerksliste and Umweltbundesamt)",
        homepage="https://data.open-power-system-data.org/conventional_power_plants/",
        license="Open Power System Data, freely usable with attribution; underlying BNetzA data © Bundesnetzagentur",
        description="Generating units of 10 MW or more with fuel, net capacity, status and coordinates, as of 2020. "
        "Units are grouped into plants by site. Plants shut down since (all nuclear reactors by April 2023, several "
        "coal units under the coal phase-out) are not removed by this source: the map shows only units listed as "
        "operating in 2020 and drops nuclear, whose shutdown is certain.",
        used_for=["Power plants (resources)", "Energy advisor"],
    )

    def fetch(self, force=False):
        self.download(URL, FILE, force=force)

    def process(self):
        units = []
        with open(self.raw_dir / FILE, newline="", encoding="utf-8") as f:
            for r in csv.DictReader(f):
                lat, lon = _num(r.get("lat")), _num(r.get("lon"))
                mw = _num(r.get("capacity_net_bnetza")) or _num(r.get("capacity_gross_uba"))
                if lat is None or lon is None or not mw:
                    continue
                units.append({
                    "name": (r.get("name_bnetza") or r.get("name_uba") or "").strip(),
                    "block": (r.get("block_bnetza") or "").strip(),
                    "company": (r.get("company") or "").strip(),
                    "city": (r.get("city") or "").strip(),
                    "state": (r.get("state") or "").strip(),
                    "fuel": (r.get("energy_source") or "").strip(),
                    "technology": (r.get("technology") or "").strip(),
                    "status": (r.get("status") or "").strip(),
                    "commissioned": _num(r.get("commissioned")),
                    "mw": mw, "lat": lat, "lon": lon,
                })
        print(f"    {len(units)} units with coordinates; statuses {sorted({u['status'] for u in units})}")
        return {"vintage": f"OPSD conventional power plants {RELEASE}", "_files": [FILE], "units": units}
