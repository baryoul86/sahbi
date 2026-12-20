// ✍️ Documenti e firme: Sahbi scrive il documento (CV, attestazione, contratto, ricevuta…), l'utente lo corregge,
// lo firma con il dito, fa il PDF e, se serve, manda un link perché firmi un'altra persona (senza account).
// Tabella: supabase/017_documents.sql. Firma elettronica SEMPLICE (non qualificata).
import { json, fail, supabaseUrl, serviceHeaders, getPlan, isUuid } from './_lib.js';
import { textFetch } from './_claude.js';

export const FREE_DOCS_PER_MONTH = 5;
export const KINDS = {
  cv: 'Curriculum vitae (CV) moderne : coordonnées, profil en 2 lignes, expériences (poste, entreprise, dates, 2-3 réalisations), formation, compétences, langues',
  honneur: 'Déclaration sur l’honneur',
  travail: 'Attestation de travail (employeur pour un salarié)',
  location: 'Contrat de location simple (bailleur, locataire, bien, loyer, durée, dépôt de garantie)',
  procuration: 'Procuration (mandant, mandataire, pouvoirs précis, durée)',
  recu: 'Reçu de paiement (qui paie, qui reçoit, montant en chiffres et en lettres, motif)',
  service: 'Contrat de prestation de service (prestataire, client, mission, prix, délais, paiement)',
  demission: 'Lettre de démission (préavis, date de fin)',
  libre: 'Document demandé par l’utilisateur',
};
const TYPES = new Set(['h1', 'h2', 'p', 'li', 'meta']);
const SIG_MAX = 300_000; // una firma PNG è di solito 10-40 KB

const DOC_PROMPT = `Tu es Sahbi. Tu rédiges un document prêt à signer.
Réponds UNIQUEMENT en JSON : {"title": "...", "blocks": [{"t": "meta|h1|h2|p|li", "x": "texte"}]}
Règles :
- Écris dans la langue de la demande de l'utilisateur (français, arabe, anglais, italien…). Si la demande est en darija, écris en français clair.
- "meta" = petite ligne en haut (nom et adresse de l'émetteur) ; "h1" = titre du document (une seule fois) ; "h2" = section ; "p" = paragraphe ; "li" = élément de liste.
- Utilise toutes les informations données. Pour ce qui manque (numéros d'identité, adresses, montants, dates inconnues), écris exactement [À COMPLÉTER] : n'invente JAMAIS de données personnelles.
- Style simple, clair et correct juridiquement pour un document entre particuliers ou entre une entreprise et un client. Pas de faux tampons, pas de mention "certifié conforme".
- Termine (sauf pour un CV) par la ligne de lieu et date ("Fait à [ville], le [date]") — la signature sera ajoutée par l'application : n'écris pas de ligne "Signature".
- 40 blocs au maximum.`;

