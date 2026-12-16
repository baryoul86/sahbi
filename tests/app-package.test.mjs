import assert from 'node:assert/strict';
// 📱 Nome del pacchetto Android: ogni parte comincia con una lettera (altrimenti Android rifiuta la costruzione).
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k' });
const { packageFor } = await import('../api/_apps.js');
const ok = /^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/;
for (const n of ['Blocs Tombem', 'Safarni', '2048 Maroc', 'جوهرة', '!!!', 'Café Réda']) for (let i = 0; i < 200; i++) assert.match(packageFor(n), ok, n);
assert.match(packageFor('2048 Maroc'), /^app\.maroc\.k/);
assert.match(packageFor('جوهرة'), /^app\.monapp\.k/);
console.log('app package OK');
