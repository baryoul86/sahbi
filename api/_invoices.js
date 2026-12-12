import { json, fail, supabaseUrl, serviceHeaders, getPlan } from './_lib.js';

// 🧾 Fatture e preventivi dell'Agent IA business.
// L'IA chiama lo strumento create_invoice; qui si calcolano i totali, si dà il numero (F-2026-001 / D-2026-001)
// e si salva in Supabase (tabelle di supabase/014_invoices.sql). L'app mostra la scheda e fa il PDF.

export const FREE_INVOICES_PER_MONTH = 5;
const CURRENCIES = ['EUR', 'MAD', 'TND', 'DZD', 'USD', 'GBP', 'CHF', 'CAD', 'SAR', 'AED', 'EGP', 'QAR', 'KWD', 'XOF'];
const PROFILE_KEYS = ['name', 'address', 'id', 'vat', 'email', 'phone', 'iban', 'note'];

export const INVOICE_TOOL = {
  type: 'function',
  function: {
    name: 'create_invoice',
    description: 'Crea una FATTURA (facture, invoice, فاتورة) o un PREVENTIVO (devis, quote, عرض سعر) pronto in PDF, con numero, totali e scadenza. Usalo appena l\'utente chiede una fattura o un preventivo.',
    parameters: {
      type: 'object',
      properties: {
        kind: { type: 'string', enum: ['facture', 'devis'], description: 'facture = fattura, devis = preventivo' },
        client_name: { type: 'string', description: 'Nome del cliente (persona o azienda)' },
        client_email: { type: 'string', description: 'E-mail del cliente, se nota' },
        client_address: { type: 'string', description: 'Indirizzo del cliente, se noto' },
        items: {
          type: 'array',
          description: 'Righe: cosa si vende, quantità e prezzo unitario SENZA tasse',
          items: {
            type: 'object',
            properties: { label: { type: 'string' }, qty: { type: 'number' }, unit_price: { type: 'number' } },
            required: ['label', 'qty', 'unit_price'],
          },
        },
        currency: { type: 'string', description: 'Valuta ISO: EUR, MAD, TND, DZD, USD… (quella dell\'utente)' },
        tax_rate: { type: 'number', description: 'IVA/TVA in percentuale (es. 20). 0 se non detta.' },
        due_days: { type: 'number', description: 'Giorni per pagare (fattura) o validità (preventivo). Predefinito 30.' },
        notes: { type: 'string', description: 'Nota facoltativa in fondo (es. "TVA non applicable, art. 293 B du CGI", condizioni di pagamento)' },
      },
      required: ['kind', 'client_name', 'items'],
    },
  },
};

