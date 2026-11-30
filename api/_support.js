// Assistenza: l'utente collegato manda un problema (testo + screenshot facoltativo + dati tecnici automatici),
// l'amministratore lo riceve per e-mail e nel pannello, risponde, e la risposta torna nell'app.
// Un controllo automatico (ogni mattina) legge i problemi nuovi, senza dati personali, con una chiave segreta.
import { json, fail, env, supabaseUrl, serviceHeaders, rpc, signPath, BUCKET } from './_lib.js';
import { sendMail } from './_alert.js';

const REST = () => `${supabaseUrl()}/rest/v1/support_tickets`;
const H = (extra = {}) => serviceHeaders({ 'content-type': 'application/json', ...extra });
const isId = (v) => typeof v === 'string' && /^[0-9a-f-]{36}$/i.test(v);
const clean = (v, n) => String(v ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n);
const noTable = (r) => r.status === 404 || r.status === 400;
const NO_TABLE_MSG = 'L’assistance n’est pas encore activée (fichier 008_support.sql à exécuter dans Supabase).';

// Dati tecnici: solo campi conosciuti, testi corti.
function cleanMeta(m = {}) {
  const out = {};
  for (const k of ['platform', 'build', 'ua', 'lang', 'mode', 'screen', 'page', 'lastError', 'time']) if (m[k] != null) out[k] = clean(m[k], k === 'lastError' ? 600 : k === 'ua' ? 300 : 80);
  return out;
}

