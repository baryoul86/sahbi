// ⚡ Gettoni (jetons): pacchetti a pagamento unico, solo per i Pro. Servono per i video HD Kling e per la musica
// quando i brani del mese sono finiti. Il saldo lo cambia solo il server (supabase/016_jetons.sql).
import { env, json, fail, rpc, supabaseUrl, serviceHeaders, getPlan } from './_lib.js';

export const COST = { kling: () => Number(env('JETONS_KLING', '20')), music: () => Number(env('JETONS_MUSIC', '4')) };
// Prezzi mostrati (il prezzo vero è quello della variante su Lemon Squeezy / negli store).
// sku = identificativo del prodotto "consumabile" su App Store Connect e Play Console (lo stesso nei due store).
export const PACKS = () => [
  { id: 'j20', n: 20, price: env('JETONS_PRICE_J20', '2,49 €'), variant: env('LEMONSQUEEZY_JETONS_J20'), sku: env('JETONS_SKU_J20', 'sahbi_jetons_20') },
  { id: 'j80', n: 80, price: env('JETONS_PRICE_J80', '7,29 €'), variant: env('LEMONSQUEEZY_JETONS_J80'), sku: env('JETONS_SKU_J80', 'sahbi_jetons_80'), best: true },
  { id: 'j200', n: 200, price: env('JETONS_PRICE_J200', '16,29 €'), variant: env('LEMONSQUEEZY_JETONS_J200'), sku: env('JETONS_SKU_J200', 'sahbi_jetons_200') },
];
export const packById = (id) => PACKS().find((p) => p.id === id) || null;
export const packBySku = (sku) => PACKS().find((p) => p.sku === sku) || null;

// 🍎 Pacchetto comprato con Apple: si controlla la firma di Apple, poi si accredita una volta sola per transazione.
export async function jetonsFromApple(userId, jws) {
  const { decodeAppleJws, appleBundle } = await import('./_apple.js');
  let t; try { t = decodeAppleJws(jws); } catch { return { ok: false, code: 'bad_request', message: 'Achat Apple invalide.' }; }
  const pack = packBySku(t.productId);
  if (t.bundleId !== appleBundle() || !pack) return { ok: false, code: 'bad_request', message: 'Produit inconnu.' };
  if (t.appAccountToken && String(t.appAccountToken).toLowerCase() !== String(userId).toLowerCase()) return { ok: false, code: 'taken', message: 'Cet achat est lié à un autre compte Sahbi.' };
  if (t.revocationDate) return { ok: false, code: 'inactive', message: 'Cet achat a été remboursé.' };
  const tx = String(t.transactionId || '');
  if (!tx) return { ok: false, code: 'bad_request', message: 'Achat Apple invalide.' };
  const b = await addJetons(userId, pack.n, `apple ${pack.id}`, `as_${tx}`);
  if (b >= 0) await rpc('record_payment', { p_id: `as_${tx}`, p_user: userId, p_provider: t.environment === 'Production' ? 'appstore' : 'appstore_test', p_amount: t.environment === 'Production' ? Math.round(Number(t.price || 0) / 10) || null : 0, p_currency: String(t.currency || 'eur').toLowerCase() }).catch(() => {});
  return { ok: true, balance: b >= 0 ? b : await getJetons(userId), added: b >= 0 ? pack.n : 0 };
}

// 🤖 Pacchetto comprato con Google Play: si controlla con l'API di Google, si accredita, poi si "consuma" (ricomprabile).
export async function jetonsFromPlay(userId, token, sku) {
  const pack = packBySku(String(sku || ''));
  if (!pack || typeof token !== 'string' || token.length < 10 || token.length > 4000) return { ok: false, code: 'bad_request', message: 'Achat invalide.' };
  const { google } = await import('./_play.js');
  const path = `purchases/products/${encodeURIComponent(pack.sku)}/tokens/${encodeURIComponent(token)}`;
  const p = await google(path);
  if (Number(p.purchaseState) !== 0) return { ok: false, code: 'inactive', message: 'Le paiement n’est pas encore confirmé.' };
  if (p.obfuscatedExternalAccountId && p.obfuscatedExternalAccountId !== userId) return { ok: false, code: 'taken', message: 'Cet achat est lié à un autre compte Sahbi.' };
  const ref = `gp_${p.orderId || token.slice(0, 120)}`;
  const b = await addJetons(userId, pack.n, `play ${pack.id}`, ref);
  if (b >= 0) await rpc('record_payment', { p_id: ref, p_user: userId, p_provider: 'googleplay', p_amount: null, p_currency: 'eur' }).catch(() => {});
  if (Number(p.consumptionState) !== 1) await google(`${path}:consume`, 'POST').catch((e) => console.error('Play consume', e.message));
  return { ok: true, balance: b >= 0 ? b : await getJetons(userId), added: b >= 0 ? pack.n : 0 };
}

export async function getJetons(userId) {
  try {
    const r = await fetch(`${supabaseUrl()}/rest/v1/jetons?user_id=eq.${userId}&select=balance`, { headers: serviceHeaders() });
    if (!r.ok) return null; // tabella mancante (016_jetons.sql non eseguito)
    return (await r.json())[0]?.balance ?? 0;
  } catch { return null; }
}
// -1 = non bastano; -2 = database non pronto.
export const spendJetons = (userId, n, reason, ref) => rpc('spend_jetons', { p_user: userId, p_n: n, p_reason: reason, p_ref: ref }).then((v) => (Number.isInteger(v) ? v : -2)).catch(() => -2);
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
      packs: PACKS().map(({ id, n, price, best, variant, sku }) => ({ id, n, price, best: !!best, sku, buy: !!(variant && env('LEMONSQUEEZY_API_KEY')) })),
      kling: !!(env('KLING_API_KEY') || (env('KLING_ACCESS_KEY') && env('KLING_SECRET_KEY'))),
    });
  }
  const op = q.get('jetons');
  let b = {}; try { b = await request.json(); } catch { /* vide */ }
  // Acquisti negli store: si accreditano sempre (anche se il Pro è scaduto nel frattempo, l'utente ha pagato).
  if (op === 'apple' || op === 'play') {
    try {
      const r = op === 'apple' ? await jetonsFromApple(userId, b.jws) : await jetonsFromPlay(userId, b.token, b.sku);
      return r.ok ? json(r) : fail(r.code, r.code === 'taken' ? 409 : 400, r.message);
    } catch (e) {
      console.error('Jetons store', op, e.message);
      return fail('upstream', 502, 'Le paiement n’a pas pu être confirmé. Réessaie dans un instant.');
    }
  }
  if (op !== 'buy') return fail('bad_request', 400, 'Demande invalide.');
  const { pro } = await getPlan(userId);
  if (!pro) return fail('pro', 402, 'Les jetons sont réservés aux membres Sahbi Pro.');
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
