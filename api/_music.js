// 🎵 Musica con ACE-Step (via deAPI): l'utente descrive la canzone, Sahbi scrive testo e stile,
// deAPI crea il brano (mp3), Sahbi lo copia nella galleria privata. Chiave solo su Vercel: DEAPI_API_KEY.
import crypto from 'node:crypto';
import { env, rpc, supabaseUrl, serviceHeaders, signPath, BUCKET } from './_lib.js';

const API = 'https://api.deapi.ai/api/v2';
export const musicOn = () => !!env('DEAPI_API_KEY', '');

export const MUSIC_TOOL = {
  type: 'function',
  function: {
    name: 'create_music',
    description: "Crée une chanson ou une musique (mp3) quand l'utilisateur demande une chanson, une musique, un jingle, un rap, une berceuse… Appelle-le dès que l'idée est claire, sans demander de confirmation.",
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: "Titre court dans la langue de l'utilisateur." },
        caption: { type: 'string', description: "Style EN ANGLAIS, 5-12 mots-clés séparés par des virgules : genre, sous-genre, ambiance, 2-3 instruments, type de voix, production, BPM. Ex. 'raï, north african pop, festive, mandole, darbuka, synth, male vocals, 110 bpm'." },
        lyrics: { type: 'string', description: "Paroles avec des sections [intro] [verse] [chorus] [bridge] [outro], lignes courtes (4-8 syllabes), dans la langue demandée. '[Instrumental]' pour une musique sans paroles. Jamais de paroles de chansons existantes." },
        duration: { type: 'integer', description: 'Durée en secondes, 30 à 180 (90 par défaut).' },
        bpm: { type: 'integer', description: 'Tempo 60-180.' },
        vocal_language: { type: 'string', description: "Langue du chant : 'ar', 'fr', 'en', 'es', 'it'…" },
      },
      required: ['title', 'caption', 'lyrics'],
    },
  },
};

const clip = (v, n) => String(v || '').trim().slice(0, n);
export function musicArgs(a = {}) {
  const lyrics = clip(a.lyrics, 3000) || '[Instrumental]';
  return {
    title: clip(a.title, 60) || 'Sahbi',
    caption: clip(a.caption, 400) || 'pop, uplifting, piano, guitar, warm vocals',
    lyrics,
    duration: Math.max(30, Math.min(180, Math.round(Number(a.duration) || 90))),
    bpm: Number(a.bpm) >= 30 && Number(a.bpm) <= 300 ? Math.round(Number(a.bpm)) : null,
    vocal_language: /\[instrumental\]/i.test(lyrics) ? null : clip(a.vocal_language, 20) || null,
  };
}

const H = () => ({ authorization: `Bearer ${env('DEAPI_API_KEY', '')}`, accept: 'application/json' });
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));

