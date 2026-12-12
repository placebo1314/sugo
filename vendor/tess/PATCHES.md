# Helyi javítás a worker.min.js-ben (tesseract.js 5.1.1)

Egy helyen módosítva: az `initialize` a memóriából átadott nyelvi adatnál (`{code, data}`)
a nyelv kódja helyett az adatot fűzte a nyelvlistába, ezért az inicializálás elhasalt.

- eredeti: `return"string"==typeof t?t:t.data})).join("+")`
- javított: `return"string"==typeof t?t:t.code})).join("+")`

Csak a Claude appon belüli nézethez kell (ott a nyelvi adat nem .gz fájlként, hanem .js-be csomagolva érkezik).
