import assert from 'node:assert/strict';
// ⚡ Gettoni + video HD Kling: si pagano con i gettoni, rimborso se fallisce, accredito dal webhook (una volta sola).
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', KLING_ACCESS_KEY: 'ak-test', KLING_SECRET_KEY: 'sk-test', LEMONSQUEEZY_WEBHOOK_SECRET: 'whsec' });
delete process.env.KLING_API_KEY;
const U = '11111111-1111-4111-8111-111111111111';
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
let balance = 30, calls = [], klingOk = true, klingStatus = 'processing';
globalThis.fetch = async (url, opt = {}) => {
  const body = opt.body && typeof opt.body === 'string' ? JSON.parse(opt.body) : null;
  calls.push({ url, body, headers: opt.headers || {} });
  if (url.endsWith('/rpc/spend_jetons')) { if (balance < body.p_n) return J(-1); balance -= body.p_n; return J(balance); }
  if (url.endsWith('/rpc/add_jetons')) { if (calls.filter((c) => c.url.endsWith('/rpc/add_jetons') && c.body.p_ref === body.p_ref).length > 1) return J(-1); balance += body.p_n; return J(balance); }
  if (url.includes('/rest/v1/jetons?')) return J([{ balance }]);
  if (url.endsWith('/rpc/record_payment')) return J(true);
  if (url.endsWith('/v1/videos/text2video') && opt.method === 'POST') return klingOk ? J({ code: 0, data: { task_id: 'T1' } }) : J({ code: 1102, message: 'Account balance not enough' }, 429);
  if (url.includes('/v1/videos/text2video/T1')) return J({ code: 0, data: { task_status: klingStatus, task_result: { videos: [{ url: 'https://cdn.kling.test/v.mp4' }] } } });
  if (url === 'https://cdn.kling.test/v.mp4') return new Response(new Uint8Array(10));
  if (url.includes('/rest/v1/images?') && (!opt.method || opt.method === 'GET')) return J([{ path: `${U}/x.mp4`, status: 'pending', job: 'kling:text2video:T1', month: null, prompt: 'p' }]);
  if (url.includes('/storage/v1/object/sign/')) return J({ signedURL: '/object/sign/x?token=t' });
  return J({});
};
const { startVideo, checkVideo, klingAuth } = await import('../api/_video.js');
// JWT corretto (iss = access key, firmato HS256).
const tok = klingAuth(1_700_000_000_000).slice(7).split('.');
assert.equal(tok.length, 3); assert.equal(JSON.parse(Buffer.from(tok[1], 'base64url')).iss, 'ak-test');
// Non Pro: niente.
assert.equal((await startVideo(U, 'un café', { pro: false, limit: 3, hd: true })).error, 'pro');
// Pro con 30 gettoni: il video HD costa 20.
let r = await startVideo(U, 'un café à Marrakech', { pro: true, limit: 3, hd: true });
assert.equal(r.ok, true); assert.equal(r.jetons, 10); assert.equal(balance, 10);
const k = calls.find((c) => c.url.endsWith('/v1/videos/text2video'));
assert.equal(k.body.aspect_ratio, '9:16'); assert.match(k.headers.authorization, /^Bearer [\w-]+\.[\w-]+\.[\w-]+$/);
assert.ok(calls.some((c) => c.url.endsWith('/rest/v1/images') && c.body?.job === 'kling:text2video:T1'));
// Non bastano: errore "jetons", saldo invariato.
r = await startVideo(U, 'encore', { pro: true, limit: 3, hd: true });
assert.equal(r.error, 'jetons'); assert.equal(balance, 10); assert.match(r.message, /20 jetons/);
// Kling rifiuta: i gettoni tornano.
balance = 25; klingOk = false;
r = await startVideo(U, 'x', { pro: true, limit: 3, hd: true });
assert.equal(r.ok, false); assert.equal(balance, 25);
// Controllo: in corso, poi pronto (copiato nello storage).
klingStatus = 'processing'; assert.equal((await checkVideo(U, '22222222-2222-4222-8222-222222222222')).status, 'pending');
klingStatus = 'succeed'; const done = await checkVideo(U, '22222222-2222-4222-8222-222222222222');
assert.equal(done.status, 'done'); assert.ok(calls.some((c) => c.url.includes('/storage/v1/object/') && c.url.endsWith('x.mp4')));
// Fallito: rimborso.
balance = 0; klingStatus = 'failed'; await checkVideo(U, '22222222-2222-4222-8222-222222222222'); assert.equal(balance, 20);
// Webhook: ordine pagato → +80 gettoni, una sola volta.
const { jetonsFromOrder } = await import('../api/_jetons.js');
balance = 0;
const ev = { meta: { event_name: 'order_created', custom_data: { user_id: U, pack: 'j80' } }, data: { id: '999', attributes: { status: 'paid', total: 729, currency: 'EUR' } } };
await jetonsFromOrder(ev); await jetonsFromOrder(ev);
assert.equal(balance, 80);
console.log('jetons OK');
// Acquisti negli store: prodotto sconosciuto o JWS falso → rifiutato, niente gettoni.
{
  const { jetonsFromApple, jetonsFromPlay, packBySku } = await import('../api/_jetons.js');
  assert.equal(packBySku('sahbi_jetons_80').n, 80);
  const before = balance;
  assert.equal((await jetonsFromApple(U, 'a.b.c')).ok, false);
  assert.equal((await jetonsFromPlay(U, 'tok-123456789', 'sahbi_pro')).ok, false);
  assert.equal(balance, before);
  console.log('jetons store OK');
}
