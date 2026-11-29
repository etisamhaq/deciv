# deciv: Germany as a strategy game, built from real data

**Live: [etisamhaq.github.io/deciv](https://etisamhaq.github.io/deciv/)**

A visualizer (not a game) that draws the **real** Germany like a turn-based 4X strategy map: painted hex terrain from
elevation and satellite land cover, city banners with yields built from GDP and jobs, power plants and lignite mines,
Autobahnen and railways, UNESCO sites and national parks, lenses, a City View and a council of Advisors. Every number
traces back to a public source listed in the in-app **Almanac**.

deciv is a fork of Andrej Karpathy's [usaciv](https://karpathy.ai/usaciv/) (MIT). The map engine, art and UI are
usaciv's; the data pipeline was rebuilt for Germany with European open data. The US sources and builders it replaced
are kept in `reference_us/` as a template (not imported anywhere).

It is a static site: plain ES modules and Canvas 2D, no framework, no npm, no build step. The data is built by a small
Python pipeline that uses only the standard library, from public downloads that need no API keys.

## Quick start

You need [uv](https://docs.astral.sh/uv/) (it fetches Python 3.11+ for you).

```bash
uv run python -m pipeline serve        # http://127.0.0.1:8765  (web/data is included)
uv run python -m pipeline all          # re-download (cached) → process → build → check
uv run python -m pipeline package      # deciv.zip: the site to upload, with deciv-source.zip inside
uv run python -m unittest discover -s tests
```

The first full run downloads about 120 MB into `data/raw/`. Two notes on fetching:

* ESA WorldCover is read straight from its Cloud-Optimized GeoTIFFs on AWS S3 with HTTP range requests (only the
  1:64 overview of each 3° tile, ~2.5 MB in all; `pipeline/core/tiff.py` is a tiny standard-library COG reader).
* Wikidata's query service sometimes rate-limits; the source paces itself and retries.

## What the map shows

| Strategy game | Germany | Source |
|---|---|---|
| States / counties | 16 Länder (NUTS 1) / 401 Kreise (NUTS 3) | Eurostat GISCO NUTS 2021 |
| Terrain | 6 km hexes: relief from ETOPO1, biomes from ESA WorldCover 2021 | NOAA, ESA |
| Cities | the 108 Kreise that are cities (kreisfreie Städte, Stadtkreise, Berlin, Hamburg, Region Hannover, Städteregion Aachen, Regionalverband Saarbrücken) | Eurostat, Wikidata (positions) |
| Food / Production / Science | jobs in agriculture / industry + construction / finance, real estate & business services, at the place of work | Eurostat `nama_10r_3empers` |
| Gold | GDP in € | Eurostat `nama_10r_3gdp` |
| Culture | tourist nights | Eurostat `tour_occ_nin3` |
| Lenses | density, growth, age, fertility, income*, GDP/resident, unemployment*, jobs/resident, manufacturing, public services, degrees*, knowledge jobs, life expectancy*, tourism, tree cover, farmland, built-up | Eurostat, WorldCover (*NUTS 2 regions) |
| Resources | coal, gas, hydro and pumped-storage plants; offshore wind farms; lignite mines | OPSD (BNetzA), Wikidata, curated |
| Improvements | Autobahnen, major roads, railways; sea ports by tonnage; airports by passengers | Natural Earth, Eurostat, Wikidata |
| Wonders | UNESCO World Heritage sites, national parks, the German U15 universities | Wikidata |

### Reading the map honestly

* **Jobs are counted where people work**, not where they live (unlike usaciv): Wolfsburg has more jobs than residents,
  while the Kreise around it have few.
* **Some figures exist only for regions.** Household income, unemployment, degrees and life expectancy are published for
  the 38 NUTS 2 regions; cities show their region's value, marked "(region)".
* **Services come in three broad groups at Kreis level** (G-J, K-N, O-U), so Science is "knowledge & business services"
  and universities count in public services.
* **Population growth starts in 2023**: the 2022 census revised all later figures, so earlier years are not comparable.
* **Tree cover is not forest**: WorldCover counts every tree crown, so leafy cities (Berlin) score high.
* **Power plants are as of 2020** (OPSD release): nuclear is left out (all reactors shut down by April 2023), and some
  coal units shown have since closed or gone into reserve.
* **No military, freight-route or disaster layers**: Germany has no open equivalent of the US sources.
* Missing data is null, never 0.

## How it works

```
pipeline/core/      fetch (cached, with a provenance manifest), projection, hex grid, tiff (COG reader), country.py
pipeline/sources/   gisco_nuts, etopo, worldcover, natural_earth, eurostat (population, economy, society, transport),
                    wikidata, opsd
pipeline/build/     world, cities, states, lenses, counties, citizens, districts, resources, infrastructure, wonders,
                    catalog (sources.json); econ.py holds the yield definitions, kreise.py the Kreis metrics
pipeline/check.py   validates web/data and prints a data-quality report (exit 1 on FAIL)
web/                the static site (see docs/DATA_CONTRACTS.md from usaciv and docs/GERMANY_DATA.md)
```

Everything country-specific in the pipeline is in `pipeline/core/country.py` (projection, hex size, map window,
names). `docs/GERMANY_DATA.md` lists how every data file differs from usaciv's contracts. `PLAN.md` has the build plan.

Deployment: every push to `main` publishes `web/` to GitHub Pages (`.github/workflows/pages.yml`). If you publish your
own copy, set the address in `web/index.html` (social-card tags) and `SITE_URL` in `web/js/app/share.js`.

## Credits and terms

Code: MIT (see LICENSE), © the usaciv authors and deciv contributors. Data: © European Union, Eurostat (reuse with
acknowledgement); © EuroGeographics for the administrative boundaries; ESA WorldCover 2021 (CC BY 4.0, contains
modified Copernicus Sentinel data); NOAA ETOPO1 (public domain); Natural Earth (public domain); Wikidata (CC0); Open
Power System Data (BNetzA/UBA). The look is inspired by 4X strategy games; every glyph and texture is drawn in code.
This project is not affiliated with any game publisher.
