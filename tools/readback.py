"""Independent read-back of STL and 3MF files.

Experiment 1 step 5, test VT-05, and the experiment 5 files. Uses only the
Python standard library and shares no code with Lithophun's writers.

Usage:
  python -I tools/readback.py FILE [FILE ...] [--triangles N] [--points N] [--bodies N] [--volume]

Prints one JSON line per file and exits with status 1 if any check fails.
Expected counts apply to every file given; for 3MF they are totals over all
bodies. --volume also reports the signed volume from the file's own numbers
(AC-15); 3MF metadata entries are always reported.
"""

import json
import os
import re
import struct
import sys
import time
import xml.etree.ElementTree as ET
import zipfile

ENTRIES = ["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"]
NS_TYPES = "{http://schemas.openxmlformats.org/package/2006/content-types}"
NS_RELS = "{http://schemas.openxmlformats.org/package/2006/relationships}"
NS_CORE = "{http://schemas.microsoft.com/3dmanufacturing/core/2015/02}"
REL_TYPE = "http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"
# F-02: at most four decimals, no trailing zeros, zero written as 0, no "-0".
COORD = re.compile(r"-?(0|[1-9][0-9]*)(\.[0-9]{0,3}[1-9])?")


def read_stl(path, expect):
    problems = []
    size = os.path.getsize(path)
    with open(path, "rb") as f:
        head = f.read(84)
    count = None
    if len(head) < 84:
        problems.append("file is shorter than 84 bytes")
    else:
        count = struct.unpack("<I", head[80:84])[0]
        if head[:5].lower() == b"solid":
            problems.append('header starts with "solid"')
        if size != 84 + 50 * count:
            problems.append(f"size {size} is not 84 + 50 x {count}")
    if expect["triangles"] is not None and count != expect["triangles"]:
        problems.append(f"{count} triangles, expected {expect['triangles']}")
    result = {"format": "stl", "bytes": size, "triangles": count, "header": head[:80].decode("latin-1").rstrip(), "problems": problems}
    if expect["volume"] and not problems:
        with open(path, "rb") as f:
            f.seek(84)
            data = f.read()
        total = 0.0
        for rec in struct.iter_unpack("<12fH", data):
            total += triple(rec[3:6], rec[6:9], rec[9:12])
        result["volume"] = total / 6
    return result


def triple(a, b, c):
    """a . (b x c), in double precision."""
    return (a[0] * (b[1] * c[2] - b[2] * c[1])
            + a[1] * (b[2] * c[0] - b[0] * c[2])
            + a[2] * (b[0] * c[1] - b[1] * c[0]))


