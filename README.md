# Súgó — feliratfelolvasó demó (webapp)

A telefon kamerája elé tett képernyőn megjelenő angol játékfeliratot magyarul felolvassa,
szereplőnként állandó hanggal, tempókezeléssel és közbeszólással.

## Kipróbálás
1. Nyisd meg az oldalt a telefon Chrome böngészőjében (HTTPS kell a kamerához).
2. **Szimulátor** (alapértelmezett): Indít. Kamera nélkül bemutatja a szerephangokat, a tempót és a közbeszólást.
3. **Kamera**: Beállítások → Forrás → Kamera. Állítsd a telefont a képernyő elé, húzással jelöld ki a feliratsávot, Indít.
4. **Videófájl**: felvett játékrészleten ugyanez a lánc fut.

Játékban (pl. GTA 6): Subtitles On, Size Large, Background be, Speaker Names be.

## Felépítés
- `js/core.js` — tiszta logika (stabilizáló, szerepfelismerés, szövegkönyv-kereső, hangkiosztás, tempó, közbeszólás, lejátszó)
- `js/app.js` — kamera, OCR (Tesseract.js, helyben), fordítási lánc, hangmotor, felület
- `packs/demo.json` — kitalált mintasorok; saját csomag a Csomag fülön tölthető be
- `vendor/tess/` — Tesseract.js 5.1.1 és az angol nyelvi adat (Apache-2.0)
- `test/` — `node --test test/core.test.mjs`; `e2e_*.py`: fej nélküli Chrome, hamis kamerával

## Szövegkönyv-csomag formátuma
```json
{ "game": "Játék neve",
  "characters": { "Jason": { "kind": "ferfi", "pitch": 0.8 } },
  "lines": [ { "en": "Angol sor", "hu": "Magyar sor", "sp": "Jason" } ] }
```
Játékszöveget tartalmazó csomagot ne tölts fel nyilvános repóba.