// ---------- Utente ----------
// 🤖 Prima risposta automatica (pochi secondi): spiega cosa fare per le domande "come si fa";
// per i bug e i pagamenti rassicura e lascia il ticket aperto per l'agente di correzione e per Manuel.
const AUTO_PROMPT = `Sei l'assistenza di Sahbi (app di intelligenza artificiale per il mondo arabo e la diaspora: chat, voce, immagini, video Pro, siti internet e giochi, app Android, fumetti Pro, Ramadan e preghiera, Cupidon, coach, Mode Bac).
Rispondi al messaggio dell'utente NELLA SUA LINGUA (francese, arabo, darija, inglese, italiano…), in modo breve, gentile e concreto (massimo 6 righe), dando del tu.
Cose utili da sapere:
- Limiti gratuiti: messaggi e immagini si ricaricano a mezzanotte; con Sahbi Pro sono molto più alti. Video, fumetti e pubblicazione dei siti sono Pro.
- Pro comprato sul sito (carta/PayPal) funziona anche nell'app con lo stesso account; nell'app si paga con Google Play o Apple. Per un acquisto non riconosciuto: Impostazioni → "Restaurer mes achats".
- Annullare l'abbonamento: Google Play → Abbonamenti, oppure iPhone → Impostazioni → Apple ID → Abbonamenti, oppure dal link nell'e-mail di Lemon Squeezy se pagato sul sito.
- Accesso: se l'e-mail non arriva, guardare negli spam o usare "Continuer avec Google"; il link vale una sola volta.
- Siti: menu ☰ → scheda "Mes sites" per ritrovarli; pulsante "Publier" (Pro) per metterli online; i siti si modificano scrivendo nella stessa chat.
- Un errore o una risposta bloccata: premere "↻ Réessayer"; chiudere e riaprire l'app aggiorna Sahbi.
- Cancellare l'account: Impostazioni → "Supprimer mon compte".
REGOLE: mai chiedere password, codici o dati di carta; mai promettere rimborsi, regali o date (per soldi e rimborsi scrivi che il responsabile controlla personalmente); non inventare funzioni che non esistono. Se è un errore tecnico (qualcosa che non funziona, schermata vuota, crash, risultato sbagliato), scusati in una frase, dai il rimedio immediato se esiste, e di' che il problema è stato segnalato alla squadra tecnica che lo sta già correggendo.
Rispondi SOLO in JSON: {"reply":"…","kind":"question|bug|payment|account|other"}`;
async function autoReply(message, meta) {
  const key = env('OPENAI_API_KEY', '');
  if (!key) return null;
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST', signal: ctl.signal, headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: env('OPENAI_CHAT_MODEL', 'gpt-5-mini'), response_format: { type: 'json_object' }, messages: [
        { role: 'system', content: AUTO_PROMPT },
        { role: 'user', content: `Messaggio: ${message}\nContesto: app ${meta.platform || '?'}, lingua ${meta.lang || '?'}${meta.mode ? `, chat ${meta.mode}` : ''}${meta.pro ? ', Pro' : ''}${meta.lastError ? `, ultimo errore: ${meta.lastError}` : ''}` },
      ] }),
    });
    if (!r.ok) return null;
    const j = JSON.parse((await r.json())?.choices?.[0]?.message?.content || '{}');
    const reply = clean(j.reply, 1500);
    return reply ? { reply, kind: ['question', 'bug', 'payment', 'account', 'other'].includes(j.kind) ? j.kind : 'other' } : null;
  } catch { return null; } finally { clearTimeout(t); }
}
export async function userSupport(request, user, pro) {
  if (request.method === 'GET') {
    const r = await fetch(`${REST()}?user_id=eq.${user.id}&select=id,message,status,reply,replied_at,user_seen,created_at&order=created_at.desc&limit=20`, { headers: H() });
    if (!r.ok) return noTable(r) ? json({ tickets: [], unseen: 0, off: true }) : fail('support', 502, 'Erreur, réessaie.');
    const tickets = await r.json();
    const unseen = tickets.filter((t) => t.user_seen === false).length;
    // Aprire la lista = risposte viste.
    if (unseen && new URL(request.url).searchParams.get('seen') === '1') {
      await fetch(`${REST()}?user_id=eq.${user.id}&user_seen=eq.false`, { method: 'PATCH', headers: H(), body: JSON.stringify({ user_seen: true }) }).catch(() => {});
    }
    return json({ tickets, unseen });
  }
  let b = {};
  try { b = await request.json(); } catch { /* vuoto */ }
  const message = clean(b.message, 4000);
  if (message.length < 3) return fail('support', 400, 'Décris ton problème en quelques mots.');
  // Al massimo un messaggio ogni 2 minuti per persona.
  const due = await rpc('admin_alert', { p_kind: `probe_support_${user.id}`, p_message: 'support', p_every_minutes: 2 }).catch(() => true);
  if (!due) return fail('support', 429, 'Tu viens d’envoyer un message. Réessaie dans 2 minutes.');
  const meta = { ...cleanMeta(b.meta), pro: !!pro };
  const ins = await fetch(REST(), { method: 'POST', headers: H({ prefer: 'return=representation' }), body: JSON.stringify({ user_id: user.id, email: user.email || null, message, meta }) });
  if (!ins.ok) return fail('support', noTable(ins) ? 503 : 502, noTable(ins) ? NO_TABLE_MSG : 'Envoi impossible pour le moment. Réessaie plus tard.');
  const [row] = await ins.json();
  // Screenshot (già ridotto dal telefono): cartella privata, si vede solo dal pannello.
  const m = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/.exec(typeof b.shot === 'string' ? b.shot : '');
  if (m && m[2].length < 3_000_000) {
    const path = `support/${row.id}.${m[1] === 'jpeg' ? 'jpg' : m[1]}`;
    const up = await fetch(`${supabaseUrl()}/storage/v1/object/${BUCKET}/${path}`, { method: 'POST', headers: serviceHeaders({ 'content-type': `image/${m[1]}`, 'x-upsert': 'true' }), body: Buffer.from(m[2], 'base64') }).catch(() => null);
    if (up?.ok) await fetch(`${REST()}?id=eq.${row.id}`, { method: 'PATCH', headers: H(), body: JSON.stringify({ shot: path }) }).catch(() => {});
  }
  const lines = [
    `De : ${user.email || '(sans e-mail)'}${pro ? ' · Pro' : ''}`,
    `App : ${meta.platform || '?'}${meta.build ? ` (build ${meta.build})` : ''} · langue ${meta.lang || '?'}${meta.mode ? ` · chat ${meta.mode}` : ''}`,
    meta.lastError ? `Dernière erreur : ${meta.lastError}` : '',
    m ? 'Capture d’écran jointe (voir le panneau).' : '',
    '', message, '',
    'Répondre depuis le panneau : https://www.sahbi.bond/admin.html#support',
  ];
  // 🤖 Risposta immediata: le domande semplici sono risolte subito; bug e pagamenti restano aperti per l'agente e per Manuel.
  const auto = await autoReply(message, meta);
  if (auto) {
    const done = auto.kind === 'question' || auto.kind === 'account';
    await fetch(`${REST()}?id=eq.${row.id}`, { method: 'PATCH', headers: H(), body: JSON.stringify({ reply: `🤖 ${auto.reply}`, replied_at: new Date().toISOString(), status: done ? 'answered' : 'open', user_seen: true, meta: { ...meta, auto: auto.kind } }) }).catch(() => {});
    lines.push('', `🤖 Réponse automatique envoyée (${auto.kind}${done ? ', ticket résolu' : ', ticket resté ouvert'}) :`, auto.reply);
  }
  await sendMail(`🛟 Sahbi – assistance${auto ? ` [${auto.kind}]` : ''} : ${message.slice(0, 60)}`, lines.filter((l, i) => l !== '' || i > 3).join('\n'), user.email || '');
  return json({ ok: true, id: row.id, reply: auto?.reply || null });
}

