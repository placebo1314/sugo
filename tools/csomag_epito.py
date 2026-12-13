"""Súgó: sents.json + tr_*.tsv (index<TAB>magyar, '-' = kihagy) -> csomag JSON.
Használat: python3 build_pack.py sents.json kimenet.json tr_000.tsv [tr_520.tsv ...]"""
import json, sys, re
sents = json.load(open(sys.argv[1], encoding='utf-8'))
lines, bad = [], 0
for f in sys.argv[3:]:
    for row in open(f, encoding='utf-8').read().splitlines():
        if not row.strip(): continue
        i, hu = row.split('\t', 1)
        i, hu = int(i), hu.strip()
        if hu in ('', '-'): continue
        if not (0 <= i < len(sents)): bad += 1; continue
        lines.append({'en': sents[i], 'hu': hu})
chars = {n: {'kind': k} for n, k in [
    ('Jason', 'ferfi'), ('Lucia', 'no'), ('Cal', 'ferfi'), ('Brian', 'ferfi'), ('Donnie', 'ferfi'),
    ('Lori', 'no'), ('Andy', 'no'), ('Cat', 'no'), ('Matia', 'ferfi'), ('Mandy', 'no'), ('Shirley', 'no'),
    ('Stephanie', 'no'), ('Kenton', 'ferfi'), ('Bert', 'ferfi'), ('Andrew', 'ferfi'), ('Joey', 'ferfi'),
    ('Arnold', 'ferfi'), ('Todd', 'ferfi')]}
chars['Jason']['pitch'] = 0.8; chars['Lucia']['pitch'] = 1.3
pack = {'game': 'GTA 6 (saját, YouTube-feliratból, magán)', 'note': 'Magánhasználatra. Nem kerülhet nyilvános helyre.',
        'characters': chars, 'lines': lines}
json.dump(pack, open(sys.argv[2], 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
print(len(lines), 'sor a csomagban;', bad, 'hibás index')
