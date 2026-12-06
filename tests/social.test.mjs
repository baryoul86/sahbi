import assert from 'node:assert/strict';
// 🔗 Agent IA: collegamento Facebook/Instagram. Token cifrati, state firmato, pubblicazione FB + IG con un tocco.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', META_APP_ID: '123', META_APP_SECRET: 'fake-secret' });
const U = '11111111-1111-4111-8111-111111111111';
const { seal, open, signState, readState, imagePath, metaRoute } = await import('../api/_meta.js');
const box = seal('page-token-xyz');
assert.notEqual(box, 'page-token-xyz'); assert.equal(open(box), 'page-token-xyz');
const st = signState(U, true);
assert.deepEqual(readState(st), { userId: U, app: true });
assert.equal(readState(st.replace(U, '22222222-2222-4222-8222-222222222222')), null, 'state manomesso rifiutato');
assert.equal(readState(signState(U, false, Date.now() - 20 * 60000)), null, 'state scaduto');
assert.equal(imagePath('https://sb.test/storage/v1/object/sign/images/u%2Fa/b.png?token=1'), 'u/a/b.png');

const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
const posted = []; let saved = null;
globalThis.fetch = async (url, opt = {}) => {
  url = String(url);
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: U });
  if (url.includes('/rest/v1/social_posts') && opt.method === 'POST') { saved = JSON.parse(opt.body); return J([{ id: 7, ...saved }]); }
  if (url.includes('/rest/v1/social_posts')) return J([]);
  if (url.includes('/rest/v1/social_accounts?on_conflict')) { saved = JSON.parse(opt.body); return J([]); }
  if (url.includes('/rest/v1/social_accounts')) return J([{ provider: 'facebook', account_id: 'P1', name: 'Pâtisserie', token_enc: seal('tokP') }, { provider: 'instagram', account_id: 'IG1', name: '@pat', token_enc: seal('tokP') }]);
  if (url.includes('/storage/v1/object/sign/images/')) return J({ signedURL: '/object/sign/images/u/x.png?token=2' });
  if (url.includes('graph.facebook.com')) {
    const body = opt.body ? Object.fromEntries(new URLSearchParams(opt.body)) : {};
    posted.push({ url, body });
    if (url.includes('oauth/access_token')) return J({ access_token: 'long' });
    if (url.includes('me/accounts')) return J({ data: [{ id: 'P1', name: 'Pâtisserie', access_token: 'tokP', instagram_business_account: { id: 'IG1', username: 'pat' } }] });
    if (url.endsWith('/P1/photos')) { assert.equal(body.access_token, 'tokP'); return J({ id: 'ph1', post_id: 'P1_9' }); }
    if (url.endsWith('/IG1/media')) return J({ id: 'c1' });
    if (url.includes('/c1?')) return J({ status_code: 'FINISHED' });
    if (url.endsWith('/IG1/media_publish')) return J({ id: 'm9' });
  }
  return J({});
};
const req = (action, body) => new Request(`https://www.sahbi.bond/api/config?meta=${action}`, { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(body || {}) });
let r = await (await metaRoute(req('start', { app: false }), 'start')).json();
assert.ok(r.url.startsWith('https://www.facebook.com/dialog/oauth') && r.url.includes('instagram_content_publish'));
// ritorno da Facebook
const s2 = new URL(r.url).searchParams.get('state');
const cb = await metaRoute(new Request(`https://www.sahbi.bond/api/config?meta=cb&code=abc&state=${encodeURIComponent(s2)}`), 'cb');
assert.match(await cb.text(), /connectés/);
assert.equal(saved.length, 2); assert.ok(!JSON.stringify(saved).includes('tokP'), 'token mai in chiaro nel database');
// pubblicazione subito su FB + IG
r = await (await metaRoute(req('publish', { text: 'Nouveaux gâteaux 🍰', image: 'https://sb.test/storage/v1/object/sign/images/u/x.png?token=1', targets: ['facebook', 'instagram'] }), 'publish')).json();
assert.equal(r.ok, true, JSON.stringify(r));
assert.ok(posted.some((p) => p.url.endsWith('/IG1/media_publish')));
// Instagram senza immagine → messaggio chiaro
r = await (await metaRoute(req('publish', { text: 'x', targets: ['instagram'] }), 'publish')).json();
assert.equal(r.ok, false); assert.match(r.message, /image/);
console.log('✓ social: Facebook/Instagram collegati e post pubblicati');
