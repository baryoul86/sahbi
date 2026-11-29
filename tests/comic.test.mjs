import assert from 'node:assert/strict';
// 💬 BD: una sola immagine senza testo + balloon da Sahbi; solo Pro; guida "Et maintenant ?".
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b) => new Response(JSON.stringify(b), { headers: { 'content-type': 'application/json' } });
const args = { title: 'Le chat du Ramadan', lang: 'ar', style: 'cute children book cartoon', characters: 'a small orange cat with a green scarf', setting: 'old medina at sunset',
  panels: [1, 2, 3, 4].map((i) => ({ scene: `scene ${i}`, caption: i === 1 ? 'قبل المغرب' : '', bubbles: [{ who: 'قط', text: `مرحبا ${i}` }] })) };
let pro = true, imgBody = null, sys = '', tools = [];
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/get_profile')) return J(pro ? { pro_until: '2099-01-01' } : {});
  if (url.includes('/rpc/')) return J(5);
  if (url.includes('/storage/v1/') || url.includes('/rest/v1/')) return J([]);
  if (url.endsWith('/images/generations')) { imgBody = JSON.parse(opt.body); return J({ data: [{ b64_json: 'QUJD' }] }); }
  if (url.endsWith('/chat/completions')) {
    const b = JSON.parse(opt.body); sys = b.messages[0].content; tools = (b.tools || []).map((t) => t.function.name);
    const d = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'create_comic', arguments: JSON.stringify(args) } }] } }] };
    return new Response(`data: ${JSON.stringify(d)}\n\ndata: [DONE]\n\n`);
  }
  return J([]);
};
const { POST } = await import('../api/chat.js');
const req = () => new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Un chat qui attend l’iftar' }], mode: 'comic' }) });
let out = await (await POST(req())).text();
assert.match(sys, /MODALITÀ BANDE DESSINÉE/);
assert.ok(tools.includes('create_comic') && !tools.includes('create_image') && !tools.includes('create_video'), tools.join());
assert.ok(imgBody, 'immagine non richiesta');
assert.match(imgBody.prompt, /exactly 4 panels/); assert.match(imgBody.prompt, /NO text/); assert.match(imgBody.prompt, /right-to-left/);
assert.equal(imgBody.size, '1024x1024');
const fr = [...out.matchAll(/\u001e([^\u001e]*)\u001e/g)].map((m) => JSON.parse(m[1]));
const c = fr.find((f) => f.type === 'comic');
assert.ok(c && c.comic.panels.length === 4 && c.comic.dir === 'rtl' && !('scene' in c.comic.panels[0]), JSON.stringify(c));
assert.match(out, /وماذا بعد/);
// Non Pro: niente disegno.
pro = false; imgBody = null;
out = await (await POST(req())).text();
assert.equal(imgBody, null); assert.match(out, /réservées à Sahbi Pro/);
console.log('comic OK');
