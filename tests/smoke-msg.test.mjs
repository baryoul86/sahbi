// Controllo completo: un messaggio d'errore non deve mai far fallire il passo quando NON c'è errore.
// (12/12: "Immagine (agente business)" falliva con "Cannot read properties of undefined (reading 'slice')"
//  perché JSON.stringify(undefined) dà undefined e .slice() veniva chiamato comunque.)
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const src = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'smoke.mjs'), 'utf8');
const bad = [...src.matchAll(/JSON\.stringify\(([^()|]+)\)\.slice/g)].map((m) => m[0]);
assert.deepEqual(bad, [], `JSON.stringify(...).slice senza riserva: ${bad.join(', ')}`);
// Il messaggio del passo immagine si costruisce anche quando err è undefined.
const err = undefined;
assert.doesNotThrow(() => `errore: ${JSON.stringify(err || {}).slice(0, 250)}`);
console.log('ok: messaggi del controllo completo sicuri');
