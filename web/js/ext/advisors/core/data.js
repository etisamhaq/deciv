// The advisors' data model: three "levels" (Länder, cities, Kreise) of rows with typed fields, plus the links
// between rows and the hex map (row → highlight, cell → row). Built once from app.data (counties.json optional).
//
//   level = {id, label, noun, rows: [row], fields: [field], field(key), value(row, key),
//            highlight(rows, opts) → app.state.highlight, rowAtCell(cell) → row | null, focus(row), byKey: Map}
//   row   = {key, name, sub, level, ref, v: {fieldKey: value}}
//   field = {key, label, format, unit, higher_is, source, description, lens?, group, derived?}
//
// Level ids stay "states" / "metros" / "counties" (the data files' names); their labels are Länder / Cities / Kreise.
// The 108 cities are the Kreise that are cities, so a city's Kreis values are its own.
import { fin, ratio } from "./util.js";
import { frameBox } from "./frame.js";

// counties.json column → lenses.json lens id.
const COUNTY_LENS = {
  density: "density", growth: "growth", median_age: "age", old_age: "old_age", fertility: "fertility",
  gdp_per_capita: "gdp_capita", jobs_ratio: "jobs_ratio", manufacturing: "manufacturing", science_share: "science", public_share: "public",
  tourism: "tourism", region_income: "income", region_unemployment: "unemployment", region_tertiary: "bachelors", region_life_exp: "life",
  forest: "forest", crop: "farmland", pasture: "farmland", developed: "developed",
};
// Kreis measures rolled up to Länder (and copied to cities) as population-weighted means.
const ROLLUP = ["median_age", "old_age", "fertility", "region_tertiary", "region_life_exp"];
// Rolled-up means that only approximate the area's true value (a median, a ratio, a rate).
const APPROX = new Set(["median_age", "old_age", "fertility"]);
// Kreis land shares, rolled up to cities as area-weighted means (Länder carry their own `land`).
const COUNTY_LAND = { forest: "forest", crop: "crop", pasture: "pasture", developed: "developed" };
// Land-cover classes drawn (world.json pct keys). ESA WorldCover has no separate scrub or natural-grass class here.
const LAND_KEYS = ["forest", "crop", "pasture", "wetland", "developed"];
export const LAND_LABEL = { forest: "Forest", crop: "Cropland", pasture: "Grassland", wetland: "Wetland", developed: "Built-up" };
export const LAND_COLOR = { forest: "#3f7a3a", crop: "#d2c457", pasture: "#93b852", wetland: "#4f9a86", developed: "#9a8f9e" };
export { LAND_KEYS };

// Industry groups (nation.json `industries` keys) → the short labels used in charts.
export const IND_SHORT = {
  agriculture: "Agriculture", mining_energy: "Mining & energy", manufacturing: "Manufacturing", construction: "Construction",
  trade_transport_info: "Trade, transport & ICT", finance_business: "Finance & business", public_other: "Public & other services",
};
export const indShort = (nation, k) => IND_SHORT[k] || nation?.industries?.[k] || k;

