#!/usr/bin/env python3
# Súgó: a wiki-átirat sorai (pontos szöveg + beszélő) a csomag elejére, saját jelenetként, szereposztással.
# Használat: python3 tools/wiki_csomagba.py be.json sorok.json uniq.json ki.json wk_*.tsv
import sys, json
src, sorok, uniq, out = sys.argv[1:5]
pack = json.load(open(src, encoding='utf-8')); rows = json.load(open(sorok, encoding='utf-8')); u = json.load(open(uniq, encoding='utf-8'))
hu = {}
for f in sys.argv[5:]:
    for r in open(f, encoding='utf-8'):
        if '\t' in r: i, h = r.rstrip('\n').split('\t', 1); hu[u[int(i)]] = h.strip()
NAME = {'Stefanie Gates': 'Stefanie'}
missions, new = {}, []
for r in rows:
    c = 100000 + missions.setdefault(r['m'], len(missions))
    sp = NAME.get(r['sp'], r['sp'])
    for en in dict.fromkeys([r['en'], r.get('alt', r['en'])]):
        l = {'en': en, 's': 99, 't': len(new), 'c': c, 'k': 1, 'sp': sp}
        if r['en'] in hu: l['hu'] = hu[r['en']]
        new.append(l)
pack['lines'] = new + pack['lines']
pack['scenes'] = pack.get('scenes', 0) + len(missions)
# szereposztás: m = Imre alap, f = Anna alap, r2..r10 = a hangpróba receptjei
CAST = {'Jason': 'm', 'Lucia': 'f', 'Cal': 'r3', 'Donnie': 'r4', 'Brian': 'r2', 'CO Wilson': 'r2', 'CO Johnson': 'r4', 'Cop': 'r2',
        'Stefanie': 'r7', 'Stefanie Gates': 'r7', 'Yolanda': 'r8', 'Antonia': 'r6', 'Zoey': 'r7', 'Lexa': 'r6', 'Waitress': 'r6',
        'Customer': 'r3', 'Teller': 'r7', 'Local': 'r4', 'Manager': 'r2', 'Paramedic': 'r4', 'Security Guard': 'r2',
        'Man': 'r9', 'Automated Voice': 'r10',
        # [v11] a képernyőn látott névalakok (a YouTube-felirat "Cat"-nek hallja, a játék "Kat"-nak írja)
        'Kat': 'r6', 'Mattia': 'r3'}
pack['cast'] = {**CAST, **pack.get('cast', {})}
FEM = {'f', 'r6', 'r7', 'r8', 'r10'}
ch = pack.setdefault('characters', {})
for n, r in CAST.items():
    ch.setdefault(n, {'kind': 'no' if r in FEM else 'ferfi', 'pitch': 1.0, 'rate': 1.0})
json.dump(pack, open(out, 'w', encoding='utf-8'), ensure_ascii=False, separators=(',', ':'))
print(len(new), 'wiki-sor a csomag elején,', sum(1 for l in new if l.get('hu')), 'fordítással;', len(missions), 'küldetés; összes sor:', len(pack['lines']))
