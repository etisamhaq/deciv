// City View "Districts": the city's real industry specialisation (districts.json: Eurostat employment location
// quotients over seven industry groups) as strategy-game districts.
//
//   cityDistricts(ddata, id) → [district]   the city's districts, strongest first, each with what the dock and the
//                                           map plaques need ({id, name, short, color, icon, lq, emp, …})
//   badgeOf(ddata, id) → {label, text, color, icon, district} | null | undefined   the city-type badge
//   districtsHtml(m, ddata) → HTML          the section body
//   badgeHtml(m, ddata) → HTML              the header badge
import { esc, int, pct } from "../../format.js";
import { compact } from "./fmt.js";
import { icon } from "../../ui/icon.js";
import { hasIcon } from "../../icons.js";

// Icons the district catalog names (d-*) are not drawn yet; until they are, a near icon from the set stands in,
// and canvas plaques without any icon get the letter in `mark`.
const FALLBACK = {
  campus: ["y-science", "🎓"], commercial_hub: ["i-finance", "💰"], industrial_zone: ["i-manufacturing", "🏭"],
  harbor: ["i-transportation", "⚓"], theater_square: ["i-arts", "🎭"], entertainment_complex: ["i-accommodation", "🎡"],
  aerodrome: ["i-transportation", "✈️"], government_plaza: ["i-public_admin", "🏛"], encampment: [null, "⛺"],
  aqueduct: ["i-utilities", "💧"],
};
const SHORT = {
  campus: "Campus", commercial_hub: "Commerce", industrial_zone: "Industry", harbor: "Harbour", theater_square: "Theatre",
  entertainment_complex: "Leisure", aerodrome: "Aerodrome", government_plaza: "Gov. plaza", aqueduct: "Aqueduct",
};

const catCache = new WeakMap();
function catalog(ddata) {
  let m = catCache.get(ddata);
  if (!m) catCache.set(ddata, (m = new Map((ddata?.catalog || []).map((c) => [c.id, c]))));
  return m;
}

export function iconFor(id, cat) {
  if (cat?.icon && hasIcon(cat.icon)) return cat.icon;
  const f = FALLBACK[id]?.[0];
  return f && hasIcon(f) ? f : null;
}

/** The city's districts: districts.json entries, strongest first. */
export function cityDistricts(ddata, id) {
  const cat = catalog(ddata);
  const row = ddata?.cities?.[id] || null;
  return (row?.districts || []).map((d) => {
    const c = cat.get(d.id) || {};
    const spec = d.via === "specialty" && d.sub;
    return {
      ...d, name: c.name || d.id, color: c.color || "#5a6a7a", icon: iconFor(d.id, c), emoji: FALLBACK[d.id]?.[1] || "◆",
      cat: c, subName: d.sub ? c.sub?.[d.sub] || ddata.industries?.[d.sub]?.title || d.sub : null,
      // The map plaque: a speciality-qualified district is labelled by that speciality (its own LQ is the reason).
      short: spec ? c.sub?.[d.sub] || SHORT[d.id] : SHORT[d.id] || c.name || d.id,
      mapLq: spec ? d.sub_lq : d.lq,
    };
  });
}

/** The city-type badge; undefined while districts.json is loading, null when there is none. */
export function badgeOf(ddata, id) {
  if (!ddata) return ddata; // undefined (loading) or null (missing)
  const row = ddata.cities?.[id];
  if (!row) return null;
  if (!row.badge) return { label: "Diversified", text: "No district passes the rule: no industry group stands out.", color: "#6a7484", icon: null, district: null };
  const c = catalog(ddata).get(row.badge.district) || {};
  return { ...row.badge, color: c.color || "#6a7484", icon: iconFor(row.badge.district, c), emoji: FALLBACK[row.badge.district]?.[1] };
}

