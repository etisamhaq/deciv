# German data files (deciv): what changed from usaciv's DATA_CONTRACTS.md

The shapes follow `docs/DATA_CONTRACTS.md` (usaciv), with the differences below. Generated from the built files; regenerate after a rebuild.

## Global differences

* Country: Germany. "states" = 16 Länder (`fips` = NUTS 1 code `DE1`…`DEG`, `abbr` = BW, BY, BE, …). "counties" = 401 Kreise (`geoid` = NUTS 3 code, e.g. `DE212`).
* Cities (`cities.json`) = the 108 Kreise that are cities (kreisfreie Städte, Stadtkreise, Berlin, Hamburg, and the city-regions Hannover, Aachen, Saarbrücken). `id` = the NUTS 3 code; `counties` = `[id]`; `kind` = 'Kreisfreie Stadt' | 'Stadtkreis' | 'City-state' | the city-region's official name. `metro` is always true; there are no micro areas.
* Money is **euro** (`format`/`unit` `"eur"` instead of `"usd"`; `web/js/format.js` `money()` prints €). Treat `eur` everywhere `usd` was handled.
* Yields: food = agriculture jobs, production = industry + construction jobs, gold = GDP (€), science = jobs in finance, real estate, professional, scientific & support services (NACE K-N), **culture = tourist nights per year (unit `"nights"`, not workers)**. Jobs are counted at the place of work (Eurostat regional accounts), not where people live.
* Industries (`jobs`, `gdp_by_industry` keys; labels in nation.json `industries`): agriculture, mining_energy, manufacturing, construction, trade_transport_info, finance_business, public_other. `gdp_by_industry` is gross value added (sums to a bit less than `gdp`).
* Fields with no German source are **null**: median_income, median_rent, home_value, rent_burden on every row; unemployment and hh_income on cities (they are published only for NUTS 2 regions: cities carry them as `region_unemployment`, `region_hh_income`, with `region` = the NUTS 2 code). States and the nation have `unemployment` (0..1, LFS, year in `unemployment_year`) and `hh_income` (disposable household income per resident, €, year in `hh_income_year`).
* New fields on cities/states/nation: `gdp_per_capita` (€), `gva_year`, `unemployment_year`, `hh_income`, `hh_income_year`. Growth: `growth_years` = [2023, 2025] (the 2022 census broke the series before 2023); `pop_series` covers 2023–2025.
* Not built (no German equivalent): `military.json`, `trade.json`, `disasters.json`. The app must work when they 404. No Military advisor; Commerce has ports and airports only.
* `citizens.json`: only the `workforce` (jobs by industry group, place of work; keys farmer, maker, builder, clerk, engineer, healer) and `age` (child = under 15, young = 15–34, midlife = 35–64, elder = 65+) rows. No commute/education/nativity rows.
* `districts.json`: Eurostat employment LQs over 7 industry groups; catalog ids campus (K-N), commercial_hub (G-J), industrial_zone (C), government_plaza (O-U), aqueduct (B-E minus C). `naics` holds NACE codes. `avg_pay`, `oty_pct` null. `basis` = 'eurostat'.
* `wonders.json`: rules national_park, research_university (German U15), landmark (UNESCO World Heritage). Metrics mostly null (no visits, no R&D); universities have `metrics.enrollment` (students).
* `infrastructure.json`: road class 0 = Autobahn, 1 = major road; ports have `tons`, `imports`, `exports` (tonnes, not short tons), `sea`; airports have `enplanements` = passengers carried (arrivals + departures), `hub` L/M/S by size (see `hubs`), `cargo_lbs` null.
* `resources.json`: types coal_plant, gas_plant, hydro, pumped_storage, wind (offshore, may sit on a water cell), coal_mine (lignite, value null).

## cities.json example (Berlin, abridged)

