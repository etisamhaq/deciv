// City View "Citizens" rows: the city's people as rows of small figures (citizens.json, Eurostat).
//
//   citizensHtml(m, data) → HTML      the rows (placeholders for the figure canvases)
//   mountCitizens(host, m, data)       paints the figures and wires the hover / focus read-out
//
// The rows come from the file (data.rows, in its order; their categories from data.groups): for Germany the
// workforce (jobs by industry group, counted at the place of work) and the age groups. Each row: N figures
// (data.figures, else 10, rounded with the largest-remainder method), a caption ("each figure ≈ 110K jobs"), a
// read-out line that a hovered or focused figure fills ("1 in 4 people working in Berlin work in trade, transport,
// hospitality or ICT (Germany: 1 in 4)"), and a thin bar with Germany's mix for comparison.
import { esc, int, pct } from "../../format.js";
import { compact } from "./fmt.js";
import { CATEGORY_COLOR, figureCanvas, loadPainter } from "./figures.js";

// Known rows: title, sub-line, the noun for the read-out sentence and the noun for the caption. A row the file has
// but this table does not know still shows, with the file's own description.
const ROW_INFO = {
  workforce: { title: "Workforce", sub: "jobs by industry, at the place of work", noun: ["person working", "people working"], unit: "jobs" },
  age: { title: "Generations", sub: "residents by age", noun: ["resident", "residents"], unit: "residents" },
};

function rowDefs(data) {
  const ids = Object.keys(data?.rows || {}).filter((id) => Array.isArray(data.groups?.[id]) && data.groups[id].length);
  return ids.map((id) => ({
    id, n: null,
    ...(ROW_INFO[id] || { title: id.charAt(0).toUpperCase() + id.slice(1), noun: ["person", "people"], unit: "people" }),
    sub: ROW_INFO[id]?.sub || data.rows[id] || "",
    desc: data.rows[id] || "",
  }));
}

// [singular verb phrase, plural verb phrase] per category, for "1 in 7 … in X works …" / "3 in 10 … work …".
const PHRASE = {
  workforce: {
    farmer: ["works in farming, forestry or fishing", "work in farming, forestry or fishing"],
    maker: ["works in a factory, a mine or a utility", "work in factories, mines or utilities"],
    builder: ["works in construction", "work in construction"],
    clerk: ["works in trade, transport, hospitality or ICT", "work in trade, transport, hospitality or ICT"],
    engineer: ["works in finance, real estate, research or business services", "work in finance, real estate, research or business services"],
    healer: ["works in public services, education, health or the arts", "work in public services, education, health or the arts"],
  },
  age: {
    child: ["is a child (under 15)", "are children (under 15)"],
    young: ["is a young adult (15–34)", "are young adults (15–34)"],
    midlife: ["is middle-aged (35–64)", "are middle-aged (35–64)"],
    elder: ["is 65 or older", "are 65 or older"],
  },
};

// Short legend labels (the file's labels are long).
const SHORT = {
  workforce: { farmer: "Farming", maker: "Industry", builder: "Construction", clerk: "Trade & transport",
    engineer: "Business services", healer: "Public services" },
  age: { child: "Under 15", young: "15–34", midlife: "35–64", elder: "65+" },
};

/** Largest-remainder rounding of counts into n figures (the pipeline's method, for rows without figures). */
export function largestRemainder(counts, keys, n) {
  const tot = keys.reduce((a, k) => a + (counts[k] || 0), 0);
  if (!(tot > 0)) return null;
  const raw = keys.map((k) => ((counts[k] || 0) / tot) * n);
  const out = raw.map(Math.floor);
  let left = n - out.reduce((a, v) => a + v, 0);
  const order = raw.map((v, j) => [v - Math.floor(v), j]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; k < left; k++) out[order[k][1]]++;
  return Object.fromEntries(keys.map((k, j) => [k, out[j]]));
}

