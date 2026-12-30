"""Offline browser check. Intercept all URLs and use an in-memory test service."""
from pathlib import Path
from urllib.parse import urlparse
import json,shutil,subprocess,sys
from playwright.sync_api import sync_playwright

root=Path(__file__).resolve().parents[1]
host='aftercell-field.vercel.app'
origin='https://'+host
errors=[]
posts=[]
output=Path(sys.argv[1]).resolve() if len(sys.argv)>1 else None
if output:output.mkdir(exist_ok=True,parents=True)
axe=Path(sys.argv[2]).resolve() if len(sys.argv)>2 else None
headers={r['key']:r['value'] for r in json.loads((root/'vercel.json').read_text())['headers'][0]['headers']}
proc=subprocess.Popen(['node',str(root/'test/transport.mjs')],stdin=subprocess.PIPE,stdout=subprocess.PIPE,text=True)
def route(r):
    req=r.request
    u=urlparse(req.url)
    if u.netloc!=host or u.query:
        errors.append('unexpected destination '+u.netloc)
        return r.abort()
    if u.path=='/api/field':
        h={**req.all_headers(),'host':host}
        if req.method=='POST':
            assert h['origin']==origin
            assert len(req.post_data)<=384
            assert 'cookie' not in h
            posts.append(json.loads(req.post_data))
        proc.stdin.write(json.dumps(dict(body=req.post_data,method=req.method,headers=h,url=u.path))+'\n')
        proc.stdin.flush()
        response=json.loads(proc.stdout.readline())
        return r.fulfill(**response)
    if u.path=='/axe.js' and axe:return r.fulfill(path=axe,content_type='application/javascript')
    path=root/'public'/(u.path.strip('/') or 'index.html')
    assert path.is_file() and req.method=='GET',u.path
    return r.fulfill(path=path,headers=headers)
def audit(p,tag):
    p.evaluate('document.fonts.ready')
    for width in [320,350,375,390,430,540,720,825,826,960,1024,1280,1440,1680]:
        p.set_viewport_size(dict(width=width,height=920))
        assert p.evaluate('document.documentElement.scrollWidth')<=width,(tag,width)
        if width in [390,1280] and output:
            p.screenshot(path=output/(tag+'-'+str(width)+'.png'),full_page=True)
    if axe:
        if not p.evaluate('!!window.axe'):p.add_script_tag(url=origin+'/axe.js')
        found=p.evaluate("""async ()=> (await axe.run({runOnly:{type:'tag',values:['wcag2a','wcag2aa','wcag21a','wcag21aa']}})).violations.map(v=>[v.id,v.nodes.map(n=>[n.target,n.failureSummary])])""")
        assert not found,(tag,found)
def setup(p):
    p.on('pageerror',lambda e:errors.append(str(e)))
    p.on('console',lambda m:errors.append(m.text[:160]) if m.type=='error' else None)
def new(p):
    p.goto(origin+'/')
    p.get_by_text('places open',exact=False).wait_for()
    assert p.locator('#join').is_disabled()
def enroll(p):
    p.locator('#ready').check()
    assert p.locator('#join').is_disabled()
    p.locator('#consent').check()
    p.locator('#join').click()
    p.locator('#test').wait_for()
def submit(p,text):
    p.locator('#line').fill(text)
    assert p.locator('dl div').count()==18
    assert p.locator('#send').is_disabled()
    p.locator('#agree').check()
    p.locator('#send').click()
    p.locator('#done').wait_for()
def share(p):
    p.locator('#copy-invite').click()
    p.get_by_text('Public invitation copied',exact=True).wait_for()
    t=p.evaluate('navigator.clipboard.readText()')
    assert t.endswith(origin+'/') and '#place=' not in t and '$400' not in t
    p.locator('#share').click()
    assert p.evaluate('window.testShare.url')==origin+'/'
    assert '#place=' not in p.evaluate('JSON.stringify(window.testShare)')
try:
 with sync_playwright() as pw:
    b=pw.chromium.launch(executable_path=shutil.which('chromium'))
    ctx=b.new_context(permissions=['clipboard-read','clipboard-write'],service_workers='block')
    ctx.set_default_timeout(8000)
    ctx.add_init_script("""Object.defineProperty(navigator,'share',{value:async input=>{window.testShare=input}});""")
    ctx.route('**/*',route)
    ctx.on('page',setup)
    p=ctx.new_page()
    new(p)
    assert not posts
    audit(p,'welcome')
    share(p)
    assert not posts
    enroll(p)
    assert len(posts)==1 and set(posts[0])=={'code','action','agree'}
    assert p.locator('#test').get_attribute('href')=='https://aftercell-xlsx.vercel.app/field-test/'
    assert p.locator('#test').get_attribute('rel')=='noopener noreferrer'
    audit(p,'return')
    key=posts[0]['code']
    p.locator('#private summary').click()
    p.locator('#save').click()
    p.get_by_text('Private link copied',exact=True).wait_for()
    private=p.evaluate('navigator.clipboard.readText()')
    assert private==origin+'/#place='+key
    share(p)
    assert len(posts)==1
    p.locator('#line').fill('Confidential row, 22.00, 44.00')
    assert p.locator('#review').is_hidden()
    p.locator('#line').evaluate("""el=>{const t=new DataTransfer();t.setData('text/plain','Private name');el.dispatchEvent(new ClipboardEvent('paste',{clipboardData:t,cancelable:true}))}""")
    assert p.locator('#line').input_value()==''
    assert len(posts)==1
    line='66 1 1 0 0 1 1 15 5 20 15 0 0 0 0 0 80 0'
    p.locator('#line').fill(line)
    p.locator('#agree').check()
    p.locator('#line').fill(line+' 2')
    assert p.locator('#review').is_hidden() and not p.locator('#agree').is_checked()
    assert len(posts)==1
    p.locator('#line').fill(line)
    audit(p,'inspect')
    assert len(posts)==1
    submit(p,line)
    assert posts[1]['row']==list(map(int,line.split())) and set(posts[1])=={'agree','row','code','action'}
    p.locator('#check-in summary').click()
    audit(p,'week')
    p.close()
    resumed=ctx.new_page()
    resumed.goto(private)
    resumed.locator('#resume').wait_for()
    assert resumed.url==origin+'/' and len(posts)==2
    share(resumed)
    resumed.locator('#continue').click()
    resumed.locator('#done').wait_for()
    assert posts[-1]['action']=='resume' and posts[-1]['code']==key
    resumed.locator('#check-in summary').click()
    for n,v in enumerate([1,1,0]):resumed.locator(f'[name=q{n}][value="{v}"]').check()
    resumed.locator('#minutes').fill('-4')
    resumed.locator('#week-consent').check()
    resumed.locator('#week-send').click()
    resumed.locator('#week-saved').wait_for()
    assert posts[-1]['row']==[1,1,0,-4]
    no=ctx.new_page()
    no.add_init_script('Object.defineProperty(navigator,"clipboard",{value:undefined});')
    new(no)
    no.locator('#copy-invite').click()
    assert no.locator('#share-value').input_value().endswith(origin+'/')
    enroll(no)
    no.reload()
    no.locator('#continue').click()
    no.locator('#active').wait_for()
    submit(no,'180 '+' '.join(['0']*17))
    assert posts[-1]['row'][5]==0
    assert not ctx.cookies()
    assert not errors,errors
    print('OK 14 widths, consent, active enrollment, first return, optional follow-up, private resume, link separation, clipboard fallback, failed import, no unintended requests or raw text.')
    b.close()
finally:
 proc.stdin.close()
 proc.wait(5)
