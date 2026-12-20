import assert from 'node:assert/strict';
// ✍️ Documenti e firme: l'IA scrive i blocchi, si salvano, il link pubblico fa firmare una volta sola.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test' });
delete process.env.ANTHROPIC_API_KEY;
const U = '11111111-1111-4111-8111-111111111111', D = '22222222-2222-4222-8222-222222222222', T = '33333333-3333-4333-8333-333333333333';
const J = (b, s = 200, h = {}) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json', ...h } });
let row = null, aiPrompt = '', count = 0;
globalThis.fetch = async (url, opt = {}) => {
  const body = typeof opt.body === 'string' ? JSON.parse(opt.body) : null;
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: U });
  if (url.includes('/rpc/get_profile')) return J({});
  if (url.endsWith('/chat/completions')) { aiPrompt = body.messages.map((m) => m.content).join('\n'); return J({ choices: [{ message: { content: JSON.stringify({ title: 'Attestation de travail', blocks: [{ t: 'h1', x: 'ATTESTATION DE TRAVAIL' }, { t: 'p', x: 'Je soussignée [À COMPLÉTER] atteste…' }, { t: 'zz', x: 'x' }, { t: 'p', x: '' }] }) } }] }); }
  if (url.includes('/rest/v1/business_profiles')) return J([{ data: { name: 'Atelier Nour' } }]);
  if (url.includes('/rest/v1/documents') && opt.method === 'HEAD') return new Response(null, { status: 200, headers: { 'content-range': `0-0/${count}` } });
  if (url.endsWith('/rest/v1/documents') && opt.method === 'POST') { row = { id: D, created_at: 'now', ...body }; return J([row]); }
  if (url.includes('/rest/v1/documents?sign_token=eq.')) return J(row && url.includes(row.sign_token) ? [row] : []);
  if (url.includes('/rest/v1/documents?id=eq.') && opt.method === 'PATCH') {
    if (url.includes('signer_signed_at=is.null') && row.signer_signed_at) return J([]);
    Object.assign(row, body, body.sign_token ? { sign_token: T } : {}); return J([row]);
  }
  return J([]);
};
const { POST, GET } = await import('../api/library.js');
const call = (q, b, m = 'POST', auth = true) => (m === 'POST' ? POST : GET)(new Request(`https://www.sahbi.bond/api/library?${q}`, { method: m, headers: auth ? { authorization: 'Bearer t' } : {}, ...(m === 'POST' ? { body: JSON.stringify(b || {}) } : {}) }));
// Creazione: blocchi puliti (tipo sconosciuto → p, vuoti tolti), profilo azienda passato all'IA.
let r = await call('docs=make', { kind: 'travail', prompt: 'pour Karim, couturier' });
let d = (await r.json()).doc;
assert.equal(r.status, 200); assert.equal(d.title, 'Attestation de travail'); assert.equal(d.blocks.length, 3); assert.equal(d.blocks[2].t, 'p');
assert.match(aiPrompt, /Atelier Nour/); assert.match(aiPrompt, /Karim/);
// Gratuiti: 5 al mese.
count = 5; r = await call('docs=make', { kind: 'cv', prompt: 'x' }); assert.equal(r.status, 429); count = 0;
// Firma del proprietario: solo PNG piccolo.
r = await call('docs=save', { id: D, sig: 'data:image/png;base64,AAAA' }); d = (await r.json()).doc; assert.ok(d.owner_sig && d.owner_signed_at);
r = await call('docs=save', { id: D, sig: 'javascript:alert(1)' }); d = (await r.json()).doc; assert.equal(d.owner_sig, null);
// Link per un'altra persona.
r = await call('docs=share', { id: D, name: 'Karim Haddad' }); d = (await r.json()).doc;
assert.equal(d.sign_url, `https://www.sahbi.bond/sign.html?t=${T}`);
// Pagina pubblica: legge senza account, firma una volta sola, serve la casella accettata.
r = await call(`sign=${T}`, null, 'GET', false); let p = await r.json(); assert.equal(p.signer_name, 'Karim Haddad'); assert.equal(p.signed, false);
r = await call(`sign=${T}`, { sig: 'data:image/png;base64,BBBB' }, 'POST', false); assert.equal(r.status, 400);
r = await call(`sign=${T}`, { sig: 'data:image/png;base64,BBBB', accept: true }, 'POST', false); assert.equal(r.status, 200);
r = await call(`sign=${T}`, { sig: 'data:image/png;base64,CCCC', accept: true }, 'POST', false); assert.equal(r.status, 409);
assert.equal(row.signer_sig, 'data:image/png;base64,BBBB');
r = await call('sign=nope', null, 'GET', false); assert.equal(r.status, 404);
console.log('docs OK');
