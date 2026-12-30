"""Turn two pinned archives into separate values and answer keys. No workbook execution."""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import math
from pathlib import Path
import re
import tarfile
from urllib.request import urlopen
import zipfile
from xml.etree import ElementTree as ET

HERE = Path(__file__).resolve().parent
SOURCES = {
    "euses.zip": (
        "https://codeload.github.com/popular-parallel-programming/funcalc-euses/zip/307f9a00a419049aa2502d9832d717c04ffa0c1d",
        "1f2adcc73fb6ebf1fbea59dd6becc7567e8a5592cb0102d56a462eec035e2ea5",
    ),
    "verified.tar.gz": (
        "https://raw.githubusercontent.com/RUCKBReasoning/SpreadsheetBench/49b73a94775fb489063f60ca1865e3a650079a79/data/spreadsheetbench_verified_400.tar.gz",
        "10ef893dd29cb13ab97143ea787e68cdc9574a13873ab9a54e50b31dc03fc949",
    ),
}
SS = "{urn:schemas-microsoft-com:office:spreadsheet}"


def archive(path: Path):
    url, digest = SOURCES[path.name]
    if not path.exists():
        path.parent.mkdir(parents=True, exist_ok=True)
        with urlopen(url, timeout=120) as src:
            data = src.read(30_000_000)
        if hashlib.sha256(data).hexdigest() != digest:
            raise ValueError(f"Unexpected archive digest for {url}")
        path.write_bytes(data)
    if hashlib.sha256(path.read_bytes()).hexdigest() != digest:
        raise ValueError(f"Archive checksum mismatch at {path}")
    return path


def split(name):
    return "dev" if hashlib.sha256(name.encode()).digest()[0] < 128 else "test"


def number(s):
    try:
        value = float(s)
        return value if math.isfinite(value) else None
    except (TypeError, ValueError):
        return None


def sheet_cells_xml(ws):
    table = ws.find(SS + "Table")
    if table is None:
        return
    r = 0
    for row in table.findall(SS + "Row"):
        r = int(row.get(SS + "Index", r + 1))
        c = 0
        for cell in row.findall(SS + "Cell"):
            c = int(cell.get(SS + "Index", c + 1))
            data = cell.find(SS + "Data")
            value = None
            if data is not None:
                typ = data.get(SS + "Type")
                if typ == "Number":
                    value = number(data.text)
                elif typ == "String":
                    value = "".join(data.itertext())
            yield r, c, value, cell.get(SS + "Formula")
            c += int(cell.get(SS + "MergeAcross", "0"))


def euses(path):
    with zipfile.ZipFile(path) as z:
        for item in sorted(z.namelist()):
            if item.lower().endswith(".xml"):
                name = item.split("/")[-1]
                tree = ET.fromstring(z.read(item))
                for i, ws in enumerate(tree.findall(SS + "Worksheet"), 1):
                    yield "euses", name, i, sheet_cells_xml(ws)


def col_number(name):
    col = 0
    for ch in name:
        col = col * 26 + ord(ch) - 64
    return col


def text_runs(parent):
    return "".join(t.text or "" for t in parent.findall(".//{*}t"))


def sheet_cells_xlsx(data, strings):
    from openpyxl.formula.translate import Translator, TranslatorError
    shared = {}
    for _, node in ET.iterparse(io.BytesIO(data)):
        if not node.tag.endswith("}c"):
            continue
        m = re.fullmatch(r"([A-Z]+)(\d+)", node.get("r", ""))
        if not m:
            continue
        c, r = col_number(m[1]), int(m[2])
        f = node.find("{*}f")
        value = node.findtext("{*}v")
        typ = node.get("t", "n")
        if typ == "n":
            value = number(value)
        elif typ == "s" and value is not None:
            value = strings[int(value)]
        elif typ == "inlineStr":
            value = text_runs(node)
        elif typ != "str":
            value = None
        formula = None
        if f is not None:
            formula = f.text or "<unexpanded>"
            if f.get("t") == "shared":
                token = f.get("si")
                if f.text:
                    shared[token] = (node.get("r"), "=" + f.text)
                elif token in shared:
                    origin, expr = shared[token]
                    try:
                        formula = Translator(expr, origin=origin).translate_formula(node.get("r"))
                    except (TranslatorError, ValueError, IndexError):
                        pass
        yield r, c, value, formula
        node.clear()


def verified(path):
    with tarfile.open(path) as files:
        for f in sorted(files.getmembers(), key=lambda f: f.name):
            if not re.search(r"(?:_|/)(init|initial)\.xlsx$", f.name):
                continue
            name = f.name.split("/")[-2]
            with zipfile.ZipFile(io.BytesIO(files.extractfile(f).read())) as z:
                strings = []
                if "xl/sharedStrings.xml" in z.namelist():
                    strings = [text_runs(si) for si in ET.fromstring(z.read("xl/sharedStrings.xml"))]
                for p in sorted(z.namelist()):
                    m = re.fullmatch(r"xl/worksheets/sheet(\d+)\.xml", p)
                    if m:
                        yield "verified", name, int(m[1]), sheet_cells_xlsx(z.read(p), strings)


def ingest(source_dir: Path, target_dir: Path):
    from itertools import chain
    handles = {}
    target_dir.mkdir(exist_ok=True, parents=True)
    try:
        for mode in ("dev", "test"):
            for kind in ("values", "answers"):
                handles[mode, kind] = (target_dir / f"{mode}.{kind}.jsonl").open("w", encoding="utf8")
        rows = chain(euses(archive(source_dir / "euses.zip")), verified(archive(source_dir / "verified.tar.gz")))
        book_ids = set()
        idx = 0
        for corpus, book, sheet, cells in rows:
            idx += 1
            book_ids.add((corpus, book))
            mode = split(book)
            values, formulas, uncached, nonnumeric = {}, {}, 0, 0
            h = w = 0
            for r, c, value, formula in cells:
                if formula is not None:
                    if isinstance(value, (int, float)):
                        formulas[f"{r},{c}"] = formula
                    elif value is None:
                        uncached += 1
                    else:
                        nonnumeric += 1
                if value is not None and value != "":
                    h, w = max(h, r), max(w, c)
                    values[r, c] = value
            reason = None
            if not w or not h:
                reason = "empty"
            elif w > 256 or h > 5000 or h * w > 150_000:
                reason = "size"
            grid = [] if reason else [[values.get((r + 1, c + 1)) for c in range(w)] for r in range(h)]
            source = dict(id=idx, grid=grid)
            key = dict(id=idx, corpus=corpus, book=book, sheet=sheet, width=w, height=h, reason=reason,
                       formulas=formulas, uncached_or_error=uncached, nonnumeric=nonnumeric)
            for kind, record in (("values", source), ("answers", key)):
                print(json.dumps(record, separators=(",", ":"), allow_nan=False), file=handles[mode, kind])
        print(f"{len(book_ids)} workbooks, {idx} sheets. Values and keys in {target_dir}")
        assert len(book_ids) == 422
    finally:
        for f in handles.values():
            f.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=HERE / "data")
    parser.add_argument("--output", type=Path, default=HERE / "data")
    args = parser.parse_args()
    ingest(args.source, args.output)
