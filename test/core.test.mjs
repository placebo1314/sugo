import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  norm, similarity, sameBox, cleanOcr, looksLikeText, parseSpeaker, crowdParts, Stabilizer, Pack,
  VoiceAllocator, guessKind, rateFor, splitSentences, decideBargeIn, Player, estDur,
} from '../js/core.js';

test('norm és similarity', () => {
  assert.equal(norm('  Héllo,  World! '), 'hello world');
  assert.ok(similarity('We need to go now.', 'We need to go now') > 0.95);
  assert.ok(similarity('We need to go now.', 'Wc nccd to go now.') > 0.8);
  assert.ok(similarity('We need to go now.', 'Where is the money?') < 0.5);
});

test('cleanOcr és looksLikeText', () => {
  assert.equal(cleanOcr('| Lucia: We need\nto go , now .'), 'Lucia: We need to go, now.');
  assert.equal(cleanOcr('Lucia: | brought the keys. | also know.'), 'Lucia: I brought the keys. I also know.');
  assert.equal(cleanOcr('A 4 Mike: | never liked this plan.'), 'Mike: I never liked this plan.');
  assert.equal(cleanOcr('~ Mike: I never liked this plan. A <'), 'Mike: I never liked this plan.');
  assert.equal(cleanOcr("a Passerby 1: Hey! You can't park here! d"), "Passerby 1: Hey! You can't park here!");
  assert.equal(cleanOcr('I am here. So is he'), 'I am here. So is he');
  assert.equal(cleanOcr('A man walks in at 5.'), 'A man walks in at 5.');
  assert.equal(cleanOcr('= The sun was going down. 2 i'), 'The sun was going down.');
  assert.ok(looksLikeText('Get in the car!'));
  assert.ok(!looksLikeText('|| 12 %% 3:45'));
  assert.ok(!looksLikeText(''));
});

test('parseSpeaker', () => {
  assert.deepEqual(parseSpeaker('Lucia: We need to go.'), { speaker: 'Lucia', text: 'We need to go.' });
  assert.deepEqual(parseSpeaker('Passerby 1: Watch it!'), { speaker: 'Passerby 1', text: 'Watch it!' });
  assert.equal(parseSpeaker('Note: this is a hint').speaker, null);
  assert.equal(parseSpeaker('Meet me at 12:30 tonight').speaker, null);
  assert.equal(parseSpeaker('It was like this: nobody came.').speaker, null);
  assert.equal(parseSpeaker('He said this: nobody came.').speaker, null);
  assert.equal(parseSpeaker('Old Man 2: Get off my lawn.').speaker, 'Old Man 2');
  assert.equal(parseSpeaker('No speaker here.').speaker, null);
  assert.equal(parseSpeaker('And then he said to all of them: run').speaker, null);
  assert.deepEqual(crowdParts('Passerby 2'), { base: 'passerby', num: 2 });
  assert.deepEqual(crowdParts('Lucia'), { base: 'lucia', num: null });
});

test('Stabilizer: írógép-effekt, duplikátum, törlés', () => {
  const s = new Stabilizer({ settleMs: 350 });
  const full = 'Jason: We should not be here.';
  let ev = [];
  // betűnként nő
  ev.push(...s.push('Jason: We', 0));
  ev.push(...s.push('Jason: We should', 300));
  ev.push(...s.push('Jason: We should not be', 600));
  ev.push(...s.push(full, 900));
  assert.equal(ev.length, 0, 'növekedés közben nem ad ki semmit');
  ev.push(...s.push(full, 1200)); // stabil, írásjelre végződik → 200 ms elég
  assert.equal(ev.length, 1);
  assert.equal(ev[0].text, full);
  // áll a képen, OCR-zajjal → nincs ismétlés
  ev = [...s.push('Jason: We should not be here.', 1500), ...s.push('Jason: We shou1d not be here.', 1800),
    ...s.push('Jason: We shou1d not be here.', 2300)];
  assert.equal(ev.length, 0, 'ugyanaz a sor nem megy ki kétszer');
  // eltűnik
  ev = [...s.push('', 2400), ...s.push('', 3100)];
  assert.deepEqual(ev.map(e => e.type), ['clear']);
  // új sor
  ev = [...s.push('Lucia: Too late for that.', 3200), ...s.push('Lucia: Too late for that.', 3500)];
  assert.equal(ev.length, 1);
  assert.equal(ev[0].text, 'Lucia: Too late for that.');
});

