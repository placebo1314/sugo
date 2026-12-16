// Súgó — böngészős demó. Kamera/videó/szimulátor → OCR → stabilizáló → szerep → fordítás → hang.
import {
  norm, cleanOcr, parseSpeaker, crowdParts, Stabilizer, Pack, VoiceAllocator, Player, estDur, swearLine, normName, splitUtterances, RECIPES, assignVoice, splitSentences, // [VÁLTOZÁS v6] + swearLine, [VÁLTOZÁS v10] + normName
} from './core.js';

const $ = id => document.getElementById(id);
const sleep = ms => new Promise(r => setTimeout(r, ms));
const params = new URLSearchParams(location.search);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* nincs tárhely: megy nélküle */ } },
};

// [VÁLTOZÁS v5] a nagy szövegkönyv-csomag IndexedDB-be kerül (a localStorage kb. 5 MB-nál megtelik)
const bigStore = {
  db: null,
  async open() {
    if (this.db) return this.db;
    this.db = await new Promise((res, rej) => {
      const r = indexedDB.open('sugo', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('kv');
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return this.db;
  },
  async get(k) {
    try { const db = await this.open(); return await new Promise(res => { const q = db.transaction('kv').objectStore('kv').get(k); q.onsuccess = () => res(q.result ?? null); q.onerror = () => res(null); }); }
    catch { return null; }
  },
  async set(k, v) {
    try { const db = await this.open(); return await new Promise(res => { const t = db.transaction('kv', 'readwrite'); t.objectStore('kv').put(v, k); t.oncomplete = () => res(true); t.onerror = () => res(false); }); }
    catch { return false; }
  },
};

const cfg = Object.assign({
  src: 'sim', scene: 0, mode: 'vegyes', announce: 'first', base: 1.0, max: 1.6, dropAt: 10, nudge: 0.15,
  // settleMs: 350, minConf: 60, online: false, voiceURI: '', whiteOnly: true, claudeTr: true,   // [VÁLTOZÁS v2] régi alapérték
  settleMs: 350, minConf: 60, online: !window.claude?.use, voiceURI: '', whiteOnly: true, claudeTr: true, // [VÁLTOZÁS v2] telefonon (Claude-on kívül) az online fordító alapból BE
  roi: { x: 0.08, y: 0.68, w: 0.84, h: 0.27 },
}, store.get('sugo.cfg', {}));
// [VÁLTOZÁS v2] egyszeri átállás: a korábban elmentett "online: false" ne tartsa némán a telefont
if (!(cfg.cfgVer >= 2)) { if (!window.claude?.use) cfg.online = true; cfg.cfgVer = 2; }
if (params.get('src')) cfg.src = params.get('src');
const saveCfg = () => store.set('sugo.cfg', cfg);

// ---------- hangmotor ----------
class WebSpeech {
  constructor() { this.voices = []; this.voice = null; this.refresh(); speechSynthesis.addEventListener?.('voiceschanged', () => this.refresh()); }
  refresh() {
    this.voices = speechSynthesis.getVoices().filter(v => /^hu/i.test(v.lang));
    this.voice = this.voices.find(v => v.voiceURI === cfg.voiceURI) || this.voices[0] || null;
    fillVoices();
  }
  speak(text, { pitch = 1, rate = 1, voiceURI = '' } = {}) { // [VÁLTOZÁS v3] + voiceURI
    return new Promise(res => {
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'hu-HU';
      // if (this.voice) u.voice = this.voice;   // [VÁLTOZÁS v3]
      const vv = (voiceURI && this.voices.find(v => v.voiceURI === voiceURI)) || this.voice;
      if (vv) u.voice = vv;
      u.pitch = Math.max(0.1, Math.min(2, pitch));
      u.rate = Math.max(0.5, Math.min(3, rate));
      let done = false;
      const fin = () => { if (!done) { done = true; clearTimeout(guard); res(); } };
      // ha a böngésző nem szól vissza (Androidon előfordul), ne akadjon meg a sor
      const guard = setTimeout(fin, estDur(text, rate) * 2500 + 4000);
      u.onend = fin; u.onerror = fin;
      u.onboundary = e => { if (e.name === 'word' || !e.name) { this._pos = e.charIndex; this._gotBoundary = true; } };
      this._u = u; // különben a szemétgyűjtő elviheti, és nem jön onend
      this._cur = { text, pitch, rate, fin, vv, guardClear: () => clearTimeout(guard) }; // [VÁLTOZÁS v3] + vv
      this._pos = 0;
      speechSynthesis.speak(u);
    });
  }
  // Tempóváltás mondat közben: a böngésző hangja futás közben nem állítható, ezért – ha a motor jelzi a
  // szóhatárokat – a hátralévő részt az utolsó szóhatártól újraindítjuk az új tempóval. Ha nem jelzi,
  // a váltás a következő (rövid) darabnál lép életbe.
  setRate(rate) {
    const c = this._cur;
    if (!c || !this._gotBoundary || !speechSynthesis.speaking) return;
    const rest = c.text.slice(this._pos).trim();
    if (rest.length < 18 || Math.abs(rate - c.rate) < 0.05) return;
    const u = new SpeechSynthesisUtterance(rest);
    u.lang = 'hu-HU'; if (c.vv || this.voice) u.voice = c.vv || this.voice; // [VÁLTOZÁS v3] a szereplő saját hangja marad
    u.pitch = Math.max(0.1, Math.min(2, c.pitch)); u.rate = Math.max(0.5, Math.min(3, rate));
    const old = this._u; old.onend = old.onerror = null; c.guardClear();
    const guard = setTimeout(c.fin, estDur(rest, rate) * 2500 + 4000);
    c.guardClear = () => clearTimeout(guard);
    u.onend = u.onerror = () => { clearTimeout(guard); c.fin(); };
    const off = this._pos;
    u.onboundary = e => { this._pos = off + e.charIndex; };
    c.rate = rate; this._u = u;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  cancel() { speechSynthesis.cancel(); }
}
// Tesztekhez, illetve ha a böngészőben nincs beszédszintézis: néma, de időzített
class MockSpeech {
  constructor() { this.voices = []; this.voice = null; this.spoken = []; this.speed = +(params.get('speed') || 1); }
  refresh() {}
  speak(text, { pitch = 1, rate = 1 } = {}) {
    return new Promise(res => {
      const rec = { text, pitch, rate, t: performance.now(), cancelled: false };
      this.spoken.push(rec);
      this._cur = { rec, res, timer: setTimeout(() => { this._cur = null; res(); }, estDur(text, rate) * 1000 / this.speed) };
    });
  }
  setRate(rate) {
    const c = this._cur; if (!c) return;
    const elapsed = (performance.now() - c.rec.t) * this.speed / 1000;
    const total = estDur(c.rec.text, c.rec.rate);
    const left = Math.max(0, total - elapsed) * c.rec.rate / rate;
    clearTimeout(c.timer);
    (c.rec.rateChanges ||= []).push(rate);
    c.timer = setTimeout(() => { this._cur = null; c.res(); }, left * 1000 / this.speed);
  }
  cancel() { const c = this._cur; if (!c) return; clearTimeout(c.timer); c.rec.cancelled = true; this._cur = null; c.res(); }
}
// [VÁLTOZÁS v8] Előre felvett hang: a szövegkönyv lefordított sorai jó minőségű (neurális) magyar hangon,
// egy fájlban. Ami megvan benne, azt lejátssza (a tempót a lejátszási sebesség adja, hangmagasság-torzulás
// nélkül); ami nincs, azt a belső hang (a telefon beszédszintézise) mondja.
class ClipSpeech {
  constructor(inner) { this.dcache = new Map(); this.inner = inner; this.index = null; this.blob = null; this.base = 0; this.audio = null; this._cur = null; this.hits = 0; this.misses = 0; }
  get voices() { return this.inner.voices; }
  get voice() { return this.inner.voice; }
  get spoken() { return this.inner.spoken; }
  refresh() { this.inner.refresh?.(); }
  get loaded() { return !!this.index; }
  async load(blob) {
    const head = new DataView(await blob.slice(0, 8).arrayBuffer());
    if (head.getUint32(0) !== 0x53474831) throw new Error('nem Súgó-hangcsomag');
    const n = head.getUint32(4);
    const meta = JSON.parse(await blob.slice(8, 8 + n).text());
    this.index = new Map(Object.entries(meta.clips)); this.meta = meta; this.blob = blob; this.base = 8 + n;
  }
  unload() { this.index = null; this.blob = null; }
  unlock() { // mobilon a hanglejátszást felhasználói mozdulatból kell elindítani
    try { this.actx ||= new (window.AudioContext || window.webkitAudioContext)(); this.actx.resume?.(); } catch { /* [VÁLTOZÁS v12] */ }
    if (!this.audio) { this.audio = new Audio(); this.audio.preservesPitch = true; }
    try { this.audio.muted = true; const p = this.audio.play(); p?.catch?.(() => {}); this.audio.pause(); this.audio.muted = false; } catch { /* nem baj */ }
  }
  static key(text, kind) { return (kind === 'no' ? 'f' : 'm') + '|' + text.trim(); }
  // [VÁLTOZÁS v12] a recept szerinti hang előállítása a telefonon: a kész alaphang-felvétel átmintavételezve
  // (hangmagasság), rádióeffekttel, ha kell. Az eredmény WAV, amit a sima lejátszó játszik (a tempó-igazítás így
  // a hangmagasságot nem változtatja). A legutóbbi 40 előállított darab tárolva.
  async derive(e, r) {
    const k = e[0] + ':' + r.p + ':' + (r.fx || '');
    if (this.dcache.has(k)) return this.dcache.get(k);
    this.actx ||= new (window.AudioContext || window.webkitAudioContext)();
    const buf = await this.actx.decodeAudioData(await this.blob.slice(this.base + e[0], this.base + e[0] + e[1]).arrayBuffer());
    const sr = buf.sampleRate, len = Math.ceil(buf.length / r.p);
    const oc = new OfflineAudioContext(1, len, sr);
    const src = oc.createBufferSource(); src.buffer = buf; src.playbackRate.value = r.p;
    let node = src;
    if (r.fx === 'radio') {
      const hp = oc.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 400;
      const lp = oc.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = 2800;
      const sh = oc.createWaveShaper(), curve = new Float32Array(1024);
      for (let i = 0; i < 1024; i++) { const x = i / 511.5 - 1; curve[i] = Math.tanh(x * 3) / Math.tanh(3); }
      sh.curve = curve; node.connect(hp); hp.connect(lp); lp.connect(sh); node = sh;
    }
    node.connect(oc.destination); src.start();
    const out = await oc.startRendering(), d = out.getChannelData(0);
    const wav = new DataView(new ArrayBuffer(44 + d.length * 2)), w = (o, t) => [...t].forEach((c, i) => wav.setUint8(o + i, c.charCodeAt(0)));
    w(0, 'RIFF'); wav.setUint32(4, 36 + d.length * 2, true); w(8, 'WAVEfmt '); wav.setUint32(16, 16, true); wav.setUint16(20, 1, true);
    wav.setUint16(22, 1, true); wav.setUint32(24, sr, true); wav.setUint32(28, sr * 2, true); wav.setUint16(32, 2, true); wav.setUint16(34, 16, true);
    w(36, 'data'); wav.setUint32(40, d.length * 2, true);
    for (let i = 0; i < d.length; i++) wav.setInt16(44 + i * 2, Math.max(-1, Math.min(1, d[i])) * 32767, true);
    const blob = new Blob([wav], { type: 'audio/wav' });
    this.dcache.set(k, blob); if (this.dcache.size > 40) this.dcache.delete(this.dcache.keys().next().value);
    return blob;
  }
  speak(text, opts = {}) {
    // const e = (opts.vid && this.index?.get(opts.vid + '|' + text.trim())) || this.index?.get(ClipSpeech.key(text, opts.kind));   // [VÁLTOZÁS v12]
    // [VÁLTOZÁS v12] a recept alaphangjának felvétele; ha az nincs, a telefon hangja (másik alaphangra nem
    // váltunk, mert akkor a szereplő hangja sorról sorra változna)
    const r = RECIPES[opts.vid] || RECIPES[opts.kind === 'no' ? 'f' : 'm'];
    const e = this.index?.get(r.b + '|' + text.trim()) || (r.b === 'b' && this.index && !this.meta?.voices?.b ? this.index.get('f|' + text.trim()) : null);
    if (!e) { if (this.index) this.misses++; return this.inner.speak(text, opts); }
    this.hits++;
    return new Promise(async res => {
      const a = this.audio || (this.audio = new Audio());
      // const url = URL.createObjectURL(this.blob.slice(this.base + e[0], this.base + e[0] + e[1], 'audio/ogg'));   // [VÁLTOZÁS v12]
      let src = this.blob.slice(this.base + e[0], this.base + e[0] + e[1], 'audio/ogg');
      if (r.p !== 1 || r.fx) { try { src = await this.derive(e, r); } catch (err) { console.error(err); } }
      const url = URL.createObjectURL(src);
      let done = false;
      const fin = () => { if (done) return; done = true; clearTimeout(guard); a.onended = a.onerror = null; URL.revokeObjectURL(url); this._cur = null; res(); };
      const guard = setTimeout(fin, 30000);
      this._cur = { fin };
      a.onended = fin; a.onerror = fin;
      a.src = url; a.preservesPitch = true;
      a.playbackRate = Math.max(0.5, Math.min(2.5, opts.rate || 1));
      a.play().catch(() => { fin(); });
    });
  }
  setRate(r) { if (this._cur && this.audio) this.audio.playbackRate = Math.max(0.5, Math.min(2.5, r)); else this.inner.setRate?.(r); }
  cancel() { if (this._cur) { try { this.audio.pause(); } catch { /* */ } this._cur.fin(); } this.inner.cancel(); }
}
// A Claude appon belüli nézetben a böngésző saját hangja nem mindig szól; ott a Claude felolvasóját használjuk.
// Négy hangja van, ezért a hangmagasságot hangra képezzük le.
class ClaudeSpeech {
  constructor(t) { this.t = t; this.voices = []; this.voice = null; }
  refresh() {}
  speak(text, { pitch = 1, rate = 1 } = {}) {
    const voice = pitch >= 1.45 ? 'glassy' : pitch >= 1.05 ? 'airy' : pitch > 0.99 ? 'rounded' : pitch >= 0.7 ? 'buttery' : 'rounded';
    return Promise.race([
      this.t.speak(text, { voice, rate: Math.max(0.7, Math.min(1.5, rate)), language: 'hu' }).catch(() => {}),
      new Promise(r => setTimeout(r, estDur(text, rate) * 2500 + 6000)),
    ]);
  }
  setRate(rate) { try { this.t.setRate(Math.max(0.7, Math.min(1.5, rate))); } catch { /* a következő darabnál érvényesül */ } }
  cancel() { try { this.t.stop(); } catch { /* nem szólt semmi */ } }
}
const inArtifact = !!window.claude?.use;
const hasSpeech = 'speechSynthesis' in window && !params.get('mock');
let engine; // a fillVoices előtt kell léteznie

// ---------- állapot ----------
let pack = new Pack({});
let voices = new VoiceAllocator({});
let stab = new Stabilizer({ settleMs: cfg.settleMs });
let player = null;
let running = false;
let lastSpeaker = null;
let chain = Promise.resolve();
const log = [];
let collected = store.get('sugo.collected', []);
const tcache = store.get('sugo.tcache', {});
let wakeLock = null;

const voiceKey = () => 'sugo.voices.' + norm(pack.game);

function makePlayer() {
  player = new Player(engine, { base: cfg.base, max: cfg.max, dropAt: cfg.dropAt, nudge: cfg.nudge, mode: cfg.mode, announce: cfg.announce }, {
    onChange: () => { renderLog(); renderButtons(); },
    onRate: (r, lag) => {
      $('mRate').firstElementChild.textContent = r.toFixed(2).replace('.', ',') + '×';
      $('mRate').classList.toggle('hot', r > cfg.base + 0.05);
      $('mLag').firstElementChild.textContent = lag.toFixed(1).replace('.', ',') + ' mp';
      $('mLag').classList.toggle('hot', lag > 2);
    },
    onIdle: () => { renderLog(); },
  });
}

let packData = null; // [VÁLTOZÁS v8] a nyers csomag (az előfordítás ebbe ír)
async function loadPack(data) {
  packData = data;
  pack = new Pack(data);
  voices = new VoiceAllocator(store.get(voiceKey(), {}), pack.characters);
  renderPack(); renderChars();
}

// ---------- fordítás: csomag → gyorsítótár → böngésző → online ----------
let browserTr = null, browserTrTried = false;
// időkorlát: egy beragadt fordító nem állíthatja meg a sort
const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
async function browserTranslate(en) {
  if (!('Translator' in self)) return null;
  try {
    if (!browserTr && !browserTrTried) {
      browserTrTried = true;
      // csak akkor használjuk, ha a nyelvi csomag már a gépen van; letöltésre nem várunk felolvasás közben
      const avail = await within(self.Translator.availability?.({ sourceLanguage: 'en', targetLanguage: 'hu' }), 1500);
      if (avail !== 'available') return null;
      browserTr = await within(self.Translator.create({ sourceLanguage: 'en', targetLanguage: 'hu' }), 4000);
    }
    return browserTr ? await within(browserTr.translate(en), 3000) : null;
  } catch { return null; }
}
let mmQuotaHit = 0; // [VÁLTOZÁS v3]
async function onlineTranslate(en) {
  if (!cfg.online) return null;
  try {
    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), 4000);
    // const r = await fetch('https://api.mymemory.translated.net/get?langpair=en|hu&q=' + encodeURIComponent(en.slice(0, 450)), { signal: ac.signal });   // [VÁLTOZÁS v3]
    const de = /^\S+@\S+\.\S+$/.test(cfg.mmEmail || '') ? '&de=' + encodeURIComponent(cfg.mmEmail) : ''; // e-maillel a napi keret kb. tízszeres
    const r = await fetch('https://api.mymemory.translated.net/get?langpair=en|hu&q=' + encodeURIComponent(en.slice(0, 450)) + de, { signal: ac.signal });
    clearTimeout(to);
    const j = await r.json();
    const t = j?.responseData?.translatedText;
    if (j?.responseStatus === 200 && t && !/MYMEMORY WARNING/i.test(t)) return t;
    // [VÁLTOZÁS v3] ha elfogyott a napi ingyenes keret, ne némán hallgasson
    if (j?.responseStatus === 429 || /MYMEMORY WARNING|QUOTA|LIMIT/i.test(t || j?.responseDetails || '')) { mmQuotaHit = Date.now(); setStatus('Az online fordító napi kerete elfogyott. Beállítások: adj meg e-mail-címet a nagyobb kerethez.'); }
  } catch { /* nincs net vagy időtúllépés */ }
  return null;
}
// A Claude appon belüli nézetben az ismeretlen sorokat Claude fordítja (a te keretedből megy, ezért kapcsolható).
let sampler = null, samplerOffUntil = 0;
const recentPairs = []; // az utolsó néhány (angol → magyar) sor kontextusnak
async function claudeTranslate(en, speaker) {
  if (!sampler || !cfg.claudeTr || performance.now() < samplerOffUntil) return null;
  const ctx = recentPairs.slice(-4).map(p => `${p.sp || 'Narrátor'}: ${p.en} → ${p.hu}`).join('\n');
  const prompt = 'Videójáték angol feliratát fordítod magyarra, felolvasáshoz. Természetes, beszélt magyar, tömör. '
    + 'A neveket ne fordítsd le. Csak a magyar fordítást írd ki, semmi mást, idézőjel nélkül.\n'
    + (ctx ? 'Előzmény:\n' + ctx + '\n' : '') + `Fordítandó sor (${speaker || 'narrátor'}): ${en}`;
  try {
    const ac = new AbortController();
    const to = setTimeout(() => ac.abort(), 9000);
    const r = await sampler(prompt, { modelTier: 'quick', signal: ac.signal });
    clearTimeout(to);
    const t = (r?.text || '').trim().replace(/^["„”']+|["„”']+$/g, '');
    return t && t.length < en.length * 4 + 40 ? t : null;
  } catch (e) {
    if (e?.code === 'not_granted') sampler = null;
    else if (e?.code === 'rate_limited') samplerOffUntil = performance.now() + 30000;
    return null;
  }
}
// [VÁLTOZÁS v3] gépi fordítás gyorsítótárral (csomagsorok tiszta szövegéhez és előfordításhoz)
let lastPackIdx = -1, prefetching = false, lastKind = null; // [VÁLTOZÁS v8] + lastKind
async function mtCached(en) {
  const k = norm(en);
  if (!k) return null;
  if (tcache[k]) return tcache[k];
  let hu = await claudeTranslate(en, null);
  if (!hu) hu = await browserTranslate(en);
  if (!hu) hu = await onlineTranslate(en);
  if (hu) { tcache[k] = hu; store.set('sugo.tcache', tcache); }
  return hu;
}
// a jelenet következő sorait előre lefordítja, hogy mire a képernyőre kerülnek, azonnal szóljanak
async function prefetchAhead() {
  if (prefetching) return;
  prefetching = true;
  try {
    // [VÁLTOZÁS v12] a következő pár sor hangja előre elkészül (csak ismert beszélőnél és felvett szövegnél), hogy
    // a gyengébb telefonon se kelljen megszólaláskor várni rá
    if (engine?.derive && engine.loaded) for (const l of pack.upcoming(4)) {
      const vid = l.hu && l.sp ? pack.cast[normName(l.sp)] || castSaved[normName(l.sp)] : null, r = vid && RECIPES[vid];
      if (!r || (r.p === 1 && !r.fx)) continue;
      for (const c of splitSentences(l.hu)) { const e = engine.index.get(r.b + '|' + c.trim()); if (e) await engine.derive(e, r).catch(() => {}); }
    }
    for (const l of pack.upcoming(cfg.ahead ?? 8)) if (!l.hu && !tcache[norm(l.en)]) await mtCached(l.en);
  } finally { prefetching = false; }
}
async function translate(en, speaker) {
  // [VÁLTOZÁS v6] csak káromkodásból álló sor: cifra magyar változat, csomag nélkül is
  const sw = swearLine(en);
  if (sw) return { hu: sw, sp: null, en, src: 'káromkodás' };
  // const hit = pack.find(en);   // [VÁLTOZÁS v2]
  // let hit = pack.find(en);     // [VÁLTOZÁS v3] horgonyos keresés: a jelenet környékén engedékenyebb
  let hit = pack.locate(en);
  // [VÁLTOZÁS v2] több mondatos feliratnál mondatonként is keres; csak akkor csomag, ha minden mondata megvan
  if (!hit) {
    const parts = en.split(/(?<=[.?!])\s+/).filter(p => norm(p));
    if (parts.length > 1) {
      // const hs = parts.map(p => pack.find(p));   // [VÁLTOZÁS v3]
      const hs = parts.map(p => pack.locate(p));
      // if (hs.every(Boolean)) hit = { hu: hs.map(h => h.hu).join(' '), sp: hs.find(h => h.sp)?.sp || null, en };   // [VÁLTOZÁS v3]
      if (hs.every(Boolean)) {
        for (const h of hs) if (!h.hu) h.hu = await mtCached(h.en); // fordítás nélküli csomagsor: a tiszta szöveget fordítjuk
        for (const h of hs) if (h.hu) h.hu = pack.variant(h.en, h.hu); // [VÁLTOZÁS v4]
        if (hs.every(h => h.hu)) hit = { hu: hs.map(h => h.hu).join(' '), sp: hs.find(h => h.sp)?.sp || null, en: hs.map(h => h.en).join(' '), idx: hs.at(-1).idx, multi: true };
      }
    }
  }
  // [VÁLTOZÁS v3] ugyanaz a csomagsor kétszer egymás után (a játék kettévágta a mondatot): nem mondjuk el újra
  if (hit && !hit.multi && hit.idx != null && hit.idx === lastPackIdx && hit.near) return { skip: true };
  if (hit) {
    lastPackIdx = hit.idx ?? -1;
    prefetchAhead();
    // if (hit.hu) return { hu: hit.hu, sp: hit.sp, en: hit.en, src: 'csomag' };   // [VÁLTOZÁS v4]
    if (hit.hu) return { hu: hit.multi ? hit.hu : pack.variant(hit.en, hit.hu), sp: hit.sp, en: hit.en, src: 'csomag', g: pack.lines[hit.idx]?.g }; // [VÁLTOZÁS v8] + g
    // a csomagban megvan a tiszta angol sor, csak magyarul nincs: azt fordítjuk, nem a hibás OCR-szöveget
    const hu = await mtCached(hit.en);
    if (hu) return { hu, sp: hit.sp, en: hit.en, src: 'csomag+ford.', g: pack.lines[hit.idx]?.g }; // [VÁLTOZÁS v8] + g
  }
  const k = norm(en);
  if (tcache[k]) return { hu: tcache[k], src: 'tár' };
  // [VÁLTOZÁS v11] olvashatatlan szöveget nem fordítunk és nem mondunk ki: ha a szövegkönyv szókincse alapján
  // a szavak többsége nem létező szó (rossz kiolvasás), inkább hallgatunk
  if (!pack.plausible(en)) return null;
  const viaClaude = await claudeTranslate(en, speaker);
  if (viaClaude) { tcache[k] = viaClaude; store.set('sugo.tcache', tcache); return { hu: viaClaude, src: 'Claude' }; }
  let hu = await browserTranslate(en), src = 'böngésző';
  if (!hu) { hu = await onlineTranslate(en); src = 'online'; }
  if (hu) { tcache[k] = hu; store.set('sugo.tcache', tcache); return { hu, src }; }
  return null;
}

// ---------- egy megállapodott sor feldolgozása ----------
async function handleLine(ev) {
  let { speaker, text } = parseSpeaker(ev.text);
  if (!text) return;
  if (!speaker && ev.cont) speaker = lastSpeaker;
  const tr = await translate(text, speaker);
  if (tr?.skip) return; // [VÁLTOZÁS v3] ugyanannak a mondatnak a második fele
  if (!speaker && tr?.sp && !ev.cont) speaker = tr.sp;
  lastSpeaker = speaker;
  if (tr) { recentPairs.push({ sp: speaker, en: text, hu: tr.hu }); if (recentPairs.length > 8) recentPairs.shift(); }
  if (!tr) {
    if (!collected.includes(text)) { collected.push(text); store.set('sugo.collected', collected); renderPack(); }
    log.push({ name: speaker || 'Narrátor', en: text, hu: '', state: 'nofordítás', src: '' });
    renderLog();
    return;
  }
  const v = voices.get(speaker);
  store.set(voiceKey(), voices.map);
  const u = {
    key: v.key, name: v.name, pitch: v.pitch, rate: v.rate, en: tr.en || text, hu: tr.hu, src: tr.src,
    voiceURI: v.kind === 'no' ? cfg.voiceF : v.kind === 'ferfi' ? cfg.voiceM : '', // [VÁLTOZÁS v3]
    cont: !!ev.cont, crowd: !!speaker && crowdParts(speaker).num != null,
  };
  // [VÁLTOZÁS v8] a felvett hanghoz: nő/férfi. Ismert szereplőnél a szereplő neme, különben a szövegkönyv
  // jelölése (g), folytatásnál az előző; alapból férfi.
  u.kind = (v.kind === 'no' || v.kind === 'ferfi') ? v.kind : tr.g === 'f' ? 'no' : (ev.cont && lastKind) ? lastKind : 'ferfi';
  lastKind = u.kind;
  // [VÁLTOZÁS v10] hangrecept: a képernyőről kiolvasott név szerint, ha az nincs a szereposztásban, a szövegkönyv beszélője szerint
  // u.vid = pack.cast[normName(speaker || '')] || pack.cast[normName(tr.sp || '')] || null;   // [VÁLTOZÁS v12]
  // [VÁLTOZÁS v12] akinek nincs hangja a szereposztásban, az első megszólalásakor kap egyet, és megtartja
  const who = speaker || tr.sp || (ev.cont ? lastWho : null);
  u.vid = who ? assignVoice(who, { cast: pack.cast, saved: castSaved, kind: u.kind }) : null;
  if (who && !pack.cast[normName(who)]) store.set('sugo.cast', castSaved);
  lastWho = who;
  if (u.vid) u.kind = RECIPES[u.vid]?.b === 'm' ? 'ferfi' : 'no';
  log.push(u);
  if (log.length > 200) log.shift();
  player.add(u);
  renderChars();
}
function feed(text, t) {
  for (const ev of stab.push(text, t)) {
    if (ev.type === 'clear') chain = chain.then(() => player?.screenCleared());
    // else chain = chain.then(() => handleLine(ev)).catch(e => console.error(e));   // [VÁLTOZÁS v11]
    else for (const part of String(ev.text || '').split('¶').map(x => x.trim()).filter(Boolean)) {
      // [VÁLTOZÁS v11] egymás alatti beszélők: mindegyik külön megszólalás; ami pár másodperce már elhangzott
      // (a sor még a képen van, csak új került alá), azt nem mondjuk újra
      const key = norm(part), now = performance.now();
      if (ev.text.includes('¶') || recentUtt.has(key)) { if (recentUtt.has(key) && now - recentUtt.get(key) < 9000) continue; }
      recentUtt.set(key, now); if (recentUtt.size > 40) recentUtt.delete(recentUtt.keys().next().value);
      const one = { ...ev, text: part, cont: ev.cont && !parseSpeaker(part).speaker };
      chain = chain.then(() => handleLine(one)).catch(e => console.error(e));
    }
  }
}

// ---------- OCR ----------
let worker = null;
async function getWorker() {
  if (worker) return worker;
  const base = new URL('../vendor/tess/', import.meta.url).href;
  // az OCR-motort csak akkor töltjük be, amikor először kell (a szimulátorhoz nem kell)
  setStatus('OCR-motor betöltése… (első alkalommal ~15 MB, fél percig is tarthat)');
  if (!window.Tesseract) {
    await new Promise(res => { const sc = document.createElement('script'); sc.src = base + 'tesseract.min.js'; sc.onload = sc.onerror = res; document.head.append(sc); });
  }
  if (!window.Tesseract) throw new Error('Az OCR-motor nem töltődött be. Frissítsd az oldalt, vagy használd a Szimulátort.');
  // A Claude appon belüli nézet nem szolgál ki .gz fájlt, ezért ott a nyelvi adat egy .js fájlba csomagolva érkezik.
  let langs = 'eng';
  if (inArtifact) {
    const b64 = (await import('../vendor/tess/eng-data.js')).default;
    const bin = atob(b64), data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    langs = [{ code: 'eng', data }];
  }
  worker = await Tesseract.createWorker(langs, 1, {
    workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true, workerBlobURL: false, cacheMethod: 'none',
  });
  await worker.setParameters({ tessedit_pageseg_mode: '6' });
  return worker;
}
const grab = document.createElement('canvas');
// [VÁLTOZÁS v11] a forrás átadható (állóképes teszthez); alapból az élő videó
function grabRoi(src = null, roi = null) {
  const v = src || $('video');
  const vw = v.videoWidth || v.naturalWidth || v.width, vh = v.videoHeight || v.naturalHeight || v.height;
  if (!vw) return null;
  const r = roi || cfg.roi;
  const sx = r.x * vw, sy = r.y * vh, sw = r.w * vw, sh = r.h * vh;
  const W = Math.min(1000, Math.max(480, Math.round(sw)));
  const H = Math.max(24, Math.round(W * sh / sw));
  grab.width = W; grab.height = H;
  const g = grab.getContext('2d', { willReadFrequently: true });
  g.drawImage(v, sx, sy, sw, sh, 0, 0, W, H);
  const img = g.getImageData(0, 0, W, H), d = img.data, n = d.length / 4;
  if (cfg.whiteOnly) {
    // Fehér feliratra szűrés: csak a világos ÉS színtelen képpontok maradnak (a játék képe színes,
    // a felirat fehér). A küszöb a kivágás legvilágosabb pontjaihoz igazodik, így sötétebb kameraképen is működik.
    const hist = new Uint32Array(256);
    // A "fehérség" (a három színcsatorna minimuma) a kivágás legvilágosabb pontjaihoz mérve, puha átmenettel:
    // a fehér betű fekete lesz, a színes játékkép kifakul. A puha szél megőrzi a betűk formáját.
    // for (let i = 0; i < d.length; i += 4) { const m = Math.min(d[i], d[i + 1], d[i + 2]); d[i + 3] = m; hist[m]++; }   // [VÁLTOZÁS v11]
    // [VÁLTOZÁS v11] A beszélő neve színes is lehet (a játszott szereplőé kék): egy csatorna lemaradhat a másik
    // kettőtől legfeljebb 110-zel, így a kék/sárga név megmarad, a telített színes játékkép továbbra is kifakul.
    const wv = new Uint8Array(n);
    for (let i = 0, j = 0; i < d.length; i += 4, j++) {
      const a = d[i], b = d[i + 1], c = d[i + 2];
      const mn = Math.min(a, b, c), md = a + b + c - mn - Math.max(a, b, c);
      wv[j] = Math.min(md, mn + 110);
    }
    // [VÁLTOZÁS v11] Világos háttér (fehér fal, ég, padló): a sáv nagy része világos, a fehér betű nem válik el.
    // Ilyenkor csak a vékony világos vonalak maradnak (felső kalap: a kép mínusz a kinyitott képe), a betűket
    // a sötét körvonaluk választja el a háttértől.
    let hi0 = 255; { const h0 = new Uint32Array(256); for (let j = 0; j < n; j++) h0[wv[j]]++; let a0 = 0; for (; hi0 > 0; hi0--) { a0 += h0[hi0]; if (a0 >= n * 0.004) break; } }
    let bright = 0; for (let j = 0; j < n; j++) if (wv[j] > hi0 * 0.6) bright++;
    const tophat = bright > n * 0.14; lastTophat = tophat;
    if (tophat) {
      const k = Math.max(2, Math.round(W * 0.0045)), t1 = new Uint8Array(n), t2 = new Uint8Array(n);
      const pass = (a, o, horiz, isMin) => { // csúszó minimum/maximum egy irányban
        for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
          let m = isMin ? 255 : 0;
          for (let q = -k; q <= k; q++) {
            const xx = horiz ? Math.min(W - 1, Math.max(0, x + q)) : x, yy = horiz ? y : Math.min(H - 1, Math.max(0, y + q));
            const val = a[yy * W + xx]; if (isMin ? val < m : val > m) m = val;
          }
          o[y * W + x] = m;
        }
      };
      pass(wv, t1, true, true); pass(t1, t2, false, true); pass(t2, t1, true, false); pass(t1, t2, false, false);
      for (let j = 0; j < n; j++) wv[j] = Math.max(0, wv[j] - t2[j]);
    }
    for (let j = 0; j < n; j++) { d[j * 4 + 3] = wv[j]; hist[wv[j]]++; }
    let acc = 0, hi = 255;
    // for (; hi > 0; hi--) { acc += hist[hi]; if (acc >= n * 0.004) break; }
    // const lo = hi * 0.5, span = Math.max(1, hi * 0.85 - lo);   // [VÁLTOZÁS v11] felső kalapnál más küszöbök
    for (; hi > 0; hi--) { acc += hist[hi]; if (acc >= n * (tophat ? 0.01 : 0.004)) break; }
    const lo = hi * (tophat ? 0.35 : 0.5), span = Math.max(1, hi * (tophat ? 0.8 : 0.85) - lo);
    for (let i = 0; i < d.length; i += 4) {
      const y = 255 - Math.max(0, Math.min(255, (d[i + 3] - lo) / span * 255));
      d[i] = d[i + 1] = d[i + 2] = y; d[i + 3] = 255;
    }
  } else {
    // általános eset: szürkeárnyalat + kontrasztnyújtás; sötét háttérnél invertálunk
    let sum = 0, lo = 255, hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      const y = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      d[i] = y; sum += y; if (y < lo) lo = y; if (y > hi) hi = y;
    }
    const inv = sum / n < 120, span = Math.max(1, hi - lo);
    for (let i = 0; i < d.length; i += 4) {
      let y = (d[i] - lo) * 255 / span;
      if (inv) y = 255 - y;
      d[i] = d[i + 1] = d[i + 2] = y;
    }
  }
  g.putImageData(img, 0, 0);
  return grab;
}
async function ocrLoop() {
  let w;
  try { w = await getWorker(); } catch (e) { stop(e.message || String(e)); return; }
  setStatus('Figyelem a feliratsávot.');
  while (running && cfg.src !== 'sim') {
    const t0 = performance.now();
    const c = grabRoi();
    if (c) {
      try {
        const { data } = await w.recognize(c);
        // const text = cleanOcr(pickWords(data));   // [VÁLTOZÁS v11]
        const text = splitUtterances(pickWords(data)).join(' ¶ ');
        const now = performance.now();
        $('mOcr').firstElementChild.textContent = Math.round(now - t0) + ' ms';
        ocrSeen = { text, conf: Math.round(data.confidence) };
        // [VÁLTOZÁS v2] diagnosztika a "Napló másolása" gombhoz: mit látott nyersen az OCR
        const raw = (data.text || '').replace(/\s+/g, ' ').trim();
        if (raw && raw !== ocrTrace.at(-1)?.raw) { ocrTrace.push({ t: Math.round(now / 1000), ms: Math.round(now - t0), conf: Math.round(data.confidence), raw: raw.slice(0, 160), kept: text.slice(0, 160) }); if (ocrTrace.length > 80) ocrTrace.shift(); }
        feed(text, now);
      } catch (e) { console.error(e); }
    }
    await sleep(Math.max(40, 250 - (performance.now() - t0)));
  }
}
let ocrSeen = null;
let lastWho = null; // [VÁLTOZÁS v12]
const castSaved = store.get('sugo.cast', {}); // [VÁLTOZÁS v12] a menet közben kiosztott hangok
let lastTophat = false; // [VÁLTOZÁS v11] az utolsó képkocka világos hátterű volt-e
const recentUtt = new Map(); // [VÁLTOZÁS v11] nemrég elhangzott megszólalások
const ocrTrace = []; // [VÁLTOZÁS v2]
// Szavanként szűrünk: a háttérből tévesen "kiolvasott" szemét bizonyossága alacsony, a valódi feliraté magas.
function pickWords(data) {
  const words = data.words;
  if (!words?.length) return data.confidence >= cfg.minConf ? data.text : '';
  const thr = cfg.minConf + 10;
  const good = []; let prevX = null;
  for (const w of words) {
    // [VÁLTOZÁS v11] új képernyősor (a szó balra ugrik vissza): sortörést teszünk elé, hogy az egymás alatti
    // beszélők ("Local: …" / "Lucia: …") szétválaszthatók legyenek
    const nl = prevX != null && w.bbox && w.bbox.x0 < prevX - 4 ? '\n' : '';
    if (w.bbox) prevX = w.bbox.x0;
    if (w.confidence >= thr && /[A-Za-z0-9]/.test(w.text)) good.push(nl + w.text);
    // a magányos "I" bizonyossága mindig alacsony (egy vonal); jó szavak között megtartjuk
    else if (/^[|Il]$/.test(w.text) && w.confidence >= 25 && good.length) good.push('I');
  }
  // if (good.length < Math.min(2, words.length)) return '';   // [VÁLTOZÁS v11]
  // [VÁLTOZÁS v11] Ha a sor nagy része biztos, a bizonytalanabb szavak is valódiak ("him and", "it's"): megtartjuk
  // őket. Világos háttérnél (felső kalap) a bizonyosság eleve alacsony: ott akkor fogadjuk el a kiolvasást, ha
  // van benne "Név:" kezdetű sor, és a betűk közé olvasott kötőjeleket szóköznek vesszük.
  const alpha = words.filter(w => /[A-Za-z0-9]/.test(w.text));
  const named = alpha.some(w => /^[A-Z][A-Za-z'.-]{1,20}:$/.test(w.text));
  const relax = lastTophat ? (named ? 10 : null) : (alpha.length && good.length / alpha.length >= 0.6 ? 40 : null);
  if (relax != null) {
    good.length = 0; prevX = null;
    for (const w of words) {
      const nl = prevX != null && w.bbox && w.bbox.x0 < prevX - 4 ? '\n' : '';
      if (w.bbox) prevX = w.bbox.x0;
      if (w.confidence >= relax && /[A-Za-z0-9]/.test(w.text) && (w.text.length > 1 || /^[AaI]$/.test(w.text) || w.confidence >= thr)) good.push(nl + (lastTophat ? w.text.replace(/([A-Za-z])-(?=[A-Za-z]|$)/g, '$1 ').trim() : w.text));
      else if (/^[|Il]$/.test(w.text) && w.confidence >= 25 && good.length) good.push(nl + 'I');
      else if (nl && good.length) good.push('\n');
    }
  }
  if (good.length < Math.min(2, words.length)) return '';
  return good.join(' ').replace(/ \n ?/g, '\n');
}

// ---------- források ----------
let stream = null;
async function startCamera() {
  stream = await navigator.mediaDevices.getUserMedia({
    audio: false,
    video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
  });
  const v = $('video');
  v.srcObject = stream;
  await v.play();
  try { // folyamatos fókusz, ha a telefon engedi
    const tr = stream.getVideoTracks()[0];
    if (tr.getCapabilities?.().focusMode?.includes('continuous')) await tr.applyConstraints({ advanced: [{ focusMode: 'continuous' }] });
  } catch { /* nem baj */ }
}
function stopCamera() { stream?.getTracks().forEach(t => t.stop()); stream = null; $('video').srcObject = null; }

const SCENES = [
  { name: 'Kattintós párbeszéd (nincs időnyomás)', steps: [
    ['Lucia: You\'re late. Again.', 'wait'], ['Jason: Traffic was a nightmare. Did you bring the keys?', 'wait'],
    ['Lucia: I brought the keys. I also brought a bad feeling about this.', 'wait'],
    ['Jason: It\'s a simple job. In and out, ten minutes.', 'wait'], ['Lucia: That\'s what you said last time.', 'wait'],
    ['The sun was going down over the bay when they finally reached the old warehouse.', 'wait'],
  ], cps: 28 },
  { name: 'Pörgős átvezető (a tempóvezérlő dolgozik)', steps: [
    ['Guard: Who\'s there? Show yourself!', 1700], ['Jason: Nobody. Just the wind.', 1500],
    ['Guard: Wind doesn\'t whisper. Hands where I can see them.', 2000],
    ['Lucia: Okay, okay. We\'re just looking for the exit.', 1800],
    ['Guard: The exit is behind you. The alarm is in front of you. Choose wisely.', 2400],
    ['Passerby 1: Hey! You can\'t park here!', 1400], ['Passerby 2: Is that your car? It\'s blocking the whole street.', 1700],
    ['Jason: We\'re leaving, relax.', 1300], ['Lucia: Get in. Now.', 1300], ['Jason: Run!', 1500],
  ], cps: 0 },
  { name: 'Félbeszakítás és ismeretlen sor', steps: [
    ['Jason: Listen, if this goes wrong, I just want you to know that I always—', 2100],
    ['Lucia: Save it. Somebody\'s coming.', 2200], ['Guard: Who\'s there? Show yourself!', 2200],
    ['Mike: I never liked this plan.', 2500], ['Jason: Nobody. Just the wind.', 2500],
  ], cps: 0 },
];
async function simLoop() {
  const sc = SCENES[cfg.scene] || SCENES[0];
  const el = $('simtext');
  const show = s => {
    const p = parseSpeaker(s);
    el.textContent = '';
    if (p.speaker) { const w = document.createElement('span'); w.className = 'who'; w.textContent = p.speaker + ': '; el.append(w); }
    el.append(p.text || ' ');
  };
  await sleep(500);
  for (const [text, hold] of sc.steps) {
    if (!running) return;
    let shown = sc.cps ? '' : text;
    const t0 = performance.now();
    let fullAt = sc.cps ? null : t0;
    for (;;) {
      if (!running) return;
      const now = performance.now();
      if (sc.cps && shown.length < text.length) {
        shown = text.slice(0, Math.ceil((now - t0) / 1000 * sc.cps));
        if (shown.length >= text.length) fullAt = now;
      }
      show(shown); feed(shown, now);
      if (fullAt != null) {
        if (hold === 'wait') { // a játékos akkor nyom tovább, amikor a hang végzett
          await chain;
          if (now - fullAt > 900 && !player.cur && !player.queue.length && !player.paused) break;
        } else if (now - fullAt >= hold) break;
      }
      await sleep(110);
    }
    if (hold !== 'wait') { show(''); feed('', performance.now()); await sleep(120); }
  }
  show('');
  const end = performance.now();
  while (running && performance.now() - end < 900) { feed('', performance.now()); await sleep(150); }
  while (running && (player.cur || player.queue.length)) await sleep(200);
  if (running) stop('A jelenet véget ért.');
}

// ---------- indítás / leállítás ----------
function setStatus(s) { $('status').textContent = s; }
let claudeWarmed = false;
function claudeWarm() { // az első hívás engedélyt kér; ezt az Indít koppintásához kötjük
  if (claudeWarmed) return; claudeWarmed = true;
  sampler('Válaszolj egy szóval: kész', { modelTier: 'quick' }).catch(e => { if (e?.code === 'not_granted') sampler = null; });
}
let claudeTried = false;
async function start() {
  if (running) return;
  engine.unlock?.(); // [VÁLTOZÁS v8]
  if (inArtifact && !claudeTried && !params.get('mock')) {
    claudeTried = true;
    const t = await Promise.race([window.claude.use('tts'), new Promise(r => setTimeout(() => r(null), 3000))]).catch(() => null);
    sampler = await Promise.race([window.claude.use('sample'), new Promise(r => setTimeout(() => r(null), 3000))]).catch(() => null);
    $('rowClaudeTr').classList.toggle('hidden', !sampler);
    if (t) { engine = new ClaudeSpeech(t); $('voiceWarn').textContent = 'Ebben a nézetben a Claude felolvasója szól (négy hang). A végleges, telefonos magyar hangok a böngészős változatban hallhatók.'; $('voiceWarn').classList.remove('hidden'); }
  }
  if (sampler && cfg.claudeTr && cfg.src !== 'sim') claudeWarm();
  stab = new Stabilizer({ settleMs: cfg.settleMs, known: t => { const x = parseSpeaker(t).text; const h = pack.locate(x, { peek: true, nearMin: 0.82 }) || pack.expect(x); /* [VÁLTOZÁS v8] + várt sor az azonosított jelenetben */ return h ? (h.hu || tcache[norm(h.en)] || null) : null; } /* [VÁLTOZÁS v3] régen: pack.find(...)?.hu */ });
  lastSpeaker = null;
  pack.anchor = -1; lastPackIdx = -1; // [VÁLTOZÁS v3]
  makePlayer();
  running = true;
  renderButtons();
  if (!inArtifact) { try { wakeLock = await navigator.wakeLock?.request('screen'); } catch { /* nem kritikus */ } }
  // az első hangnak koppintásból kell indulnia, különben a böngésző némán hagyja
  if (engine instanceof WebSpeech) { speechSynthesis.cancel(); engine.speak('Súgó indul.', { rate: cfg.base }); }
  try {
    if (cfg.src === 'sim') { setStatus('Szimulátor fut: ' + SCENES[cfg.scene].name); simLoop(); }
    else {
      if (cfg.src === 'camera') await startCamera();
      else {
        const v = $('video');
        if (!v.src) throw new Error('Előbb válassz videófájlt a Beállításokban.');
        v.currentTime = 0; await v.play();
      }
      ocrLoop();
    }
  } catch (e) {
    stop(cfg.src !== 'camera' ? (e.message || String(e))
      : inArtifact ? 'A Claude appon belül a kamera tiltva van. Itt a Szimulátor és a Videófájl működik: vedd fel a telefonnal a képernyőt, és azt a felvételt add meg.'
      : 'A kamera nem indult el: ' + (e.message || e.name) + '. Engedélyezd a kamerát az oldalnak (HTTPS kell hozzá).');
  }
  window.__sugo.started = true;
}
function stop(msg) {
  running = false;
  player?.stop();
  if (cfg.src === 'camera') stopCamera(); else $('video').pause();
  wakeLock?.release?.().catch(() => {}); wakeLock = null;
  setStatus(msg || 'Leállítva.');
  renderButtons();
}

// ---------- megjelenítés ----------
const STATE_HU = { queued: 'sorban', speaking: 'most szól', spoken: '', cut: 'elvágva', trimmed: 'rövidítve',
  dropped: 'kihagyva', skipped: 'átugorva', 'nofordítás': 'nincs fordítás' };
function renderLog() {
  const ul = $('log');
  ul.textContent = '';
  $('logEmpty').classList.toggle('hidden', log.length > 0);
  for (const u of log.slice(-60).reverse()) {
    const li = document.createElement('li');
    li.className = u.state;
    const who = document.createElement('div'); who.className = 'who'; who.textContent = u.name;
    for (const t of [STATE_HU[u.state], u.src]) if (t) { const s = document.createElement('span'); s.className = 'tag'; s.textContent = t; who.append(s); }
    const hu = document.createElement('div'); hu.className = 'hu'; hu.textContent = u.hu || '—';
    const en = document.createElement('div'); en.className = 'en'; en.textContent = u.en;
    li.append(who, hu, en);
    if (u.hu) li.onclick = () => engine.speak(u.hu, { pitch: u.pitch, rate: cfg.base });
    ul.append(li);
  }
}
function renderButtons() {
  $('btnStart').textContent = running ? 'Állj' : 'Indít';
  for (const id of ['btnPause', 'btnSkip', 'btnRepeat', 'btnRepeat3']) $(id).disabled = !running;
  $('btnPause').textContent = player?.paused ? 'Folytat' : 'Szünet';
}
function renderChars() {
  const box = $('chars');
  const keys = Object.keys(voices.map);
  $('charsEmpty').classList.toggle('hidden', keys.length > 0);
  if (box.dataset.sig === keys.join('|')) return; // csúszka húzása közben ne rajzoljuk újra
  box.dataset.sig = keys.join('|');
  box.textContent = '';
  for (const k of keys) {
    const c = voices.map[k];
    const el = document.createElement('div'); el.className = 'char';
    const h = document.createElement('header');
    const nm = document.createElement('b'); nm.textContent = c.name;
    const kind = document.createElement('span'); kind.className = 'tag'; kind.textContent = c.kind === 'no' ? 'női' : 'férfi';
    nm.append(kind);
    // [VÁLTOZÁS v3] a címkére koppintva férfi <-> női; új, a többiektől elütő hangmagasságot kap
    kind.style.cursor = 'pointer'; kind.title = 'Koppints a váltáshoz';
    kind.onclick = () => {
      c.kind = c.kind === 'no' ? 'ferfi' : 'no';
      c.pitch = +voices._pick(c.kind, k).toFixed(2); c.locked = true;
      store.set(voiceKey(), voices.map); box.dataset.sig = '-'; renderChars();
    };
    const play = document.createElement('button'); play.textContent = 'Próba';
    // play.onclick = () => engine.speak(c.name + ' vagyok, így fogok beszélni.', { pitch: c.pitch, rate: cfg.base * c.rate });   // [VÁLTOZÁS v3]
    play.onclick = () => engine.speak(c.name + ' vagyok, így fogok beszélni.', { pitch: c.pitch, rate: cfg.base * c.rate, voiceURI: c.kind === 'no' ? cfg.voiceF : cfg.voiceM });
    h.append(nm, play); el.append(h);
    for (const [prop, label, min, max] of [['pitch', 'Hangmagasság', 0.3, 1.9], ['rate', 'Saját tempó', 0.8, 1.2]]) {
      const l = document.createElement('label');
      const out = document.createElement('span'); out.textContent = c[prop].toFixed(2);
      const r = document.createElement('input'); r.type = 'range'; r.min = min; r.max = max; r.step = 0.05; r.value = c[prop];
      r.oninput = () => { c[prop] = +r.value; c.locked = true; out.textContent = c[prop].toFixed(2); store.set(voiceKey(), voices.map); };
      l.append(label, r, out); el.append(l);
    }
    box.append(el);
  }
}
function renderPack() {
  // $('packInfo').textContent = `Aktív csomag: ${pack.game} · ${pack.lines.length} előre lefordított sor. A csomagban lévő sorok fordítás nélkül, azonnal szólnak.`;   // [VÁLTOZÁS v3]
  const withHu = pack.lines.filter(l => l.hu).length;
  $('packInfo').textContent = `Aktív csomag: ${pack.game} · ${pack.lines.length} sor a szövegkönyvben, ebből ${withHu} előre lefordítva. A többit a jelenet felismerése után előre fordítja.`;
  if ($('clipInfo')) $('clipInfo').textContent = engine?.loaded ? `Felvett hang betöltve: ${engine.index.size} mondat (${engine.meta?.voices?.f || 'női'} és ${engine.meta?.voices?.m || 'férfi'} hang).` : 'Felvett hang nincs betöltve: a telefon beszédszintézise szól.'; // [VÁLTOZÁS v8]
  $('collInfo').textContent = `Gyűjtött ismeretlen sorok: ${collected.length}. Ezekhez nem volt fordítás; letöltve lefordíthatók, és visszatölthetők csomagként.`;
}
function fillVoices() {
  const sel = $('sVoice'); if (!sel || !engine) return;
  sel.textContent = '';
  const warn = $('voiceWarn');
  if (!hasSpeech) {
    warn.textContent = 'Ebben a böngészőben nincs beszédszintézis; a napló működik, hang nincs.';
    warn.classList.remove('hidden'); return;
  }
  if (!engine.voices.length) {
    sel.append(new Option('(a rendszer alapértelmezése)', ''));
    warn.textContent = 'A böngésző nem listáz magyar hangot. Androidon: Beállítások → Kisegítő lehetőségek → Szövegfelolvasás → Google beszédszolgáltatás → magyar hangadat telepítése. Enélkül a telefon angol kiejtéssel olvashat.';
    warn.classList.remove('hidden'); return;
  }
  warn.classList.add('hidden');
  for (const v of engine.voices) sel.append(new Option(v.name, v.voiceURI));
  sel.value = engine.voice?.voiceURI || '';
  // [VÁLTOZÁS v3]
  const multi = (engine.voices?.length || 0) > 1;
  for (const [id, key] of [['sVoiceF', 'voiceF'], ['sVoiceM', 'voiceM']]) {
    const el = $(id); if (!el) continue;
    el.closest('label').classList.toggle('hidden', !multi);
    el.textContent = ''; el.append(new Option('(az alap magyar hang)', ''));
    for (const v of engine.voices || []) el.append(new Option(v.name, v.voiceURI));
    el.value = cfg[key] || '';
  }
}
function applyRoi() {
  const r = cfg.roi, el = $('roi');
  el.style.left = r.x * 100 + '%'; el.style.top = r.y * 100 + '%';
  el.style.width = r.w * 100 + '%'; el.style.height = r.h * 100 + '%';
}
function applySrc() {
  const sim = cfg.src === 'sim';
  $('simscreen').classList.toggle('hidden', !sim);
  $('video').classList.toggle('hidden', sim);
  $('roi').classList.toggle('hidden', sim);
  $('rowScene').classList.toggle('hidden', !sim);
  $('rowFile').classList.toggle('hidden', cfg.src !== 'file');
  $('stagehint').textContent = sim
    ? 'Szimulátor: a fenti „képernyőn" jelenik meg az angol felirat, ahogy a játékban.'
    : 'Húzd az ujjad a képen a feliratsáv kijelöléséhez. Csak a sárga keretben lévő szöveget olvasom.';
}

// ---------- kezelők ----------
function bind() {
  $('btnStart').onclick = () => (running ? stop() : start());
  $('btnPause').onclick = () => { player.paused ? player.resume() : player.pause(); renderButtons(); };
  $('btnSkip').onclick = () => player.skip();
  $('btnRepeat').onclick = () => player.repeat(1);
  $('btnRepeat3').onclick = () => player.repeat(3);
  const nudge = d => {
    cfg.base = Math.max(0.6, Math.min(1.6, +(cfg.base + d).toFixed(2)));
    if (cfg.max < cfg.base) cfg.max = cfg.base;
    if (player) { player.cfg.base = cfg.base; player.cfg.max = cfg.max; }
    $('sBase').value = cfg.base; $('sMax').value = cfg.max; saveCfg();
    setStatus('Alaptempó: ' + cfg.base.toFixed(2).replace('.', ',') + '×');
  };
  $('btnSlower').onclick = () => nudge(-0.1);
  $('btnFaster').onclick = () => nudge(+0.1);

  for (const b of document.querySelectorAll('.tabs button')) b.onclick = () => {
    for (const o of document.querySelectorAll('.tabs button')) {
      o.setAttribute('aria-selected', o === b);
      $('tab-' + o.dataset.tab).classList.toggle('hidden', o !== b);
    }
  };

  SCENES.forEach((s, i) => $('sScene').append(new Option(s.name, i)));
  const fields = { sSrc: 'src', sScene: 'scene', sMode: 'mode', sAnn: 'announce', sBase: 'base', sMax: 'max', sNudge: 'nudge', sDrop: 'dropAt', sSettle: 'settleMs', sConf: 'minConf' };
  for (const [id, key] of Object.entries(fields)) {
    const el = $(id); el.value = cfg[key];
    el.onchange = () => {
      const num = el.type === 'number' || id === 'sScene';
      cfg[key] = num ? +el.value : el.value;
      saveCfg();
      if (id === 'sSrc') { if (running) stop(); applySrc(); }
      if (id === 'sScene' && running) stop();
      if (player) Object.assign(player.cfg, { base: cfg.base, max: Math.max(cfg.max, cfg.base), dropAt: cfg.dropAt, nudge: cfg.nudge, mode: cfg.mode, announce: cfg.announce });
      stab.settleMs = cfg.settleMs;
    };
  }
  $('sWhite').checked = cfg.whiteOnly;
  $('sWhite').onchange = () => { cfg.whiteOnly = $('sWhite').checked; saveCfg(); };
  $('sClaudeTr').checked = cfg.claudeTr;
  $('sClaudeTr').onchange = () => { cfg.claudeTr = $('sClaudeTr').checked; saveCfg(); };
  $('sOnline').checked = cfg.online;
  $('sOnline').onchange = () => { cfg.online = $('sOnline').checked; saveCfg(); };
  $('sMmEmail').value = cfg.mmEmail || ''; // [VÁLTOZÁS v3]
  $('sMmEmail').onchange = () => { cfg.mmEmail = $('sMmEmail').value.trim(); saveCfg(); };
  $('sVoice').onchange = () => { cfg.voiceURI = $('sVoice').value; saveCfg(); engine.refresh(); };
  // [VÁLTOZÁS v3] ha a telefon több magyar hangot ad, a női és a férfi szereplők külön hangot kaphatnak
  for (const [id, key] of [['sVoiceF', 'voiceF'], ['sVoiceM', 'voiceM']]) $(id).onchange = () => { cfg[key] = $(id).value; saveCfg(); };
  $('btnTestVoice').onclick = () => engine.speak('Ez a Súgó magyar hangja. Ha ezt érted, minden rendben.', { rate: cfg.base });
  $('sFile').onchange = () => {
    const f = $('sFile').files[0]; if (!f) return;
    const v = $('video'); v.srcObject = null; v.src = URL.createObjectURL(f); v.muted = true; v.loop = false;
    v.addEventListener('loadeddata', () => { v.currentTime = Math.min(1, (v.duration || 2) / 2); }, { once: true }); // látsszon egy képkocka a keret kijelöléséhez
    setStatus('Videó betöltve. Húzással jelöld ki a feliratsávot, aztán Indít.');
  };
  $('video').addEventListener('ended', async () => {
    if (!running || cfg.src !== 'file') return;
    await sleep(1200); await chain;
    while (running && (player.cur || player.queue.length)) await sleep(200);
    if (running) stop('A videó véget ért.');
  });
  $('video').addEventListener('loadedmetadata', () => {
    const v = $('video'); $('stage').style.aspectRatio = v.videoWidth + ' / ' + v.videoHeight;
  });

  // feliratsáv kijelölése húzással
  let drag = null;
  const st = $('stage');
  const pos = e => { const b = st.getBoundingClientRect(); return { x: Math.min(1, Math.max(0, (e.clientX - b.left) / b.width)), y: Math.min(1, Math.max(0, (e.clientY - b.top) / b.height)) }; };
  st.addEventListener('pointerdown', e => { if (cfg.src === 'sim') return; drag = pos(e); st.setPointerCapture(e.pointerId); });
  st.addEventListener('pointermove', e => {
    if (!drag) return;
    const p = pos(e);
    const r = { x: Math.min(drag.x, p.x), y: Math.min(drag.y, p.y), w: Math.abs(p.x - drag.x), h: Math.abs(p.y - drag.y) };
    if (r.w > 0.1 && r.h > 0.04) { cfg.roi = r; applyRoi(); }
  });
  st.addEventListener('pointerup', () => { if (drag) { drag = null; saveCfg(); } });

  // csomag
  $('pFile').onchange = async () => {
    const f = $('pFile').files[0]; if (!f) return;
    setStatus('Csomag beolvasása…'); // [VÁLTOZÁS v5]
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.lines)) throw new Error('hiányzik a "lines" lista');
      // await loadPack(data); store.set('sugo.pack', data);   // [VÁLTOZÁS v5]
      await loadPack(data);
      const ok = await bigStore.set('pack', data);
      store.set('sugo.pack', null); // a régi, kis tárolós példány ne foglalja a helyet
      setStatus('Csomag betöltve: ' + pack.game + (ok ? '' : ' (nem sikerült elmenteni: újraindítás után újra be kell tölteni)'));
    } catch (e) { setStatus('A csomag nem olvasható: ' + e.message); }
  };
  // [VÁLTOZÁS v2] napló másolása / feliratsáv-kép letöltése a hibakereséshez
  $('btnLogCopy').onclick = async () => {
    const ms = ocrTrace.map(o => o.ms).sort((a, b) => a - b);
    const lines = [
      `Súgó napló — ${new Date().toISOString()}`,
      `Eszköz: ${navigator.userAgent}`,
      `Kijelző: ${screen.width}x${screen.height}, kamera: ${$('video')?.videoWidth || '-'}x${$('video')?.videoHeight || '-'}`,
      `Csomag: ${pack.game} (${pack.lines.length} sor), magyar hang: ${engine?.voice?.name || engine?.voices?.length || '-'}`,
      `Beállítás: ${JSON.stringify({ ...cfg, roi: undefined, mmEmail: cfg.mmEmail ? '(megadva)' : '' })}`,
      `ROI: ${JSON.stringify(cfg.roi)}`,
      `Csomag-horgony: ${pack.anchor}, online keret elfogyott: ${mmQuotaHit ? new Date(mmQuotaHit).toLocaleTimeString() : 'nem'}`,
      `Felvett hang: ${engine?.loaded ? engine.index.size + ' klip, lejátszva ' + engine.hits + ', hiányzott ' + engine.misses : 'nincs betöltve'}`,
      `OCR idő (ms): ${ms.length ? `min ${ms[0]}, medián ${ms[ms.length >> 1]}, max ${ms[ms.length - 1]}, minták ${ms.length}` : 'nincs adat'}`,
      '', '--- Felolvasott / talált sorok ---',
      ...log.slice(-120).map(u => `[${u.state}${u.src ? '|' + u.src : ''}] ${u.name}: ${u.en}${u.hu ? '  =>  ' + u.hu : ''}`),
      '', '--- Nyers OCR (mit látott / mit tartott meg) ---',
      ...ocrTrace.map(o => `${o.t}s ${o.ms}ms c${o.conf} | ${o.raw}${o.kept !== o.raw ? '  ->  ' + (o.kept || '(eldobva)') : ''}`),
    ];
    const txt = lines.join('\n');
    let ok = false;
    try { await navigator.clipboard.writeText(txt); ok = true; } catch { /* lent a tartalék */ }
    if (!ok) {
      const ta = document.createElement('textarea'); ta.value = txt; document.body.append(ta); ta.select();
      try { ok = document.execCommand('copy'); } catch { ok = false; }
      ta.remove();
    }
    setStatus(ok ? 'Napló a vágólapon, illeszd be a chatbe.' : 'A másolást a böngésző nem engedte.');
  };
  $('btnRoiShot').onclick = () => {
    const c = grabRoi();
    if (!c) { setStatus('Nincs kép: indítsd el a kamerát vagy a videót.'); return; }
    c.toBlob(b => { const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'sugo-feliratsav.png'; a.click(); }, 'image/png');
  };
  // [VÁLTOZÁS v8] hangcsomag betöltése / eltávolítása
  $('hFile').onchange = async () => {
    const f = $('hFile').files[0]; if (!f) return;
    setStatus('Hangcsomag beolvasása…');
    try {
      const c = engine instanceof ClipSpeech ? engine : null;
      if (!c) throw new Error('ebben a nézetben nem használható');
      await c.load(f);
      const ok = await bigStore.set('hang', f);
      setStatus('Hangcsomag betöltve: ' + c.index.size + ' felvett mondat' + (ok ? '' : ' (nem sikerült elmenteni: újraindítás után újra be kell tölteni)'));
      renderPack();
    } catch (e) { setStatus('Hangcsomag hiba: ' + e.message); }
  };
  $('btnInstall').onclick = async () => { if (!installEvt) return; installEvt.prompt(); await installEvt.userChoice.catch(() => {}); installEvt = null; $('btnInstall').classList.add('hidden'); }; // [VÁLTOZÁS v9]
  if (matchMedia('(display-mode: standalone)').matches) $('installInfo').textContent = 'Telepített appként fut.';
  else $('installInfo').textContent = 'Telepítés: Chrome menü (⋮) → „Hozzáadás a kezdőképernyőhöz” / „Alkalmazás telepítése”.';
  $('btnClipOff').onclick = async () => { engine.unload?.(); await bigStore.set('hang', null); setStatus('Hangcsomag eltávolítva, a telefon hangja szól.'); renderPack(); };
  // [VÁLTOZÁS v8] Előfordítás: a csomag még le nem fordított sorait a böngésző saját (gépen futó) fordítója
  // egyben lefordítja, így játék közben már nem kell online fordítani. Asztali Chrome-ban működik; a kész
  // csomag letölthető és a telefonra tölthető. A gépi sorok mt:1 jelölést kapnak (később kézire cserélhetők).
  let preRun = false;
  const dl = (name, text, type) => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; a.click(); };
  $('btnPre').onclick = async () => {
    if (preRun) { preRun = false; return; }
    const say = t => { $('preInfo').textContent = t; };
    const T = self.Translator;
    if (!T) { say('Ebben a böngészőben nincs beépített fordító. Asztali gépen, friss Chrome-ban nyisd meg ezt az oldalt, ott töltsd be a csomagot, és ott indítsd.'); return; }
    preRun = true; $('btnPre').textContent = 'Előfordítás leállítása';
    try {
      say('Fordító előkészítése (első alkalommal letölti a magyar nyelvi csomagot)…');
      const tr = await T.create({ sourceLanguage: 'en', targetLanguage: 'hu', monitor(m) { m.addEventListener('downloadprogress', e => say('Nyelvi csomag letöltése: ' + Math.round((e.loaded || 0) * 100) + '%')); } });
      const half = $('preHalf').checked;
      const main = packData.lines.filter(l => (l.s ?? 0) === 0).length;
      const groups = new Map();
      packData.lines.forEach((l, i) => {
        if (l.hu || (half && ((l.s ?? 0) !== 0 || i > main / 2))) return;
        const k = norm(l.en); if (!k || k.split(' ').length < 2 && k.length < 4) return;
        (groups.get(k) || groups.set(k, []).get(k)).push(l);
      });
      const todo = [...groups.values()]; let done = 0, fail = 0; const rows = [];
      for (const ls of todo) {
        if (!preRun) break;
        // a kisípolt szó helyére egy valódi káromkodás kerül, hogy a fordító mondatként értse
        const en = ls[0].en.replace(/✱/g, 'fucking').replace(/\s+/g, ' ');
        let hu = null;
        try { hu = await within(tr.translate(en), 8000); } catch { /* kimarad */ }
        if (hu && hu.trim() && norm(hu) !== norm(en)) { for (const l of ls) { l.hu = hu.trim(); l.mt = 1; } rows.push(ls[0].en + '\t' + hu.trim()); } else fail++;
        if (++done % 25 === 0) { say(`Előfordítás: ${done} / ${todo.length} mondat` + (fail ? `, ${fail} kimaradt` : '')); await new Promise(r => setTimeout(r)); }
      }
      await bigStore.set('pack', packData); await loadPack(packData);
      say(`Kész: ${rows.length} mondat lefordítva` + (fail ? `, ${fail} kimaradt` : '') + (done < todo.length ? ` (leállítva ${done} / ${todo.length}-nál)` : '') + '. A két letöltött fájlból a csomagot töltsd a telefonra; a táblázatot küldd el, abból lesz hozzá felvett hang.');
      if (rows.length) { dl('sugo-csomag-eloforditva.json', JSON.stringify(packData), 'application/json'); dl('sugo-gepi-forditasok.tsv', rows.join('\n') + '\n', 'text/tab-separated-values'); }
    } catch (e) { say('Az előfordítás nem indult el: ' + (e?.message || e)); }
    preRun = false; $('btnPre').textContent = 'Hiányzó sorok előfordítása ezen a gépen';
  };
  $('btnPackDemo').onclick = async () => { store.set('sugo.pack', null); await bigStore.set('pack', null); await loadPack(await (await fetch('packs/demo.json')).json()); setStatus('Demócsomag aktív.'); };
  const collJson = () => JSON.stringify({ game: pack.game, lines: collected.map(en => ({ en, hu: '' })) }, null, 1);
  $('btnCollExport').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([collJson()], { type: 'application/json' }));
    a.download = 'sugo-ismeretlen-sorok.json'; a.click();
  };
  $('btnCollCopy').onclick = async () => {
    try { await navigator.clipboard.writeText(collJson()); setStatus('Vágólapra másolva.'); } catch { setStatus('A másolást a böngésző nem engedte.'); }
  };
  $('btnCollClear').onclick = () => { collected = []; store.set('sugo.collected', collected); renderPack(); };
  $('btnVoicesReset').onclick = () => { store.set(voiceKey(), {}); voices = new VoiceAllocator({}, pack.characters); $('chars').dataset.sig = '-'; renderChars(); };
}

