// Súgó: a csomag lefordított sorai -> a kimondandó darabok listája (ugyanazzal a darabolással, mint az app).
// Használat: node tools/hang_lista.mjs csomag.json lista.json
import fs from 'node:fs';
import { splitSentences, SWEAR_HU } from '../js/core.js';
const pack = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const set = new Set();
const add = hu => { for (const c of splitSentences(hu)) if (c.trim() && /[a-záéíóöőúüű]/i.test(c)) set.add(c.trim()); };
for (const l of pack.lines) if (l.hu) add(l.hu);
for (const alts of Object.values(pack.phr || {})) alts.forEach(add);
for (const alts of Object.values(SWEAR_HU)) alts.forEach(add);
fs.writeFileSync(process.argv[3], JSON.stringify([...set]));
console.log(set.size, 'darab,', [...set].reduce((a, c) => a + c.length, 0), 'karakter');

// [v10] hangreceptek: a beszélővel ellátott sorok a szereplő receptjén is (argv[4] = kimenet: [[recept, darab], ...])
if (process.argv[4]) {
  const cast = pack.cast || {}, rs = new Set();
  for (const l of pack.lines) { const r = l.hu && l.sp && cast[l.sp]; if (r && r !== 'm' && r !== 'f') for (const c of splitSentences(l.hu)) if (c.trim() && /[a-záéíóöőúüű]/i.test(c)) rs.add(r + '\t' + c.trim()); }
  fs.writeFileSync(process.argv[4], JSON.stringify([...rs].map(x => x.split('\t'))));
  console.log(rs.size, 'recept-darab');
}