test('Stabilizer: villódzás nem ismétel, későbbi azonos sor viszont újra szól', () => {
  const s = new Stabilizer({ settleMs: 300 });
  const say = (txt, t) => [...s.push(txt, t), ...s.push(txt, t + 300)];
  assert.equal(say('Guard: Stop right there!', 0).length, 1);
  // 1 mp-re eltűnik (OCR-hiba), aztán ugyanaz látszik
  assert.deepEqual([...s.push('', 400), ...s.push('', 1100)].map(e => e.type), ['clear']);
  assert.equal(say('Guard: Stop right there!', 1500).length, 0, 'villódzás után nem ismétli');
  s.push('', 2000); s.push('', 2700);
  assert.equal(say('Guard: Stop right there!', 12000).length, 1, '10 mp múlva jogos ismétlés');
});

test('Stabilizer: zajos olvasat nem akasztja meg', () => {
  const s = new Stabilizer({ settleMs: 350 });
  const ev = [...s.push('Jason: Nobody. Just the wind.', 0), ...s.push('Jason: Nobody. Jvst thc wlnd. A', 250),
    ...s.push('Jason: Nobody. Just the wind.', 500)];
  assert.equal(ev.length, 1);
  assert.equal(ev[0].text, 'Jason: Nobody. Just the wind.');
});

test('Stabilizer: hiányos olvasat nem új sor; ismert sor azonnal megy', () => {
  assert.ok(sameBox("1: Hey! You can't park here!", "Passerby 1: Hey! You can't park here!"));
  assert.ok(sameBox('Traffic was a Did you bring the keys?', 'Traffic was a nightmare. Did you bring the keys?'));
  assert.ok(!sameBox('Where is the money?', 'Where is the car parked?'));
  // írógép-effekt + ismert sor: korán indul, és a teljes szöveg megjelenésekor nem ad ki maradékot
  const tw = new Stabilizer({ settleMs: 350, known: t => (/Did you bring the k/.test(t) ? 'L2' : null) });
  let e2 = [...tw.push('Jason: Traffic was a nightmare. Did you', 0), ...tw.push('Jason: Traffic was a nightmare. Did you bring the k', 150),
    ...tw.push('Jason: Traffic was a nightmare. Did you bring the keys?', 300), ...tw.push('Jason: Traffic was a nightmare. Did you bring the keys?', 800)];
  assert.equal(e2.length, 1);
  const s = new Stabilizer({ settleMs: 350, known: t => (/park here/.test(t) ? 'L1' : null) });
  let ev = s.push("1: Hey! You can't park here!", 0);
  assert.equal(ev.length, 1, 'a szövegkönyv ismeri → első olvasatra kimegy');
  ev = [...s.push("Passerby 1: Hey! You can't park here!", 300), ...s.push("Passerby 1: Hey! You can't park here!", 700)];
  assert.equal(ev.length, 0, 'ugyanaz a doboz teljesebb olvasata nem megy ki újra');
});

test('Stabilizer: folytatás ugyanabban a dobozban csak a maradékot adja', () => {
  const s = new Stabilizer({ settleMs: 300 });
  let ev = [...s.push('I told you once.', 0), ...s.push('I told you once.', 300)];
  assert.equal(ev.length, 1);
  ev = [...s.push('I told you once. I will not say it again.', 600),
    ...s.push('I told you once. I will not say it again.', 900)];
  assert.equal(ev.length, 1);
  assert.equal(ev[0].text, 'I will not say it again.');
  assert.equal(ev[0].cont, true);
});

test('Pack: pontos és elmosódott találat', () => {
  const p = new Pack({ lines: [
    { en: 'We need to get out of here before the cops show up.', hu: 'El kell tűnnünk, mielőtt ideérnek a zsaruk.', sp: 'Jason' },
    { en: 'Where is the money?', hu: 'Hol a pénz?' },
  ] });
  assert.equal(p.find('Where is the money?').hu, 'Hol a pénz?');
  const f = p.find('We nced to get out of here before the cops show up');
  assert.ok(f && f.score > 0.9 && f.sp === 'Jason');
  assert.equal(p.find('Completely different sentence about boats.'), null);
});

