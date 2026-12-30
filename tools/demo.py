"""Record the unmodified Aftercell UI offline with editorial framing and captions.
The Calc frames come from tests/calc.py --frames PATH. Transitions compress time.
No screenshots, data, or requests go to third-party services.
"""
import argparse
import base64
import math
from pathlib import Path
import shutil
import subprocess
from tempfile import TemporaryDirectory

from openpyxl import load_workbook
from playwright.sync_api import sync_playwright

FPS = 24
W, H = 1280, 628
ROOT = Path(__file__).resolve().parents[1]
def encoded(path):
    return base64.b64encode(path.read_bytes()).decode('ascii')


def stage():
    fonts = ''.join((ROOT/'src/app/style.css').read_text().splitlines(keepends=True)[:3])
    for key, filename in [
        ('MANROPE','@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2'),
        ('NEWS','@fontsource-variable/newsreader/files/newsreader-latin-wght-italic.woff2'),
        ('MONO','@fontsource/ibm-plex-mono/files/ibm-plex-mono-latin-400-normal.woff2')]:
        fonts = fonts.replace('%%'+key+'%%',encoded(ROOT/'node_modules'/filename))
    template = (ROOT/'tools/stage.html').read_text()
    return template.replace('@@fonts',fonts).replace('@@mark',(ROOT/'src/app/mark.svg').read_text()).replace(
        '@@original',encoded(ROOT/'examples/box-office.png'))


