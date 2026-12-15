# Súgó: hangrecept-klipek felvétele. Recept = alaphang + hangmagasság/hangszín (rubberband) + élénkség + tempó + effekt.
# Használat: python3 render_recept.py recept_lista.json <kimeneti mappa> [csak ezek a receptek, vesszővel]
import sys, os, json, hashlib, subprocess, numpy as np, soundfile as sf, sherpa_onnx
RADIO = 'highpass=f=400,lowpass=f=2800,acompressor=threshold=-24dB:ratio=8:makeup=6,acrusher=bits=10:mix=0.25'
RECEPT = {  # azonosító: (alaphang, hangmagasság, zaj, zaj_w, hossz, effekt)
 'r2': ('imre', 0.87, 0.667, 0.8, 1.06, None), 'r3': ('imre', 1.13, 0.8, 0.9, 0.92, None), 'r4': ('imre', 0.94, 1.0, 1.0, 0.97, None),
 'r6': ('anna', 1.09, 0.9, 1.0, 0.93, None), 'r7': ('berta', 1.0, 0.667, 0.8, 1.0, None), 'r8': ('berta', 0.90, 0.667, 0.8, 1.06, None),
 'r9': ('imre', 1.0, 0.5, 0.6, 0.95, RADIO), 'r10': ('berta', 1.0, 0.5, 0.6, 0.95, RADIO)}
def load(v, noise, noise_w, length):
    d = f'/home/claude/tts/vits-piper-hu_HU-{v}-medium'
    return sherpa_onnx.OfflineTts(sherpa_onnx.OfflineTtsConfig(model=sherpa_onnx.OfflineTtsModelConfig(
        vits=sherpa_onnx.OfflineTtsVitsModelConfig(model=f'{d}/hu_HU-{v}-medium.onnx', tokens=f'{d}/tokens.txt', data_dir=f'{d}/espeak-ng-data',
            noise_scale=noise, noise_scale_w=noise_w, length_scale=length), num_threads=2, provider='cpu')))
items = json.load(open(sys.argv[1], encoding='utf-8')); out = sys.argv[2]
only = set(sys.argv[3].split(',')) if len(sys.argv) > 3 else None
os.makedirs(out, exist_ok=True); n = 0
for rid in sorted({r for r, _ in items}):
    if rid not in RECEPT or (only and rid not in only): continue
    v, pitch, ns, nw, ln, fx = RECEPT[rid]; tts = None
    for r, text in items:
        if r != rid: continue
        f = os.path.join(out, rid + '_' + hashlib.sha1(text.encode()).hexdigest() + '.ogg')
        if os.path.exists(f): continue
        tts = tts or load(v, ns, nw, ln)
        a = tts.generate(text, sid=0, speed=1.0); x = np.array(a.samples, dtype=np.float32)
        nz = np.nonzero(np.abs(x) > 0.01)[0]
        if len(nz): x = x[max(0, nz[0] - 400): nz[-1] + 1500]
        sf.write('/tmp/rr.wav', x, a.sample_rate)
        af = ([f'rubberband=pitch={pitch}'] if pitch != 1 else []) + ([fx] if fx else []) + ['aresample=24000']
        subprocess.run(['ffmpeg', '-y', '-loglevel', 'error', '-i', '/tmp/rr.wav', '-af', ','.join(af), '-c:a', 'libopus', '-b:a', '26k', '-f', 'ogg', f + '.tmp'], check=True)
        os.rename(f + '.tmp', f); n += 1
print('kész,', n, 'új recept-klip')