test('VoiceAllocator: állandó, megkülönböztethető hangok', () => {
  const v = new VoiceAllocator({}, { Jason: { kind: 'ferfi', pitch: 0.8 } });
  const lucia = v.get('Lucia');
  const jason = v.get('Jason');
  assert.equal(lucia.kind, 'no');
  assert.equal(jason.pitch, 0.8);
  assert.equal(v.get('LUCIA').pitch, lucia.pitch, 'ugyanaz a szereplő, ugyanaz a hang');
  const p1 = v.get('Passerby 1'), p2 = v.get('Passerby 2');
  assert.notEqual(p1.pitch, p2.pitch);
  assert.ok(Math.abs(p1.pitch - p2.pitch) < 0.2, 'tömegszereplők közel egymáshoz');
  const mike = v.get('Mike');
  assert.ok(Math.abs(mike.pitch - jason.pitch) > 0.09, 'két férfi nem kap azonos hangot');
  // aki a főszereplő ELŐTT szólal meg, az sem kaphatja meg a főszereplőnek fenntartott hangot
  const v3 = new VoiceAllocator({}, { Jason: { kind: 'ferfi', pitch: 0.8 } });
  assert.ok(Math.abs(v3.get('Guard').pitch - 0.8) > 0.09);
  assert.equal(v.get(null).key, '_narrator');
  assert.equal(guessKind('Bob'), 'ferfi');
  // mentés visszatöltése
  const v2 = new VoiceAllocator(JSON.parse(JSON.stringify(v.map)));
  assert.equal(v2.get('Lucia').pitch, lucia.pitch);
});

test('rateFor: sima gyorsítás plafonnal', () => {
  const cfg = { base: 1, max: 1.6, startAt: 2, fullAt: 7 };
  assert.equal(rateFor(0, cfg), 1, 'ha semmi nem vár, nem siet');
  assert.equal(rateFor(0.5, cfg), 1.15, 'ha már vár új sor, azonnal gyorsít egy kicsit');
  assert.equal(rateFor(2, cfg), 1.15);
  assert.equal(rateFor(2, { ...cfg, nudge: 0 }), 1, 'a kis gyorsítás kikapcsolható');
  assert.equal(rateFor(7, cfg), 1.6);
  assert.equal(rateFor(30, cfg), 1.6);
  assert.equal(rateFor(30, cfg, 1.0), 1.15, 'egy lépésben legfeljebb 0,15');
  assert.equal(rateFor(0, cfg, 1.6), 1.45);
  assert.deepEqual(splitSentences('Egy. Kettő! Három?'), ['Egy.', 'Kettő!', 'Három?']);
  assert.deepEqual(splitSentences('Figyelj, ha ez balul sül el, csak azt akarom, hogy tudd, én mindig veled leszek, bármi történjék.'),
    ['Figyelj, ha ez balul sül el, csak azt akarom, hogy tudd,', 'én mindig veled leszek, bármi történjék.']);
});

test('decideBargeIn: a döntési tábla', () => {
  const sp = { key: 'jason', en: 'I was going to say something long.' };
  const other = { key: 'lucia', cont: false };
  assert.equal(decideBargeIn({ speaking: null, incoming: other, backlog: 0 }), 'queue');
  assert.equal(decideBargeIn({ speaking: sp, incoming: other, backlog: 1 }), 'queue');
  assert.equal(decideBargeIn({ speaking: sp, incoming: other, backlog: 3 }), 'trim');
  assert.equal(decideBargeIn({ speaking: sp, incoming: other, backlog: 6 }), 'cut');
  assert.equal(decideBargeIn({ speaking: sp, incoming: { key: 'jason', cont: true }, backlog: 9 }), 'queue');
  assert.equal(decideBargeIn({ speaking: sp, incoming: { key: 'jason' }, backlog: 1, curVisible: false }), 'trim');
  assert.equal(decideBargeIn({ speaking: { key: 'jason', en: 'But I thought—' }, incoming: other, backlog: 0 }), 'cut');
  assert.equal(decideBargeIn({ mode: 'turelmes', speaking: sp, incoming: other, backlog: 9 }), 'queue');
  assert.equal(decideBargeIn({ mode: 'naprakesz', speaking: sp, incoming: other, backlog: 0 }), 'cut');
});