def read_3mf(path, expect):
    problems = []
    result = {"format": "3mf", "bytes": os.path.getsize(path)}
    with zipfile.ZipFile(path) as z:
        infos = z.infolist()
        names = [i.filename for i in infos]
        if names != ENTRIES:
            problems.append(f"entries {names}, expected {ENTRIES}")
        for i in infos:
            if i.date_time != (1980, 1, 1, 0, 0, 0):
                problems.append(f"{i.filename}: date {i.date_time}")
            if i.compress_type not in (zipfile.ZIP_STORED, zipfile.ZIP_DEFLATED):
                problems.append(f"{i.filename}: compression type {i.compress_type}")
            if i.extra:
                problems.append(f"{i.filename}: has {len(i.extra)} bytes of extra fields")
        result["entries"] = [
            {"name": i.filename, "method": "deflated" if i.compress_type == 8 else "stored",
             "size": i.file_size, "compressed": i.compress_size} for i in infos
        ]

        # z.read and z.open check each entry's CRC when it is read to the end.
        types = ET.fromstring(z.read("[Content_Types].xml"))
        defaults = {d.get("Extension"): d.get("ContentType") for d in types.iter(NS_TYPES + "Default")}
        if defaults.get("rels") != "application/vnd.openxmlformats-package.relationships+xml":
            problems.append("content types: rels entry missing or wrong")
        if defaults.get("model") != "application/vnd.ms-package.3dmanufacturing-3dmodel+xml":
            problems.append("content types: model entry missing or wrong")
        rels = ET.fromstring(z.read("_rels/.rels"))
        targets = [(r.get("Target"), r.get("Type")) for r in rels.iter(NS_RELS + "Relationship")]
        if ("/3D/3dmodel.model", REL_TYPE) not in targets:
            problems.append(f"relationships {targets} do not point at /3D/3dmodel.model")

        bodies = []
        items = []
        bad_coords = 0
        bad_coord_example = None
        bad_indices = 0
        unit = None
        current = None
        metadata = {}
        want_volume = expect["volume"]
        volume = 0.0
        coords = []
        with z.open("3D/3dmodel.model") as f:
            for event, el in ET.iterparse(f, events=("start", "end")):
                tag = el.tag
                if event == "start":
                    if tag == NS_CORE + "model":
                        unit = el.get("unit")
                    elif tag == NS_CORE + "object":
                        current = {"id": el.get("id"), "type": el.get("type"), "vertices": 0, "triangles": 0}
                        bodies.append(current)
                        coords = []
                    continue
                if tag == NS_CORE + "metadata":
                    metadata[el.get("name")] = el.text
                elif tag == NS_CORE + "vertex":
                    current["vertices"] += 1
                    for axis in ("x", "y", "z"):
                        text = el.get(axis)
                        if text is None or COORD.fullmatch(text) is None or text == "-0":
                            bad_coords += 1
                            if bad_coord_example is None:
                                bad_coord_example = f"{axis}={text!r}"
                    if want_volume:
                        coords.append((float(el.get("x")), float(el.get("y")), float(el.get("z"))))
                    el.clear()
                elif tag == NS_CORE + "triangle":
                    current["triangles"] += 1
                    n = current["vertices"]
                    tri = []
                    for key in ("v1", "v2", "v3"):
                        text = el.get(key)
                        if text is None or not text.isdigit() or int(text) >= n:
                            bad_indices += 1
                        else:
                            tri.append(int(text))
                    if want_volume and len(tri) == 3:
                        volume += triple(coords[tri[0]], coords[tri[1]], coords[tri[2]])
                    el.clear()
                elif tag == NS_CORE + "item":
                    items.append(el.get("objectid"))
        if unit != "millimeter":
            problems.append(f"unit {unit!r}")
        if bad_coords:
            problems.append(f"{bad_coords} coordinates break F-02, first {bad_coord_example}")
        if bad_indices:
            problems.append(f"{bad_indices} triangle indices are not points of their object")
        ids = [b["id"] for b in bodies]
        if items != ids:
            problems.append(f"build items {items} do not match objects {ids}")
        result["bodies"] = bodies
        result["metadata"] = metadata
        result["points"] = sum(b["vertices"] for b in bodies)
        result["triangles"] = sum(b["triangles"] for b in bodies)
        if want_volume:
            result["volume"] = volume / 6
    if expect["triangles"] is not None and result["triangles"] != expect["triangles"]:
        problems.append(f"{result['triangles']} triangles, expected {expect['triangles']}")
    if expect["points"] is not None and result["points"] != expect["points"]:
        problems.append(f"{result['points']} points, expected {expect['points']}")
    if expect["bodies"] is not None and len(result["bodies"]) != expect["bodies"]:
        problems.append(f"{len(result['bodies'])} bodies, expected {expect['bodies']}")
    result["problems"] = problems
    return result


def main(argv):
    files = []
    expect = {"triangles": None, "points": None, "bodies": None, "volume": False}
    i = 0
    while i < len(argv):
        arg = argv[i]
        if arg in ("--triangles", "--points", "--bodies"):
            expect[arg[2:]] = int(argv[i + 1])
            i += 2
        elif arg == "--volume":
            expect["volume"] = True
            i += 1
        else:
            files.append(arg)
            i += 1
    if not files:
        print(__doc__, file=sys.stderr)
        return 2
    failed = False
    for path in files:
        start = time.perf_counter()
        try:
            ext = os.path.splitext(path)[1].lower()
            if ext == ".stl":
                result = read_stl(path, expect)
            elif ext == ".3mf":
                result = read_3mf(path, expect)
            else:
                result = {"problems": [f"unknown extension {ext}"]}
        except Exception as error:  # report, do not hide
            result = {"problems": [f"{type(error).__name__}: {error}"]}
        result["file"] = path
        result["ok"] = not result["problems"]
        result["seconds"] = round(time.perf_counter() - start, 2)
        result["reader"] = f"Python {sys.version.split()[0]} zipfile + xml.etree"
        failed = failed or not result["ok"]
        print(json.dumps(result))
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
