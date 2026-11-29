"""ESA WorldCover 2021 land cover, read from a low-resolution overview of each 3° tile."""

from __future__ import annotations

import math

from ..core.country import BBOX
from ..core.source import Source, SourceInfo
from ..core.tiff import decode_tile, read_ifds

VERSION, YEAR = "v200", 2021
BASE = f"https://s3.eu-central-1.amazonaws.com/esa-worldcover/{VERSION}/{YEAR}/map"  # path-style S3
HEAD_BYTES = 1 << 17  # every tile's header (all IFDs and their offset tables) fits in the first 128 KB
TARGET_PX = 562  # overview width per 3° tile: 36000 / 64 → ~0.0053° (≈ 590 m N-S, 370 m E-W at 51°N)

# WorldCover class → one character, so each raster row is stored as a short string.
LEGEND = {0: ".", 10: "t", 20: "s", 30: "g", 40: "c", 50: "u", 60: "b", 70: "i", 80: "w", 90: "v", 95: "m", 100: "l"}
CLASSES = {
    10: "Tree cover", 20: "Shrubland", 30: "Grassland", 40: "Cropland", 50: "Built-up", 60: "Bare / sparse vegetation",
    70: "Snow and ice", 80: "Permanent water bodies", 90: "Herbaceous wetland", 95: "Mangroves", 100: "Moss and lichen",
}


def tile_names() -> list[tuple[str, int, int]]:
    """(name, lat_south, lon_west) of every 3° tile overlapping the map window."""
    lon0, lat0, lon1, lat1 = BBOX
    out = []
    for lat in range(3 * math.floor(lat0 / 3), math.ceil(lat1), 3):
        for lon in range(3 * math.floor(lon0 / 3), math.ceil(lon1), 3):
            ns, ew = ("N" if lat >= 0 else "S"), ("E" if lon >= 0 else "W")
            out.append((f"{ns}{abs(lat):02d}{ew}{abs(lon):03d}", lat, lon))
    return out


def _url(name: str) -> str:
    return f"{BASE}/ESA_WorldCover_10m_{YEAR}_{VERSION}_{name}_Map.tif"


def _level(ifds):
    return min(ifds, key=lambda d: abs(d.width - TARGET_PX))


class WorldCover(Source):
    info = SourceInfo(
        id="worldcover",
        title=f"ESA WorldCover {YEAR} ({VERSION})",
        publisher="European Space Agency (ESA) WorldCover consortium",
        homepage="https://esa-worldcover.org/",
        license="CC BY 4.0. © ESA WorldCover project 2021 / Contains modified Copernicus Sentinel data (2021) "
        "processed by ESA WorldCover consortium",
        description=f"Global 10 m land cover from Sentinel-1 and -2 ({YEAR}). The map reads the 1:64 overview stored "
        "inside each 3° Cloud-Optimized GeoTIFF (~590 × 370 m pixels, each pixel one sampled 10 m class), so each "
        "hex's biome and land-cover shares come from a few hundred points.",
        used_for=["Hex land cover (biomes)", "Forest / cropland / built-up shares"],
    )

    def fetch(self, force=False):
        for name, _, _ in tile_names():
            try:
                head = self.download(_url(name), f"{name}_head.bin", force=force,
                                     headers={"Range": f"bytes=0-{HEAD_BYTES - 1}"}, expect_binary=True)
            except Exception as exc:  # open sea: the tile does not exist (S3 answers 403/404)
                if "403" in str(exc) or "404" in str(exc):
                    print(f"    {name}: no tile (sea)")
                    continue
                raise
            ifd = _level(read_ifds(head.read_bytes()))
            for k, (off, cnt) in enumerate(zip(ifd.offsets, ifd.counts)):
                if off + cnt <= HEAD_BYTES:
                    continue  # already inside the header range
                self.download(_url(name), f"{name}_w{ifd.width}_t{k}.bin", force=force,
                              headers={"Range": f"bytes={off}-{off + cnt - 1}"}, expect_binary=True)

    def process(self):
        tiles, files = [], []
        for name, lat, lon in tile_names():
            head_path = self.raw_dir / f"{name}_head.bin"
            if not head_path.exists():
                continue
            head = head_path.read_bytes()
            files.append(head_path.name)
            ifd = _level(read_ifds(head))
            w, h = ifd.width, ifd.height
            grid = bytearray(w * h)
            for k, (off, cnt) in enumerate(zip(ifd.offsets, ifd.counts)):
                if off + cnt <= len(head):
                    raw = head[off : off + cnt]
                else:
                    p = self.raw_dir / f"{name}_w{w}_t{k}.bin"
                    raw = p.read_bytes()
                    files.append(p.name)
                px = decode_tile(raw, ifd)
                tx, ty = k % ifd.tiles_across, k // ifd.tiles_across
                for r in range(ifd.tile_h):
                    y = ty * ifd.tile_h + r
                    if y >= h:
                        break
                    x0 = tx * ifd.tile_w
                    n = min(ifd.tile_w, w - x0)
                    grid[y * w + x0 : y * w + x0 + n] = px[r * ifd.tile_w : r * ifd.tile_w + n]
            rows = ["".join(LEGEND.get(v, ".") for v in grid[y * w : (y + 1) * w]) for y in range(h)]
            # Tile covers [lon, lon+3] × [lat, lat+3]; row 0 is the north edge.
            tiles.append({"name": name, "lon0": lon, "lat1": lat + 3, "dlon": 3 / w, "dlat": 3 / h, "rows": rows})
        print(f"    {len(tiles)} tiles, {sum(len(t['rows']) * len(t['rows'][0]) for t in tiles) / 1e6:.1f} M pixels")
        return {
            "vintage": f"ESA WorldCover {YEAR} {VERSION}, 1:64 overview",
            "_files": files,
            "legend": {ch: code for code, ch in LEGEND.items()},
            "classes": CLASSES,
            "tiles": tiles,
        }