/** "1 in 7", "3 in 10", "fewer than 1 in 1,000". */
export function oneIn(share) {
  if (share == null || !Number.isFinite(share)) return null;
  if (share <= 0) return { text: "none", plural: true };
  if (share < 0.001) return { text: "fewer than 1 in 1,000", plural: false };
  if (share >= 0.3) {
    const k = Math.round(share * 10);
    return k >= 10 ? { text: "nearly all", plural: true } : { text: `${k} in 10`, plural: k !== 1 };
  }
  const n = Math.round(1 / share);
  return { text: `1 in ${int(n)}`, plural: false };
}

function sentence(rowId, key, share, natShare, cityName, noun) {
  const a = oneIn(share);
  if (!a) return "";
  const ph = PHRASE[rowId]?.[key] || ["is in this group", "are in this group"];
  const us = oneIn(natShare);
  const lead = a.text.charAt(0).toUpperCase() + a.text.slice(1);
  return `${lead} ${noun[1]} in ${cityName} ${a.plural ? ph[1] : ph[0]}${us ? ` (Germany: ${us.text})` : ""}`;
}

function rowModel(rowDef, row, nat, groups, figuresN) {
  const keys = (groups[rowDef.id] || []).map((g) => g.key);
  const n = figuresN[rowDef.id] ?? rowDef.n ?? 10;
  const figs = row.figures || largestRemainder(row.counts || {}, keys, n);
  const natFigs = nat?.figures || (nat ? largestRemainder(nat.counts || {}, keys, n) : null);
  return { keys, n, figs, natFigs };
}

// Specialists by row/key from the file (ratios from unrounded shares).
function specMap(city) {
  const m = new Map();
  for (const s of city?.specialists || []) m.set(`${s.row}|${s.key}`, s);
  return m;
}

