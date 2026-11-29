// Knowledge advisor: knowledge-service jobs (the Science yield, NACE K-N) and tertiary degrees (NUTS 2 regions).
import { esc, fin, ratio, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { money, pct, int, count3, fmtShort } from "../core/fmt.js";
import { barList, rampLegend } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, mapPicker, frameBtn, sourcesHtml, topBy } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { scienceLens, lensHasData } from "../core/lenses.js";

const CITY_MIN = 100000;

export function mount(ctx) {
  const { app, data, el, link } = ctx;
  const n = data.nat;
  const nation = app.data.nation;
  const { states, metros, counties } = data.levels;
  const sci = nation.yields?.find((y) => y.key === "science");
  const deSci = n.yields?.science;
  const deShare = ratio(deSci, n.employed);
  const wavg = (k) => {
    if (!counties) return null;
    let a = 0, w = 0;
    for (const r of counties.rows) if (fin(r.v[k]) && fin(r.v.population)) { a += r.v[k] * r.v.population; w += r.v.population; }
    return w ? a / w : null;
  };
  const hasDeg = counties && data.has(counties, "region_tertiary");
  const topCity = topBy(metros.rows, (r) => r.v.science_share, { n: 1, min: CITY_MIN })[0];

  el.insertAdjacentHTML("beforeend", tiles([
    { label: "Knowledge-service jobs", value: count3(deSci), sub: `${pct(deShare)} of all jobs`, color: sci?.color },
    { label: "Tertiary degrees", value: hasDeg ? pct(wavg("region_tertiary"), 0) : "–", sub: "of 25-64 year-olds" },
    { label: "Highest share", value: topCity ? topCity.r.name : "–", sub: topCity ? `${pct(topCity.v, 0)} of its jobs` : "" },
  ]));

  // --- the map --------------------------------------------------------------------------------------------------
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const mapOpts = [
    ...(lensHasData(app, "science") ? [{ value: "science", label: "Knowledge jobs", lens: () => "science" }] : [{ value: "science", label: "Knowledge jobs", lens: () => scienceLens(data) }]),
    ...(lensHasData(app, "bachelors") ? [{ value: "degrees", label: "Degrees", lens: () => "bachelors" }] : []),
    { value: "city", label: "By city", lens: () => scienceLens(data) },
    { value: "terrain", label: "Terrain", lens: () => null },
  ];
  const picker = mapPicker(ctx, mapRow, { value: "science", options: mapOpts });

  // --- science yield --------------------------------------------------------------------------------------------
  const sBody = section(el, { title: "Knowledge-service jobs", note: `${esc(sci?.description || "Jobs in finance, real estate, professional, scientific and support services (NACE K-N).")} Share ranking: cities of ${count3(CITY_MIN)}+ people.` });
  const sHost = document.createElement("div");
  let mode = "share", sLevel = "metros";
  const sCtl = document.createElement("div");
  sCtl.className = "adv-row";
  sBody.appendChild(sCtl);
  segmented(sCtl, { label: "Rank by", value: mode, options: [{ value: "share", label: "Share of jobs" }, { value: "abs", label: "Most jobs" }], onChange: (v) => { mode = v; drawSci(); } });
  if (counties) segmented(sCtl, { label: "Areas", value: sLevel, options: [{ value: "metros", label: "Cities" }, { value: "counties", label: "Kreise" }, { value: "states", label: "Länder" }], onChange: (v) => { sLevel = v; drawSci(); } });
  sBody.appendChild(sHost);
  const jobsOf = (r) => (r.level === "counties" ? (fin(r.v.science_share) && fin(r.v.employed) ? r.v.science_share * r.v.employed : null) : r.v.y_science);
  function drawSci() {
    sHost.innerHTML = "";
    const lv = data.levels[sLevel];
    const min = sLevel === "metros" ? CITY_MIN : 0;
    const list = mode === "abs" ? topBy(lv.rows, jobsOf, { n: 12 }) : topBy(lv.rows, (r) => r.v.science_share, { n: 12, min });
    barList(sHost, {
      rank: true, ariaLabel: "Knowledge-service leaders",
      rows: list.map((x) => ({
        key: x.r.key, label: x.r.name, sub: mode === "abs" ? pct(x.r.v.science_share) : deShare ? `×${(x.v / deShare).toFixed(2)} Germany` : "",
        value: x.v, text: mode === "abs" ? count3(x.v) : pct(x.v), color: sci?.color, row: x.r,
      })),
      onHover: (r) => link.hover(r ? rowsHighlight(lv, [r.row]) : null),
      onClick: (r) => lv.focus(r.row),
    });
  }
  drawSci();

  if (!counties) {
    el.insertAdjacentHTML("beforeend", `<p class="adv-empty pad">counties.json is not built, so the Kreis charts are missing.</p>`);
    el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["eurostat_economy"], []));
    return {};
  }

  // --- degrees vs knowledge jobs --------------------------------------------------------------------------------
  let scatter = null, level = "counties";
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  const clearSel = () => { scatter?.setSelected(null); link.base(null); selInfo.innerHTML = ""; };
  const lv = () => data.levels[level];
  if (hasDeg) {
    const dBody = section(el, { title: "Degrees and knowledge jobs", note: "Share of 25-64 year-olds with a tertiary degree (university, Meister or Techniker; by NUTS 2 region) against the share of jobs in knowledge services; colour = GDP per resident. Kreise in one region share a degree figure and line up in columns. Drag to select; hover the map to find a place." });
    const dCtl = document.createElement("div");
    dCtl.className = "adv-row";
    dBody.appendChild(dCtl);
    segmented(dCtl, { label: "Places", value: level, options: [{ value: "counties", label: "Kreise" }, { value: "states", label: "Länder" }], onChange: (v) => { level = v; drawDeg(); } });
    const degKey = () => "region_tertiary";
    const gDom = robustDomain(counties.rows.map((r) => r.v.gdp_per_capita), 0.03, true) || [25000, 80000];
    const gColor = colorScale({ type: "seq", domain: gDom, log: true, ramp: RAMPS.gold });
    scatter = createScatter(dBody, {
      height: 300, points: [],
      x: { label: "Tertiary degrees (region)", fmt: (v) => fmtShort("pct", v) },
      y: { label: "Knowledge-service jobs", fmt: (v) => fmtShort("pct", v) },
      size: { label: "Population", fmt: count3, max: 14, min: 1.6 },
      color: (c) => gColor(c), colorLabel: "GDP per resident", colorFmt: (v) => money(v),
      onHover: (p) => { link.hover(p ? rowsHighlight(lv(), [p.row]) : null); if (level === "counties") kTable?.setHot(p ? p.key : null, false); },
      onClick: (p) => lv().focus(p.row),
      onBrush: (set) => {
        const sel = set ? lv().rows.filter((r) => set.has(r.key)) : [];
        link.base(sel.length ? rowsHighlight(lv(), sel, { dim: true }) : null, { frame: sel.length > 1 });
        selInfo.innerHTML = sel.length ? `<b>${int(sel.length)}</b> ${esc(lv().plural || lv().label)} · ${count3(sel.reduce((a, r) => a + (r.v.population || 0), 0))} people ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>` : "";
      },
    });
    dBody.insertAdjacentHTML("beforeend", rampLegend({ ramp: RAMPS.gold, domain: gDom, log: true, fmt: money, label: "GDP per resident" }));
    dBody.appendChild(selInfo);
    selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) clearSel(); });
    function drawDeg() {
      clearSel();
      const rows = lv().rows;
      scatter.update({
        points: rows.map((r) => ({ key: r.key, x: r.v[degKey()], y: r.v.science_share, s: r.v.population, c: r.v.gdp_per_capita, label: r.name, sub: level === "states" ? "" : r.sub, row: r })),
        labels: topBy(rows, (r) => r.v.population, { n: 6 }).map((x) => x.r.key),
        refY: fin(deShare) ? [{ v: deShare, label: "Germany" }] : [],
      });
    }
    drawDeg();

    // Degrees by Land.
    const lBody = section(el, { title: "Degrees by Land", note: "Population-weighted mean of the regions' shares (≈). Eurostat publishes the share only down to the 38 NUTS 2 regions." });
    const list = topBy(states.rows, (r) => r.v.region_tertiary, { n: 16 });
    barList(lBody, {
      rank: true, compact: true, max: Math.max(1e-6, ...list.map((x) => x.v)), ariaLabel: "Tertiary degrees by Land",
      rows: list.map((x) => ({ key: x.r.key, label: x.r.name, value: x.v, text: pct(x.v, 0), color: "#4a86d6", row: x.r })),
      onHover: (r) => link.hover(r ? rowsHighlight(states, [r.row]) : null),
      onClick: (r) => { if (mapOpts.some((o) => o.value === "degrees")) picker.set("degrees"); states.focus(r.row); },
    });
  }

  // --- Kreis table ----------------------------------------------------------------------------------------------
  const tBody = section(el, { title: "Every Kreis", note: "Sort by any column; hover a Kreis to outline it, click to fly there." });
  const kTable = createTable(tBody, {
    caption: "Knowledge by Kreis", rank: true, maxHeight: 260, search: "Search Kreise",
    rows: counties.rows.filter((r) => fin(r.v.science_share)),
    columns: [
      { key: "name", label: "Kreis", align: "l", width: "minmax(0,1.6fr)", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
      { key: "population", label: "People", value: (r) => r.v.population, text: (r) => count3(r.v.population) },
      { key: "science_share", label: "Knowledge jobs", short: "Know&shy;ledge jobs", value: (r) => r.v.science_share, text: (r) => pct(r.v.science_share), bar: { max: Math.max(...counties.rows.map((r) => r.v.science_share || 0), 0.01), color: "rgba(74,134,214,.4)" } },
      ...(hasDeg ? [{ key: "region_tertiary", label: "Degrees (region)", short: "Degrees (region)", value: (r) => r.v.region_tertiary, text: (r) => pct(r.v.region_tertiary, 0) }] : []),
    ],
    sort: { key: "science_share", dir: "desc" },
    onHover: (r) => { link.hover(r ? rowsHighlight(counties, [r]) : null); if (level === "counties") scatter?.setHot(r ? r.key : null); },
    onClick: (r) => counties.focus(r),
  });

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["eurostat_economy", "eurostat_society"], [
    "Knowledge-service jobs are counted at the place of work and cover whole industries (NACE K-N): a bank's receptionist counts, a university researcher does not (universities count in public services).",
    "Degrees are published only for the 38 NUTS 2 regions; every Kreis shows its region's share, and Land figures are population-weighted means of their regions (≈).",
    "Tertiary education includes vocational upper levels (Meister, Techniker) as well as university degrees.",
    "The By city map colours the 108 cities only; grey hexes are outside them.",
    ...(data.countiesOffMap ? [`${int(data.countiesOffMap)} of the smallest Kreise are smaller than one hex, so selecting them outlines nothing on the map.`] : []),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 ? lv().rowAtCell(h.cell) : null;
      scatter?.setHot(r ? r.key : null);
      const c = h.cell >= 0 ? counties.rowAtCell(h.cell) : null;
      kTable.setHot(c ? c.key : null);
    },
    onEscape() {
      if (scatter?.selected) { clearSel(); return true; }
      return false;
    },
  };
}
