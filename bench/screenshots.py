"""Render original tables with Chromium. The recognizer receives pixels, never DOM text."""
import argparse
import base64
import csv
import html
import json
from pathlib import Path
import shutil

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
CASES = [
    ("box-office", "Liberation Sans", 18, 1.5, "#163237", "#fff", "#ffffff", "#d2d8db", "right"),
    ("box-office", "Liberation Sans", 14, 1, "#fff", "#222", "#fff", "#cfcfcf", "left"),
    ("box-office", "DejaVu Sans", 16, 1, "#ebeff3", "#222", "#fff", "transparent", "right"),
    ("box-office", "Open Sans", 15, 2, "#e3e8fa", "#171d37", "#f7f9fa", "#dadee1", "left"),
    ("order-book", "Liberation Sans", 16, 1.5, "#f0f0f0", "#111", "#fff", "#dedede", "left"),
    ("order-book", "DejaVu Sans Mono", 16, 1.25, "#282828", "#fff", "#fff", "transparent", "right"),
    ("order-book", "Liberation Serif", 18, 2, "#fff", "#171717", "#fff", "#ccc", "right"),
    ("one-mismatch", "Liberation Sans", 18, 1, "#ddd", "#222", "#fff", "#e6e6e6", "right"),
    ("one-mismatch", "Open Sans", 15, 1.5, "#242138", "#fff", "#fbfaff", "transparent", "left"),
]


def render(playwright, out):
    browser = playwright.chromium.launch(executable_path=shutil.which("chromium"))
    for i, (name, font, size, dpr, bg, fg, paper, border, align) in enumerate(CASES):
        with (ROOT / "examples" / (name + ".csv")).open() as f:
            data = list(csv.reader(f))
        rows = ["<tr>" + "".join("<td>" + html.escape(val) + "</td>" for val in row) + "</tr>" for row in data]
        source = f"""<!doctype html><meta charset="utf-8"><style>
        body {{ margin:0; color:#18191c; font: {size}px '{font}', sans-serif; }}
        table {{ border-collapse: collapse; background:{paper};font-variant-numeric:tabular-nums; }}
        td {{ border:1px solid {border}; min-width:4.7em; padding:.58em 1em; text-align:right; }}
        tr:first-child {{ background:{bg};color:{fg};font-weight:700 }}
        tr:first-child td {{ text-align:{align} }}
        tr:last-child {{ font-weight:700; border-top:1px solid {border} }}
        tr td:first-child {{text-align:left}}
        </style><table>{''.join(rows)}</table>"""
        page = browser.new_page(viewport={"width": 1800, "height": 900}, device_scale_factor=dpr)
        page.set_content(source)
        page.evaluate("document.fonts.ready")
        prefix = out / f"{i:02}-{name}"
        image = page.locator("table").screenshot(path=str(prefix.with_suffix(".png")))
        meta = page.evaluate("""async data=>{
          const img = new Image();img.src="data:image/png;base64,"+data;await img.decode();
          const canvas=document.createElement('canvas');const width=canvas.width=img.width,height=canvas.height=img.height;
          const ctx=canvas.getContext('2d');ctx.drawImage(img,0,0);const rgba=ctx.getImageData(0,0,width,height).data;
          let raw='';for(let k=0;k<rgba.length;k+=4)raw+=String.fromCharCode((77*rgba[k]+150*rgba[k+1]+29*rgba[k+2])>>8);
          return {width,height,bytes:btoa(raw)};
        }""", base64.b64encode(image).decode())
        prefix.with_suffix(".gray").write_bytes(base64.b64decode(meta.pop("bytes")))
        prefix.with_suffix(".json").write_text(json.dumps(dict(**meta, grid=data, font=font, size=size, dpr=dpr)))
        page.close()
    browser.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", default=ROOT / "bench" / "data" / "images", type=Path)
    dest = parser.parse_args().out
    dest.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw:
        render(pw, dest)
    print(f"{len(CASES)} screenshots written to {dest}.")
