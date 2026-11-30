import crypto from 'node:crypto';
import { env, fail, getUserId, useCredit, refundCredit, getPlan, openaiHeaders, OPENAI } from './_lib.js';

// Lettura veloce: il telefono chiede prima la prima frase (parte in ~1 s), poi il resto a pezzi.
// Solo il primo pezzo conta come "lettura"; gli altri portano un gettone firmato valido 10 minuti.
const SECRET = () => env('SUPABASE_SERVICE_ROLE_KEY', '') || env('OPENAI_API_KEY', '');
const sign = (uid, ts) => crypto.createHmac('sha256', SECRET()).update(`tts|${uid}|${ts}`).digest('base64url').slice(0, 32);
const ttsToken = (uid) => { const ts = Date.now(); return `${ts}.${sign(uid, ts)}`; };
function ttsTokenOk(uid, tok) {
  const [ts, sig] = String(tok || '').split('.');
  const n = Number(ts);
  if (!n || Date.now() - n > 10 * 60e3 || Date.now() < n - 60e3 || !sig) return false;
  const a = Buffer.from(sig), b = Buffer.from(sign(uid, n));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// GET = sveglia il server (la conversazione vocale lo chiama appena si apre).
export function GET() { return new Response(null, { status: 204, headers: { 'cache-control': 'no-store' } }); }

// Sahbi legge ad alta voce una risposta (funzione Pro). Restituisce un file audio mp3.
export async function POST(request) {
  const userId = await getUserId(request);
  if (!userId) return fail('auth', 401, 'Session expirée. Recharge la page.');

  let body;
  try { body = await request.json(); } catch { return fail('bad_request', 400, 'Demande invalide.'); }
  const text = typeof body?.text === 'string' ? body.text.trim().slice(0, 3000) : '';
  if (!text) return fail('bad_request', 400, 'Rien à lire.');

  const cont = ttsTokenOk(userId, body?.token); // pezzo successivo di una lettura già contata

  // L'audio parte SUBITO, in parallelo ai controlli (si annulla se l'utente non ha diritto).
  const upstreamP = fetch(`${OPENAI}/audio/speech`, {
    method: 'POST',
    headers: openaiHeaders({ 'content-type': 'application/json' }),
    body: JSON.stringify({
      model: env('OPENAI_TTS_MODEL', 'gpt-4o-mini-tts'),
      voice: env('OPENAI_TTS_VOICE', 'alloy'),
      input: text,
      instructions: "Voix chaleureuse et amicale, débit naturel. Lis le texte dans sa propre langue et avec l'accent qui lui correspond (darija maghrébine, arabe, français, anglais...).",
      response_format: 'mp3',
    }),
  });
  const drop = () => upstreamP.then((r) => r.body?.cancel()).catch(() => {});
  if (!cont) {
    const { limits, pro } = await getPlan(userId);
    if (!pro && limits.tts <= 0) { drop(); return fail('pro', 402, 'La voix de Sahbi est réservée à Sahbi Pro.'); }
    const left = await useCredit(userId, 'tts', limits.tts);
    if (left < 0) { drop(); return fail('limit', 429, 'Limite de lectures à voix haute atteinte pour aujourd’hui.'); }
  }
  let upstream;
  try { upstream = await upstreamP; } catch { upstream = null; }
  if (!upstream?.ok || !upstream.body) {
    if (!cont) await refundCredit(userId, 'tts').catch(() => {});
    console.error('OpenAI speech error', upstream?.status);
    const { openaiAlert, alert } = await import('./_alert.js');
    if (upstream) await (openaiAlert(upstream.status, await upstream.text().catch(() => '')) || alert('speech_fail', `La voix a échoué (${upstream.status}).`, 180));
    return fail('upstream', 502, 'Impossible de lire ce message maintenant.');
  }
  return new Response(upstream.body, { headers: { 'content-type': 'audio/mpeg', 'cache-control': 'no-store', 'x-tts-token': cont ? body.token : ttsToken(userId), 'access-control-expose-headers': 'x-tts-token' } });
}
