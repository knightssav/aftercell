"""Exercise the static release locally, using synthetic inputs only. No HTTP server."""
import argparse
import json
from pathlib import Path
import re
import shutil
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

parser=argparse.ArgumentParser()
parser.add_argument('--root',type=Path,default=Path('.release'))
parser.add_argument('--artifacts',type=Path)
parser.add_argument('--axe',type=Path)
args=parser.parse_args()
root=args.root.resolve()
if args.artifacts: args.artifacts.mkdir(exist_ok=True,parents=True)
origin='https://release.test'
errors=[]
requests=[]
def respond(route):
    req=route.request
    u=urlparse(req.url)
    requests.append((req.method,u.path))
    if u.netloc!='release.test' or u.query or req.method!='GET':
        errors.append('Unexpected request '+u.netloc+u.path)
        return route.abort()
    target=(root/u.path.lstrip('/')).resolve()
    if target.is_dir(): target/='index.html'
    if not target.is_file() or not target.is_relative_to(root):
        errors.append('Missing asset '+u.path)
        return route.abort()
    headers={'Content-Security-Policy':"default-src 'self'; connect-src 'none'; base-uri 'none'; form-action 'none'; object-src 'none'"} if not u.path.startswith('/app/') else {}
    return route.fulfill(path=target,headers=headers)

def stop_on_error(page):
    page.on('pageerror',lambda e:errors.append(str(e)))
    page.on('console',lambda e: errors.append(e.text[:180]) if e.type=='error' else None)

def audit(p, label):
    if not args.axe: return
    if not p.evaluate('!!window.axe'):
        p.add_script_tag(url=origin+'/axe.js')
    results=p.evaluate("""async ()=> (await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}}))
      .violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])])""")
    assert not results,(label,results)

def shot(p,name):
    if args.artifacts: p.screenshot(path=args.artifacts/(name+'.png'),full_page=True)

def widths(p,name):
    p.evaluate('document.fonts.ready')
    for width in [320,375,390,430,550,768,801,960,1200,1366,1536]:
        p.set_viewport_size({'width':width,'height':900})
        assert p.evaluate('document.documentElement.scrollWidth')<=width,(name,width)
        if width in [390,1366]: shot(p,name+'-'+str(width))
    audit(p,name)

def radio(p,name,value):
    p.locator('input[name="'+name+'"][value="'+str(value)+'"]').check()

def start(p):
    p.goto(origin+'/field-test/')
    assert p.locator('#begin').is_disabled()
    p.locator('#ready').check()
    p.locator('#begin').click()
    with p.expect_popup() as tab:
        p.locator('#start').click()
    companion=tab.value
    companion.locator('[data-action="compare"]').wait_for()
    assert companion.url==origin+'/app/'
    companion.close()
    p.locator('#stop').click()
    assert p.locator('#real').is_visible()

def submit(p,blocked=False):
    p.locator('#make').click()
    assert p.locator('#warning').inner_text()
    for item,val in [('explained',1),('exported',1),('coached',0),('mistaken',0)]:
        radio(p,item,val)
    if not blocked: radio(p,'useful',1)
    p.locator('#make').click()
    code=p.locator('#code').input_value()
    assert re.fullmatch(r'\d+(\t\d+){17}',code),code
    row=list(map(int,code.split()))
    assert row[0]>=1 and row[1:5]==[1,1,0,0]
    p.locator('#copy').click()
    assert p.evaluate('navigator.clipboard.readText()')==code
    return row[5:]

def select(p,report):
    p.locator('#json').set_input_files({'name':'sensitive filename 424242.json','mimeType':'application/json',
                                      'buffer':json.dumps(report).encode()})
    p.locator('#check:not(:empty)').wait_for()

