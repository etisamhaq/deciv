// Economy advisor: gross value added by industry, the Länder's make-up, city GDP on the map, leaders,
// specialisation and growth vs output.
import { esc, fin, ratio, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, pct, signedPct, count3, fmtShort } from "../core/fmt.js";
import { barList, stackedBars, rampLegend, sizeLegend, swatchLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, selectBox, sourcesHtml, frameBtn } from "../core/view.js";
import { rowsHighlight, indShort } from "../core/data.js";
import { icon } from "../../../ui/icon.js";
import { hasIcon } from "../../../icons.js";

export const CITY_MIN = 100000;
const IND_ICON = { agriculture: "i-agriculture", mining_energy: "i-mining", manufacturing: "i-manufacturing", construction: "i-construction", trade_transport_info: "i-transportation", finance_business: "i-finance", public_other: "i-public_admin" };
export const IND_COLOR = { agriculture: "#7fbf3f", mining_energy: "#8a7a5a", manufacturing: "#d9823b", construction: "#c9a43a", trade_transport_info: "#2fa4b8", finance_business: "#4a86d6", public_other: "#c25b9a" };
const indIcon = (k) => (IND_ICON[k] && hasIcon(IND_ICON[k]) ? icon(IND_ICON[k], "•", { size: 14 }) : "");

