"""Render the price example with the compiled landing page data, completely offline.

Run npm run site first. Use --out to choose a separate asset directory, and
--video for a silent 1080 x 1920 clip of the same edit. Needs Chromium and FFmpeg.
"""
from argparse import ArgumentParser
from base64 import b64encode
import json
import math
from pathlib import Path
import re
import shutil
import subprocess

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[1]
WEB = ROOT / '.release'
WIDE = ('The $400', 'question.', 'What does the venue take when one ticket price changes?')
STEPS = [
    (0, ('One tour.', 'Two fee rules.', 'At $50 a ticket, both rules give the tour the same payout.')),
    (3.4, ('Change one', 'ticket price.', 'Austin still sells 160 tickets. This time they cost $75 each.')),
    (7.15, ('A $400', 'question.', 'Does the venue take 10% of sales or $5 per ticket?')),
    (11, ('Ask before', 'you sign.', 'Compare both payouts in Excel. Keep both rules in the file.')),
]


def page_source():
    price = (WEB/'price.js').read_text()
    rows = json.loads(re.search(r'^const rows = (.*);$', price, flags=re.MULTILINE)[1])
    assert len(rows) == 76
    css = (WEB/'main.css').read_text().split(':root{')[0]
    for name in ['manrope', 'plex']:
        encoded = b64encode((WEB/(name+'.woff2')).read_bytes()).decode('ascii')
        css = css.replace('/'+name+'.woff2', 'data:font/woff2;base64,'+encoded)
    return ((ROOT/'tools/showcase.html').read_text().replace('%%FONTS%%', css)
            .replace('%%MARK%%', (WEB/'mark.svg').read_text())
            .replace('%%ROWS%%', json.dumps(rows)))


def render(browser, portrait, out, video, static):
    width, height = (720, 1280) if portrait else (1200, 630)
    page = browser.new_page(offline=True, viewport={'width':width,'height':height},
                            device_scale_factor=1.5 if portrait else 1)
    errors = []
    page.on('request',lambda r: errors.append(r.url[:100]) if r.url.startswith(('http:', 'https:')) else None)
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.set_content(page_source())
    page.evaluate('document.fonts.ready')
    cache = {}

    def draw(price, wording, pop=0, opacity=1, rise=0):
        key = (price,wording,pop,opacity,rise)
        if key in cache:
            return cache[key]
        data = page.evaluate('o=>render(o)',dict(price=price,portrait=portrait,wording=wording,
                                                  pop=pop,opacity=opacity,rise=rise))
        delta = price-50
        assert data == [35000+144*delta,35000+160*delta,abs(16*delta)]
        assert page.evaluate('''()=>{
          const box=s=>document.querySelector(s).getBoundingClientRect();
          const last = document.body.classList.contains('portrait')?'.ticket':'.copy';
          const combined = ['.copy','.ticket','header','footer'].map(box);
          return combined.every(b=>b.left>=0 && b.right<=innerWidth) &&
            box('footer').top>box(last).bottom && box('.copy').top>box('header').bottom &&
            (last==='.copy' ? box(last).right<=box('.ticket').left : box(last).top>box('.copy').bottom) &&
            box('h1').height<=190 && box('.line span').right<=box('.line strong').left;
        }'''),(price,wording)
        cache[key] = page.screenshot(type='png')
        return cache[key]

    if portrait:
        for index, (_, words) in enumerate(STEPS):
            (out/f'vertical-{index+1}.png').write_bytes(draw(50 if index==0 else 75,words))
    else:
        (out/'Payouts.png').write_bytes(draw(75,WIDE))
        (out/'Before.png').write_bytes(draw(50,WIDE))
    assert not errors, errors
    if static:
        page.close()
        return
    fps = 24 if portrait else 12
    duration = 15 if portrait else 4.5
    start, end = (4.0,5.75) if portrait else (1.05,2.85)
    cmd = ['ffmpeg','-v','error','-y','-framerate',str(fps),'-f','image2pipe',
           '-vcodec','png','-i','pipe:0','-an']
    if portrait:
        video.parent.mkdir(exist_ok=True,parents=True)
        cmd += ['-c:v','libx264','-threads','3','-pix_fmt','yuv420p','-preset','fast',
                '-crf','16','-movflags','+faststart','-metadata','title=The $400 question | Aftercell',
                str(video)]
    else:
        palette = ('[0:v]scale=960:-1:flags=lanczos,split[x][y];'
                   '[x]palettegen=max_colors=144:stats_mode=full[p];'
                   '[y][p]paletteuse=dither=none:diff_mode=rectangle')
        cmd += ['-filter_complex_threads','2','-filter_complex',palette,'-loop','-1',str(out/'Payouts.gif')]
    with subprocess.Popen(cmd,stdin=subprocess.PIPE) as proc:
        for i in range(round(duration*fps)):
            t = i/fps
            u = min(1,max(0,(t-start)/(end-start)))
            price = 50 + round(25*(1-math.cos(math.pi*u))/2)
            pop = round(math.sin(math.pi*min(1,max(0,(t-end)/.4))),3)
            opacity, rise, words = 1, 0, WIDE
            if portrait:
                words = next(words for cut,words in reversed(STEPS) if t>=cut)
                for cut,_ in STEPS[1:]:
                    if abs(t-cut)<.16:
                        opacity = round(abs(t-cut)/.16,3)
                        rise = (1-opacity)*12*(1 if t>=cut else -1)
            proc.stdin.write(draw(price,words,pop,opacity,rise))
        proc.stdin.close()
        assert proc.wait()==0
    assert not errors,errors
    page.close()


def main():
    cli = ArgumentParser()
    cli.add_argument('--out',type=Path,default=ROOT/'bench/runs/showcase')
    cli.add_argument('--video',type=Path)
    cli.add_argument('--static',action='store_true')
    args = cli.parse_args()
    args.out.mkdir(exist_ok=True,parents=True)
    with sync_playwright() as pw:
        browser = pw.chromium.launch(executable_path=shutil.which('chromium'))
        render(browser,False,args.out,args.video,args.static)
        if args.video or args.static:
            render(browser,True,args.out,args.video,args.static)
        browser.close()
    print('Rendered settlement from the generated price table and verified every frame.')


if __name__=='__main__':
    main()