// ---- lejátszó, hamis hangmotorral és virtuális órával ----
function fakeWorld() {
  let now = 0;
  const timers = [];
  const spoken = [];
  let active = null;
  const wait = ms => new Promise(res => timers.push({ at: now + ms, res }));
  const engine = {
    speak(text, o) {
      return new Promise(res => {
        const rec = { text, pitch: o.pitch, rate: o.rate, start: now, cancelled: false };
        spoken.push(rec);
        const t = { at: now + estDur(text, o.rate) * 1000, res: () => { active = null; res(); } };
        active = { rec, t, res };
        timers.push(t);
      });
    },
    setRate(r) { if (active) (active.rec.rateChanges ||= []).push({ r, at: now }); },
    cancel() {
      if (!active) return;
      active.rec.cancelled = true;
      const i = timers.indexOf(active.t);
      if (i >= 0) timers.splice(i, 1);
      const r = active.res; active = null; r();
    },
  };
  async function advance(ms) {
    const end = now + ms;
    for (;;) {
      await new Promise(r => setImmediate(r));
      timers.sort((a, b) => a.at - b.at);
      if (!timers.length || timers[0].at > end) break;
      const t = timers.shift();
      now = t.at;
      t.res();
    }
    now = end;
    await new Promise(r => setImmediate(r));
  }
  return { engine, wait, advance, spoken, now: () => now };
}

const U = (key, hu, extra = {}) => ({ key, name: key, pitch: key === 'a' ? 0.8 : 1.3, rate: 1, en: hu, hu, ...extra });

test('Player: sorrend, hangmagasság, név bemondása egyszer', async () => {
  const w = fakeWorld();
  const p = new Player(w.engine, { announce: 'first' }, { wait: w.wait });
  p.add(U('a', 'Első mondat.'));
  p.add(U('b', 'Második mondat.'));
  p.add(U('a', 'Harmadik.', { cont: true }));
  await w.advance(20000);
  assert.deepEqual(w.spoken.map(s => s.text), ['a.', 'Első mondat.', 'b.', 'Második mondat.', 'Harmadik.']);
  assert.equal(w.spoken[1].pitch, 0.8);
  assert.equal(w.spoken[3].pitch, 1.3);
  assert.ok(p.history.every(h => h.state === 'spoken'));
});

test('Player: lemaradásnál gyorsít, de nem a plafon fölé', async () => {
  const w = fakeWorld();
  const p = new Player(w.engine, { announce: 'never', dropAt: 999 }, { wait: w.wait });
  const long = 'Ez egy elég hosszú mondat, amit a szereplő nagyon lassan mondana el.';
  for (let i = 0; i < 8; i++) p.add(U('a', long, { cont: true }));
  await w.advance(120000);
  // a darab tényleges tempója: ha közben átállítottuk, az utolsó érték számít
  const rates = w.spoken.map(s => (s.rateChanges ? s.rateChanges.at(-1).r : s.rate));
  assert.ok(Math.max(...rates) <= 1.6);
  assert.ok(Math.max(...rates) >= 1.45, 'elérte a plafon közelét: ' + rates);
  assert.ok(rates.at(-1) < Math.max(...rates), 'a végén visszalassul');
  for (let i = 1; i < rates.length; i++) assert.ok(Math.abs(rates[i] - rates[i - 1]) <= 0.151);
});

test('Player: új sor érkezik beszéd közben → azonnal gyorsít egy kicsit', async () => {
  const w = fakeWorld();
  const p = new Player(w.engine, { announce: 'never' }, { wait: w.wait });
  p.add(U('a', 'Ez egy közepesen hosszú mondat, amit éppen mond.'));
  await w.advance(600);
  assert.equal(p.rate, 1, 'egyedül nem siet');
  p.add(U('a', 'Rövid folytatás.', { cont: true }));
  assert.equal(p.rate, 1.15, 'az új sor érkezésekor rögtön vált');
  assert.deepEqual(w.spoken[0].rateChanges.map(c => c.r), [1.15], 'a futó mondat tempóját is átállítja');
  assert.equal(w.spoken[0].rateChanges[0].at, 600);
  await w.advance(20000);
  assert.equal(w.spoken[0].cancelled, false, 'nem vágja el, csak gyorsít');
  assert.equal(p.history.length, 2);
});

