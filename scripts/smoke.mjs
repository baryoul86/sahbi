// Controllo completo di Sahbi "come un utente vero" (gira su GitHub ogni mattina e a richiesta).
// Usa il compte de test di Apple (review@sahbi.bond): login, chat, creazione di un sito, immagini, pubblicazione.
// Il mot de passe arriva dall'ambiente (REVIEW_PASSWORD), mai scritto qui.
const BASE = process.env.SAHBI_URL || 'https://www.sahbi.bond';
const results = [];
const ok = (name, detail = '') => { results.push({ name, ok: true, detail }); console.log(`✅ ${name}${detail ? ' — ' + detail : ''}`); };
const ko = (name, detail = '') => { results.push({ name, ok: false, detail }); console.log(`❌ ${name}${detail ? ' — ' + detail : ''}`); };
const step = async (name, fn) => { try { const d = await fn(); ok(name, d || ''); return true; } catch (e) { ko(name, String(e.message || e).slice(0, 300)); return false; } };
const must = (c, m) => { if (!c) throw new Error(m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let cfg = {}, token = '', html = '', slug = '', isPro = false;

await step('Pagina iniziale', async () => {
  const r = await fetch(BASE); const t = await r.text();
  must(r.ok && /Sahbi/.test(t), `HTTP ${r.status}`); return `${Math.round(t.length / 1024)} KB`;
});
await step('Configurazione', async () => {
  const r = await fetch(`${BASE}/api/config`); cfg = await r.json();
  must(cfg.supabaseUrl && cfg.supabaseAnonKey, 'supabaseUrl/anonKey mancanti'); return `pagamenti: ${Object.entries(cfg.payments || {}).filter(([, v]) => v === true).map(([k]) => k).join(', ')}`;
});
await step('Claude per i siti e musica', async () => {
  const h = await (await fetch(`${BASE}/api/admin?health=1`)).json();
  if (h.claude === null) return '⚠️ chiave Claude non messa (siti con OpenAI)';
  must(h.claude === true, `Claude non funziona: ${h.claude}`);
  let mus = 'musica: chiave deAPI non messa';
  if (h.music) { const m = await (await fetch(`${BASE}/api/config?musicprobe=1`)).json(); must(m.ok, `deAPI musica rifiuta: ${m.status} ${m.detail}`); mus = 'musica ok (prezzo deAPI: ' + (m.detail || '').slice(0, 80) + ')'; }
  return `Claude ok, ${mus}`;
});
await step('Salute del server', async () => {
  const r = await fetch(`${BASE}/api/admin?health=1`); const h = await r.json();
  must(h.db && h.openai, `db=${h.db} openai=${h.openai} video=${h.video}`); return `db ok, OpenAI ok, video ${h.video ? 'ok' : 'non configurato'}`;
});
const logged = await step('Login (compte de test)', async () => {
  must(process.env.REVIEW_PASSWORD, 'REVIEW_PASSWORD mancante');
  const r = await fetch(`${BASE}/api/config?review=1`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: 'review@sahbi.bond', password: process.env.REVIEW_PASSWORD }) });
  const d = await r.json(); must(r.ok && d.tokenHash, d.message || `HTTP ${r.status}`);
  const v = await fetch(`${cfg.supabaseUrl}/auth/v1/verify`, { method: 'POST', headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: d.tokenHash }) });
  const s = await v.json(); must(v.ok && s.access_token, s.msg || s.error_description || `verify ${v.status}`); token = s.access_token;
});
const api = (path, opt = {}) => fetch(`${BASE}${path}`, { ...opt, headers: { authorization: `Bearer ${token}`, origin: BASE, ...(opt.headers || {}) } });
const chat = async (content, extra = {}) => {
  const r = await api('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content }], lang: 'fr', ...extra }) });
  const t = await r.text(); must(r.ok, `HTTP ${r.status} ${t.slice(0, 200)}`);
  return t.replace(/\u001e[^\u001e]*\u001e/g, '');
};
if (logged) {
  await step('Profilo (/api/me)', async () => {
    const r = await api('/api/me'); const d = await r.json(); must(r.ok, d.message || r.status);
    isPro = !!d.pro;
    return `${d.pro ? 'Pro' : 'gratuito'}${d.trial ? ' (prova)' : ''}`;
  });
  await step('Chat normale', async () => {
    const t = await chat('Réponds juste: bonjour'); must(t.trim().length > 2, 'risposta vuota'); return `“${t.trim().slice(0, 60)}”`;
  });
  // 🖼️ Immagine dall'agente business (come l'utente che ha visto "Impossible de créer l'image").
  await step('Immagine (agente business)', async () => {
    const t0 = Date.now();
    const r = await api('/api/chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Fais-moi un post Instagram avec une image pour ma pâtisserie à Lyon.' }], lang: 'fr', mode: 'business' }) });
    const raw = await r.text(); must(r.ok, `HTTP ${r.status} ${raw.slice(0, 200)}`);
    const frames = [...raw.matchAll(/\u001e([^\u001e]*)\u001e/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return {}; } });
    const err = frames.find((f) => /error/.test(f.type || ''));
    must(!err, `errore: ${String(JSON.stringify(err)).slice(0, 250)}`);
    must(frames.some((f) => f.type === 'image' || f.image || f.id), `nessuna immagine (frame: ${frames.map((f) => f.type).join(',')}; testo: ${raw.replace(/\u001e[^\u001e]*\u001e/g, '').slice(0, 120)})`);
    return `in ${Math.round((Date.now() - t0) / 1000)} s`;
  });
  await step('Creazione app Android (GitHub)', async () => {
    const html = '<!doctype html><html><head><meta charset="utf-8"><title>Prova</title></head><body><h1>Prova Sahbi</h1></body></html>';
    const c = await api('/api/library?app=build', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name: 'Prova Sahbi', color: '#0F2E24', size: html.length }) });
    const d = await c.json(); must(c.ok, `build ${c.status} ${JSON.stringify(d).slice(0, 200)}`);
    const up = await fetch(d.uploadUrl, { method: 'PUT', headers: { 'content-type': 'text/html' }, body: html });
    must(up.ok, `upload ${up.status} ${(await up.text()).slice(0, 150)}`);
    const st = await api(`/api/library?app=start&id=${d.id}`, { method: 'POST' });
    const s = await st.json(); must(st.ok && s.status === 'building', `start ${st.status} ${JSON.stringify(s).slice(0, 200)}`);
    let last = '';
    for (let i = 0; i < 60; i++) {
      await new Promise((r) => setTimeout(r, 15000));
      const x = await (await api(`/api/library?app=status&id=${d.id}`)).json(); last = x.status;
      if (x.status === 'ready') return `pronta in ${Math.round((i + 1) / 4)} min, AAB ${x.aab ? 'ok' : 'manca'}`;
      if (x.status === 'failed') throw new Error(`costruzione fallita ${JSON.stringify(x).slice(0, 200)}`);
    }
    throw new Error(`ancora ${last} dopo 15 min`);
  });
  await step('Creazione di un sito (chat dei siti)', async () => {
    const t0 = Date.now();
    const t = await chat('Crée maintenant, sans me poser de questions, un site d’une seule page pour la boulangerie « Chez Amine » à Lyon : accueil, 3 produits avec photo, horaires, contact. Envoie le code complet.', { mode: 'website' });
    const m = /```html\s*([\s\S]*?)(```|$)/i.exec(t) || /(<!doctype html[\s\S]*<\/html>)/i.exec(t);
    must(m, `nessun codice HTML nella risposta (${t.length} caratteri): ${t.slice(0, 160)}`);
    html = m[1]; must(/<html[\s>]/i.test(html) && /<\/html>/i.test(html), 'HTML incompleto (manca <html> o </html>)');
    const imgs = [...html.matchAll(/<img[^>]+src=["']([^"']+)/gi)].map((x) => x[1]);
    return `${Math.round(html.length / 1024)} KB in ${Math.round((Date.now() - t0) / 1000)} s, ${imgs.length} immagini`;
  });
  await step('Gioco di moto (motore pronto)', async () => {
    const t = await chat('Crée-moi un jeu de moto qui s’appelle Test Rush, ambiance nuit.', { mode: 'website' });
    must(/```html/.test(t) && /MOTO_TEMPLATE|moto-best-|"theme":"/.test(t), `il gioco pronto non è stato usato: ${t.slice(0, 160)}`);
    return 'ok';
  });
  await step('Gioco tipo Tetris (motore pronto, mai codice)', async () => {
    const t = await chat('Adesso creami un gioco come tetris', { mode: 'website' });
    must(/```html/.test(t) && /blocks-best-/.test(t), `non è stato usato il motore dei blocchi: ${t.slice(0, 160)}`);
    return 'ok';
  });
  await step('Gioco scritto da Sahbi (file completo, anteprima)', async () => {
    const t0 = Date.now();
    const t = await chat('Crée-moi un jeu de casse-briques simple et joli.', { mode: 'website' });
    const low = t.toLowerCase(); const s0 = low.lastIndexOf('<!doctype html');
    must(s0 >= 0, `nessun HTML (${t.length} caratteri): ${t.slice(0, 160)}`);
    must(low.indexOf('</html>', s0) > 0, `HTML tagliato: l'utente vedrebbe "Réessayer" (${t.length} caratteri, ${Math.round((Date.now() - t0) / 1000)} s)`);
    return `${Math.round(t.length / 1024)} KB in ${Math.round((Date.now() - t0) / 1000)} s`;
  });
  await step('Sito "come TikTok": costruito subito, nome originale', async () => {
    const t = await chat('creami un sito uguale a TikTok', { mode: 'website' });
    const low = t.toLowerCase(); const s0 = low.lastIndexOf('<!doctype html');
    must(s0 >= 0 && low.indexOf('</html>', s0) > 0, `nessun sito completo, solo testo: ${t.slice(0, 200)}`);
    const title = (t.match(/<title>([^<]*)<\/title>/i) || [])[1] || '';
    must(!/tik ?tok/i.test(title), `titolo copiato dal marchio: ${title}`);
    return title || 'ok';
  });
  for (const [mode, q] of [['love', 'Quindi perché sono single? Come devo interagire con una ragazza?'], ['deen', 'Explique-moi Al-Baqara 2:183'], ['coach', 'Je veux perdre 5 kilos']]) {
    await step(`Chat speciale "${mode}" risponde`, async () => {
      const t0 = Date.now(); const t = await chat(q, { mode });
      must(t.replace(/\u001e[^\u001e]*\u001e/g, '').trim().length > 40, `risposta vuota o troppo corta: «${t.slice(0, 120)}»`);
      return `${Math.round((Date.now() - t0) / 1000)} s`;
    });
  }
  await step('Libreria 3D per i giochi (Three.js)', async () => {
    const r = await fetch(`${BASE}/lib/three-0.160.min.js`); const t = await r.text();
    must(r.ok && /REVISION="160"|REVISION = "160"|"160"/.test(t.slice(0, 5000)) || (r.ok && t.length > 500000), `HTTP ${r.status}`); return `${Math.round(t.length / 1024)} KB`;
  });
  await step('Immagini dei siti (/img)', async () => {
    const r = await fetch(`${BASE}/img?w=800&h=600&q=bread,bakery&s=1`, { redirect: 'manual' });
    must(r.status === 302 && r.headers.get('location'), `HTTP ${r.status}`);
    const loc = r.headers.get('location'); const i = await fetch(loc);
    must(i.ok && /^image\//.test(i.headers.get('content-type') || ''), `immagine non caricata (${i.status} ${i.headers.get('content-type')}) da ${loc}`);
    return new URL(loc).host;
  });
  await step('Server dei siti pubblicati (sahbi-sites)', async () => {
    const r = await fetch('https://sahbi-sites.vercel.app/questo-sito-non-esiste-123'); must(r.status === 404, `HTTP ${r.status} (atteso 404)`); return 'risponde';
  });
  // Il compte de test è gratuito (serve ad Apple per provare l'acquisto): la pubblicazione si prova solo se è Pro.
  if (html && !isPro) await step('Pubblicazione del sito', async () => {
    const r = await api('/api/library?publish=1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: html, size: html.length }) });
    must(r.status === 402, `atteso "réservé à Pro" (402), ricevuto ${r.status}`); return 'riservata ai Pro come previsto (conto di test gratuito)';
  });
  if (html && isPro) {
    await step('Pubblicazione del sito (sahbi-sites)', async () => {
      const full = html.replace(/https:\/\/loremflickr\.com/g, `${BASE}/img`);
      const r = await api('/api/library?publish=1', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: full, size: full.length, title: 'test controllo' }) });
      const d = await r.json(); must(r.ok && d.uploadUrl, d.message || `HTTP ${r.status}`); slug = d.slug;
      const up = await fetch(d.uploadUrl, { method: 'PUT', headers: { 'content-type': 'text/html', 'x-upsert': 'true' }, body: full });
      must(up.ok, `upload ${up.status}`);
      await sleep(2000);
      const p = await fetch(d.url); const t = await p.text();
      must(p.ok && /Chez Amine/i.test(t), `sito pubblicato non leggibile (${p.status})`);
      return d.url;
    });
    if (slug) await step('Ritiro del sito di prova', async () => { const r = await api(`/api/library?unpublish=1&slug=${encodeURIComponent(slug)}`, { method: 'POST' }); must(r.ok, `HTTP ${r.status}`); });
  }
}
const bad = results.filter((x) => !x.ok);
console.log(`\n${bad.length ? `❌ ${bad.length} problema/i su ${results.length} controlli` : `✅ Tutto funziona (${results.length} controlli)`}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  const { appendFileSync } = await import('node:fs');
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, `## Controllo Sahbi\n\n${results.map((x) => `- ${x.ok ? '✅' : '❌'} **${x.name}** ${x.detail}`).join('\n')}\n`);
}
process.exit(bad.length ? 1 : 0);
