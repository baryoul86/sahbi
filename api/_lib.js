// Funzioni condivise dal server. I file che iniziano con "_" non diventano pagine su Vercel.

// Modelli di testo spenti da OpenAI (gpt-5 e gpt-5-mini l'11 dicembre 2026): anche se il vecchio nome
// è ancora su Vercel o nel codice, si usa il sostituto consigliato da OpenAI.
const RETIRED_TEXT = { 'gpt-5-mini': 'gpt-6.1-terra', 'gpt-5-mini-2025-08-07': 'gpt-6.1-terra', 'gpt-5': 'gpt-6.1-sol', 'gpt-5-2025-08-07': 'gpt-6.1-sol' };
export const env = (name, fallback) => {
  const raw = process.env[name];
  let v = raw === undefined || raw === '' ? fallback : raw;
  // Chiavi incollate dal telefono: spazi, a capo, virgolette o "NOME=" davanti fanno rifiutare la chiave (errore 401).
  if (typeof v === 'string' && /(_KEY|_SECRET|_TOKEN)$/.test(name)) { const q = /^["'`]+|["'`]+$/g; v = v.trim().replace(q, '').trim().replace(new RegExp(`^${name}\\s*=\\s*`), '').replace(q, '').replace(/\s+/g, ''); }
  return /MODEL/.test(name) && typeof v === 'string' && RETIRED_TEXT[v.trim()] ? RETIRED_TEXT[v.trim()] : v;
};

export function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

export function fail(code, status, message) {
  return json({ error: code, message }, status);
}

export function supabaseUrl() {
  const url = env('SUPABASE_URL');
  if (!url) throw new Error('SUPABASE_URL mancante');
  return url.replace(/\/$/, '');
}

// Verifica il token dell'utente con Supabase e restituisce { id, email }, oppure null.
export async function getUser(request) {
  const auth = request.headers.get('authorization') || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  if (!token) return null;
  const res = await fetch(`${supabaseUrl()}/auth/v1/user`, {
    headers: { apikey: env('SUPABASE_ANON_KEY', ''), authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const user = await res.json();
  // Solo utenti registrati con e-mail: gli account anonimi non possono usare l'app.
  if (user?.is_anonymous || typeof user?.id !== 'string') return null;
  return { id: user.id, email: user.email || '' };
}

export async function getUserId(request) {
  return (await getUser(request))?.id || null;
}

// Intestazioni con la chiave segreta del server.
// Le chiavi nuove (sb_secret_...) vanno solo in "apikey"; quelle vecchie (JWT) anche come Bearer.
export function serviceHeaders(extra = {}) {
  const key = env('SUPABASE_SERVICE_ROLE_KEY');
  if (!key) throw new Error('SUPABASE_SERVICE_ROLE_KEY mancante');
  return { apikey: key, ...(key.startsWith('eyJ') ? { authorization: `Bearer ${key}` } : {}), ...extra };
}

export async function rpc(fn, args) {
  const res = await fetch(`${supabaseUrl()}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: serviceHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify(args),
  });
  if (!res.ok) throw new Error(`Supabase ${fn}: ${res.status}`);
  return res.json();
}

// Consuma un credito del giorno. Restituisce quanti ne restano, oppure -1 se il limite è raggiunto.
export const useCredit = (userId, kind, limit) =>
  rpc('use_credit', { p_user: userId, p_kind: kind, p_limit: limit });

// Restituisce un credito (per esempio se OpenAI ha dato errore).
export const refundCredit = (userId, kind) =>
  rpc('refund_credit', { p_user: userId, p_kind: kind });

// Messaggi della chat "sito internet" per gli utenti gratuiti: contatore a parte (tipo 'site').
// Se il database non conosce ancora il tipo 'site' (manca 007_site.sql) si usa 'tts', che i gratuiti non usano mai (limite 0).
export async function useSiteCredit(userId, limit, pro = false, chatLimit = 0) {
  // Senza 007_site.sql: i gratuiti usano 'tts' (che non hanno), i Pro il normale credito chat.
  try { return await useCredit(userId, 'site', limit); } catch { return pro ? useCredit(userId, 'chat', chatLimit) : useCredit(userId, 'tts', limit); }
}
export async function refundSiteCredit(userId) {
  try { await refundCredit(userId, 'site'); } catch { try { await refundCredit(userId, 'tts'); } catch { /* niente */ } }
}

// ⚡ Energia dei siti (Pro): nessun numero di messaggi, ma un "serbatoio" giornaliero misurato in migliaia di
// caratteri scritti da Sahbi nella chat dei siti (≈ costo OpenAI). Si ricarica ogni giorno alle 8 (ora di Parigi/Algeri).
export const SITE_ENERGY = () => Number(env('SITE_ENERGY_DAILY', '150')); // ≈ 12-15 siti completi al giorno
export function energyDay(now = new Date()) {
  const t = new Date(now.getTime() - 8 * 3600e3); // prima delle 8 conta ancora il giorno prima
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris', year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
}
export async function getEnergy(userId) {
  try {
    const r = await fetch(`${supabaseUrl()}/rest/v1/usage?user_id=eq.${userId}&day=eq.${energyDay()}&kind=eq.site&select=count`, { headers: serviceHeaders() });
    const rows = r.ok ? await r.json() : [];
    return Number(rows?.[0]?.count || 0);
  } catch { return 0; }
}
export async function addEnergy(userId, units) {
  if (!(units > 0)) return null;
  try {
    const used = (await getEnergy(userId)) + Math.ceil(units);
    await fetch(`${supabaseUrl()}/rest/v1/usage?on_conflict=user_id,day,kind`, {
      method: 'POST', headers: serviceHeaders({ 'content-type': 'application/json', prefer: 'resolution=merge-duplicates,return=minimal' }),
      body: JSON.stringify({ user_id: userId, day: energyDay(), kind: 'site', count: used }),
    });
    return used;
  } catch { return null; }
}

export const remainingCredit = (userId, kind, limit) =>
  rpc('remaining_credit', { p_user: userId, p_kind: kind, p_limit: limit });

// Limiti giornalieri: diversi per Gratis e Pro (modificabili dalle variabili di Vercel).
// Prova gratuita (3 giorni): un Pro "leggero", così la prova costa poco (niente video, meno immagini).
const TRIAL_LIMITS = () => ({
  chat: Number(env('TRIAL_CHAT_DAILY_LIMIT', '60')),
  image: Number(env('TRIAL_IMAGE_DAILY_LIMIT', '3')),
  voice: Number(env('TRIAL_VOICE_DAILY_LIMIT', '60')),
  tts: Number(env('TRIAL_TTS_DAILY_LIMIT', '60')),
  video: 0,
  site: Number(env('TRIAL_SITE_DAILY_LIMIT', '20')),
  music: Number(env('TRIAL_MUSIC_MONTHLY_LIMIT', '1')),
});
export const TRIAL_DAYS = () => Number(env('TRIAL_DAYS', '3'));
export const limits = (pro = false, trial = false) => (pro && trial ? TRIAL_LIMITS() : pro
  ? {
      chat: Number(env('PRO_CHAT_DAILY_LIMIT', '150')),
      image: Number(env('PRO_IMAGE_DAILY_LIMIT', '8')),
      voice: Number(env('PRO_VOICE_DAILY_LIMIT', '100')),
      tts: Number(env('PRO_TTS_DAILY_LIMIT', '100')),
      video: Number(env('PRO_VIDEO_MONTHLY_LIMIT', '3')), // video al MESE (creati con l'IA + caricati nei siti)
      site: Number(env('PRO_SITE_DAILY_LIMIT', '40')), // messaggi al giorno nella chat dei siti (scrivono molto codice)
      music: Number(env('PRO_MUSIC_MONTHLY_LIMIT', '10')), // brani al MESE
    }
  : {
      chat: Number(env('FREE_CHAT_DAILY_LIMIT', '15')),
      image: Number(env('FREE_IMAGE_DAILY_LIMIT', '1')),
      voice: Number(env('FREE_VOICE_DAILY_LIMIT', '20')),
      tts: Number(env('FREE_TTS_DAILY_LIMIT', '0')),
      video: Number(env('FREE_VIDEO_MONTHLY_LIMIT', '0')),
      site: Number(env('FREE_SITE_DAILY_LIMIT', '5')), // messaggi al giorno nella chat "Créer un site internet"
      music: Number(env('FREE_MUSIC_MONTHLY_LIMIT', '0')),
    });

// Profilo dell'utente (creato se manca) con il campo "pro" già calcolato.
export async function getProfile(userId) {
  let p;
  try { p = await rpc('get_profile', { p_user: userId }); } catch (e) {
    // Database non ancora aggiornato (002_pro.sql): l'app continua a funzionare in modalità gratuita.
    console.error('Profilo non disponibile', e.message);
    p = { pro_until: null, referral_code: null, referred_by: null, referrals: 0, stripe_customer_id: null };
  }
  const pro = !!p?.pro_until && new Date(p.pro_until) > new Date();
  const trial = pro && !!p?.trial_until && new Date(p.trial_until) > new Date();
  // Prova possibile solo per chi non è mai stato Pro e non l'ha già usata.
  const trialEligible = !pro && !p?.trial_used && !p?.pro_until;
  return { ...p, pro, trial, trialEligible };
}

export async function getPlan(userId) {
  const profile = await getProfile(userId);
  return { profile, pro: profile.pro, trial: profile.trial, limits: limits(profile.pro, profile.trial) };
}

export function openaiHeaders(extra = {}) {
  const key = env('OPENAI_API_KEY');
  if (!key) throw new Error('OPENAI_API_KEY mancante');
  return { authorization: `Bearer ${key}`, ...extra };
}

export const OPENAI = env('OPENAI_BASE_URL', 'https://api.openai.com/v1').replace(/\/$/, '');

// Crea un'immagine con OpenAI, usando un credito del giorno (restituito se qualcosa va storto).
// Una foto inviata dall'utente: "data:image/jpeg;base64,..." (massimo ~4 MB).
export function parsePhoto(value) {
  if (typeof value !== 'string') return null;
  const m = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=]+)$/.exec(value);
  if (!m || m[2].length > 5_600_000) return null;
  return { mime: m[1], b64: m[2], dataUrl: value };
}

// "Regista" delle immagini: un modello più bravo (gpt-5-mini) rilegge la richiesta dell'utente e scrive
// la descrizione esatta per il disegnatore, scegliendo anche il formato (quadrato, verticale, orizzontale).
const SIZES = { square: '1024x1024', portrait: '1024x1536', landscape: '1536x1024' };
async function directImage(draft, userText, history, edit) {
  if (env('IMAGE_DIRECTOR', 'true') === 'false' || !userText) return null;
  const model = env('OPENAI_PROMPT_MODEL', 'gpt-5-mini');
  const sys = `You write prompts for an image generator. Read the user's request (it can be in Darija written in Latin letters or Arabic script, Egyptian, Gulf Arabic, standard Arabic, French or English) and produce ONE precise English prompt.
Rules:
- Keep EVERY detail the user asked for: subjects, how many, who, age, clothes, colors, actions, objects, place, time of day, weather, mood, style, camera angle. Nothing important may be lost or changed.
- Do not add subjects, people, animals, objects, text or ideas the user did not ask for. Only add neutral details needed for a good picture (composition, lighting, background coherent with the request).
- If the user wants written text in the image, copy it EXACTLY inside double quotes and say where it goes.
- Style: use the style requested; if none, choose the most natural one (photo-realistic for real scenes, illustration for cards/stickers).
- ${edit ? 'This edits the user\'s photo. Apply ONLY what the user asks (a style, removing or changing the background, adding or removing an object, changing a color, an expression...). Everything else must stay EXACTLY the same: framing and crop, camera angle, pose and body position (head tilt, arms, hands, legs), proportions, facial features, hairstyle, expression, clothing, colors, and background elements in the same places (unless the background is what must change). For a style change start with: "Redraw this exact photo in ... style, same pose, same framing".' : 'If the request changes a previous image (see "[Image créée : ...]" in the history), start from that description and change ONLY what is asked.'}
- Darija hints: tswira = picture, dar = house, khobz = bread, 9at/qat = cat, kelb = dog, bhar = sea, tomobil = car, bent = girl, weld = boy, chibani = old man, 3ers = wedding, 3id = Eid, zwin = beautiful, kbir = big, sghir = small.
- Format: "portrait" for phone wallpapers, stories, posters, full-body people; "landscape" for banners, panoramas, YouTube thumbnails, wide scenes; otherwise "square".
- Never include sexual content, explicit violence, real famous people or trademarked characters.
- "transparent": true ONLY if the user asks to remove the background, for a transparent background, a cut-out, ANY sticker, or a logo/PNG without background (e.g. "togli lo sfondo", "sans fond", "fond transparent", "remove background", "بدون خلفية", "حيد الخلفية"). Then describe the subject alone, isolated, with nothing behind it.
Answer only with JSON: {"prompt": "...", "format": "square|portrait|landscape", "transparent": false}`;
  const user = `Conversation (most recent last):\n${history || '(none)'}\n\nUser's request now: ${userText}\n\nDraft prompt from the assistant (may be incomplete or wrong): ${draft}`;
  const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const r = await fetch(`${OPENAI}/chat/completions`, {
      method: 'POST', signal: ctrl.signal,
      headers: openaiHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ model, messages: [{ role: 'system', content: sys }, { role: 'user', content: user.slice(0, 6000) }], response_format: { type: 'json_object' }, ...(model.startsWith('gpt-5') ? { reasoning_effort: 'low' } : {}) }),
    });
    if (!r.ok) return null;
    const out = JSON.parse((await r.json())?.choices?.[0]?.message?.content || '{}');
    const prompt = String(out.prompt || '').trim();
    return prompt.length > 10 ? { prompt: prompt.slice(0, 3000), size: SIZES[out.format] || null, transparent: out.transparent === true } : null;
  } catch { return null; } finally { clearTimeout(t); }
}

// Proporzioni di una foto JPEG/PNG (per creare il risultato nello stesso formato verticale/orizzontale).
function photoSize(photo) {
  try {
    const b = Buffer.from(photo.b64, 'base64');
    let w = 0, h = 0;
    if (b[0] === 0x89 && b[1] === 0x50) { w = b.readUInt32BE(16); h = b.readUInt32BE(20); }
    else for (let i = 2; i < b.length - 9;) {
      if (b[i] !== 0xFF) { i++; continue; }
      const m = b[i + 1];
      if (m >= 0xC0 && m <= 0xCF && ![0xC4, 0xC8, 0xCC].includes(m)) { h = b.readUInt16BE(i + 5); w = b.readUInt16BE(i + 7); break; }
      i += 2 + b.readUInt16BE(i + 2);
    }
    if (!w || !h) return null;
    const r = h / w;
    return r > 1.2 ? '1024x1536' : r < 0.83 ? '1536x1024' : '1024x1024';
  } catch { return null; }
}

// 🖼️ Modelli d'immagine spenti da OpenAI (gpt-image-1-mini e gpt-image-1.5 dal 1° dicembre 2026, gpt-image-1 da ottobre):
// anche se su Vercel è rimasto il vecchio nome, si usa il sostituto consigliato. gpt-image-2 si spegne il 10/02/2027.
const RETIRED_IMAGE = /^(gpt-image-1(-mini|\.5)?|chatgpt-image-latest|dall-e-[23]|gpt-image-2(-2026-04-21)?)$/i;
export const imageModel = (name) => (!name || RETIRED_IMAGE.test(String(name).trim()) ? 'gpt-image-2.6-flare' : String(name).trim());

export async function generateImage(userId, rawPrompt, { limit, photo = null, userText = '', history = '', raw = false, size: wantSize = null } = {}) {
  const base = String(rawPrompt || '').trim().slice(0, raw ? 4000 : 2000);
  if (!base) return { ok: false, error: 'bad_request', status: 400, message: "Décris l'image que tu veux." };
  // raw: il prompt è già pronto (es. tavola di fumetto): niente riscrittura.
  const directed = raw ? null : await directImage(base, userText, history, !!photo);
  const words = raw ? '' : String(userText).length >= 8 ? `\n\nThe user's original request, in their own words (it may be in Darija, Arabic or French). Follow it exactly and do not add anything it does not ask for: "${String(userText).replace(/"/g, "'")}"` : '';
  const prompt = (directed?.prompt || base) + words;
  const left = await useCredit(userId, 'image', limit ?? limits(false).image);
  if (left < 0) return { ok: false, error: 'limit', status: 429, message: "Tu as utilisé tes images d'aujourd'hui." };

  const model = imageModel(env('OPENAI_IMAGE_MODEL', 'gpt-image-2.6-flare'));
  const size = wantSize || (photo && photoSize(photo)) || directed?.size || env('OPENAI_IMAGE_SIZE', '1024x1024');
  const quality = env('OPENAI_IMAGE_QUALITY', 'low'); // con 2.6 Flare "low" è già migliore del vecchio "medium" e costa meno
  // Sfondo trasparente (richiesto dall'utente): PNG invece di JPEG.
  const clear = directed?.transparent === true || /(sans fond|fond transparent|transparent background|remove (the )?background|senza sfondo|togli (lo )?sfondo|rimuovi (lo )?sfondo|sfondo trasparente|بدون خلفية|حيد الخلفية|احذف الخلفية)/i.test(String(userText));
  let fmt = clear ? 'png' : 'jpeg';
  let upstream, safe = false;
  const t0 = Date.now();
  // 🔁 Se OpenAI rifiuta un parametro (400 invalid_value / unknown_parameter: un modello o un valore cambiato),
  // si riprova una volta con i soli parametri essenziali, così l'utente riceve comunque la sua immagine.
  for (let attempt = 0; attempt < 2; attempt++) {
  if (photo) {
    // Trasforma la foto dell'utente (stile cartone, anime, ecc.).
    const form = new FormData();
    const ext = photo.mime.split('/')[1];
    form.append('image', new Blob([Buffer.from(photo.b64, 'base64')], { type: photo.mime }), `photo.${ext}`);
    form.append('model', imageModel(env('OPENAI_IMAGE_EDIT_MODEL', model)));
    if (env('OPENAI_IMAGE_EDIT_FIDELITY')) form.append('input_fidelity', env('OPENAI_IMAGE_EDIT_FIDELITY'));
    form.append('prompt', `${prompt}\n\nApply ONLY the requested change. Everything the request does not ask to change must stay exactly as in the input photo: same people, face, expression, pose, hands, framing, camera angle, proportions, clothes, colors and background.`);
    form.append('size', safe ? '1024x1024' : size);
    if (!safe) { form.append('quality', quality); form.append('output_format', fmt); if (clear) form.append('background', 'transparent'); }
    upstream = await fetch(`${OPENAI}/images/edits`, { method: 'POST', headers: openaiHeaders(), body: form, signal: AbortSignal.timeout(attempt ? 220000 : 250000) }).catch((e) => ({ failed: e }));
  } else {
    upstream = await fetch(`${OPENAI}/images/generations`, {
      method: 'POST', signal: AbortSignal.timeout(attempt ? 220000 : 250000),
      headers: openaiHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify(safe ? { model, prompt, size: '1024x1024', n: 1 } : { model, prompt, size, quality, output_format: fmt, n: 1, ...(clear ? { background: 'transparent' } : {}) }),
    }).catch((e) => ({ failed: e }));
  }
  // 🔁 Errore rapido (rete, 429, 5xx): si riprova una volta da solo, se c'è ancora tempo.
  if (attempt === 0 && Date.now() - t0 < 30000 && (upstream.failed ? !['TimeoutError', 'AbortError'].includes(upstream.failed?.name) : (upstream.status === 429 || upstream.status >= 500))) {
    console.error('Immagine: riprovo', upstream.status || upstream.failed?.message); await new Promise((r) => setTimeout(r, 2000)); continue;
  }
  if (attempt === 0 && !upstream.failed && upstream.status === 400) {
    const peek = await upstream.clone().json().catch(() => null);
    const code = peek?.error?.code || '';
    if (/invalid_value|unknown_parameter|unsupported/.test(code) || /parameter|value/i.test(peek?.error?.message || '') && code !== 'moderation_blocked') {
      console.error('Immagine: parametro rifiutato, riprovo semplice', code, peek?.error?.param, String(peek?.error?.message || '').slice(0, 200));
      const { alert } = await import('./_alert.js');
      await alert('image_param', `OpenAI rifiuta un parametro dell'immagine (${code} ${peek?.error?.param || ''}) : ${String(peek?.error?.message || '').slice(0, 160)}`, 120).catch(() => {});
      safe = true; fmt = 'png'; continue;
    }
  }
  break;
  }
  if (upstream.failed) {
    // Nessuna risposta da OpenAI: troppo lento (timeout) oppure errore di rete. Si avvisa l'amministratore con il motivo.
    await refundCredit(userId, 'image').catch(() => {});
    const slow = upstream.failed?.name === 'TimeoutError' || upstream.failed?.name === 'AbortError';
    const { alert } = await import('./_alert.js');
    await alert('image_fail', `${photo ? 'Transformation de photo' : 'Création d’image'} sans réponse d’OpenAI (${slow ? 'plus de 4 minutes' : `réseau : ${upstream.failed?.message || '?'}`}) – modèle ${photo ? env('OPENAI_IMAGE_EDIT_MODEL', model) : model}.`, 60);
    return { ok: false, error: 'upstream', status: 504, message: slow ? "La création a pris trop de temps. Réessaie : ça marche souvent au deuxième essai." : "Impossible de créer l'image maintenant. Réessaie dans un instant." };
  }
  const data = await upstream.json().catch(() => null);
  const b64 = data?.data?.[0]?.b64_json;
  if (!upstream.ok || !b64) {
    await refundCredit(userId, 'image').catch(() => {});
    console.error('OpenAI image error', upstream.status, data?.error?.code, data?.error?.param, String(data?.error?.message || '').slice(0, 200));
    // Un avviso per OGNI tipo di errore (stato/codice/parametro): il dettaglio non resta nascosto dietro un avviso più vecchio.
    { const { alert } = await import('./_alert.js'); const k = `img_${upstream.status}_${data?.error?.code || 'x'}_${data?.error?.param || 'x'}`.replace(/[^a-z0-9_]/gi, '').slice(0, 60);
      await alert(k, `Image OpenAI ${upstream.status} ${data?.error?.code || ''} param=${data?.error?.param || ''} modèle=${model} : ${String(data?.error?.message || '').slice(0, 220)}`, 30).catch(() => {}); }
    if (data?.error?.code !== 'moderation_blocked') {
      const { openaiAlert, alert } = await import('./_alert.js');
      await (openaiAlert(upstream.status, JSON.stringify(data?.error || {})) || alert('image_fail', `La création d'image a échoué (${upstream.status} ${data?.error?.code || ''} ${data?.error?.param || ''}) : ${String(data?.error?.message || '').slice(0, 160)}`, 120));
    }
    return data?.error?.code === 'moderation_blocked'
      ? { ok: false, error: 'blocked', status: 400, message: "Je ne peux pas créer cette image. Essaie une autre description." }
      : { ok: false, error: 'upstream', status: 502, message: "Impossible de créer l'image maintenant. Réessaie dans un instant." };
  }
  const id = await saveImage(userId, b64, directed?.prompt || base, fmt).catch((e) => { console.error('Salvataggio immagine', e.message); return null; });
  return { ok: true, id, image: `data:image/${fmt};base64,${b64}`, remaining: left, limit };
}

// ---------- Galleria: immagini salvate in Supabase Storage (cartella privata "images") ----------

const BUCKET = 'images';
const isUuid = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);

async function saveImage(userId, b64, prompt, fmt = 'jpeg') {
  const id = crypto.randomUUID();
  const path = `${userId}/${id}.${fmt === 'png' ? 'png' : 'jpg'}`;
  const up = await fetch(`${supabaseUrl()}/storage/v1/object/${BUCKET}/${path}`, {
    method: 'POST',
    headers: serviceHeaders({ 'content-type': `image/${fmt}`, 'x-upsert': 'false' }),
    body: Buffer.from(b64, 'base64'),
  });
  if (!up.ok) throw new Error(`storage ${up.status}`);
  const row = await fetch(`${supabaseUrl()}/rest/v1/images`, {
    method: 'POST',
    headers: serviceHeaders({ 'content-type': 'application/json', prefer: 'return=minimal' }),
    body: JSON.stringify({ id, user_id: userId, prompt: prompt.slice(0, 1000), path }),
  });
  if (!row.ok) throw new Error(`images ${row.status}`);
  return id;
}

// Le ultime immagini dell'utente, con un link temporaneo (1 ora) per vederle.
export async function listImages(userId, limit = 60) {
  const query = (select, extra = {}) => new URLSearchParams({ user_id: `eq.${userId}`, select, order: 'created_at.desc', limit: String(limit), ...extra });
  // Con 003_video.sql ci sono anche i video (solo quelli finiti); senza, solo le immagini.
  let res = await fetch(`${supabaseUrl()}/rest/v1/images?${query('id,prompt,path,created_at,kind', { status: 'eq.done' })}`, { headers: serviceHeaders() });
  if (res.status === 400) res = await fetch(`${supabaseUrl()}/rest/v1/images?${query('id,prompt,path,created_at')}`, { headers: serviceHeaders() });
  if (!res.ok) throw new Error(`images ${res.status}`);
  const rows = await res.json();
  if (!rows.length) return [];
  const sign = await fetch(`${supabaseUrl()}/storage/v1/object/sign/${BUCKET}`, {
    method: 'POST',
    headers: serviceHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({ expiresIn: 3600, paths: rows.map((r) => r.path) }),
  });
  if (!sign.ok) throw new Error(`sign ${sign.status}`);
  const urls = new Map((await sign.json()).filter((x) => x.signedURL).map((x) => [x.path, `${supabaseUrl()}/storage/v1${x.signedURL}`]));
  return rows.filter((r) => urls.has(r.path)).map((r) => ({ id: r.id, prompt: r.prompt, created: r.created_at, kind: r.kind || 'image', url: urls.get(r.path) }));
}

// Link temporaneo (1 ora) per un solo file della cartella privata.
export async function signPath(path, expiresIn = 3600) {
  const res = await fetch(`${supabaseUrl()}/storage/v1/object/sign/${BUCKET}/${path}`, {
    method: 'POST',
    headers: serviceHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({ expiresIn }),
  });
  if (!res.ok) throw new Error(`sign ${res.status}`);
  const d = await res.json();
  return `${supabaseUrl()}/storage/v1${d.signedURL || d.signedUrl}`;
}

export { BUCKET, isUuid };

// Cancella un'immagine dell'utente (file e riga).
export async function deleteImage(userId, id) {
  if (!isUuid(id)) return false;
  const q = new URLSearchParams({ id: `eq.${id}`, user_id: `eq.${userId}` });
  const res = await fetch(`${supabaseUrl()}/rest/v1/images?${q}`, {
    method: 'DELETE',
    headers: serviceHeaders({ prefer: 'return=representation' }),
  });
  const rows = res.ok ? await res.json() : [];
  if (!rows.length) return false;
  await fetch(`${supabaseUrl()}/storage/v1/object/${BUCKET}`, {
    method: 'DELETE',
    headers: serviceHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({ prefixes: [rows[0].path] }),
  }).catch(() => {});
  return true;
}

// Cancella per sempre l'account: file delle immagini, poi l'utente (le righe del database si cancellano a catena).
export async function deleteAccount(userId) {
  if (!isUuid(userId)) throw new Error('id non valido');
  for (let round = 0; round < 20; round++) {
    const list = await fetch(`${supabaseUrl()}/storage/v1/object/list/${BUCKET}`, {
      method: 'POST',
      headers: serviceHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ prefix: `${userId}/`, limit: 1000, offset: 0 }),
    });
    if (!list.ok) throw new Error(`list ${list.status}`);
    const files = (await list.json()).filter((f) => f.name).map((f) => `${userId}/${f.name}`);
    if (!files.length) break;
    const del = await fetch(`${supabaseUrl()}/storage/v1/object/${BUCKET}`, {
      method: 'DELETE',
      headers: serviceHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({ prefixes: files }),
    });
    if (!del.ok) throw new Error(`delete files ${del.status}`);
  }
  const res = await fetch(`${supabaseUrl()}/auth/v1/admin/users/${userId}`, { method: 'DELETE', headers: serviceHeaders() });
  if (!res.ok) throw new Error(`delete user ${res.status}`);
}
