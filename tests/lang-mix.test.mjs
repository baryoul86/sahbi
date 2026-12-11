import assert from 'node:assert/strict';
// 🌍 Una parola araba in una frase italiana non cambia la lingua della risposta.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
let sys = '';
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/chat/completions')) { sys = JSON.parse(opt.body).messages[0].content; return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`); }
  return J([]);
};
const { POST } = await import('../api/chat.js');
const go = async (t) => { await (await POST(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: t }] }) }))).text(); return sys; };
for (const t of ['Sahbi, mi spieghi come funziona questa cosa per favore?', 'Ciao habibi, vorrei sapere che tempo fa domani a Roma', 'Grazie mille صاحبي, sei davvero un amico per me', 'Wallah non ho capito niente, puoi spiegarmelo di nuovo?'])
  assert.match(await go(t), /LINGUA DI QUESTA RISPOSTA: l'ultimo messaggio dell'utente è in italiano/, t);
assert.match(await go('Merci habibi, tu peux m\'aider avec mon CV ?'), /è in francese/);
// Messaggi davvero arabi o darija: nessuna lingua forzata.
for (const t of ['wach rak khoya kifach nta', 'كيف حالك يا صاحبي اليوم', 'salam sahbi chno kayen'])
  assert.doesNotMatch(await go(t), /LINGUA DI QUESTA RISPOSTA/, t);
console.log('lang mix OK');
