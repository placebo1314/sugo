"""Fordítási tábla: angol<TAB>magyar | változat2 | ... (normalizált angolra kulcsolva)."""
import json, re, sys
norm = lambda s: re.sub(r'[^a-z0-9]+', ' ', s.replace('✱', ' xswx ').lower()).strip()  # [v6] a ✱ külön kulcs
sents = json.load(open('sents.json')); todo = json.load(open('todo.json'))
tab = {}
def put(en, hu, force=False):
    hu = hu.strip()
    if not hu or hu == '-': return
    k = norm(en)
    if k and (force or k not in tab): tab[k] = (en, hu)
for row in open('tr_000.tsv', encoding='utf-8'):
    if '\t' in row: i, hu = row.rstrip('\n').split('\t', 1); put(sents[int(i)], hu)
import glob
for f in sorted(glob.glob('td_*.tsv')):
    for row in open(f, encoding='utf-8'):
        if '\t' in row: i, hu = row.rstrip('\n').split('\t', 1); put(todo[int(i)], hu, force=True)
todo2 = json.load(open('todo2.json'))
for f in sorted(glob.glob('te_*.tsv')):
    for row in open(f, encoding='utf-8'):
        if '\t' in row: i, hu = row.rstrip('\n').split('\t', 1); put(todo2[int(i)], hu)
kar = json.load(open('kar_todo.json'))
for f in sorted(glob.glob('kar_*.tsv')):
    for row in open(f, encoding='utf-8'):
        if '\t' in row: i, hu = row.rstrip('\n').split('\t', 1); put(kar[int(i)][0], hu, force=True)
for row in open('frazisok.tsv', encoding='utf-8'):
    if '\t' in row: en, hu = row.rstrip('\n').split('\t', 1); put(en, hu, force=True)
with open('forditasok.tsv', 'w', encoding='utf-8') as o:
    for k, (en, hu) in sorted(tab.items()): o.write(f'{en}\t{hu}\n')
print(len(tab), 'bejegyzés a táblában;', sum(1 for _, h in tab.values() if '|' in h), 'változatos')
