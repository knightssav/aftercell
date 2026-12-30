"""Exploratory evaluation on additional public variants, excluding Verified IDs."""
import argparse
from collections import Counter, defaultdict
from hashlib import sha256
import io
import json
from pathlib import Path
import re
import tarfile
from urllib.request import urlopen
from xml.etree import ElementTree as ET
import zipfile

from prepare import sheet_cells_xlsx, text_runs
from score import score

HERE = Path(__file__).resolve().parent
DATA = HERE / 'data'
RUNS = HERE / 'runs'
ARCHIVE = 'spreadsheetbench_912_v0.1.tar.gz'
ORIGIN = ('https://raw.githubusercontent.com/RUCKBReasoning/SpreadsheetBench/'
          '49b73a94775fb489063f60ca1865e3a650079a79/data/' + ARCHIVE)
DIGEST = '9cf7228b54f1edcdd4b372eb736774adf29cb4f804c9920229bac6c154833399'


def checked(path):
    if not path.exists():
        with urlopen(ORIGIN, timeout=180) as request:
            data = request.read(100_000_000)
        if sha256(data).hexdigest() != DIGEST:
            raise ValueError('Unexpected archive contents')
        path.write_bytes(data)
    if sha256(path.read_bytes()).hexdigest() != DIGEST:
        raise ValueError('Unexpected archive checksum')
    return path


def fingerprint(grid):
    return sha256(json.dumps(grid, separators=(',', ':')).encode()).digest()


def exclusions():
    names, grids = set(), set()
    for split in ('dev', 'test'):
        with (DATA / f'{split}.values.jsonl').open() as source, (DATA / f'{split}.answers.jsonl').open() as keys:
            for v,k in zip(map(json.loads, source), map(json.loads, keys), strict=True):
                if k['corpus'] == 'verified':
                    names.add(k['book'])
                    if v['grid']:
                        grids.add(fingerprint(v['grid']))
    assert len(names) == 400
    return names,grids


def sheets(blob, with_keys):
    result = {}
    with zipfile.ZipFile(io.BytesIO(blob)) as z:
        strings = [text_runs(si) for si in ET.fromstring(z.read('xl/sharedStrings.xml'))] \
            if 'xl/sharedStrings.xml' in z.namelist() else []
        for part in sorted(z.namelist()):
            match = re.fullmatch(r'xl/worksheets/sheet(\d+)\.xml',part)
            if not match:
                continue
            index = int(match[1])
            values, formulas, missing, text = {}, {}, 0, 0
            h = w = 0
            for r,c,v,f in sheet_cells_xlsx(z.read(part), strings):
                if with_keys and f is not None:
                    if isinstance(v,(int,float)):
                        formulas[f'{r},{c}'] = f
                    elif v is None:
                        missing += 1
                    else:
                        text += 1
                if v is not None and v != '':
                    h,w = max(h,r),max(w,c)
                    values[r,c] = v
            why = None
            if not h or not w:
                why = 'empty'
            elif w>256 or h>5000 or h*w>150_000:
                why = 'size'
            grid = [] if why else [[values.get((r+1,c+1)) for c in range(w)] for r in range(h)]
            result[index] = (grid,dict(sheet=index,width=w,height=h,reason=why,formulas=formulas,
                                        uncached_or_error=missing,nonnumeric=text))
    return result


def prepare(path):
    names,skip = exclusions()
    groups = defaultdict(dict)
    seen = set()
    stats = Counter()
    with tarfile.open(checked(path),'r|gz') as z:
        for item in z:
            if not item.isfile():
                continue
            m = re.search(r'/spreadsheet/([^/]+)/([123])_[^/]*_input\s*\.(xlsx|xlsm)$',item.name)
            if not m:
                continue
            book,variant,ext = m.groups()
            seen.add(book)
            if book in names:
                continue
            if ext == 'xlsm':
                stats['macro_files_skipped'] += 1
                continue
            groups[book][int(variant)] = z.extractfile(item).read()
    stats['public_ids'] = len(seen)
    stats['shared_ids'] = len(names & seen)
    stats['missing_xlsx'] = len(seen - names - groups.keys())
    stats['books_remaining'] = 0
    index = 0
    with (DATA/'pairs.values.jsonl').open('w') as obs, (DATA/'pairs.answers.jsonl').open('w') as keys:
        for book,versions in sorted(groups.items()):
            if 1 not in versions:
                stats['missing_first'] += 1
                continue
            try:
                first = sheets(versions[1],True)
                if any(g and fingerprint(g) in skip for g,_ in first.values()):
                    stats['duplicate_grid_tasks'] += 1
                    continue
                second = sheets(versions[2],False) if 2 in versions else {}
                third = sheets(versions[3],False) if 3 in versions else {}
            except (ValueError, KeyError, IndexError, ET.ParseError, zipfile.BadZipFile, RuntimeError) as e:
                print('Excluded unreadable workbook',book,type(e).__name__)
                stats['unreadable_books'] += 1
                continue
            stats['books_remaining'] += 1
            for sheet,(g,key) in sorted(first.items()):
                index += 1
                key.update(id=index,corpus='supplement',book=book)
                study = dict(id=index,grid=g,second=second.get(sheet,([],))[0],third=third.get(sheet,([],))[0])
                print(json.dumps(study,separators=(',',':'),allow_nan=False),file=obs)
                print(json.dumps(key,separators=(',',':'),allow_nan=False),file=keys)
    stats['first_sheets'] = index
    RUNS.mkdir(exist_ok=True)
    print(dict(stats))
    (RUNS/'pairs.preparation.json').write_text(json.dumps(stats,indent=2)+'\n')


def summarize():
    out = {k:json.loads((RUNS/f'pairs.{k}.json').read_text()) for k in ['preparation','alignment']}
    for pipeline in ['original','compatible','supported','new']:
        result = score('pairs',pipeline,DATA,RUNS)
        # These are subsets of one fixed list of sheets. Always use all original
        # numeric formulas as coverage denominator for direct comparison.
        out[pipeline] = {k:v for k,v in result.items() if k!='workbooks'}
        (RUNS/f'pairs.{pipeline}.json').write_text(json.dumps(result,indent=2,sort_keys=True)+'\n')
    (RUNS/'supplement.json').write_text(json.dumps(out,indent=2,sort_keys=True)+'\n')


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('stage',choices=['prepare','score'])
    parser.add_argument('--source',type=Path,default=DATA/ARCHIVE)
    args = parser.parse_args()
    if args.stage == 'prepare':
        prepare(args.source)
    else:
        summarize()
