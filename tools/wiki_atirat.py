#!/usr/bin/env python3
# Súgó: GTA Wiki küldetésátirat (MediaWiki XML export) -> beszélővel ellátott sorok.
# A {{line|name=…|dialogue=…}} sablonokat olvassa; a * felsorolás és a <br> külön feliratsor; jelenetleírás kimarad.
# Használat: python3 tools/wiki_atirat.py export.xml ki.json
import sys, re, json, html
import xml.etree.ElementTree as ET
def blocks(t, head='{{line'):
    i = 0; low = t.lower()
    while True:
        i = low.find(head, i)
        if i < 0: return
        d, j = 0, i
        while j < len(t):
            if t.startswith('{{', j): d += 1; j += 2
            elif t.startswith('}}', j):
                d -= 1; j += 2
                if d == 0: break
            else: j += 1
        yield t[i + len(head):j - 2]; i = j
def params(b):
    out, cur, d = [], '', 0
    k = 0
    while k < len(b):
        two = b[k:k + 2]
        if two in ('{{', '[['): d += 1; cur += two; k += 2
        elif two in ('}}', ']]'): d -= 1; cur += two; k += 2
        elif b[k] == '|' and d == 0: out.append(cur); cur = ''; k += 1
        else: cur += b[k]; k += 1
    out.append(cur)
    return {p.split('=', 1)[0].strip().lower(): p.split('=', 1)[1] for p in out if '=' in p}
def clean(s, alt=False):
    s = re.sub(r'\{\{Tooltip\|([^|{}]*)\|([^{}]*)\}\}', (lambda m: m.group(2)) if alt else (lambda m: m.group(1)), s, flags=re.I)
    s = re.sub(r'\[\[(?:[^\]|]*\|)?([^\]]*)\]\]', r'\1', s)
    s = re.sub(r"''\[[^\]]*\]''", ' ', s); s = re.sub(r'\[[a-z][^\]]*\]', ' ', s)
    s = s.replace("'''", '').replace("''", '')
    return re.sub(r'\s+', ' ', s).strip()
out = []
ns = '{http://www.mediawiki.org/xml/export-0.11/}'
for page in ET.parse(sys.argv[1]).getroot().iter(ns + 'page'):
    title = page.find(ns + 'title').text.replace('/Transcript', '')
    t = html.unescape(page.find(f'{ns}revision/{ns}text').text or '')
    t = re.sub(r'<!--.*?-->', '', t, flags=re.S)
    for b in blocks(t):
        p = params(b)
        if 'dialogue' not in p or not p.get('name', '').strip(): continue
        sp = clean(p['name'])
        for part in re.split(r'\n\s*\*|<br\s*/?>', p['dialogue']):
            part = part.strip().lstrip('*').strip()
            en = clean(part)
            if not en or not re.search(r'[A-Za-z]', en): continue
            row = {'m': title, 'sp': sp, 'en': en}
            a = clean(part, alt=True)
            if a != en: row['alt'] = a
            if not (out and out[-1]['en'] == en and out[-1]['sp'] == sp): out.append(row)
json.dump(out, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
from collections import Counter
print(len(out), 'sor;', dict(Counter(r['m'] for r in out)), '\nbeszélők:', dict(Counter(r['sp'] for r in out).most_common()))