export function buildData(app) {
  const { cities = [], states = [], nation = {}, counties, resources, sources = [] } = app.data;
  const w = app.w;
  const grid = w.grid;
  const owner = w.raw.owner;
  const countyOf = w.raw.county || [];
  const n = grid.size;

  // --- cell indexes ---------------------------------------------------------------------------------------------
  const stateCells = new Map();
  const countyCells = new Map();
  for (let i = 0; i < n; i++) {
    const o = owner[i];
    if (!(o >= 0)) continue;
    if (!stateCells.has(o)) stateCells.set(o, []);
    stateCells.get(o).push(i);
    const c = countyOf[i];
    if (c >= 0) {
      if (!countyCells.has(c)) countyCells.set(c, []);
      countyCells.get(c).push(i);
    }
  }
  // cell → city: footprints, smaller cities first so a bigger city wins; then every city's own cell.
  const cellMetro = new Map();
  for (let k = cities.length - 1; k >= 0; k--) for (const cell of cities[k].footprint || []) cellMetro.set(cell, cities[k]);
  for (const c of cities) if (c.cell != null) cellMetro.set(c.cell, c);

  const srcTitle = new Map(sources.map((s) => [s.id, s]));
  const nat = nation.nation || {};
  const vintage = nation.vintage || "Eurostat regional statistics";
  const countyVintage = counties?.vintage || "Eurostat regional statistics";
  const indKeys = Object.keys(nation.industries || {});
  const gvaKeys = Object.keys(nation.gdp_industries || nation.industries || {});
  const yrs = (nat.growth_years || []).join("–");

  // --- fields ---------------------------------------------------------------------------------------------------
  const F = (key, label, format, o = {}) => ({ key, label, format, unit: o.unit || null, higher_is: o.higher_is || "neutral", source: o.source || "", description: o.description || "", lens: o.lens || null, group: o.group || "Economy", derived: !!o.derived });
  const cField = (k) => counties?.fields?.find((f) => f.key === k) || null;
  // Fields every Land and city row has (from states.json / cities.json). `cityLevel` switches the regional wording.
  const econFields = (cityLevel) => [
    F("population", "Population", "int", { unit: "people", source: "eurostat_population", group: "People", description: `Residents on 1 January (${vintage}).`, lens: "density" }),
    F("growth", "Growth", "signed", { unit: `population change ${yrs}`, source: "eurostat_population", group: "People", description: `Population change ${yrs} (Eurostat). The series starts in 2023, the first year on the 2022 census basis.`, lens: "growth" }),
    F("gdp", "GDP", "money", { unit: "€ per year", source: "eurostat_economy", description: `${nation.gdp_vintage || "Eurostat"}: gross domestic product at current prices, counted where the work is done.` }),
    F("gdp_per_capita", "GDP per resident", "eur", { unit: "€ per resident", higher_is: "good", source: "eurostat_economy", description: "GDP ÷ residents. High where many people commute in to work, low in commuter belts.", lens: "gdp_capita" }),
    F("hh_income", cityLevel ? "Household income (region)" : "Household income", "eur", { unit: "€ per resident per year", higher_is: "good", source: "eurostat_economy", group: "Prosperity", lens: "income",
      description: cityLevel ? "Disposable income of private households per resident, of the city's NUTS 2 region (Eurostat publishes it only for NUTS 2 regions)." : "Disposable income of private households per resident (Eurostat regional accounts)." }),
    F("unemployment", cityLevel ? "Unemployment (region)" : "Unemployment", "pct", { unit: "share of the labour force", higher_is: "bad", source: "eurostat_economy", group: "Prosperity", lens: "unemployment",
      description: cityLevel ? "Unemployment rate (Labour Force Survey) of the city's NUTS 2 region: it is not published for single cities." : "Unemployment rate, ages 15-74 (Eurostat Labour Force Survey)." }),
    F("employed", "Jobs", "int", { unit: "persons employed", source: "eurostat_economy", group: "Work", description: "Persons employed, counted at the place of work (Eurostat regional accounts)." }),
    F("jobs_ratio", "Jobs per resident", "float", { unit: "jobs per resident", source: "eurostat_economy", group: "Work", lens: "jobs_ratio", derived: true, description: "Jobs located in the area ÷ its residents. High where commuters come in to work." }),
    F("manufacturing", "Manufacturing jobs", "pct", { unit: "share of jobs", source: "eurostat_economy", group: "Work", lens: "manufacturing", derived: true, description: "Manufacturing (NACE C) ÷ all jobs, at the place of work." }),
    F("science_share", "Knowledge-service jobs", "pct", { unit: "share of jobs", source: "eurostat_economy", group: "Work", lens: "science", derived: true, description: "Finance, real estate, professional, scientific, technical and support services (NACE K-N) ÷ all jobs." }),
    F("public_share", "Public-service jobs", "pct", { unit: "share of jobs", source: "eurostat_economy", group: "Work", lens: "public", derived: true, description: "Public administration, education, health, arts and other services (NACE O-U) ÷ all jobs." }),
    F("nights", "Tourist nights", "int", { unit: "nights per year", source: "eurostat_society", group: "Tourism", description: "Nights spent by guests in tourist accommodation per year (establishments with 10+ beds; Eurostat tour_occ_nin3)." }),
    F("tourism", "Tourist nights per resident", "float", { unit: "nights per resident per year", source: "eurostat_society", group: "Tourism", lens: "tourism", derived: true, description: "Tourist nights ÷ residents." }),
    ...(nation.yields || []).filter((y) => y.unit === "workers").map((y) => F(`y_${y.key}`, `${y.label} workers`, "int", { unit: "persons employed", source: "eurostat_economy", group: "Yields", description: y.description })),
    ...gvaKeys.map((k) => F(`gva_${k}`, `GVA: ${indShort(nation, k)}`, "pct", { unit: "share of gross value added", source: "eurostat_economy", group: "Value added", derived: true, description: `${nation.gdp_industries?.[k] || k}: its share of the area's gross value added (${nat.gva_year || ""}).` })),
  ];
  const rollupFields = (cityLevel) => counties ? ROLLUP.map((k) => {
    const f = cField(k);
    if (!f) return null;
    const approx = !cityLevel && APPROX.has(k);
    return F(k, f.label + (approx ? " ≈" : ""), f.format, {
      unit: f.unit, higher_is: f.higher_is, source: f.source, group: groupOf(k), lens: COUNTY_LENS[k], derived: true,
      description: cityLevel ? `${f.description} The city's own Kreis.` : `${f.description} Rolled up from the Kreise as a population-weighted mean${approx ? " (an approximation, not the Land's own figure)" : ""}.`,
    });
  }).filter(Boolean) : [];
  const densityField = counties ? [F("density", "Density", "int", { unit: "people / km²", source: "eurostat_population", group: "People", lens: "density", derived: true, description: "Residents ÷ area, summed over the member Kreise." })] : [];
  const areaField = F("land_km2", "Area", "km2", { unit: "km²", source: "gisco_nuts", group: "Land", derived: true, description: "Area of the NUTS outlines, summed over the member Kreise." });
  const landFields = LAND_KEYS.map((k) => F(`land_${k}`, LAND_LABEL[k], "pct", { unit: "share of land", source: "worldcover", group: "Land", description: `Share of the land in ${LAND_LABEL[k].toLowerCase()} (ESA WorldCover 2021, mean over the area's hexes).`, lens: k === "forest" ? "forest" : k === "developed" ? "developed" : k === "crop" ? "farmland" : null }));

  // --- roll-ups from Kreise -------------------------------------------------------------------------------------
  const roll = { states: new Map(), metros: new Map() };
  const cRows = [];
  if (counties) {
    const col = Object.fromEntries(counties.columns.map((k, j) => [k, j]));
    counties.rows.forEach((r, i) => cRows.push({ r, i }));
    const add = (map, key, r) => {
      if (key == null) return;
      let a = map.get(key);
      if (!a) map.set(key, (a = { pop: 0, land: 0, popLand: 0, s: {}, wt: {}, ls: {} }));
      const pop = r[col.population], area = r[col.land_km2];
      if (fin(pop)) a.pop += pop;
      if (fin(area)) a.land += area;
      if (fin(pop) && fin(area)) a.popLand += area;
      for (const k of ROLLUP) {
        if (col[k] == null) continue;
        const v = r[col[k]];
        if (fin(v) && fin(pop) && pop > 0) { a.s[k] = (a.s[k] || 0) + v * pop; a.wt[k] = (a.wt[k] || 0) + pop; }
      }
      for (const [lk, ck] of Object.entries(COUNTY_LAND)) {
        if (col[ck] == null) continue;
        const v = r[col[ck]];
        if (fin(v) && fin(area)) { a.ls[lk] = (a.ls[lk] || 0) + v * area; a.ls[`_${lk}`] = (a.ls[`_${lk}`] || 0) + area; }
      }
    };
    for (const { r } of cRows) {
      add(roll.states, r[col.state], r);
      add(roll.metros, r[col.cbsa], r);
    }
  }
  const rolled = (map, key, withLand) => {
    const a = map.get(key);
    const out = {};
    if (!a) return out;
    out.density = a.popLand > 0 ? a.pop / a.popLand : null;
    out.land_km2 = a.land || null;
    for (const k of ROLLUP) out[k] = a.wt[k] ? a.s[k] / a.wt[k] : null;
    if (withLand) for (const lk of Object.keys(COUNTY_LAND)) out[`land_${lk}`] = a.ls[`_${lk}`] ? a.ls[lk] / a.ls[`_${lk}`] : null;
    return out;
  };

  const share = (o, k) => ratio(o.jobs?.[k], o.employed);
  const gvaTot = (o) => { const v = Object.values(o.gdp_by_industry || {}).filter(fin); return v.length ? v.reduce((a, x) => a + x, 0) : null; };
  const econValues = (o) => {
    const gt = gvaTot(o);
    return {
      population: o.population ?? null,
      growth: o.growth ?? null,
      gdp: o.gdp ?? o.yields?.gold ?? null,
      gdp_per_capita: o.gdp_per_capita ?? ratio(o.gdp ?? o.yields?.gold, o.population),
      hh_income: o.hh_income ?? o.region_hh_income ?? null,
      unemployment: o.unemployment ?? o.region_unemployment ?? null,
      employed: o.employed ?? null,
      jobs_ratio: ratio(o.employed, o.population),
      manufacturing: share(o, "manufacturing"),
      science_share: share(o, "finance_business"),
      public_share: share(o, "public_other"),
      nights: o.yields?.culture ?? null,
      tourism: ratio(o.yields?.culture, o.population),
      ...Object.fromEntries((nation.yields || []).filter((y) => y.unit === "workers").map((y) => [`y_${y.key}`, o.yields?.[y.key] ?? null])),
      ...Object.fromEntries(gvaKeys.map((k) => [`gva_${k}`, gt ? ratio(o.gdp_by_industry?.[k], gt) : null])),
    };
  };

  // --- resources by place ---------------------------------------------------------------------------------------
  const items = resources?.items || [];
  const typeById = new Map((resources?.types || []).map((t) => [t.id, t]));
  const mwByMetro = new Map();
  items.forEach((it) => {
    if (typeById.get(it.type)?.unit !== "MW" || !fin(it.value) || !it.cbsa) return;
    mwByMetro.set(it.cbsa, (mwByMetro.get(it.cbsa) || 0) + it.value);
  });
  const energyField = F("energy_mw", "Mapped power", "mw", { unit: "MW of mapped sites", source: "opsd_conventional", group: "Energy", description: "Capacity of the power sites mapped as resources (each type above its size threshold): not the total generating capacity." });

  // --- Länder ---------------------------------------------------------------------------------------------------
  const stateRows = (Array.isArray(states) ? states : []).map((s, idx) => ({
    key: s.abbr, name: s.name, sub: s.abbr, level: "states", ref: idx,
    v: {
      name: s.name, abbr: s.abbr, ...econValues(s), ...rolled(roll.states, s.abbr, false),
      ...Object.fromEntries(LAND_KEYS.map((k) => [`land_${k}`, s.land?.[k] ?? null])),
      energy_mw: s.energy ? s.energy.total : null,
    },
  }));
  const states_ = makeLevel({
    id: "states", label: "Länder", noun: "Land", plural: "Länder",
    rows: stateRows,
    fields: [F("name", "Land", "text", { group: "Name" }), ...econFields(false), ...densityField, ...rollupFields(false), ...(counties ? [areaField] : []), ...landFields, energyField],
    highlight: (rows) => ({ states: new Set(rows.map((r) => r.ref)) }),
    rowAtCell: (cell) => (owner[cell] >= 0 ? stateRows[owner[cell]] || null : null),
    focus: (row) => app.selectState(row.ref, { fly: true }),
    cellsOf: (row) => stateCells.get(row.ref) || [],
  });

  // --- cities ---------------------------------------------------------------------------------------------------
  const metroRows = cities.map((c) => ({
    key: c.id, name: c.name, full: c.full, sub: (c.states || []).join("–"), level: "metros", ref: c,
    v: {
      name: c.name, states: (c.states || []).join("–"), kind: c.kind || null,
      ...econValues(c), ...rolled(roll.metros, c.id, true), energy_mw: mwByMetro.get(c.id) ?? 0,
    },
  }));
  const metroByCity = new Map(metroRows.map((r) => [r.ref, r]));
  const metros = makeLevel({
    id: "metros", label: "Cities", noun: "city", plural: "cities",
    rows: metroRows,
    fields: [
      F("name", "City", "text", { group: "Name" }), F("states", "Land", "text", { group: "Name" }),
      F("kind", "Type", "text", { group: "Name", description: "Kreisfreie Stadt, Stadtkreis, city-state, or the city-region the city is counted with (Hannover, Aachen, Saarbrücken)." }),
      ...econFields(true), ...densityField, ...rollupFields(true), ...(counties ? [areaField, ...Object.keys(COUNTY_LAND).map((k) => landFields.find((f) => f.key === `land_${k}`))] : []), energyField,
    ],
    highlight: (rows, o = {}) => {
      const cells = new Set();
      for (const r of rows) for (const c of r.ref.footprint || [r.ref.cell]) cells.add(c);
      return { cells, cities: rows.length <= (o.ringMax ?? 30) ? new Set(rows.map((r) => r.key)) : undefined };
    },
    rowAtCell: (cell) => { const c = cellMetro.get(cell); return c ? metroByCity.get(c) : null; },
    focus: (row) => app.selectCity(row.ref, { fly: true }),
    cellsOf: (row) => row.ref.footprint || [row.ref.cell],
  });

  // --- Kreise ---------------------------------------------------------------------------------------------------
  let counties_ = null;
  if (counties) {
    const cols = counties.columns;
    const cityName = new Map(cities.map((c) => [c.id, c.name]));
    const countyRows = cRows.map(({ r, i }) => {
      const v = {};
      cols.forEach((k, j) => (v[k] = r[j]));
      v.metro = v.cbsa ? cityName.get(v.cbsa) || null : null;
      if (fin(v.tourism) && fin(v.population)) v.nights = v.tourism * v.population;
      return { key: v.geoid, name: shortCounty(v.name), full: v.name, sub: v.state, level: "counties", ref: i, v };
    });
    // counties.json rows follow world.json counties; map by geoid anyway in case they ever diverge.
    const worldIdx = new Map((w.raw.counties || []).map((c, k) => [c.geoid, k]));
    for (const row of countyRows) row.ref = worldIdx.get(row.key) ?? row.ref;
    const rowByWorld = new Map(countyRows.map((r) => [r.ref, r]));
    // Kreise smaller than a hex own no cell: counties.json `cell` (the hex nearest the Kreis's centre) stands in.
    const cellsOfRow = (r) => countyCells.get(r.ref) || (Number.isInteger(r.v.cell) ? [r.v.cell] : []);
    const fields = counties.fields.filter((f) => f.key !== "cbsa" && f.key !== "cell").map((f) => ({
      ...F(f.key, f.label, f.format, { unit: f.unit, higher_is: f.higher_is, source: f.source, description: f.description, lens: COUNTY_LENS[f.key], group: groupOf(f.key) }),
    }));
    // NUTS code after the name and Land, then whether the Kreis is a city.
    const gi = fields.findIndex((f) => f.key === "geoid");
    if (gi >= 0) fields.push(...fields.splice(gi, 1));
    fields.splice(2, 0, F("metro", "City", "text", { group: "Name", description: "The city, when the Kreis is one of the 108 cities on the map." }));
    if (fields.some((f) => f.key === "tourism")) fields.push(F("nights", "Tourist nights (total)", "int", { unit: "nights per year", source: "eurostat_society", group: "Tourism", derived: true, description: "Tourist nights per resident × residents." }));
    counties_ = makeLevel({
      id: "counties", label: "Kreise", noun: "Kreis", plural: "Kreise",
      rows: countyRows, fields,
      highlight: (rows) => {
        const cells = new Set();
        for (const r of rows) for (const c of cellsOfRow(r)) cells.add(c);
        return { cells };
      },
      rowAtCell: (cell) => (countyOf[cell] >= 0 ? rowByWorld.get(countyOf[cell]) || null : null),
      focus: (row) => {
        let cells = cellsOfRow(row);
        if (!cells.length && row.v.cbsa) cells = cities.find((c) => c.id === row.v.cbsa)?.footprint || [];
        if (!cells.length) {
          const si = stateRows.findIndex((s) => s.key === row.v.state);
          return si >= 0 ? app.selectState(si, { fly: true }) : null;
        }
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const c of cells) {
          const x = grid.cx(c), y = grid.cy(c);
          x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y);
        }
        const R = grid.R * 6;
        frameBox(app, { x0: x0 - R, y0: y0 - R, x1: x1 + R, y1: y1 + R }, { pad: 24, maxScale: 2.4 });
      },
      cellsOf: (row) => cellsOfRow(row),
    });
  }

  // Drop numeric fields no row of a level carries (e.g. a column the data build left empty), so no table or chart
  // offers an empty column.
  for (const lv of [states_, metros, counties_]) if (lv) lv.pruneEmpty();

  const countiesOffMap = counties_ ? counties_.rows.filter((r) => !counties_.cellsOf(r).length).length : 0; // no hex, not even a stand-in
  return {
    app, nation, nat, vintage, countyVintage, countiesOffMap, indKeys,
    levels: { states: states_, metros, counties: counties_ },
    stateCells, countyCells, cellMetro, metroByCity,
    items, typeById,
    source: (id) => srcTitle.get(id) || null,
    /** True when at least one row of the level has a finite value for the field. */
    has: (level, key) => !!data_has(level, key),
  };
}
const data_has = (level, key) => level && level.rows.some((r) => fin(r.v[key]));

