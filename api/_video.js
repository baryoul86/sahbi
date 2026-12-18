// Video brevi (8 secondi) con Pruna P-Video: solo per i Pro, 5 al mese.
// La creazione dura da qualche secondo a 1-2 minuti: il server avvia il lavoro, il telefono chiede a che punto è.
import { createHmac } from 'node:crypto';
import { env, rpc, supabaseUrl, serviceHeaders, signPath, BUCKET, isUuid } from './_lib.js';
import { COST, spendJetons, addJetons, getJetons, NO_JETONS } from './_jetons.js';

// 🎬 Video HD con Kling AI (solo Pro, si paga con i gettoni). Chiave su Vercel: KLING_API_KEY (nuova),
// oppure KLING_ACCESS_KEY + KLING_SECRET_KEY (vecchio sistema con JWT).
const KLING = () => env('KLING_API_URL', 'https://api-singapore.klingai.com').replace(/\/$/, '');
export const klingEnabled = () => !!(env('KLING_API_KEY') || (env('KLING_ACCESS_KEY') && env('KLING_SECRET_KEY')));
const b64url = (x) => Buffer.from(x).toString('base64url');
export function klingAuth(now = Date.now()) {
  if (env('KLING_API_KEY')) return `Bearer ${env('KLING_API_KEY')}`;
  const t = Math.floor(now / 1000);
  const head = b64url(JSON.stringify({ alg: 'HS256', typ: 'JWT' }));
  const body = b64url(JSON.stringify({ iss: env('KLING_ACCESS_KEY'), exp: t + 1800, nbf: t - 5 }));
  const sig = createHmac('sha256', env('KLING_SECRET_KEY')).update(`${head}.${body}`).digest('base64url');
  return `Bearer ${head}.${body}.${sig}`;
}
const klingRefund = (userId, id) => addJetons(userId, COST.kling(), 'remboursement vidéo HD', `refund_${id}`).catch(() => {});

const PRUNA = () => env('PRUNA_API_URL', 'https://api.pruna.ai/v1').replace(/\/$/, '');
const key = () => env('PRUNA_API_KEY');
export const videoEnabled = () => !!key();

const prunaHeaders = (extra = {}) => ({ apikey: key(), ...extra });

const useVideoCredit = (userId, limit) => rpc('use_video_credit', { p_user: userId, p_limit: limit });
const refundVideoCredit = (userId, month) => rpc('refund_video_credit', { p_user: userId, p_month: month });
export const remainingVideo = (userId, limit) => rpc('remaining_video_credit', { p_user: userId, p_limit: limit });

const MSG = {
  pro: 'Les vidéos sont réservées à Sahbi Pro.',
  limit: 'Tu as utilisé tes vidéos de ce mois. Elles reviennent le 1er du mois.',
  trial: 'Les vidéos se débloquent à la fin de ton essai gratuit, avec ton abonnement Sahbi Pro.',
  blocked: 'Je ne peux pas créer cette vidéo. Essaie une autre description.',
  upstream: 'Impossible de créer la vidéo maintenant. Réessaie dans un instant.',
};

// Carica la foto dell'utente su Pruna e restituisce il suo indirizzo.
async function uploadPhoto(photo) {
  const form = new FormData();
  form.append('content', new Blob([Buffer.from(photo.b64, 'base64')], { type: photo.mime }), `photo.${photo.mime.split('/')[1]}`);
  const res = await fetch(`${PRUNA()}/files`, { method: 'POST', headers: prunaHeaders(), body: form });
  const d = await res.json().catch(() => null);
  if (!res.ok || !d?.urls?.get) throw new Error(`pruna files ${res.status}`);
  return d.urls.get;
}

async function updateRow(userId, id, fields) {
  const q = new URLSearchParams({ id: `eq.${id}`, user_id: `eq.${userId}` });
  await fetch(`${supabaseUrl()}/rest/v1/images?${q}`, {
    method: 'PATCH',
    headers: serviceHeaders({ 'content-type': 'application/json', prefer: 'return=minimal' }),
    body: JSON.stringify(fields),
  });
}

