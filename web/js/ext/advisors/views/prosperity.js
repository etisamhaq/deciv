// Prosperity advisor: GDP per resident (where the work is) against household income (where people live), and
// unemployment. Household income and unemployment are published for NUTS 2 regions and Länder only.
import { esc, fin, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, euros, pct, int, count3, fmtShort } from "../core/fmt.js";
import { barList, histogram, rampLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, mapPicker, sourcesHtml, topBy, frameBtn } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { lensHasData } from "../core/lenses.js";

const CITY_MIN = 100000;

export function mount(ctx) {
  const { app, data, el, link } = ctx;
  const n = data.nat;
  const { states, metros, counties } = data.levels;
  let gHist = null, gTable = null;
  // Per level: the income and unemployment keys (Kreise carry their NUTS 2 region's values).
  const K = {
    states: { inc: "hh_income", un: "unemployment" },
    metros: { inc: "hh_income", un: "unemployment" },
    counties: { inc: "region_income", un: "region_unemployment" },
  };

  el.insertAdjacentHTML("beforeend", tiles([
    { label: "GDP per resident", value: money(n.gdp_per_capita), sub: `${n.gdp_year || ""}, where the work is done` },
    { label: "Household income", value: euros(n.hh_income), sub: `disposable, per resident${n.hh_income_year ? `, ${n.hh_income_year}` : ""}` },
    { label: "Unemployment", value: pct(n.unemployment), sub: `of the labour force${n.unemployment_year ? `, ${n.unemployment_year}` : ""}` },
  ]));

  // --- map colour -----------------------------------------------------------------------------------------------
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const lensOpt = (value, label, id) => (lensHasData(app, id) ? [{ value, label, lens: () => id }] : []);
  const mapOpts = [...lensOpt("gdp", "GDP per resident", "gdp_capita"), ...lensOpt("income", "Income", "income"), ...lensOpt("unemp", "Unemployment", "unemployment"), { value: "terrain", label: "Terrain", lens: () => null }];
  const picker = mapPicker(ctx, mapRow, { value: mapOpts[0].value, options: mapOpts });

  // --- output vs income -----------------------------------------------------------------------------------------
  const aBody = section(el, { title: "Output and income", note: "GDP per resident counts output where the work is done; household income counts what residents have to spend, where they live. Cities full of workplaces sit far to the right; their commuter belts sit to the left at a similar income. Drag a rectangle to select places; hover the map to find one here." });
  const aCtl = document.createElement("div");
  aCtl.className = "adv-row";
  aBody.appendChild(aCtl);
  let level = counties ? "counties" : "states";
  segmented(aCtl, { label: "Places", value: level, options: [...(counties ? [{ value: "counties", label: "Kreise" }] : []), { value: "metros", label: "Cities" }, { value: "states", label: "Länder" }], onChange: (v) => { level = v; drawScatter(); } });
  const lv = () => data.levels[level];
  const inc = (r) => r.v[K[level].inc];
  const un = (r) => r.v[K[level].un];
  const unDom = robustDomain([...states.rows.map((r) => r.v.unemployment), ...(counties ? counties.rows.map((r) => r.v.region_unemployment) : [])], 0.02) || [0.02, 0.08];
  const unColor = colorScale({ type: "seq", domain: unDom, ramp: RAMPS.heat });
  const scatter = createScatter(aBody, {
    height: 310, points: [],
    x: { label: "GDP per resident", fmt: money, log: true },
    y: { label: "Household income per resident", fmt: money },
    size: { label: "Population", fmt: count3, max: 14, min: 1.6 },
    color: (c) => unColor(c), colorLabel: "Unemployment", colorFmt: (v) => pct(v),
    onHover: (p) => { link.hover(p ? rowsHighlight(lv(), [p.row]) : null); gTable?.setHot(p && level === "counties" ? p.key : null, false); },
    onClick: (p) => lv().focus(p.row),
    onBrush: (set) => {
      const sel = set ? lv().rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(lv(), sel, { dim: true }) : null, { frame: sel.length > 1 });
      selInfo.innerHTML = sel.length ? `<b>${int(sel.length)}</b> ${esc(lv().plural || lv().label)} selected · ${count3(sel.reduce((a, r) => a + (r.v.population || 0), 0))} people ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>` : "";
    },
  });
  aBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.heat, domain: unDom, fmt: (v) => fmtShort("pct", v), label: "Unemployment (Kreise and cities: their NUTS 2 region)" }));
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  aBody.appendChild(selInfo);
  const clearSel = () => { scatter.setSelected(null); link.base(null); selInfo.innerHTML = ""; };
  selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) clearSel(); });
  function drawScatter() {
    clearSel();
    const rows = lv().rows.filter((r) => fin(r.v.gdp_per_capita) && fin(inc(r)));
    scatter.update({
      points: rows.map((r) => ({ key: r.key, x: r.v.gdp_per_capita, y: inc(r), s: r.v.population, c: un(r), label: r.name, sub: level === "states" ? "" : r.sub, row: r })),
      labels: topBy(rows, (r) => r.v.gdp_per_capita, { n: 4 }).concat(topBy(rows, (r) => r.v.population, { n: 4 })).map((x) => x.r.key),
      refX: fin(n.gdp_per_capita) ? [{ v: n.gdp_per_capita, label: "Germany" }] : [],
      refY: fin(n.hh_income) ? [{ v: n.hh_income, label: "" }] : [],
    });
  }
  drawScatter();

  // --- GDP per resident, Kreise ---------------------------------------------------------------------------------
  if (counties && data.has(counties, "gdp_per_capita")) {
    const gBody = section(el, { title: "Output per resident", note: "Kreise by GDP per resident (log scale). The top end is cities and Kreise with large employers that draw commuters (car plants, airports, head offices); jobs per resident shows how many come in." });
    const gDom = (() => { const v = counties.rows.map((r) => r.v.gdp_per_capita).filter((x) => fin(x) && x > 0); return v.length ? [Math.min(...v) * 0.95, Math.max(...v) * 1.05] : [10000, 200000]; })();
    gHist = histogram(gBody, {
      values: counties.rows.map((r) => ({ key: r.key, v: r.v.gdp_per_capita })), log: true, bins: 30, domain: gDom, height: 120,
      fmt: (v) => money(v), unitLabel: "Kreise", label: "Histogram of GDP per resident by Kreis",
      colorOf: (_, t) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.gold })(t),
      markers: fin(n.gdp_per_capita) ? [{ v: n.gdp_per_capita, label: `Germany ${money(n.gdp_per_capita)}` }] : [],
      onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => counties.byKey.get(k)), { dim: true }) : null),
      onClick: () => { if (mapOpts.some((o) => o.value === "gdp")) picker.set("gdp"); },
    });
    gTable = createTable(gBody, {
      caption: "GDP per resident by Kreis", rank: true, maxHeight: 260, search: "Search Kreise",
      rows: counties.rows.filter((r) => fin(r.v.gdp_per_capita)),
      columns: [
        { key: "name", label: "Kreis", align: "l", width: "minmax(0,1.6fr)", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
        { key: "population", label: "People", value: (r) => r.v.population, text: (r) => count3(r.v.population) },
        { key: "gdp_per_capita", label: "GDP per resident", short: "GDP / resident", value: (r) => r.v.gdp_per_capita, text: (r) => money(r.v.gdp_per_capita), bar: { max: Math.max(...counties.rows.map((r) => r.v.gdp_per_capita || 0), 1), color: "rgba(224,181,76,.32)" } },
        ...(data.has(counties, "jobs_ratio") ? [{ key: "jobs_ratio", label: "Jobs per resident", short: "Jobs / resident", value: (r) => r.v.jobs_ratio, text: (r) => (fin(r.v.jobs_ratio) ? r.v.jobs_ratio.toFixed(2) : "–") }] : []),
      ],
      sort: { key: "gdp_per_capita", dir: "desc" },
      onHover: (r) => { link.hover(r ? rowsHighlight(counties, [r]) : null); if (level === "counties") scatter.setHot(r ? r.key : null); },
      onClick: (r) => counties.focus(r),
    });
    ctx.cleanup(() => gTable?.destroy?.());
  }

  // --- household income -----------------------------------------------------------------------------------------
  if (data.has(states, "hh_income")) {
    const iBody = section(el, { title: "Household income by Land", note: `Disposable income of private households per resident${n.hh_income_year ? ` (${n.hh_income_year})` : ""}: what is left to spend or save after taxes and transfers. Eurostat publishes it only down to the 38 NUTS 2 regions, so Kreise show their region's figure.` });
    const list = topBy(states.rows, (r) => r.v.hh_income, { n: 16 });
    const max = Math.max(1, ...list.map((x) => x.v));
    barList(iBody, {
      rank: true, max, ariaLabel: "Household income by Land",
      rows: list.map((x) => ({ key: x.r.key, label: x.r.name, value: x.v, text: euros(x.v), sub: fin(n.hh_income) ? `${x.v >= n.hh_income ? "+" : "−"}${pct(Math.abs(x.v / n.hh_income - 1), 0)}` : "", color: "#3f9c82", row: x.r })),
      onHover: (r) => link.hover(r ? rowsHighlight(states, [r.row]) : null),
      onClick: (r) => states.focus(r.row),
    });
  }

  // --- unemployment ---------------------------------------------------------------------------------------------
  const uBody = section(el, { title: "Unemployment", note: `Unemployed ÷ labour force, ages 15-74 (Labour Force Survey${n.unemployment_year ? `, ${n.unemployment_year}` : ""}). Cities show the rate of their NUTS 2 region; cities of ${count3(CITY_MIN)}+ people.` });
  const uHost = document.createElement("div");
  let uLevel = "states";
  segmented(uBody, { label: "Areas", value: uLevel, options: [{ value: "states", label: "Länder" }, { value: "metros", label: "Cities (their region)" }], onChange: (v) => { uLevel = v; drawU(); } });
  uBody.appendChild(uHost);
  function drawU() {
    uHost.innerHTML = "";
    const lvU = data.levels[uLevel];
    const min = uLevel === "states" ? 0 : CITY_MIN;
    const high = topBy(lvU.rows, (r) => r.v.unemployment, { n: 8, min });
    const low = topBy(lvU.rows, (r) => r.v.unemployment, { n: 8, min, asc: true });
    if (!high.length) { uHost.innerHTML = `<p class="adv-empty">No unemployment figures for these areas.</p>`; return; }
    const max = Math.max(...high.map((x) => x.v));
    const nu = n.unemployment;
    const mk = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: uLevel === "metros" ? x.r.sub : "", value: x.v, text: pct(x.v), tone: fin(nu) ? (x.v > nu * 1.03 ? "bad" : x.v < nu * 0.97 ? "good" : null) : null, row: x.r }));
    const o = { max, onHover: (r) => link.hover(r ? rowsHighlight(lvU, [r.row]) : null), onClick: (r) => lvU.focus(r.row) };
    uHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Highest</h4>`);
    barList(uHost, { ...o, rows: mk(high) });
    uHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Lowest</h4>`);
    barList(uHost, { ...o, rows: mk(low) });
  }
  drawU();

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["eurostat_economy", "eurostat_population"], [
    "GDP per resident divides output at the place of work by residents: it is not what residents earn. Wolfsburg, Ingolstadt or Schweinfurt look very rich because tens of thousands commute in.",
    "Household income and unemployment exist only for Länder and the 38 NUTS 2 regions (Regierungsbezirke and similar); a Kreis or city shows its region's value, so neighbours share one number.",
    "Unemployment follows the international (ILO) definition of the Labour Force Survey and runs lower than the registered unemployment of the Federal Employment Agency.",
    ...(data.countiesOffMap ? [`${int(data.countiesOffMap)} of the smallest Kreise are smaller than one hex, so selecting them outlines nothing on the map.`] : []),
  ]));

  return {
    onMapHover(h) {
      const l = lv();
      const r = h.cell >= 0 ? l.rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      const c = h.cell >= 0 && counties ? counties.rowAtCell(h.cell) : null;
      gTable?.setHot(c ? c.key : null);
      gHist?.setHot(c && gHist.binOf ? gHist.binOf(c.v.gdp_per_capita)?.i ?? null : null);
    },
    onEscape() {
      if (scatter.selected) { clearSel(); return true; }
      return false;
    },
  };
}