export function mount(ctx) {
  const { app, data, el, link, params } = ctx;
  const nation = app.data.nation;
  const n = nation.nation || {};
  const metros = data.levels.metros;
  const rows = metros.rows;
  const gdpInd = n.gdp_by_industry || {};
  const gvaTotal = Object.values(gdpInd).filter(fin).reduce((a, v) => a + v, 0) || null;
  const jobInd = Object.keys(nation.industries || {});
  const label = (k) => indShort(nation, k);
  const fullLabel = (k) => nation.gdp_industries?.[k] || nation.industries?.[k] || k;

  // --- headline -------------------------------------------------------------------------------------------------
  const topInd = Object.entries(gdpInd).filter(([, v]) => fin(v)).sort((a, b) => b[1] - a[1])[0];
  el.insertAdjacentHTML("beforeend", tiles([
    { label: `GDP ${n.gdp_year || ""}`, value: money(n.gdp), sub: "current prices" },
    { label: "Per resident", value: money(n.gdp_per_capita ?? ratio(n.gdp, n.population)), sub: "GDP ÷ residents" },
    { label: "Largest industry", value: topInd ? label(topInd[0]) : "–", sub: topInd && gvaTotal ? `${pct(topInd[1] / gvaTotal)} of value added` : "" },
  ]));

  // --- value added by industry ----------------------------------------------------------------------------------
  const states = app.data.states || [];
  const indBody = section(el, { title: "Value added by industry", kicker: `Germany · ${n.gva_year || n.gdp_year || ""}`, note: "Gross value added by each of the seven industry groups, where the work is done. Hover an industry to light up the five Länder where it is the largest share of the economy; click it to rank the cities that specialise in it." });
  const indRows = Object.entries(gdpInd).filter(([, v]) => fin(v)).sort((a, b) => b[1] - a[1]).map(([k, v]) => ({
    key: k, label: label(k), full: fullLabel(k), value: v, text: money(v), sub: gvaTotal ? pct(v / gvaTotal) : "", icon: indIcon(k), color: IND_COLOR[k],
  }));
  const gvaShare = (o, k) => { const t = Object.values(o?.gdp_by_industry || {}).filter(fin).reduce((a, v) => a + v, 0); return t ? ratio(o.gdp_by_industry?.[k], t) : null; };
  const indBars = barList(indBody, {
    rows: indRows, ariaLabel: "Value added by industry",
    onHover: (r) => {
      if (!r) return link.hover(null);
      const top = states.map((s, i) => ({ i, v: gvaShare(s, r.key) })).filter((x) => fin(x.v)).sort((a, b) => b.v - a.v).slice(0, 5);
      link.hover({ states: new Set(top.map((x) => x.i)), dimOthers: true, label: `${r.label}: top Länder` });
    },
    onClick: (r) => { if (jobInd.includes(r.key)) { setIndustry(r.key); specBody.scrollIntoView({ behavior: "smooth", block: "start" }); } },
  });

  // --- the Länder's make-up -------------------------------------------------------------------------------------
  const keys = Object.keys(gdpInd).map((k) => ({ key: k, label: label(k), color: IND_COLOR[k] || "#999" }));
  const lBody0 = section(el, { title: "The Länder's economies", note: "Each Land's value added by industry group, largest economy first. Switch to shares to compare their make-up; hover a segment to outline the Land, click to open it." });
  let norm = false;
  const stHost = document.createElement("div");
  segmented(lBody0, { label: "Show", value: "eur", options: [{ value: "eur", label: "Euro" }, { value: "share", label: "Shares" }], onChange: (v) => { norm = v === "share"; drawStates(); } });
  lBody0.appendChild(stHost);
  lBody0.insertAdjacentHTML("beforeend", swatchLegend(keys));
  let stBars = null;
  function drawStates() {
    stHost.innerHTML = "";
    const list = states.map((s, i) => ({ s, i })).filter(({ s }) => s.gdp_by_industry).sort((a, b) => (b.s.gdp || 0) - (a.s.gdp || 0));
    stBars = stackedBars(stHost, {
      normalize: norm, keys, ariaLabel: "Value added by Land and industry",
      fmt: (v) => money(v),
      rows: list.map(({ s, i }) => ({ key: s.abbr, idx: i, label: s.name, parts: s.gdp_by_industry, text: money(s.gdp) })),
      onHover: (x) => link.hover(x ? { states: new Set([x.row.idx]), dimOthers: true, label: x.part ? `${x.row.label}: ${label(x.part)} ${pct(gvaShare(states[x.row.idx], x.part))}` : x.row.label } : null),
      onClick: (x) => app.selectState(x.row.idx, { fly: true }),
    });
  }
  drawStates();

  // --- map: city GDP circles ------------------------------------------------------------------------------------
  const mapBody = section(el, { title: "City economies on the map", note: `Each circle is one of the ${rows.length} cities: its area is the city's GDP, its colour GDP per resident. Hover a circle for numbers; click to open the city.` });
  const ppDomain = robustDomain(rows.map((r) => r.v.gdp_per_capita), 0.03, true) || [30000, 120000];
  const ppColor = colorScale({ type: "seq", domain: ppDomain, ramp: RAMPS.gold });
  const gMax = Math.max(1, ...rows.map((r) => r.v.gdp || 0));
  const bubbles = ctx.bubbles("gdp", {
    rMax: 26, minR: 1.5, alpha: 0.6,
    tip: (b) => `<b>${esc(b.row.name)}</b> <span class="sub">${esc(b.row.sub)}</span><br>GDP <b>${money(b.row.v.gdp)}</b> · per resident <b>${money(b.row.v.gdp_per_capita)}</b><br>${count3(b.row.v.population)} people`,
    onHover: (b) => { table.setHot(b ? b.key : null); scatter.setHot(b ? b.key : null); link.hover(b ? rowsHighlight(metros, [b.row]) : null); },
    onClick: (b) => app.selectCity(b.row.ref),
  });
  const bubbleItems = rows.filter((r) => fin(r.v.gdp) && r.ref.cell != null).map((r) => ({ key: r.key, x: app.w.grid.cx(r.ref.cell), y: app.w.grid.cy(r.ref.cell), value: r.v.gdp, color: ppColor(r.v.gdp_per_capita), row: r }));
  bubbles.set(bubbleItems, { vMax: gMax });
  const showBubbles = document.createElement("label");
  showBubbles.className = "adv-check";
  showBubbles.innerHTML = `<input type="checkbox" checked> Show GDP circles`;
  showBubbles.querySelector("input").addEventListener("change", (e) => bubbles.set(e.target.checked ? bubbleItems : [], { vMax: gMax }));
  mapBody.appendChild(showBubbles);
  mapBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.gold, domain: ppDomain, fmt: money, label: "GDP per resident" })
    + sizeLegend([1e10, 5e10, 1.5e11].filter((v) => v <= gMax * 1.05), (v) => 26 * Math.sqrt(v / gMax), money, "Circle area = GDP (at the home zoom)"));

  // --- leaders --------------------------------------------------------------------------------------------------
  const lBody = section(el, { title: "Leading cities", note: `GDP per resident and growth rank only cities of ${count3(CITY_MIN)}+ people. GDP per resident is high where many people commute in to work.` });
  const big = rows.filter((r) => (r.v.population || 0) >= CITY_MIN);
  segmented(lBody, {
    label: "Rank by", value: "gdp",
    options: [{ value: "gdp", label: "Largest GDP" }, { value: "gdp_per_capita", label: "GDP per resident" }, { value: "growth", label: "Fastest growing" }],
    onChange: (v) => { table.setRows(v === "gdp" ? rows : big); table.setColumns(cols, { key: v, dir: "desc" }); },
  });
  const cols = [
    { key: "name", label: "City", align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
    { key: "gdp", label: "GDP", value: (r) => r.v.gdp, text: (r) => money(r.v.gdp), bar: { max: gMax, color: "rgba(224,181,76,.35)" } },
    { key: "gdp_per_capita", label: "Per resident", value: (r) => r.v.gdp_per_capita, text: (r) => money(r.v.gdp_per_capita) },
    { key: "growth", label: "Growth", value: (r) => r.v.growth, text: (r) => signedPct(r.v.growth) },
  ];
  const table = createTable(lBody, {
    caption: "Cities by GDP", columns: cols, rows, sort: { key: "gdp", dir: "desc" }, rank: true, maxHeight: 280,
    search: "Search cities",
    onHover: (r) => { link.hover(r ? rowsHighlight(metros, [r]) : null); bubbles.setHot(r ? r.key : null); scatter.setHot(r ? r.key : null); },
    onClick: (r) => app.selectCity(r.ref),
  });

  // --- specialisation -------------------------------------------------------------------------------------------
  const specBody = section(el, { title: "Who specialises in what", note: `Location quotient: the industry's share of a city's jobs ÷ its share of Germany's jobs. ×2 means twice as concentrated as the country. Cities of ${count3(CITY_MIN)}+ people; the 15 most specialised are outlined on the map.` });
  let industry = params.industry && jobInd.includes(params.industry) ? params.industry : jobInd.includes("manufacturing") ? "manufacturing" : jobInd[0];
  const indSel = selectBox(specBody, {
    label: "Industry", value: industry,
    options: jobInd.map((k) => ({ value: k, label: label(k) })),
    onChange: (v) => setIndustry(v),
  });
  const specInfo = document.createElement("p");
  specInfo.className = "adv-note";
  specBody.appendChild(specInfo);
  const lq = (r, k = industry) => {
    const o = r.ref;
    const de = ratio(n.jobs?.[k], n.employed);
    return de ? ratio(ratio(o.jobs?.[k], o.employed), de) : null;
  };
  const specCols = (maxLq) => [
    { key: "name", label: "City", align: "l", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
    { key: "share", label: "Share of jobs", value: (r) => ratio(r.ref.jobs?.[industry], r.ref.employed), text: (r) => pct(ratio(r.ref.jobs?.[industry], r.ref.employed)) },
    { key: "lq", label: "LQ", value: (r) => lq(r), text: (r) => (fin(lq(r)) ? `×${lq(r).toFixed(2)}` : "–"), bar: { max: maxLq, color: "rgba(74,134,214,.45)" } },
    { key: "workers", label: "Jobs", value: (r) => r.ref.jobs?.[industry], text: (r) => count3(r.ref.jobs?.[industry]) },
  ];
  const specTable = createTable(specBody, {
    caption: "Most specialised cities", rank: true, maxHeight: 260, rows: [],
    columns: specCols(1),
    sort: { key: "lq", dir: "desc" },
    onHover: (r) => { link.hover(r ? rowsHighlight(metros, [r]) : null); scatter.setHot(r ? r.key : null); bubbles.setHot(r ? r.key : null); },
    onClick: (r) => app.selectCity(r.ref),
  });

  // --- scatter --------------------------------------------------------------------------------------------------
  const scBody = section(el, { title: "Growth vs output", note: "Each dot is a city: GDP per resident across, population growth up, size = population. Drag a rectangle to select cities and outline them on the map." });
  const scCtl = document.createElement("div");
  scCtl.className = "adv-row";
  scBody.appendChild(scCtl);
  let colorBy = "lq", allCities = false;
  const colorOpts = [
    { value: "lq", label: "Specialisation (chosen industry)" },
    ...(data.has(metros, "unemployment") ? [{ value: "unemployment", label: "Unemployment (region)" }] : []),
    ...(data.has(metros, "hh_income") ? [{ value: "hh_income", label: "Household income (region)" }] : []),
    { value: "none", label: "None" },
  ];
  selectBox(scCtl, { label: "Colour", value: colorBy, options: colorOpts, onChange: (v) => { colorBy = v; drawScatter(); } });
  segmented(scCtl, { label: "Cities", value: "big", options: [{ value: "big", label: `${count3(CITY_MIN)}+` }, { value: "all", label: "All" }], onChange: (v) => { allCities = v === "all"; drawScatter(); } });
  const legendEl = document.createElement("div");
  const scatter = createScatter(scBody, {
    points: [], height: 300,
    x: { label: "GDP per resident", fmt: (v) => money(v), log: true },
    y: { label: "Population growth", fmt: (v) => fmtShort("signed", v) },
    size: { label: "Population", fmt: count3, max: 15, min: 2 },
    refY: [{ v: n.growth ?? 0, label: `Germany ${signedPct(n.growth)}` }],
    onHover: (p) => { link.hover(p ? rowsHighlight(metros, [p.row]) : null); bubbles.setHot(p ? p.key : null); table.setHot(p ? p.key : null, false); },
    onClick: (p) => app.selectCity(p.row.ref),
    onBrush: (set) => {
      const sel = set ? rows.filter((r) => set.has(r.key)) : [];
      link.base(sel.length ? rowsHighlight(metros, sel, { dim: true }) : specHighlight(), { frame: sel.length > 1 });
      bubbles.setSelected(set);
      brushInfo.innerHTML = sel.length ? brushSummary(sel) : "";
    },
  });
  scBody.appendChild(legendEl);
  const brushInfo = document.createElement("div");
  brushInfo.className = "adv-brushinfo";
  scBody.appendChild(brushInfo);
  function brushSummary(sel) {
    const pop = sel.reduce((a, r) => a + (r.v.population || 0), 0);
    const gdp = sel.reduce((a, r) => a + (r.v.gdp || 0), 0);
    return `<b>${sel.length}</b> cities selected · ${count3(pop)} people · ${money(gdp)} GDP (${pct(gdp / n.gdp)} of Germany) ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>`;
  }
  brushInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) { scatter.setSelected(null); link.base(specHighlight()); bubbles.setSelected(null); brushInfo.innerHTML = ""; } });

  function drawScatter() {
    const list = rows.filter((r) => allCities || (r.v.population || 0) >= CITY_MIN);
    const cv = (r) => (colorBy === "lq" ? lq(r) : colorBy === "none" ? null : r.v[colorBy]);
    let color = null, legend = "";
    if (colorBy !== "none") {
      const dom = robustDomain(list.map(cv), 0.03, colorBy === "lq") || [0, 1];
      const spec = colorBy === "lq" ? { type: "seq", domain: [Math.max(0.2, dom[0]), Math.max(1.5, dom[1])], log: true, ramp: RAMPS.seq } : { type: "seq", domain: dom, ramp: colorBy === "unemployment" ? RAMPS.heat : RAMPS.gold };
      const cs = colorScale(spec);
      color = (c) => cs(c);
      const f = colorBy === "lq" ? (v) => `×${v.toFixed(1)}` : colorBy === "unemployment" ? (v) => pct(v) : money;
      legend = rampLegend({ ramp: spec.ramp, domain: spec.domain, fmt: f, log: spec.log, label: colorBy === "lq" ? `Specialisation: ${label(industry)}` : colorBy === "unemployment" ? "Unemployment of the city's region" : "Household income per resident, of the city's region" });
    }
    const labels = [...list].sort((a, b) => (b.v.population || 0) - (a.v.population || 0)).slice(0, 8).map((r) => r.key);
    scatter.update({
      points: list.filter((r) => fin(r.v.gdp_per_capita) && fin(r.v.growth)).map((r) => ({ key: r.key, x: r.v.gdp_per_capita, y: r.v.growth, s: r.v.population, c: cv(r), label: r.name, sub: r.sub, row: r })),
      color, labels, colorLabel: colorBy === "none" ? null : colorBy === "lq" ? "LQ" : colorBy === "unemployment" ? "Unemployment" : "Income",
      colorFmt: colorBy === "lq" ? (v) => `×${(+v).toFixed(2)}` : colorBy === "unemployment" ? pct : money,
    });
    legendEl.innerHTML = legend;
  }

  let specTop = [];
  const specHighlight = () => (specTop.length ? rowsHighlight(metros, specTop, { ringMax: 15 }) : null);
  function setIndustry(k) {
    industry = k;
    indSel.set(k);
    const list = big.filter((r) => fin(lq(r))).sort((a, b) => lq(b) - lq(a));
    specTop = list.slice(0, 15);
    const maxLq = Math.max(1, ...list.slice(0, 40).map((r) => lq(r)));
    specTable.setColumns(specCols(maxLq), { key: "lq", dir: "desc" });
    specTable.setRows(list);
    const de = ratio(n.jobs?.[k], n.employed);
    specInfo.innerHTML = `Germany: <b>${pct(de)}</b> of jobs (${count3(n.jobs?.[k])}) are in ${esc(fullLabel(k).toLowerCase())}.`;
    if (!scatter.selected) link.base(specHighlight());
    indBars.setSelected(k);
    drawScatter();
  }
  if (industry) setIndustry(industry);

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["eurostat_economy", "eurostat_population", "gisco_nuts"], [
    "GDP, value added and jobs are all counted where the work is done (Eurostat regional accounts), so a city full of workplaces looks rich per resident and its commuter belt looks poor.",
    `GDP and jobs are ${esc(String(n.gdp_year || nation.jobs_year || ""))} figures while population is ${esc(nation.vintage || "the latest year")}: per-resident figures divide numbers from different years.`,
    "Value added by industry sums to a little less than GDP (GDP adds taxes on products and subtracts subsidies).",
    "A city is one Kreis (kreisfreie Stadt or Stadtkreis); Hannover, Aachen and Saarbrücken are counted with their whole city-region.",
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? metros.rowAtCell(h.cell) : null;
      scatter.setHot(r ? r.key : null);
      specTable.setHot(r ? r.key : null);
      const o = h.cell >= 0 ? app.w.raw.owner[h.cell] : -1;
      stBars?.setHot(o >= 0 ? states[o]?.abbr ?? null : null);
    },
    onEscape() {
      if (scatter.selected) { scatter.setSelected(null); link.base(specHighlight()); bubbles.setSelected(null); brushInfo.innerHTML = ""; return true; }
      return false;
    },
  };
}
