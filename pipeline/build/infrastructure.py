"""infrastructure.json: Autobahnen, major roads and main railways as hex links, plus ports and airports as sites.

Roads and rail are Natural Earth 1:10m line work rasterised onto links between neighbouring hexes (usaciv's
method). Ports are the German ports in Eurostat's maritime statistics (goods handled), placed by their UN/LOCODE
from Wikidata; airports are Eurostat's main airports (passengers carried), placed by ICAO code from Wikidata.
"""

from __future__ import annotations

import json
import math
import re
from collections import Counter, defaultdict
from pathlib import Path

from ..core.geo import MapProjection, Shape, ShapeIndex
from ..core.hexgrid import HexGrid
from ..core.paths import WEB_DATA
from ..core.store import load_interim, load_interim_payload, write_web

REQUIRES = ["_world", "natural_earth_roads", "natural_earth", "eurostat_transport", "wikidata", "gisco_nuts", "cities.json"]
PRODUCES = ["infrastructure.json"]

SAMPLE_KM = 2.0
MAJOR_MAX_SCALERANK = 7
RAIL_MAX_SCALERANK = 8
RAIL_MAIN_SCALERANK = 6
SITE_RINGS = 2
MIN_PORT_KT = 1000
MIN_AIRPORT_PAX = 500_000
ROAD_CLASSES = [{"id": "interstate", "name": "Autobahn"}, {"id": "major", "name": "Major road"}]
RAIL_TIERS = [{"id": "main", "name": "Main line"}, {"id": "secondary", "name": "Secondary line"}]
HUBS = {"L": "Over 10 million passengers", "M": "2-10 million", "S": "0.5-2 million"}
RULES = {
    "roads": f"Natural Earth 1:10m roads in Germany: expressways (Autobahnen) as class 0, other roads of scale rank "
             f"≤ {MAJOR_MAX_SCALERANK} as major roads. Map art, not statistics: generalised, older alignments.",
    "rail": f"Natural Earth 1:10m railways of scale rank ≤ {RAIL_MAX_SCALERANK} (main lines ≤ {RAIL_MAIN_SCALERANK}); "
            "Natural Earth's rail layer is incomplete.",
    "ports": f"German sea and coastal ports in Eurostat's maritime statistics (mar_go_aa) handling at least "
             f"{MIN_PORT_KT:,} thousand tonnes of goods a year, placed by UN/LOCODE (Wikidata). Inland ports such as "
             "Duisburg are not in this table.",
    "airports": f"Airports in Eurostat's air passenger statistics (avia_paoa) with at least {MIN_AIRPORT_PAX:,} "
                "passengers carried a year, placed by ICAO code (Wikidata).",
}


def _axial(grid: HexGrid, cell: int) -> tuple[int, int]:
    col, row = grid.col_row(cell)
    return col - (row - (row & 1)) // 2, row


def _from_axial(grid: HexGrid, q: int, r: int) -> int:
    col = q + (r - (r & 1)) // 2
    if 0 <= col < grid.cols and 0 <= r < grid.rows:
        return grid.index(col, r)
    return -1


def hex_distance(grid: HexGrid, a: int, b: int) -> int:
    (q1, r1), (q2, r2) = _axial(grid, a), _axial(grid, b)
    return (abs(q1 - q2) + abs(r1 - r2) + abs((q1 + r1) - (q2 + r2))) // 2


def hex_walk(grid: HexGrid, a: int, b: int) -> list[int]:
    """Cells on the hex line from a to b, both included (cube lerp with a tiny nudge to break ties)."""
    n = hex_distance(grid, a, b)
    if n <= 1:
        return [a, b] if a != b else [a]
    (q1, r1), (q2, r2) = _axial(grid, a), _axial(grid, b)
    out = []
    for i in range(n + 1):
        t = i / n
        x = q1 + (q2 - q1) * t + 1e-6
        z = r1 + (r2 - r1) * t + 1e-6
        y = -x - z
        rx, ry, rz = round(x), round(y), round(z)
        dx, dy, dz = abs(rx - x), abs(ry - y), abs(rz - z)
        if dx > dy and dx > dz:
            rx = -ry - rz
        elif dy <= dz:
            rz = -rx - ry
        c = _from_axial(grid, rx, rz)
        if c >= 0 and (not out or out[-1] != c):
            out.append(c)
    return out


