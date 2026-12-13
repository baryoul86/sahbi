import { json, fail, supabaseUrl, serviceHeaders } from './_lib.js';

// 🧑‍🔧 Sahbi Services: chi offre un servizio (profilo pro), chi cerca (ricerca o richiesta), contatto su WhatsApp/telefono,
// recensioni, segnalazioni e blocchi. Più il profilo d'iscrizione (privato / professionista).
// Tabelle: supabase/015_services.sql. Il pagamento avviene tra le persone: Sahbi non tocca i soldi.

export const CATEGORIES = ['plomberie', 'electricite', 'menage', 'demenagement', 'bricolage', 'mecanique', 'beaute', 'cours', 'traduction', 'graphisme', 'informatique', 'photo', 'marketing', 'couture', 'traiteur', 'enfants', 'livraison', 'autre'];
const COUNTRIES = ['MA', 'DZ', 'TN', 'FR', 'BE', 'ES', 'IT', 'DE', 'CA', 'EG', 'SA', 'AE', 'QA', 'LY', 'MR', 'SN', 'CI', 'US', 'GB', 'CH', 'NL', 'TR', 'XX'];
const REPORTS_TO_HIDE = 3;

const rest = (path, init = {}) => fetch(`${supabaseUrl()}/rest/v1/${path}`, { ...init, headers: serviceHeaders({ 'content-type': 'application/json', ...(init.headers || {}) }) });
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
const longText = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, ' ').trim().slice(0, n);
const digits = (s) => String(s ?? '').replace(/[^\d+]/g, '').replace(/(?!^)\+/g, '').slice(0, 20);
const uuid = (s) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || ''));
const like = (s) => clean(s, 60).replace(/[*,()%\\."]/g, ' ').trim(); // sicuro dentro i filtri di PostgREST

// Parole vietate (insulti, contenuti sessuali, truffe evidenti): l'annuncio viene rifiutato. Apple 1.2.
const BAD = /\b(pute|putain|salope|encul|connard|batard|bâtard|nique|fuck|bitch|whore|escort|sex|sexe|porn|porno|nude|nudes|cocaine|cocaïne|haschich|hashish|chira|كس|زب|قحبة|شرموطة|نيك|حشيش)\b/i;
export const isBad = (...t) => BAD.test(t.join(' '));

async function alertAdmin(kind, msg) {
  try { const { alert } = await import('./_alert.js'); await alert(kind, msg, 30); } catch { /* niente avviso */ }
}

// ---------- Profilo d'iscrizione ----------
const PROFILE_KEYS = ['first_name', 'last_name', 'phone', 'city', 'country', 'company', 'activity', 'company_id', 'lang'];
export async function getUserProfile(userId) {
  const r = await rest(`user_profiles?user_id=eq.${userId}&select=*`).catch(() => null);
  if (!r?.ok) return { setup: true };
  return { profile: (await r.json())[0] || null };
}
async function saveUserProfile(userId, b) {
  const kind = b?.kind === 'professionnel' ? 'professionnel' : b?.kind === 'particulier' ? 'particulier' : '';
  if (!kind) return fail('bad_request', 400, 'Choisis : particulier ou professionnel.');
  const row = { user_id: userId, kind, updated_at: new Date().toISOString() };
  for (const k of PROFILE_KEYS) row[k] = clean(b?.[k], k === 'activity' || k === 'company' ? 120 : 80);
  row.phone = digits(b?.phone);
  if (!COUNTRIES.includes(row.country)) row.country = row.country ? 'XX' : '';
  if (!row.first_name) return fail('bad_request', 400, 'Écris ton prénom.');
  if (kind === 'professionnel' && !row.company && !row.activity) return fail('bad_request', 400, 'Écris le nom ou l’activité de ton entreprise.');
  if (!b?.terms) return fail('bad_request', 400, 'Accepte les conditions pour continuer.');
  row.terms_at = new Date().toISOString();
  const r = await rest('user_profiles', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(row) });
  if (!r.ok) { console.error('Profilo', r.status, (await r.text()).slice(0, 200)); return fail('setup', 503, 'Enregistrement impossible pour le moment.'); }
  // Professionista: i suoi dati vanno anche sulle fatture (se "Mon entreprise" è ancora vuota).
  if (kind === 'professionnel') {
    const cur = await rest(`business_profiles?user_id=eq.${userId}&select=data`).then((x) => (x.ok ? x.json() : [])).catch(() => []);
    if (!cur[0]?.data?.name) {
      const data = { ...(cur[0]?.data || {}), name: row.company || `${row.first_name} ${row.last_name}`.trim(), phone: row.phone, id: row.company_id, address: [row.city].filter(Boolean).join(', ') };
      await rest('business_profiles', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ user_id: userId, data, updated_at: new Date().toISOString() }) }).catch(() => {});
    }
  }
  return json({ profile: (await r.json())[0] });
}

