import assert from 'node:assert/strict';
// Immagini tolte dalla chat: niente strumento create_image, Sahbi spiega gentilmente; i video restano.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'test-service-key', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false', IMAGE_DIRECTOR: 'false' });
delete process.env.CHAT_IMAGES; delete process.env.ANTHROPIC_API_KEY;
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
let first = null;
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/use_credit')) return J(5);
  if (url.endsWith('/chat/completions')) { first ??= JSON.parse(opt.body); return new Response('data: [DONE]\n\n'); }
  return J([]);
};
const { POST } = await import('../api/chat.js');
const png = 'data:image/jpeg;base64,' + Buffer.from(new Uint8Array(3000)).toString('base64');
const go = async (content, photo, extra = {}) => { first = null; const r = await POST(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content }], ...(photo ? { photo: png } : {}), ...extra }) })); await r.text(); return first; };
const names = (b) => b.tools.map((t) => t.function?.name || t.name);
let b = await go('Dessine-moi un chameau dans le désert');
assert.equal(b.tool_choice, 'auto'); assert.ok(!names(b).includes('create_image')); assert.match(b.messages[0].content, /NON crea più immagini/);
b = await go('Trasformami questa foto in stile Disney.', true);
assert.equal(b.tool_choice, 'auto'); assert.ok(!names(b).includes('create_image'));
b = await go('Ciao, come stai?'); assert.doesNotMatch(b.messages[0].content, /NON crea più immagini/);
// L'agente social tiene le immagini dei post.
b = await go('Crée une image pour mon post Instagram', false, { mode: 'business' }); assert.ok(names(b).includes('create_image'));
console.log('noimg OK');
