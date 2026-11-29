// Commerce advisor ("Master of Trade"): the busiest seaports and airports and the road and rail network
// (infrastructure.json). Germany has no freight-flow file, so there are no trade routes.
import { esc, fin, el as mk } from "../core/util.js";
import { int, pct, count3 } from "../core/fmt.js";
import { barList, stackedBars, swatchLegend, sizeLegend } from "../core/charts.js";
import { section, tiles, segmented, sourcesHtml } from "../core/view.js";
import { focusPoint } from "../core/frame.js";

const PORT_COLOR = "#4f9ad6", AIR_COLOR = "#e6cf86";

/** "MUENCHEN airport" → "München", "KOELN/BONN airport" → "Köln/Bonn" (Eurostat writes airport names in capitals). */
export function airportName(s) {
  let t = String(s || "").replace(/\s+airport$/i, "").trim();
  if (t && t === t.toUpperCase()) {
    t = t.toLowerCase().replace(/(^|[\s/(-])(\p{L})/gu, (m, a, c) => a + c.toUpperCase());
    t = t.replace(/ae/g, "ä").replace(/oe/g, "ö").replace(/ue/g, "ü").replace(/Ae/g, "Ä").replace(/Oe/g, "Ö").replace(/Ue/g, "Ü");
  }
  return t;
}

export async function mount(ctx) {
  const { app, el, link, data } = ctx;
  const infra = await app.loadData("infrastructure").catch(() => null);
  if (!el.isConnected) return {};
  if (!infra) {
    el.innerHTML = `<p class="adv-empty pad">infrastructure.json is not built, so the Master of Trade has nothing to report.</p>`;
    return {};
  }
  const v = infra.vintage || {};
  const ports = (infra.ports || []).map((p) => ({ ...p, key: `p${p.id}` }));
  const airports = (infra.airports || []).map((a) => ({ ...a, key: `a${a.id}`, nice: airportName(a.city || a.name) }));
  const portTons = ports.reduce((a, p) => a + (fin(p.tons) ? p.tons : 0), 0);
  const pax = airports.reduce((a, x) => a + (fin(x.enplanements) ? x.enplanements : 0), 0);
  const topPort = [...ports].sort((a, b) => (b.tons || 0) - (a.tons || 0))[0];
  const topAir = [...airports].sort((a, b) => (b.enplanements || 0) - (a.enplanements || 0))[0];

  // --- headline -------------------------------------------------------------------------------------------------
  el.insertAdjacentHTML("beforeend", tiles([
    { label: "Seaport goods", value: portTons ? `${count3(portTons)} t` : "–", sub: `${int(ports.length)} ports${topPort?.year ? `, ${topPort.year}` : ""}` },
    { label: "Busiest port", value: topPort ? topPort.name : "–", sub: topPort ? `${count3(topPort.tons)} t · ${pct(topPort.tons / (portTons || 1), 0)} of the total` : "" },
    { label: "Busiest airport", value: topAir ? topAir.nice : "–", sub: topAir ? `${count3(topAir.enplanements)} passengers ${topAir.year || ""}` : "" },
  ]) + `<p class="adv-callout">Germany has no published table of freight flows between its regions, so this dashboard shows the gateways: seaports by goods handled and airports by passengers.${pax ? ` The ${int(airports.length)} airports here handled ${count3(pax)} passengers.` : ""}</p>`);

  // --- ports ----------------------------------------------------------------------------------------------------
  let portBars = null, airBars = null, portBubbles = null, airBubbles = null;
  if (ports.length) {
    const pBody = section(el, { title: "Seaports", kicker: esc(v.ports || ""), note: `${esc(infra.rules?.ports || "")} Bars split each port's goods into what is unloaded (imports and arrivals) and loaded (exports and departures).` });
    const PK = [{ key: "imports", label: "Unloaded", color: "#4f9ad6" }, { key: "exports", label: "Loaded", color: "#d9a457" }, { key: "domestic", label: "Domestic", color: "#8fcbb8" }]
      .filter((k) => ports.some((p) => fin(p[k.key]) && p[k.key] > 0));
    const portHover = (p) => {
      link.hover(p ? { cells: new Set(p.cell != null ? [p.cell] : []), label: p.name } : null);
      portBubbles?.setHot(p ? p.key : null);
    };
    const list = [...ports].sort((a, b) => (b.tons || 0) - (a.tons || 0)).slice(0, 16);
    portBars = stackedBars(pBody, {
      rows: list.map((p) => ({ key: p.key, label: p.name, sub: p.state, parts: Object.fromEntries(PK.map((k) => [k.key, p[k.key]])), total: p.tons, text: `${count3(p.tons)} t` })),
      keys: PK, fmt: (x) => `${count3(x)} t`, ariaLabel: "Busiest seaports by goods handled",
      onHover: (x) => portHover(x ? ports.find((p) => p.key === x.row.key) : null),
      onClick: (x) => flyTo(ports.find((p) => p.key === x.row.key)),
    });
    pBody.insertAdjacentHTML("beforeend", swatchLegend(PK) + `<p class="adv-note">Goods handled in tonnes. Inland ports on the Rhine and elsewhere are not in this table.</p>`);
  }

  // --- airports -------------------------------------------------------------------------------------------------
  const aHost = mk("div");
  if (airports.length) {
    const aBody = section(el, { title: "Airports", kicker: esc(v.airports || ""), note: esc(infra.rules?.airports || "") });
    aBody.appendChild(aHost);
    const airHover = (a) => {
      link.hover(a ? { cells: new Set(a.cell != null ? [a.cell] : []), label: `${a.id} · ${a.nice}` } : null);
      airBubbles?.setHot(a ? a.key : null);
    };
    const list = airports.filter((a) => fin(a.enplanements)).sort((a, b) => b.enplanements - a.enplanements);
    airBars = barList(aHost, {
      rank: true, ariaLabel: "Busiest airports by passengers",
      rows: list.map((a) => {
        const ch = fin(a.enplanements_prev) && a.enplanements_prev > 0 ? a.enplanements / a.enplanements_prev - 1 : null;
        return {
          key: a.key, label: `${a.id} ${a.nice}`, full: a.nice, value: a.enplanements, text: count3(a.enplanements),
          sub: fin(ch) ? `${ch >= 0 ? "+" : "−"}${pct(Math.abs(ch))} on ${a.year - 1}` : a.state || "",
          tone: fin(ch) ? (ch >= 0 ? "good" : "bad") : undefined, color: AIR_COLOR,
        };
      }),
      onHover: (r) => airHover(r ? airports.find((a) => a.key === r.key) : null),
      onClick: (r) => flyTo(airports.find((a) => a.key === r.key)),
    });
    aHost.insertAdjacentHTML("beforeend", `<p class="adv-note">Passengers carried in the year, arrivals and departures counted separately (a round trip counts twice).${Object.keys(infra.hubs || {}).length ? ` Size classes: ${Object.entries(infra.hubs).map(([k, t]) => `${esc(k)} ${esc(t)}`).join(" · ")}.` : ""}</p>`);
  }

  // --- on the map -----------------------------------------------------------------------------------------------
  const mBody = section(el, { title: "On the map", note: "Circles sized by goods handled (ports, blue) and passengers (airports, gold). Hover one for numbers; click to fly there." });
  let show = "both";
  segmented(mBody, {
    label: "Show", value: show,
    options: [{ value: "both", label: "Ports & airports" }, { value: "ports", label: "Ports" }, { value: "air", label: "Airports" }, { value: "none", label: "None" }],
    onChange: (x) => { show = x; drawSites(); },
  });
  const sizeBox = mk("div");
  mBody.appendChild(sizeBox);
  portBubbles = ctx.bubbles("ports", {
    rMax: 20, alpha: 0.5,
    tip: (b) => `<b>${esc(b.it.name)}</b><br>Seaport · <b>${count3(b.it.tons)} t</b>${b.it.year ? ` (${b.it.year})` : ""}${b.it.rank ? ` · rank ${b.it.rank}` : ""}${fin(b.it.imports) || fin(b.it.exports) ? `<br><span class="sub">unloaded ${count3(b.it.imports)} · loaded ${count3(b.it.exports)}</span>` : ""}`,
    onHover: (b) => portBars?.setHot(b ? b.key : null),
    onClick: (b) => { portBars?.setHot(b.key); flyTo(b.it); },
  });
  airBubbles = ctx.bubbles("airports", {
    rMax: 16, alpha: 0.5,
    tip: (b) => `<b>${esc(b.it.id)} · ${esc(b.it.nice)}</b><br>Airport · <b>${count3(b.it.enplanements)}</b> passengers${b.it.year ? ` (${b.it.year})` : ""}${infra.hubs?.[b.it.hub] ? `<br><span class="sub">${esc(infra.hubs[b.it.hub])}</span>` : ""}`,
    onHover: (b) => airBars?.setHot(b ? b.key : null),
    onClick: (b) => { airBars?.setHot(b.key); flyTo(b.it); },
  });
  function drawSites() {
    const pMax = Math.max(1, ...ports.map((p) => p.tons || 0)), aMax = Math.max(1, ...airports.map((a) => a.enplanements || 0));
    portBubbles.set(show === "both" || show === "ports" ? ports.filter((p) => fin(p.tons) && fin(p.x)).map((p) => ({ key: p.key, x: p.x, y: p.y, value: p.tons, color: PORT_COLOR, it: p })) : [], { vMax: pMax });
    airBubbles.set(show === "both" || show === "air" ? airports.filter((a) => fin(a.enplanements) && fin(a.x)).map((a) => ({ key: a.key, x: a.x, y: a.y, value: a.enplanements, color: AIR_COLOR, it: a })) : [], { vMax: aMax });
    sizeBox.innerHTML = (ports.length && (show === "both" || show === "ports") ? sizeLegend([5e6, 25e6, 100e6].filter((x) => x <= pMax * 1.2), (x) => 20 * Math.sqrt(x / pMax), (x) => `${count3(x)} t`, "Seaports (blue): goods handled") : "")
      + (airports.length && (show === "both" || show === "air") ? sizeLegend([2e6, 10e6, 50e6].filter((x) => x <= aMax * 1.2), (x) => 16 * Math.sqrt(x / aMax), (x) => count3(x), "Airports (gold): passengers") : "");
  }
  drawSites();

  // --- roads and rails ------------------------------------------------------------------------------------------
  const nBody = section(el, { title: "Roads and rails", open: false });
  const nRoad = [], nRail = [];
  for (const r of infra.roads || []) nRoad[r[2]] = (nRoad[r[2]] || 0) + 1;
  for (const r of infra.rail || []) nRail[r[2]] = (nRail[r[2]] || 0) + 1;
  const toggles = (() => { try { return app.ui.mapToggles?.() || []; } catch { return []; } })();
  nBody.innerHTML = `<p class="adv-note">${(infra.road_classes || []).map((c, i) => `<b>${esc(c.name)}</b>: ${int(nRoad[i] || 0)} hex links`).join(" · ")}<br>${(infra.rail_tiers || []).map((c, i) => `<b>${esc(c.name)}</b>: ${int(nRail[i] || 0)} hex links`).join(" · ")}</p>
    <p class="adv-note">${esc(infra.rules?.roads || "")}</p><p class="adv-note">${esc(infra.rules?.rail || "")}</p>
    ${toggles.length ? `<p class="adv-note">Switch the road, rail and site art on or off from the <b>Map</b> menu beside Resources.</p>` : ""}`;

  function flyTo(p) {
    if (!p || !fin(p.x)) return;
    focusPoint(app, p.x, p.y, Math.min(app.cam.maxScale, Math.max(app.cam.scale, (app.cam.fitScale || 1) * 3)));
  }

  el.insertAdjacentHTML("beforeend", sourcesHtml(data, infra.sources || ["eurostat_transport", "natural_earth_roads", "wikidata"], [
    `Port goods are ${esc(v.ports || "Eurostat maritime statistics")}, airport passengers ${esc(v.airports || "Eurostat air statistics")}: different years.`,
    "Only sea and coastal ports are counted; Duisburg and the other inland ports, which handle large volumes of barge freight, are not in Eurostat's maritime table.",
    "Ports and airports are placed by their UN/LOCODE or ICAO code (Wikidata), so a port spread along a river is drawn at one point.",
    "Natural Earth roads and rails are map art, not statistics: a simplified, older alignment that leaves out much of the rail network.",
  ]));

  return {
    onMapHover(h) {
      if (h.item?.kind === "port") portBars?.setHot(`p${h.item.data?.id}`);
      if (h.item?.kind === "airport") airBars?.setHot(`a${h.item.data?.id}`);
    },
    onMapClick(ev) {
      if (ev.item?.kind === "port" || ev.item?.kind === "airport") { flyTo(ev.item.data); return true; }
      return false;
    },
  };
}
