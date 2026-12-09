import assert from 'node:assert/strict';
// 🎧 Vocali di WhatsApp (.opus) e altri file audio: arrivano a OpenAI con il nome giusto (formato riconosciuto).
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test' });
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
let sent = '';
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/')) return J(5);
  if (url.endsWith('/audio/transcriptions')) { sent = opt.body.get('file').name; return J({ text: 'wach rak khoya' }); }
  return J([]);
};
const { POST } = await import('../api/transcribe.js');
const go = async (name, type) => {
  const fd = new FormData(); fd.append('audio', new File([new Uint8Array(500)], name, { type }));
  const r = await POST(new Request('https://w/api/transcribe', { method: 'POST', headers: { authorization: 'Bearer t' }, body: fd }));
  assert.equal(r.status, 200); return sent;
};
assert.equal(await go('PTT-20261209-WA0001.opus', 'audio/ogg; codecs=opus'), 'audio.ogg');
assert.equal(await go('vocal.opus', ''), 'audio.ogg');
assert.equal(await go('note.m4a', 'audio/x-m4a'), 'audio.m4a');
assert.equal(await go('audio', 'audio/mp4'), 'audio.mp4'); // microfono su iPhone, come prima
assert.equal(await go('audio', 'audio/webm'), 'audio.webm'); // microfono su Android/PC, come prima
console.log('vocal OK');
