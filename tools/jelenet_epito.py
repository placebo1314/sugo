"""Súgó: több végigjátszás feliratából jelenetekre bontott szövegkönyv-csomag.

Használat:
  python3 tools/jelenet_epito.py kimenet.json felirat1.txt felirat2.txt ... --tabla forditasok.tsv

Elv:
- A legtöbb mondatot tartalmazó felirat a gerinc; a többit ehhez igazítja (elmosódott egyezéssel,
  mert az automatikus felirat ugyanazt a mondatot másképp írja le).
- Amit legalább két végigjátszás UGYANABBAN A SORRENDBEN tartalmaz, az megerősített story-sor.
  Az egymáshoz közeli megerősített sorok egy jelenetet adnak, saját kezdettel és véggel (c mező).
- Ha egy jelenetből az egyik felvételben néhány sor hiányzik, a másikból bekerül.
- A gyakran, szétszórtan ismétlődő rövid sorok (rendőrrádió, járókelők) nem jelenet, hanem
  fordulat: a fordulattáblából kapnak változatokat.
- A kicsillagozott káromkodás helyén ✱ marad, hogy a fordítás tudjon róla.
- A hiányzó (még fordítatlan) mondatok listája prioritás szerint: előbb a jelenetek, időrendben.
A kész csomag NE kerüljön nyilvános repóba: a játék szövege a kiadóé."""
import collections, difflib, json, re, sys

def norm(s): return re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()
def key(s): return norm(s.replace('✱', ' '))

TAG = re.compile(r'\[(?!\s*_)[^\]]*\]')
CENS = re.compile(r'\[\s*_+\s*\]')

# [VÁLTOZÁS v7] YouTube automatikus VTT (yt-dlp): gördülő felirat. Minden rendes cue 2. sora az új szöveg,
# a 10 ms-os cue-k csak az átgördítést jelzik. Visszaad: [(másodperc, sor)], a sor elején '>>' = új beszélő.
import html
TS = re.compile(r'(\d+):(\d\d):(\d\d)\.(\d+) --> (\d+):(\d\d):(\d\d)\.(\d+)')
def vtt_lines(path):
    out, cur, t0, dur = [], None, 0.0, 0.0
    def flush():
        if cur is None or dur < 0.05 or len(cur) < 2: return
        txt = html.unescape(re.sub(r'<[^>]+>', '', cur[-1])).replace('\xa0', ' ').strip()
        if txt: out.append((t0, txt))
    for raw in open(path, encoding='utf-8').read().splitlines():
        m = TS.match(raw)
        if m:
            flush()
            g = [int(x) for x in m.groups()]
            t0 = g[0] * 3600 + g[1] * 60 + g[2] + g[3] / 1000
            dur = g[4] * 3600 + g[5] * 60 + g[6] + g[7] / 1000 - t0
            cur = []
        elif cur is not None and raw != '': cur.append(raw)
    flush()
    return out

def txt_lines(path):
    return [(None, r.strip()) for r in open(path, encoding='utf-8').read().replace('\xa0', ' ').splitlines() if r.strip()]

def sentences(path):
    """[(mondat, beszélőváltás-sorszám, másodperc|None)] — a '>>' új beszélőt jelöl."""
    turns, cur, ct = [], None, None
    for tm, s in (vtt_lines(path) if path.lower().endswith('.vtt') else txt_lines(path)):
        new = s.startswith('>>'); s = s.lstrip('>').strip()
        if not s: continue
        if new or cur is None:
            if cur: turns.append((cur, ct))
            cur, ct = s, tm
        elif tm is not None and ct is not None and tm - ct > 20:   # hosszú csend: új kör
            turns.append((cur, ct)); cur, ct = s, tm
        else: cur += ' ' + s
    if cur: turns.append((cur, ct))
    out, prev = [], None
    for ti, (t, tm) in enumerate(turns):
        t = TAG.sub(' ', t)
        t = CENS.sub(' ✱ ', t)
        t = re.sub(r'\b(Heat\.\s*)+', ' ', t)
        t = re.sub(r'((again|okay)[ .]*){4,}', ' ', t, flags=re.I)
        t = re.sub(r"\b([A-Z]{2,}[A-Z' ]*)\b", lambda m: m.group(1).lower(), t)   # CSUPA NAGY = kiabálás
        t = re.sub(r'(✱\s*){2,}', '✱ ', t)
        t = re.sub(r'\s+([,.?!])', r'\1', t)
        t = re.sub(r'\s+', ' ', t).strip(' ,')
        for s in re.split(r'(?<=[.?!])\s+(?=[A-Za-z"\'✱])', t):
            s = s.strip(' ,')
            if not s: continue
            if s[0].islower(): s = s[0].upper() + s[1:]
            s = re.sub(r'\bi\b', 'I', s)
            words = re.findall(r"[A-Za-z']+", s)
            if not words and '✱' not in s: continue
            if len(words) == 1 and '✱' not in s and (len(words[0]) < 3 or norm(s) in ('mhm', 'huh', 'uhhuh', 'heat', 'again')): continue
            if key(s) == prev and '✱' not in s: continue
            prev = key(s); out.append((s, ti, tm))
    return out

