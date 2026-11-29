"""Just enough TIFF to read one overview of a tiled, deflate-compressed 8-bit Cloud-Optimized GeoTIFF.

A COG stores its full-resolution image and a chain of overviews (each half the size), every one split into
tiles whose byte offsets sit in the header. Reading a small overview therefore needs only the header and a
few byte ranges, which keeps a continent-wide 10 m raster down to kilobytes, with the standard library.
"""

from __future__ import annotations

import struct
import zlib
from dataclasses import dataclass

_TYPES = {1: "B", 2: "s", 3: "H", 4: "I", 12: "d", 16: "Q"}
_SIZES = {"B": 1, "s": 1, "H": 2, "I": 4, "d": 8, "Q": 8}


@dataclass
class Ifd:
    width: int
    height: int
    tile_w: int
    tile_h: int
    compression: int
    predictor: int
    offsets: list[int]
    counts: list[int]

    @property
    def tiles_across(self) -> int:
        return -(-self.width // self.tile_w)

    @property
    def tiles_down(self) -> int:
        return -(-self.height // self.tile_h)


def read_ifds(head: bytes) -> list[Ifd]:
    """All image directories whose tag data lies inside `head` (the first bytes of the file)."""
    bo = {b"II": "<", b"MM": ">"}.get(head[:2])
    if bo is None or struct.unpack(bo + "H", head[2:4])[0] != 42:
        raise ValueError("not a classic TIFF")
    off = struct.unpack(bo + "I", head[4:8])[0]
    out = []
    while off and off + 2 <= len(head):
        (n,) = struct.unpack_from(bo + "H", head, off)
        tags = {}
        for k in range(n):
            tag, typ, cnt, val = struct.unpack_from(bo + "HHI4s", head, off + 2 + 12 * k)
            fmt = _TYPES.get(typ)
            if fmt is None:
                continue
            size = _SIZES[fmt] * cnt
            if size <= 4:
                data = val[:size]
            else:
                (ptr,) = struct.unpack(bo + "I", val)
                if ptr + size > len(head):
                    raise ValueError(f"tag {tag} data at {ptr} lies beyond the {len(head)}-byte header")
                data = head[ptr : ptr + size]
            tags[tag] = list(struct.unpack(bo + fmt * cnt, data)) if fmt != "s" else data
        (off,) = struct.unpack_from(bo + "I", head, off + 2 + 12 * n)
        if 322 not in tags:  # strips, not tiles: not a COG level
            continue
        out.append(Ifd(
            width=tags[256][0], height=tags[257][0], tile_w=tags[322][0], tile_h=tags[323][0],
            compression=tags.get(259, [1])[0], predictor=tags.get(317, [1])[0],
            offsets=tags[324], counts=tags[325],
        ))
    return out


def decode_tile(raw: bytes, ifd: Ifd) -> bytes:
    """One tile's 8-bit pixels, row-major, tile_w × tile_h (edge tiles are padded)."""
    if ifd.compression == 8 or ifd.compression == 32946:
        px = zlib.decompress(raw)
    elif ifd.compression == 1:
        px = raw
    else:
        raise ValueError(f"TIFF compression {ifd.compression} is not supported")
    if ifd.predictor != 1:
        raise ValueError(f"TIFF predictor {ifd.predictor} is not supported")
    return px
