import assert from 'node:assert/strict';
// 🧾 Fatture e preventivi: totali calcolati dal server, numerazione F-AAAA-001, limite gratuito, strumento nell'agente.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b, s = 200, h = {}) => new Response(s === 204 ? null : JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json', ...h } });
const UID = '11111111-1111-4111-8111-111111111111';

const { buildInvoice, createInvoice, FREE_INVOICES_PER_MONTH } = await import('../api/_invoices.js');

// Totali: mai fidarsi dei calcoli del modello.
const inv = buildInvoice({ kind: 'facture', client_name: 'Karim', items: [{ label: 'Cours', qty: 3, unit_price: 40 }, { label: 'Frais', qty: '1', unit_price: '12,5' }], currency: 'eur', tax_rate: 20, due_days: 15, total: 999 }, { name: 'Atelier M', iban: 'FR76 1234' }, new Date('2026-12-12T10:00:00Z'));
assert.equal(inv.subtotal, 132.5); assert.equal(inv.tax, 26.5); assert.equal(inv.total, 159);
assert.equal(inv.currency, 'EUR'); assert.equal(inv.issue_date, '2026-12-12'); assert.equal(inv.due_date, '2026-12-27');
assert.equal(inv.seller.name, 'Atelier M'); assert.equal(inv.client.name, 'Karim');
assert.equal(buildInvoice({ kind: 'devis', client_name: 'X', items: [{ label: 'Site', qty: 1, unit_price: 600 }], currency: 'XXX' }).currency, 'EUR');

// Numerazione e salvataggio.
let rows = [], existing = 2, monthCount = 0;
globalThis.fetch = async (url, opt = {}) => {
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: UID });
  if (url.includes('/rpc/get_profile')) return J({});
  if (url.includes('/rpc/')) return J(5);
  if (url.includes('/rest/v1/business_profiles')) return J([{ data: { name: 'Atelier M' } }]);
  if (url.includes('/rest/v1/invoices') && opt.method === 'HEAD') {
    const n = url.includes('created_at=gte') ? monthCount : existing;
    return new Response(null, { status: 200, headers: { 'content-range': `0-0/${n}` } });
  }
  if (url.includes('/rest/v1/invoices') && opt.method === 'POST') {
    const b = JSON.parse(opt.body);
    if (rows.some((r) => r.number === b.number)) return J({ code: '23505', message: 'duplicate key' }, 409);
    const r = { ...b, id: '22222222-2222-4222-8222-222222222222' }; rows.push(r); return J([r], 201);
  }
  if (url.endsWith('/chat/completions')) {
    const d = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'create_invoice', arguments: JSON.stringify({ kind: 'facture', client_name: 'Salma', items: [{ label: 'Gâteau', qty: 2, unit_price: 25 }], currency: 'MAD' }) } }] } }] };
    return new Response(`data: ${JSON.stringify(d)}\n\ndata: [DONE]\n\n`);
  }
  return J([]);
};
const year = new Date().toISOString().slice(0, 4);
rows = [{ number: `F-${year}-003` }]; // il 3 è già preso: si passa al 4
let r = await createInvoice(UID, { kind: 'facture', client_name: 'Karim', items: [{ label: 'Cours', qty: 1, unit_price: 40 }] }, { pro: true });
assert.equal(r.invoice.number, `F-${year}-004`); assert.equal(r.invoice.seller.name, 'Atelier M');
// Limite gratuito al mese.
monthCount = FREE_INVOICES_PER_MONTH;
r = await createInvoice(UID, { kind: 'facture', client_name: 'K', items: [{ label: 'x', qty: 1, unit_price: 1 }] }, { pro: false });
assert.equal(r.error, 'limit'); assert.match(r.message, /Sahbi Pro/);
r = await createInvoice(UID, { kind: 'devis', client_name: 'K', items: [] }, { pro: true });
assert.equal(r.error, 'empty');

// Nella chat (agente business): lo strumento c'è e la scheda arriva al telefono.
monthCount = 0; rows = [];
const { POST } = await import('../api/chat.js');
const out = await (await POST(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Fais une facture pour Salma, 2 gâteaux à 25 dirhams' }], mode: 'business' }) }))).text();
const fr = [...out.matchAll(/\u001e([^\u001e]*)\u001e/g)].map((m) => JSON.parse(m[1]));
const f = fr.find((x) => x.type === 'invoice');
assert.ok(f, out.slice(0, 300)); assert.equal(f.invoice.total, 50); assert.equal(f.invoice.currency, 'MAD'); assert.equal(f.invoice.client.name, 'Salma');
console.log('invoices OK');
