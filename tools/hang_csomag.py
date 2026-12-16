#!/usr/bin/env python3
# Súgó hangcsomag összerakása: a felvett darabok (render.py kimenete) egy fájlba.
# Formátum: "SGH1" + 4 bájt (a JSON fejléc hossza, big-endian) + JSON {v, voices, clips:{kulcs:[eltolás,hossz]}} + Ogg/Opus darabok.
# A kulcs: "m|" vagy "f|" + a kimondott magyar darab pontos szövege.
# Használat: python3 tools/hang_csomag.py lista.json <darabok mappája> sugo-hang.bin
import sys, os, json, hashlib, struct
lista, d, out = sys.argv[1:4]
items = json.load(open(lista, encoding='utf-8'))
clips, blobs, off, miss = {}, [], 0, 0
for tag in 'mfb':  # [v12] + b = Berta
    for text in items:
        f = os.path.join(d, tag + hashlib.sha1(text.encode()).hexdigest() + '.ogg')
        if not os.path.exists(f): miss += 1; continue
        b = open(f, 'rb').read()
        clips[tag + '|' + text] = [off, len(b)]; blobs.append(b); off += len(b)
# [v10] hangrecept-klipek: 4. paraméter = [[recept, darab], ...]; fájlnév: <recept>_<sha1>.ogg
if len(sys.argv) > 4:
    for r, text in json.load(open(sys.argv[4], encoding='utf-8')):
        f = os.path.join(d, r + '_' + hashlib.sha1(text.encode()).hexdigest() + '.ogg')
        if not os.path.exists(f): miss += 1; continue
        b = open(f, 'rb').read()
        clips[r + '|' + text] = [off, len(b)]; blobs.append(b); off += len(b)
head = json.dumps({'v': 1, 'voices': {'m': 'Imre', 'f': 'Anna', 'b': 'Berta'}, 'clips': clips}, ensure_ascii=False, separators=(',', ':')).encode()
with open(out, 'wb') as o:
    o.write(b'SGH1' + struct.pack('>I', len(head)) + head)
    for b in blobs: o.write(b)
print(f'{len(clips)} darab, {(8 + len(head) + off) / 1e6:.1f} MB, hiányzik: {miss}')