def record(browser, args):
    page = browser.new_page(offline=True, viewport={'width':W,'height':720},device_scale_factor=1.5 if args.out else 1,
                            reduced_motion='reduce', accept_downloads=True)
    page.set_default_timeout(15000)
    errors = []
    page.on('pageerror', lambda e: errors.append(str(e)))
    page.on('request',lambda r: errors.append(r.url[:80]) if r.url.startswith('http') else None)
    page.set_content(stage())
    page.evaluate('document.fonts.ready')
    app = page.frames[1]
    app.set_content((ROOT/'.web/index.html').read_text())
    app.evaluate('document.fonts.ready')
    encoder = None
    if args.out:
        encoder = subprocess.Popen(['ffmpeg','-loglevel','error','-y','-framerate',str(FPS),
            '-f','image2pipe','-vcodec','png','-i','pipe:0','-an','-vcodec','libx264','-threads','3','-preset','fast',
            '-pix_fmt','yuv420p','-crf','16','-movflags','+faststart','-metadata','title=Aftercell | Same numbers, two payouts',
            str(args.out)],stdin=subprocess.PIPE)
    camera = [0,0,1]
    cursor = [1080,360]
    clock = 0
    stills = args.stills
    if stills: stills.mkdir(exist_ok=True,parents=True)

    def capture(n=1, name=None):
        nonlocal clock
        if name:
            print(name, f'{clock/FPS:.2f}s',flush=True)
            assert page.evaluate("document.querySelector('#act').getBoundingClientRect().right <= 1240"), 'Caption too long'
        if encoder or name and stills:
            data = page.screenshot(type='png',animations='disabled')
            if name and stills:
                (stills/(name+'.png')).write_bytes(data)
            if encoder:
                for _ in range(n):
                    encoder.stdin.write(data)
        clock += n

    def hold(seconds,name):
        capture(round(seconds*FPS),name)

    def title(line, number, layer='app'):
        page.evaluate("""([line,n,layer])=>{
          for(const id of ['sheet','finish'])document.getElementById(id).hidden = (id!==layer);
          document.getElementById('app').style.visibility = layer === 'app' ? 'visible':'hidden';
          document.getElementById('note').innerHTML = line;
          document.getElementById('act').textContent = '0'+n+' / 06';
          document.getElementById('progress').style.width = (n*100/6)+'%';
          document.getElementById('pointer').style.display = 'none';
        }""",[line,number,layer])

    def locate(action):
        return app.locator(f'[data-action="{action}"]').first

    def box(el):
        el.wait_for(timeout=40000)
        return el.evaluate('el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height]}')

    def point(target):
        x,y,w,h = box(locate(target) if isinstance(target,str) else target)
        return camera[0]+camera[2]*(x+w*.5),camera[1]+camera[2]*(y+h*.5)

    def display(pos=None,pulse=0):
        if pos is not None:
            cursor[:]=pos
        page.evaluate("""([c,xy,show,pulse])=>{
          const [x,y,k]=c;
          document.getElementById('app').style.transform='translate('+x+'px,'+y+'px) scale('+k+')';
          const p=document.getElementById('pointer'),r=document.getElementById('pulse');
          p.removeAttribute('hidden');
          p.style.display=show?'block':'none';
          p.style.transform='translate('+(xy[0]-2)+'px,'+(xy[1]-2)+'px)';
          r.style.opacity=pulse>0?1-pulse:0;
          r.style.transform='translate('+(xy[0]-19)+'px,'+(xy[1]-19)+'px) scale('+(0.45+pulse)+')';
        }""",[camera,cursor,pos is not None,pulse])

    def focus(bounds, scale=None, seconds=0, crop=False):
        x,y,w,h = bounds
        k = scale if scale else min(1.26,(W-62)/w,(H-45)/h)
        dest = [W/2-(x+w/2)*k,H/2-(y+h/2)*k,k]
        start = list(camera)
        page.locator('#app').evaluate("(el,clip)=>el.style.clipPath=clip",
                    'inset(319px 0 22px)' if crop else 'none')
        n = max(1,round(seconds*FPS))
        for j in range(1,n+1):
            if not encoder and j<n:
                clock_skip(1)
                continue
            t = .5-.5*math.cos(math.pi*j/n)
            camera[:] = [a+(z-a)*t for a,z in zip(start,dest)]
            display()
            if seconds: capture()

    def clock_skip(n):
        nonlocal clock
        clock+=n

    def move(pos, seconds=.5):
        assert 0<pos[0]<W and 0<pos[1]<H, pos
        start = list(cursor)
        n = max(1,round(seconds*FPS))
        for j in range(1,n+1):
            if not encoder and j<n:
                clock_skip(1)
                continue
            t = .5-.5*math.cos(math.pi*j/n)
            step = [a+(b-a)*t for a,b in zip(start,pos)]
            page.mouse.move(*step)
            display(step)
            capture()

    def click(action, duration=.45):
        pos = point(action)
        move(pos,duration)
        for pulse in [.1,.3,.5,.7,.9]:
            display(pos,pulse)
            capture()
        display(pos)
        page.mouse.click(*pos)
        display()

    def sheet(price, text, duration, step):
        page.locator('#sheet img').evaluate(
            "(el,data)=>{el.src='data:image/png;base64,'+data;return el.decode()}",encoded(args.frames/f'{price}-160.png'))
        title(text,step,'sheet')
        hold(duration,'calc-'+str(price))

    try:
        sheet(50,'<b>$35,000</b> settled. Was the fee <b>$5 a ticket</b> or <b>10% of sales?</b>',3,1)
        sheet(75,'Change Austin from <b>$50 to $75.</b> Now <b>$400</b> is at stake.',2.8,1)
        title('Aftercell starts with the <b>exact numbers</b> from the settlement.',2)
        focus(box(app.locator('#workbench')),crop=True)
        hold(1.3,'recovered')
        focus([506,422,782,440],1.33,.66,True)
        title('Both fee rules fit <b>every city</b> at the original price.',2)
        hold(1.75,'choice')
        cursor[:] = [895,335]
        click('compare',.55)
        shown = app.locator('.spread')
        assert '$160' in shown.inner_text()
        title('Raise Austin to <b>$60.</b> Now the payouts differ by <b>$160.</b>',3)
        focus(box(app.locator('dialog')))
        hold(1.10,'comparison')
        controls = box(app.locator('.scenario-controls'))
        outcome = box(app.locator('.main-outcome'))
        focus([controls[0],controls[1]-5,controls[2],outcome[1]+outcome[3]-controls[1]],1.21,.68)
        hold(1.1,'price60')
        slider = app.locator('#scenarioRange')
        x,y,w,h = box(slider)
        def slider_point(n):
            return camera[0]+camera[2]*(x+8+(n-20)*(w-16)/60), camera[1]+camera[2]*(y+h/2)
        cursor[:] = [470,97]
        move(slider_point(60),.38)
        page.mouse.down()
        title('Move the <b>same input.</b> Watch the two models diverge.',3)
        n=round(FPS*1.65)
        for j in range(1,n+1):
            t=.5-.5*math.cos(math.pi*j/n)
            pos=slider_point(60+15*t)
            page.mouse.move(*pos)
            display(pos)
            capture()
        page.mouse.up()
        app.get_by_text('$400',exact=True).first.wait_for()
        title('At <b>$75</b>, the choice is worth <b>$400.</b>',3)
        display()
        hold(1.75,'price75')
        focus(box(app.locator('dialog')),seconds=.55)
        title('Keep <b>both rules</b> in a single Excel workbook.',4)
        cursor[:]=[680,420]
        click('exportComparison',.54)
        focus(box(app.locator('dialog')),1.25)
        hold(1.05,'download')
        cursor[:]=[734,362]
        with page.expect_download() as d:
            click('saveComparison')
        with TemporaryDirectory() as tmp:
            actual = Path(tmp)/'comparison.xlsx'
            d.value.save_as(actual)
            w = load_workbook(actual,data_only=True)
            assert w['Compare']['B3'].value==75 and w['Compare']['E5'].value==400
        title('Use a <b>second settlement</b> to check the fee.',5)
        focus(box(app.locator('#workbench')),crop=True)
        cursor[:]=[620,243]
        click('checkVersion',.55)
        focus(box(app.locator('dialog')),1.2)
        hold(.72,'choose-second')
        cursor[:]=[680,265]
        click('checkExample',.36)
        focus(box(app.locator('dialog')))
        hold(1.7,'check-second')
        cursor[:]=[715,326]
        click('adopt')
        focus(box(app.locator('dialog')))
        assert '19 / 19' in app.locator('.snapshot-counts').inner_text()
        title('<b>10% of sales</b> matches all 19 tested results in this example.',5)
        hold(2.6,'result')
        # Return to the model without changing the example. Open a real PNG only after the numeric workflow.
        page.keyboard.press('Escape')
        focus(box(app.locator('#workbench')),crop=True)
        title('Only have a <b>picture?</b> Check the reading before you rebuild.',6)
        cursor[:]=[364,138]
        click('examples',.43)
        focus(box(app.locator('dialog')))
        cursor[:]=[712,323]
        click('samplePng',.48)
        locate('approve').wait_for(timeout=40000)
        focus(box(app.locator('dialog')))
        cursor[:] = [605,345]
        click(app.locator('[data-draft="11"]'),.38)
        hold(1.48,'check-pixels')
        click('approve',.55)
        locate('compare').wait_for()
        app.locator('#toast.visible').wait_for(state='detached')
        focus(box(app.locator('#workbench')),crop=True)
        title('This PNG gives the same question. <b>Image reading can miss digits.</b>',6)
        hold(2.28,'from-png')
        title('Start with <b>Compare.xlsx.</b> Then test a settlement of your own.',6,'finish')
        hold(2.65,'final')
        assert not errors, errors
        print(f'{clock} frames · {clock/FPS:.2f} seconds')
    finally:
        if encoder:
            encoder.stdin.close()
            assert encoder.wait() == 0
        page.close()


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--frames',required=True,type=Path,help='Folder rendered by python tests/calc.py --frames PATH')
    parser.add_argument('--stills',type=Path)
    parser.add_argument('--out',type=Path)
    args=parser.parse_args()
    with sync_playwright() as pw:
        b=pw.chromium.launch(executable_path=shutil.which('chromium'))
        try: record(b,args)
        finally: b.close()