# ---------- argumentumok ----------
args = sys.argv[1:]
outp, subs, tabs, mode = args[0], [], [], 'sub'
for a in args[1:]:
    if a == '--tabla': mode = 'tabla'; continue
    (subs if mode == 'sub' else tabs).append(a)

src = [sentences(f) for f in subs]
bb = max(range(len(src)), key=lambda i: len(src[i]))           # gerinc

# ---------- klaszterek: ugyanaz a mondat a különböző feliratokban ----------
cl_of_key, reps, tok = {}, [], collections.defaultdict(list)
def cluster(k):
    if k in cl_of_key: return cl_of_key[k]
    ws = [w for w in set(k.split()) if len(w) > 3]
    best, bs = None, 0.0
    if len(ws) >= 2:
        votes = collections.Counter()
        for w in ws:
            for c in tok.get(w, ())[-300:]: votes[c] += 1
        for c, v in votes.most_common(10):
            if v < len(ws) * 0.5: break
            r = difflib.SequenceMatcher(None, k, reps[c]).ratio()
            if r > bs: best, bs = c, r
    if best is not None and bs >= 0.82:
        cl_of_key[k] = best; return best
    cid = len(reps); reps.append(k); cl_of_key[k] = cid
    for w in ws: tok[w].append(cid)
    return cid

seqs = [[cluster(key(x[0])) if key(x[0]) else -1 - i for i, x in enumerate(S)] for S in src]
variants = collections.defaultdict(collections.Counter)
for si, S in enumerate(src):
    for x, c in zip(S, seqs[si]): variants[c][x[0]] += 1 + (si == bb) * 0.5

# ---------- igazítás a gerinchez ----------
# [VÁLTOZÁS v7] A játék nyílt világú: két végigjátszás más sorrendben veszi a küldetéseket, ezért nem
# globális diff, hanem helyi láncok: jellegzetes közös mondatból indul, és addig nyúlik, amíg a két
# felvétel (legfeljebb 3 sor kihagyással) együtt halad.
B = seqs[bb]
confirmed = [0] * len(B)                 # hány MÁSIK végigjátszás erősíti meg
inserts = collections.defaultdict(list)  # gerinc-pozíció után beszúrandó (forrás, index)
used = [set() for _ in src]
cntB = collections.Counter(B)
posB = collections.defaultdict(list)
for p, c in enumerate(B): posB[c].append(p)
def distinct(c):
    # jellegzetes sor: legalább 4 szó, és nem ismétlődik sokszor a gerincben (az "Okay." senkit sem azonosít)
    if c < 0 or cntB[c] > 3: return False
    return len(reps[c].split()) >= 4
strong = [0] * len(B)
SKIP = 4
def chain(O, a, b):
    pairs = [(a, b)]
    i, j = a, b
    while True:
        best = None
        for d in range(2, 2 * SKIP + 1):          # di + dj növekvő sorrendben
            for di in range(1, min(SKIP, d - 1) + 1):
                dj = d - di
                if dj > SKIP or i + di >= len(O) or j + dj >= len(B): continue
                if O[i + di] >= 0 and O[i + di] == B[j + dj]: best = (di, dj); break
            if best: break
        if not best: break
        i += best[0]; j += best[1]; pairs.append((i, j))
    return pairs
for oi, O in enumerate(seqs):
    if oi == bb: continue
    taken_b = set()
    a = 0
    while a < len(O):
        c = O[a]
        if a in used[oi] or not distinct(c): a += 1; continue
        best = None
        for b in posB[c]:
            if b in taken_b: continue
            pr = chain(O, a, b)
            if best is None or len(pr) > len(best): best = pr
        if not best or len(best) < 2: a += 1; continue
        for (i, j), nxt in zip(best, best[1:] + [None]):
            confirmed[j] += 1; used[oi].add(i); taken_b.add(j)
            if distinct(B[j]): strong[j] += 1
            if nxt and nxt[1] - j == 1 and 2 <= nxt[0] - i <= SKIP:   # a gerincből kimaradt 1-3 sor
                for x in range(i + 1, nxt[0]): inserts[j].append((oi, x)); used[oi].add(x)
        a = best[-1][0] + 1

