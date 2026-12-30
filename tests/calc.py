"""Recalculate our own generated workbooks in LibreOffice. No third-party inputs."""
import argparse
import json
import os
from pathlib import Path
import subprocess
from tempfile import TemporaryDirectory
from openpyxl import load_workbook


def run(work, frames):
    pdf_dir = frames if frames else None
    if pdf_dir:
        pdf_dir.mkdir(parents=True, exist_ok=True)
    output = work / 'calculated'
    output.mkdir()
    cli = ['node','dist/cli.js']
    options = {'check':True,'timeout':390,'env':{**os.environ,'XDG_CACHE_HOME':str(work/'cache')}}
    office = ['soffice','-env:UserInstallation='+(work/'profile').as_uri(),'--headless','--convert-to']
    compare = work/'compare.xlsx'
    source = 'examples/box-office.csv'
    subprocess.run(cli+['compare',source,'--value','50','--out',str(compare)],**options)
    assert compare.read_bytes()==Path('examples/compare.xlsx').read_bytes()
    assert load_workbook(compare,data_only=True)['Compare']['B3'].value==50
    cases = [(50,160),(60,160),(75,160),(60,200)]
    paths = []
    for price,count in cases:
        w = load_workbook(compare)
        assert w['Compare']['B3'].number_format == '"$"#,##0.00'
        w['Compare']['B3'] = price
        w['Inputs']['B2'] = count
        path = work/f'{price}-{count}.xlsx'
        w.save(path)  # openpyxl deliberately drops all existing formula caches
        assert load_workbook(path,data_only=True)['Compare']['C5'].value is None
        paths.append(path)
    live = work/'live.xlsx'
    subprocess.run(cli+['build',source,'--answer','col-E-2=960','--out',str(live)],**options)
    w = load_workbook(live)
    w['Live']['C2'] = 75
    w.save(live)
    invoice = work/'invoice.xlsx'
    subprocess.run(cli+['build','examples/missing-value.csv','--repair','D5','--out',str(invoice)],**options)
    w = load_workbook(invoice)
    w['Live']['B5'] = 7
    w.save(invoice)
    subprocess.run(office+['xlsx','--outdir',str(output)]+[str(p) for p in paths+[live,invoice]],**options)
    result = {'calc':subprocess.check_output(['soffice','--version'],text=True).strip(),'comparisons':[]}
    for (price,count),path in zip(cases,paths):
        book = load_workbook(output/path.name,data_only=True)
        # All other cities pay a combined $29,600, Austin costs $1,800.
        percent = 29600 + price * count * .9 - 1800
        flat = 29600 + (price-5) * count - 1800
        gap = abs(percent-flat)
        assert [book['Compare'][c+'5'].value for c in 'BCDE'] == [35000,percent,flat,gap]
        assert book['Rule 1']['G7'].value == percent
        assert book['Rule 2']['G7'].value == flat
        assert book['Source']['B2'].value == '160' and book['Source']['C2'].value == '$50.00'
        assert not [c.coordinate for s in book for r in s.rows for c in r if c.data_type=='e']
        result['comparisons'].append(dict(price=price,tickets=count,percent=percent,flat=flat,gap=gap))
    w = load_workbook(output/live.name,data_only=True)
    assert w['Live']['G7'].value == 38600
    result['live_payout_after_price_edit'] = w['Live']['G7'].value
    assertion = list(w['Assertions'].values)[1]
    assert assertion[1] == 'Operator assertion'
    assert assertion[2:4] == ('=D2*0.1','=B2*5')
    assert assertion[4:7] == (1200,800,400)
    result['assertion_after_price_edit'] = list(assertion[:7])
    w = load_workbook(output/invoice.name,data_only=True)
    assert w['Live']['D5'].value == 294 and w['Live']['D7'].value == 2038 and w['Source']['D5'].value is None
    result['invoice_total_after_hours_edit'] = w['Live']['D7'].value
    print(json.dumps(result,indent=2),flush=True)
    runs = Path('bench/runs')
    runs.mkdir(parents=True,exist_ok=True)
    (runs/'calc-comparison.json').write_text(json.dumps(result,indent=2)+'\n')
    if pdf_dir:
        fmt = 'pdf:calc_pdf_Export:{"SinglePageSheets":{"type":"boolean","value":"true"}}'
        subprocess.run(office+[fmt,'--outdir',str(pdf_dir)]+[str(output/p.name) for p in paths[:3]],**options)
        for path in paths[:3]:
            subprocess.run(['pdftoppm','-singlefile','-f','1','-l','1','-scale-to','2100','-png',
                            str(pdf_dir/(path.stem+'.pdf')),str(pdf_dir/path.stem)],**options)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frames',type=Path,help='Also render the first sheet for the silent demo')
    args = parser.parse_args()
    with TemporaryDirectory() as folder:
        run(Path(folder),args.frames.resolve() if args.frames else None)
