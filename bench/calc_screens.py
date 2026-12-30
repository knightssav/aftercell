"""Independent screenshot challenge. Generate new tables, let Calc lay them out, rasterize the print areas."""
from __future__ import annotations
from pathlib import Path
import argparse
import json
import os
import subprocess
import random
from tempfile import TemporaryDirectory

from openpyxl import Workbook
from openpyxl.styles import Alignment, Border, PatternFill, Font, Side
from openpyxl.utils import get_column_letter
from openpyxl.worksheet.page import PageMargins
import fitz

ROOT = Path(__file__).resolve().parent.parent
CASES = [
    ("Liberation Sans", 10, 1.25, False, False, False),
    ("Liberation Serif", 11, 1.5, False, True, True),
    ("DejaVu Sans", 12, 2, True, True, False),
    ("Open Sans", 10, 1.25, True, False, False),
    ("Liberation Mono", 11, 2, True, True, True),
    ("Liberation Sans", 9, 1, False, True, True),
    ("DejaVu Serif", 14, 2, False, False, True),
    ("Noto Sans", 12, 1.75, True, False, True),
]


# Fixed, separate font / number challenge. No new problem types are implied.
FRESH = [
    ("Open Sans", 9, 1, True, False, True),
    ("Liberation Sans", 10, 1.5, False, True, False),
    ("Liberation Sans", 9, 1, True, False, False),
    ("Noto Serif", 11, 1.5, False, True, False),
    ("Liberation Mono", 13, 1, False, False, True),
    ("Bitstream Charter", 10, 1.25, True, False, False),
    ("DejaVu Sans Mono", 12, 1.75, False, True, True),
    ("Noto Sans", 10, 1, True, True, True),
    ("DejaVu Sans", 11, 1, True, True, False),
    ("Liberation Serif", 9, 1.75, False, False, True),
    ("DejaVu Serif", 9, 1, False, False, False),
    ("Open Sans", 14, 2, False, True, True),
]


def build(dest, params, seed):
    font, size, _, dark, border, irregular = params
    rng = random.Random(seed)
    wb = Workbook()
    s = wb.active
    labels = ["Maple", "Birch", "Ash", "Alder", "Cedar", "Elm", "Oak", "Pine", "Laurel"]
    rng.shuffle(labels)
    grid = [["Material", "Count", "Unit cost", "Gross", "Rebate", "Net cost"]]
    for index, label in enumerate(labels):
        units = rng.randint(2, 90)
        unit_cost = rng.randint(6, 560) + rng.randint(0, 99) / 100
        gross = units * unit_cost
        rebate = rng.choice([5, 10, 12, 15, 20])
        grid.append([label, str(units), f"$ {unit_cost:,.2f}".replace(" ", ""), f"$ {gross:,.2f}".replace(" ", ""),
                     str(rebate) + "%", f"$ {gross * (1 - rebate / 100):,.2f}".replace(" ", "")])
        if irregular and index == 2:
            grid[-1][4] = ""
            grid[-1][5] = grid[-1][3]
    for r, row in enumerate(grid, 1):
        s.row_dimensions[r].height = size * (2.35 if irregular and r % 3 == 1 else 1.9)
        for c, text in enumerate(row, 1):
            cell = s.cell(r, c)
            cell.value = text
            cell.font = Font(name=font, size=size, bold=(r == 1), color="FFFFFF" if dark and r == 1 else "19222B")
            cell.fill = PatternFill("solid", fgColor=("234448" if dark else "E1E8F0") if r == 1
                                    else "F2F5F9" if irregular and r % 2 == 1 else "FFFFFF")
            cell.alignment = Alignment(horizontal="left" if c == 1 or (irregular and r == 1) else "right",
                                       indent=1, vertical="center")
            if border:
                edge = Side(style="thin", color="C5CCD5")
                cell.border = Border(left=edge, right=edge, top=edge, bottom=edge)
    for c, width in enumerate([16, 12, 16, 19, 14, 19], 1):
        s.column_dimensions[get_column_letter(c)].width = width * max(1.0, size / 11)
    s.page_setup.orientation = "landscape"
    s.page_setup.paperSize = s.PAPERSIZE_A3
    s.page_margins = PageMargins(left=0, right=0, top=0, bottom=0, header=0, footer=0)
    s.print_area = s.dimensions
    wb.save(dest)
    return grid


def render(out, seed, cases):
    out.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory() as scratch:
        path = Path(scratch)
        inputs = [path / f"calc-{i:02}.xlsx" for i in range(len(cases))]
        answers = [build(p, params, seed + i) for i, (p, params) in enumerate(zip(inputs, cases))]
        env = {**os.environ, "XDG_CACHE_HOME": str(path / "cache")}
        subprocess.run(["soffice", "-env:UserInstallation=" + (path / "profile").as_uri(), "--headless",
                        "--convert-to", 'pdf:calc_pdf_Export:{"SinglePageSheets":{"type":"boolean","value":"true"}}',
                        "--outdir", str(path), *map(str, inputs)], check=True, env=env, timeout=360)
        for source, params, grid in zip(inputs, cases, answers):
            font, size, scale, *_ = params
            pdf = fitz.open(source.with_suffix(".pdf"))
            assert len(pdf) == 1
            image = pdf[0].get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csGRAY, alpha=False)
            image.save(out / (source.stem + ".png"))
            (out / (source.stem + ".gray")).write_bytes(image.samples)
            meta = dict(width=image.width, height=image.height, grid=grid, font=font, size=size, dpr=scale)
            (out / (source.stem + ".json")).write_text(json.dumps(meta))
            pdf.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--seed", type=int, default=None)
    parser.add_argument("--out", type=Path, default=None)
    parser.add_argument("--fresh", action="store_true")
    args = parser.parse_args()
    default = ROOT / "bench" / "data" / ("fresh" if args.fresh else "calc")
    seed = args.seed if args.seed is not None else (20261230 if args.fresh else 71)
    render(args.out or default, seed, FRESH if args.fresh else CASES)