const num = (x) => { const n = Number(String(x ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const round2 = (x) => Math.round(x * 100) / 100;
const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n);
const ymd = (d) => d.toISOString().slice(0, 10);

// Dati dell'IA → fattura pulita con i totali calcolati qui (mai fidarsi dei calcoli del modello).
export function buildInvoice(a = {}, seller = {}, today = new Date()) {
  const kind = a.kind === 'devis' ? 'devis' : 'facture';
  const items = (Array.isArray(a.items) ? a.items : []).slice(0, 40)
    .map((it) => ({ label: clean(it?.label, 200), qty: Math.max(0, round2(num(it?.qty) || 1)), unit_price: round2(num(it?.unit_price)) }))
    .filter((it) => it.label);
  const currency = CURRENCIES.includes(String(a.currency || '').toUpperCase()) ? String(a.currency).toUpperCase() : 'EUR';
  const tax_rate = Math.min(100, Math.max(0, round2(num(a.tax_rate))));
  const subtotal = round2(items.reduce((s, it) => s + it.qty * it.unit_price, 0));
  const tax = round2(subtotal * tax_rate / 100);
  const days = Math.min(365, Math.max(0, Math.round(num(a.due_days) || 30)));
  const due = new Date(today.getTime() + days * 86400000);
  const s = {};
  for (const k of PROFILE_KEYS) if (seller?.[k]) s[k] = clean(seller[k], 300);
  return {
    kind, items, currency, tax_rate, subtotal, tax, total: round2(subtotal + tax),
    client: { name: clean(a.client_name, 160) || 'Client', email: clean(a.client_email, 160), address: clean(a.client_address, 300) },
    issue_date: ymd(today), due_date: ymd(due), status: 'unpaid', seller: s, notes: clean(a.notes, 600),
  };
}

const rest = (path, init = {}) => fetch(`${supabaseUrl()}/rest/v1/${path}`, { ...init, headers: serviceHeaders({ 'content-type': 'application/json', ...(init.headers || {}) }) });
async function count(path) {
  const r = await rest(path, { method: 'HEAD', headers: { prefer: 'count=exact', range: '0-0' } });
  const m = /\/(\d+)$/.exec(r.headers.get('content-range') || '');
  return r.ok && m ? Number(m[1]) : null;
}

export async function getProfile(userId) {
  const r = await rest(`business_profiles?user_id=eq.${userId}&select=data`).catch(() => null);
  const rows = r?.ok ? await r.json().catch(() => []) : [];
  return rows[0]?.data || {};
}

// Crea e salva. Ritorna { invoice } oppure { error, message } (frase per l'utente).
export async function createInvoice(userId, args, { pro } = {}) {
  const seller = await getProfile(userId).catch(() => ({}));
  const inv = buildInvoice(args, seller);
  if (!inv.items.length) return { error: 'empty', message: 'Dis-moi ce que tu factures et le prix.' };
  const year = inv.issue_date.slice(0, 4);
  if (!pro) {
    const month = inv.issue_date.slice(0, 7);
    const used = await count(`invoices?user_id=eq.${userId}&created_at=gte.${month}-01&select=id`);
    if (used !== null && used >= FREE_INVOICES_PER_MONTH) return { error: 'limit', message: `Tu as fait tes ${FREE_INVOICES_PER_MONTH} factures et devis gratuits de ce mois. Avec Sahbi Pro, c'est illimité.` };
  }
  const prefix = inv.kind === 'devis' ? 'D' : 'F';
  let n = (await count(`invoices?user_id=eq.${userId}&kind=eq.${inv.kind}&number=like.${prefix}-${year}-*&select=id`)) ?? 0;
  for (let i = 0; i < 4; i++) {
    n += 1;
    const row = { ...inv, user_id: userId, number: `${prefix}-${year}-${String(n).padStart(3, '0')}` };
    const r = await rest('invoices', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) }).catch(() => null);
    if (r?.ok) { const [saved] = await r.json(); return { invoice: view(saved) }; }
    const t = await r?.text().catch(() => '') || '';
    if (r?.status === 409 || /duplicate|23505/.test(t)) continue; // numero già usato: il successivo
    console.error('Fattura', r?.status, t.slice(0, 200));
    // Tabella non ancora creata (014_invoices.sql): la fattura funziona lo stesso, solo non è salvata.
    if (/invoices|42P01|PGRST205/.test(t)) return { invoice: { ...inv, id: null, number: `${prefix}-${year}-${String(n).padStart(3, '0')}`, unsaved: true } };
    return { error: 'upstream', message: "Je n'ai pas pu enregistrer la facture. Réessaie dans un instant." };
  }
  return { error: 'upstream', message: "Je n'ai pas pu numéroter la facture. Réessaie." };
}

const view = (r) => ({
  id: r.id, kind: r.kind, number: r.number, client: r.client, items: r.items, currency: r.currency, tax_rate: Number(r.tax_rate),
  subtotal: Number(r.subtotal), tax: Number(r.tax), total: Number(r.total), issue_date: r.issue_date, due_date: r.due_date,
  status: r.status, paid_at: r.paid_at, seller: r.seller, notes: r.notes,
});

// /api/library?invoices=list (GET) · ?invoices=pay|unpay|delete&id=… (POST) · ?invoices=profile (GET/POST)
export async function invoicesRoute(userId, request) {
  const q = new URL(request.url).searchParams;
  const action = q.get('invoices');
  if (action === 'profile') {
    if (request.method === 'GET') return json({ profile: await getProfile(userId) });
    let b = {}; try { b = await request.json(); } catch { /* vide */ }
    const data = {}; for (const k of PROFILE_KEYS) if (b?.[k]) data[k] = clean(b[k], 300);
    const r = await rest('business_profiles', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: JSON.stringify({ user_id: userId, data, updated_at: new Date().toISOString() }) });
    return r.ok ? json({ ok: true, profile: data }) : fail('setup', 503, 'Enregistrement impossible pour le moment.');
  }
  if (action === 'list') {
    const r = await rest(`invoices?user_id=eq.${userId}&select=*&order=created_at.desc&limit=200`);
    if (!r.ok) return json({ invoices: [], setup: true });
    const { pro } = await getPlan(userId).catch(() => ({ pro: false }));
    return json({ invoices: (await r.json()).map(view), pro, free: FREE_INVOICES_PER_MONTH });
  }
  const id = String(q.get('id') || '');
  if (!/^[0-9a-f-]{36}$/i.test(id)) return fail('bad_request', 400, 'Facture inconnue.');
  const where = `invoices?id=eq.${id}&user_id=eq.${userId}`;
  if (action === 'delete') {
    const r = await rest(where, { method: 'DELETE' });
    return r.ok ? json({ ok: true }) : fail('upstream', 502, 'Suppression impossible.');
  }
  if (action === 'pay' || action === 'unpay') {
    const patch = action === 'pay' ? { status: 'paid', paid_at: new Date().toISOString() } : { status: 'unpaid', paid_at: null };
    const r = await rest(where, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(patch) });
    const rows = r.ok ? await r.json() : [];
    return rows[0] ? json({ invoice: view(rows[0]) }) : fail('not_found', 404, 'Facture introuvable.');
  }
  return fail('bad_request', 400, 'Action inconnue.');
}