// [VÁLTOZÁS v9] telepíthető app: service worker + telepítés gomb. A Claude appon belüli nézetben nem fut.
let installEvt = null;
if (!inArtifact && 'serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; $('btnInstall')?.classList.remove('hidden'); });
window.addEventListener('appinstalled', () => { installEvt = null; $('btnInstall')?.classList.add('hidden'); if ($('installInfo')) $('installInfo').textContent = 'Telepítve: a Súgó ikonja ott van a kezdőképernyőn.'; });
// a betöltött csomagot és hangcsomagot a böngésző ne törölhesse helyhiány esetén
navigator.storage?.persist?.().catch(() => {});
// ---------- belépés ----------
// [VÁLTOZÁS v11] állókép kiolvasása ugyanazzal a szűrővel és felismerővel (teszthez, hangoláshoz)
async function testImage(url, roi) {
  const im = new Image(); im.src = url; await im.decode();
  const c = grabRoi(im, roi); const w = await getWorker(); const { data } = await w.recognize(c);
  return { utt: splitUtterances(pickWords(data)), raw: (data.text || '').trim(), conf: Math.round(data.confidence), words: (data.words || []).map(x => x.text + ':' + Math.round(x.confidence)).join(' ') };
}
window.__sugo = { testImage, log, cfg, get player() { return player; }, get engine() { return engine; }, get ocrSeen() { return ocrSeen; }, get running() { return running; }, grabRoi, getWorker, start, stop, ready: false };
bind();
// engine = hasSpeech ? new WebSpeech() : new MockSpeech();   // [VÁLTOZÁS v8]
engine = new ClipSpeech(hasSpeech ? new WebSpeech() : new MockSpeech());
{ const savedClips = await bigStore.get('hang'); if (savedClips) { try { await engine.load(savedClips); } catch { /* hibás fájl: marad a belső hang */ } } }
fillVoices();
applySrc(); applyRoi(); renderButtons();
// const savedPack = store.get('sugo.pack', null);   // [VÁLTOZÁS v5]
const savedPack = (await bigStore.get('pack')) || store.get('sugo.pack', null);
await loadPack(savedPack || await (await fetch('packs/demo.json')).json());
window.__sugo.ready = true;
if (params.get('auto')) start();
