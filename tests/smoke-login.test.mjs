// Il controllo completo non deve fallire se due controlli fanno login insieme ("Trop de tentatives").
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const smoke = readFileSync(new URL('../scripts/smoke.mjs', import.meta.url), 'utf8');
const wf = readFileSync(new URL('../.github/workflows/smoke.yml', import.meta.url), 'utf8');
assert.match(smoke, /r\.status === 429 \|\| \/tentatives\/i/, 'login: riprova dopo "Trop de tentatives"');
assert.match(smoke, /await sleep\(65000\); \(\{ r, d \} = await tryLogin\(\)\)/, 'login: attesa e secondo tentativo');
assert.match(wf, /concurrency:\s*\n\s*group: smoke\s*\n\s*cancel-in-progress: false/, 'workflow: un controllo alla volta');
console.log('smoke-login OK');
