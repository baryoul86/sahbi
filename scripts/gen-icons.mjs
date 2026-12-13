// Genera le icone 3D delle funzioni con l'account di prova (una sola volta). Salva i file in icone/.
import { mkdirSync, writeFileSync } from 'node:fs';
const BASE = 'https://www.sahbi.bond';
const cfg = await (await fetch(`${BASE}/api/config`)).json();
async function login() {
  const r = await fetch(`${BASE}/api/config?review=1`, { method: 'POST', headers: { 'content-type': 'application/json', origin: BASE }, body: JSON.stringify({ email: 'review@sahbi.bond', password: process.env.REVIEW_PASSWORD }) });
  const d = await r.json();
  const v = await fetch(`${cfg.supabaseUrl}/auth/v1/verify`, { method: 'POST', headers: { apikey: cfg.supabaseAnonKey, 'content-type': 'application/json' }, body: JSON.stringify({ type: 'magiclink', token_hash: d.tokenHash }) });
  return (await v.json()).access_token;
}
const STYLE = 'Icône d’application en 3D, style film d’animation 3D cartoon, formes arrondies et douces, matière brillante comme de la pâte à modeler lisse, couleurs vives et joyeuses avec du vert menthe, éclairage studio doux, un seul objet centré qui remplit l’image, fond blanc uni, aucun texte, aucune lettre, aucun logo.';
const ICONS = {
  web: 'un globe terrestre souriant devant une fenêtre de navigateur', book: 'un livre ouvert magique avec des petites étoiles qui sortent', biz: 'un petit robot vert sympathique qui tient une mallette',
  travel: 'une valise de voyage avec une boussole', pray: 'une petite mosquée avec un croissant de lune doré', music: 'une note de musique avec un casque audio',
  comic: 'une bulle de bande dessinée colorée avec un éclair', game: 'une manette de jeu vidéo', teach: 'une toque de diplômé posée sur une pile de livres',
  coach: 'une pomme verte avec un ruban de mesure', bac: 'un cahier avec un crayon et une médaille dorée', cv: 'une feuille de CV avec un petit portrait et une épingle',
  mail: 'une enveloppe avec un cachet de cire', tr: 'deux bulles de dialogue colorées autour d’un petit globe', photo: 'un appareil photo rétro',
  img: 'une palette de peintre avec un pinceau', video: 'un clap de cinéma', mic: 'un microphone de studio', services: 'une boîte à outils avec une clé et un tournevis',
  invoices: 'une facture en papier avec une pièce de monnaie', loving: '',
};
mkdirSync('icone', { recursive: true });
const out = [];
for (const [k, subject] of Object.entries(ICONS)) {
  if (!subject) continue;
  let ok = false;
  for (let t = 0; t < 2 && !ok; t++) {
    try {
      const token = await login(); // il login azzera i limiti dell'account di prova
      const r = await fetch(`${BASE}/api/chat`, { method: 'POST', headers: { authorization: `Bearer ${token}`, origin: BASE, 'content-type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: `Crée une image carrée : ${subject}. ${STYLE}` }], lang: 'fr' }) });
      const raw = await r.text();
      const f = [...raw.matchAll(/\u001e([^\u001e]*)\u001e/g)].map((m) => { try { return JSON.parse(m[1]); } catch { return {}; } }).find((x) => x.type === 'image');
      if (!f?.image) { console.log(k, 'nessuna immagine', raw.replace(/\u001e[^\u001e]*\u001e/g, '').slice(0, 150)); continue; }
      const buf = f.image.startsWith('data:') ? Buffer.from(f.image.split(',')[1], 'base64') : Buffer.from(await (await fetch(f.image)).arrayBuffer());
      writeFileSync(`icone/${k}.jpg`, buf); ok = true; out.push(k); console.log(k, 'ok', buf.length);
    } catch (e) { console.log(k, 'errore', e.message); }
  }
}
console.log('FATTE', out.length, out.join(','));