/** The Citizens rows. data = citizens.json (or null / undefined while loading). */
export function citizensHtml(m, data) {
  const c = m.city;
  if (data === undefined) return `<p class="muted cv-note">Loading the citizen mix…</p>`;
  if (!data || !data.cities) return `<p class="muted cv-note">The citizen mix is not available.</p>`;
  const row0 = data.cities[c.id];
  if (!row0) return `<p class="muted cv-note">There are no citizen figures for ${esc(c.name)}.</p>`;
  const ROWS = rowDefs(data);
  const nat = data.national || {};
  const groups = data.groups || {};
  const specs = specMap(row0);
  const label = Object.fromEntries(Object.entries(groups).map(([r, gs]) => [r, Object.fromEntries(gs.map((g) => [g.key, g.label]))]));
  const hi = data.rule?.specialist_high ?? 1.4, lo = data.rule?.specialist_low ?? 0.7;

  // Headline: the median age when the file has one, and the "standout citizens" call-out (the strongest specialist).
  const med = row0.age?.median, usMed = nat.age?.median;
  const chip = (v, us, fmt, lbl, tip) => (v == null ? "" : `<div class="cv-cz-chip" title="${esc(tip)}"><b>${fmt(v)}</b><span>${esc(lbl)}</span>${us != null ? `<small>Germany ${fmt(us)}</small>` : ""}</div>`);
  const top = (row0.specialists || []).find((s) => s.ratio >= hi);
  const topRow = ROWS.find((r) => r.id === top?.row);
  const great = top && topRow ? `<div class="cv-great" style="--fc:${esc(CATEGORY_COLOR[top.row]?.[top.key] || "#c9a45c")}">
      <span class="cv-great-fig" data-great="${esc(top.row)}|${esc(top.key)}" aria-hidden="true"></span>
      <div><small>Standout citizens</small><b>${esc(label[top.row]?.[top.key] || top.key)}</b>
      <span>${pct(top.share, 1)} of the ${esc(topRow.unit)} here, ${pct(top.national, 1)} nationally: ${top.ratio.toFixed(1)}× Germany's share.</span></div></div>` : "";

  const rows = ROWS.map((rd) => {
    const row = row0[rd.id];
    if (!row) return ""; // a row the city has no figures for is left out
    const head = `<div class="cv-cz-h" title="${esc(rd.desc)}"><b>${esc(rd.title)}</b><span>${esc(rd.sub)}</span></div>`;
    const { keys, n, figs } = rowModel(rd, row, nat[rd.id], groups, data.figures || {});
    if (!figs) return `<div class="cv-cz-row missing" data-row="${rd.id}">${head}<p class="muted cv-note">No counts for this row.</p></div>`;
    const per = row.total / n;
    const cells = [];
    for (const k of keys) {
      for (let j = 0; j < (figs[k] || 0); j++) {
        const sp = specs.get(`${rd.id}|${k}`);
        const mark = sp ? (sp.ratio >= 1 ? "up" : "down") : "";
        // One tab stop per category (its first figure), not one per figure.
        cells.push(`<span class="cv-fig${mark ? ` ${mark}` : ""}" tabindex="${j ? -1 : 0}" role="img" data-k="${esc(k)}" aria-label="${esc(label[rd.id]?.[k] || k)}"></span>`);
      }
    }
    // Legend: every category, with its share, Germany's share and a chevron for specialists. Categories that
    // round to no figure are still listed (greyed), so nothing silently disappears.
    const legend = keys.map((k) => {
      const sh = row.shares?.[k], us = nat[rd.id]?.shares?.[k];
      const sp = specs.get(`${rd.id}|${k}`);
      const chev = sp ? `<em class="${sp.ratio >= 1 ? "up" : "down"}" title="${sp.ratio.toFixed(1)}× Germany's share">${sp.ratio >= 1 ? "▲" : "▼"}</em>` : "";
      return `<span class="cv-cz-k${figs[k] ? "" : " zero"}" data-k="${esc(k)}" title="${esc(label[rd.id]?.[k] || k)}: ${sh != null ? pct(sh, 1) : "–"}${us != null ? ` (Germany ${pct(us, 1)})` : ""}${figs[k] ? "" : ". Rounds to no figure."}"><i style="background:${esc(CATEGORY_COLOR[rd.id]?.[k] || "#888")}"></i>${esc(SHORT[rd.id]?.[k] || label[rd.id]?.[k] || k)} <small>${sh != null ? pct(sh, 0) : "–"}</small>${chev}</span>`;
    }).join("");
    // Germany's mix (shares), aligned with the figures' order.
    const usBar = nat[rd.id]?.shares ? `<div class="cv-cz-us" title="Germany's mix, same order"><span>DE</span><div>${keys.map((k) => {
      const s = nat[rd.id].shares[k] || 0;
      return s > 0 ? `<i style="flex:${s};background:${esc(CATEGORY_COLOR[rd.id]?.[k] || "#888")}" title="${esc(SHORT[rd.id]?.[k] || k)}: ${pct(s, 1)} in Germany"></i>` : "";
    }).join("")}</div></div>` : "";
    const cap = `Each figure ≈ ${compact(per)} ${rd.unit} · ${compact(row.total)} in all${!row.figures ? " · rounded here" : ""}`;
    const extra = rd.id === "age" && med != null ? ` · median age ${med.toFixed(1)}${usMed != null ? ` (Germany ${usMed.toFixed(1)})` : ""}` : "";
    return `<div class="cv-cz-row" data-row="${rd.id}" style="--n:${n}">${head}
      <div class="cv-figs" role="group" aria-label="${esc(rd.title)}: ${keys.filter((k) => figs[k]).map((k) => `${figs[k]} of ${n} ${SHORT[rd.id]?.[k] || k}`).join(", ")}">${cells.join("")}</div>
      ${usBar}
      <div class="cv-cz-out" aria-live="polite" data-default="${esc(cap + extra)}">${esc(cap + extra)}</div>
      <div class="cv-cz-legend">${legend}</div>
    </div>`;
  }).join("");

  const unreliable = row0.reliable === false
    ? `<p class="cv-warn">These figures rest on small numbers here, so read them as rough.</p>` : "";
  const chips = chip(med, usMed, (v) => v.toFixed(1), "median age", "Median age of residents");
  return `
    ${chips ? `<div class="cv-cz-top">${chips}</div>` : ""}
    ${great}
    ${unreliable}
    <div class="cv-cz${row0.reliable === false ? " unreliable" : ""}">${rows}</div>
    <p class="cv-note">${esc(data.vintage || "Eurostat")}. Figures are rounded (largest remainder) so each row adds up; hover or tap a figure for its share. ▲▼ = at least ${hi}× or at most ${lo}× Germany's share.${
      ROWS.some((r) => r.id === "workforce") ? " The workforce counts jobs where the work is done, so commuters count in the city they work in." : ""}</p>`;
}

/** Paint the figure canvases and wire the read-outs. */
export function mountCitizens(host, m, data) {
  if (!host || !data?.cities?.[m.city.id]) return;
  const row0 = data.cities[m.city.id];
  const ROWS = rowDefs(data);
  const nat = data.national || {};
  const dpr = Math.min(3, Math.max(1, Math.round((devicePixelRatio || 1) * 2) / 2));
  const paintAll = () => {
    host.querySelectorAll(".cv-cz-row[data-row]").forEach((rowEl) => {
      const rid = rowEl.dataset.row;
      rowEl.querySelectorAll(".cv-fig").forEach((el) => {
        const src = figureCanvas(rid, el.dataset.k, 36, dpr);
        const cv = document.createElement("canvas");
        cv.width = src.width;
        cv.height = src.height;
        cv.getContext("2d").drawImage(src, 0, 0);
        el.replaceChildren(cv);
      });
    });
    const g = host.querySelector("[data-great]");
    if (g) {
      const [rid, k] = g.dataset.great.split("|");
      const src = figureCanvas(rid, k, 36, dpr);
      const cv = document.createElement("canvas");
      cv.width = src.width;
      cv.height = src.height;
      cv.getContext("2d").drawImage(src, 0, 0);
      g.replaceChildren(cv);
    }
  };
  paintAll();
  // Once the citizen painter (render/art/people.js) loads, repaint the figures.
  loadPainter().then(() => { if (host.isConnected) paintAll(); });

  host.querySelectorAll(".cv-cz-row[data-row]").forEach((rowEl) => {
    const rid = rowEl.dataset.row;
    const rd = ROWS.find((r) => r.id === rid);
    const row = row0[rid];
    const out = rowEl.querySelector(".cv-cz-out");
    if (!row || !out) return;
    const show = (k) => {
      rowEl.querySelectorAll("[data-k]").forEach((el) => el.classList.toggle("lit", el.dataset.k === k));
      rowEl.classList.toggle("focus", !!k);
      if (!k) {
        out.textContent = out.dataset.default;
        out.classList.remove("on");
        return;
      }
      const sh = row.shares?.[k], us = nat[rid]?.shares?.[k];
      out.innerHTML = `${esc(sentence(rid, k, sh, us, m.city.name, rd.noun))}<small>${sh != null ? pct(sh, 1) : "–"} here${us != null ? ` · ${pct(us, 1)} in Germany` : ""}${row.counts?.[k] != null ? ` · ≈${compact(row.counts[k])} ${rd.unit}` : ""}</small>`;
      out.classList.add("on");
    };
    let pinned = null;
    rowEl.addEventListener("pointerover", (e) => {
      const el = e.target.closest("[data-k]");
      if (el && rowEl.contains(el)) show(el.dataset.k);
    });
    rowEl.addEventListener("pointerleave", () => show(pinned));
    rowEl.addEventListener("focusin", (e) => {
      const el = e.target.closest("[data-k]");
      if (el) show(el.dataset.k);
    });
    rowEl.addEventListener("focusout", () => show(pinned));
    // A tap pins the category (phones have no hover); another tap on it lets go.
    rowEl.addEventListener("click", (e) => {
      const el = e.target.closest("[data-k]");
      if (!el) return;
      pinned = pinned === el.dataset.k ? null : el.dataset.k;
      show(pinned);
    });
  });
}
