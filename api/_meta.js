// Collegamento ufficiale con Facebook e Instagram (Meta Graph API) per l'Agent IA.
// L'utente preme "Collega", accetta su Facebook; Sahbi riceve SOLO il permesso di pubblicare sulle sue Pagine
// e sui suoi account Instagram professionali. Le chiavi (token) sono cifrate nel database e mai mandate al browser.
// Ogni pubblicazione parte solo dopo la conferma dell'utente (pulsante "Publier" o orario scelto da lui).
import { json, env, supabaseUrl, serviceHeaders, getUserId } from './_lib.js';
import { createHmac, createHash, createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';

const G = () => `https://graph.facebook.com/${env('META_GRAPH_VERSION', 'v23.0')}`;
const appId = () => env('META_APP_ID', '');
const appSecret = () => env('META_APP_SECRET', '');
export const metaOn = () => !!(appId() && appSecret());
const SITE = () => env('SITE_URL', 'https://www.sahbi.bond');
const REDIRECT = () => `${SITE()}/meta-callback`;
const SCOPES = 'pages_show_list,pages_read_engagement,pages_manage_posts,instagram_basic,instagram_content_publish,business_management';

// ---------- cifratura dei token (chiave derivata dal segreto del server) ----------
const key = () => createHash('sha256').update('sahbi-social:' + (env('SOCIAL_KEY', '') || env('SUPABASE_SERVICE_ROLE_KEY', ''))).digest();
export function seal(text) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', key(), iv);
  const enc = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return [iv, c.getAuthTag(), enc].map((b) => b.toString('base64')).join('.');
}
export function open(box) {
  const [iv, tag, enc] = String(box).split('.').map((s) => Buffer.from(s, 'base64'));
  const d = createDecipheriv('aes-256-gcm', key(), iv); d.setAuthTag(tag);
  return Buffer.concat([d.update(enc), d.final()]).toString('utf8');
}
// state firmato (utente + scadenza 15 min): impedisce di collegare l'account di qualcun altro.
export function signState(userId, app = false, now = Date.now()) {
  const body = `${userId}.${now + 15 * 60000}.${app ? 1 : 0}`;
  return `${body}.${createHmac('sha256', key()).update(body).digest('base64url')}`;
}
export function readState(state, now = Date.now()) {
  const parts = String(state || '').split('.');
  if (parts.length !== 4) return null;
  const body = parts.slice(0, 3).join('.'), mac = Buffer.from(parts[3]);
  const good = Buffer.from(createHmac('sha256', key()).update(body).digest('base64url'));
  if (mac.length !== good.length || !timingSafeEqual(mac, good) || Number(parts[1]) < now) return null;
  return { userId: parts[0], app: parts[2] === '1' };
}

const db = (path, init = {}) => fetch(`${supabaseUrl()}/rest/v1/${path}`, { ...init, headers: serviceHeaders({ 'content-type': 'application/json', ...(init.headers || {}) }) });
async function graph(path, params = {}, method = 'GET') {
  const u = new URL(`${G()}/${path}`);
  const opt = { method };
  if (method === 'GET') for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v);
  else opt.body = new URLSearchParams(params);
  const r = await fetch(u, opt);
  const d = await r.json().catch(() => ({}));
  if (!r.ok || d.error) throw new Error(d?.error?.message || `Meta ${r.status}`);
  return d;
}

