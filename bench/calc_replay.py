"""Post-hoc positive case selected after the frozen test.
Compare recovered formulas with a safe numeric projection of a public order sheet.
LibreOffice only opens locally created workbooks. No source macros, formulas,
links, files or names enter the independent spreadsheet process as instructions.
"""
from collections import Counter
import json
from math import isclose
import os
from pathlib import Path
import re
import subprocess
from tempfile import TemporaryDirectory

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter as col

ROOT = Path(__file__).resolve().parent.parent
BENCH = ROOT / 'bench'
BOOK = 'notes5CMISB200SP04H2KEY.xml'
IDENT = 84


def record(kind):
    with (BENCH / 'data' / f'test.{kind}.jsonl').open() as stream:
        return next(row for row in map(json.loads, stream) if row['id'] == IDENT)


def project(text, r, c):
    # A tiny positive grammar for the public sheet's original references.
    # It cannot encode function calls, file references or executable text.
    m = re.fullmatch(r'=RC\[(-[1-5])\]([*+-])RC\[(-[1-5])\]', text)
    if not m:
        raise ValueError('Unexpected reference grammar')
    left, right = c + int(m[1]), c + int(m[3])
    assert 9 <= left < c <= 14 and 9 <= right < c
    return f'={col(left)}{r}{m[2]}{col(right)}{r}'


def recalc(path, work):
    out = work / 'calculated'
    out.mkdir()
    subprocess.run(['soffice', '-env:UserInstallation=' + (work/'profile').as_uri(),
                    '--headless', '--convert-to', 'xlsx', '--outdir', str(out), str(path)],
                   check=True, timeout=180, env={**os.environ,'XDG_CACHE_HOME':str(work/'cache')})
    return load_workbook(out / path.name, data_only=True)


def same(a,b):
    return isinstance(a,(float,int)) and isinstance(b,(float,int)) and isclose(a,b,rel_tol=1e-10, abs_tol=1e-7)


def evaluate(work):
    rebuilt = work / 'from-values.xlsx'
    subprocess.run(['node', str(BENCH/'rebuild-sheet.mjs'), str(BENCH/'data'/'test.values.jsonl'),
                    str(IDENT), str(rebuilt)], check=True, cwd=ROOT)
    grid = record('values')['grid']
    keys = record('answers')
    assert keys['book'] == BOOK and keys['sheet'] == 3
    assert len(grid) == 501 and len(grid[0]) == 14
    workbook = load_workbook(rebuilt)
    candidate = workbook['Live']
    projection = workbook.create_sheet('Reference')
    ref = keys['formulas']
    assert len(ref) == 1500
    counts = Counter()
    expected = {}
    for r in range(2,502):
        # Edit price, quantity and discount for every order. No random selection.
        price, units, discount = grid[r-1][8:11]
        values = [round(price*1.27 + .21,2), units + 1 + r % 7, round(discount + .03 + .01*(r%5),4)]
        for c,value in enumerate(values,9):
            assert not same(value,grid[r-1][c-1])
            assert candidate.cell(r,c).data_type == 'n'
            candidate.cell(r,c).value = projection.cell(r,c).value = value
            counts['edited_inputs'] += 1
        for c in range(12,15):
            assert candidate.cell(r,c).data_type == 'f'
            projection.cell(r,c).value = project(ref[f'{r},{c}'], r, c)
            counts['formula_pairs'] += 1
            expected[r,c] = grid[r-1][c-1]

    # Re-saving with openpyxl drops formula caches. Require empty caches before Calc.
    to_open = work / 'edited.xlsx'
    workbook.save(to_open)
    stripped = load_workbook(to_open, data_only=True)
    for sheet in ['Reference','Live']:
        assert all(stripped[sheet].cell(r,c).value is None for r,c in expected)
    after = recalc(to_open,work)
    failures = []
    for (r,c),old in expected.items():
        a,b = after['Live'].cell(r,c).value,after['Reference'].cell(r,c).value
        if not same(a,b):
            failures.append(f'{col(c)}{r}')
        else:
            counts['matched'] += 1
        counts['changed_reference_outputs'] += int(not same(old,b))
    for r in range(2,502):
        for c in range(9,15):
            counts['source_numbers_unchanged'] += int(same(after['Source'].cell(r,c).value,grid[r-1][c-1]))
    return {'source':BOOK,'sheet':3,'rows':500,'selection':'post-hoc positive case',
            'calc':subprocess.check_output(['soffice','--version'],text=True).strip(),
            'counts':dict(counts),'differences':failures}


if __name__ == '__main__':
    with TemporaryDirectory() as tmp:
        result = evaluate(Path(tmp))
    print(json.dumps(result,indent=2))
    dest = BENCH/'runs'/'calc-replay.json'
    dest.parent.mkdir(exist_ok=True)
    dest.write_text(json.dumps(result,indent=2)+'\n')
    if result['differences'] or result['counts']['source_numbers_unchanged'] != 3000:
        raise SystemExit('Recalculation differs')
