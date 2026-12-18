import assert from 'node:assert/strict';
// 🎵 Musica: Pro → deAPI crea il brano, Sahbi lo copia nella galleria e lo manda al telefono; gratuiti → messaggio Pro.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', DEAPI_API_KEY: 'deapi-test', MEMORY_ENABLED: 'false' });
let jet = -1;
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
const args = { title: 'Nour', caption: 'raï, festive, mandole, darbuka, male vocals, 110 bpm', lyrics: '[verse]\nYa layla\n[chorus]\nNour nour', duration: 500, vocal_language: 'ar' };
let pro = true, sent = null, uploaded = null, tools = [], credit = 9, choice = null, imgCalled = false;
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/get_profile')) return J(pro ? { pro_until: '2099-01-01' } : {});
  if (url.includes('/rpc/use_music_credit')) return J(credit);
  if (url.includes('/rpc/spend_jetons')) return J(jet);
  if (url.includes('/rpc/')) return J(5);
  if (url === 'https://api.deapi.ai/api/v2/audio/music') { sent = Object.fromEntries(opt.body.entries()); assert.equal(opt.headers.authorization, 'Bearer deapi-test'); return J({ data: { request_id: 'job-1' } }); }
  if (url === 'https://api.deapi.ai/api/v2/jobs/job-1') return J({ data: { status: 'done', result_url: 'https://cdn.deapi.test/x.mp3' } });
  if (url === 'https://cdn.deapi.test/x.mp3') return new Response('ID3MP3');
  if (url.includes('/storage/v1/object/sign/')) return J({ signedURL: '/object/sign/images/u/x.mp3?token=1' });
  if (url.includes('/storage/v1/object/images/')) { uploaded = opt.headers['content-type']; return J({}); }
  if (url.endsWith('/images/generations') || url.endsWith('/images/edits')) { imgCalled = true; return J({ data: [] }); }
  if (url.endsWith('/chat/completions')) {
    const bb = JSON.parse(opt.body); tools = (bb.tools || []).map((t) => t.function.name); choice = bb.tool_choice;
    const d = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'm1', function: { name: 'create_music', arguments: JSON.stringify(args) } }] } }] };
    return new Response(`data: ${JSON.stringify(d)}\n\ndata: [DONE]\n\n`);
  }
  return J([]);
};
const { POST } = await import('../api/chat.js');
const req = () => new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Fais-moi une chanson raï sur Nour' }] }) });
let out = await (await POST(req())).text();
assert.ok(tools.includes('create_music'));
assert.equal(sent.model, 'AceStep_1_5_XL_Turbo_INT8'); assert.equal(sent.duration, '180'); assert.equal(sent.inference_steps, '8'); assert.equal(sent.format, 'mp3'); assert.equal(sent.vocal_language, 'ar');
assert.equal(uploaded, 'audio/mpeg');
const fr = [...out.matchAll(/\u001e([^\u001e]*)\u001e/g)].map((m) => JSON.parse(m[1]));
const mu = fr.find((f) => f.type === 'music'); assert.ok(mu && mu.title === 'Nour' && /sign/.test(mu.url), JSON.stringify(fr));
// Limite del mese finito.
credit = -1; out = await (await POST(req())).text(); assert.match(out, /Il te faut 4 jetons/); assert.match(out, /"type":"jetons"/);
// Musiche del mese finite ma con gettoni: il brano si crea (4 gettoni).
jet = 16; sent = null; out = await (await POST(req())).text(); assert.ok(sent, 'brano con i gettoni'); jet = -1; credit = 9;
// Gratuiti: niente brano.
pro = false; sent = null; credit = 9; out = await (await POST(req())).text();
assert.equal(sent, null); assert.match(out, /Sahbi Pro/);
// Il caso dello screenshot: "stile arabo" → brano, mai immagine.
pro = true; credit = 9; imgCalled = false;
const r2 = await POST(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Fais-moi une chanson Creami una musica dance house stile arabo.' }] }) }));
const o2 = await r2.text();
assert.equal(choice?.function?.name, 'create_music'); assert.equal(imgCalled, false); assert.doesNotMatch(o2, /image_error/);
// Chat della musica: basta lo stile, il brano parte subito.
choice = null;
await (await POST(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'dance house arabe' }], mode: 'music' }) }))).text();
assert.equal(choice?.function?.name, 'create_music'); assert.ok(tools.includes('create_music') && !tools.includes('create_image'));
console.log('music OK');