def sample_cells(grid: HexGrid, pts: list[tuple[float, float]], keep=None) -> list[list[int]]:
    """Runs of distinct consecutive cells along a projected line, sampled every SAMPLE_KM. `keep(x, y)` False
    breaks the run (the sample is dropped)."""
    runs, run = [], []

    def add(x, y):
        nonlocal run
        if keep is not None and not keep(x, y):
            if len(run) > 1:
                runs.append(run)
            run = []
            return
        c = grid.cell_at(x, y)
        if c < 0:
            return
        if not run or run[-1] != c:
            run.append(c)

    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        steps = max(1, math.ceil(math.hypot(x1 - x0, y1 - y0) / SAMPLE_KM))
        for i in range(steps):
            t = i / steps
            add(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t)
    if pts:
        add(*pts[-1])
    if len(run) > 1:
        runs.append(run)
    return runs


def straighten(grid: HexGrid, run: list[int]) -> list[int]:
    """Drop detour cells: where the cells before and after a cell are neighbours themselves, the line only clipped
    that cell's corner. Without this, a road running along a row boundary zigzags between two rows."""
    out = []
    for c in run:
        while len(out) >= 2 and c in grid.neighbours(out[-2]):
            out.pop()
        if not out or out[-1] != c:
            out.append(c)
    return out


def links_of(grid: HexGrid, run: list[int]) -> list[tuple[int, int]]:
    out = []
    run = straighten(grid, [c for path in ([run[0]], *(hex_walk(grid, a, b)[1:] for a, b in zip(run, run[1:])))
                            for c in path])
    for a, b in zip(run, run[1:]):
        path = hex_walk(grid, a, b)
        for u, v in zip(path, path[1:]):
            if u != v:
                out.append((u, v) if u < v else (v, u))
    return out


# ------------------------------------------------------------------ roads and rail


def build_roads(grid, proj, owner, ne):
    cls_of = defaultdict(lambda: 9)
    names = defaultdict(Counter)
    for f in ne["roads"]:
        sr = f["scalerank"] if f["scalerank"] is not None else 99
        auto = f["expressway"] == 1
        if not (auto or sr <= MAJOR_MAX_SCALERANK):
            continue
        cls = 0 if auto else 1
        name = f["name"] if f["name"] and re.fullmatch(r"[AB] ?\d+", f["name"]) else None
        for line in f["lines"]:
            pts = [proj(lon, lat) for lon, lat in line]
            for run in sample_cells(grid, pts):
                for a, b in links_of(grid, run):
                    if (owner[a] < 0 and owner[b] < 0) or owner[a] == -2 or owner[b] == -2:
                        continue
                    if cls < cls_of[(a, b)]:
                        cls_of[(a, b)] = cls
                        names[(a, b)].clear()
                    if cls == cls_of[(a, b)] and name:
                        names[(a, b)][name.replace(" ", "")] += 1
    return [[a, b, cls, (names[(a, b)].most_common(1)[0][0] if names[(a, b)] else None)]
            for (a, b), cls in sorted(cls_of.items())]


def build_rail(grid, proj, owner, ne, foreign_idx):
    tier_of = {}

    def keep(x, y):
        return foreign_idx.locate(x, y) < 0

    for f in ne["rail"]:
        sr = f["scalerank"] if f["scalerank"] is not None else 99
        if sr > RAIL_MAX_SCALERANK:
            continue
        tier = 0 if sr <= RAIL_MAIN_SCALERANK else 1
        for line in f["lines"]:
            pts = [proj(lon, lat) for lon, lat in line]
            for run in sample_cells(grid, pts, keep):
                for a, b in links_of(grid, run):
                    if owner[a] == -2 or owner[b] == -2 or (owner[a] < 0 and owner[b] < 0):
                        continue
                    tier_of[(a, b)] = min(tier, tier_of.get((a, b), 9))
    return [[a, b, t] for (a, b), t in sorted(tier_of.items())]