// Crea il brano; onWait() viene chiamato durante l'attesa (per tenere viva la connessione).
export async function makeMusic(userId, raw, { limit, onWait = () => {}, deadline = Date.now() + 230000, jetons = false } = {}) {
  if (!musicOn()) return { ok: false, error: 'off', message: 'La musique arrive bientôt sur Sahbi.' };
  const a = musicArgs(raw);
  let left = await rpc('use_music_credit', { p_user: userId, p_limit: limit }).catch(() => -2);
  if (left === -2) return { ok: false, error: 'setup', message: 'La musique n’est pas encore activée.' };
  // ⚡ Brani del mese finiti: con i gettoni (versione di prova) un brano costa COST.music() gettoni.
  let paidRef = null;
  if (left < 0 && jetons && limit > 0) {
    const { COST, spendJetons, getJetons, NO_JETONS } = await import('./_jetons.js');
    paidRef = `mus_${crypto.randomUUID()}`;
    const j = await spendJetons(userId, COST.music(), 'musique', paidRef);
    if (j < 0) return { ok: false, error: j === -2 ? 'limit' : 'jetons', message: j === -2 ? 'Tu as utilisé toutes tes musiques de ce mois.' : NO_JETONS(COST.music(), await getJetons(userId)) };
    left = 0;
  } else if (left < 0) return { ok: false, error: 'limit', message: 'Tu as utilisé toutes tes musiques de ce mois.' };
  const refund = paidRef
    ? async () => { const { COST, addJetons } = await import('./_jetons.js'); await addJetons(userId, COST.music(), 'remboursement musique', `refund_${paidRef}`).catch(() => {}); }
    : () => rpc('refund_music_credit', { p_user: userId }).catch(() => {});
  try {
    const fd = new FormData();
    const model = env('DEAPI_MUSIC_MODEL', 'AceStep_1_5_XL_Turbo_INT8');
    const turbo = /turbo/i.test(model);
    fd.append('model', model);
    fd.append('caption', a.caption);
    fd.append('lyrics', a.lyrics);
    fd.append('duration', String(a.duration));
    fd.append('inference_steps', env('DEAPI_MUSIC_STEPS', turbo ? '8' : '40'));
    fd.append('guidance_scale', env('DEAPI_MUSIC_GUIDANCE', turbo ? '1' : '5'));
    fd.append('seed', '-1');
    fd.append('format', 'mp3');
    if (a.bpm) fd.append('bpm', String(a.bpm));
    if (a.vocal_language) fd.append('vocal_language', a.vocal_language);
    const r = await fetch(`${API}/audio/music`, { method: 'POST', headers: H(), body: fd });
    const d = await r.json().catch(() => ({}));
    const job = d?.data?.request_id;
    if (!r.ok || !job) {
      console.error('deAPI music', r.status, JSON.stringify(d).slice(0, 300));
      await refund();
      const { alert } = await import('./_alert.js');
      if ([401, 402, 403].includes(r.status) || /balance/i.test(JSON.stringify(d))) await alert('music_credit', `Musique : deAPI refuse (${r.status}). Vérifie le crédit sur https://app.deapi.ai/dashboard`, 360).catch(() => {});
      return { ok: false, error: 'upstream', message: 'Impossible de créer la musique maintenant. Réessaie plus tard.' };
    }
    // Attesa del brano (di solito meno di un minuto).
    let st = null;
    while (Date.now() < deadline) {
      await sleep(3000); onWait();
      const q = await fetch(`${API}/jobs/${encodeURIComponent(job)}`, { headers: H() }).catch(() => null);
      st = (await q?.json().catch(() => null))?.data;
      if (st?.status === 'done' || st?.status === 'error') break;
    }
    if (st?.status !== 'done' || !st.result_url) {
      console.error('deAPI music job', job, st?.status, st?.error_code, st?.error_reason);
      await refund();
      return { ok: false, error: 'upstream', message: st?.status === 'error' ? 'La musique n’a pas pu être créée. Réessaie avec une autre idée.' : 'La musique prend trop de temps. Réessaie dans un moment.' };
    }
    // Copia nella galleria privata (i link di deAPI non durano per sempre).
    const file = await fetch(st.result_url);
    if (!file.ok) { await refund(); return { ok: false, error: 'upstream', message: 'Impossible de récupérer la musique.' }; }
    const id = crypto.randomUUID(), path = `${userId}/${id}.mp3`;
    const up = await fetch(`${supabaseUrl()}/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: serviceHeaders({ 'content-type': 'audio/mpeg', 'x-upsert': 'false' }), body: Buffer.from(await file.arrayBuffer()) });
    if (!up.ok) { console.error('music storage', up.status); await refund(); return { ok: false, error: 'setup', message: 'La musique n’est pas encore activée.' }; }
    await fetch(`${supabaseUrl()}/rest/v1/images`, { method: 'POST', headers: serviceHeaders({ 'content-type': 'application/json', prefer: 'return=minimal' }), body: JSON.stringify({ id, user_id: userId, prompt: `${a.title} — ${a.caption}`.slice(0, 1000), path, kind: 'music', status: 'done' }) }).catch(() => {});
    const url = await signPath(path, 3600 * 24).catch(() => st.result_url);
    return { ok: true, id, url, title: a.title, lyrics: a.lyrics, caption: a.caption, remaining: left, limit };
  } catch (e) {
    console.error('music', e?.message);
    await refund();
    return { ok: false, error: 'upstream', message: 'Impossible de créer la musique maintenant.' };
  }
}

// Prova senza costi: chiede a deAPI il PREZZO di un brano (verifica chiave, modello e campi). Usata dal controllo completo.
export async function musicProbe(submit = false) {
  if (submit) return musicSubmitProbe();
  if (!musicOn()) return { ok: null };
  const model = env('DEAPI_MUSIC_MODEL', 'AceStep_1_5_XL_Turbo_INT8');
  const turbo = /turbo/i.test(model);
  const r = await fetch(`${API}/audio/music/price`, { method: 'POST', headers: { ...H(), 'content-type': 'application/json' }, body: JSON.stringify({ model, duration: 90, inference_steps: turbo ? 8 : 40, guidance_scale: turbo ? 1 : 5, caption: 'pop, piano', lyrics: '[Instrumental]' }) }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
  const t = await r.text().catch(() => '');
  return { ok: r.ok, status: r.status, detail: t.slice(0, 300) };
}

// Prova vera (brano di 10 s, costo minimo), al massimo una ogni 10 minuti: mostra l'errore esatto di deAPI.
async function musicSubmitProbe() {
  if (!musicOn()) return { ok: null };
  try { const go = await rpc('admin_alert', { p_kind: 'music_probe', p_message: 'prova musica', p_every_minutes: 10 }); if (go === false) return { ok: null, detail: 'attendre 10 minutes' }; } catch { /* db */ }
  const model = env('DEAPI_MUSIC_MODEL', 'AceStep_1_5_XL_Turbo_INT8'); const turbo = /turbo/i.test(model);
  const fd = new FormData();
  for (const [k, v] of Object.entries({ model, caption: 'pop, piano, calm', lyrics: '[Instrumental]', duration: '10', inference_steps: turbo ? '8' : '40', guidance_scale: turbo ? '1' : '5', seed: '-1', format: 'mp3' })) fd.append(k, v);
  const r = await fetch(`${API}/audio/music`, { method: 'POST', headers: H(), body: fd }).catch((e) => ({ ok: false, status: 0, text: async () => String(e) }));
  return { ok: r.ok, status: r.status, detail: (await r.text().catch(() => '')).slice(0, 400) };
}