# ---------- jelenetek ----------
GAP, MINCONF, TGAP = 6, 2, 90   # TGAP: ennyi másodperc csend a gerincben jelenethatár
scene_of = [None] * len(B)
scenes, cur, last_conf, nconf = [], None, -99, 0
def close():
    global cur, nconf
    if cur is not None and nconf >= MINCONF:
        sid = len(scenes)
        a, b = cur, last_conf
        while a > 0 and confirmed[a - 1] and scene_of[a - 1] is None and cur - a < 3: a -= 1
        while b + 1 < len(B) and confirmed[b + 1] and b - last_conf < 3: b += 1
        for p in range(a, b + 1): scene_of[p] = sid
        scenes.append({'id': sid, 'from': a, 'to': b, 'conf': nconf})
    cur, nconf = None, 0
for p, c in enumerate(strong):          # csak jellegzetes, megerősített sor indít vagy hosszabbít jelenetet
    if not c: continue
    tp, tl = src[bb][p][2], (src[bb][last_conf][2] if last_conf >= 0 else None)
    if cur is not None and (p - last_conf > GAP + 1 or (tp is not None and tl is not None and tp - tl > TGAP)): close()
    if cur is None: cur = p
    last_conf = p; nconf += 1
close()

# ---------- fordulatok (szétszórtan ismétlődő rövid sorok) ----------
cnt = collections.Counter(B)
pos_of = collections.defaultdict(list)
for p, c in enumerate(B): pos_of[c].append(p)
def is_bark(c):
    if cnt[c] < 3 or c < 0: return False
    rep = variants[c].most_common(1)[0][0]
    if len(re.findall(r"[A-Za-z']+", rep)) > 9: return False
    ps = pos_of[c]
    return max(ps) - min(ps) > 500   # a játék különböző pontjain

# ---------- fordítási tábla ----------
hu, phr, hu_sw = {}, {}, {}
fem = set()
def swkey(s): return norm(s.replace('✱', ' xswx '))
for f in tabs:
    for row in open(f, encoding='utf-8'):
        if '\t' not in row: continue
        en, h = row.rstrip('\n').split('\t', 1)
        h, _, g = h.partition('\t')          # [VÁLTOZÁS v8] 3. oszlop: f = női beszélő
        alts = [x.strip() for x in h.split('|') if x.strip() and x.strip() != '-']
        if not alts: continue
        if g.strip() == 'f' and len(key(en).split()) >= 3: fem.add(swkey(en))
        if '✱' in en: hu_sw[swkey(en)] = alts[0]          # káromkodásos változat külön
        elif key(en) not in hu or True: hu[key(en)] = alts[0]
        if len(alts) > 1: phr[key(en)] = alts
hu_by_cl = {}
for k, h in hu.items():
    c = cluster(k) if k else None
    if c is not None and c not in hu_by_cl: hu_by_cl[c] = h

def canon(c, fallback):
    if c < 0: return fallback
    return variants[c].most_common(1)[0][0]

# ---------- kimenet ----------
lines, emitted = [], set()
def emit(text, s, t, c_id, scene, conf):
    l = {'en': text, 's': s, 't': t}
    if scene is not None: l['c'] = scene
    if conf: l['k'] = 1
    h = (hu_sw.get(swkey(text)) if '✱' in text else None) or hu.get(key(text)) or (hu_by_cl.get(c_id) if c_id is not None and c_id >= 0 else None)
    if h: l['hu'] = h
    if swkey(text) in fem: l['g'] = 'f'
    lines.append(l); emitted.add(c_id)
for p, c in enumerate(B):
    s, t, _ = src[bb][p]
    emit(canon(c, s), bb, t, c, scene_of[p], confirmed[p])
    for oi, a in inserts.get(p, ()):
        emit(src[oi][a][0], oi, t, seqs[oi][a], scene_of[p], 0)