/** "Stuttgart, Stadtkreis" → "Stuttgart (city)", "Heilbronn, Landkreis" → "Heilbronn (Kreis)" (tables and labels). */
export function shortCounty(name) {
  return String(name || "").replace(/, (Kreisfreie Stadt|Stadtkreis)$/, " (city)").replace(/, Landkreis$/, " (Kreis)");
}

function groupOf(k) {
  if (["population", "density", "median_age", "old_age", "fertility", "growth"].includes(k)) return "People";
  if (["gdp", "gdp_per_capita"].includes(k)) return "Economy";
  if (["employed", "jobs_ratio", "manufacturing", "science_share", "public_share"].includes(k)) return "Work";
  if (["region_income", "region_unemployment"].includes(k)) return "Prosperity";
  if (["region_tertiary"].includes(k)) return "Knowledge";
  if (["region_life_exp"].includes(k)) return "Health";
  if (["tourism", "nights"].includes(k)) return "Tourism";
  if (["forest", "crop", "pasture", "developed", "land_km2"].includes(k)) return "Land";
  if (["name", "state", "metro", "geoid"].includes(k)) return "Name";
  return "Other";
}

function makeLevel(def) {
  const fieldByKey = new Map(def.fields.map((f) => [f.key, f]));
  const byKey = new Map(def.rows.map((r) => [r.key, r]));
  return {
    ...def,
    byKey,
    field: (k) => fieldByKey.get(k) || null,
    value: (row, k) => row.v[k] ?? null,
    numericFields: () => def.fields.filter((f) => f.format !== "text"),
    /** Add fields after the fact (optional files that load on demand); a key already present is skipped. */
    addFields(list) {
      for (const f of list) {
        if (fieldByKey.has(f.key)) continue;
        def.fields.push(f);
        fieldByKey.set(f.key, f);
      }
      this.pruneEmpty();
    },
    pruneEmpty() {
      for (let i = def.fields.length - 1; i >= 0; i--) {
        const f = def.fields[i];
        if (f.key === "name") continue;
        const empty = f.format === "text" ? !def.rows.some((r) => r.v[f.key] != null && r.v[f.key] !== "") : !def.rows.some((r) => fin(r.v[f.key]));
        if (empty) { def.fields.splice(i, 1); fieldByKey.delete(f.key); }
      }
    },
  };
}