test('Player: ritkítás a tömegszereplőket dobja, a nevesítettet megtartja', async () => {
  const w = fakeWorld();
  const p = new Player(w.engine, { announce: 'never', dropAt: 10 }, { wait: w.wait });
  const long = 'Ez egy elég hosszú mondat, amit a szereplő nagyon lassan mondana el.';
  p.add(U('a', long));
  p.add(U('x1', long, { crowd: true }));
  p.add(U('x2', long, { crowd: true }));
  p.add(U('b', long));
  p.add(U('a', long));
  await w.advance(120000);
  const dropped = p.history.filter(h => h.state === 'dropped').map(h => h.key);
  assert.ok(dropped.length >= 1 && dropped.every(k => k.startsWith('x')), 'eldobva: ' + dropped);
  assert.ok(p.history.filter(h => h.key === 'b')[0].state !== 'dropped');
});

test('Player: valódi félbeszakítás azonnal vág', async () => {
  const w = fakeWorld();
  const p = new Player(w.engine, { announce: 'never' }, { wait: w.wait });
  p.add(U('a', 'De én azt hittem, hogy te már régen—', { en: 'But I thought you already—' }));
  await w.advance(500);
  p.add(U('b', 'Rosszul hitted.'));
  await w.advance(10000);
  assert.equal(w.spoken[0].cancelled, true);
  assert.equal(w.spoken[1].text, 'Rosszul hitted.');
  assert.equal(p.history[0].state, 'cut');
});

test('Player: szünet, ugrás, ismétlés', async () => {
  const w = fakeWorld();
  const p = new Player(w.engine, { announce: 'never' }, { wait: w.wait });
  p.add(U('a', 'Első mondat, ami elég hosszú ahhoz, hogy közben történjen valami.'));
  p.add(U('b', 'Második mondat.'));
  await w.advance(300);
  p.skip();
  await w.advance(8000);
  assert.equal(p.history[0].state, 'skipped');
  assert.equal(p.history[1].state, 'spoken');
  const n = w.spoken.length;
  p.repeat(1);
  await w.advance(8000);
  assert.equal(w.spoken.length, n + 1);
  assert.equal(w.spoken.at(-1).text, 'Második mondat.');
  p.pause();
  p.add(U('a', 'Szünet alatt érkezett.'));
  await w.advance(3000);
  assert.equal(w.spoken.length, n + 1, 'szünet alatt nem beszél');
  p.resume();
  await w.advance(8000);
  assert.equal(w.spoken.at(-1).text, 'Szünet alatt érkezett.');
  // szünet mondat közben: folytatáskor a félbevágott mondat újra elhangzik
  p.add(U('b', 'Ezt a mondatot félbevágja a szünet gomb.'));
  await w.advance(400);
  p.pause();
  await w.advance(3000);
  const m = w.spoken.length;
  assert.equal(w.spoken.at(-1).cancelled, true);
  p.resume();
  await w.advance(8000);
  assert.equal(w.spoken.length, m + 1);
  assert.equal(w.spoken.at(-1).text, 'Ezt a mondatot félbevágja a szünet gomb.');
  assert.equal(w.spoken.at(-1).cancelled, false);
});

// [VÁLTOZÁS v2]
test('Pack: káromkodás nélküli csomagsor megtalálja a kiírt feliratot', async () => {
  const { stripSwears } = await import('../js/core.js');
  assert.equal(stripSwears("You're fucking dead."), "You're dead.");
  const p = new Pack({ lines: [{ en: "You're dead.", hu: 'Halott vagy.' }, { en: 'Get the money.', hu: 'Hozd a pénzt.' }] });
  assert.equal(p.find("You're fucking dead.")?.hu, 'Halott vagy.');
  assert.equal(p.find('Get the fucking money.')?.hu, 'Hozd a pénzt.');
  assert.equal(p.find('Where is the boat?'), null);
});

