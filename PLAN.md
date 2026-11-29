# deciv: Germany as a strategy-game map (plan)

A fork of usaciv (MIT). The engine (hex grid, Canvas art, lenses, banners, City View, Advisors, Almanac) is kept;
the data pipeline is replaced with German / European open data. The original US sources, builders, tests and data
are parked in `reference_us/` as a template for each German port; nothing there is imported.

All sources must stay public, keyless, and readable with the Python standard library (like usaciv).

## Concept mapping

| usaciv | deciv | Source (all checked reachable) |
|---|---|---|
| 50 states | 16 Länder (NUTS 1, `fips` = `DE1`…`DEG`) | Eurostat GISCO NUTS 2021 |
| 3,100 counties | 401 Kreise / kreisfreie Städte (NUTS 3, `geoid` = `DE111`…) | GISCO NUTS 2021 |
| 25 km hexes, Albers CONUS | 6 km hexes (~3,800 land hexes), Albers 48.6/53.8°N, 10.5°E | `pipeline/core/country.py` |
| ETOPO1, every 5th point | ETOPO1, every point | NOAA ERDDAP |
| NLCD 2021 (US only) | ESA WorldCover 2021, read from the 1:64 COG overview by HTTP range (~2.5 MB total) | ESA / AWS S3 |
| CBSA metros | Cities: kreisfreie Städte + Eurostat metro regions (NUTS 3 groupings) | Eurostat `met_*` + NUTS 3 lists |
| ACS jobs by industry → yields | Employment by NACE per Kreis (2024): Food = A, Production = B-E + F, Science = J + M_N, Culture = R-U | Eurostat `nama_10r_3empers` |
| BEA GDP → Gold | GDP per Kreis (€) | Eurostat `nama_10r_3gdp` |
| ACS population | Population 1 Jan 2025 per Kreis | Eurostat `demo_r_pjanaggr3` |
| ACS unemployment | Unemployment rate (NUTS 2, 2025) | Eurostat `lfst_r_lfu3rt` |
| County lenses | Density, age, foreign nationals, GDP/head, employment structure, household income (NUTS 2), forest/farmland/built-up | Eurostat, WorldCover |
| EIA power plants, mines | Power plants (incl. wind/solar parks), lignite mines | Marktstammdatenregister / OPSD, OSM |
| Interstates, rail, ports, airports | Autobahnen, ICE/main lines, Hamburg/Bremerhaven/Wilhelmshaven, airports | Natural Earth 10m / OSM, Eurostat port & airport stats |
| DoD forts | **Dropped** (no comparable open data). Ideas: castles & palaces layer | — |
| Wonders (NPS, R1 universities, landmarks) | UNESCO World Heritage sites, national parks, Excellence universities | UNESCO, BfN, DFG |
| FAF5 trade routes | Later (Destatis freight by region, or drop) | — |
| Religion Census faith lens | Zensus 2022 church membership (Catholic / Protestant / none) per Kreis | Zensus 2022 |

## Phases

- [x] **0. Fork and config**: `deciv/` created; country settings in `pipeline/core/country.py`; US modules moved
      to `reference_us/`; branding (title, top bar, share URL); camera max zoom scaled to the hex size.
- [x] **1. The map**: `gisco_nuts`, `worldcover` (with a stdlib COG reader, `pipeline/core/tiff.py`), `etopo` and
      `natural_earth` (1:10m + Europe rivers) feed `build/world.py` → `world.json`. Relief thresholds scaled to 6 km
      hexes; WorldCover classes mapped onto the 11 cover ids (conifer vs. mixed forest by an elevation rule, stated).
- [x] **2. Cities and yields** (~1 week): Eurostat sources (population, GDP, employment by NACE, unemployment);
      builders `cities` (kreisfreie Städte + metro regions, banner positions from GISCO city points), `states`
      (Länder), `nation`. Retune banner population thresholds for German city sizes.
- [x] **3. Lenses** (~1 week): Kreis-level lenses in `lenses.json`; `counties.json` for the Explorer.
- [x] **4. Map layers** (~1-2 weeks): infrastructure, resources (energy transition: wind, solar, lignite, nuclear
      phase-out sites), wonders. Natural Earth roads/rail first, OSM later.
- [x] **5. City View & Advisors** (~2 weeks): port the advisor views and City View text to the German data
      (no QCEW: districts from employment location quotients by NACE section).
- [x] **6. Almanac, check, deploy** (~3-4 days): rewrite the Almanac/help text, adapt `pipeline/check.py` and
      `docs/DATA_CONTRACTS.md`, re-add tests, package, deploy to a static host.

## Running

```bash
uv run python -m pipeline fetch gisco_nuts etopo natural_earth worldcover   # needs network (S3 for WorldCover)
uv run python -m pipeline process gisco_nuts etopo natural_earth worldcover
uv run python -m pipeline build world --force
uv run python -m pipeline serve        # http://127.0.0.1:8765
```

All phases are done: `uv run python -m pipeline all` rebuilds everything and `pipeline check` passes. What remains is
deployment to a public host (then set the address in web/index.html and web/js/app/share.js). Ideas: onshore wind and
solar from the Marktstammdatenregister, Zensus 2022 lenses (rent, religion, heating) once its API is reachable,
commuter flows (Pendleratlas) as trade routes, castles as wonders.