```json
{"id": "DE300", "name": "Berlin", "full": "Berlin", "kind": "City-state", "states": ["BE"], "metro": true, "capital": true, "x": 587.9, "y": 350.2, "cell": 3020, "population": 3685265, "yields": {"food": 470, "production": 231910, "gold": 199564580000, "science": 521710, "culture": 29238702}, "jobs": {"agriculture": 470, "mining_energy": 24870, "manufacturing": 112010, "construction": 95030, "trade_transport_info": 582300, "finance_business": 521710, "public_other": 854510}, "employed": 2190900, "gdp": 199564580000, "gdp_year": 2023, "gdp_per_capita": 54152, "gdp_by_industry": {"agriculture": 5100000, "mining_energy": 4773030000, "manufacturing": 11663770000, "construction": 6790040000, "trade_transport_info": 45610050000, "finance_business": 57888550000, "public_other": 55552660000}, "gva_year": 2023, "gdp_undisclosed": null, "gdp_estimated": null, "unemployment": null, "unemployment_year": null, "hh_income": null, "hh_income_year": null, "region_unemployment": 0.065, "region_hh_income": 26400, "region": "DE30", "median_income": null, "median_rent": null, "home_value": null, "rent_burden": null, "growth": 0.0144, "growth_years": [2023, 2025], "counties": ["DE300"], "ranks": {"population": 1, "gdp": 1, "gdp_per_capita": 62, "growth": 23, "food": 17, "production": 1, "gold": 1, "science": 1, "culture": 1}, "peers": ["DE600", "DE212", "DE929", "DEA23", "DE712"]}
```

## nation.json keys

`vintage`, `year`, `jobs_year`, `gdp_vintage`, `currency`, `nation`, `yields`, `industries`, `gdp_industries`

nation.nation keys: `population`, `yields`, `jobs`, `employed`, `gdp`, `gdp_year`, `gdp_per_capita`, `gdp_by_industry`, `gva_year`, `gdp_undisclosed`, `gdp_estimated`, `unemployment`, `unemployment_year`, `hh_income`, `hh_income_year`, `region_unemployment`, `region_hh_income`, `region`, `median_income`, `median_rent`, `home_value`, `rent_burden`, `growth`, `growth_years`

## lenses.json

groups: people, prosperity, work, knowledge, life, land

| id | group | name | format | unit |
|---|---|---|---|---|
| density | people | Population | int | people / km² |
| growth | people | Growth | pct | change since 1 Jan 2023 |
| age | people | Median age | years | years |
| old_age | people | Old-age ratio | pct | people 65+ per person aged 15-64 |
| fertility | people | Fertility | float | children per woman |
| income | prosperity | Income | eur | € per resident per year |
| gdp_capita | prosperity | GDP per resident | eur | € per resident |
| unemployment | prosperity | Unemployment | pct | share of the labour force |
| jobs_ratio | work | Jobs per resident | float | jobs per resident |
| manufacturing | work | Manufacturing | pct | share of jobs |
| public | work | Public services | pct | share of jobs |
| bachelors | knowledge | Degrees | pct | share of 25-64 year-olds |
| science | knowledge | Knowledge jobs | pct | share of jobs |
| life | life | Life expectancy | years | years at birth |
| tourism | life | Tourism | float | nights per resident per year |
| forest | land | Forest | pct | share of land |
| farmland | land | Farmland | pct | share of land |
| developed | land | Built-up | pct | share of land |

## counties.json columns

| key | label | format | note |
|---|---|---|---|
| geoid | NUTS code | text |  |
| name | Kreis | text |  |
| state | Land | text |  |
| population | Population | int |  |
| land_km2 | Area | km2 |  |
| density | Density | int |  |
| growth | Population change | pct |  |
| median_age | Median age | years |  |
| old_age | Old-age ratio | pct |  |
| fertility | Fertility | float |  |
| gdp | GDP | eur |  |
| gdp_per_capita | GDP per resident | eur |  |
| employed | Jobs | int |  |
| jobs_ratio | Jobs per resident | float |  |
| manufacturing | Manufacturing jobs | pct |  |
| science_share | Knowledge-service jobs | pct |  |
| public_share | Public-service jobs | pct |  |
| tourism | Tourist nights | float |  |
| region_income | Household income (region) | eur | NUTS 2 |
| region_unemployment | Unemployment (region) | pct | NUTS 2 |
| region_tertiary | Degrees (region) | pct | NUTS 2 |
| region_life_exp | Life expectancy (region) | years | NUTS 2 |
| forest | Forest | pct |  |
| crop | Cropland | pct |  |
| pasture | Grassland | pct |  |
| developed | Built-up | pct |  |
| cbsa | City | text |  |
| cell | Cell | int |  |
