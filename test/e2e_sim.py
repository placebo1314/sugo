import sys, json, time
from playwright.sync_api import sync_playwright
scene = sys.argv[1] if len(sys.argv) > 1 else '0'
mode = sys.argv[2] if len(sys.argv) > 2 else 'vegyes'
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True)
    pg = b.new_page(viewport={'width': 390, 'height': 800})
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8765/index.html?mock=1&speed=1')
    pg.wait_for_function('window.__sugo && window.__sugo.ready')
    pg.evaluate(f"() => {{ __sugo.cfg.scene={scene}; __sugo.cfg.src='sim'; __sugo.cfg.mode='{mode}'; __sugo.cfg.online=false; }}")
    pg.click('#btnStart')
    t0 = time.time()
    maxrate = 1.0; maxlag = 0.0
    while time.time() - t0 < 120:
        time.sleep(0.25)
        r = pg.evaluate("() => ({run: __sugo.running, rate: __sugo.player.rate, lag: __sugo.player.pressure()})")
        maxrate = max(maxrate, r['rate']); maxlag = max(maxlag, r['lag'])
        if not r['run']: break
    log = pg.evaluate("() => __sugo.log.map(u => [u.name, u.state, u.src||'', u.hu||'', u.en])")
    spoken = pg.evaluate("() => __sugo.engine.spoken.map(s => [s.text, s.pitch, s.rate, s.cancelled])")
    print(f'scene {scene} mode {mode}: {time.time()-t0:.1f}s, max tempó {maxrate}, max lemaradás {maxlag:.1f}s, hibák: {errs}')
    for l in log: print('  LOG', l)
    for s in spoken: print('  SAY', s)
    if scene == '0': pg.screenshot(path='/home/claude/shot_sim.png', full_page=True)
    b.close()
