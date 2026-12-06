// 🎬 Video con ricompensa AdMob: verifica lato server (SSV).
// Google chiama /api/config?ssv=1&...&signature=..&key_id=.. dopo che l'utente ha guardato il video.
// Il premio si dà solo se la firma di Google è valida: un utente non può inventarsi un premio.
import crypto from 'node:crypto';
import { env, rpc } from './_lib.js';

export const REWARD = {
  chat: { amount: 5, per: 1, max: 3 },  // 1 video = +5 domande, massimo 3 video al giorno
  image: { amount: 1, per: 2, max: 4 }, // 2 video = +1 immagine, massimo 4 video (2 immagini) al giorno
};
export const REWARD_MAX_TOTAL = 7; // massimo 7 video al giorno per persona

const KEYS_URL = 'https://www.gstatic.com/admob/reward/verifier-keys.json';
let keyCache = { at: 0, keys: new Map() };
async function googleKeys(force = false) {
  if (!force && keyCache.keys.size && Date.now() - keyCache.at < 6 * 3600e3) return keyCache.keys;
  const r = await fetch(KEYS_URL);
  if (!r.ok) throw new Error(`keys ${r.status}`);
  const j = await r.json();
  const keys = new Map((j.keys || []).map((k) => [String(k.keyId), k.pem]));
  keyCache = { at: Date.now(), keys };
  return keys;
}

// La firma copre la query così com'è, fino a "&signature=" escluso (regola di Google).
export async function verifySsv(rawQuery) {
  const i = rawQuery.indexOf('&signature=');
  if (i < 0) return false;
  // I parametri di Google iniziano da "ad_network=": quelli nostri prima (es. ssv=1) non fanno parte della firma.
  const a = rawQuery.indexOf('ad_network=');
  const message = rawQuery.slice(a >= 0 && a < i ? a : 0, i);
  const params = new URLSearchParams(rawQuery);
  const sig = params.get('signature'), keyId = params.get('key_id');
  if (!sig || !keyId) return false;
  let pem = (await googleKeys()).get(keyId);
  if (!pem) pem = (await googleKeys(true)).get(keyId);
  if (!pem) return false;
  const der = Buffer.from(sig.replace(/-/g, '+').replace(/_/g, '/'), 'base64');
  try { return crypto.verify('sha256', Buffer.from(message), pem, der); } catch { return false; }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// Risposta a Google: 200 = ricevuto (anche se il premio non viene dato, per non far ripetere la chiamata).
export async function admobSsv(url) {
  const raw = url.search.replace(/^\?/, '');
  const ok = await verifySsv(raw).catch(() => false);
  if (!ok) return new Response('bad signature', { status: 403 });
  const p = url.searchParams;
  // Solo i nostri blocchi "con ricompensa" (se configurati su Vercel: ADMOB_REWARDED_UNITS=id1,id2).
  const units = env('ADMOB_REWARDED_UNITS', '9652567570,3492907774').split(',').map((s) => s.trim()).filter(Boolean);
  const unit = p.get('ad_unit') || '';
  if (units.length && !units.some((u) => u === unit || u.endsWith('/' + unit))) return new Response('unit', { status: 200 });
  const user = p.get('user_id') || '', kind = p.get('custom_data') || '', tx = p.get('transaction_id') || '';
  if (!UUID.test(user) || !REWARD[kind] || !tx) return new Response('ignored', { status: 200 });
  const r = REWARD[kind];
  // 2 video per un'immagine: il premio arriva al 2°, 4°… video del giorno.
  let amount = r.amount;
  if (r.per > 1) {
    const rows = await rpc('ad_rewards_today', { p_user: user }).catch(() => []);
    const done = (Array.isArray(rows) ? rows.find((x) => x.kind === kind)?.n : 0) || 0;
    amount = (done + 1) % r.per === 0 ? r.amount : 0;
  }
  const left = await rpc('grant_ad_reward', { p_user: user, p_kind: kind, p_amount: amount, p_max_kind: r.max, p_max_total: REWARD_MAX_TOTAL, p_tx: tx.slice(0, 200) }).catch((e) => { console.error('ssv', e.message); return null; });
  return new Response(JSON.stringify({ ok: left !== null && left >= 0, left }), { status: 200, headers: { 'content-type': 'application/json' } });
}

// Quanti video può ancora guardare oggi l'utente (per mostrare o no il pulsante).
export async function rewardsLeft(userId) {
  const rows = await rpc('ad_rewards_today', { p_user: userId }).catch(() => null);
  if (!Array.isArray(rows)) return null; // SQL 011 non ancora eseguito: niente video
  const used = Object.fromEntries(rows.map((x) => [x.kind, x.n]));
  const total = rows.reduce((a, x) => a + x.n, 0);
  const out = {};
  for (const [k, v] of Object.entries(REWARD)) out[k] = Math.max(0, Math.min(v.max - (used[k] || 0), REWARD_MAX_TOTAL - total));
  out.imageStep = (used.image || 0) % REWARD.image.per; // 1 = un video già visto, ne manca uno per l'immagine
  return out;
}
