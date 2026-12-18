// ⚡ Gettoni (jetons): pacchetti a pagamento unico, solo per i Pro. Servono per i video HD Kling e per la musica
// quando i brani del mese sono finiti. Il saldo lo cambia solo il server (supabase/016_jetons.sql).
import { env, json, fail, rpc, supabaseUrl, serviceHeaders, getPlan } from './_lib.js';

export const COST = { kling: () => Number(env('JETONS_KLING', '20')), music: () => Number(env('JETONS_MUSIC', '4')) };
// Prezzi mostrati (il prezzo vero è quello della variante su Lemon Squeezy / negli store).
export const PACKS = () => [
  { id: 'j20', n: 20, price: env('JETONS_PRICE_J20', '2,49 €'), variant: env('LEMONSQUEEZY_JETONS_J20') },
  { id: 'j80', n: 80, price: env('JETONS_PRICE_J80', '7,29 €'), variant: env('LEMONSQUEEZY_JETONS_J80'), best: true },
  { id: 'j200', n: 200, price: env('JETONS_PRICE_J200', '16,29 €'), variant: env('LEMONSQUEEZY_JETONS_J200') },
];
export const packById = (id) => PACKS().find((p) => p.id === id) || null;

export async function getJetons(userId) {
  try {
    const r = await fetch(`${supabaseUrl()}/rest/v1/jetons?user_id=eq.${userId}&select=balance`, { headers: serviceHeaders() });
    if (!r.ok) return null; // tabella mancante (016_jetons.sql non eseguito)
    return (await r.json())[0]?.balance ?? 0;
  } catch { return null; }
}
// -1 = non bastano; -2 = database non pronto.
export const spendJetons = (userId, n, reason, ref) => rpc('spend_jetons', { p_user: userId, p_n: n, p_reason: reason, p_ref: ref }).catch(() => -2);
export const addJetons = (userId, n, reason, ref) => rpc('add_jetons', { p_user: userId, p_n: n, p_reason: reason, p_ref: ref });

export const NO_JETONS = (need, have) => `Il te faut ${need} jetons ⚡ (tu en as ${Math.max(0, have | 0)}). Recharge tes jetons pour continuer.`;

// GET /api/library?jetons=1 → saldo e pacchetti. POST /api/library?jetons=buy {pack} → link di pagamento.
export async function jetonsRoute(userId, request) {
  const q = new URL(request.url).searchParams;
  if (request.method === 'GET') {
    const [balance, plan] = await Promise.all([getJetons(userId), getPlan(userId)]);
    return json({
      balance: balance ?? 0, ready: balance !== null, pro: plan.pro,
      cost: { kling: COST.kling(), music: COST.music() },
      packs: PACKS().map(({ id, n, price, best, variant }) => ({ id, n, price, best: !!best, buy: !!(variant && env('LEMONSQUEEZY_API_KEY')) })),
      kling: !!(env('KLING_API_KEY') || (env('KLING_ACCESS_KEY') && env('KLING_SECRET_KEY'))),
    });
  }
  if (q.get('jetons') !== 'buy') return fail('bad_request', 400, 'Demande invalide.');
  const { pro } = await getPlan(userId);
  if (!pro) return fail('pro', 402, 'Les jetons sont réservés aux membres Sahbi Pro.');
  let b = {}; try { b = await request.json(); } catch { /* vide */ }
  const pack = packById(String(b.pack || ''));
  if (!pack) return fail('bad_request', 400, 'Pack inconnu.');
  if (!pack.variant || !env('LEMONSQUEEZY_API_KEY')) return fail('unavailable', 503, 'L’achat de jetons arrive très bientôt.');
  try {
    const { lemon, lemonIds } = await import('./_pay.js');
    const ids = await lemonIds(false);
    if (!ids) throw new Error('store');
    const base = new URL(request.url).origin;
    const c = await lemon('checkouts', {
      data: {
        type: 'checkouts',
        attributes: {
          checkout_data: { custom: { user_id: userId, pack: pack.id } },
          product_options: { redirect_url: `${base}/?jetons=1` },
          checkout_options: { embed: false },
        },
        relationships: { store: { data: { type: 'stores', id: ids.store } }, variant: { data: { type: 'variants', id: String(pack.variant) } } },
      },
    });
    return json({ url: c?.data?.attributes?.url });
  } catch (e) {
    console.error('Jetons checkout', e.message);
    return fail('upstream', 502, 'Le paiement ne répond pas. Réessaie dans un instant.');
  }
}

// Webhook Lemon Squeezy: ordine pagato con custom_data.pack → si accreditano i gettoni (una sola volta per ordine).
export async function jetonsFromOrder(event) {
  const pack = packById(String(event.meta?.custom_data?.pack || ''));
  const userId = event.meta?.custom_data?.user_id;
  const a = event.data?.attributes || {};
  if (!pack || event.meta?.event_name !== 'order_created' || a.status !== 'paid') return false;
  const b = await addJetons(userId, pack.n, `achat ${pack.id}`, `ls_order_${event.data.id}`);
  if (b >= 0) await rpc('record_payment', { p_id: `ls_order_${event.data.id}`, p_user: userId, p_provider: 'lemonsqueezy', p_amount: a.total ?? null, p_currency: a.currency ? String(a.currency).toLowerCase() : null }).catch(() => {});
  return true;
}