export function badgeHtml(m, ddata) {
  const b = badgeOf(ddata, m.city.id);
  if (!b) return "";
  return `<span class="cv-type${b.district ? "" : " plain"}" style="--tc:${esc(b.color)}" title="City type: ${esc(b.text || b.label)} (Eurostat jobs ${esc(String(ddata.year || ""))})">
    <span class="cv-type-ic">${icon(b.icon, b.emoji || "◆", { size: 13 })}</span>${esc(b.label)}</span>`;
}

const ge = (lb) => (lb ? "≥" : "");
const signed = (x) => (x == null ? "–" : `${x >= 0 ? "+" : "−"}${Math.abs(x * 100).toFixed(1)}%`);

function lqTag(lq, lb, tip) {
  if (lq == null) return "";
  const cls = lq >= 1.25 ? "hi" : lq <= 0.75 ? "lo" : "mid";
  return `<span class="cv-lq ${cls}" title="${esc(tip || `Location quotient: ${lq.toFixed(2)}× the national share of jobs`)}">×${ge(lb)}${lq.toFixed(1)}</span>`;
}

function districtCard(d, row, ddata) {
  const c = d.cat || {};
  const lb = !!d.lower_bound;
  const supTip = lb ? " Part of this figure is not published, so it is a lower bound." : "";
  const facts = [];
  if (d.emp != null) {
    facts.push(`<div><span>Jobs</span><b>${ge(lb)}${compact(d.emp)}</b><small>${d.share != null ? `${pct(d.share, 1)} of all` : ""}</small></div>`);
  }
  if (d.lq != null) {
    facts.push(`<div title="Location quotient: the city's share of jobs in these industries ÷ Germany's share"><span>vs Germany</span><b>${ge(lb)}${d.lq.toFixed(2)}×</b><small>share of jobs</small></div>`);
  }
  if (d.strength != null) {
    facts.push(`<div title="Jobs above the national norm: jobs − jobs ÷ LQ (how districts are ranked)"><span>Above norm</span><b>${ge(lb)}${compact(Math.max(0, d.strength))}</b><small>jobs</small></div>`);
  }
  let spec = "";
  if (d.sub && d.subName && (d.via === "specialty" || (c.naics || []).length > 1)) {
    // the speciality's own withheld flag (districts.json sub_lower_bound; older files: the top-industries row)
    const slb = d.sub_lower_bound ?? !!(row?.top || []).find((t) => t.naics === d.sub)?.lower_bound;
    spec = `<p class="cv-dc-sub">${d.via === "specialty" ? "Qualifies through" : "Strongest speciality"}: <b>${esc(d.subName)}</b> ${lqTag(d.sub_lq, slb, slb ? `Location quotient: at least ${d.sub_lq.toFixed(2)}× the national share (part of it is not published, so it is a lower bound)` : undefined)}${
      d.sub_emp != null ? ` <small>${ge(slb)}${compact(d.sub_emp)} jobs</small>` : ""}${
      d.via === "specialty" && d.lq != null ? `<br><small>The district's industries as a whole are ${d.lq.toFixed(2)}× the national share; this speciality alone passes the rule.</small>` : ""}</p>`;
  }
  const caveat = c.caveat ? `<p class="cv-dc-cav">${esc(c.caveat)}</p>` : "";
  const title = esc(d.name);
  return `<div class="cv-dc" style="--dc:${esc(d.color)}" title="${esc(c.description || "")}${esc(supTip)}">
    <div class="cv-dc-h"><span class="cv-dc-hex">${icon(d.icon, d.emoji, { size: 18 })}</span>
      <div class="cv-dc-t"><b>${title}</b><small>${esc(c.description || "")}</small></div>
      ${d.lq != null ? lqTag(d.lq, lb, `Location quotient: the city's share of jobs in these industries is ${d.lq.toFixed(2)}× the national share.${supTip}`) : ""}</div>
    ${facts.length ? `<div class="cv-dc-f">${facts.join("")}</div>` : ""}
    ${spec}${caveat}
  </div>`;
}

// Short names for the industry groups (NACE sections; districts.json `industries` has the long titles).
const NACE_SHORT = {
  A: "Agriculture", "B-E-C": "Energy, water & mining", C: "Manufacturing", F: "Construction",
  "G-J": "Trade, transport & ICT", "K-N": "Finance & business services", "O-U": "Public services",
};

function topTable(row, ddata) {
  const top = row?.top || [];
  if (!top.length) return "";
  const max = Math.max(...top.map((t) => t.lq || 0), 1);
  return `<h4 class="cv-h4">Industry groups <span class="muted">by location quotient</span></h4>
  <div class="cv-top cv-top3" role="table" aria-label="Industry groups by location quotient">
    <div class="cv-top-r cv-top-hd" role="row"><span role="columnheader">Industry</span><span role="columnheader">Jobs</span><span role="columnheader" title="Share of the city's jobs ÷ Germany's share">×DE</span></div>
    ${top.map((t) => {
      const title = ddata.industries?.[t.naics]?.title || t.naics;
      const lb = !!t.lower_bound;
      const cls = t.lq == null ? "" : t.lq >= 1.25 ? "good" : t.lq <= 0.75 ? "bad" : "";
      return `<div class="cv-top-r" role="row" title="${esc(title)} (NACE ${esc(t.naics.replace("B-E-C", "B, D, E"))})${lb ? ". Lower bound: part of it is not published." : ""}">
        <span role="cell" class="cv-top-n">${esc(NACE_SHORT[t.naics] || title)}<i style="width:${((Math.log(1 + (t.lq || 0)) / Math.log(1 + max)) * 100).toFixed(1)}%"></i></span>
        <span role="cell">${ge(lb)}${compact(t.emp)}</span>
        <span role="cell" class="${cls}"><b>${t.lq != null ? `${ge(lb)}${t.lq.toFixed(2)}` : "–"}</b></span></div>`;
    }).join("")}
  </div>`;
}

/** The Districts section body. ddata: districts.json (undefined while loading, null when missing). */
export function districtsHtml(m, ddata) {
  if (ddata === undefined) return `<p class="muted cv-note">Loading districts…</p>`;
  if (!ddata) return `<p class="muted cv-note">District data is not available.</p>`;
  const id = m.city.id;
  const row = ddata.cities?.[id] || null;
  const list = cityDistricts(ddata, id);
  const b = badgeOf(ddata, id);
  let lead;
  if (!row) {
    lead = `<p class="cv-lead">There are no employment figures by industry for ${esc(m.city.name)}, so it has no districts.</p>`;
  } else {
    lead = `<p class="cv-lead">${b?.district ? `<b class="cv-type-l" style="--tc:${esc(b.color)}">${esc(b.label)}</b> · ${esc(b.text || "")}. ` : ""}${
      int(row.emp)} jobs in the city, counted at the place of work.</p>`;
  }
  const cards = list.length
    ? `<div class="cv-dcs">${list.map((d) => districtCard(d, row, ddata)).join("")}</div>`
    : row ? `<p class="muted cv-note">No district passes the rule here: the city's jobs are spread much like Germany's.</p>` : "";
  const anyLb = (row?.top || []).some((t) => t.lower_bound) || list.some((d) => d.lower_bound);
  return `${lead}
    ${cards}
    ${topTable(row, ddata)}
    <div class="cv-schematic">
      <p><b>◆ On the map</b> each district stands as a plaque on a hex near the city. The positions are schematic: they show what the city specialises in, not where the jobs are.</p>
    </div>
    <details class="cv-more cv-rule"><summary>How districts are chosen</summary>
      <p>${esc(ddata.rule?.text || "")}</p>
      <p>Eurostat's regional accounts count every person employed, the self-employed included, where the work is done, in seven broad industry groups (NACE sections).</p>
    </details>
    <p class="cv-note">${esc(ddata.vintage || "Eurostat")}. ×N = location quotient: the share of the city's jobs in an industry ÷ Germany's share.${anyLb ? " ≥ = a lower bound (part of the figure is not published)." : ""}</p>`;
}
