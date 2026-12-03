// 🧠 Claude (Anthropic) dietro la stessa "presa" di OpenAI: chat.js manda la richiesta nel formato OpenAI
// e riceve la risposta nel formato OpenAI (stream o no). Qui si traduce avanti e indietro.
// La chiave è solo su Vercel: ANTHROPIC_API_KEY (mai nel codice).
import { env } from './_lib.js';

const API = 'https://api.anthropic.com/v1/messages';
export const claudeOn = () => !!env('ANTHROPIC_API_KEY', '');
export const isClaude = (model) => /^claude/i.test(String(model || ''));

// Immagine OpenAI (image_url con data:… o https) → blocco immagine di Claude.
function imageBlock(url) {
  const m = /^data:([^;]+);base64,(.+)$/s.exec(String(url || ''));
  if (m) return { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } };
  return { type: 'image', source: { type: 'url', url: String(url) } };
}
function contentBlocks(c) {
  if (c == null) return [];
  if (typeof c === 'string') return c ? [{ type: 'text', text: c }] : [];
  return c.map((p) => {
    if (p?.type === 'text') return p.text ? { type: 'text', text: p.text } : null;
    if (p?.type === 'image_url') return imageBlock(p.image_url?.url || p.image_url);
    return null;
  }).filter(Boolean);
}

// Messaggi OpenAI → { system, messages } di Claude (ruoli alternati, strumenti tradotti).
export function toClaude(messages = []) {
  const system = [];
  const out = [];
  const push = (role, blocks) => {
    if (!blocks.length) return;
    const last = out[out.length - 1];
    if (last && last.role === role) last.content.push(...blocks);
    else out.push({ role, content: [...blocks] });
  };
  for (const m of messages) {
    if (m.role === 'system' || m.role === 'developer') { const t = typeof m.content === 'string' ? m.content : contentBlocks(m.content).map((b) => b.text || '').join('\n'); if (t) system.push(t); continue; }
    if (m.role === 'tool') { push('user', [{ type: 'tool_result', tool_use_id: m.tool_call_id, content: String(m.content ?? '') }]); continue; }
    if (m.role === 'assistant') {
      const blocks = contentBlocks(m.content);
      for (const tc of m.tool_calls || []) {
        let input = {}; try { input = JSON.parse(tc.function?.arguments || '{}'); } catch { /* vuoto */ }
        blocks.push({ type: 'tool_use', id: tc.id, name: tc.function?.name, input });
      }
      push('assistant', blocks); continue;
    }
    push('user', contentBlocks(m.content));
  }
  if (out[0]?.role !== 'user') out.unshift({ role: 'user', content: [{ type: 'text', text: '…' }] });
  // Claude non accetta testo vuoto alla fine di un turno dell'assistente.
  const last = out[out.length - 1];
  if (last?.role === 'assistant') last.content = last.content.map((b) => (b.type === 'text' ? { ...b, text: b.text.replace(/\s+$/, '') } : b)).filter((b) => b.type !== 'text' || b.text);
  return { system: system.join('\n\n'), messages: out };
}

function toolsFor(p) {
  if (!Array.isArray(p.tools) || !p.tools.length || p.tool_choice === 'none') return {};
  const tools = p.tools.map((t) => ({ name: t.function.name, description: t.function.description || '', input_schema: t.function.parameters || { type: 'object', properties: {} } }));
  let tool_choice = { type: 'auto' };
  if (p.tool_choice?.type === 'function') tool_choice = { type: 'tool', name: p.tool_choice.function.name };
  else if (p.tool_choice === 'required') tool_choice = { type: 'any' };
  return { tools, tool_choice };
}

export function claudeBody(p) {
  const { system, messages } = toClaude(p.messages);
  return {
    model: p.model,
    max_tokens: Number(env('CLAUDE_MAX_TOKENS', '32000')),
    ...(system ? { system } : {}),
    messages,
    ...toolsFor(p),
    stream: !!p.stream,
  };
}

const sse = (o) => `data: ${JSON.stringify(o)}\n\n`;

// Come fetch(OpenAI): stessa forma di risposta. Gli errori arrivano con lo stesso status di Claude.
export async function claudeFetch(p) {
  const r = await fetch(API, {
    method: 'POST',
    headers: { 'x-api-key': env('ANTHROPIC_API_KEY', ''), 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify(claudeBody(p)),
  });
  if (!r.ok) return new Response(await r.text().catch(() => ''), { status: r.status, headers: { 'content-type': 'application/json' } });

  if (!p.stream) {
    const d = await r.json().catch(() => ({}));
    const text = (d.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    const calls = (d.content || []).filter((b) => b.type === 'tool_use').map((b) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input || {}) } }));
    return new Response(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text || null, ...(calls.length ? { tool_calls: calls } : {}) }, finish_reason: d.stop_reason }] }), { headers: { 'content-type': 'application/json' } });
  }

  // Stream di Claude (eventi) → stream OpenAI ("data: {choices:[{delta}]}").
  const enc = new TextEncoder(), dec = new TextDecoder();
  const body = new ReadableStream({
    async start(controller) {
      const rd = r.body.getReader(); let buf = ''; const toolIndex = new Map(); let nTools = 0;
      const emit = (o) => controller.enqueue(enc.encode(sse(o)));
      try {
        for (;;) {
          const { value, done } = await rd.read(); if (done) break;
          buf += dec.decode(value, { stream: true });
          const lines = buf.split('\n'); buf = lines.pop();
          for (const line of lines) {
            if (!line.startsWith('data:')) continue;
            let ev; try { ev = JSON.parse(line.slice(5).trim()); } catch { continue; }
            if (ev.type === 'content_block_start' && ev.content_block?.type === 'tool_use') {
              const i = nTools++; toolIndex.set(ev.index, i);
              emit({ choices: [{ delta: { tool_calls: [{ index: i, id: ev.content_block.id, type: 'function', function: { name: ev.content_block.name, arguments: '' } }] } }] });
            } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta') {
              emit({ choices: [{ delta: { content: ev.delta.text } }] });
            } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'input_json_delta') {
              emit({ choices: [{ delta: { tool_calls: [{ index: toolIndex.get(ev.index) ?? 0, function: { arguments: ev.delta.partial_json } }] } }] });
            } else if (ev.type === 'message_delta' && ev.delta?.stop_reason) {
              emit({ choices: [{ delta: {}, finish_reason: ev.delta.stop_reason === 'tool_use' ? 'tool_calls' : ev.delta.stop_reason === 'max_tokens' ? 'length' : 'stop' }] });
            } else if (ev.type === 'error') {
              emit({ error: { message: ev.error?.message || 'claude error' } });
            }
          }
        }
      } catch (e) { emit({ error: { message: String(e?.message || e) } }); }
      controller.enqueue(enc.encode('data: [DONE]\n\n'));
      controller.close();
    },
    cancel() { r.body?.cancel().catch(() => {}); },
  });
  return new Response(body, { headers: { 'content-type': 'text/event-stream' } });
}