// ---------- rotte (in /api/config?meta=…) ----------
export async function metaRoute(request, action) {
  if (action === 'cb') return callback(request);
  const userId = await getUserId(request);
  if (!userId) return json({ ok: false, message: 'Connecte-toi d’abord.' }, 401);
  if (!metaOn()) return json({ ok: false, off: true, message: 'La connexion Facebook / Instagram arrive bientôt.' });
  let b = {};
  try { b = await request.json(); } catch { /* vuoto */ }
  if (action === 'start') {
    const u = new URL('https://www.facebook.com/dialog/oauth');
    u.searchParams.set('client_id', appId()); u.searchParams.set('redirect_uri', REDIRECT());
    u.searchParams.set('state', signState(userId, !!b.app)); u.searchParams.set('scope', SCOPES); u.searchParams.set('response_type', 'code');
    return json({ ok: true, url: u.toString() });
  }
  if (action === 'status') {
    const r = await db(`social_accounts?select=provider,account_id,name&user_id=eq.${userId}&order=provider`);
    const rows = r.ok ? await r.json() : [];
    const q = await db(`social_posts?select=id,targets,text,run_at,status,result&user_id=eq.${userId}&order=run_at.desc&limit=10`);
    return json({ ok: true, accounts: rows, posts: q.ok ? await q.json() : [] });
  }
  if (action === 'disconnect') {
    await db(`social_accounts?user_id=eq.${userId}`, { method: 'DELETE' });
    await db(`social_posts?user_id=eq.${userId}&status=eq.pending`, { method: 'DELETE' });
    return json({ ok: true });
  }
  if (action === 'publish') return publishRoute(userId, b);
  return json({ ok: false }, 404);
}

async function callback(request) {
  const u = new URL(request.url);
  const st = readState(u.searchParams.get('state'));
  const page = (ok, msg) => {
    const back = st?.app ? 'bond.sahbi.app://auth' : `${SITE()}/?social=${ok ? 'ok' : 'ko'}`;
    const html = `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Sahbi</title>
<body style="font-family:system-ui;text-align:center;padding:48px 20px"><h2>${ok ? '✅ Facebook / Instagram connectés' : '❌ Connexion impossible'}</h2><p>${msg}</p>
<p><a href="${back}" style="display:inline-block;background:#1f8a4c;color:#fff;padding:14px 22px;border-radius:14px;text-decoration:none">Retour à Sahbi</a></p>
${st?.app ? '' : `<script>setTimeout(function(){location.href=${JSON.stringify(back)}},1500)</script>`}</body>`;
    return new Response(html, { status: 200, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } });
  };
  if (!st) return page(false, 'Le lien a expiré. Réessaie depuis Sahbi.');
  if (u.searchParams.get('error')) return page(false, 'Tu as annulé la connexion.');
  try {
    const t = await graph('oauth/access_token', { client_id: appId(), client_secret: appSecret(), redirect_uri: REDIRECT(), code: u.searchParams.get('code') || '' });
    const long = await graph('oauth/access_token', { grant_type: 'fb_exchange_token', client_id: appId(), client_secret: appSecret(), fb_exchange_token: t.access_token });
    const pages = await graph('me/accounts', { access_token: long.access_token, fields: 'id,name,access_token,instagram_business_account{id,username}', limit: '25' });
    const rows = [];
    for (const p of pages.data || []) {
      rows.push({ user_id: st.userId, provider: 'facebook', account_id: p.id, name: p.name, token_enc: seal(p.access_token) });
      const ig = p.instagram_business_account;
      if (ig?.id) rows.push({ user_id: st.userId, provider: 'instagram', account_id: ig.id, name: '@' + (ig.username || p.name), token_enc: seal(p.access_token) });
    }
    if (!rows.length) return page(false, 'Aucune Page Facebook trouvée. Il faut une Page Facebook (et un compte Instagram professionnel relié à cette Page).');
    await db('social_accounts?on_conflict=user_id,provider,account_id', { method: 'POST', headers: { prefer: 'resolution=merge-duplicates' }, body: JSON.stringify(rows) });
    const ig = rows.filter((r) => r.provider === 'instagram').map((r) => r.name);
    return page(true, `Pages : ${rows.filter((r) => r.provider === 'facebook').map((r) => r.name).join(', ')}${ig.length ? `<br>Instagram : ${ig.join(', ')}` : '<br>(Aucun Instagram professionnel relié à ta Page)'}`);
  } catch (e) {
    console.error('meta cb', e.message);
    return page(false, 'Facebook n’a pas accepté la connexion. Réessaie.');
  }
}

