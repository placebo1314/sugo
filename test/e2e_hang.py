# Súgó: a felvett hang (hangcsomag) betöltése és lejátszása fej nélküli Chrome-ban.
# Használat: python3 test/e2e_hang.py <csomag.json> <sugo-hang.bin>   (előtte: python3 -m http.server 8765 a repo gyökerében)
import sys, json, time
from playwright.sync_api import sync_playwright
pack, hang = sys.argv[1:3]
with sync_playwright() as p:
    b = p.chromium.launch(executable_path='/usr/bin/google-chrome', headless=True, args=['--autoplay-policy=no-user-gesture-required'])
    pg = b.new_page(viewport={'width': 390, 'height': 800})
    errs = []
    pg.on('console', lambda m: errs.append(m.text) if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(str(e)))
    pg.goto('http://localhost:8765/index.html?mock=1&speed=1')
    pg.wait_for_function('window.__sugo && window.__sugo.ready')
    pg.set_input_files('#pFile', pack); time.sleep(3)
    pg.set_input_files('#hFile', hang)
    pg.wait_for_function('__sugo.engine.loaded', timeout=60000)
    r = pg.evaluate("""async () => {
      const e = __sugo.engine, out = {clips: e.index.size};
      const play = async (text, opts) => { const t = performance.now(); await e.speak(text, opts); return Math.round(performance.now() - t); };
      out.ferfi = await play('Hát, akkor ez én vagyok.', {kind: 'ferfi', rate: 1});
      out.no = await play('Nem hiszem el, hogy mindebből kimaradok.', {kind: 'no', rate: 1});
      out.gyors = await play('Nem hiszem el, hogy mindebből kimaradok.', {kind: 'no', rate: 1.6});
      const t = performance.now(); const pr = e.speak('Nem hiszem el, hogy mindebből kimaradok.', {kind: 'no', rate: 1});
      setTimeout(() => e.cancel(), 300); await pr; out.megszakitva = Math.round(performance.now() - t);
      out.ismeretlen = await play('Ez a mondat biztosan nincs a csomagban.', {kind: 'ferfi', rate: 1});
      out.hits = e.hits; out.misses = e.misses; out.info = document.getElementById('clipInfo').textContent;
      return out; }""")
    print(json.dumps(r, ensure_ascii=False))
    pg.reload(); pg.wait_for_function('window.__sugo && window.__sugo.ready')
    print('újratöltés után megmaradt:', pg.evaluate('__sugo.engine.loaded && __sugo.engine.index.size'))
    print('hibák:', errs)
    b.close()