// [VÁLTOZÁS v3]
test('Pack.locate: horgony, csonka sor, sorrendfüggetlenség', async () => {
  const { lineScore, containment } = await import('../js/core.js');
  const L = t => ({ en: t, hu: 'HU:' + t });
  const p = new Pack({ lines: [
    L("What are you doing with my mother's car?"), L('Come on.'), L("It's actually not my car."), L('I actually stole it.'),
    L('Thought you said this was your mom\'s car.'), L('Come on.'), L('I stole it from my mother.'),
    L('Do you mind if I call you Lucia or is there another name you prefer?'), L('Come on.'), L('It is a supervised release program.'),
    L('Home detention, electronic monitoring.'), L('You could be eligible for the trial.'),
  ] });
  assert.ok(containment('call you Lucia or is there another', 'Do you mind if I call you Lucia or is there another name you prefer?') === 1);
  assert.ok(lineScore('Do you mind if I call you Lucia or is', 'Do you mind if I call you Lucia or is there another name you prefer?') > 0.8);
  // a töltelék ("Come on.") nem horgonyoz
  assert.equal(p.locate('Come on.').idx, 1);
  assert.equal(p.anchor, -1);
  // egy későbbi jelenet jellegzetes sora áthelyezi a horgonyt (a sorrend nem kötött)
  assert.equal(p.locate('It is a supervised release program.').idx, 9);
  assert.equal(p.anchor, 9);
  // a jelenetben a gyenge OCR is elég
  assert.equal(p.locate('Hame detentian, electronlc manitoring').idx, 10);
  assert.equal(p.locate('You could be eligible').idx, 11);
  // visszaugrás a játék elejére: megint megtalálja, és ott a "Come on." már a helyi példány
  assert.equal(p.locate("It's actually not my fucking car.").idx, 2);
  assert.equal(p.locate('I actually stole it.').idx, 3);
  assert.equal(p.locate('Come on.').idx, 5);
  assert.deepEqual(p.upcoming(2).map(l => l.en), ['I stole it from my mother.', 'Do you mind if I call you Lucia or is there another name you prefer?']);
  // ami nincs a csomagban, az nincs
  assert.equal(p.locate('Where did you park the helicopter yesterday?'), null);
  // peek nem mozdít
  const a = p.anchor; p.locate('It is a supervised release program.', { peek: true }); assert.equal(p.anchor, a);
});

// [VÁLTOZÁS v4]
test('Pack.variant: gyakori fordulat változatai, ismétlés nélkül', () => {
  const p = new Pack({ phr: { 'come on': ['Gyerünk.', 'Na, gyere.', 'Gyere már.'] }, lines: [{ en: 'Come on.', hu: 'Gyerünk.' }] });
  const seen = new Set(); let prev = null;
  for (let i = 0; i < 30; i++) { const v = p.variant('Come on.', 'Gyerünk.'); assert.notEqual(v, prev); prev = v; seen.add(v); }
  assert.equal(seen.size, 3);
  assert.equal(p.variant('Get in the car.', 'Szállj be.'), 'Szállj be.');
});

// [VÁLTOZÁS v6]
test('Pack jelenetzár: a jelenet végén nem fut tovább, 3 tévedés után elenged, az egész jelenetet előtölti', () => {
  const L = (t, c) => ({ en: t, hu: 'HU:' + t, s: 0, ...(c != null ? { c } : {}) });
  const p = new Pack({ scenes: [], lines: [
    L('You really stole this car for your mom?', 0), L('She is trying to become a real estate broker.', 0), L('Maybe change the plates first.', 0),
    L('Thanks for the tip.', 0),
    L('The next scene starts with something totally different.', 1), L('Maybe change the oil first.', 1),
    L('Random ambient line about the weather today.'),
  ] });
  assert.equal(p.locate('You really stole this car for your mom?').idx, 0);
  assert.deepEqual(p.upcoming().map(l => l.en), ['She is trying to become a real estate broker.', 'Maybe change the plates first.', 'Thanks for the tip.']);
  assert.equal(p.locate('Thanks for the tip').idx, 3);
  // a jelenet véget ért: a következő jelenet sorát nem a gyenge környékbeli egyezés találja, hanem a globális keresés
  assert.equal(p.locate('Maybe change the oil first.').idx, 5);
  // három nem illő sor után elenged
  p.anchor = 0; p.miss = 0;
  for (const t of ['Xyzzy plugh frobnicate.', 'Qwerty asdf zxcv uiop.', 'Lorem ipsum dolor sit.']) p.locate(t);
  assert.equal(p.anchor, -1);
});
test('swearLine: csak káromkodásból álló sor cifra magyarul', async () => {
  const { swearLine } = await import('../js/core.js');
  assert.ok(swearLine('What the fuck?'));
  assert.ok(swearLine('Oh shit!'));
  assert.match(swearLine('Fuck you, Lucia!'), /Lucia/);
  assert.equal(swearLine('What the fuck are you doing here?'), null);
  assert.equal(swearLine('Get in the car.'), null);
});

