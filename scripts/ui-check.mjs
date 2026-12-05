// Prova dell'app "con le dita": apre Sahbi in Chrome come un telefono, entra con il compte de test,
// apre una scorciatoia, scrive un messaggio e fa screenshot a intervalli. Gli errori della pagina finiscono nel log.
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
const BASE = process.env.SAHBI_URL || 'https://www.sahbi.bond';
const SHORTCUT = process.env.UI_SHORTCUT || 'Cupidon';
const TEXT = process.env.UI_TEXT || 'Quindi perché sono single? Come devo interagire con una ragazza?';
fs.mkdirSync('ui-shots', { recursive: true });
const cfg = await (await fetch(`${BASE}/api/config`)).json();
const r = await fetch(`${BASE}/api/config?review=1`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: 'review@sahbi.bond', password: process.env.REVIEW_PASSWORD }) });
const d = await r.json();
const v = await fetch(`${cfg.supabaseUrl}/auth/v1/verify`, { method: 'POST', headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: d.tokenHash }) });
const sess = await v.json();
if (!sess.access_token) { console.log('login KO', JSON.stringify(sess).slice(0, 200)); process.exit(1); }
const ref = new URL(cfg.supabaseUrl).hostname.split('.')[0];
const browser = await puppeteer.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome', args: ['--no-sandbox'] });
const page = await browser.newPage();
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const IPAD = process.env.UI_DEVICE === 'ipad';
if (IPAD) await page.setViewport({ width: 820, height: 1180, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.setUserAgent(IPAD ? 'Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 SahbiIOS' : 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36');
page.on('console', (m) => { if (['error', 'warning'].includes(m.type())) console.log(`[console.${m.type()}]`, m.text().slice(0, 300)); });
page.on('pageerror', (e) => console.log('[pageerror]', String(e.message || e).slice(0, 400)));
page.on('requestfailed', (q) => console.log('[requestfailed]', q.url().slice(0, 120), q.failure()?.errorText));
page.on('response', (s) => { if (s.url().includes('/api/') && s.status() >= 400) console.log('[http]', s.status(), s.url().slice(0, 120)); });
await page.goto(BASE, { waitUntil: 'domcontentloaded' });
await page.evaluate((k, s) => localStorage.setItem(k, JSON.stringify(s)), `sb-${ref}-auth-token`, { access_token: sess.access_token, refresh_token: sess.refresh_token, expires_at: Math.floor(Date.now() / 1000) + (sess.expires_in || 3600), expires_in: sess.expires_in || 3600, token_type: 'bearer', user: sess.user });
await page.reload({ waitUntil: 'networkidle2' });
await new Promise((ok) => setTimeout(ok, 2500));
await page.screenshot({ path: 'ui-shots/0-home.png' });
const clicked = await page.evaluate((name) => { const b = [...document.querySelectorAll('button.sc')].find((x) => x.textContent.includes(name)); if (b) { b.click(); return true; } return false; }, SHORTCUT);
console.log('scorciatoia', SHORTCUT, clicked ? 'aperta' : 'NON TROVATA');
await new Promise((ok) => setTimeout(ok, 1500));
await page.screenshot({ path: 'ui-shots/1-open.png' });
await page.type('#msg', TEXT);
await page.evaluate(() => document.getElementById('form').requestSubmit());
await new Promise((ok) => setTimeout(ok, 1200));
await page.screenshot({ path: 'ui-shots/1b-consent.png' });
const yes = await page.evaluate(() => { const b = document.querySelector('.aiok .yes'); if (!b) return 'nessuna finestra'; const r = b.getBoundingClientRect(), cs = getComputedStyle(b); b.click(); return `pulsante ${Math.round(r.width)}x${Math.round(r.height)} sfondo ${cs.backgroundColor} testo ${cs.color}`; });
console.log('consenso:', yes);
for (const [i, s] of [[2, 1], [3, 5], [4, 15], [5, 30], [6, 50]]) {
  await new Promise((ok) => setTimeout(ok, (s - (i === 2 ? 0 : [0, 0, 1, 5, 15, 30][i - 1])) * 1000));
  await page.screenshot({ path: `ui-shots/${i}-after-${s}s.png` });
  const st = await page.evaluate(() => ({ loading: !!document.querySelector('.msg.loading'), bots: document.querySelectorAll('.msg.bot').length, last: (document.querySelector('#msgs .msg:last-child')?.innerText || '').slice(0, 160), buttons: [...document.querySelectorAll('#msgs .msg:last-child .act')].map((b) => b.getAttribute('aria-label')).join('|'), first: (document.querySelector('#msgs .msg.bot')?.innerText || '').slice(0, 80) }));
  console.log(`dopo ${s}s`, JSON.stringify(st));
}
// Schermata Pro: il pulsante d'abbonamento deve essere visibile (Apple 2.1b).
await page.evaluate(() => { const b = document.getElementById('plusBtn') || [...document.querySelectorAll('header button, button')].find((x) => /^\s*Pro/.test(x.textContent)); b?.click(); });
await new Promise((ok) => setTimeout(ok, 1500));
await page.screenshot({ path: 'ui-shots/7-pro.png' });
console.log('pro:', JSON.stringify(await page.evaluate(() => ['payApple', 'appleLegal', 'appNote', 'payCard'].map((id) => { const e = document.getElementById(id); return `${id}=${e && !e.hidden && e.offsetParent ? 'VISIBILE' : 'nascosto'}`; }))));
await browser.close();