// ---------- Amministratore ----------
export async function adminSupportList(status = 'open') {
  const filter = status === 'all' ? '' : status === 'open' ? '&status=eq.open' : `&status=eq.${status === 'closed' ? 'closed' : 'answered'}`;
  const r = await fetch(`${REST()}?select=*&order=created_at.desc&limit=100${filter}`, { headers: H() });
  if (!r.ok) return noTable(r) ? json({ tickets: [], off: true, message: NO_TABLE_MSG }) : fail('support', 502, `Erreur ${r.status}`);
  const rows = await r.json();
  await Promise.all(rows.map(async (t) => { if (t.shot) t.shotUrl = await signPath(t.shot, 3600).catch(() => null); }));
  const c = await fetch(`${REST()}?select=id&status=eq.open`, { headers: H({ prefer: 'count=exact', range: '0-0' }) }).catch(() => null);
  const open = Number(c?.headers.get('content-range')?.split('/')[1]) || 0;
  return json({ tickets: rows, open });
}

export async function adminSupportUpdate(request) {
  let b = {};
  try { b = await request.json(); } catch { /* vuoto */ }
  if (!isId(b.id)) return fail('support', 400, 'Identifiant manquant.');
  const reply = clean(b.reply, 4000);
  const status = ['open', 'answered', 'closed'].includes(b.status) ? b.status : (reply ? 'answered' : 'closed');
  const patch = { status, ...(reply ? { reply, replied_at: new Date().toISOString(), user_seen: false } : {}) };
  const r = await fetch(`${REST()}?id=eq.${b.id}`, { method: 'PATCH', headers: H(), body: JSON.stringify(patch) });
  return r.ok ? json({ ok: true }) : fail('support', 502, `Erreur ${r.status}`);
}

// ---------- Controllo automatico (Claude, ogni mattina) ----------
// Chiave segreta: qui c'è solo la sua impronta (SHA-256). Si cambia con SUPPORT_AGENT_KEY_SHA256 su Vercel.
const AGENT_HASH = 'b190d54cf42db3cb1182a9eece1f9410620e768ef3cbe0df7f6e060564bca5de';
const redact = (s) => String(s || '')
  .replace(/[\w.+-]+@[\w-]+\.[\w.-]+/g, '[e-mail]')
  .replace(/\+?\d[\d\s.-]{7,}\d/g, '[téléphone]');

