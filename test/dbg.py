import sys, time, base64
from playwright.sync_api import sync_playwright
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=[
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', f'--use-file-for-fake-video-capture={sys.argv[1]}'])
    pg = b.new_context(viewport={'width': 390, 'height': 800}, permissions=['camera']).new_page()
    pg.goto('http://localhost:8765/index.html?mock=1&src=camera')
    pg.wait_for_function('window.__sugo && window.__sugo.ready')
    pg.click('#btnStart'); time.sleep(float(sys.argv[2]))
    r = pg.evaluate("""async () => { const v=document.getElementById('video'); const c=__sugo.grabRoi(); const url=c.toDataURL('image/png');
      const w=await __sugo.getWorker(); const {data}=await w.recognize(c); return {vw:v.videoWidth,vh:v.videoHeight,cw:c.width,ch:c.height,url,text:data.text,conf:data.confidence}; }""")
    pg.screenshot(path='/home/claude/shot_dbg.png')
    open('/home/claude/grab.png','wb').write(base64.b64decode(r['url'].split(',')[1])); del r['url']; print(r)
    b.close()
