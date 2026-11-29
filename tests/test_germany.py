"""Tests for the German pipeline: the COG reader, the Eurostat decoder, the city rule and the built data."""

import json
import struct
import unittest
import zlib
from pathlib import Path

from pipeline.build.cities import city_kreise, short_name
from pipeline.build.citizens import largest_remainder
from pipeline.build.lenses import percentile_domain
from pipeline.core.tiff import decode_tile, read_ifds
from pipeline.sources.eurostat import decode
from pipeline.sources.worldcover import tile_names

WEB = Path(__file__).resolve().parents[1] / "web" / "data"


def tiny_cog(width=4, height=3, tile=2, pixels=None):
    """A little-endian tiled TIFF with one deflate-compressed 8-bit image."""
    pixels = pixels or bytes(range(width * height))
    across, down = -(-width // tile), -(-height // tile)
    tiles = []
    for ty in range(down):
        for tx in range(across):
            buf = bytearray(tile * tile)
            for r in range(tile):
                for c in range(tile):
                    x, y = tx * tile + c, ty * tile + r
                    if x < width and y < height:
                        buf[r * tile + c] = pixels[y * width + x]
            tiles.append(zlib.compress(bytes(buf)))
    n = len(tiles)
    entries = [(256, 3, 1, width), (257, 3, 1, height), (258, 3, 1, 8), (259, 3, 1, 8), (322, 3, 1, tile),
               (323, 3, 1, tile)]
    ifd_off = 8
    ifd_size = 2 + 12 * (len(entries) + 2) + 4
    arrays_off = ifd_off + ifd_size
    data_off = arrays_off + 8 * n
    offsets, pos = [], data_off
    for t in tiles:
        offsets.append(pos)
        pos += len(t)
    entries += [(324, 4, n, arrays_off), (325, 4, n, arrays_off + 4 * n)]
    out = bytearray(b"II" + struct.pack("<HI", 42, ifd_off))
    out += struct.pack("<H", len(entries))
    for tag, typ, cnt, val in sorted(entries):
        out += struct.pack("<HHI", tag, typ, cnt) + (struct.pack("<HH", val, 0) if typ == 3 else struct.pack("<I", val))
    out += struct.pack("<I", 0)
    out += struct.pack(f"<{n}I", *offsets) + struct.pack(f"<{n}I", *[len(t) for t in tiles])
    for t in tiles:
        out += t
    return bytes(out), pixels


class TiffTest(unittest.TestCase):
    def test_reads_tiles_back(self):
        data, pixels = tiny_cog()
        (ifd,) = read_ifds(data)
        self.assertEqual((ifd.width, ifd.height, ifd.tiles_across, ifd.tiles_down), (4, 3, 2, 2))
        got = bytearray(12)
        for k, (off, cnt) in enumerate(zip(ifd.offsets, ifd.counts)):
            px = decode_tile(data[off:off + cnt], ifd)
            tx, ty = k % 2, k // 2
            for r in range(2):
                for c in range(2):
                    x, y = tx * 2 + c, ty * 2 + r
                    if x < 4 and y < 3:
                        got[y * 4 + x] = px[r * 2 + c]
        self.assertEqual(bytes(got), pixels)

    def test_rejects_non_tiff(self):
        with self.assertRaises(ValueError):
            read_ifds(b"not a tiff at all")


class EurostatDecodeTest(unittest.TestCase):
    DOC = {
        "id": ["freq", "nace_r2", "geo", "time"], "size": [1, 2, 3, 2],
        "dimension": {
            "freq": {"category": {"index": {"A": 0}}},
            "nace_r2": {"category": {"index": {"A": 0, "C": 1}}},
            "geo": {"category": {"index": {"DE": 0, "DE212": 1, "FR": 2}}},
            "time": {"category": {"index": {"2022": 0, "2023": 1}}},
        },
        # flat index = ((nace * 3) + geo) * 2 + time
        "value": {"0": 1.0, "3": 2.5, "9": 9.0, "11": 4.0, "5": 7.0},  # 11 and 5 are FR
    }

    def test_slices_and_country_filter(self):
        out = decode(self.DOC)
        self.assertEqual(out["A"]["DE"], {"2022": 1.0})
        self.assertEqual(out["A"]["DE212"], {"2023": 2.5})
        self.assertNotIn("FR", out["A"])  # only the country's regions are kept
        self.assertEqual(out["C"]["DE212"], {"2023": 9.0})
        self.assertNotIn("FR", out["C"])


class CityRuleTest(unittest.TestCase):
    def test_city_kreise(self):
        counties = [
            {"id": "DE212", "name": "München, Kreisfreie Stadt"},
            {"id": "DE21H", "name": "München, Landkreis"},
            {"id": "DE111", "name": "Stuttgart, Stadtkreis"},
            {"id": "DE300", "name": "Berlin"},
            {"id": "DE929", "name": "Region Hannover"},
            {"id": "DE113", "name": "Esslingen"},
        ]
        got = city_kreise(counties)
        self.assertEqual(set(got), {"DE212", "DE111", "DE300", "DE929"})
        self.assertEqual(got["DE929"][0], "Hannover")

    def test_short_names(self):
        self.assertEqual(short_name("Frankfurt am Main"), "Frankfurt")
        self.assertEqual(short_name("Frankfurt (Oder)"), "Frankfurt (Oder)")
        self.assertEqual(short_name("Halle (Saale)"), "Halle")
        self.assertEqual(short_name("Mülheim an der Ruhr"), "Mülheim")
        self.assertEqual(short_name("Freiburg im Breisgau"), "Freiburg")
        self.assertEqual(short_name("Köln"), "Köln")


class HelpersTest(unittest.TestCase):
    def test_largest_remainder_sums_exactly(self):
        figs = largest_remainder({"a": 1, "b": 1, "c": 1}, 10)
        self.assertEqual(sum(figs.values()), 10)
        self.assertEqual(largest_remainder({"a": 0, "b": 0}, 5), {"a": 0, "b": 0})

    def test_percentile_domain(self):
        self.assertIsNone(percentile_domain([None, None], False))
        lo, hi = percentile_domain(list(range(1, 101)), False)
        self.assertLess(lo, hi)

    def test_worldcover_tiles_cover_germany(self):
        names = {n for n, _, _ in tile_names()}
        self.assertTrue({"N51E009", "N48E012", "N54E009"} <= names)


@unittest.skipUnless((WEB / "cities.json").exists(), "web/data not built")
class BuiltDataTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.cities = json.loads((WEB / "cities.json").read_text())
        cls.nation = json.loads((WEB / "nation.json").read_text())
        cls.states = json.loads((WEB / "states.json").read_text())
        cls.world = json.loads((WEB / "world.json").read_text())

    def test_sizes(self):
        self.assertEqual(len(self.states), 16)
        self.assertEqual(len(self.world["counties"]), 401)
        self.assertGreaterEqual(len(self.cities), 100)
        self.assertEqual(self.cities[0]["name"], "Berlin")
        self.assertTrue(self.cities[0]["capital"])

    def test_national_totals_are_plausible(self):
        n = self.nation["nation"]
        self.assertTrue(80e6 < n["population"] < 87e6)
        self.assertTrue(3e12 < n["gdp"] < 6e12)
        self.assertTrue(40e6 < n["employed"] < 50e6)
        self.assertEqual(self.nation["currency"], "EUR")

    def test_states_add_up_to_the_nation(self):
        pop = sum(s["population"] for s in self.states)
        self.assertAlmostEqual(pop / self.nation["nation"]["population"], 1, delta=0.001)

    def test_jobs_partition(self):
        for c in self.cities[:20]:
            if all(v is not None for v in c["jobs"].values()) and c["employed"]:
                self.assertAlmostEqual(sum(c["jobs"].values()) / c["employed"], 1, delta=0.02, msg=c["name"])

    def test_no_dollar_fields_have_values(self):
        for c in self.cities:
            self.assertIsNone(c["median_income"])
            self.assertIsNone(c["unemployment"])  # only published for NUTS 2 regions
        self.assertTrue(all(y["unit"] != "usd" for y in self.nation["yields"]))

    def test_banner_cells_on_home_land(self):
        owner = self.world["owner"]
        for c in self.cities:
            self.assertGreaterEqual(owner[c["cell"]], 0, c["name"])
        cells = [c["cell"] for c in self.cities]
        self.assertEqual(len(cells), len(set(cells)))


if __name__ == "__main__":
    unittest.main()