// Immagine: se è un link firmato del nostro archivio si salva il percorso (si rifirma al momento della pubblicazione).
export function imagePath(url) {
  const m = String(url || '').match(/\/storage\/v1\/object\/sign\/images\/([^?]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

async function publishRoute(userId, b) {
  const text = String(b.text || '').trim().slice(0, 2200);
  const targets = (Array.isArray(b.targets) ? b.targets : []).filter((t) => ['facebook', 'instagram'].includes(t));
  if (!text || !targets.length) return json({ ok: false, message: 'Texte ou réseau manquant.' }, 400);
  const img = String(b.image || '');
  const path = imagePath(img);
  if (targets.includes('instagram') && !img) return json({ ok: false, message: 'Instagram demande une image : crée d’abord une image pour ce post.' }, 400);
  const at = b.at ? new Date(b.at) : null;
  const row = { user_id: userId, targets, text, image_path: path || null, image_url: path ? null : (img || null), run_at: (at && at > new Date() ? at : new Date()).toISOString(), status: 'pending' };
  const r = await db('social_posts', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify(row) });
  if (!r.ok) return json({ ok: false, message: 'Enregistrement impossible.' }, 500);
  const [post] = await r.json();
  if (at && at > new Date(Date.now() + 60000)) return json({ ok: true, scheduled: true, at: post.run_at });
  const res = await runPost(post);
  return json({ ok: res.ok, result: res.result, message: res.ok ? 'Publié !' : res.result });
}

async function runPost(post) {
  const acc = await db(`social_accounts?select=provider,account_id,name,token_enc&user_id=eq.${post.user_id}`);
  const accounts = acc.ok ? await acc.json() : [];
  let image = post.image_url || '';
  if (post.image_path) {
    const s = await fetch(`${supabaseUrl()}/storage/v1/object/sign/images/${post.image_path.split('/').map(encodeURIComponent).join('/')}`, { method: 'POST', headers: serviceHeaders({ 'content-type': 'application/json' }), body: JSON.stringify({ expiresIn: 3600 }) });
    const d = await s.json().catch(() => ({}));
    if (d.signedURL) image = `${supabaseUrl()}/storage/v1${d.signedURL}`;
  }
  const out = [];
  for (const t of post.targets) {
    const a = accounts.find((x) => x.provider === t);
    if (!a) { out.push(`${t}: non connecté`); continue; }
    try {
      const token = open(a.token_enc);
      if (t === 'facebook') {
        const d = image ? await graph(`${a.account_id}/photos`, { url: image, caption: post.text, access_token: token }, 'POST')
          : await graph(`${a.account_id}/feed`, { message: post.text, access_token: token }, 'POST');
        out.push(`facebook: ok ${d.post_id || d.id || ''}`.trim());
      } else {
        const c = await graph(`${a.account_id}/media`, { image_url: image, caption: post.text, access_token: token }, 'POST');
        let ready = false;
        for (let i = 0; i < 10 && !ready; i++) {
          const s = await graph(c.id, { fields: 'status_code', access_token: token }).catch(() => ({}));
          ready = s.status_code === 'FINISHED' || !s.status_code; if (!ready) await new Promise((ok) => setTimeout(ok, 2000));
        }
        const d = await graph(`${a.account_id}/media_publish`, { creation_id: c.id, access_token: token }, 'POST');
        out.push(`instagram: ok ${d.id || ''}`.trim());
      }
    } catch (e) { out.push(`${t}: ${String(e.message).slice(0, 160)}`); }
  }
  const ok = out.every((x) => / ok/.test(x) || x.endsWith(': ok'));
  const result = out.join(' · ');
  await db(`social_posts?id=eq.${post.id}`, { method: 'PATCH', body: JSON.stringify({ status: ok ? 'done' : 'error', result }) });
  return { ok, result };
}

// Post programmati: chiamato ogni ora dal controllo automatico (/api/admin?cron=1).
export async function runDuePosts() {
  if (!metaOn()) return 0;
  const r = await db(`social_posts?select=*&status=eq.pending&run_at=lte.${new Date().toISOString()}&order=run_at&limit=20`);
  const list = r.ok ? await r.json() : [];
  for (const p of list) await runPost(p).catch((e) => console.error('social', e.message));
  return list.length;
}