class Locator:
    def __init__(self, world, grid, proj):
        self.grid, self.proj = grid, proj
        self.owner, self.county, self.geoids = world["owner"], world["county"], world["counties"]
        nuts = load_interim("gisco_nuts")
        self.abbr = {s["id"]: s["abbr"] for s in nuts["states"]}
        self.abbrs = [self.abbr[f] for f in world["states"]]
        self.cities = {c["id"] for c in json.loads((WEB_DATA / "cities.json").read_text())}
        # A site's Kreis and Land come from its true point, not its hex: a small Kreis (Bremerhaven) or a site near a
        # border (Hamburg Airport) can sit in a hex that mostly belongs to a neighbour.
        self.kreise = nuts["counties"]
        self.kreis_idx = ShapeIndex([Shape([[proj(lon, lat) for lon, lat in r] for r in c["rings"]]) for c in self.kreise], cell_km=40)

    def land_cell(self, x, y, rings=SITE_RINGS) -> int:
        grid, owner = self.grid, self.owner
        cell = grid.cell_at(x, y)
        if cell < 0:
            return -1
        if owner[cell] >= 0:
            return cell
        seen, frontier = {cell}, [cell]
        for _ in range(rings):
            ring = list(dict.fromkeys(n for c in frontier for n in grid.neighbours(c) if n not in seen))
            seen.update(ring)
            land = [n for n in ring if owner[n] >= 0]
            if land:
                return min(land, key=lambda n: math.dist(grid.center(*grid.col_row(n)), (x, y)))
            frontier = ring
        return -1

    def place(self, lon, lat) -> dict | None:
        x, y = self.proj(lon, lat)
        cell = self.land_cell(x, y)
        if cell < 0:
            return None
        k = self.kreis_idx.locate(x, y)
        if k >= 0:
            geoid = self.kreise[k]["id"]
            state = self.abbr[geoid[:3]]
        else:
            ci = self.county[cell]
            geoid = self.geoids[ci] if ci >= 0 else None
            state = self.abbrs[self.owner[cell]]
        return {"x": round(x, 1), "y": round(y, 1), "cell": cell, "county": geoid,
                "cbsa": geoid if geoid in self.cities else None, "state": state}


def build_ports(loc, tr, wd) -> list[dict]:
    tables, names = tr["tables"]["mar_go_aa"], tr["names"]["mar_go_aa"]
    coords = {}
    for r in wd["locodes"]:
        if "lon" in r:
            coords.setdefault(r["locode"].replace(" ", ""), (r["lon"], r["lat"]))
    out = []
    for code, label in names.items():
        m = re.fullmatch(r"DE_(\d)(DE[A-Z0-9]{3})", code)
        if not m:
            continue
        def v(direct):
            s = tables.get(direct, {}).get(code, {})
            ys = [y for y in sorted(s) if s[y] is not None]
            return (s[ys[-1]], ys[-1]) if ys else (None, None)
        tot, year = v("TOTAL")
        if tot is None or tot < MIN_PORT_KT or m.group(2) not in coords:
            continue
        at = loc.place(*coords[m.group(2)])
        if at is None:
            continue
        inn, out_ = v("IN")[0], v("OUT")[0]
        sea = {"1": "North Sea", "3": "Baltic Sea"}.get(m.group(1), "coastal")
        out.append({"id": m.group(2), "name": re.sub(r"\s*\(.*\)$", "", label), "type": "coastal", "sea": sea,
                    "tons": round(tot * 1000), "imports": round(inn * 1000) if inn is not None else None,
                    "exports": round(out_ * 1000) if out_ is not None else None, "domestic": None, "foreign": None,
                    "year": int(year), **at})
    out.sort(key=lambda p: -p["tons"])
    for i, p in enumerate(out, 1):
        p["rank"] = i
    return out


def airport_name(label: str) -> str:
    """Eurostat's 'MUENCHEN airport' / 'KOELN/BONN airport' → 'München' / 'Köln/Bonn'."""
    base = re.sub(r"\s+airport$", "", label, flags=re.I).strip()
    if base.upper() == base:
        base = "-".join("/".join(w.capitalize() for w in part.split("/")) for part in base.title().split("-"))
        base = base.replace("ue", "ü").replace("oe", "ö").replace("ae", "ä").replace("Ue", "Ü").replace("Oe", "Ö")
    return base