// --- fields from files that load on demand ------------------------------------------------------------------------
// extendData(data, names) loads the named files (districts, citizens) through app.loadData and adds their columns to
// the levels once per data model. Missing files (null) add nothing. Returns the loaded files by name.
const F4 = (key, label, format, o = {}) => ({ key, label, format, unit: o.unit || null, higher_is: o.higher_is || "neutral", source: o.source || "", description: o.description || "", lens: o.lens || null, group: o.group || "Other", derived: !!o.derived });

export async function extendData(data, names) {
  const app = data.app;
  const files = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await app.loadData(n).catch(() => null)])));
  data.extended ??= new Set();
  for (const n of names) {
    if (data.extended.has(n) || !files[n]) continue;
    data.extended.add(n);
    try {
      if (n === "districts") extendDistricts(data, files[n]);
      if (n === "citizens") extendCitizens(data, files[n]);
    } catch (err) {
      console.error(`advisors: could not add the ${n} columns`, err);
    }
  }
  return files;
}

function extendDistricts(data, d) {
  const { metros, counties } = data.levels;
  const cat = new Map((d.catalog || []).map((c) => [c.id, c]));
  const vint = d.vintage || "Eurostat";
  const src = (d.sources || [])[0] || "eurostat_economy";
  metros.addFields([
    F4("city_type", "City type", "text", { source: src, group: "Districts", description: `The city's badge: named after its strongest district, or after a speciality at least 3× the national share of jobs (${vint}). Blank: no district passes (a diversified economy).` }),
    F4("districts", "Districts", "text", { source: src, group: "Districts", description: `Industry districts the city qualifies for, strongest first. ${d.rule?.text || ""}` }),
    F4("n_districts", "Number of districts", "int", { source: src, group: "Districts", description: `How many districts pass the rule (up to ${d.rule?.max_per_city || 4}).` }),
    F4("top_industry", "Most specialised industry", "text", { source: src, group: "Districts", description: "The industry group with the highest location quotient." }),
    F4("top_lq", "Its location quotient", "lq", { unit: "× the national share of jobs", source: src, group: "Districts", description: "Location quotient of the most specialised industry group: its share of the city's jobs ÷ its share of Germany's jobs." }),
  ]);
  for (const r of metros.rows) {
    const c = d.cities?.[r.key];
    const top = c?.top?.[0];
    Object.assign(r.v, {
      city_type: c?.badge?.label ?? null,
      districts: c ? (c.districts || []).map((x) => cat.get(x.id)?.name || x.id).join(", ") || null : null,
      n_districts: c ? (c.districts || []).length : null,
      top_industry: top ? d.industries?.[top.naics]?.title || top.naics : null,
      top_lq: top?.lq ?? null,
    });
  }
  if (counties && d.counties) {
    counties.addFields([
      F4("districts", "Districts", "text", { source: src, group: "Districts", description: `Industry districts the Kreis qualifies for, strongest first (${vint}). ${d.rule?.county_note || ""}` }),
    ]);
    for (const r of counties.rows) {
      const c = d.counties[r.key];
      r.v.districts = c ? (c.districts || []).map((x) => cat.get(x[0])?.name || x[0]).join(", ") || null : null;
    }
  }
}

