import assert from 'node:assert/strict';
// 🖼️ OpenAI rifiuta un parametro (400 invalid_value): Sahbi riprova con i parametri essenziali e l'immagine arriva.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
const bodies = [];
globalThis.fetch = async (url, opt = {}) => {
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/images/generations')) {
    const b = JSON.parse(opt.body); bodies.push(b);
    return b.quality ? J({ error: { code: 'invalid_value', param: 'quality', message: "Invalid value: 'medium'." } }, 400) : J({ data: [{ b64_json: 'QUJD' }] });
  }
  return J([]);
};
const { generateImage } = await import('../api/_lib.js');
const r = await generateImage('11111111-1111-4111-8111-111111111111', 'un gâteau', { raw: true, limit: 5 });
assert.equal(r.ok, true); assert.equal(bodies.length, 2);
assert.deepEqual(Object.keys(bodies[1]).sort(), ['model', 'n', 'prompt', 'size']);
// Immagine bloccata dalla moderazione: nessun nuovo tentativo.
bodies.length = 0;
globalThis.fetch = async (url, opt = {}) => {
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/images/generations')) { bodies.push(1); return J({ error: { code: 'moderation_blocked', message: 'blocked' } }, 400); }
  return J([]);
};
const r2 = await generateImage('11111111-1111-4111-8111-111111111111', 'x', { raw: true, limit: 5 });
assert.equal(r2.error, 'blocked'); assert.equal(bodies.length, 1);
console.log('image param OK');
// Modelli spenti: anche se su Vercel c'è ancora il vecchio nome, si usa gpt-image-2.6-flare.
const { imageModel } = await import('../api/_lib.js');
for (const m of ['gpt-image-1-mini', 'gpt-image-1', 'gpt-image-1.5', 'gpt-image-2', '', undefined]) assert.equal(imageModel(m), 'gpt-image-2.6-flare', String(m));
assert.equal(imageModel('gpt-image-2.6-sunburst'), 'gpt-image-2.6-sunburst');
console.log('image model OK');
