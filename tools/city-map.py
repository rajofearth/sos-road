"""Pack a small local OpenFreeMap extract. Install pmtiles 3.8 or later with pip.
Usage: python tools/city-map.py --cache /path/to/cache
Coverage is a box around Chhatrapati Sambhajinagar, not all of Maharashtra.
"""
import argparse
import concurrent.futures
import gzip
import json
import math
import subprocess
from pathlib import Path
from pmtiles.tile import Compression, TileType, zxy_to_tileid
from pmtiles.writer import write

OUT = Path("mobile/app/src/main/assets")
W, S, E, N = 75.145, 19.701, 75.535, 20.051


def tile_xy(lon, lat, z):
    n = 2 ** z
    return int((lon + 180) / 360 * n), int((1 - math.asinh(math.tan(math.radians(lat))) / math.pi) / 2 * n)


def tiles():
    for z in range(8, 15):
        left, top = tile_xy(W, N, z)
        right, bottom = tile_xy(E, S, z)
        for x in range(left, right + 1):
            for y in range(top, bottom + 1):
                yield zxy_to_tileid(z, x, y), z, x, y


def fetch(url, dest):
    if not dest.is_file():
        dest.parent.mkdir(parents=True, exist_ok=True)
        raw = subprocess.check_output(["curl", "--retry", "3", "-fsSL", "--max-time", "22", url])
        if raw.startswith(b'\x1f\x8b'):
            raw = gzip.decompress(raw)
        if not raw or raw.startswith((b'<', b'{')):
            raise ValueError("No vector data for " + url)
        dest.write_bytes(raw)
    return dest


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--cache", type=Path, required=True)
    args = parser.parse_args()
    meta = json.loads(subprocess.check_output(["curl", "-fsSL", "--retry", "3", "https://tiles.openfreemap.org/planet"]))
    template = meta["tiles"][0]
    folder = args.cache / template.split("/")[-4]
    OUT.mkdir(parents=True, exist_ok=True)

    def download(tile):
        key, z, x, y = tile
        url = template.replace("{z}", str(z)).replace("{x}", str(x)).replace("{y}", str(y))
        return key, fetch(url, folder / f"{z}-{x}-{y}.pbf")

    with concurrent.futures.ThreadPoolExecutor(4) as pool:
        files = list(pool.map(download, sorted(tiles())))
    archive = OUT / "city.pmtiles"
    with write(str(archive)) as pack:
        for key, path in files:
            pack.write_tile(key, gzip.compress(path.read_bytes(), compresslevel=9, mtime=0))
        pack.finalize(dict(tile_type=TileType.MVT, tile_compression=Compression.GZIP,
                           center_zoom=13, min_lon_e7=int(W*1e7), max_lon_e7=int(E*1e7),
                           min_lat_e7=int(S*1e7), max_lat_e7=int(N*1e7)),
                      dict(name="Chhatrapati Sambhajinagar", source=template,
                           attribution="OpenFreeMap © OpenMapTiles © OpenStreetMap contributors",
                           vector_layers=meta["vector_layers"]))
    print(template, len(files), archive.stat().st_size, flush=True)
    for name in ["Regular", "Bold"]:
        for low in (0, 256, 512, 2304, 8192):
            glyphs = f"{low}-{low+255}.pbf"
            url = f"https://tiles.openfreemap.org/fonts/Noto%20Sans%20{name}/{glyphs}"
            fetch(url, OUT / "glyphs" / name / glyphs)


if __name__ == "__main__":
    main()
