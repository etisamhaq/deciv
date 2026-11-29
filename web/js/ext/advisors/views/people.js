// People advisor: population, growth since 2023, density, age (median age, old-age ratio, fertility where the data
// has them; otherwise the cities' age mix from citizens.json).
import { esc, fin, colorScale, robustDomain, RAMPS } from "../core/util.js";
import { pct, int, signedPct, count3, fmtShort, fmtValue } from "../core/fmt.js";
import { barList, histogram, rampLegend, shareBar } from "../core/charts.js";
import { createScatter } from "../core/scatter.js";
import { section, tiles, segmented, mapPicker, frameBtn, sourcesHtml, topBy } from "../core/view.js";
import { rowsHighlight, oldAgeOf } from "../core/data.js";
import { growthLens, lensHasData } from "../core/lenses.js";

const CITY_MIN = 100000;
const AGE_COLOR = { child: "#8fcbb8", young: "#4a86d6", midlife: "#c9a43a", elder: "#c46a4f" };

export async function mount(ctx) {
  const { app, data, el, link } = ctx;
  const n = data.nat;
  const { states, metros, counties } = data.levels;
  const yrs = n.growth_years || [];
  const citizens = await app.loadData("citizens").catch(() => null);
  if (!el.isConnected) return {};

  el.insertAdjacentHTML("beforeend", tiles([
    { label: "Residents", value: count3(n.population), sub: yrs.length ? `1 January ${yrs[yrs.length - 1]}` : data.vintage },
    { label: `Growth ${yrs.join("–")}`, value: signedPct(n.growth, 2), sub: "Eurostat" },
    { label: "Cities & Kreise", value: int(metros.rows.length), sub: counties ? `cities among ${int(counties.rows.length)} Kreise` : "cities" },
  ]));

  // --- the map: growth by default, so the map tells the same story as the first chart ---------------------------
  let gLevel = "metros";
  const mapRow = document.createElement("div");
  mapRow.className = "adv-sec adv-mapsec";
  el.appendChild(mapRow);
  const lensOpt = (value, label, id) => (lensHasData(app, id) ? [{ value, label, lens: () => id }] : []);
  const growthMap = () => (gLevel === "counties" && lensHasData(app, "growth") ? "growth" : growthLens(data, gLevel === "counties" ? "metros" : gLevel));
  const picker = mapPicker(ctx, mapRow, {
    value: "growth",
    options: [
      { value: "growth", label: "Growth", lens: growthMap },
      ...lensOpt("density", "Density", "density"),
      ...lensOpt("age", "Age", "age"),
      ...lensOpt("old_age", "Old-age ratio", "old_age"),
      ...lensOpt("fertility", "Fertility", "fertility"),
      { value: "terrain", label: "Terrain", lens: () => null },
    ],
  });

  // --- growth ---------------------------------------------------------------------------------------------------
  const gBody = section(el, { title: "Who is growing, who is shrinking", note: `Population change from 1 January ${yrs[0] || 2023} to 1 January ${yrs[1] || ""} (Eurostat). The series starts in ${yrs[0] || 2023}, the first year counted on the basis of the 2022 census. Cities of ${count3(CITY_MIN)}+ people.` });
  const gHost = document.createElement("div");
  segmented(gBody, {
    label: "Areas", value: gLevel,
    options: [{ value: "metros", label: "Cities" }, { value: "states", label: "Länder" }, ...(counties ? [{ value: "counties", label: "Kreise" }] : [])],
    onChange: (v) => { gLevel = v; drawGrowth(); if (picker.value === "growth") picker.refresh(); },
  });
  gBody.appendChild(gHost);
  function drawGrowth() {
    gHost.innerHTML = "";
    const lv = data.levels[gLevel];
    const min = gLevel === "metros" ? CITY_MIN : 0;
    const fast = topBy(lv.rows, (r) => r.v.growth, { n: 8, min });
    const slow = topBy(lv.rows, (r) => r.v.growth, { n: 8, min, asc: true });
    const max = Math.max(1e-6, ...[...fast, ...slow].map((x) => Math.abs(x.v)));
    const mk = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: gLevel === "states" ? "" : x.r.sub, value: x.v, text: signedPct(x.v), tone: x.v >= 0 ? "good" : "bad", row: x.r }));
    const opts = {
      diverging: true, max,
      onHover: (r) => link.hover(r ? rowsHighlight(lv, [r.row]) : null),
      onClick: (r) => lv.focus(r.row),
    };
    gHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Fastest growing</h4>`);
    barList(gHost, { ...opts, rows: mk(fast), ariaLabel: "Fastest growing" });
    gHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${slow.length && slow.every((x) => x.v < 0) ? "Shrinking" : "Slowest growing"}</h4>`);
    barList(gHost, { ...opts, rows: mk(slow), ariaLabel: "Slowest growing" });
  }
  drawGrowth();

  // --- density --------------------------------------------------------------------------------------------------
  let hist = null, pinnedBin = null;
  const binInfo = document.createElement("div");
  binInfo.className = "adv-brushinfo";
  if (counties) {
    const dBody = section(el, { title: "How crowded", note: "Kreise by residents per km² (log scale). Switch to <i>people</i> to weight each Kreis by its population: a large share of Germans live in the dense cities. Hover a bar to see those Kreise; click to keep them outlined." });
    const dCtl = document.createElement("div");
    dCtl.className = "adv-row";
    dBody.appendChild(dCtl);
    let weighted = false;
    segmented(dCtl, { label: "Count", value: "kreise", options: [{ value: "kreise", label: "Kreise" }, { value: "people", label: "People" }], onChange: (v) => { weighted = v === "people"; drawHist(); } });
    if (lensHasData(app, "density")) {
      const dLens = document.createElement("button");
      dLens.type = "button";
      dLens.className = "adv-mini";
      dLens.textContent = "Colour the map by density";
      dLens.addEventListener("click", () => picker.set("density"));
      dCtl.appendChild(dLens);
    }
    const histHost = document.createElement("div");
    dBody.appendChild(histHost);
    dBody.appendChild(binInfo);
    const popSum = counties.rows.reduce((a, r) => a + (fin(r.v.population) ? r.v.population : 0), 0);
    const areaSum = counties.rows.reduce((a, r) => a + (fin(r.v.population) && fin(r.v.land_km2) ? r.v.land_km2 : 0), 0);
    const deDensity = areaSum ? popSum / areaSum : null;
    const cByKey = counties.byKey;
    const dVals = counties.rows.map((r) => r.v.density).filter((v) => fin(v) && v > 0);
    const dom = dVals.length ? [Math.max(10, Math.min(...dVals) * 0.9), Math.max(...dVals) * 1.1] : [10, 10000];
    function drawHist() {
      histHost.innerHTML = "";
      hist = histogram(histHost, {
        values: counties.rows.map((r) => ({ key: r.key, v: r.v.density, w: r.v.population })), log: true, bins: 30, domain: dom, weighted, height: 130,
        fmt: (v) => fmtShort("float", v), unitLabel: "Kreise", weightFmt: (w) => `${count3(w)} people`,
        label: "Histogram of Kreis population density",
        colorOf: (_, t) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.heat })(t),
        markers: fin(deDensity) ? [{ v: deDensity, label: "German average" }] : [],
        onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => cByKey.get(k)), { dim: true }) : null),
        onClick: (bin) => {
          pinnedBin = pinnedBin === bin.i ? null : bin.i;
          const rows = pinnedBin != null ? bin.keys.map((k) => cByKey.get(k)) : [];
          link.base(rows.length ? rowsHighlight(counties, rows, { dim: true }) : null, { frame: rows.length > 1 });
          binInfo.innerHTML = rows.length ? `<b>${int(rows.length)}</b> Kreise of ${fmtShort("float", bin.x0)}–${fmtShort("float", bin.x1)} people/km² · ${count3(rows.reduce((a, r) => a + (r.v.population || 0), 0))} people ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>` : "";
        },
      });
    }
    binInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) { pinnedBin = null; link.base(null); binInfo.innerHTML = ""; } });
    drawHist();
  }

  // --- age ------------------------------------------------------------------------------------------------------
  // Kreis figures (median age, old-age ratio, fertility) when the data build has them; else the cities' age mix.
  const kreisAge = counties && data.has(counties, "median_age") ? "median_age" : counties && data.has(counties, "old_age") ? "old_age" : null;
  let scatter = null, ageLevel = null;
  const selInfo = document.createElement("div");
  selInfo.className = "adv-brushinfo";
  const aBody = section(el, { title: "How old", note: "" });
  const aNote = aBody.parentElement.querySelector(".adv-note") || aBody.insertAdjacentElement("beforebegin", document.createElement("p"));
  aNote.className = "adv-note";
  const natAge = citizens?.national?.age;
  if (natAge?.shares) {
    const groups = citizens.groups?.age || [];
    aBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Germany's residents by age</h4>`);
    shareBar(aBody, {
      parts: groups.map((g) => ({ key: g.key, label: g.label, value: natAge.shares[g.key] || 0, color: AGE_COLOR[g.key] || "#999", text: count3(natAge.counts?.[g.key]) })),
    });
    const oa = oldAgeOf(natAge);
    if (fin(oa)) aBody.insertAdjacentHTML("beforeend", `<p class="adv-note">Old-age ratio: <b>${pct(oa, 0)}</b>, about ${(1 / oa).toFixed(1)} people of working age (15–64) for every resident aged 65 or more.</p>`);
  }
  const dDomC = counties ? robustDomain(counties.rows.map((r) => r.v.density), 0.02, true) || [30, 3000] : [30, 3000];
  const dColor = colorScale({ type: "seq", domain: dDomC, log: true, ramp: RAMPS.heat });
  const scHost = document.createElement("div");
  aBody.appendChild(scHost);
  if (kreisAge) {
    ageLevel = counties;
    const f = counties.field(kreisAge);
    aNote.textContent = `Each dot is a Kreis: ${f.label.toLowerCase()} across, population growth up, size = population, colour = density. Drag a rectangle to select Kreise; they light up on the map. Hover the map to find a Kreis here.`;
    const big = topBy(counties.rows, (r) => r.v.population, { n: 6 }).map((x) => x.r.key);
    scatter = createScatter(scHost, {
      height: 310,
      points: counties.rows.map((r) => ({ key: r.key, x: r.v[kreisAge], y: r.v.growth, s: r.v.population, c: r.v.density, label: r.name, sub: r.sub, row: r })),
      x: { label: f.label, fmt: (v) => fmtShort(f.format, v) },
      y: { label: "Population growth", fmt: (v) => fmtShort("signed", v) },
      size: { label: "Population", fmt: count3, max: 14, min: 1.4 },
      color: (c) => dColor(c), colorLabel: "Density", colorFmt: (v) => `${fmtValue("float", v)} /km²`,
      labels: big,
      refY: [{ v: n.growth ?? 0, label: "Germany" }],
      onHover: (p) => link.hover(p ? rowsHighlight(counties, [p.row]) : null),
      onClick: (p) => counties.focus(p.row),
      onBrush: (set) => brushed(set),
    });
  } else if (citizens?.cities) {
    ageLevel = metros;
    aNote.textContent = "Kreis figures for median age are not in this build; the cities' age mix comes from residents by age group. Each dot is a city: share aged 65+ across, population growth up, size = population, colour = density. Drag a rectangle to select cities.";
    const elder = (r) => citizens.cities[r.key]?.age?.shares?.elder ?? null;
    const big = topBy(metros.rows, (r) => r.v.population, { n: 8 }).map((x) => x.r.key);
    scatter = createScatter(scHost, {
      height: 300,
      points: metros.rows.map((r) => ({ key: r.key, x: elder(r), y: r.v.growth, s: r.v.population, c: r.v.density, label: r.name, sub: r.sub, row: r })),
      x: { label: "Residents aged 65+", fmt: (v) => fmtShort("pct", v) },
      y: { label: "Population growth", fmt: (v) => fmtShort("signed", v) },
      size: { label: "Population", fmt: count3, max: 15, min: 2 },
      color: (c) => dColor(c), colorLabel: "Density", colorFmt: (v) => `${fmtValue("float", v)} /km²`,
      labels: big,
      refX: fin(natAge?.shares?.elder) ? [{ v: natAge.shares.elder, label: "Germany" }] : [],
      refY: [{ v: n.growth ?? 0, label: "" }],
      onHover: (p) => link.hover(p ? rowsHighlight(metros, [p.row]) : null),
      onClick: (p) => metros.focus(p.row),
      onBrush: (set) => brushed(set),
    });
    // Oldest and youngest cities by old-age ratio.
    const oa = (r) => oldAgeOf(citizens.cities[r.key]?.age);
    const old = topBy(metros.rows, oa, { n: 6 }), young = topBy(metros.rows, oa, { n: 6, asc: true });
    const max = Math.max(1e-6, ...old.map((x) => x.v));
    const mk = (list) => list.map((x) => ({ key: x.r.key, label: x.r.name, sub: x.r.sub, value: x.v, text: pct(x.v, 0), color: AGE_COLOR.elder, row: x.r }));
    const o = { max, onHover: (r) => link.hover(r ? rowsHighlight(metros, [r.row]) : null), onClick: (r) => metros.focus(r.row) };
    if (old.length) {
      aBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Oldest cities <span class="sub">old-age ratio, 65+ per person aged 15–64</span></h4>`);
      barList(aBody, { ...o, rows: mk(old), ariaLabel: "Oldest cities" });
      aBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Youngest cities</h4>`);
      barList(aBody, { ...o, rows: mk(young), ariaLabel: "Youngest cities" });
    }
  } else {
    aNote.textContent = "No age figures are in this build.";
  }
  if (scatter) {
    aBody.insertBefore(selInfo, scHost.nextSibling);
    scHost.insertAdjacentHTML("afterend", rampLegend({ ramp: RAMPS.heat, domain: dDomC, log: true, fmt: (v) => fmtShort("float", v), label: "People per km²" }));
  }
  function brushed(set) {
    const lv = ageLevel;
    const sel = set ? lv.rows.filter((r) => set.has(r.key)) : [];
    link.base(sel.length ? rowsHighlight(lv, sel, { dim: true }) : null, { frame: sel.length > 1 });
    selInfo.innerHTML = sel.length ? selSummary(sel, lv) : "";
  }
  function selSummary(sel, lv) {
    const pop = sel.reduce((a, r) => a + (r.v.population || 0), 0);
    const top = [...sel].sort((a, b) => (b.v.population || 0) - (a.v.population || 0)).slice(0, 5);
    return `<b>${int(sel.length)}</b> ${esc(lv.plural || lv.label)} · ${count3(pop)} people (${pct(pop / n.population)} of Germany)<br><span class="sub">Largest: ${top.map((r) => `${esc(r.name)}, ${esc(r.sub)}`).join(" · ")}</span> ${frameBtn()}<button type="button" class="adv-mini" data-clear>Clear</button>`;
  }
  selInfo.addEventListener("click", (e) => { if (e.target.closest("[data-clear]")) { scatter?.setSelected(null); link.base(null); selInfo.innerHTML = ""; } });

  // Fertility, when the Kreis column has data.
  let fHist = null;
  if (counties && data.has(counties, "fertility")) {
    const fBody = section(el, { title: "Fertility", note: "Kreise by total fertility rate: the children a woman would have at this year's birth rates. About 2.1 keeps a population stable without migration." });
    fHist = histogram(fBody, {
      values: counties.rows.map((r) => ({ key: r.key, v: r.v.fertility })), bins: 26, height: 120,
      fmt: (v) => v.toFixed(2), unitLabel: "Kreise", label: "Histogram of Kreis fertility rates",
      colorOf: (_, t) => colorScale({ type: "seq", domain: [0, 1], ramp: RAMPS.seq })(t),
      onHover: (bin) => link.hover(bin ? rowsHighlight(counties, bin.keys.map((k) => counties.byKey.get(k)), { dim: true }) : null),
    });
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, ["eurostat_population", "gisco_nuts"], [
    "The city growth map colours the 108 cities by their own change; grey hexes are outside them. Switch the chart to Länder or Kreise to colour every hex.",
    `Population is counted on 1 January; growth starts in ${yrs[0] || 2023} because the 2022 census reset the series, so earlier years do not compare.`,
    "Density divides residents by the area of the Kreis outline, lakes and forests included.",
    ...(kreisAge ? ["The median of a group of Kreise is not the average of their medians."] : []),
    ...(data.countiesOffMap ? [`${int(data.countiesOffMap)} of the smallest Kreise are smaller than one hex, so selecting them outlines nothing on the map.`] : []),
  ]));

  return {
    onMapHover(h) {
      const r = h.cell >= 0 && ageLevel ? ageLevel.rowAtCell(h.cell) : null;
      scatter?.setHot(r ? r.key : null);
      const c = h.cell >= 0 && counties ? counties.rowAtCell(h.cell) : null;
      hist?.setHot(c && hist.binOf ? hist.binOf(c.v.density)?.i ?? null : null);
      fHist?.setHot(c && fHist.binOf ? fHist.binOf(c.v.fertility)?.i ?? null : null);
    },
    onEscape() {
      if (scatter?.selected || pinnedBin != null) {
        scatter?.setSelected(null); pinnedBin = null; link.base(null); selInfo.innerHTML = ""; binInfo.innerHTML = "";
        return true;
      }
      return false;
    },
  };
}