// ---------- Servizi ----------
const providerView = (p, me) => ({
  id: p.user_id, mine: p.user_id === me, name: p.name, category: p.category, title: p.title, description: p.description, city: p.city, country: p.country,
  price: p.price, whatsapp: p.whatsapp, phone: p.phone, active: p.active, rating: Number(p.rating_avg) || 0, reviews: p.rating_count || 0,
  ...(p.user_id === me ? { trial_until: p.trial_until, paid_until: p.paid_until } : {}),
});
const requestView = (q, me) => ({ id: q.id, mine: q.user_id === me, category: q.category, city: q.city, country: q.country, description: q.description, budget: q.budget, contact: q.contact, status: q.status, created_at: q.created_at });

async function blockedIds(userId) {
  const r = await rest(`service_blocks?user_id=eq.${userId}&select=blocked_id`).catch(() => null);
  return new Set(r?.ok ? (await r.json()).map((x) => x.blocked_id) : []);
}

export async function searchProviders(userId, { category = '', city = '', q = '', limit = 30 } = {}) {
  const f = ['active=eq.true', 'hidden=eq.false', 'select=*', 'order=rating_avg.desc,rating_count.desc,updated_at.desc', `limit=${Math.min(50, limit)}`];
  if (CATEGORIES.includes(category)) f.push(`category=eq.${category}`);
  const c = like(city); if (c) f.push(`city=ilike.*${encodeURIComponent(c)}*`);
  const t = like(q); if (t) f.push(`or=(title.ilike.*${encodeURIComponent(t)}*,description.ilike.*${encodeURIComponent(t)}*,name.ilike.*${encodeURIComponent(t)}*)`);
  const r = await rest(`service_providers?${f.join('&')}`).catch(() => null);
  if (!r?.ok) return { setup: true, items: [] };
  const blocked = await blockedIds(userId);
  return { items: (await r.json()).filter((p) => !blocked.has(p.user_id)).map((p) => providerView(p, userId)) };
}

async function saveProvider(userId, b) {
  const row = {
    user_id: userId, name: clean(b?.name, 80), category: CATEGORIES.includes(b?.category) ? b.category : '', title: clean(b?.title, 100),
    description: longText(b?.description, 1500), city: clean(b?.city, 60), country: COUNTRIES.includes(b?.country) ? b.country : 'XX',
    price: clean(b?.price, 60), whatsapp: digits(b?.whatsapp), phone: digits(b?.phone), active: b?.active !== false, updated_at: new Date().toISOString(),
  };
  if (!row.name || !row.category || !row.title || !row.city) return fail('bad_request', 400, 'Remplis : nom, service, titre et ville.');
  if (!row.whatsapp && !row.phone) return fail('bad_request', 400, 'Ajoute un numéro WhatsApp ou de téléphone pour être contacté.');
  if (isBad(row.name, row.title, row.description)) return fail('bad_content', 400, 'Ton annonce contient des mots interdits. Modifie-la.');
  const r = await rest('service_providers', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=representation' }, body: JSON.stringify(row) });
  if (!r.ok) { console.error('Servizio', r.status, (await r.text()).slice(0, 200)); return fail('setup', 503, 'Enregistrement impossible pour le moment.'); }
  return json({ provider: providerView((await r.json())[0], userId) });
}

async function saveRequest(userId, b) {
  const row = {
    user_id: userId, category: CATEGORIES.includes(b?.category) ? b.category : 'autre', city: clean(b?.city, 60), country: COUNTRIES.includes(b?.country) ? b.country : 'XX',
    description: longText(b?.description, 1000), budget: clean(b?.budget, 60), contact: digits(b?.contact),
  };
  if (!row.city || row.description.length < 10) return fail('bad_request', 400, 'Écris la ville et décris ce que tu cherches.');
  if (!row.contact) return fail('bad_request', 400, 'Ajoute ton numéro WhatsApp pour qu’on te contacte.');
  if (isBad(row.description)) return fail('bad_content', 400, 'Ta demande contient des mots interdits. Modifie-la.');
  const r = await rest('service_requests', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) });
  if (!r.ok) { console.error('Richiesta', r.status, (await r.text()).slice(0, 200)); return fail('setup', 503, 'Enregistrement impossible pour le moment.'); }
  return json({ request: requestView((await r.json())[0], userId) });
}

