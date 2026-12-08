import assert from 'node:assert/strict';
// 🧠 Siti con Claude: la risposta di Claude arriva come quella di OpenAI (testo e strumenti); se Claude fallisce si passa a OpenAI.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', ANTHROPIC_API_KEY: 'test-anthropic', MEMORY_ENABLED: 'false' });
const { toClaude } = await import('../api/_claude.js');
// Traduzione dei messaggi.
const t = toClaude([{ role: 'system', content: 'S1' }, { role: 'system', content: 'S2' }, { role: 'user', content: [{ type: 'text', text: 'ciao' }, { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJD' } }] },
  { role: 'assistant', content: 'ok', tool_calls: [{ id: 't1', type: 'function', function: { name: 'x', arguments: '{"a":1}' } }] }, { role: 'tool', tool_call_id: 't1', content: 'R' }, { role: 'user', content: 'dopo' }]);
assert.equal(t.system, 'S1\n\nS2');
assert.deepEqual(t.messages.map((m) => m.role), ['user', 'assistant', 'user']);
assert.equal(t.messages[0].content[1].source.media_type, 'image/png');
assert.deepEqual(t.messages[1].content[1], { type: 'tool_use', id: 't1', name: 'x', input: { a: 1 } });
assert.equal(t.messages[2].content[0].type, 'tool_result'); assert.equal(t.messages[2].content[1].text, 'dopo');

const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
const ev = (o) => `event: x\ndata: ${JSON.stringify(o)}\n\n`;
let claudeBody = null, openaiModel = null, claudeFail = false, claudeTool = false;
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: '11111111-1111-4111-8111-111111111111' });
  if (url.includes('/rpc/')) return J(5);
  if (url === 'https://api.anthropic.com/v1/messages') {
    claudeBody = JSON.parse(opt.body);
    assert.equal(opt.headers['x-api-key'], 'test-anthropic');
    if (claudeFail) return J({ error: { message: 'bad key' } }, 401);
    if (claudeTool) return new Response(ev({ type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'tu1', name: 'create_game', input: {} } })
      + ev({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: '{"kind":"blocks","title":"Bloc","la' } })
      + ev({ type: 'content_block_delta', index: 0, delta: { type: 'input_json_delta', partial_json: 'ng":"fr","intro":"Voici ton jeu"}' } })
      + ev({ type: 'message_delta', delta: { stop_reason: 'tool_use' } }));
    return new Response(ev({ type: 'message_start' }) + ev({ type: 'content_block_start', index: 0, content_block: { type: 'text' } })
      + ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Voilà :\n```html\n<!doctype html><html><body>ok</body></html>\n```' } })
      + ev({ type: 'message_delta', delta: { stop_reason: 'end_turn' } }) + ev({ type: 'message_stop' }));
  }
  if (url.endsWith('/chat/completions')) { openaiModel = JSON.parse(opt.body).model; return new Response(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Da OpenAI' } }] })}\n\ndata: [DONE]\n\n`); }
  return J([]);
};
const { POST } = await import('../api/chat.js');
const req = (mode) => new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Crée un site pour ma boulangerie' }], ...(mode ? { mode } : {}) }) });
let out = (await (await POST(req('website'))).text()).replace(/\u001e[^\u001e]*\u001e/g, '');
assert.equal(claudeBody.model, 'claude-haiku-5-5'); assert.ok(claudeBody.system.length > 100); assert.ok(claudeBody.stream);
assert.match(out, /<!doctype html><html><body>ok<\/body><\/html>/); assert.equal(openaiModel, null);
// Chat normale: ora risponde Claude (OpenAI solo come riserva).
claudeBody = null; openaiModel = null; out = await (await POST(req())).text();
assert.ok(claudeBody); assert.equal(claudeBody.model, 'claude-haiku-5-5'); assert.equal(openaiModel, null);
// Claude in errore: si continua con OpenAI.
claudeFail = true; openaiModel = null;
out = (await (await POST(req('website'))).text()).replace(/\u001e[^\u001e]*\u001e/g, '');
assert.ok(openaiModel && !/claude/.test(openaiModel)); assert.match(out, /Da OpenAI/);
// Strumento (gioco pronto) chiamato da Claude.
claudeFail = false; claudeTool = true;
out = (await (await POST(req('website'))).text()).replace(/\u001e[^\u001e]*\u001e/g, '');
assert.match(out, /blocks-best-/); assert.ok(claudeBody.tools.some((t) => t.name === 'create_game' && t.input_schema));
// "tool_choice none" con una chiamata già nella conversazione: gli strumenti restano dichiarati.
const { claudeBody: cb, jsonText, textFetch } = await import('../api/_claude.js');
const nb = cb({ model: 'claude-haiku-5-5', tool_choice: 'none', tools: [{ type: 'function', function: { name: 'x', parameters: { type: 'object', properties: {} } } }], messages: [{ role: 'user', content: 'a' }] });
assert.deepEqual(nb.tool_choice, { type: 'none' }); assert.equal(nb.tools.length, 1);
// Istruzione dopo la risposta dell'assistente: diventa un messaggio, la conversazione non finisce con l'assistente.
const late = toClaude([{ role: 'system', content: 'S' }, { role: 'user', content: 'u' }, { role: 'assistant', content: 'r' }, { role: 'system', content: 'ora fallo' }]);
assert.equal(late.system, 'S'); assert.equal(late.messages.at(-1).role, 'user'); assert.equal(late.messages.at(-1).content[0].text, 'ora fallo');
assert.equal(toClaude([{ role: 'user', content: 'u' }, { role: 'assistant', content: 'r' }]).messages.at(-1).role, 'user');
// JSON con ``` intorno.
assert.equal(jsonText('```json\n{"a":1}\n```'), '{"a":1}'); assert.equal(jsonText('Ecco: {"a":1} fine'), '{"a":1}');
// Testi (memoria, libri, assistenza): Claude prima, OpenAI se Claude fallisce.
globalThis.fetch = async (url, opt = {}) => {
  if (url === 'https://api.anthropic.com/v1/messages') { claudeBody = JSON.parse(opt.body); return claudeFail ? J({}, 529) : J({ content: [{ type: 'text', text: '```json\n{"reply":"ok"}\n```' }], stop_reason: 'end_turn' }); }
  openaiModel = JSON.parse(opt.body).model; return J({ choices: [{ message: { content: '{"reply":"oa"}' } }] });
};
claudeFail = false; openaiModel = null;
let tr = await (await textFetch({ model: 'gpt-5-mini', reasoning_effort: 'minimal', response_format: { type: 'json_object' }, messages: [{ role: 'user', content: 'x' }] })).json();
assert.equal(JSON.parse(tr.choices[0].message.content).reply, 'ok'); assert.equal(openaiModel, null); assert.ok(!('reasoning_effort' in claudeBody));
claudeFail = true;
tr = await (await textFetch({ model: 'gpt-5-mini', messages: [{ role: 'user', content: 'x' }] })).json();
assert.equal(openaiModel, 'gpt-5-mini'); assert.equal(tr.choices[0].message.content, '{"reply":"oa"}');
console.log('claude OK');
