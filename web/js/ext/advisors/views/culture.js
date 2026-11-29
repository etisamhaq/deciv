// Culture advisor ("Keeper of Wonders"): wonders by published rule (wonders.json: UNESCO World Heritage sites, national
// parks, U15 research universities) and tourism (the Culture yield = tourist nights; the `tourism` lens).
import { esc, fin, el as mk } from "../core/util.js";
import { int, count3, fmtShort } from "../core/fmt.js";
import { barList } from "../core/charts.js";
import { createTable } from "../core/table.js";
import { section, tiles, segmented, mapPicker, sourcesHtml, topBy } from "../core/view.js";
import { rowsHighlight } from "../core/data.js";
import { frameBox, focusPoint } from "../core/frame.js";
import { lensHasData } from "../core/lenses.js";

const KIND = {
  park: { label: "Parks", color: "#6aa84f", kinds: ["natural", "coastal"] },
  university: { label: "Universities", color: "#4a86d6", kinds: ["university"] },
  landmark: { label: "World Heritage", color: "#e0b54c", kinds: ["landmark", "monument"] },
};
const kindOf = (w) => Object.keys(KIND).find((k) => KIND[k].kinds.includes(w.kind)) || "landmark";
const RULE_TITLE = { national_park: "National parks", research_university: "Research universities (U15)", landmark: "UNESCO World Heritage sites" };