// Avvia un video. Restituisce { ok, id, remaining, limit } oppure { ok:false, error, message }.
export async function startVideo(userId, rawPrompt, { pro, limit, photo = null, hd = false }) {
  const prompt = String(rawPrompt || '').trim().slice(0, 1500);
  if (!prompt) return { ok: false, error: 'bad_request', message: 'Décris la vidéo que tu veux.' };
  if (!pro) return { ok: false, error: 'pro', message: MSG.pro };
  if (hd) return startKling(userId, prompt, photo);
  if (!videoEnabled()) return { ok: false, error: 'upstream', message: MSG.upstream };

  const left = await useVideoCredit(userId, limit).catch(() => -2);
  if (left === -2) return { ok: false, error: 'upstream', message: MSG.upstream };
  if (left < 0) return { ok: false, error: 'limit', message: Number(limit) === 0 && pro ? MSG.trial : MSG.limit };
  const month = await rpc('sahbi_month', {}).catch(() => null);
  const refund = () => (month ? refundVideoCredit(userId, month).catch(() => {}) : null);

  try {
    const input = {
      prompt,
      duration: Number(env('VIDEO_SECONDS', '8')),
      resolution: env('VIDEO_RESOLUTION', '720p'),
      save_audio: true,
      draft: false,
      disable_safety_filter: false, // il filtro di sicurezza resta SEMPRE attivo
    };
    if (photo) input.image = await uploadPhoto(photo);
    else input.aspect_ratio = env('VIDEO_ASPECT', '9:16'); // verticale, come sul telefono

    const res = await fetch(`${PRUNA()}/predictions`, {
      method: 'POST',
      headers: prunaHeaders({ 'content-type': 'application/json', Model: env('PRUNA_VIDEO_MODEL', 'p-video-2') }),
      body: JSON.stringify({ input }),
    });
    const d = await res.json().catch(() => null);
    if (!res.ok || !(d?.get_url || d?.id)) {
      await refund();
      const blocked = res.status === 422 || !!d?.moderation;
      console.error('Pruna video', res.status, blocked ? 'moderation' : JSON.stringify(d)?.slice(0, 300));
      if (!blocked) {
        const { alert } = await import('./_alert.js');
        const credit = res.status === 402 || /credit|balance|insufficient|payment/i.test(JSON.stringify(d || ''));
        await alert(credit ? 'pruna_credit' : 'video_fail', credit ? 'Le crédit Pruna est épuisé : les vidéos ne marchent plus. Recharge sur dashboard.pruna.ai.' : `La création de vidéo a échoué (${res.status}).`, credit ? 60 : 120);
      }
      return { ok: false, error: blocked ? 'blocked' : 'upstream', message: blocked ? MSG.blocked : MSG.upstream };
    }

    const id = crypto.randomUUID();
    const row = await fetch(`${supabaseUrl()}/rest/v1/images`, {
      method: 'POST',
      headers: serviceHeaders({ 'content-type': 'application/json', prefer: 'return=minimal' }),
      body: JSON.stringify({
        id, user_id: userId, prompt: prompt.slice(0, 1000), path: `${userId}/${id}.mp4`,
        kind: 'video', status: 'pending', job: d.get_url || `${PRUNA()}/predictions/status/${d.id}`, month,
      }),
    });
    if (!row.ok) throw new Error(`images ${row.status}`);
    return { ok: true, id, remaining: left, limit };
  } catch (e) {
    console.error('Video', e.message);
    await refund();
    return { ok: false, error: 'upstream', message: MSG.upstream };
  }
}

// Video HD Kling: si tolgono i gettoni, si avvia il lavoro; se qualcosa va storto i gettoni tornano.
async function startKling(userId, prompt, photo) {
  if (!klingEnabled()) return { ok: false, error: 'upstream', message: 'La vidéo HD arrive très bientôt.' };
  const id = crypto.randomUUID(), cost = COST.kling();
  const left = await spendJetons(userId, cost, 'vidéo HD', `vid_${id}`);
  if (left === -2) return { ok: false, error: 'upstream', message: MSG.upstream };
  if (left < 0) return { ok: false, error: 'jetons', message: NO_JETONS(cost, await getJetons(userId)), need: cost };
  try {
    const kind = photo ? 'image2video' : 'text2video';
    const input = { model_name: env('KLING_MODEL', 'kling-v2-6'), prompt, duration: env('KLING_SECONDS', '5'), mode: env('KLING_MODE', 'std') };
    if (photo) input.image = photo.b64; else input.aspect_ratio = env('VIDEO_ASPECT', '9:16');
    const res = await fetch(`${KLING()}/v1/videos/${kind}`, { method: 'POST', headers: { authorization: klingAuth(), 'content-type': 'application/json' }, body: JSON.stringify(input) });
    const d = await res.json().catch(() => null);
    const task = d?.data?.task_id;
    if (!res.ok || d?.code !== 0 || !task) {
      await klingRefund(userId, id);
      const txt = JSON.stringify(d || '');
      const blocked = /risk|sensitive|safety|moderat/i.test(txt);
      console.error('Kling', res.status, txt.slice(0, 300));
      if (!blocked) {
        const { alert } = await import('./_alert.js');
        const credit = /balance|insufficient|resource pack|quota|arrear/i.test(txt) || res.status === 402;
        await alert(credit ? 'kling_credit' : 'kling_fail', credit ? 'Le crédit Kling est épuisé : les vidéos HD ne marchent plus. Recharge sur kling.ai/dev.' : `La vidéo HD Kling a échoué (${res.status}) : ${String(d?.message || '').slice(0, 120)}`, credit ? 60 : 120);
      }
      return { ok: false, error: blocked ? 'blocked' : 'upstream', message: blocked ? MSG.blocked : MSG.upstream };
    }
    const row = await fetch(`${supabaseUrl()}/rest/v1/images`, {
      method: 'POST',
      headers: serviceHeaders({ 'content-type': 'application/json', prefer: 'return=minimal' }),
      body: JSON.stringify({ id, user_id: userId, prompt: prompt.slice(0, 1000), path: `${userId}/${id}.mp4`, kind: 'video', status: 'pending', job: `kling:${kind}:${task}`, month: null }),
    });
    if (!row.ok) throw new Error(`images ${row.status}`);
    return { ok: true, id, hd: true, jetons: left };
  } catch (e) {
    console.error('Kling video', e.message);
    await klingRefund(userId, id);
    return { ok: false, error: 'upstream', message: MSG.upstream };
  }
}