with sync_playwright() as pw:
    browser=pw.chromium.launch(executable_path=shutil.which('chromium'))
    ctx=browser.new_context(permissions=['clipboard-read','clipboard-write'], service_workers='block')
    ctx.set_default_timeout(6500)
    ctx.route('**/*',respond)
    if args.axe:
        ctx.route(origin+'/axe.js',lambda route: route.fulfill(path=args.axe,content_type='application/javascript'))
    ctx.on('page',stop_on_error)
    p=ctx.new_page()
    p.goto(origin+'/')
    widths(p,'home')
    external={link.get_attribute('href') for link in p.locator('a[href^="https://"]').all()}
    assert external=={'https://github.com/knightssav/aftercell','https://github.com/knightssav',
                      'https://savageaistudios.com/','https://aftercell-field.vercel.app/'},external
    assert p.locator('meta[property="og:image"]').get_attribute('content')=='https://aftercell-xlsx.vercel.app/payouts.png'
    for price in range(25,101):
        p.locator('#price').fill(str(price))
        assert p.locator('#pct').inner_text()==f'${35000+144*(price-50):,}'
        assert p.locator('#flat').inner_text()==f'${35000+160*(price-50):,}'
        assert p.locator('#gap').inner_text()==f'${16*abs(price-50):,}'
    p.locator('#reset').click()
    assert p.locator('#gap').inner_text()=='$0'
    p.locator('[data-price="75"]').click()
    assert p.locator('#gap').inner_text()=='$400'
    print('OK all 76 price changes, preset buttons and reset')
    p.goto(origin+'/#price=43')
    p.locator('#gap',has_text='$112').wait_for()
    assert p.locator('#price').input_value()=='43'
    p.locator('#price').fill('64')
    assert p.url==origin+'/#price=64'
    p.locator('#copy').click()
    p.get_by_text('Link copied',exact=True).wait_for()
    assert p.evaluate('navigator.clipboard.readText()')=='https://aftercell-xlsx.vercel.app/#price=64'
    p.locator('#reset').click()
    assert p.url==origin+'/#price=50'
    assert p.locator('#copy').inner_text()=='Copy price link'
    for bad in ['#price=24','#price=101','#price=60.1','#price=65&label=private','#price=025','#price=75%20']:
        p.goto(origin+'/'+bad)
        p.locator('#copy').click()
        p.get_by_text('Link copied',exact=True).wait_for()
        assert p.evaluate('navigator.clipboard.readText()')=='https://aftercell-xlsx.vercel.app/#price=50'
    blocked=ctx.new_page()
    blocked.add_init_script("Object.defineProperty(navigator,'clipboard',{value:undefined})")
    blocked.goto(origin+'/#price=100')
    blocked.locator('#copy').click()
    assert blocked.locator('#sample-url').input_value()=='https://aftercell-xlsx.vercel.app/#price=100'
    blocked.locator('#reset').click()
    assert blocked.locator('#manual').is_hidden() and not blocked.locator('#sample-url').input_value()
    blocked.close()
    print('OK price-only links, fresh opens, unsafe fragments excluded and manual copy fallback')
    p.locator('a[href="/press/"]').click()
    assert p.url==origin+'/press/'
    widths(p,'press')
    assert p.locator('video').get_attribute('preload')=='none'
    assert p.locator('video source').get_attribute('src')=='/Aftercell-Short.mp4'
    assert p.locator('a[href="/Aftercell-Media.zip"][download]').count()==1
    assert p.locator('a[href="/The-400-Question.pdf"]').count()==2
    p.locator('#copy-caption').click()
    p.get_by_text('Caption and link copied',exact=True).wait_for()
    saved=p.evaluate('navigator.clipboard.readText()')
    assert saved==p.locator('#caption').inner_text() and saved.endswith('https://aftercell-xlsx.vercel.app/#price=75')
    blocked=ctx.new_page()
    blocked.add_init_script("Object.defineProperty(navigator,'clipboard',{value:undefined})")
    blocked.goto(origin+'/press/')
    blocked.locator('#copy-caption').click()
    assert blocked.evaluate('getSelection().toString()')==saved
    blocked.close()
    print('OK media resources and accessible text copy fallback')
    for path,name in [('/evidence/','evidence'),('/field-test/','field-test')]:
        p.goto(origin+path)
        widths(p,name)
    start(p)
    radio(p,'opened',1)
    data={'schema':'aftercell/observations/1','mode':'automatic',
          'counts':{'attempts':15,'pending':5,'questions':1,'exceptions':0,'withheld':0}}
    for bad in [dict(data,mode='assisted'),dict(data,name='demo'),dict(data,counts={'pending':'9'}),
                dict(data,counts=dict(data['counts'],attempts=-1)),dict(data,counts=dict(data['counts'],info='X'))]:
        select(p,bad)
        assert p.locator('#check.problem').is_visible() and p.locator('#finish').is_hidden()
    select(p,data)
    assert submit(p)==[1,1,15,5]+[0]*9
    widths(p,'return')
    radio(p,'coached',1)
    assert p.locator('#report').is_hidden() and p.locator('#code').input_value()==''
    start(p)
    radio(p,'opened',0)
    assert submit(p,True)==[0]*13
    start(p)
    radio(p,'opened',1)
    counts=dict(original=20,attempts=15,passed=15,pending=5,checks=80,on_constant=0,
        edit_miss=0,unverified=0,cache_mismatch=0,uninformative=0,missing=0,nonnumeric=0,budgetExceeded=False)
    select(p,dict(schema='aftercell/score/1',mode='automatic',counts=counts))
    assert submit(p)==[1,1,15,5,20,15,0,0,0,0,0,80,0]
    assert not errors,errors[:10]
    assert not ctx.cookies()
    assert p.evaluate('localStorage.length+sessionStorage.length')==0
    print('OK XLSX, values-only and blocked runs. Rejected assisted, extra and invalid fields.')
    print('OK no requests outside static assets, storage or page errors.')
    browser.close()