export async function mount(ctx) {
  const { app, data, el, link } = ctx;
  const won = await app.loadData("wonders").catch(() => null);
  if (!el.isConnected) return {};
  const { states, metros, counties } = data.levels;
  const n = data.nat;
  const nation = app.data.nation;
  const cultureY = nation.yields?.find((y) => y.key === "culture");

  // --- headline -------------------------------------------------------------------------------------------------
  const wonders = (won?.wonders || []).map((w) => ({ ...w, key: w.id, group: kindOf(w) }));
  const byRule = (id) => wonders.filter((w) => w.rule === id).length;
  el.insertAdjacentHTML("beforeend", tiles([
    { label: "World Heritage", value: int(byRule("landmark")), sub: "UNESCO sites on the map" },
    { label: "Wonders in all", value: int(wonders.length), sub: `${byRule("national_park")} national parks · ${byRule("research_university")} universities` },
    { label: "Tourist nights", value: count3(n.yields?.culture), sub: fin(n.yields?.culture) && n.population ? `${(n.yields.culture / n.population).toFixed(1)} per resident a year` : "per year", color: cultureY?.color },
  ]));

  // --- map colour -----------------------------------------------------------------------------------------------
  const mapRow = mk("div", "adv-sec adv-mapsec");
  el.appendChild(mapRow);
  const hasTourLens = lensHasData(app, "tourism");
  const picker = mapPicker(ctx, mapRow, {
    value: "terrain",
    options: [
      { value: "terrain", label: "Terrain", lens: () => null },
      ...(hasTourLens ? [{ value: "tourism", label: "Tourism", lens: () => "tourism" }] : []),
    ],
  });

  // --- wonders --------------------------------------------------------------------------------------------------
  let wonderBars = [];
  const bubbles = ctx.bubbles("wonders", {
    rMax: 9, minR: 9, alpha: 0.28,
    tip: (b) => `<b>${esc(b.it.name)}</b><br>${esc(RULE_TITLE[b.it.rule] || KIND[b.it.group]?.label || "")}${metricText(b.it) ? ` · ${esc(metricText(b.it))}` : ""}${b.it.state ? ` · ${esc(b.it.state)}` : ""}`,
    onHover: (b) => { for (const w of wonderBars) w.setHot(b ? b.key : null); },
    onClick: (b) => flyTo(b.it),
  });
  if (won && wonders.length) {
    const wBody = section(el, { title: "Wonders", kicker: "Each chosen by a published rule", note: "Hover a wonder to find it on the map; click to fly there. Universities are ranked by students; parks and World Heritage sites are listed alphabetically." });
    let kind = "all";
    segmented(wBody, {
      label: "Kind", value: kind,
      options: [{ value: "all", label: "All" }, ...Object.entries(KIND).filter(([k]) => wonders.some((w) => w.group === k)).map(([k, v]) => ({ value: k, label: v.label }))],
      onChange: (v) => { kind = v; drawWonders(); },
    });
    const wHost = mk("div");
    wBody.appendChild(wHost);
    const rules = (won.rules || []).length ? won.rules : [...new Set(wonders.map((w) => w.rule))].map((id) => ({ id, text: "" }));
    function drawWonders() {
      wHost.innerHTML = "";
      wonderBars = [];
      const vis = wonders.filter((w) => kind === "all" || w.group === kind);
      for (const rule of rules) {
        const list = vis.filter((w) => w.rule === rule.id).sort((a, b) => (a.rank ?? 0) - (b.rank ?? 0));
        if (!list.length) continue;
        wHost.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">${esc(RULE_TITLE[rule.id] || rule.id)} <span class="sub">${int(list.length)}</span></h4>${rule.text ? `<p class="adv-note adv-rule">${esc(rule.text)}</p>` : ""}`);
        const host = mk("div");
        wHost.appendChild(host);
        const ranked = list.some((w) => fin(w.metrics?.enrollment));
        // In the "All" view, long unranked lists show their first few; the kind buttons show them all.
        const shown = kind === "all" && !ranked && list.length > 8 ? list.slice(0, 6) : list;
        wonderBars.push(barList(host, {
          rank: ranked, compact: true, ariaLabel: RULE_TITLE[rule.id] || rule.id,
          rows: shown.map((w) => ({ key: w.key, label: w.short || w.name, full: w.name, sub: w.state, value: w.metrics?.enrollment ?? null, text: ranked ? metricText(w) : shortMetric(w), color: KIND[w.group]?.color })),
          onHover: (r) => {
            const w = r ? wonders.find((x) => x.key === r.key) : null;
            link.hover(w ? { cells: new Set(w.cells && w.cells.length ? w.cells : w.cell != null ? [w.cell] : []), label: w.short || w.name } : null);
            bubbles.setHot(w ? w.key : null);
          },
          onClick: (r) => flyTo(wonders.find((x) => x.key === r.key)),
        }));
        if (shown.length < list.length) host.insertAdjacentHTML("beforeend", `<p class="adv-note">…and ${int(list.length - shown.length)} more: choose <b>${esc(KIND[list[0].group]?.label || "")}</b> above to list them all. Every one is on the map.</p>`);
      }
      bubbles.set(vis.filter((w) => fin(w.x) && fin(w.y)).map((w) => ({ key: w.key, x: w.x, y: w.y, value: 1, color: KIND[w.group]?.color || "#ccc", it: w })), { vMax: 1 });
    }
    drawWonders();
    wBody.insertAdjacentHTML("beforeend", `<p class="adv-note">Map markers: ${Object.values(KIND).map((k) => `<i class="dot" style="background:${k.color}"></i>${esc(k.label.toLowerCase())}`).join(" · ")}.</p>`);
  } else el.insertAdjacentHTML("beforeend", `<p class="adv-empty pad">wonders.json is not built, so there are no wonders to show.</p>`);
  function flyTo(w) {
    if (!w) return;
    if (w.cells && w.cells.length > 2) {
      const b = app.highlightBounds({ cells: new Set(w.cells) });
      if (b) return frameBox(app, b, { pad: 60, maxScale: 3 });
    }
    if (fin(w.x)) focusPoint(app, w.x, w.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3.2)));
  }

  // --- tourism --------------------------------------------------------------------------------------------------
  let tBars = null, kTable = null, tLevel = "metros";
  const hasTour = data.has(metros, "nights") || data.has(states, "nights") || (counties && data.has(counties, "tourism"));
  if (hasTour) {
    const tBody = section(el, { title: "Where the tourists stay", kicker: "The Culture yield", note: `${esc(cultureY?.description || "Nights spent by guests in tourist accommodation per year.")} Per resident, the coast, the Alps and the low mountain ranges lead; in total, the big cities.` });
    const tCtl = mk("div", "adv-row");
    tBody.appendChild(tCtl);
    let mode = "total";
    segmented(tCtl, { label: "Areas", value: tLevel, options: [{ value: "metros", label: "Cities" }, ...(counties ? [{ value: "counties", label: "Kreise" }] : []), { value: "states", label: "Länder" }], onChange: (v) => { tLevel = v; drawTour(); } });
    segmented(tCtl, { label: "Rank by", value: mode, options: [{ value: "total", label: "Total nights" }, { value: "per", label: "Per resident" }], onChange: (v) => { mode = v; drawTour(); } });
    if (hasTourLens) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "adv-mini";
      b.textContent = "Colour the map by tourism";
      b.addEventListener("click", () => picker.set("tourism"));
      tCtl.appendChild(b);
    }
    const tHost = mk("div");
    tBody.appendChild(tHost);
    function drawTour() {
      tHost.innerHTML = "";
      const lv = data.levels[tLevel];
      const f = mode === "total" ? (r) => r.v.nights : (r) => r.v.tourism;
      const list = topBy(lv.rows, f, { n: 12, min: mode === "per" && tLevel === "metros" ? 50000 : 0 });
      tBars = barList(tHost, {
        rank: true, ariaLabel: "Tourist nights",
        rows: list.map((x) => ({
          key: x.r.key, label: x.r.name, sub: tLevel === "states" ? "" : x.r.sub, value: x.v,
          text: mode === "total" ? count3(x.v) : x.v.toFixed(1), color: cultureY?.color, row: x.r,
        })),
        onHover: (r) => link.hover(r ? rowsHighlight(lv, [r.row]) : null),
        onClick: (r) => lv.focus(r.row),
      });
      tHost.insertAdjacentHTML("beforeend", `<p class="adv-note">${mode === "total" ? "Nights per year." : `Nights per resident per year${tLevel === "metros" ? "; cities of 50K+ people" : ""}.`}</p>`);
    }
    drawTour();

    if (counties && data.has(counties, "tourism")) {
      tBody.insertAdjacentHTML("beforeend", `<h4 class="adv-h4">Every Kreis</h4>`);
      kTable = createTable(tBody, {
        caption: "Tourist nights by Kreis", rank: true, maxHeight: 240, search: "Search Kreise",
        rows: counties.rows.filter((r) => fin(r.v.tourism)),
        columns: [
          { key: "name", label: "Kreis", align: "l", width: "minmax(0,1.6fr)", value: (r) => r.name, html: (r) => `${esc(r.name)} <span class="sub">${esc(r.sub)}</span>` },
          { key: "nights", label: "Nights", value: (r) => r.v.nights, text: (r) => count3(r.v.nights) },
          { key: "tourism", label: "Per resident", value: (r) => r.v.tourism, text: (r) => fmtShort("float", r.v.tourism), bar: { max: Math.max(...counties.rows.map((r) => r.v.tourism || 0), 1), color: "rgba(176,124,224,.32)" } },
        ],
        sort: { key: "tourism", dir: "desc" },
        onHover: (r) => link.hover(r ? rowsHighlight(counties, [r]) : null),
        onClick: (r) => counties.focus(r),
      });
    }
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, [...(won?.sources || ["wikidata"]), "eurostat_society"], [
    "Wonders come from Wikidata lists (national parks, UNESCO World Heritage sites, members of German U15); sites made of many places, such as the Limes or the Wadden Sea, are drawn at one point.",
    "Tourist nights count only establishments with 10 or more beds (and campsites); stays with friends and family, small guesthouses and holiday flats are missed, which undercounts rural areas.",
    "Nights per resident divides by the people who live there, so small resort Kreise top the list while big cities lead on totals.",
  ]));

  return {
    onMapHover(h) {
      if (h.item?.kind === "wonder") for (const w of wonderBars) w.setHot(h.item.data?.id ?? null);
      const r = h.cell >= 0 ? data.levels[tLevel]?.rowAtCell(h.cell) : null;
      tBars?.setHot(r ? r.key : null);
      const c = h.cell >= 0 && counties ? counties.rowAtCell(h.cell) : null;
      kTable?.setHot(c ? c.key : null, false);
    },
    onMapClick(ev) {
      if (ev.item?.kind !== "wonder") return false;
      flyTo(wonders.find((w) => w.id === ev.item.data?.id));
      return true;
    },
  };
}

/** The figure beside an unranked wonder: only what the heading does not already say. */
function shortMetric(w) {
  const m = w.metrics || {};
  if (fin(m.visits)) return `${count3(m.visits)} visits`;
  if (fin(m.designated)) return `since ${m.designated}`;
  if (fin(m.area_km2)) return `${int(m.area_km2)} km²`;
  return "";
}

function metricText(w) {
  const m = w.metrics || {};
  if (fin(m.enrollment)) return `${count3(m.enrollment)} students`;
  if (fin(m.visits)) return `${count3(m.visits)} visits`;
  if (w.rule === "landmark") return fin(m.designated) ? `World Heritage since ${m.designated}` : "World Heritage";
  if (w.rule === "national_park") return fin(m.area_km2) ? `${int(m.area_km2)} km²` : "national park";
  return "";
}
