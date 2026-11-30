import assert from 'node:assert/strict';
// 🔊 Lettura veloce: il 1° pezzo conta come lettura e dà un gettone; i pezzi dopo (con gettone) non contano di nuovo.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test' });
const J = (b) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
let credits = 0, tts = 0;
globalThis.fetch = async (url) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/get_profile')) return J({ pro_until: '2099-01-01' });
  if (url.includes('/rpc/use_credit')) { credits++; return J(10); }
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/audio/speech')) { tts++; return new Response('MP3', { headers: { 'content-type': 'audio/mpeg' } }); }
  return J([]);
};
const { POST } = await import('../api/speak.js');
const req = (b) => new Request('https://w/api/speak', { method: 'POST', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: JSON.stringify(b) });
let r = await POST(req({ text: 'Bonjour, voici la première phrase.' }));
assert.equal(r.status, 200); const tok = r.headers.get('x-tts-token'); assert.ok(tok); assert.equal(credits, 1);
r = await POST(req({ text: 'Et voici la suite.', token: tok })); assert.equal(r.status, 200); assert.equal(credits, 1);
r = await POST(req({ text: 'Faux gettone.', token: tok.replace(/.$/, (c) => (c === 'A' ? 'B' : 'A')) })); assert.equal(r.status, 200); assert.equal(credits, 2);
r = await POST(req({ text: 'Gettone scaduto.', token: `${Date.now() - 11 * 60e3}.${tok.split('.')[1]}` })); assert.equal(credits, 3);
assert.equal(tts, 4);
console.log('speak OK');
