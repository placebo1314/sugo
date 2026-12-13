"""Súgó: YouTube (DownSub) feliratfájl(ok) -> tiszta, egyedi angol mondatok listája (sents.json).
Használat: python3 tools/felirat_mondatok.py felirat1.txt [felirat2.txt ...]
Több fájlt összefésül, az ismétlődő mondatokat kiszűri.
A kész csomag (fordításokkal) NE kerüljön ebbe a nyilvános repóba: a játék szövege a kiadóé."""
import re, json, sys
lines = []
for f in sys.argv[1:]:
    lines += open(f, encoding='utf-8').read().splitlines() + ['>>']
turns, cur = [], None
for raw in lines:
    s = raw.strip()
    if not s: continue
    new = s.startswith('>>')
    s = s.lstrip('>').strip()
    if new or cur is None:
        if cur: turns.append(cur)
        cur = s
    else:
        cur += ' ' + s
if cur: turns.append(cur)
def clean(t):
    t = re.sub(r'\[\s*_+\s*\]', ' ', t.replace('\xa0', ' '))
    t = re.sub(r'\[[a-z ,]+\]', ' ', t)          # [music], [laughter] ...
    t = re.sub(r'\b(Heat\.\s*)+', ' ', t)
    t = re.sub(r'((again|okay)[ .]*){4,}', ' ', t, flags=re.I)
    t = re.sub(r'\b([A-Z]{2,}[A-Z\' ]*)\b', lambda m: m.group(1).lower() if len(m.group(1))>1 else m.group(1), t)  # CAPS kiabálás
    t = re.sub(r'\s+([,.?!])', r'\1', t)
    t = re.sub(r'\s+', ' ', t).strip(' ,')
    return t
out, seen = [], set()
for t in turns:
    t = clean(t)
    for sent in re.split(r'(?<=[.?!])\s+(?=[A-Za-z"\'])', t):
        sent = sent.strip(' ,')
        if sent and sent[0].islower(): sent = sent[0].upper() + sent[1:]
        sent = re.sub(r'\bi\b', 'I', sent)
        words = re.findall(r"[A-Za-z']+", sent)
        if len(words) < 2: continue
        k = re.sub(r'[^a-z0-9]+', ' ', sent.lower()).strip()
        if k in seen: continue
        seen.add(k); out.append(sent)
json.dump(out, open('sents.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(turns), 'turns ->', len(out), 'mondat;', sum(len(s) for s in out), 'karakter')
