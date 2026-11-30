import assert from 'node:assert/strict';
// 🛟 Il modello non scrive niente (errore a metà stream): il server riprova e l'utente riceve comunque una risposta.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
let calls = 0;
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/chat/completions')) {
    calls++; const b = JSON.parse(opt.body);
    if (b.stream) return new Response('data: {"error":{"message":"boom"}}\n\ndata: [DONE]\n\n');
    return J({ choices: [{ message: { content: 'Ciao! Eccomi.' } }] });
  }
  return J([]);
};
const { POST } = await import('../api/chat.js');
const out = (await (await POST(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Perché sono single?' }], mode: 'love' }) }))).text()).replace(/\u001e[^\u001e]*\u001e/g, '');
assert.equal(calls, 2); assert.equal(out.trim(), 'Ciao! Eccomi.');
console.log('empty OK');