// [VÁLTOZÁS v6]
test('Pack: a ✱-os (kicsillagozott) sor csak káromkodó feliratra szól', () => {
  const p = new Pack({ lines: [{ en: '✱ you.', hu: 'Baszd meg!' }, { en: 'You.', hu: 'Te.' }, { en: 'What the ✱ is this place, bro?', hu: 'Mi a fasz ez a hely, tesó?' }] });
  assert.equal(p.find('You.').hu, 'Te.');
  assert.equal(p.find('What the fuck is this place, bro?').hu, 'Mi a fasz ez a hely, tesó?');
  assert.equal(p.find('What the shit is this place bro').hu, 'Mi a fasz ez a hely, tesó?');
});

// [VÁLTOZÁS v8] várt sor az azonosított jelenetben: zajos olvasat is elég, jeleneten kívül nem
test('Pack.expect: azonosított jelenetben a következő sor zajos olvasatból is megvan', () => {
  const p = new Pack({ format: 2, scenes: 1, lines: [
    { en: 'We need to open a brand new bank account today.', hu: 'Új számla kell.', c: 0 },
    { en: 'Well, you would need to speak with the manager about that.', hu: 'Az igazgatóval kell beszélnie.', c: 0 },
    { en: 'He is sitting right there at the corner desk.', hu: 'Ott ül a sarokban.', c: 0 },
    { en: 'Completely unrelated sentence from another part of town.', hu: 'Más.' },
  ] });
  assert.equal(p.expect('Wel, you wou1d need to speak wth the manger'), null); // még nincs horgony
  p.locate('We need to open a brand new bank account today.');
  const h = p.expect('Wel, you wou1d need to speak wth the manger abot');
  assert.equal(h?.idx, 1);
  assert.equal(p.anchor, 0); // nem mozdítja a horgonyt
  assert.equal(p.expect('Okay then.'), null);
  assert.equal(p.expect('Completely unrelated sentence from another part of town.'), null); // nem a jelenet része
});

// [VÁLTOZÁS v11] egymás alatti beszélők és kétsoros felirat
test('splitUtterances: név szerint bont, a név nélküli sor folytatás', async () => {
  const { splitUtterances } = await import('../js/core.js');
  assert.deepEqual(splitUtterances("Local: C'mere.\nLucia: There you are!\nMattia: What the fuck?"),
    ["Local: C'mere.", 'Lucia: There you are!', 'Mattia: What the fuck?']);
  assert.deepEqual(splitUtterances("Lucia: I don't wanna call him and confuse him or upset him or\nanything."),
    ["Lucia: I don't wanna call him and confuse him or upset him or anything."]);
  assert.deepEqual(splitUtterances('Jason: Okay. Not till it\'s real.'), ["Jason: Okay. Not till it's real."]);
});

// [VÁLTOZÁS v12] hangkiosztás: szereposztás előbb, a kiosztott hang megmarad, a ritkábban használt recept jön
test('assignVoice: szereposztás, tartós kiosztás, Jason/Lucia hangja foglalt', async () => {
  const { assignVoice, RECIPES } = await import('../js/core.js');
  const cast = { jason: 'm', lucia: 'f', cal: 'r3', brian: 'r2', stefanie: 'r7' }, saved = {};
  assert.equal(assignVoice('Cal', { cast, saved }), 'r3');
  const a = assignVoice('Mattia', { cast, saved, kind: 'ferfi' });
  assert.ok(!['m', 'r2', 'r3'].includes(a));       // a még nem használt férfihangok közül
  assert.equal(assignVoice('MATTIA', { cast, saved, kind: 'no' }), a); // megmarad, akkor is, ha később másnak tűnik
  const k = assignVoice('Kat', { cast, saved, kind: 'no' });
  assert.ok(k !== 'f' && RECIPES[k].b !== 'm');
  const names = ['A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'A7', 'A8'].map(n => assignVoice(n, { cast, saved }));
  assert.ok(!names.includes('m'));
});
