import sys, time
from playwright.sync_api import sync_playwright
vid = sys.argv[1]; dur = float(sys.argv[2]) if len(sys.argv) > 2 else 31
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=[
        '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', f'--use-file-for-fake-video-capture={vid}'])
    ctx = b.new_context(viewport={'width': 390, 'height': 800}, permissions=['camera'])
    pg = ctx.new_page()
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8765/index.html?mock=1&src=camera')
    pg.wait_for_function('window.__sugo && window.__sugo.ready')
    pg.evaluate("() => { __sugo.cfg.online=false; }")
    pg.click('#btnStart')
    seen = []; t0 = time.time(); shot = False
    while time.time() - t0 < dur:
        time.sleep(0.3)
        s = pg.evaluate("() => [__sugo.ocrSeen, document.getElementById('mOcr').firstElementChild.textContent, document.getElementById('status').textContent]")
        if s[0] and (not seen or seen[-1][0] != s[0]['text']): seen.append((s[0]['text'], s[0]['conf'], s[1]))
        if not shot and time.time() - t0 > 12: pg.screenshot(path='/home/claude/shot_cam.png'); shot = True
    log = pg.evaluate("() => __sugo.log.map(u => [u.name, u.state, u.src||'', u.hu||'', u.en])")
    print('állapot:', s[2], '| hibák:', errs)
    for x in seen: print('  OCR', x)
    for l in log: print('  LOG', l)
    b.close()