// A che punto è il video? Se Pruna ha finito, lo salva nella galleria e restituisce il link.
export async function checkVideo(userId, id) {
  if (!isUuid(id)) return { status: 'failed', message: 'Vidéo introuvable.' };
  const q = new URLSearchParams({ id: `eq.${id}`, user_id: `eq.${userId}`, kind: 'eq.video', select: 'path,status,job,month,prompt' });
  const res = await fetch(`${supabaseUrl()}/rest/v1/images?${q}`, { headers: serviceHeaders() });
  const row = res.ok ? (await res.json())[0] : null;
  if (!row) return { status: 'failed', message: 'Vidéo introuvable.' };
  if (row.status === 'done') return { status: 'done', url: await signPath(row.path), prompt: row.prompt };
  if (row.status === 'failed') return { status: 'failed', message: MSG.upstream };

  const isKling = String(row.job || '').startsWith('kling:');
  const fail = async (message) => {
    await updateRow(userId, id, { status: 'failed' });
    if (isKling) await klingRefund(userId, id);
    else if (row.month) await refundVideoCredit(userId, row.month).catch(() => {});
    return { status: 'failed', message };
  };
  if (isKling) {
    const [, kind, task] = row.job.split(':');
    let d;
    try {
      const r = await fetch(`${KLING()}/v1/videos/${kind}/${encodeURIComponent(task)}`, { headers: { authorization: klingAuth() } });
      d = await r.json().catch(() => null);
      if (!r.ok) return { status: 'pending' };
    } catch { return { status: 'pending' }; }
    const ks = d?.data?.task_status;
    if (ks === 'failed') return fail(/risk|sensitive|safety/i.test(String(d?.data?.task_status_msg || '')) ? MSG.blocked : MSG.upstream);
    if (ks !== 'succeed') return { status: 'pending' };
    const src = d?.data?.task_result?.videos?.[0]?.url;
    if (typeof src !== 'string') return fail(MSG.upstream);
    return saveVideo(userId, id, row, src, {});
  }
  let st;
  try {
    const r = await fetch(row.job, { headers: prunaHeaders() });
    st = await r.json().catch(() => null);
    if (!r.ok && !st?.status) return { status: 'pending' };
  } catch { return { status: 'pending' }; }

  if (st?.status === 'failed' || st?.status === 'canceled') return fail(st?.moderation ? MSG.blocked : MSG.upstream);
  if (st?.status !== 'succeeded') return { status: 'pending' };
  const src = st.generation_url || (Array.isArray(st.output) ? st.output[0] : st.output);
  if (typeof src !== 'string') return fail(MSG.upstream);

  return saveVideo(userId, id, row, src, prunaHeaders());
}

// Copia il video nella cartella privata di Sahbi (i link di Pruna e Kling non durano per sempre).
async function saveVideo(userId, id, row, src, headers) {
  const file = await fetch(src, { headers });
  if (!file.ok) return { status: 'pending' };
  const body = Buffer.from(await file.arrayBuffer());
  const up = await fetch(`${supabaseUrl()}/storage/v1/object/${BUCKET}/${row.path}`, {
    method: 'POST',
    headers: serviceHeaders({ 'content-type': 'video/mp4', 'x-upsert': 'true' }),
    body,
  });
  if (!up.ok) { console.error('Video storage', up.status); return { status: 'pending' }; }
  await updateRow(userId, id, { status: 'done' });
  return { status: 'done', url: await signPath(row.path), prompt: row.prompt };
}
