"""Wikidata: positions and identifiers for places, landmarks and transport hubs (SPARQL, no key).

Wikidata changes over time; every query result is cached as fetched (with its retrieval date in the manifest),
so a build is reproducible from the cache.
"""

from __future__ import annotations

import json
import re
import time
import urllib.error
from urllib.parse import urlencode

from ..core.source import Source, SourceInfo

ENDPOINT = "https://query.wikidata.org/sparql"
HEADERS = {"User-Agent": "deciv-pipeline/0.1 (open-data map build)"}  # format=json is in the URL; an Accept header trips a WDQS outage rule
PACE_S_OK = 5
PACE_S = 62  # wait after a 429
LABEL = 'SERVICE wikibase:label { bd:serviceParam wikibase:language "en,de". }'
QUERIES = {
    # Every item carrying a German NUTS 3 code and a coordinate: the Kreis or, for kreisfreie Städte, the city.
    "nuts3": 'SELECT ?item ?itemLabel ?nuts ?coord WHERE { ?item wdt:P605 ?nuts; wdt:P625 ?coord. '
             'FILTER(STRSTARTS(?nuts, "DE") && STRLEN(?nuts) = 5) ' + LABEL + ' }',
    # UNESCO World Heritage sites (the item holding the site's base id, without component suffixes).
    "unesco": 'SELECT ?item ?itemLabel ?whs ?coord WHERE { ?item wdt:P757 ?whs; wdt:P17 wd:Q183; wdt:P625 ?coord. '
              'FILTER(!CONTAINS(?whs, "-")) ' + LABEL + ' }',
    "national_parks": 'SELECT DISTINCT ?item ?itemLabel ?coord WHERE { ?item wdt:P31/wdt:P279* wd:Q46169; '
                      'wdt:P17 wd:Q183; wdt:P625 ?coord. ' + LABEL + ' }',
    # Members of German U15, the association of large research universities (Q2699438).
    "u15": 'SELECT ?item ?itemLabel ?coord (MAX(?s) AS ?students) WHERE { ?item wdt:P463 wd:Q2699438; wdt:P625 ?coord. '
           'OPTIONAL { ?item wdt:P2196 ?s } ' + LABEL + ' } GROUP BY ?item ?itemLabel ?coord',
    "airports": 'SELECT ?item ?itemLabel ?icao ?iata ?coord WHERE { ?item wdt:P239 ?icao; wdt:P17 wd:Q183; wdt:P625 ?coord. '
                'FILTER(STRSTARTS(?icao, "ED")) OPTIONAL { ?item wdt:P238 ?iata } ' + LABEL + ' }',
    # Anything with a German UN/LOCODE and a coordinate (ports, port cities): matched to Eurostat port codes.
    "locodes": 'SELECT ?item ?itemLabel ?locode ?coord WHERE { ?item wdt:P1937 ?locode; wdt:P625 ?coord. '
               'FILTER(STRSTARTS(?locode, "DE")) ' + LABEL + ' }',
    "offshore_wind": 'SELECT ?item ?itemLabel ?coord (MAX(?c) AS ?cap) WHERE { ?item wdt:P31 wd:Q1357601; wdt:P625 ?coord; '
                     'wdt:P2109 ?c. { ?item wdt:P17 wd:Q183 } UNION { ?item wdt:P131/wdt:P17 wd:Q183 } ' + LABEL + ' } '
                     'GROUP BY ?item ?itemLabel ?coord',
}
POINT = re.compile(r"Point\(([-\d.eE]+) ([-\d.eE]+)\)")


def _rows(path) -> list[dict]:
    out = []
    for b in json.loads(path.read_text())["results"]["bindings"]:
        row = {k: v["value"] for k, v in b.items()}
        if "item" in row:
            row["qid"] = row.pop("item").rsplit("/", 1)[-1]
        if "itemLabel" in row:
            row["label"] = row.pop("itemLabel")
        if m := POINT.match(row.get("coord", "")):
            row["lon"], row["lat"] = float(m.group(1)), float(m.group(2))
        row.pop("coord", None)
        out.append(row)
    return out


class Wikidata(Source):
    info = SourceInfo(
        id="wikidata",
        title="Wikidata (places, landmarks and transport hubs)",
        publisher="Wikimedia Foundation / Wikidata contributors",
        homepage="https://www.wikidata.org/",
        license="CC0 1.0 (public domain dedication)",
        description="Coordinates and identifiers from Wikidata SPARQL queries: Kreise and kreisfreie Städte by NUTS "
        "code (city banner positions), UNESCO World Heritage sites, national parks, the German U15 universities, "
        "airports by ICAO code, places by UN/LOCODE (ports) and offshore wind farms with their capacity. The "
        "queries are in pipeline/sources/wikidata.py; results are cached as fetched.",
        used_for=["City banner positions", "Wonders", "Airport and port locations", "Offshore wind farms"],
    )

    def fetch(self, force=False):
        first = True
        for name, q in QUERIES.items():
            if (self.raw_dir / f"{name}.json").exists() and not force:
                continue
            url = f"{ENDPOINT}?{urlencode({'query': q, 'format': 'json'})}"
            for attempt in range(5):
                # The query service rate-limits bursts (at times to 1 request a minute): pace the requests.
                if not first:
                    time.sleep(PACE_S if attempt else PACE_S_OK)
                first = False
                try:
                    self.download(url, f"{name}.json", force=force, headers=HEADERS)
                    break
                except urllib.error.HTTPError as exc:
                    if exc.code != 429 or attempt == 4:
                        raise
                    print(f"      rate-limited (429); waiting {PACE_S} s")

    def process(self):
        out = {"vintage": "Wikidata query results", "_files": [f"{n}.json" for n in QUERIES]}
        for name in QUERIES:
            out[name] = _rows(self.raw_dir / f"{name}.json")
            print(f"    {name}: {len(out[name])} rows")
        return out