def build_airports(loc, tr, wd) -> list[dict]:
    pax, names = tr["tables"]["avia_paoa"], tr["names"]["avia_paoa"]
    series = next(iter(pax.values()), {})
    coords = {r["icao"]: (r["lon"], r["lat"], r.get("iata")) for r in wd["airports"] if "lon" in r}
    out = []
    for code, label in names.items():
        icao = code.split("_", 1)[1]
        s = series.get(code, {})
        ys = [y for y in sorted(s) if s[y] is not None]
        if not ys or s[ys[-1]] < MIN_AIRPORT_PAX or icao not in coords:
            continue
        n = s[ys[-1]]
        lon, lat, iata = coords[icao]
        at = loc.place(lon, lat)
        if at is None:
            continue
        hub = "L" if n >= 10e6 else "M" if n >= 2e6 else "S"
        name = airport_name(label)
        out.append({"id": iata or icao, "icao": icao, "name": f"{name} Airport", "city": name, "hub": hub,
                    "enplanements": round(n), "enplanements_prev": None, "cargo_lbs": None, "year": int(ys[-1]), **at})
    out.sort(key=lambda a: -a["enplanements"])
    return out


def build() -> None:
    world = load_interim("_world")
    grid, proj, owner = HexGrid(**world["grid"]), MapProjection(**world["projection"]), world["owner"]
    ne = load_interim("natural_earth_roads")
    foreign = load_interim("natural_earth")["countries"]
    foreign_idx = ShapeIndex([Shape([[proj(lon, lat) for lon, lat in r] for r in c["rings"]]) for c in foreign], cell_km=100)
    roads = build_roads(grid, proj, owner, ne)
    rail = build_rail(grid, proj, owner, ne, foreign_idx)
    loc = Locator(world, grid, proj)
    tr = load_interim("eurostat_transport")
    wd = load_interim("wikidata")
    ports = build_ports(loc, tr, wd)
    airports = build_airports(loc, tr, wd)
    ne_vintage = load_interim_payload("natural_earth_roads")["vintage"]
    doc = {
        "version": 1,
        "vintage": {"roads": ne_vintage, "rail": ne_vintage, "ports": f"Eurostat mar_go_aa, {ports[0]['year'] if ports else ''}",
                    "airports": f"Eurostat avia_paoa, {airports[0]['year'] if airports else ''}"},
        "sources": ["natural_earth_roads", "eurostat_transport", "wikidata"],
        "rules": RULES, "road_classes": ROAD_CLASSES, "rail_tiers": RAIL_TIERS, "hubs": HUBS,
        "roads": roads, "rail": rail, "ports": ports, "airports": airports,
    }
    write_web("infrastructure.json", doc)
    print(f"    {len(roads)} road links ({sum(1 for r in roads if r[2] == 0)} Autobahn), {len(rail)} rail links, "
          f"{len(ports)} ports, {len(airports)} airports")


def _neighbours(grid_doc):
    return HexGrid(grid_doc["radius"], grid_doc["cols"], grid_doc["rows"])


