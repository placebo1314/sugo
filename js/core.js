// Súgó — magfüggvények. Nincs benne DOM, ezért Node alatt is tesztelhető.

// ---------- szöveg ----------
export function norm(s) {
  return (s || '')
    .toLowerCase()
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = new Array(b.length + 1);
  let cur = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;
  for (let i = 1; i <= a.length; i++) {
    cur[0] = i;
    const ca = a.charCodeAt(i - 1);
    for (let j = 1; j <= b.length; j++) {
      const cost = ca === b.charCodeAt(j - 1) ? 0 : 1;
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
    }
    [prev, cur] = [cur, prev];
  }
  return prev[b.length];
}

// 0..1, normalizált szövegen
export function similarity(a, b) {
  const x = norm(a), y = norm(b);
  if (!x && !y) return 1;
  const m = Math.max(x.length, y.length);
  if (!m) return 1;
  return 1 - levenshtein(x, y) / m;
}

// OCR-kimenet rendbetétele: sortörések, szemét a széleken
export function cleanOcr(raw) {
  let t = (raw || '').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
  t = t.replace(/^[^A-Za-z0-9"'“‘(\[¿¡]+/, '').replace(/[|_~^`]+$/g, '').trim();
  t = t.replace(/(^|[\s"'(])[|\]\[](?=[\s,.'!?]|$)/g, '$1I'); // a magányos "I"-t az OCR gyakran "|"-nek látja
  t = t.replace(/\s+([,.!?;:])/g, '$1');
  // a háttérből beolvasott egy-két karakteres szemét levágása a széleken
  const junk = w => w.length <= 2 && !/^(I|a|A|[A-Z][a-z]|[a-z]{2}|\d{1,2}[.:]?)$/.test(w) || /^[^A-Za-z0-9]+$/.test(w);
  let words = t.split(' ');
  // "A 4 Mike: …" → ha a név előtt csak rövid törmelék áll, a névtől kezdünk
  const ni = words.findIndex(w => /^[A-ZÀ-Ž][A-Za-zÀ-ž'.-]{2,}:$/.test(w) || /^\d{1,2}:$/.test(w));
  if (ni > 0 && ni <= 4) {
    let start = /^\d/.test(words[ni]) ? ni - 1 : ni; // "Passerby 1:" → a szám előtti szó a név része
    if (start >= 0 && words.slice(0, start).every(w => w.length <= 2)) words = words.slice(start);
  }
  while (words.length > 1 && junk(words[0])) words.shift();
  while (words.length > 1 && (junk(words[words.length - 1]) || (/^[A-Za-z0-9]$/.test(words[words.length - 1]) && /[.!?…]$/.test(words[words.length - 2])))) words.pop();
  return words.join(' ');
}

// Értelmes szövegnek látszik-e (nem HUD-szemét)
export function looksLikeText(t) {
  if (!t) return false;
  const letters = (t.match(/[A-Za-z]/g) || []).length;
  if (letters < 3) return false;
  const nonSpace = t.replace(/\s/g, '').length;
  return letters / nonSpace >= 0.6;
}

// ---------- szerepfelismerés ----------
const NOT_NAMES = new Set(['note', 'warning', 'objective', 'tip', 'hint', 'mission', 'new',
  'reward', 'wanted', 'time', 'press', 'hold', 'tap', 'http', 'https', 'error', 'loading']);

export function normName(n) {
  return norm(n).replace(/\s+/g, ' ');
}

// "Lucia: szöveg" → { speaker: 'Lucia', text: 'szöveg' }
// [VÁLTOZÁS v11] Több képernyősor -> megszólalások. Új megszólalás ott kezdődik, ahol a sor "Név: …" alakú;
// a név nélküli sor az előző folytatása (hosszú felirat második sora).
export function splitUtterances(raw) {
  const out = [];
  for (const ln of String(raw || '').split('\n')) {
    const c = cleanOcr(ln);
    if (!c) continue;
    if (out.length && !parseSpeaker(c).speaker) out[out.length - 1] = cleanOcr(out[out.length - 1] + ' ' + c);
    else out.push(c);
  }
  return out;
}
export function parseSpeaker(line) {
  const m = /^([A-ZÀ-Ž][A-Za-zÀ-ž0-9'.\- ]{0,24}?)\s?:\s+(\S.*)$/.exec(line || '');
  if (!m) return { speaker: null, text: line || '' };
  const name = m[1].trim();
  const words = name.split(/\s+/);
  if (words.length > 3) return { speaker: null, text: line };
  // többszavas névnél minden szó nagybetűs vagy szám ("Old Man 2" igen, "He said this" nem)
  if (words.length > 1 && !words.every(w => /^[A-ZÀ-Ž0-9]/.test(w))) return { speaker: null, text: line };
  if (NOT_NAMES.has(normName(words[0]))) return { speaker: null, text: line };
  if (/^\d+$/.test(name)) return { speaker: null, text: line };
  return { speaker: name, text: m[2].trim() };
}

// "Passerby 2" → { base: 'passerby', num: 2 }
export function crowdParts(name) {
  const m = /^(.*?)[\s#]*(\d+)$/.exec(name.trim());
  if (!m || !m[1].trim()) return { base: normName(name), num: null };
  return { base: normName(m[1]), num: parseInt(m[2], 10) };
}

// Ugyanaz a felirat két hiányos olvasata? (az egyik szavai szinte mind megvannak a másikban)
export function sameBox(a, b) {
  const x = norm(a).split(' ').filter(Boolean), y = norm(b).split(' ').filter(Boolean);
  if (x.length < 2 || y.length < 2) return norm(a) === norm(b);
  const [sh, lg] = x.length <= y.length ? [x, y] : [y, x];
  const set = new Set(lg);
  const hit = sh.filter(w => set.has(w)).length;
  return hit / sh.length >= 0.8 && sh.length / lg.length >= 0.5;
}

// ---------- stabilizáló: mikor "kész" egy felirat ----------
export class Stabilizer {
  constructor(opt = {}) {
    this.settleMs = opt.settleMs ?? 350;
    this.dup = opt.dup ?? 0.85;
    this.dupMs = opt.dupMs ?? 6000; // ennyi időn belül számít ismétlésnek ugyanaz a sor
    this.known = opt.known || null; // text => a szövegkönyvi sor kulcsa, vagy null (ismert sornál nem várunk)
    this.emittedKey = null;
    this.clearMs = opt.clearMs ?? 600;
    this.reads = [];      // utolsó olvasatok (szavazáshoz)
    this.cand = '';       // jelenlegi jelölt
    this.candSince = 0;
    this.emittedCur = ''; // amit a jelenleg látható dobozból már kiadtunk
    this.recent = [];     // utolsó kiadott sorok (duplikátumszűréshez)
    this.emptySince = null;
    this.cleared = true;
  }

  _same(a, b) {
    const x = norm(a), y = norm(b);
    if (x === y) return true;
    return Math.abs(x.length - y.length) <= 2 && similarity(a, b) >= 0.93;
  }

  // text: az aktuális OCR-olvasat (lehet üres), t: idő ms-ben. Visszaad eseménylistát.
  push(text, t) {
    const out = [];
    const ok = looksLikeText(text);
    if (!ok) {
      if (this.emptySince === null) this.emptySince = t;
      if (!this.cleared && t - this.emptySince >= this.clearMs) {
        this.cleared = true;
        this.reads = [];
        this.emittedKey = null;
        this.cand = '';
        this.emittedCur = '';
        out.push({ type: 'clear', t });
      }
      return out;
    }
    this.emptySince = null;
    // Szavazás az utolsó néhány olvasat között: egy-egy zajos olvasat nem indítja újra a várakozást.
    this.reads.push({ text, t });
    if (this.reads.length > 5) this.reads.shift();
    // a szövegkönyv ismeri (kulcsot ad vissza): azonnal mehet, nem kell megvárni a megállapodást
    const key = this.known?.(text) || null;
    const known = !!key;
    if (known && key === this.emittedKey) { // ugyanaz a szövegkönyvi sor, csak közben teljesebb lett a képen
      this.emittedCur = text; this.cand = text; this.candSince = t;
      if (this.recent.length) this.recent[this.recent.length - 1].t = t;
      return out;
    }
    const mates = this.reads.filter(r => this._same(r.text, text));
    if (!known && mates.length < 2) return out;
    if (!this._same(text, this.cand)) { this.cand = text; this.candSince = mates[0].t; }
    // az egyforma olvasatok közül a hosszabbat tartjuk
    if (text.length > this.cand.length) this.cand = text;
    const ends = /[.!?…"”’)\]—-]$/.test(this.cand);
    const need = ends ? Math.min(this.settleMs, 200) : this.settleMs;
    if (!known && t - this.candSince < need) return out;
    if (this._same(this.cand, this.emittedCur)) { // már kiadtuk, csak áll a képen
      if (this.recent.length) this.recent[this.recent.length - 1].t = t;
      return out;
    }

    let line = this.cand;
    let cont = false;
    // folytatás? (a doboz ugyanaz, csak hozzáíródott)
    if (this.emittedCur) {
      const k = this.emittedCur.split(/\s+/).length;
      const words = this.cand.split(/\s+/);
      if (words.length > k && similarity(words.slice(0, k).join(' '), this.emittedCur) >= 0.88) {
        line = words.slice(k).join(' ');
        cont = true;
      }
    }
    // ugyanannak a doboznak egy másik, hiányos olvasata (kimaradt szó, lemaradt név) nem új sor
    if (!cont && this.emittedCur && sameBox(this.cand, this.emittedCur)) {
      if (this.recent.length) this.recent[this.recent.length - 1].t = t;
      return out;
    }
    this.emittedCur = this.cand;
    this.emittedKey = key;
    this.cleared = false;
    // OCR-villódzás után ugyanaz a sor ne szóljon újra; később viszont jogosan megismétlődhet ("Nem." … "Nem.")
    if (!cont && this.recent.some(r => t - r.t < this.dupMs && (similarity(r.text, line) >= this.dup || sameBox(r.text, line)))) return out;
    if (!looksLikeText(line)) return out;
    this.recent.push({ text: cont ? this.cand : line, t });
    if (this.recent.length > 6) this.recent.shift();
    out.push({ type: 'line', text: line, full: this.cand, cont, t });
    return out;
  }
}

// ---------- szövegkönyv-csomag ----------
// [VÁLTOZÁS v2] a YouTube által kicsillagozott szavak
const SWEAR = /\b(?:mother)?fuck\w*|\bf+u+c+k+\w*|\bsh[i1]t\w*|\bbitch\w*|\bcunt\w*|\bpuss(?:y|ies)\b|\bnigg\w*|\bwhore\w*/gi;
// export const stripSwears = s => (s || '').replace(SWEAR, ' ').replace(/\s+/g, ' ').trim();   // [VÁLTOZÁS v6] + ✱
const SWEAR1 = new RegExp(SWEAR.source, 'i'); // [VÁLTOZÁS v6] állapot nélküli változat a .test-hez
const swKey = s => norm(s.replace(/(✱\s*)+/g, ' xswx ')); // [VÁLTOZÁS v6]
export const stripSwears = s => (s || '').replace(SWEAR, ' ').replace(/✱/g, ' ').replace(/\s+/g, ' ').trim();

// [VÁLTOZÁS v6] csak káromkodásból álló sorok: a játék kiírja, a YouTube-felirat kicsillagozza, így a
// csomagban nincs megfelelőjük. Cifra magyar változatok, váltogatva.
export const SWEAR_HU = { // [VÁLTOZÁS v8] export: a hangcsomag-építő is felveszi
  'fuck': ['Bassza meg!', 'A kurva életbe!', 'Az isten bassza meg!', 'Bazmeg!'],
  'fucking hell': ['A kurva életbe!', 'Bassza meg az isten!', 'Kurva élet!'],
  'oh fuck': ['Ó, bassza meg!', 'Ó, a kurva életbe!', 'Jaj, bazmeg!'],
  'shit': ['Szar!', 'A rohadt életbe!', 'Bassza meg!', 'A francba!'],
  'oh shit': ['Ó, a kurva életbe!', 'Jaj, bassza meg!', 'Ó, szar!', 'Ó, az anyját!'],
  'holy shit': ['Szent szar!', 'A jó kurva életbe!', 'Az anyját!', 'Ez kurva durva!'],
  'what the fuck': ['Mi a kurva élet?', 'Mi a faszom?', 'Mi a lófasz?', 'Mi a büdös franc?'],
  'what the shit': ['Mi a szar?', 'Mi a franc?'],
  'fuck you': ['Baszd meg!', 'Kapd be!', 'Menj a picsába!', 'Kurva anyád!'],
  'fuck off': ['Húzz a picsába!', 'Takarodj a francba!', 'Kopj le, bazmeg!'],
  'fuck this': ['Leszarom!', 'Szarok rá!', 'A kurva életbe ezzel!'],
  'fuck that': ['Azt már nem, bazmeg!', 'Leszarom!', 'Lófaszt!'],
  'fuck me': ['Bassza meg!', 'A kurva életbe!', 'Basszus, ez nem igaz!'],
  'motherfucker': ['Anyabaszó!', 'Te geci!', 'Te rohadt szemétláda!'],
  'son of a bitch': ['Kurva anyád!', 'Te szemétláda!', 'Az a kurva anyja!'],
  'bitch': ['Ribanc!', 'Kurva!', 'Rohadék!'],
  'bullshit': ['Faszság!', 'Lószar!', 'Hülyeség, bazmeg!'],
  'goddamn it': ['Az isten bassza meg!', 'Az istenit neki!', 'Istenverte francba!'],
  'god damn it': ['Az isten bassza meg!', 'Az istenit neki!', 'Istenverte francba!'],
  'goddamn': ['Az istenit!', 'Istenverte!', 'A kurva életbe!'],
  'shut the fuck up': ['Kussolj, bazmeg!', 'Pofa be!', 'Fogd be a pofád!'],
  'get the fuck out': ['Húzz el a picsába!', 'Takarodj innen, bazmeg!'],
  'get the fuck out of here': ['Húzz el a picsába innen!', 'Takarodj innen, bazmeg!'],
  'are you fucking kidding me': ['Most szórakozol velem, bazmeg?', 'Ezt nem mondod komolyan, a kurva életbe?'],
  'piece of shit': ['Szaralak!', 'Rohadék!', 'Mocskos szemétláda!'],
  'asshole': ['Seggfej!', 'Pöcs!', 'Seggarc!'],
  'dickhead': ['Faszfej!', 'Fasszopó!'],
  'jesus christ': ['Jézusom!', 'Te jó isten!', 'Jézus Mária!'],
};
const SWEAR_TAIL = new Set(['man', 'bro', 'dude', 'homie', 'buddy', 'jay', 'jason', 'lucia', 'lou', 'cal', 'brian', 'donnie']);
const swearLast = new Map();
export function swearLine(en) {
  let n = norm(en);
  if (!n) return null;
  let tail = '';
  const ws = n.split(' ');
  if (ws.length > 1 && SWEAR_TAIL.has(ws.at(-1))) { tail = ws.pop(); n = ws.join(' '); }
  if (n.startsWith('oh ') && !SWEAR_HU[n]) n = n.slice(3);
  const alts = SWEAR_HU[n];
  if (!alts) return null;
  let i = Math.floor(Math.random() * alts.length);
  if (i === swearLast.get(n)) i = (i + 1) % alts.length;
  swearLast.set(n, i);
  let hu = alts[i];
  if (tail && !['man', 'bro', 'dude', 'homie', 'buddy'].includes(tail)) hu = hu.replace(/([!?.])$/, ', ' + tail[0].toUpperCase() + tail.slice(1) + '$1');
  return hu;
}

export class Pack {
  constructor(data = {}) {
    this.game = data.game || 'névtelen';
    this.lines = data.lines || [];
    this.characters = data.characters || {};
    this.exact = new Map();
    this.exactSw = new Map(); // [VÁLTOZÁS v6] "What the ✱ is this?" -> a káromkodásos sor
    this.byToken = new Map();
    this.freq = new Map();   // [VÁLTOZÁS v3] hányszor szerepel ugyanaz a sor (a gyakori töltelék nem horgonyoz)
    this.anchor = -1;        // [VÁLTOZÁS v3] az utoljára biztosan felismert sor helye a szövegkönyvben
    this.cast = {}; // [VÁLTOZÁS v10] szereposztás: szereplő neve -> hangrecept azonosítója
    for (const [k, v] of Object.entries(data.cast || {})) this.cast[normName(k)] = v;
    this.phr = data.phr || {}; // [VÁLTOZÁS v4] gyakori fordulatok változatai: norm(en) -> [hu, hu2, ...]
    this.phrLast = new Map();
    // [VÁLTOZÁS v6] jelenetek (format 2): c = jelenet-azonosító, a jelenet sorai egymás után állnak
    this.scenes = !!data.scenes;
    this.sceneStart = new Map(); this.sceneEnd = new Map();
    this.lines.forEach((l, i) => {
      if (l.c == null) return;
      if (!this.sceneStart.has(l.c)) this.sceneStart.set(l.c, i);
      this.sceneEnd.set(l.c, i);
    });
    this.miss = 0;
    this.lines.forEach((l, i) => {
      const n = norm(l.en);
      if (!n) return;
      this.freq.set(n, (this.freq.get(n) || 0) + 1);
      // if (!this.exact.has(n)) this.exact.set(n, i);   // [VÁLTOZÁS v6]
      const star = l.en.includes('✱');
      if (star) this.exactSw.set(swKey(l.en), i);
      if (!this.exact.has(n) || (!star && this.lines[this.exact.get(n)].en.includes('✱'))) this.exact.set(n, i);
      for (const tok of new Set(n.split(' ').filter(w => w.length > 3))) {
        if (!this.byToken.has(tok)) this.byToken.set(tok, []);
        this.byToken.get(tok).push(i);
      }
    });
  }

  // [VÁLTOZÁS v2] előbb szó szerint, aztán káromkodás nélkül is keres:
  // a YouTube-feliratból épült csomagból ezek hiányoznak, a játék felirata viszont kiírja őket
  find(en, minScore = 0.82) {
    const hit = this._find(en, minScore);
    if (hit) return hit;
    const loose = stripSwears(en);
    return norm(loose) && norm(loose) !== norm(en) ? this._find(loose, minScore) : null;
  }

  // { hu, sp, score } vagy null
  _find(en, minScore = 0.82) { // [VÁLTOZÁS v2] régi neve: find
    const n = norm(en);
    if (!n) return null;
    if (SWEAR1.test(en) && this.exactSw.size) { // [VÁLTOZÁS v6] káromkodó felirat: előbb a ✱-os csomagsor
      const i = this.exactSw.get(swKey(en.replace(SWEAR, ' ✱ ')));
      if (i != null) { const l = this.lines[i]; return { hu: l.hu, sp: l.sp || null, en: l.en, score: 1, idx: i }; }
    }
    if (this.exact.has(n)) {
      const l = this.lines[this.exact.get(n)];
      return { hu: l.hu, sp: l.sp || null, en: l.en, score: 1, idx: this.exact.get(n) }; // [VÁLTOZÁS v3] + idx
    }
    const votes = new Map();
    for (const tok of new Set(n.split(' ').filter(w => w.length > 3))) {
      for (const i of this.byToken.get(tok) || []) votes.set(i, (votes.get(i) || 0) + 1);
    }
    const cands = [...votes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 12);
    let best = null;
    for (const [i] of cands) {
      const s = similarity(en, this.lines[i].en);
      if (s >= minScore && (!best || s > best.score)) {
        best = { hu: this.lines[i].hu, sp: this.lines[i].sp || null, en: this.lines[i].en, score: s, idx: i }; // [VÁLTOZÁS v3] + idx
      }
    }
    return best;
  }

  // ---------- [VÁLTOZÁS v3] szövegkönyv-horgony ----------
  // A felismert (akár csonka) sort előbb az utolsó találat környékén keresi, engedékenyen;
  // ha ott nincs, az egész csomagban, szigorúan. Így a jelenet sorrendje segít, de nem kötelező:
  // bármelyik jelenet bármikor jöhet, az első biztos sora áthelyezi a horgonyt.
  // { hu, sp, en, score, idx, near } vagy null. peek: nem mozdítja a horgonyt.
  // [VÁLTOZÁS v11] Hihető-e, hogy ez valódi angol felirat? A szövegkönyv szókincsével ellenőrzünk: ha a hosszabb
  // szavak többsége sosem fordul elő benne, az rossz kiolvasás. Kis csomagnál (kevés szó) nem szűrünk.
  plausible(en) {
    if (this.byToken.size < 3000) return true;
    const ws = norm(en).split(' ').filter(w => w.length > 3);
    if (ws.length < 2) return ws.length === 0 || this.byToken.has(ws[0]);
    return ws.filter(w => this.byToken.has(w)).length / ws.length >= 0.5;
  }
  // [VÁLTOZÁS v8] Várt sor: ha már azonosított jelenetben vagyunk, a következő n sor egyike jön a legnagyobb
  // eséllyel. Ilyenkor zajos vagy még csonka olvasat is elég (min), nem kell megvárni, hogy megállapodjon.
  // Nem mozdítja a horgonyt. Legalább 3 szó kell, hogy egy "Okay." ne ugrasson előre.
  expect(en, n = 4, min = 0.62) {
    if (this.anchor < 0 || norm(en).split(' ').length < 3) return null;
    const a = this.lines[this.anchor], scene = a.c;
    if (scene == null) return null;
    let best = null;
    for (let i = this.anchor + 1; i <= Math.min(this.sceneEnd.get(scene), this.anchor + n); i++) {
      const l = this.lines[i];
      if (l.c !== scene || (l.s ?? 0) !== (a.s ?? 0)) continue;
      const sc = lineScore(en, l.en) - (i - this.anchor - 1) * 0.02;
      if (sc >= min && (!best || sc > best.score)) best = { i, score: sc };
    }
    if (!best) return null;
    const l = this.lines[best.i];
    return { hu: l.hu, sp: l.sp || null, en: l.en, score: best.score, idx: best.i, near: true };
  }
  locate(en, { peek = false, back = 2, ahead = 25, nearMin = 0.6 } = {}) {
    if (!norm(en)) return null;
    let best = null;
    if (this.anchor >= 0) {
      const src = this.lines[this.anchor].s ?? 0;
      // const lo = Math.max(0, this.anchor - back), hi = Math.min(this.lines.length - 1, this.anchor + ahead);   // [VÁLTOZÁS v6]
      let lo = Math.max(0, this.anchor - back), hi = Math.min(this.lines.length - 1, this.anchor + ahead);
      const scene = this.lines[this.anchor].c;
      if (scene != null) {         // jelenetben: a jelenet végéig keres, azon túl soha
        lo = Math.max(this.sceneStart.get(scene), this.anchor - back);
        hi = this.sceneEnd.get(scene);
      } else if (this.scenes) {    // jeleneten kívüli sor (format 2): csak a közvetlen környezet
        hi = Math.min(this.lines.length - 1, this.anchor + 8);
      }
      for (let i = lo; i <= hi; i++) {
        const l = this.lines[i];
        if ((l.s ?? 0) !== src) continue;
        if (scene != null && l.c !== scene) continue;
        let sc = lineScore(en, l.en);
        if (sc < nearMin) continue;
        if (i < this.anchor && sc < 0.85) continue; // [VÁLTOZÁS v6] visszafelé csak biztos egyezés (ne a hasonló korábbi sort mondja újra)
        // a közvetlenül következő sor a legvalószínűbb; visszafelé és messze előre kicsit kevésbé
        sc -= i < this.anchor ? 0.06 : i === this.anchor ? 0.03 : Math.max(0, i - this.anchor - 1) * 0.004;
        if (!best || sc > best.score) best = { i, score: sc };
      }
    }
    if (best) {
      const l = this.lines[best.i];
      if (!peek) { this.anchor = best.i; this.miss = 0; } // [VÁLTOZÁS v6] + miss
      return { hu: l.hu, sp: l.sp || null, en: l.en, score: best.score, idx: best.i, near: true };
    }
    // [VÁLTOZÁS v6] ha három sor egymás után nem illik a jelenetbe, elengedjük (más jelenet vagy játékmenet jön)
    if (!peek && this.anchor >= 0 && ++this.miss >= 3) { this.anchor = -1; this.miss = 0; }
    // globális keresés: pontos / elmosódott, aztán csonka sor (a felirat fele) tartalmazás alapján
    let hit = this.find(en);
    if (!hit) {
      const n = norm(stripSwears(en)), votes = new Map();
      const ts = [...new Set(n.split(' ').filter(w => w.length > 3))];
      for (const tok of ts) for (const i of this.byToken.get(tok) || []) votes.set(i, (votes.get(i) || 0) + 1);
      for (const [i] of [...votes.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20)) {
        const sc = lineScore(en, this.lines[i].en);
        if (sc >= 0.82 && (!hit || sc > hit.score)) hit = { hu: this.lines[i].hu, sp: this.lines[i].sp || null, en: this.lines[i].en, score: sc, idx: i };
      }
    }
    if (!hit) return null;
    // csak jellegzetes sor helyezi át a horgonyt: elég hosszú és nem ismétlődik sokszor
    const n = norm(hit.en);
    if (!peek && n.split(' ').length >= 4 && (this.freq.get(n) || 1) <= 2) { this.anchor = hit.idx; this.miss = 0; } // [VÁLTOZÁS v6] + miss
    return { ...hit, near: false };
  }

  // [VÁLTOZÁS v4] a gyakori fordulatoknál változatot választ: nem ugyanazt kétszer egymás után,
  // és ha egy fordulat egy jelenetben többször jön, mindig a következő változat szól
  variant(en, hu) {
    const alts = this.phr[norm(en)];
    if (!alts?.length) return hu;
    const k = norm(en), last = this.phrLast.get(k) ?? -1;
    let i = Math.floor(Math.random() * alts.length);
    if (i === last) i = (i + 1) % alts.length;
    this.phrLast.set(k, i);
    return alts[i];
  }

  // a horgony utáni következő sorok (előfordításhoz)
  upcoming(k = 4) {
    if (this.anchor < 0) return [];
    // [VÁLTOZÁS v6] jelenetben az egész hátralévő jelenetet adja (előtöltéshez), a jelenet végén megáll
    const sc = this.lines[this.anchor].c;
    // if (sc != null) return this.lines.slice(this.anchor + 1, Math.min(this.sceneEnd.get(sc), this.anchor + 60) + 1);   // [VÁLTOZÁS v8]
    // [VÁLTOZÁS v8] gördülő előtöltés: a jelenet következő k sora (a jelenet végén megáll); így az online
    // fordító kerete nem megy el olyan sorokra, amik talán sosem kerülnek képernyőre
    if (sc != null) return this.lines.slice(this.anchor + 1, Math.min(this.sceneEnd.get(sc), this.anchor + k) + 1);
    const src = this.lines[this.anchor].s ?? 0, out = [];
    for (let i = this.anchor + 1; i < this.lines.length && out.length < k; i++) {
      if ((this.lines[i].s ?? 0) !== src) break;
      out.push(this.lines[i]);
    }
    return out;
  }
}

// [VÁLTOZÁS v3] a rövidebb szöveg szavainak mekkora része van meg a hosszabban (0..1)
const wordsOf = s => norm(stripSwears(s)).split(' ').filter(w => w.length > 1);
export function containment(a, b) {
  const A = new Set(wordsOf(a)), B = new Set(wordsOf(b));
  if (!A.size || !B.size) return 0;
  const [S, L] = A.size <= B.size ? [A, B] : [B, A];
  let hit = 0;
  for (const w of S) if (L.has(w)) hit++;
  return hit / S.size;
}
// teljes hasonlóság, vagy: az OCR a csomagsor egy darabja (a játék kettévágta a mondatot)
export function lineScore(ocr, line) {
  const s = similarity(stripSwears(ocr), stripSwears(line));
  const a = wordsOf(ocr).length, b = wordsOf(line).length;
  if (a >= 3 && a <= b * 1.15 && a >= b * 0.3) {
    const c = containment(ocr, line) * (a >= 4 ? 0.92 : 0.85);
    return Math.max(s, c);
  }
  return s;
}

// ---------- hangkiosztás ----------
const FEMALE_HINT = /(a|ia|ie|ine|elle|ette|een|lyn|ah)$/;
const FEMALE_NAMES = new Set(['lucia', 'mary', 'ann', 'anne', 'jane', 'kate', 'rose', 'grace',
  'ruth', 'alice', 'eve', 'joy', 'beth', 'liz', 'meg', 'kim', 'jen', 'sue', 'amy', 'zoe',
  'woman', 'girl', 'lady', 'mom', 'mother', 'nurse', 'waitress', 'she']);
const FEMALE_PITCH = [1.25, 1.5, 1.1, 1.7, 1.38, 1.6];
const MALE_PITCH = [0.75, 0.55, 0.9, 0.65, 0.5, 0.83];

export function guessKind(name) {
  const first = normName(name).split(' ')[0] || '';
  if (FEMALE_NAMES.has(first)) return 'no';
  if (first.length >= 4 && FEMALE_HINT.test(first)) return 'no';
  return 'ferfi';
}

// [VÁLTOZÁS v12] Hangreceptek: alaphang (m = Imre, f = Anna, b = Berta) + hangmagasság-szorzó + effekt.
// A telefon a kész alaphang-felvételből állítja elő (átmintavételezés: a mélyebb hang kicsit lassabb is, mint egy
// nagyobb termetű embernél), így egy szereplő minden sora ugyanúgy szól.
export const RECIPES = {
  m: { b: 'm', p: 1 }, f: { b: 'f', p: 1 },
  r2: { b: 'm', p: 0.87 }, r3: { b: 'm', p: 1.13 }, r4: { b: 'm', p: 0.94 }, r6: { b: 'f', p: 1.09 },
  r7: { b: 'b', p: 1 }, r8: { b: 'b', p: 0.9 }, r9: { b: 'm', p: 1, fx: 'radio' }, r10: { b: 'b', p: 1, fx: 'radio' },
  // csak a telefonon előállított további hangok a mellékszereplőknek
  r11: { b: 'm', p: 1.06 }, r12: { b: 'm', p: 0.8 }, r13: { b: 'f', p: 1.17 }, r14: { b: 'b', p: 1.1 }, r15: { b: 'm', p: 1.21 }, r16: { b: 'f', p: 0.92 },
};
const EXTRA_POOL = { ferfi: ['r4', 'r3', 'r2', 'r11', 'r12', 'r15'], no: ['r6', 'r7', 'r8', 'r13', 'r14', 'r16'] };
// Hangot ad egy szereplőnek. Sorrend: szereposztás (csomag) → korábbi kiosztás (megmarad, nem vált hangot) →
// új kiosztás a mellékszereplő-készletből: a legkevesebbszer használt recept, hogy a gyakori szereplők hangja
// minél ritkábban ismétlődjön. Jason (m) és Lucia (f) hangját más nem kapja meg.
export function assignVoice(name, { cast = {}, saved = {}, kind = 'ferfi' } = {}) {
  const key = normName(name || '');
  if (!key) return null;
  if (cast[key]) return cast[key];
  if (saved[key]) return saved[key];
  const pool = EXTRA_POOL[kind === 'no' ? 'no' : 'ferfi'];
  const used = {};
  for (const r of [...Object.values(cast), ...Object.values(saved)]) used[r] = (used[r] || 0) + 1;
  let best = pool[0];
  for (const r of pool) if ((used[r] || 0) < (used[best] || 0)) best = r;
  saved[key] = best;
  return best;
}
export class VoiceAllocator {
  // saved: { key: {name, kind, pitch, rate, lines, locked} }
  constructor(saved = {}, packChars = {}) {
    this.map = saved;
    this.packChars = {};
    for (const [k, v] of Object.entries(packChars)) this.packChars[normName(k)] = v;
    this.lastKeys = [];
  }

  get(name) {
    if (!name) return { key: '_narrator', name: 'Narrátor', kind: 'narrator', pitch: 1.0, rate: 1.0 };
    const key = normName(name);
    let v = this.map[key];
    if (!v) {
      const pc = this.packChars[key] || {};
      const { base, num } = crowdParts(name);
      const kind = pc.kind || guessKind(base || name);
      let pitch = pc.pitch, crowd;
      if (pitch == null) {
        if (num != null) {
          // tömegszereplő: közös alap (a csoport első tagjánál dől el), a sorszám tolja
          const mate = Object.values(this.map).find(m => m.crowdBase === base);
          const b = mate ? mate.basePitch : this._pick(kind, base);
          crowd = { crowdBase: base, basePitch: b };
          pitch = Math.max(0.42, Math.min(1.9, b + ((num % 5) - 2) * 0.07));
        } else {
          pitch = this._pick(kind, key);
        }
      }
      v = this.map[key] = { name, kind, pitch: +pitch.toFixed(2), rate: pc.rate || 1.0, lines: 0, locked: !!pc.pitch, ...crowd };
    }
    v.lines++;
    this.lastKeys = [key, ...this.lastKeys.filter(k => k !== key)].slice(0, 3);
    return { key, ...v };
  }

  // legkevésbé használt, a legutóbbi beszélőktől legtávolabbi hangmagasság
  _pick(kind, key) {
    const slots = kind === 'no' ? FEMALE_PITCH : MALE_PITCH;
    // foglaltnak számít a csomagban rögzített főszereplők hangja is, akkor is, ha még nem szólaltak meg
    const used = Object.entries(this.map).filter(([k]) => k !== key).map(([, v]) => v.pitch)
      .concat(Object.entries(this.packChars).filter(([k, v]) => v.pitch != null && !this.map[k]).map(([, v]) => v.pitch));
    const recent = this.lastKeys.map(k => this.map[k]?.pitch).filter(p => p != null);
    let best = slots[0], bestScore = -Infinity;
    for (const s of slots) {
      const usage = used.filter(p => Math.abs(p - s) < 0.09).length;
      const dist = recent.length ? Math.min(...recent.map(p => Math.abs(p - s))) : 1;
      const score = -usage * 2 + Math.min(dist, 0.5);
      if (score > bestScore) { bestScore = score; best = s; }
    }
    return best;
  }
}

// ---------- tempó ----------
export const CHARS_PER_SEC = 14; // magyar gépi beszéd, 1.0× tempón (becslés, eszközönként hangolandó)

export function estDur(text, rate = 1) {
  return (text || '').length / CHARS_PER_SEC / rate + 0.2;
}

// Mondatokra, a hosszú mondatokat tagmondatokra bontjuk: a tempó csak darabhatáron válthat,
// ezért a rövidebb darab gyorsabb reagálást jelent.
export function splitSentences(text, maxLen = 60) {
  const out = [];
  for (const sent of (text || '').split(/(?<=[.!?…])\s+(?=\S)/).map(s => s.trim()).filter(Boolean)) {
    if (sent.length <= maxLen) { out.push(sent); continue; }
    let cur = '';
    for (const part of sent.split(/(?<=[,;:–—])\s+/)) {
      if (cur && (cur + ' ' + part).length > maxLen) { out.push(cur); cur = part; } else cur = cur ? cur + ' ' + part : part;
    }
    if (cur) out.push(cur);
  }
  return out.length ? out : [text];
}

// lemaradás (mp) → tempószorzó
// Ha már vár új sor (backlog > 0), azonnal gyorsít egy kicsit (nudge); nagyobb lemaradásnál tovább, a plafonig.
export function rateFor(backlog, cfg, prev) {
  const { base = 1, max = 1.6, startAt = 2, fullAt = 7, nudge = 0.15 } = cfg;
  let target = base;
  if (max > base && backlog > 0) {
    const low = Math.min(max, base + nudge);
    const k = Math.max(0, Math.min(1, (backlog - startAt) / Math.max(0.1, fullAt - startAt)));
    target = low + (max - low) * k;
  }
  if (prev != null) {
    const step = 0.15;
    target = Math.max(prev - step, Math.min(prev + step, target));
  }
  return +target.toFixed(2);
}

// ---------- közbeszólás: mit tegyünk, ha új sor jön beszéd közben ----------
// vissza: 'queue' | 'trim' (a futó mondat végén a sor maradékát eldobjuk) | 'cut' (azonnal)
export function decideBargeIn({ mode = 'vegyes', speaking, incoming, backlog, curVisible }) {
  if (!speaking) return 'queue';
  if (mode === 'turelmes') return 'queue';
  if (mode === 'naprakesz') return 'cut';
  if (incoming.cont) return 'queue';
  if (/(—|--|-)$/.test((speaking.en || '').trim())) return 'cut'; // valódi félbeszakítás a jelenetben
  const same = speaking.key === incoming.key;
  if (same) return curVisible ? 'queue' : 'trim';
  if (backlog >= 5) return 'cut';
  if (backlog >= 2) return 'trim';
  return 'queue';
}

// ---------- lejátszó ----------
// engine: { speak(text, {pitch, rate}) → Promise<void>, cancel(), pause(), resume() }
export class Player {
  constructor(engine, cfg = {}, hooks = {}) {
    this.engine = engine;
    this.cfg = Object.assign({
      base: 1.0, max: 1.6, startAt: 2, fullAt: 7, dropAt: 10, nudge: 0.15,
      mode: 'vegyes', announce: 'first', gapMs: 250,
    }, cfg);
    this.hooks = hooks;
    this.queue = [];
    this.cur = null;
    this.curChunks = [];
    this.history = [];
    this.paused = false;
    this.rate = this.cfg.base;
    this.announced = new Set();
    this.curVisible = false;
    this._running = false;
    this._seq = 0;
  }

  backlog() {
    let s = 0;
    for (const c of this.curChunks) s += estDur(c, 1);
    for (const u of this.queue) s += estDur(u.hu, 1);
    return s;
  }

  // Időnyomás: csak akkor van, ha már más sor is vár. Egy hosszú sor önmagában nem ok a sietésre.
  pressure() { return this.queue.length ? this.backlog() : 0; }

  // u: { key, name, pitch, rate, en, hu, cont, crowd }
  add(u) {
    u.id = ++this._seq;
    u.state = 'queued';
    const act = decideBargeIn({
      mode: this.cfg.mode, speaking: this.cur, incoming: u,
      backlog: this.backlog(), curVisible: this.curVisible,
    });
    this.curVisible = true;
    if (act === 'cut' && this.cur) {
      this.cur.state = 'cut';
      this.curChunks = [];
      if (this.cfg.mode === 'naprakesz') this._dropQueue('dropped');
      this.queue.push(u);
      this.engine.cancel();
    } else {
      if (act === 'trim' && this.cur) {
        if (this.curChunks.length) this.cur.state = 'trimmed';
        this.curChunks = [];
      }
      this.queue.push(u);
    }
    this._thin();
    // Új szöveg jött, és még beszélünk: azonnal gyorsítunk egy kicsit, nem várjuk meg a mondat végét.
    if (this.cur && this.cur.state === 'speaking' && this._speaking) {
      const lag = this.pressure();
      // itt csak a "kicsit" lépjük meg; a további, fokozatos gyorsítás darabhatáronként történik
      const r = Math.min(rateFor(lag, this.cfg, this.rate), +Math.min(this.cfg.max, this.cfg.base + this.cfg.nudge).toFixed(2));
      if (r > this.rate) {
        this.rate = r;
        this.engine.setRate?.(+(r * (this.cur.rate || 1)).toFixed(2));
        this.hooks.onRate?.(r, lag);
      }
    }
    this.hooks.onChange?.(act, u);
    this._run();
    return act;
  }

  screenCleared() { this.curVisible = false; }

  _dropQueue(state) {
    for (const q of this.queue) { q.state = state; this.history.push(q); }
    this.queue = [];
  }

  // ritkítás: túl nagy lemaradásnál a tömegszereplők / névtelen sorok esnek ki először
  _thin() {
    let guard = 50;
    while (this.backlog() > this.cfg.dropAt && this.queue.length > 1 && guard--) {
      let i = this.queue.findIndex((q, idx) => idx < this.queue.length - 1 && q.crowd && q.hu.length > 12);
      // nevesített szereplő sora csak kétszeres túllépésnél eshet ki
      if (i < 0 && this.backlog() > this.cfg.dropAt * 2) {
        i = this.queue.findIndex((q, idx) => idx < this.queue.length - 1 && q.hu.length > 12);
      }
      if (i < 0) break;
      const [d] = this.queue.splice(i, 1);
      d.state = 'dropped';
      this.history.push(d);
      this.hooks.onChange?.('drop', d);
    }
  }

  async _run() {
    if (this._running) return;
    this._running = true;
    try {
      while (this.queue.length) {
        if (this.paused) { await this._wait(120); continue; }
        const u = this.queue.shift();
        this.cur = u;
        u.state = 'speaking';
        this.curChunks = splitSentences(u.hu);
        this.hooks.onChange?.('start', u);
        if (u.key !== '_narrator' && this._shouldAnnounce(u)) {
          await this.engine.speak(u.name + '.', { pitch: 1.0, rate: this.rate });
        }
        while (this.curChunks.length) {
          while (this.paused && this.cur === u && u.state === 'speaking') await this._wait(120);
          if (!this.curChunks.length) break;
          const chunk = this.curChunks.shift();
          const lag = this.pressure();
          this.rate = rateFor(lag ? lag + estDur(chunk, 1) : 0, this.cfg, this.rate);
          this.hooks.onRate?.(this.rate, lag);
          this._speaking = true;
          await this.engine.speak(chunk, { pitch: u.pitch, rate: +(this.rate * (u.rate || 1)).toFixed(2), voiceURI: u.voiceURI, kind: u.kind, vid: u.vid }); // [VÁLTOZÁS v10] + vid (hangrecept) // [VÁLTOZÁS v3] + voiceURI, [VÁLTOZÁS v8] + kind
          this._speaking = false;
          if (this._pausedMid) { // szünet vágta el: ezt a mondatot folytatáskor újra elmondjuk
            this._pausedMid = false;
            if (u.state === 'speaking') this.curChunks.unshift(chunk);
          }
        }
        if (u.state === 'speaking') u.state = 'spoken';
        this.history.push(u);
        if (this.history.length > 300) this.history.shift();
        this.cur = null;
        this.hooks.onChange?.('end', u);
        const gap = this.pressure() > this.cfg.startAt ? 60 : this.cfg.gapMs;
        if (this.queue.length) await this._wait(gap / Math.max(1, this.rate));
      }
    } finally {
      this._running = false;
      this.hooks.onRate?.(this.rate, 0);
      this.hooks.onIdle?.();
    }
  }

  _shouldAnnounce(u) {
    if (this.cfg.announce === 'never') return false;
    if (this.cfg.announce === 'always') return true;
    if (this.announced.has(u.key)) return false;
    this.announced.add(u.key);
    return true;
  }

  _wait(ms) { return (this.hooks.wait || (m => new Promise(r => setTimeout(r, m))))(ms); }

  // ---- felhasználói közbeszólás ----
  // A böngészős hangmotor szünete Androidon megbízhatatlan, ezért a szünet elvágja a futó
  // mondatot, és folytatáskor az elejéről újramondja.
  pause() {
    if (this.paused) return;
    this.paused = true;
    if (this._speaking) { this._pausedMid = true; this.engine.cancel(); }
    this.hooks.onChange?.('pause');
  }
  resume() { this.paused = false; this.hooks.onChange?.('resume'); }
  skip() {
    if (this.cur) { this.cur.state = 'skipped'; this.curChunks = []; this.engine.cancel(); }
  }
  repeat(n = 1) {
    const said = this.history.filter(h => h.state !== 'dropped').slice(-n);
    if (this.cur) said.push(this.cur);
    const items = said.slice(-n).map(h => ({ ...h, cont: true, state: 'queued', id: ++this._seq, repeat: true }));
    if (this.cur) { this.cur.state = 'skipped'; this.curChunks = []; }
    this.queue.unshift(...items);
    this.engine.cancel();
    this.paused = false;
    this._run();
  }
  stop() { this._dropQueue('dropped'); this.curChunks = []; this.engine.cancel(); }
}
