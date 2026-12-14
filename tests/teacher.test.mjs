import assert from 'node:assert/strict';
// 🎓 Prof de langues: prompt dedicato, spiegazioni nella lingua iniziale anche se l'utente risponde nella lingua che impara.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
let sys = '';
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/chat/completions')) { sys = JSON.parse(opt.body).messages[0].content; return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'ok' } }] })}\n\ndata: [DONE]\n\n`); }
  return J([]);
};
const { POST } = await import('../api/chat.js');
const go = async (messages, mode = 'teacher', teach) => { await (await POST(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages, mode, teach }) }))).text(); return sys; };
let s = await go([{ role: 'assistant', content: 'Salam ! Je suis Sahbi Prof 🎓' }, { role: 'user', content: 'Je veux apprendre l’anglais, je suis débutant.' }]);
assert.match(s, /MODALITÀ PROF DE LANGUES/); assert.match(s, /"A\) ", "B\) ", "C\) "/); assert.match(s, /è in francese/);
// Risponde all'esercizio in inglese: le spiegazioni restano in francese.
s = await go([{ role: 'user', content: 'Je veux apprendre l’anglais, je suis débutant.' }, { role: 'assistant', content: 'Traduis : « je suis très fatigué aujourd’hui »' }, { role: 'user', content: 'I am very tired today' }]);
assert.match(s, /è in francese/); assert.doesNotMatch(s, /è in inglese/); assert.match(s, /lingua delle SPIEGAZIONI/);
// Lingua scelta con i pulsanti: le spiegazioni SOLO in francese anche se l'utente scrive in italiano.
s = await go([{ role: 'user', content: 'Je parle français et je veux apprendre Darija marocaine.' }, { role: 'assistant', content: 'ok' }, { role: 'user', content: 'non ho capito bene, puoi spiegare di nuovo?' }], 'teacher', { from: 'fr', to: 'Darija marocaine' });
assert.match(s, /SOLO in francese/); assert.match(s, /Darija marocaine/); assert.doesNotMatch(s, /LINGUA DI QUESTA RISPOSTA/);
console.log('teacher OK');