// Citizens: the shares of each row (jobs by industry group, residents by age) per city.
function extendCitizens(data, cz) {
  const { metros } = data.levels;
  const vint = cz.vintage || "Eurostat";
  const rowDesc = cz.rows || {};
  const grp = { workforce: "Citizens: work", age: "Citizens: age" };
  const list = Object.entries(cz.groups || {}).filter(([row]) => grp[row]).flatMap(([row, gs]) => gs.map((g) => [row, g.key, g.label]));
  const src = (row) => (row === "age" ? "eurostat_population" : "eurostat_economy");
  metros.addFields([
    ...list.map(([row, key, lbl]) => F4(`cz_${key}`, row === "age" ? `Aged ${lbl}` : lbl, "pct", {
      unit: `share of ${(rowDesc[row] || row).toLowerCase()}`, source: src(row), group: grp[row],
      description: `${lbl}: share of ${(rowDesc[row] || row).toLowerCase()} (${vint}).`,
    })),
    F4("cz_old_age", "Old-age ratio (65+ ÷ 15-64)", "pct", { unit: "people 65+ per person aged 15-64", source: "eurostat_population", group: grp.age, description: `Residents aged 65+ ÷ residents aged 15-64 (${vint}).` }),
    F4("cz_specialist", "Most over-represented group", "text", { source: "eurostat_economy", group: "Citizens", description: `The group most over-represented against the national share. ${cz.rule?.text || ""}` }),
  ]);
  const label = new Map(list.map(([row, key, lbl]) => [`${row}.${key}`, lbl]));
  for (const r of metros.rows) {
    const c = cz.cities?.[r.key];
    for (const [row, key] of list) r.v[`cz_${key}`] = c?.[row]?.shares?.[key] ?? null;
    r.v.cz_old_age = oldAgeOf(c?.age);
    const sp = (c?.specialists || []).filter((s) => s.ratio >= 1).sort((a, b) => b.ratio - a.ratio)[0];
    r.v.cz_specialist = sp ? `${label.get(`${sp.row}.${sp.key}`) || sp.key} ×${sp.ratio.toFixed(1)}` : null;
  }
  metros.pruneEmpty();
}

/** Old-age ratio from a citizens.json age row (65+ ÷ 15-64 = elder ÷ (young + midlife)). */
export function oldAgeOf(age) {
  const c = age?.counts;
  if (!c) return null;
  return ratio(c.elder, (c.young || 0) + (c.midlife || 0));
}

/** The highlight for a set of rows of one level, with defaults (gold outline, other land dimmed when asked). */
export function rowsHighlight(level, rows, opts = {}) {
  if (!level || !rows || !rows.length) return null;
  const one = rows.length === 1 ? rows[0] : null;
  const label = opts.label ?? (one ? (one.level === "states" ? one.name : `${one.full || one.name}${one.sub ? `, ${one.sub}` : ""}`) : "");
  return { ...level.highlight(rows, opts), dimOthers: !!opts.dim, color: opts.color, label };
}
