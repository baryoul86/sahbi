import assert from 'node:assert/strict';
// 🧑‍🔧 Sahbi Services + iscrizione: validazione, parole vietate, ricerca senza i bloccati, segnalazioni, strumento in chat.
Object.assign(process.env, { SUPABASE_URL: 'https://sb.test', SUPABASE_ANON_KEY: 'a', SUPABASE_SERVICE_ROLE_KEY: 'k', OPENAI_API_KEY: 'sk-test', MEMORY_ENABLED: 'false' });
const J = (b, s = 200) => new Response(JSON.stringify(b), { status: s, headers: { 'content-type': 'application/json' } });
const ME = '11111111-1111-4111-8111-111111111111';
const PRO = '33333333-3333-4333-8333-333333333333';
const BAD = '44444444-4444-4444-8444-444444444444';
const db = { user_profiles: [], service_providers: [
  { user_id: PRO, name: 'Hassan', category: 'plomberie', title: 'Plombier rapide', description: '', city: 'Rabat', country: 'MA', price: '150 DH', whatsapp: '212600000000', phone: '', active: true, rating_avg: 4.5, rating_count: 2 },
  { user_id: BAD, name: 'Bloqué', category: 'plomberie', title: 'X', description: '', city: 'Rabat', country: 'MA', price: '', whatsapp: '2126', phone: '', active: true, rating_avg: 5, rating_count: 9 },
], service_blocks: [{ user_id: ME, blocked_id: BAD }], service_reports: [], patches: [], business_profiles: [] };
const urls = [];
globalThis.fetch = async (url, opt = {}) => {
  urls.push(url);
  if (url.startsWith('https://sb.test/auth/v1/user')) return J({ id: ME });
  if (url.includes('/rpc/')) return J(5);
  const m = /\/rest\/v1\/([a-z_]+)/.exec(url); const t = m?.[1];
  if (t && (opt.method || 'GET') === 'GET') return J(t === 'service_blocks' ? db.service_blocks : t === 'service_reports' ? db.service_reports : t === 'service_providers' ? db.service_providers : t === 'business_profiles' ? db.business_profiles : []);
  if (t && opt.method === 'POST') { const b = JSON.parse(opt.body); (db[t] ||= []).push(b); return J([{ ...b, id: '55555555-5555-4555-8555-555555555555' }], 201); }
  if (t && opt.method === 'PATCH') { db.patches.push([t, url, JSON.parse(opt.body)]); return J([]); }
  if (url.endsWith('/chat/completions')) {
    const d = { choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'find_service', arguments: JSON.stringify({ category: 'plomberie', city: 'Rabat' }) } }] } }] };
    return new Response(`data: ${JSON.stringify(d)}\n\ndata: [DONE]\n\n`);
  }
  return J([]);
};
const { GET, POST } = await import('../api/library.js');
const call = async (q, body) => {
  const r = await (body ? POST : GET)(new Request(`https://w/api/library?${q}`, { method: body ? 'POST' : 'GET', headers: { authorization: 'Bearer t', 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }));
  return [r.status, await r.json()];
};

// Iscrizione
let [st, d] = await call('profile=save', { kind: '', first_name: 'Manuel', terms: true });
assert.equal(st, 400);
[st, d] = await call('profile=save', { kind: 'professionnel', first_name: 'Manuel', terms: true });
assert.equal(st, 400); assert.match(d.message, /entreprise/);
[st, d] = await call('profile=save', { kind: 'professionnel', first_name: 'Manuel', company: 'Atelier M', phone: '+212 6 00-00', city: 'Casablanca', country: 'MA', terms: false });
assert.equal(st, 400); assert.match(d.message, /conditions/);
[st, d] = await call('profile=save', { kind: 'professionnel', first_name: 'Manuel', company: 'Atelier M', phone: '+212 6 00-00', city: 'Casablanca', country: 'MA', terms: true });
assert.equal(st, 200); assert.equal(db.user_profiles.at(-1).phone, '+21260000'); assert.ok(db.user_profiles.at(-1).terms_at);
assert.equal(db.business_profiles.at(-1).data.name, 'Atelier M'); // anche sulle fatture

// Annuncio: campi obbligatori, contatto, parole vietate
[st, d] = await call('services=provider', { name: 'M', category: 'graphisme', title: 'Logo', city: 'Casa' });
assert.equal(st, 400); assert.match(d.message, /WhatsApp/);
[st, d] = await call('services=provider', { name: 'M', category: 'graphisme', title: 'Logo et porno', city: 'Casa', whatsapp: '0600' });
assert.equal(st, 400); assert.match(d.message, /interdits/);
[st, d] = await call('services=provider', { name: 'M', category: 'graphisme', title: 'Logo pro', city: 'Casa', whatsapp: '0600', country: 'ZZ' });
assert.equal(st, 200); assert.equal(db.service_providers.at(-1).country, 'XX');

// Ricerca: chi ho bloccato non compare; i filtri sono puliti
[st, d] = await call('services=search&cat=plomberie&city=Ra*b,at()');
assert.equal(st, 200); assert.ok(d.items.some((x) => x.name === 'Hassan')); assert.ok(!d.items.some((x) => x.name === 'Bloqué'));
assert.ok(urls.some((u) => u.includes('city=ilike.*Ra%20b%20at*')), urls.filter((u) => u.includes('city=')).join('\n'));

// Recensione: non a se stessi
[st, d] = await call('services=review', { provider: ME, stars: 5 });
assert.equal(st, 400);
[st, d] = await call('services=review', { provider: PRO, stars: 4, comment: 'Très bien' });
assert.equal(st, 200);

// Segnalazione: dopo 3 l'annuncio sparisce
db.service_reports = [{ id: 1 }, { id: 2 }, { id: 3 }];
[st, d] = await call('services=report', { type: 'provider', id: PRO, reason: 'arnaque' });
assert.equal(st, 200); assert.ok(db.patches.some(([t, , b]) => t === 'service_providers' && b.hidden === true));
[st, d] = await call('services=block', { id: ME });
assert.equal(st, 400);

// Chat (versione di prova): "cerco un idraulico a Rabat" → schede
const { POST: CHAT } = await import('../api/chat.js');
const out = await (await CHAT(new Request('https://w/api/chat', { method: 'POST', headers: { authorization: 'Bearer t' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Je cherche un plombier à Rabat' }], beta: true }) }))).text();
const f = [...out.matchAll(/\u001e([^\u001e]*)\u001e/g)].map((m) => JSON.parse(m[1])).find((x) => x.type === 'services');
assert.ok(f, out.slice(0, 200)); assert.ok(f.items.some((x) => x.name === 'Hassan')); assert.ok(!f.items.some((x) => x.name === 'Bloqué'));
console.log('services OK');