async function listRequests(userId, { category = '', city = '' }) {
  const f = ['status=eq.open', 'hidden=eq.false', 'select=*', 'order=created_at.desc', 'limit=40'];
  if (CATEGORIES.includes(category)) f.push(`category=eq.${category}`);
  const c = like(city); if (c) f.push(`city=ilike.*${encodeURIComponent(c)}*`);
  const r = await rest(`service_requests?${f.join('&')}`).catch(() => null);
  if (!r?.ok) return json({ setup: true, items: [] });
  const blocked = await blockedIds(userId);
  return json({ items: (await r.json()).filter((q) => !blocked.has(q.user_id)).map((q) => requestView(q, userId)) });
}

async function saveReview(userId, b) {
  if (!uuid(b?.provider)) return fail('bad_request', 400, 'Professionnel inconnu.');
  if (b.provider === userId) return fail('bad_request', 400, 'Tu ne peux pas te noter toi-même.');
  const stars = Math.round(Number(b?.stars));
  if (!(stars >= 1 && stars <= 5)) return fail('bad_request', 400, 'Choisis de 1 à 5 étoiles.');
  const comment = longText(b?.comment, 500);
  if (isBad(comment)) return fail('bad_content', 400, 'Ton avis contient des mots interdits.');
  const r = await rest('service_reviews?on_conflict=provider_id,author_id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ provider_id: b.provider, author_id: userId, stars, comment }) });
  if (!r.ok) return fail('upstream', 502, 'Avis impossible pour le moment.');
  // Media aggiornata
  const all = await rest(`service_reviews?provider_id=eq.${b.provider}&hidden=eq.false&select=stars`).then((x) => (x.ok ? x.json() : [])).catch(() => []);
  const avg = all.length ? Math.round((all.reduce((s, x) => s + x.stars, 0) / all.length) * 10) / 10 : 0;
  await rest(`service_providers?user_id=eq.${b.provider}`, { method: 'PATCH', body: JSON.stringify({ rating_avg: avg, rating_count: all.length }) }).catch(() => {});
  return json({ ok: true, rating: avg, reviews: all.length });
}

async function listReviews(provider) {
  if (!uuid(provider)) return json({ items: [] });
  const r = await rest(`service_reviews?provider_id=eq.${provider}&hidden=eq.false&select=stars,comment,created_at&order=created_at.desc&limit=30`).catch(() => null);
  return json({ items: r?.ok ? await r.json() : [] });
}

async function report(userId, b) {
  const type = ['provider', 'request', 'review'].includes(b?.type) ? b.type : '';
  const id = String(b?.id || '');
  if (!type || !uuid(id)) return fail('bad_request', 400, 'Signalement incomplet.');
  const reason = clean(b?.reason, 300);
  const r = await rest('service_reports', { method: 'POST', body: JSON.stringify({ reporter_id: userId, target_type: type, target_id: id, reason }) });
  if (!r.ok) return fail('upstream', 502, 'Signalement impossible pour le moment.');
  await alertAdmin(`report_${type}`, `Signalement Sahbi Services (${type} ${id}) : ${reason || 'sans motif'}. À vérifier sous 24 h.`);
  // Dopo 3 segnalazioni l'annuncio sparisce in attesa di controllo.
  const n = await rest(`service_reports?target_type=eq.${type}&target_id=eq.${id}&select=id`).then((x) => (x.ok ? x.json() : [])).then((x) => x.length).catch(() => 0);
  if (n >= REPORTS_TO_HIDE) {
    const table = type === 'provider' ? `service_providers?user_id=eq.${id}` : type === 'request' ? `service_requests?id=eq.${id}` : `service_reviews?id=eq.${id}`;
    await rest(table, { method: 'PATCH', body: JSON.stringify({ hidden: true }) }).catch(() => {});
  }
  return json({ ok: true });
}

async function block(userId, b) {
  if (!uuid(b?.id) || b.id === userId) return fail('bad_request', 400, 'Personne inconnue.');
  const r = await rest('service_blocks', { method: 'POST', headers: { prefer: 'resolution=ignore-duplicates' }, body: JSON.stringify({ user_id: userId, blocked_id: b.id }) });
  return r.ok ? json({ ok: true }) : fail('upstream', 502, 'Blocage impossible pour le moment.');
}

async function mine(userId) {
  const [p, q] = await Promise.all([
    rest(`service_providers?user_id=eq.${userId}&select=*`).then((x) => (x.ok ? x.json() : null)).catch(() => null),
    rest(`service_requests?user_id=eq.${userId}&select=*&order=created_at.desc&limit=20`).then((x) => (x.ok ? x.json() : null)).catch(() => null),
  ]);
  if (!p || !q) return json({ setup: true });
  return json({ provider: p[0] ? providerView(p[0], userId) : null, requests: q.map((x) => requestView(x, userId)) });
}

// /api/library?profile=get|save · ?services=search|requests|mine|reviews (GET) · provider|provider_off|request|close|review|report|block (POST)
export async function servicesRoute(userId, request) {
  const q = new URL(request.url).searchParams;
  let b = {};
  if (request.method === 'POST') { try { b = await request.json(); } catch { /* vide */ } }
  const p = q.get('profile');
  if (p === 'get') return json(await getUserProfile(userId));
  if (p === 'save') return saveUserProfile(userId, b);
  const a = q.get('services');
  if (request.method === 'GET') {
    if (a === 'search') { const r = await searchProviders(userId, { category: q.get('cat') || '', city: q.get('city') || '', q: q.get('q') || '' }); return json(r); }
    if (a === 'requests') return listRequests(userId, { category: q.get('cat') || '', city: q.get('city') || '' });
    if (a === 'mine') return mine(userId);
    if (a === 'reviews') return listReviews(q.get('id'));
    return fail('bad_request', 400, 'Action inconnue.');
  }
  if (a === 'provider') return saveProvider(userId, b);
  if (a === 'provider_off') {
    const r = await rest(`service_providers?user_id=eq.${userId}`, { method: 'PATCH', body: JSON.stringify({ active: !!b?.active, updated_at: new Date().toISOString() }) });
    return r.ok ? json({ ok: true, active: !!b?.active }) : fail('upstream', 502, 'Impossible pour le moment.');
  }
  if (a === 'request') return saveRequest(userId, b);
  if (a === 'close') {
    if (!uuid(b?.id)) return fail('bad_request', 400, 'Demande inconnue.');
    const r = await rest(`service_requests?id=eq.${b.id}&user_id=eq.${userId}`, { method: 'PATCH', body: JSON.stringify({ status: 'closed' }) });
    return r.ok ? json({ ok: true }) : fail('upstream', 502, 'Impossible pour le moment.');
  }
  if (a === 'review') return saveReview(userId, b);
  if (a === 'report') return report(userId, b);
  if (a === 'block') return block(userId, b);
  return fail('bad_request', 400, 'Action inconnue.');
}

// Strumento per la chat: "cerco un idraulico a Rabat" → schede dei professionisti.
export const SERVICE_TOOL = {
  type: 'function',
  function: {
    name: 'find_service',
    description: 'Cerca nell\'elenco Sahbi Services persone o professionisti che offrono un servizio (idraulico, pulizie, grafico, lezioni, trasloco…) in una città. Usalo quando l\'utente cerca qualcuno per un lavoro o un servizio.',
    parameters: {
      type: 'object',
      properties: {
        category: { type: 'string', enum: CATEGORIES, description: 'Categoria più vicina' },
        city: { type: 'string', description: 'Città (vuota se non detta)' },
        query: { type: 'string', description: 'Parole chiave (es. "logo", "climatisation")' },
      },
      required: ['category'],
    },
  },
};