export async function agentFeed(request) {
  const { createHash, timingSafeEqual } = await import('node:crypto');
  const q = new URL(request.url).searchParams;
  const due = await rpc('admin_alert', { p_kind: 'probe_support_agent', p_message: 'agent', p_every_minutes: 1 }).catch(() => true);
  if (!due) return new Response('Trop de requêtes.', { status: 429 });
  const h = createHash('sha256').update(String(q.get('key') || '')).digest();
  if (!timingSafeEqual(h, Buffer.from(env('SUPPORT_AGENT_KEY_SHA256', AGENT_HASH), 'hex'))) return new Response('Accès refusé.', { status: 401 });
  const hours = Math.min(24 * 14, Math.max(1, Number(q.get('hours')) || 30));
  const since = new Date(Date.now() - hours * 3600e3).toISOString();
  const r = await fetch(`${REST()}?select=id,message,shot,meta,status,reply,created_at&created_at=gte.${since}&order=created_at.asc&limit=50`, { headers: H() });
  if (!r.ok) return new Response(noTable(r) ? NO_TABLE_MSG : `Erreur ${r.status}`, { status: 200, headers: { 'content-type': 'text/plain; charset=utf-8' } });
  const rows = await r.json();
  const out = [`# Sahbi – demandes d'assistance des ${hours} dernières heures (${rows.length})`, ''];
  for (const t of rows) {
    const m = t.meta || {};
    const shot = t.shot ? await signPath(t.shot, 6 * 3600).catch(() => '') : '';
    out.push(`## ${t.id.slice(0, 8)} · ${t.created_at.slice(0, 16).replace('T', ' ')} UTC · ${t.status}`,
      `- App : ${m.platform || '?'} · build ${m.build || '?'} · langue ${m.lang || '?'} · Pro ${m.pro ? 'oui' : 'non'} · chat ${m.mode || 'normale'} · écran ${m.screen || '?'}`,
      `- Navigateur : ${m.ua || '?'}`,
      `- Dernière erreur : ${redact(m.lastError) || 'aucune'}`,
      shot ? `- Capture : ${shot}` : '- Capture : aucune',
      `- Message : ${redact(t.message).replace(/\n+/g, ' / ')}`,
      t.reply ? `- Réponse déjà envoyée : ${redact(t.reply).replace(/\n+/g, ' / ')}` : '', '');
  }
  // Salute del sito e errori visti dagli utenti (raccolti in automatico).
  const { health } = await import('./admin.js').catch(() => ({}));
  out.push('# Santé du site');
  try { const h = await health?.(false); out.push(h ? `- Base de données : ${h.db.ok ? 'ok' : 'PANNE ' + h.db.detail} · OpenAI : ${h.openai.ok ? 'ok' : 'PANNE ' + h.openai.detail} · Vidéo : ${h.video.ok === null ? 'non configurée' : h.video.ok ? 'ok' : 'PANNE'}` : '- indisponible'); } catch { out.push('- contrôle impossible'); }
  const e = await fetch(`${supabaseUrl()}/rest/v1/client_errors?select=kind,message,meta,created_at&created_at=gte.${since}&order=created_at.desc&limit=300`, { headers: H() }).catch(() => null);
  if (!e?.ok) out.push('', '# Erreurs vues par les utilisateurs', '- table client_errors absente : exécuter supabase/009_errors.sql');
  else {
    const rows2 = await e.json(); const groups = new Map();
    for (const x of rows2) { const k = `${x.kind}|${x.message}`; const g = groups.get(k) || { ...x, n: 0, where: new Set() }; g.n++; g.where.add(`${x.meta?.app || '?'}/${x.meta?.country || '?'}/${x.meta?.lang || '?'}`); groups.set(k, g); }
    out.push('', `# Erreurs vues par les utilisateurs (${rows2.length}, ${groups.size} différentes)`);
    for (const g of [...groups.values()].sort((a, b) => b.n - a.n).slice(0, 40)) out.push(`- ${g.n}× [${g.kind}] ${redact(g.message)} — dernière ${g.created_at.slice(0, 16).replace('T', ' ')} UTC — app/pays/langue : ${[...g.where].slice(0, 6).join(', ')}`);
  }
  return new Response(out.filter((l) => l !== null).join('\n'), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store', 'x-robots-tag': 'noindex' } });
}
