"""Súgó: YouTube (DownSub) feliratfájl(ok) -> sorrendtartó szövegkönyv-csomag.
Használat:
  python3 tools/szovegkonyv_epito.py kimenet.json felirat1.txt [felirat2.txt ...] [--ford regi_csomag.json ...] [--tabla forditasok.tsv ...]
--tabla: angol<TAB>magyar | változat2 | ... soronként; a változatokat az app váltogatja (gyakori fordulatok).
A még fordítás nélküli egyedi mondatok listája a kimenet mellé kerül: <kimenet>.hianyzo.txt
Minden feliratfájl külön forrás (s), a sorok az eredeti sorrendben maradnak: az app ebből ismeri fel,
melyik jelenetnél tartunk, és előre fordítja a következő sorokat. A --ford csomag(ok)ból átveszi a kész
magyar fordításokat. A kész csomag NE kerüljön nyilvános repóba: a játék szövege a kiadóé."""
import json, re, sys

def norm(s): return re.sub(r'[^a-z0-9]+', ' ', s.lower()).strip()

def clean(t):
    t = re.sub(r'\[\s*_+\s*\]', ' ', t.replace('\xa0', ' '))
    t = re.sub(r'\[[a-z ,]+\]', ' ', t)
    t = re.sub(r'\b(Heat\.\s*)+', ' ', t)
    t = re.sub(r'((again|okay)[ .]*){4,}', ' ', t, flags=re.I)
    t = re.sub(r"\b([A-Z]{2,}[A-Z' ]*)\b", lambda m: m.group(1).lower(), t)
    t = re.sub(r'\s+([,.?!])', r'\1', t)
    return re.sub(r'\s+', ' ', t).strip(' ,')

def sentences(path):
    turns, cur = [], None
    for raw in open(path, encoding='utf-8').read().splitlines():
        s = raw.strip()
        if not s: continue
        new = s.startswith('>>'); s = s.lstrip('>').strip()
        if new or cur is None:
            if cur: turns.append(cur)
            cur = s
        else: cur += ' ' + s
    if cur: turns.append(cur)
    out, prev = [], None
    for ti, t in enumerate(turns):
        for sent in re.split(r'(?<=[.?!])\s+(?=[A-Za-z"\'])', clean(t)):
            sent = sent.strip(' ,')
            if not sent: continue
            if sent[0].islower(): sent = sent[0].upper() + sent[1:]
            sent = re.sub(r'\bi\b', 'I', sent)
            words = re.findall(r"[A-Za-z']+", sent)
            if not words or (len(words) == 1 and (len(words[0]) < 3 or norm(sent) in ('mhm', 'huh', 'uhhuh', 'heat', 'again'))): continue
            if norm(sent) == prev: continue
            prev = norm(sent); out.append((sent, ti))
    return out

args = sys.argv[1:]
outp, subs, olds, tabs, mode = args[0], [], [], [], 'sub'
for a in args[1:]:
    if a in ('--ford', '--tabla'): mode = a; continue
    {'sub': subs, '--ford': olds, '--tabla': tabs}[mode].append(a)
hu, phr = {}, {}
for f in tabs:
    for row in open(f, encoding='utf-8'):
        if '\t' not in row: continue
        en, h = row.rstrip('\n').split('\t', 1)
        alts = [x.strip() for x in h.split('|') if x.strip() and x.strip() != '-']
        if not alts: continue
        hu[norm(en)] = alts[0]
        if len(alts) > 1: phr[norm(en)] = alts
for f in olds:
    for l in json.load(open(f, encoding='utf-8')).get('lines', []):
        if l.get('hu'): hu.setdefault(norm(l['en']), l['hu'])
# [VÁLTOZÁS v5] elmosódott kitöltés: a különböző feliratok ugyanazt a mondatot kicsit másképp írják le
# ("You're pretty mean and also crazy." / "You're pretty mean. You're also crazy."); ha egy kész
# fordítás nagyon hasonló angol mondathoz tartozik, átveszi
import difflib
tok_idx = {}
for k in hu:
    for w in set(k.split()):
        if len(w) > 3: tok_idx.setdefault(w, []).append(k)
def fuzzy(k):
    ws = [w for w in set(k.split()) if len(w) > 3]
    if len(ws) < 2: return None
    votes = {}
    for w in ws:
        for c in tok_idx.get(w, [])[:400]: votes[c] = votes.get(c, 0) + 1
    best, bs = None, 0.0
    for c, v in sorted(votes.items(), key=lambda x: -x[1])[:15]:
        if v < len(ws) * 0.6: break
        r = difflib.SequenceMatcher(None, k, c).ratio()
        if r > bs: best, bs = c, r
    return best if bs >= 0.9 else None
fz_cache = {}
lines = []
for si, f in enumerate(subs):
    for sent, ti in sentences(f):
        l = {'en': sent, 's': si, 't': ti}
        k = norm(sent)
        if k in hu: l['hu'] = hu[k]
        else:
            if k not in fz_cache: fz_cache[k] = fuzzy(k)
            if fz_cache[k]: l['hu'] = hu[fz_cache[k]]
        lines.append(l)
chars = {n: {'kind': k} for n, k in [
    ('Jason', 'ferfi'), ('Lucia', 'no'), ('Cal', 'ferfi'), ('Brian', 'ferfi'), ('Donnie', 'ferfi'), ('Lori', 'no'),
    ('Andy', 'no'), ('Cat', 'no'), ('Matia', 'ferfi'), ('Mandy', 'no'), ('Shirley', 'no'), ('Stephanie', 'no'),
    ('Kenton', 'ferfi'), ('Bert', 'ferfi'), ('Andrew', 'ferfi'), ('Joey', 'ferfi'), ('Arnold', 'ferfi'), ('Todd', 'ferfi')]}
# a gyakori szereplők egyedi hangja: (hangmagasság, saját tempó)
for n, (pi, ra) in {'Jason': (0.8, 1.0), 'Lucia': (1.3, 1.0), 'Cal': (0.97, 1.1), 'Brian': (0.55, 0.92), 'Donnie': (0.68, 1.08),
                    'Lori': (1.12, 0.95), 'Andy': (1.5, 1.0), 'Cat': (1.42, 1.0), 'Matia': (0.88, 1.05), 'Mandy': (1.65, 1.08),
                    'Shirley': (1.08, 0.9), 'Stephanie': (1.2, 0.95), 'Kenton': (0.62, 1.0), 'Bert': (0.5, 1.0),
                    'Andrew': (0.92, 1.0), 'Joey': (0.72, 1.0), 'Arnold': (0.85, 1.1), 'Todd': (0.78, 1.0)}.items():
    chars[n]['pitch'] = pi; chars[n]['rate'] = ra
json.dump({'game': 'GTA 6 szövegkönyv (magán)', 'note': 'Magánhasználatra. Nem kerülhet nyilvános helyre.',
           'sources': len(subs), 'characters': chars, 'phr': phr, 'lines': lines},
          open(outp, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
miss = list(dict.fromkeys(l['en'] for l in lines if 'hu' not in l))
open(outp.rsplit('.', 1)[0] + '.hianyzo.txt', 'w', encoding='utf-8').write('\n'.join(miss))
print(len(lines), 'sor,', sum(1 for l in lines if 'hu' in l), 'kész fordítással,', len(miss), 'egyedi hiányzó,', len(phr), 'változatos fordulat,', len(subs), 'forrásból')
