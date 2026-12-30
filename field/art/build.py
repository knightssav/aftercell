"""Render the answer-free social cards and decode the QR at full and half width."""
from pathlib import Path
from base64 import b64encode
import shutil
import qrcode, zxingcpp
from io import BytesIO
from PIL import Image
from playwright.sync_api import sync_playwright

here=Path(__file__).parent.resolve()
public=here.parent/'public'
url='https://aftercell-field.vercel.app/'
code=qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_Q,border=4)
code.add_data(url)
m=code.get_matrix()
path=' '.join(f'M{x} {y}h1v1h-1Z' for y,row in enumerate(m) for x,black in enumerate(row) if black)
qr=f'<svg xmlns="http://www.w3.org/2000/svg" shape-rendering="crispEdges" viewBox="0 0 {len(m)} {len(m)}" role="img" aria-label="Field test link"><path fill="#103f35" d="{path}"/></svg>'
css=(public/'field.css').read_text().split(':root{')[0]
for face in ('manrope','plex'):
    css=css.replace('/'+face+'.woff2','data:font/woff2;base64,'+b64encode((public/(face+'.woff2')).read_bytes()).decode())
html=(here/'invite.html').read_text().replace('@@font',css).replace('@@logo',(public/'mark.svg').read_text()).replace('@@qr',qr)
with sync_playwright() as p:
    browser=p.chromium.launch(executable_path=shutil.which('chromium'))
    for width,height,name in [(1200,630,'volunteer.png'),(1080,1350,'invite.png')]:
        for ratio in (1,.5):
            page=browser.new_page(offline=True,viewport={'width':width,'height':height},device_scale_factor=ratio)
            page.set_content(html)
            if width==1080:page.evaluate("document.body.className='portrait'")
            page.evaluate("document.fonts.ready")
            result=page.evaluate("""()=>{
              const box=s=>document.querySelector(s).getBoundingClientRect();
              return [box('footer').top-box('main').bottom, box('h1').height,box('.brand').right<box('.kicker').left,box('footer span').right<box('footer a').left];
            }""")
            print(name,ratio,result)
            data=page.screenshot()
            dec=zxingcpp.read_barcode(Image.open(BytesIO(data)))
            assert dec and dec.text==url
            if ratio==1:(public/name).write_bytes(data)
            assert result[0]>10 and all(result[2:]) and result[1]<350
            page.close()
    browser.close()
