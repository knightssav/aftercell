"""Offline Chromium integration tests. Run after npm run build, from the project root."""
import argparse
import csv
import json
import shutil
from pathlib import Path
from tempfile import TemporaryDirectory

from openpyxl import load_workbook
from playwright.sync_api import sync_playwright


def check(browser, tmp, args):
    errors, requests = [], []
    p = browser.new_page(offline=True, viewport={'width': 1360, 'height': 944}, accept_downloads=True)
    p.set_default_timeout(8000)
    p.on('pageerror', lambda e: errors.append(str(e)))
    p.on('request', lambda r: requests.append(r.url[:100]) if r.url.startswith(('http:', 'https:')) else None)
    p.on('console', lambda m: errors.append(m.text[:400]) if m.type == 'error' else None)
    p.set_content(args.app.read_text(encoding='utf8'))
    p.evaluate("document.fonts.ready")
    if args.axe:
        p.add_script_tag(content=args.axe.read_text(encoding='utf8'))

    def el(a):
        return p.locator(f'[data-action="{a}"]').first

    def click(a):
        el(a).click()

    def shot(name, audit=True):
        if args.artifacts:
            p.screenshot(path=args.artifacts / (name + '.png'), full_page=True)
        if args.axe and audit:
            violations = p.evaluate("""async () => {
                const {violations}=await axe.run({runOnly:{type:'tag',
                    values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}});
                return violations.map(v => [v.id, v.nodes.map(n=>[n.target, n.failureSummary])])
            }""")
            assert not violations, (name, violations)
        print('OK', name, flush=True)

    def download(action, path):
        with p.expect_download() as ev:
            click(action)
        assert not ev.value.failure()
        ev.value.save_as(path)
        assert path.exists()
        return path

    def sample(name):
        click('examples')
        p.locator(f'[data-sample="{name}"]').click()

    def file(path, action='file'):
        with p.expect_file_chooser() as chooser:
            click(action)
        chooser.value.set_files(path)

    def shown(text):
        p.get_by_text(text, exact=True).first.wait_for()

    def csv_values(name):
        with Path('examples', name).open(encoding='utf8') as f:
            return [s for row in csv.reader(f) for s in row]

    def readings():
        return p.locator('#reviewGrid input').evaluate_all('els=>els.map(x=>x.value)')

    def clear_toast():
        p.locator('#toast.visible').wait_for(state='detached')

    def cached(path):
        return load_workbook(path, data_only=True)

    def formula_count(sheet):
        return sum(c.data_type == 'f' for row in sheet.rows for c in row)

    def cell(a1):
        return p.locator(f'.grid-cell[aria-label^="{a1},"]').first

    # Both policies fit every original row. Mobile comparisons, branches and history.
    shot('Preview')
    for width in (320, 390, 640, 768, 940, 1200, 1360):
        p.set_viewport_size({'width': width, 'height': 844 if width < 700 else 944})
        assert p.evaluate('document.documentElement.scrollWidth') == width
        if width == 390:
            shot('Mobile')
        click('compare')
        assert '$160' in p.locator('.spread').inner_text()
        if width == 390:
            shot('Mobile-compare')
        if width == 1360:
            shot('Comparison')
        p.locator('#scenarioValue').fill('75')
        shown('$400')
        assert '$39,000' in p.locator('.main-outcome').inner_text()
        p.locator('[data-action=branch]').nth(1).click()
        shown('$39,000')
        click('undo')
        assert cell('G7').inner_text() == '$35,000.00'
    print('OK 7 viewport widths')
    # Real bytes from the built-in PNG. Validate every cell before approving.
    same = download('downloadExample',tmp/'Settlement.xlsx')
    assert same.read_bytes() == Path('examples/compare.xlsx').read_bytes()
    first_view = cached(same)['Compare']
    assert first_view['B3'].value == 50
    assert [first_view[c+'5'].value for c in 'CDE'] == [35000,35000,0]
    click('examples')
    click('samplePng')
    el('approve').wait_for(timeout=40000)
    assert readings() == csv_values('box-office.csv')
    p.locator('[data-draft="11"]').focus()
    assert p.locator('#boxMark').is_visible()
    shot('Image-review')
    click('approve')
    click('source')
    assert p.locator('.original-pixels img').is_visible()
    click('model')
    click('compare')
    p.locator('#scenarioValue').fill('oops')
    shown('Enter a valid number or use the slider.')
    p.locator('[data-reset]').click()
    shown('$160')
    click('exportComparison')
    shot('Comparison-export')
    comparison = download('saveComparison', tmp / 'Compare.xlsx')
    w = load_workbook(comparison)
    assert w.sheetnames == ['Compare', 'Inputs', 'Rule 1', 'Rule 2', 'Source', 'Review']
    assert w['Inputs']['C2'].value == '=Compare!$B$3'
    assert w['Rule 1']['E2'].value == '=D2*0.1'
    assert w['Rule 2']['E2'].value == '=B2*5'
    assert w['Rule 1']['C2'].value == w['Rule 2']['C2'].value == '=Inputs!C2'
    assert formula_count(w['Source']) == formula_count(w['Review']) == 0
    assert list(cached(comparison).active.values)[4][1:] == (35000, 36440, 36600, 160)
    click('choose')
    click('try')
    clear_toast()
    shot('Payout')
    click('export')
    click('reviewExport')
    assert p.locator('.rule-line').count() == 5
    click('model')
    click('export')
    shot('Export')
    chosen = download('confirmExport', tmp / 'Box-Office.xlsx')
    w = load_workbook(chosen)
    assert w.sheetnames == ['Live', 'Source', 'Review', 'Assertions']
    assert w['Source']['C2'].value == '$50.00'
    assert w['Live']['C2'].value == 60
    assert w['Live']['G7'].value == '=SUM(G2:G6)'
    assert formula_count(w['Live']) == 20
    assert cached(chosen)['Live']['G7'].value == 36440
    assert w['Live'].data_validations.dataValidation[0].promptTitle == 'Operator assertion'
    assert list(w['Assertions'].values)[1][:7] == ('E2','Operator assertion','=D2*0.1','=B2*5','=Live!E2','=Live!B2*5','=E2-F2')
    assert w['Assertions']['D2'].data_type == 's'
    assert list(cached(chosen)['Assertions'].values)[1][4:7] == (960,800,160)
    assert any(r[0]=='E2' and r[2]=='Operator assertion' and r[7]=='=B2*5' for r in w['Review'].values)
    # Re-open the exported workbook, select a different sheet, keep a question fixed.
    file(chosen)
    p.locator('#sheetChoice').select_option('1')
    click('useSheet')
    click('export')
    fixed = download('freeze', tmp / 'Fixed.xlsx')
    assert formula_count(load_workbook(fixed)['Live']) == 15
    assert cached(fixed)['Live']['E2'].value == 800
    assert el('compare').count() == 0
    click('undo')
    # A real input edit blocks undecided dependent cells until a choice is made.
    cell('C2').click()
    p.locator('#numberEntry').fill('60')
    p.locator('#numberEntry').press('Enter')
    assert cell('G7').inner_text() == 'Pending'
    click('undo')
    assert cell('G7').inner_text() == '$35,000.00'
    # One supporting snapshot, adopted explicitly, exports a verdict without the new values.
    sample('box-office')
    click('checkVersion')
    click('checkExample')
    shot('Verification')
    click('adopt')
    assert '19 / 19' in p.locator('.snapshot-counts').inner_text()
    shot('Verified')
    click('close')
    click('export')
    verified = download('confirmExport', tmp / 'Verified.xlsx')
    log = list(load_workbook(verified)['Review'].values)
    assert any(r[1] == 'Second version' and '19 of 19' in r[6] for r in log)
    assert '36822' not in str(log)
    assert any(r[0]=='E2' and r[2]=='Operator assertion' and r[7]=='=B2*5' for r in log)
    click('checkVersion')
    click('forget')
    click('checkVersion')
    click('checkPaste')
    p.locator('#pasteArea').fill('A,B\n1,2')
    click('ingest')
    assert 'same 7 rows' in p.locator('#pasteHint').inner_text()
    p.locator('#pasteArea').fill(Path('examples/box-office-next.csv').read_text())
    click('ingest')
    assert '19 / 19' in p.locator('.snapshot-counts').inner_text()
    click('forget')
    click('checkVersion')
    file('examples/box-office-next.csv', 'checkFile')
    assert '19 / 19' in p.locator('.snapshot-counts').inner_text()
    click('forget')
    # Reconciliation never alters the observation without explicit approval.
    sample('one-mismatch')
    clear_toast()
    shot('Invoice')
    click('keep')
    assert cell('D5').inner_text() == '$225.00'
    click('undo')
    click('repair')
    assert cell('D5').inner_text() == '$252.00'
    click('unrepair')
    sample('missing-value')
    click('repair')
    assert cell('D5').inner_text() == '$252.00'
    click('export')
    repaired = download('confirmExport', tmp / 'Restored.xlsx')
    assert load_workbook(repaired)['Source']['D5'].value is None
    assert load_workbook(repaired)['Live']['D7'].value == '=SUM(D2:D6)'
    # The small print contains real recognition disagreements. Inspect and correct them.
    click('examples')
    click('smallPrint')
    el('approve').wait_for(timeout=40000)
    assert el('crossCheck').count(), readings()
    click('crossCheck')
    shot('Small-print')
    for n in range(2):
        if n:
            click('crossCheck')
        click('alternate')
    assert readings() == csv_values('small-print.csv'), readings()
    click('approve')
    click('export')
    fixed_image = download('confirmExport', tmp / 'Corrected.xlsx')
    log = list(load_workbook(fixed_image)['Review'].values)
    assert {r[0] for r in log if r[2] == 'Reading edited'} == {'B2', 'C9'}
    # Identical displayed grids have different hidden answers and a negative control.
    click('examples')
    click('twoContracts')
    p.locator('#sheetChoice').select_option('1')
    click('useSheet')
    click('scoreOriginal')
    assert p.locator('#scoreTotals strong').all_inner_texts() == ['15', '15', '20']
    click('close')
    click('choose')
    click('scoreOriginal')
    assert p.locator('#scoreTotals strong').all_inner_texts() == ['15', '20', '20']
    assert p.locator('.recovery-row[open]').count() == 5
    assert '938.4' in p.locator('.recovery-row[open]').first.inner_text()
    shot('Recovery-test')
    with p.expect_download() as ev:
        p.locator('#saveCounts').click()
    receipt = json.loads(Path(ev.value.path()).read_text())
    assert set(receipt) == {'schema','mode','counts'}
    assert receipt['counts']['edit_miss'] == 5
    assert all(type(val) in (int, bool) for val in receipt['counts'].values())
    click('close')
    click('source')
    click('firstRun')
    assert p.locator('#scoreTotals strong').all_inner_texts() == ['15', '15', '20']
    with p.expect_download() as ev:
        p.locator('#saveCounts').click()
    pristine = json.loads(Path(ev.value.path()).read_text())
    assert pristine['mode'] == 'automatic' and pristine['counts']['pending'] == 5
    assert pristine['counts']['edit_miss'] == 0
    assert receipt['mode'] == 'assisted'
    click('close')
    click('model')
    click('undo')
    p.locator('[data-action=choose]').nth(1).click()
    click('scoreOriginal')
    assert p.locator('#scoreTotals strong').all_inner_texts() == ['20', '20', '20']
    shot('Recovery-pass')
    click('close')
    file('examples/two-contracts.xlsx')
    p.locator('#sheetChoice').select_option('2')
    click('useSheet')
    click('scoreOriginal')
    assert p.locator('#scoreTotals strong').all_inner_texts() == ['0', '15', '0']
    shot('Fixed-control')
    click('close')
    click('source')
    click('correct')
    click('approve')
    assert el('scoreOriginal').count() == 0
    # Drop a plain table, page through rows, edit the source, paste and cancel the image reader.
    data = 'Name,Value\n' + '\n'.join(f'Row {i},{i*i}' for i in range(65))
    p.evaluate("""data => {
        const dt=new DataTransfer();
        dt.items.add(new File([data],'Long table.csv',{type:'text/csv'}));
        for (const type of ['dragenter','dragover','drop'])
          document.dispatchEvent(new DragEvent(type,{dataTransfer:dt,cancelable:true}));
    }""", data)
    el('pageNext').wait_for()
    click('pageNext')
    assert cell('A49').inner_text() == 'Row 47'
    click('pageBack')
    click('correct')
    p.locator('[data-draft="2"]').fill('Fern')
    click('approve')
    assert cell('A2').inner_text() == 'Fern'
    click('paste')
    p.locator('#pasteArea').fill('One column')
    click('ingest')
    assert p.locator('#pasteHint.problem').is_visible()
    p.locator('#pasteArea').fill(Path('examples/box-office.csv').read_text())
    click('ingest')
    assert cell('A2').inner_text() == 'Austin'
    click('source')
    click('firstRun')
    shown('No original formula key. Accuracy is unknown.')
    assert p.locator('#scoreTotals strong').all_inner_texts() == ['15', '5', '0']
    with p.expect_download() as ev:
        p.locator('#saveCounts').click()
    receipt = json.loads(Path(ev.value.path()).read_text())
    assert receipt == {'schema':'aftercell/observations/1','mode':'automatic','counts':{
        'attempts':15,'pending':5,'questions':1,'exceptions':0,'withheld':0}}, receipt
    shot('First-pass')
    click('close')
    click('model')
    file('examples/box-office.png')
    click('close')
    click('help')
    shown('How Aftercell works')
    click('close')
    assert cell('A2').inner_text() == 'Austin'
    assert not errors, errors
    assert not requests, requests
    print('OK no HTTP(S) requests or page errors')
    if args.artifacts:
        for file_path in tmp.glob('*.xlsx'):
            shutil.copyfile(file_path, args.artifacts / file_path.name)
    p.close()


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('--app', type=Path, default=Path('.web/index.html'))
    parser.add_argument('--artifacts', type=Path, help='Save screenshots and test workbooks in this directory')
    parser.add_argument('--axe', type=Path, help='Optional local axe.min.js for automated accessibility checks')
    args = parser.parse_args()
    if args.artifacts:
        args.artifacts.mkdir(parents=True, exist_ok=True)
    with sync_playwright() as pw, TemporaryDirectory() as folder:
        chromium = pw.chromium.launch(executable_path=shutil.which('chromium'))
        try:
            check(chromium, Path(folder), args)
        finally:
            chromium.close()
