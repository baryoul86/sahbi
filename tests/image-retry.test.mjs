import assert from 'node:assert/strict';
// 🔁 Immagine: un errore rapido di OpenAI (500) si riprova una volta da solo; l'utente riceve l'immagine.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
let calls = 0, fails = 1;
globalThis.fetch = async (url) => {
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/images/generations')) { calls++; return calls <= fails ? J({ error: { message: 'server' } }, 500) : J({ data: [{ b64_json: 'QUJD' }] }); }
  return J([]);
};
const { generateImage } = await import('../api/_lib.js');
let r = await generateImage('11111111-1111-4111-8111-111111111111', 'un chat', { raw: true, limit: 5 });
assert.equal(r.ok, true); assert.equal(calls, 2);
// Due errori di fila: un solo nuovo tentativo, poi il messaggio d'errore (nessun ciclo infinito).
calls = 0; fails = 5;
r = await generateImage('11111111-1111-4111-8111-111111111111', 'un chat', { raw: true, limit: 5 });
assert.equal(r.ok, false); assert.equal(calls, 2);
console.log('image retry OK');
