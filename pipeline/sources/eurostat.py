"""Eurostat regional statistics (NUTS 1/2/3), via the dissemination API (JSON-stat 2.0, no key).

Each source below fetches a few tables, filtered on the server to the slices the map uses, and keeps only
the country's regions. process() turns every table into {slice: {geo: {year: value}}}, where `slice` joins
the values of the table's other dimensions (e.g. "A" for an industry, "MEDAGEPOP" for an indicator).
"""

from __future__ import annotations

import json
from urllib.parse import urlencode

from ..core.country import COUNTRY_CODE
from ..core.source import Source, SourceInfo

API = "https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data"
HOMEPAGE = "https://ec.europa.eu/eurostat/web/regions/database"
LICENSE = "© European Union, Eurostat. Reuse authorised with acknowledgement of the source (Commission Decision 2011/833/EU)"
SKIP_DIMS = {"freq", "geo", "time"}


def decode(doc: dict, keep=lambda geo: geo.startswith(COUNTRY_CODE)) -> dict:
    """JSON-stat 2.0 dataset → {slice: {geo: {year: value}}} (geos filtered by `keep`)."""
    ids, sizes, dims = doc["id"], doc["size"], doc["dimension"]
    geo_dim = "geo" if "geo" in ids else next(d for d in ids if d.startswith("rep_"))  # airports/ports: rep_airp, rep_mar
    labels = {d: sorted(dims[d]["category"]["index"].items(), key=lambda kv: kv[1]) for d in ids}
    strides, s = [], 1
    for n in reversed(sizes):
        strides.append(s)
        s *= n
    strides.reverse()
    out: dict = {}
    for flat, value in doc.get("value", {}).items():
        flat = int(flat)
        coords = {d: labels[d][(flat // strides[k]) % sizes[k]][0] for k, d in enumerate(ids)}
        geo = coords[geo_dim]
        if not keep(geo):
            continue
        key = "|".join(coords[d] for d in ids if d not in SKIP_DIMS and d != geo_dim and len(labels[d]) > 1) or "value"
        out.setdefault(key, {}).setdefault(geo, {})[coords["time"]] = value
    return out


class EurostatSource(Source):
    """Base: subclasses set `info` and TABLES = {table_code: [(param, value), ...]}."""

    TABLES: dict[str, list[tuple[str, str]]] = {}

    @staticmethod
    def _file(table: str) -> str:
        return f"{table}.json"

    def fetch(self, force=False):
        for table, params in self.TABLES.items():
            self.download(f"{API}/{table}?{urlencode(params)}", self._file(table), force=force)

    def process(self):
        tables, labels, updated = {}, {}, {}
        for table in self.TABLES:
            doc = json.loads((self.raw_dir / self._file(table)).read_text())
            if "error" in doc:
                raise RuntimeError(f"Eurostat {table}: {doc['error']}")
            tables[table] = decode(doc)
            labels[table] = doc.get("label")
            updated[table] = doc.get("updated")
            n = sum(len(g) for g in tables[table].values())
            print(f"    {table}: {len(tables[table])} slices, {n} region series ({labels[table]})")
        latest = max(v for v in updated.values() if v)[:10] if any(updated.values()) else None
        return {
            "vintage": f"Eurostat, tables updated up to {latest}" if latest else "Eurostat",
            "_files": [self._file(t) for t in self.TABLES],
            "labels": labels,
            "updated": updated,
            "tables": tables,
        }


class EurostatPopulation(EurostatSource):
    info = SourceInfo(
        id="eurostat_population",
        title="Regional population statistics (NUTS 3)",
        publisher="Eurostat (from the Statistische Ämter des Bundes und der Länder)",
        homepage=HOMEPAGE,
        license=LICENSE,
        description="Population on 1 January by Kreis (demo_r_pjanaggr3) and by five-year age group (demo_r_pjangrp3), "
        "median age and old-age dependency (demo_r_pjanind3), fertility (demo_r_find3), land area "
        "(demo_r_d3area) and life expectancy by NUTS 2 region (demo_r_mlifexp).",
        used_for=["City and Land population", "Population growth", "Age lens", "Citizens by age", "Density"],
    )
    TABLES = {
        "demo_r_pjanaggr3": [("sex", "T"), ("age", "TOTAL"), ("age", "Y_LT15"), ("age", "Y15-64"), ("age", "Y_GE65"),
                             ("sinceTimePeriod", "2015")],
        "demo_r_pjangrp3": [("sex", "T"), ("sinceTimePeriod", "2024")],
        "demo_r_pjanind3": [("indic_de", "MEDAGEPOP"), ("indic_de", "OLDDEP1"), ("sinceTimePeriod", "2022")],
        "demo_r_find3": [("indic_de", "TOTFERRT"), ("sinceTimePeriod", "2020")],
        "demo_r_d3area": [("landuse", "L0008"), ("landuse", "TOTAL")],
        "demo_r_mlifexp": [("sex", "T"), ("age", "Y_LT1"), ("sinceTimePeriod", "2019")],
    }


class EurostatEconomy(EurostatSource):
    info = SourceInfo(
        id="eurostat_economy",
        title="Regional economic accounts and labour market (NUTS 1-3)",
        publisher="Eurostat (from the Arbeitskreis Volkswirtschaftliche Gesamtrechnungen der Länder)",
        homepage=HOMEPAGE,
        license=LICENSE,
        description="GDP by Kreis in million euro and per inhabitant (nama_10r_3gdp), gross value added by industry "
        "(nama_10r_3gva), employment by industry in thousand persons, counted at the place of work "
        "(nama_10r_3empers), disposable household income per inhabitant (nama_10r_2hhinc, NUTS 2) and the "
        "unemployment rate (lfst_r_lfu3rt, NUTS 2, Labour Force Survey).",
        used_for=["Gold (GDP)", "Food, Production, Science and Culture (jobs by industry)", "GDP by industry",
                  "Unemployment", "Income lens"],
    )
    TABLES = {
        "nama_10r_3gdp": [("unit", "MIO_EUR"), ("unit", "EUR_HAB"), ("sinceTimePeriod", "2015")],
        "nama_10r_3gva": [("unit", "CP_MEUR"), ("sinceTimePeriod", "2019")],
        "nama_10r_3empers": [("wstatus", "EMP"), ("unit", "THS"), ("sinceTimePeriod", "2019")],
        "nama_10r_2hhinc": [("unit", "EUR_HAB"), ("na_item", "B6N"), ("direct", "BAL"), ("sinceTimePeriod", "2019")],
        "lfst_r_lfu3rt": [("sex", "T"), ("age", "Y15-74"), ("isced11", "TOTAL"), ("sinceTimePeriod", "2021")],
    }


class EurostatSociety(EurostatSource):
    info = SourceInfo(
        id="eurostat_society",
        title="Regional education and tourism statistics",
        publisher="Eurostat",
        homepage=HOMEPAGE,
        license=LICENSE,
        description="Share of 25-64 year-olds with tertiary education (edat_lfse_04, NUTS 2, Labour Force Survey) and "
        "nights spent in tourist accommodation by Kreis (tour_occ_nin3).",
        used_for=["Degrees lens", "Tourism lens", "Culture advisor"],
    )
    TABLES = {
        "edat_lfse_04": [("sex", "T"), ("age", "Y25-64"), ("isced11", "ED5-8"), ("sinceTimePeriod", "2021")],
        "tour_occ_nin3": [("unit", "NR"), ("nace_r2", "I551-I553"), ("c_resid", "TOTAL"), ("sinceTimePeriod", "2019")],
    }


class EurostatTransport(EurostatSource):
    info = SourceInfo(
        id="eurostat_transport",
        title="Air passengers by airport and goods handled by port",
        publisher="Eurostat",
        homepage="https://ec.europa.eu/eurostat/web/transport/database",
        license=LICENSE,
        description="Passengers carried at the main airports (avia_paoa: arrivals + departures, all schedules) and "
        "gross weight of goods handled in ports, in thousand tonnes (mar_go_aa).",
        used_for=["Airports", "Ports", "Commerce advisor"],
    )
    TABLES = {
        "avia_paoa": [("freq", "A"), ("unit", "PAS"), ("tra_meas", "PAS_CRD"), ("schedule", "TOTAL"), ("tra_cov", "TOTAL"), ("time", "2024")],
        "mar_go_aa": [("direct", "TOTAL"), ("direct", "IN"), ("direct", "OUT"), ("sinceTimePeriod", "2023")],
    }

    def process(self):
        out = super().process()
        # Port and airport codes carry the country as a prefix ("DE_1DEHAM", "DE_EDDF"); keep their names too.
        out["names"] = {}
        for table, dim in (("avia_paoa", "rep_airp"), ("mar_go_aa", "rep_mar")):
            doc = json.loads((self.raw_dir / self._file(table)).read_text())
            out["names"][table] = {k: v for k, v in doc["dimension"][dim]["category"]["label"].items() if k.startswith(COUNTRY_CODE + "_")}
        return out
