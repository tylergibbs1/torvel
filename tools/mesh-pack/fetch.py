"""Downloads the source of the 3D view's mesh pack: the NVIDIA SimReady assets convert.py reads.

Usage: python3 -I tools/mesh-pack/fetch.py <new-empty-dir>

Fetches each asset's USD layers, textures and licence at the pinned dataset revision, checks every
file against the dataset's sha256, and writes <dir>/manifest.json (revision, path, size, sha256).
Keep <dir> outside the repo: the files are data for convert.py, nothing in them is run.
"""

import hashlib
import json
import os
import re
import sys
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

REPO = "nvidia/simready-assets"
API = f"https://huggingface.co/api/datasets/{REPO}"
UA = {"User-Agent": "mesh-pack-fetch/1.0"}
REVISION = "f62cf2a912bab5c01111dc44f18edb72e889340f"
ASSETS = [
    "warehouse_klt_small_a01",
    "box_cardboard_a01",
    "pallet_block_a01",
    "vehicle_forklift_orange_a01",
]
SKIP = re.compile(r"/(\.thumbs|source_assets)/|/payloads/(MuJoCo|Newton|PhysX|Physics)/|instances_\w+\.usda$")


def get_json(url):
    out = []
    while url:
        r = urllib.request.urlopen(urllib.request.Request(url, headers=UA))
        body = json.load(r)
        if not isinstance(body, list):
            return body
        out += body
        m = re.search(r'<([^>]+)>;\s*rel="next"', r.headers.get("Link") or "")
        url = m.group(1) if m else None
    return out


def wanted(e):
    p = e["path"]
    if e["type"] != "file":
        return False
    if "/.metadata/" in p:
        return p.endswith("/LICENSE.txt")
    return not SKIP.search(p)


def main():
    if len(sys.argv) != 2:
        raise SystemExit(__doc__)
    dest = sys.argv[1]
    rev = REVISION
    files = []
    for a in ASSETS:
        tree = get_json(f"{API}/tree/{rev}/{urllib.parse.quote(a)}?recursive=true")
        files += [e for e in tree if wanted(e)]

    def fetch(e):
        path = os.path.join(dest, e["path"])
        os.makedirs(os.path.dirname(path), exist_ok=True)
        url = f"https://huggingface.co/datasets/{REPO}/resolve/{rev}/{urllib.parse.quote(e['path'])}"
        h = hashlib.sha256()
        with urllib.request.urlopen(urllib.request.Request(url, headers=UA)) as r, open(path, "wb") as f:
            while chunk := r.read(1 << 20):
                h.update(chunk)
                f.write(chunk)
        lfs = (e.get("lfs") or {}).get("oid")
        if lfs and lfs != h.hexdigest():
            raise RuntimeError(f"sha256 mismatch: {e['path']}")
        return {"path": e["path"], "size": os.path.getsize(path), "sha256": h.hexdigest()}

    with ThreadPoolExecutor(8) as ex:
        got = list(ex.map(fetch, files))
    json.dump({"repo": REPO, "revision": rev, "files": got}, open(os.path.join(dest, "manifest.json"), "w"), indent=1)
    print(rev, len(got), "files", round(sum(f["size"] for f in got) / 1e6, 1), "MB")


main()