const clean = (s, n) => String(s ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim().slice(0, n);
export function cleanBlocks(list) {
  if (!Array.isArray(list)) return [];
  return list.slice(0, 80).map((b) => ({ t: TYPES.has(b?.t) ? b.t : 'p', x: clean(b?.x, 2000) })).filter((b) => b.x);
}
const cleanSig = (s) => (typeof s === 'string' && s.startsWith('data:image/png;base64,') && s.length <= SIG_MAX ? s : null);

const rest = (path, init = {}) => fetch(`${supabaseUrl()}/rest/v1/${path}`, { ...init, headers: serviceHeaders({ 'content-type': 'application/json', ...(init.headers || {}) }) });
async function count(path) {
  const r = await rest(path, { method: 'HEAD', headers: { prefer: 'count=exact', range: '0-0' } });
  const m = /\/(\d+)$/.exec(r.headers.get('content-range') || '');
  return r.ok && m ? Number(m[1]) : null;
}
const view = (d, origin) => ({
  id: d.id, kind: d.kind, title: d.title, blocks: d.blocks || [], created_at: d.created_at,
  owner_sig: d.owner_sig || null, owner_signed_at: d.owner_signed_at || null,
  signer_name: d.signer_name || null, signer_sig: d.signer_sig || null, signer_signed_at: d.signer_signed_at || null,
  sign_url: d.sign_token && origin ? `${origin}/sign.html?t=${d.sign_token}` : null,
});
const SETUP = 'Les documents ne sont pas encore activés (base de données à mettre à jour).';

// Scrive il documento con l'IA.
export async function makeDoc(kind, prompt, seller = {}) {
  const k = KINDS[kind] ? kind : 'libre';
  const who = Object.entries(seller).filter(([, v]) => v).map(([a, v]) => `${a}: ${v}`).join(' · ');
  const r = await textFetch({
    max_tokens: 3000,
    response_format: { type: 'json_object' },
    messages: [
      { role: 'system', content: DOC_PROMPT },
      { role: 'user', content: `Type de document : ${KINDS[k]}\n${who ? `Mon entreprise / mes coordonnées : ${who}\n` : ''}Date d'aujourd'hui : ${new Date().toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}\nDemande : ${clean(prompt, 3000) || '(aucun détail : prépare le modèle avec des [À COMPLÉTER])'}` },
    ],
  });
  if (!r?.ok) throw new Error(`ia ${r?.status}`);
  const d = await r.json();
  let o; try { o = JSON.parse(d?.choices?.[0]?.message?.content || '{}'); } catch { o = {}; }
  const blocks = cleanBlocks(o.blocks);
  if (!blocks.length) throw new Error('vide');
  return { kind: k, title: clean(o.title, 160) || blocks.find((b) => b.t === 'h1')?.x || 'Document', blocks };
}

// /api/library?docs=… (utente collegato)
export async function docsRoute(userId, request) {
  const url = new URL(request.url), q = url.searchParams, op = q.get('docs'), origin = url.origin;
  try {
    if (request.method === 'GET') {
      if (op === 'get') {
        const id = q.get('id'); if (!isUuid(id)) return fail('bad_request', 400, 'Document introuvable.');
        const r = await rest(`documents?id=eq.${id}&user_id=eq.${userId}&select=*`);
        if (!r.ok) return fail('setup', 503, SETUP);
        const d = (await r.json())[0];
        return d ? json({ doc: view(d, origin) }) : fail('not_found', 404, 'Document introuvable.');
      }
      const r = await rest(`documents?user_id=eq.${userId}&select=id,kind,title,created_at,owner_signed_at,signer_name,signer_signed_at,sign_token&order=created_at.desc&limit=50`);
      if (!r.ok) return fail('setup', 503, SETUP);
      return json({ docs: (await r.json()).map((d) => view(d, origin)) });
    }
    let b = {}; try { b = await request.json(); } catch { /* vide */ }
    if (op === 'make') {
      const { pro } = await getPlan(userId);
      if (!pro) {
        const used = await count(`documents?user_id=eq.${userId}&created_at=gte.${new Date().toISOString().slice(0, 7)}-01&select=id`);
        if (used === null) return fail('setup', 503, SETUP);
        if (used >= FREE_DOCS_PER_MONTH) return fail('limit', 429, `Tu as créé tes ${FREE_DOCS_PER_MONTH} documents gratuits de ce mois. Avec Sahbi Pro, c'est illimité.`);
      }
      let seller = {};
      try { const { getProfile } = await import('./_invoices.js'); seller = await getProfile(userId); } catch { /* niente profilo */ }
      const doc = await makeDoc(String(b.kind || ''), b.prompt, b.kind === 'cv' ? {} : seller);
      const r = await rest('documents', { method: 'POST', headers: { prefer: 'return=representation' }, body: JSON.stringify({ user_id: userId, ...doc }) });
      if (!r.ok) return fail('setup', 503, SETUP);
      return json({ doc: view((await r.json())[0], origin) });
    }
    const id = b.id; if (!isUuid(id)) return fail('bad_request', 400, 'Document introuvable.');
    const own = `documents?id=eq.${id}&user_id=eq.${userId}`;
    if (op === 'save') {
      const patch = { updated_at: new Date().toISOString() };
      if (b.title !== undefined) patch.title = clean(b.title, 160);
      if (b.blocks !== undefined) patch.blocks = cleanBlocks(b.blocks);
      if (b.sig !== undefined) { patch.owner_sig = cleanSig(b.sig); patch.owner_signed_at = patch.owner_sig ? new Date().toISOString() : null; }
      const r = await rest(own, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(patch) });
      const d = r.ok ? (await r.json())[0] : null;
      return d ? json({ doc: view(d, origin) }) : fail('not_found', 404, 'Document introuvable.');
    }
    if (op === 'share') {
      const name = clean(b.name, 120);
      if (!name) return fail('bad_request', 400, 'Écris le nom de la personne qui doit signer.');
      const r = await rest(own, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ sign_token: crypto.randomUUID(), signer_name: name, signer_sig: null, signer_signed_at: null, updated_at: new Date().toISOString() }) });
      const d = r.ok ? (await r.json())[0] : null;
      return d ? json({ doc: view(d, origin) }) : fail('not_found', 404, 'Document introuvable.');
    }
    if (op === 'delete') {
      const r = await rest(own, { method: 'DELETE' });
      return r.ok ? json({ ok: true }) : fail('not_found', 404, 'Document introuvable.');
    }
    return fail('bad_request', 400, 'Demande invalide.');
  } catch (e) {
    console.error('Documents', op, e.message);
    return fail('upstream', 502, 'Sahbi n’a pas pu préparer le document. Réessaie dans un instant.');
  }
}

// /api/library?sign=TOKEN (pubblico: la persona invitata a firmare, senza account)
export async function signRoute(request) {
  const token = new URL(request.url).searchParams.get('sign');
  if (!isUuid(token)) return fail('not_found', 404, 'Lien de signature invalide.');
  const r = await rest(`documents?sign_token=eq.${token}&select=id,title,blocks,owner_sig,owner_signed_at,signer_name,signer_sig,signer_signed_at`).catch(() => null);
  const d = r?.ok ? (await r.json())[0] : null;
  if (!d) return fail('not_found', 404, 'Ce lien de signature n’existe plus.');
  if (request.method === 'GET') return json({ title: d.title, blocks: d.blocks, owner_sig: d.owner_sig, owner_signed_at: d.owner_signed_at, signer_name: d.signer_name, signed: !!d.signer_signed_at, signer_sig: d.signer_sig, signer_signed_at: d.signer_signed_at });
  if (d.signer_signed_at) return fail('done', 409, 'Ce document est déjà signé.');
  let b = {}; try { b = await request.json(); } catch { /* vide */ }
  const sig = cleanSig(b.sig);
  if (!sig) return fail('bad_request', 400, 'Signe dans le cadre avant de valider.');
  if (b.accept !== true) return fail('bad_request', 400, 'Coche la case pour accepter le document.');
  const at = new Date().toISOString();
  const u = await rest(`documents?id=eq.${d.id}&signer_signed_at=is.null`, { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ signer_sig: sig, signer_signed_at: at, updated_at: at }) });
  return u.ok ? json({ ok: true, signed_at: at }) : fail('upstream', 502, 'La signature n’a pas pu être enregistrée. Réessaie.');
}