# [VÁLTOZÁS v7] a többi felirat egyedi sorai: csak másik TELJES végigjátszásból (ott lehet kihagyott
# küldetés); a rövid, kommentáros videók meg nem erősített sorai kommentár, kimaradnak.
# Itt is jelenetekbe kerülnek: a forráson belüli egymás utáni sorok, csend vagy gerinc-egyezés a határ.
next_scene = len(scenes)
for oi, S in enumerate(src):
    if oi == bb or len(S) < len(B) * 0.5: continue
    run, last_a, last_t = [], -9, None
    def flush_run():
        global next_scene
        keep = [r for r in run if r[3] not in emitted]
        if len(run) >= 3 and keep:
            sid = next_scene; next_scene += 1
            for s_, t_, a_, c_ in run:
                if c_ in emitted and c_ >= 0 and cntB[c_] > 0: continue
                emit(s_, oi, t_, c_, sid, 0)
        else:
            for s_, t_, a_, c_ in keep: emit(s_, oi, t_, c_, None, 0)
    for a, (s, t, tm) in enumerate(S):
        if a in used[oi]:
            if run: flush_run(); run = []
            continue
        if run and (a != last_a + 1 or (tm is not None and last_t is not None and tm - last_t > TGAP)):
            flush_run(); run = []
        run.append((s, t, a, seqs[oi][a])); last_a, last_t = a, tm
    if run: flush_run()

chars = {n: {'kind': k} for n, k in [
    ('Jason', 'ferfi'), ('Lucia', 'no'), ('Cal', 'ferfi'), ('Brian', 'ferfi'), ('Donnie', 'ferfi'), ('Lori', 'no'),
    ('Andy', 'no'), ('Cat', 'no'), ('Matia', 'ferfi'), ('Mandy', 'no'), ('Shirley', 'no'), ('Stephanie', 'no'),
    ('Kenton', 'ferfi'), ('Bert', 'ferfi'), ('Andrew', 'ferfi'), ('Joey', 'ferfi'), ('Arnold', 'ferfi'), ('Todd', 'ferfi')]}
for n, (pi, ra) in {'Jason': (0.8, 1.0), 'Lucia': (1.3, 1.0), 'Cal': (0.97, 1.1), 'Brian': (0.55, 0.92), 'Donnie': (0.68, 1.08),
                    'Lori': (1.12, 0.95), 'Andy': (1.5, 1.0), 'Cat': (1.42, 1.0), 'Matia': (0.88, 1.05), 'Mandy': (1.65, 1.08),
                    'Shirley': (1.08, 0.9), 'Stephanie': (1.2, 0.95), 'Kenton': (0.62, 1.0), 'Bert': (0.5, 1.0),
                    'Andrew': (0.92, 1.0), 'Joey': (0.72, 1.0), 'Arnold': (0.85, 1.1), 'Todd': (0.78, 1.0)}.items():
    chars[n]['pitch'] = pi; chars[n]['rate'] = ra
json.dump({'game': 'GTA 6 szövegkönyv (magán)', 'note': 'Magánhasználatra. Nem kerülhet nyilvános helyre.',
           'format': 2, 'sources': len(subs), 'characters': chars, 'phr': phr,
           'scenes': next_scene,
           'lines': lines},
          open(outp, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))

# ---------- hiányzók, prioritással ----------
miss, seen = [], set()
def want(l, tag):
    k = key(l['en'])
    if 'hu' in l or not k or k in seen: return
    seen.add(k); miss.append(f"{tag}\t{l.get('c', '')}\t{l['en']}")
for l in lines:
    if 'c' in l: want(l, 'J')                      # jelenetsor
for l in lines:
    if 'c' not in l and l['s'] == bb and is_bark(cluster(key(l['en'])) if key(l['en']) else -1): want(l, 'F')  # fordulat
for l in lines:
    if 'c' not in l: want(l, 'E')                  # egyéb
open(outp.rsplit('.', 1)[0] + '.hianyzo.tsv', 'w', encoding='utf-8').write('\n'.join(miss))

insc = sum(len(v) for v in inserts.values())
inscene = sum(1 for x in scene_of if x is not None)
print(f'{len(lines)} sor, {sum(1 for l in lines if "hu" in l)} kész fordítással, {len(src)} forrásból (gerinc: {subs[bb]})')
print(f'{len(scenes)} megerősített jelenet (+{next_scene - len(scenes)} csak a másik teljes végigjátszásból), {inscene} gerincsor jelenetben ({inscene * 100 // max(1, len(B))}%), {insc} sor pótolva más felvételből')
print(f'hiányzó egyedi mondat: {len(miss)} (jelenet: {sum(m.startswith("J") for m in miss)}, fordulat: {sum(m.startswith("F") for m in miss)}, egyéb: {sum(m.startswith("E") for m in miss)})')