def check(web_dir: Path) -> list[tuple[str, str]]:
    path = Path(web_dir) / "infrastructure.json"
    if not path.exists():
        return [("NOTE", "infrastructure.json not built (optional; run: build infrastructure --deps)")]
    out = []
    doc = json.loads(path.read_text())
    for k in ("version", "vintage", "sources", "road_classes", "roads", "rail", "ports", "airports"):
        if k not in doc:
            out.append(("FAIL", f"infrastructure.json lacks '{k}'"))
    if any(lv == "FAIL" for lv, _ in out):
        return out
    if doc["version"] != 1:
        out.append(("FAIL", f"infrastructure.json version {doc['version']!r} (expected 1)"))
    wpath = Path(web_dir) / "world.json"
    world = json.loads(wpath.read_text()) if wpath.exists() else None
    if not world or "grid" not in world:
        return out + [("NOTE", "infrastructure.json: world.json unavailable, cell checks skipped")]
    grid = _neighbours(world["grid"])
    owner = world.get("owner") or []
    n = grid.size
    county_ids = {c["geoid"] for c in world.get("counties", [])}
    cpath = Path(web_dir) / "cities.json"
    city_ids = {c["id"] for c in json.loads(cpath.read_text())} if cpath.exists() else None
    spath = Path(web_dir) / "sources.json"
    if spath.exists():
        src = json.loads(spath.read_text())
        ids = {s["id"] for s in (src.get("sources", src) if isinstance(src, dict) else src) if isinstance(s, dict)}
        miss = [s for s in doc["sources"] if s not in ids]
        if ids and miss:
            out.append(("WARN", f"infrastructure.json cites sources missing from sources.json: {miss}"))

    def bad_link(link, ncls):
        if not isinstance(link, list) or len(link) < 3:
            return "shape"
        a, b, c = link[:3]
        if not all(isinstance(v, int) for v in (a, b, c)):
            return "types"
        if not (0 <= a < b < n):
            return "order/range"
        if b not in grid.neighbours(a):
            return "not neighbours"
        if len(owner) == n and owner[a] < 0 and owner[b] < 0:
            return "no US land end"
        if not 0 <= c < ncls:
            return "class"
        return None

    for key, ncls in (("roads", len(doc["road_classes"])), ("rail", len(doc.get("rail_tiers") or [0, 1]))):
        links = doc[key]
        bad = [(l, why) for l in links if (why := bad_link(l, ncls))]
        pairs = [tuple(l[:2]) for l in links if isinstance(l, list)]
        dup = len(pairs) - len(set(pairs))
        if bad or dup:
            out.append(("FAIL", f"infrastructure.json {key}: {len(bad)} bad links (e.g. {bad[:2]}), {dup} duplicates"))
        else:
            cells = {c for l in links for c in l[:2]}
            out.append(("PASS", f"infrastructure.json {key}: {len(links)} neighbour links on {len(cells)} hexes"))
    if any(not (r[3] is None or isinstance(r[3], str)) for r in doc["roads"] if len(r) > 3):
        out.append(("FAIL", "infrastructure.json roads: route name must be a string or null"))

    def check_sites(key, num_keys):
        probs = []
        for s in doc[key]:
            c = s.get("cell")
            if not isinstance(c, int) or not 0 <= c < n or (len(owner) == n and owner[c] < 0):
                probs.append(f"{s.get('id')}: cell {c!r} is not US land")
                continue
            if any(s.get(k) is not None and not isinstance(s.get(k), (int, float)) for k in num_keys):
                probs.append(f"{s.get('id')}: non-numeric value")
            cx, cy = grid.center(*grid.col_row(c))
            if not all(isinstance(s.get(k), (int, float)) for k in ("x", "y")) or \
                    math.dist((cx, cy), (s["x"], s["y"])) > (SITE_RINGS + 1) * world["grid"]["radius"] * 2:
                probs.append(f"{s.get('id')}: x/y far from its cell")
            if s.get("county") is not None and county_ids and s["county"] not in county_ids:
                probs.append(f"{s.get('id')}: unknown county {s['county']}")
            if s.get("cbsa") is not None and city_ids is not None and s["cbsa"] not in city_ids:
                probs.append(f"{s.get('id')}: unknown cbsa {s['cbsa']}")
        ids = [s.get("id") for s in doc[key]]
        if len(ids) != len(set(ids)):
            probs.append("duplicate ids")
        return probs

    for key, nums in (("ports", ("tons", "domestic", "foreign", "imports", "exports", "rank")),
                      ("airports", ("enplanements", "enplanements_prev", "cargo_lbs"))):
        probs = check_sites(key, nums)
        if probs:
            out.append(("FAIL", f"infrastructure.json {key}: {len(probs)} problems, e.g. {probs[:3]}"))
        else:
            metro = sum(1 for s in doc[key] if s.get("cbsa"))
            out.append(("PASS", f"infrastructure.json {key}: {len(doc[key])} sites, {metro} in a mapped metro"))
    hubs = Counter(a.get("hub") for a in doc["airports"])
    out.append(("NOTE", "infrastructure.json airports by hub: " + ", ".join(f"{k or 'cargo-only'} {v}" for k, v in
                                                                         sorted(hubs.items(), key=lambda kv: str(kv[0])))))
    size = path.stat().st_size
    if size > 300_000:
        out.append(("WARN", f"infrastructure.json is {size / 1e3:.0f} kB (eager files should stay under ~300 kB)"))
    return out
