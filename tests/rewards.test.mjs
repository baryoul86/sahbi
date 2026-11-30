import assert from 'node:assert/strict';
import crypto from 'node:crypto';
// 🎬 Video con ricompensa: premio solo con la firma valida di Google, mai due volte, limiti giornalieri.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test' });
const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const pem = publicKey.export({ type: 'spki', format: 'pem' });
let granted = [], imgDone = 0;
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://www.gstatic.com/admob/reward/verifier-keys.json')) return new Response(JSON.stringify({ keys: [{ keyId: 42, pem }] }));
  if (url.includes('/rpc/grant_ad_reward')) { granted.push(JSON.parse(opt.body)); return new Response('2'); }
  if (url.includes('/rpc/ad_rewards_today')) return new Response(JSON.stringify(imgDone ? [{ kind: 'image', n: imgDone }] : []));
  return new Response('[]');
};
const { admobSsv } = await import('../api/_rewards.js');
const user = '11111111-1111-4111-8111-111111111111';
const sign = (q) => { const sig = crypto.sign('sha256', Buffer.from(q), privateKey).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); return `${q}&signature=${sig}&key_id=42`; };
const q = `ad_network=5450213213286189855&ad_unit=9652567570&custom_data=chat&reward_amount=1&reward_item=bonus&timestamp=1700000000000&transaction_id=abc123&user_id=${user}`;
// Firma valida (con il nostro ?ssv=1 davanti): premio dato.
let r = await admobSsv(new URL(`https://www.sahbi.bond/api/config?ssv=1&${sign(q)}`));
assert.equal(r.status, 200);
assert.equal(granted.length, 1); assert.equal(granted[0].p_kind, 'chat'); assert.equal(granted[0].p_amount, 5); assert.equal(granted[0].p_user, user); assert.equal(granted[0].p_tx, 'abc123');
// Firma falsa / parametri cambiati: niente premio.
r = await admobSsv(new URL(`https://www.sahbi.bond/api/config?ssv=1&${sign(q).replace('custom_data=chat', 'custom_data=image')}`));
assert.equal(r.status, 403); assert.equal(granted.length, 1);
// Blocco di un'altra app: ignorato.
r = await admobSsv(new URL(`https://www.sahbi.bond/api/config?ssv=1&${sign(q.replace('ad_unit=9652567570', 'ad_unit=111').replace('abc123', 'zz'))}`));
assert.equal(r.status, 200); assert.equal(granted.length, 1);
// Tipo sconosciuto: ignorato.
r = await admobSsv(new URL(`https://www.sahbi.bond/api/config?ssv=1&${sign(q.replace('custom_data=chat', 'custom_data=site'))}`));
assert.equal(r.status, 200); assert.equal(granted.length, 1);
// Immagini: 2 video = +1 immagine (il 1° video conta, il premio arriva al 2°).
const qi = (tx) => q.replace('custom_data=chat', 'custom_data=image').replace('abc123', tx);
granted = []; imgDone = 0;
await admobSsv(new URL(`https://www.sahbi.bond/api/config?ssv=1&${sign(qi('i1'))}`));
assert.equal(granted[0].p_amount, 0);
imgDone = 1;
await admobSsv(new URL(`https://www.sahbi.bond/api/config?ssv=1&${sign(qi('i2'))}`));
assert.equal(granted[1].p_amount, 1);
console.log('rewards OK');
