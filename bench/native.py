"""Check the public scoreWorkbook API on the original held-out XLSX files.

This integration check was added after the fixed benchmark. It reports what a
user gets through the production reader, including unsupported spreadsheets.
It does not change the independent Python scores.
"""
import argparse
import base64
from collections import Counter
import json
from pathlib import Path
import re
import subprocess
import tarfile

from prepare import archive, split

ROOT = Path(__file__).resolve().parent
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('--source', type=Path, default=ROOT / 'data')
args = p.parse_args()
runs = ROOT / 'runs'
runs.mkdir(exist_ok=True)
path = archive(args.source / 'verified.tar.gz')
files = {}
with tarfile.open(path) as z:
    for item in sorted(z.getmembers(), key=lambda f:f.name):
        if not re.search(r'(?:_|/)(init|initial)\.xlsx$',item.name):
            continue
        task = item.name.split('/')[-2]
        if split(task) == 'test':
            files[task] = base64.b64encode(z.extractfile(item).read()).decode('ascii')

cmd = ['node', str(ROOT / 'native.mjs')]
data = ''.join(json.dumps(dict(task=k,xlsx=v))+'\n' for k,v in sorted(files.items()))
result = subprocess.run(cmd, input=data, text=True, capture_output=True, check=True)
books = [json.loads(line) for line in result.stdout.splitlines()]
assert len(books) == len(files)
summary = Counter(books=len(books))
for book in books:
    if book.get('error'):
        summary['file_error'] += 1
    for sheet in book.get('sheets',[]):
        summary['sheets'] += 1
        if 'error' in sheet:
            summary['skipped'] += 1
        else:
            summary.update(sheet['counts'])
print(dict(summary))
(runs/'native.json').write_text(json.dumps(dict(summary=summary,workbooks=books),sort_keys=True,indent=2)+'\n')
