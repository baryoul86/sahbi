// 💬 Bande dessinée (Pro): UNA sola immagine con tutte le vignette (personaggi uguali in ogni vignetta),
// senza testo; i balloon li aggiunge Sahbi sopra il disegno (arabo, darija, francese sempre scritti giusti).

export const COMIC_TOOL = {
  type: 'function',
  function: {
    name: 'create_comic',
    description: "Crée la bande dessinée (4 ou 6 vignettes) à partir de l'histoire. Appelle-le dès que l'idée est claire, sans demander de confirmation.",
    parameters: {
      type: 'object',
      properties: {
        title: { type: 'string', description: "Titre de la BD, dans la langue de l'utilisateur (max 40 caractères)." },
        lang: { type: 'string', description: "Langue des bulles: 'ar' (arabe ou darija en lettres arabes), 'fr', 'en', 'it', 'es'… Celle de l'utilisateur, sauf s'il en demande une autre." },
        style: { type: 'string', description: "Style du dessin EN ANGLAIS, avec des mots génériques (ex. 'colorful manga style, clean line art', 'Franco-Belgian comic style, ligne claire', 'cute children's book cartoon, soft colors', 'watercolor comic')." },
        characters: { type: 'string', description: "EN ANGLAIS: description visuelle précise et FIXE de chaque personnage (âge, visage, cheveux, vêtements et couleurs, accessoires), pour qu'il soit identique dans toutes les vignettes." },
        setting: { type: 'string', description: 'EN ANGLAIS: lieu, époque, ambiance et lumière communs.' },
        panels: {
          type: 'array', minItems: 4, maxItems: 6,
          description: '4 vignettes (histoire courte) ou 6 (histoire plus longue). Une vraie histoire: début, problème, rebondissement, fin drôle ou touchante.',
          items: {
            type: 'object',
            properties: {
              scene: { type: 'string', description: 'EN ANGLAIS: ce qu’on voit (qui, action, expression, cadrage: plan large, gros plan…). Pas de texte.' },
              caption: { type: 'string', description: "Narration courte dans la langue des bulles (optionnel, max 80 caractères)." },
              bubbles: {
                type: 'array', maxItems: 2,
                items: { type: 'object', properties: { who: { type: 'string', description: 'Nom du personnage qui parle.' }, text: { type: 'string', description: 'Réplique courte (max 70 caractères), dans la langue des bulles.' } }, required: ['text'] },
              },
            },
            required: ['scene'],
          },
        },
      },
      required: ['title', 'lang', 'style', 'characters', 'panels'],
    },
  },
};

export const COMIC_MODE = `
MODALITÀ BANDE DESSINÉE (riservata a Sahbi Pro): l'utente racconta un'idea e Sahbi crea una BD di 4 o 6 vignette.
- Se l'idea è chiara (anche in una frase) chiama SUBITO create_comic, senza domande e senza conferma. Se manca tutto, UNA sola domanda: "Racconta-mi l'idea in una frase (chi, dove, cosa succede)".
- Scrivi TU una vera storia: inizio, problema, colpo di scena, finale divertente o commovente. Battute corte e naturali, nella lingua dell'utente (darija in lettere arabe se scrive in darija; se scrive darija in lettere latine usa le lettere latine e lang 'fr').
- Personaggi: descrizione fissa e dettagliata in inglese in "characters" (stessi vestiti e colori in tutte le vignette). Niente personaggi protetti (Topolino, Naruto, Spider-Man…): crea personaggi originali ispirati allo stile richiesto.
- Contenuti adatti a tutti; niente violenza esplicita, niente contenuti sessuali, niente persone reali famose.
- Prima della BD: al massimo 1 frase. Dopo la BD, il server aggiunge la guida "Et maintenant ?" (pubblicare e vendere): non ripeterla.
- Modifiche ("cambia la fine", "più divertente", "in arabo", "stile manga"): richiama create_comic con la storia completa aggiornata.
- Se l'utente chiede come PUBBLICARE o VENDERE la sua BD, dai una guida concreta passo passo: Instagram e TikTok (carosello, una vignetta per immagine, hashtag), gruppi Facebook, Webtoon Canvas (gratuito, a episodi), raccolta in PDF venduta su Gumroad o Etsy, libro per bambini stampato su richiesta con Amazon KDP (dichiarare che le immagini sono create con l'IA, come chiede KDP), stampa da una tipografia locale per scuole o regali. Consiglia di fare una serie con lo stesso personaggio e un nome riconoscibile.
- In questa chat non si creano immagini singole né video: per quelli l'utente va nella chat normale.
`;

const clip = (v, n) => String(v || '').replace(/\s+/g, ' ').trim().slice(0, n);

// Argomenti del modello → dati puliti per il disegno e per i balloon.
export function comicData(a = {}) {
  const panels = (Array.isArray(a.panels) ? a.panels : []).slice(0, 6).map((p) => ({
    scene: clip(p?.scene, 400),
    caption: clip(p?.caption, 90),
    bubbles: (Array.isArray(p?.bubbles) ? p.bubbles : []).slice(0, 2).map((b) => ({ who: clip(b?.who, 24), text: clip(b?.text, 90) })).filter((b) => b.text),
  })).filter((p) => p.scene);
  if (panels.length < 4) return null;
  const n = panels.length >= 6 ? 6 : 4;
  const lang = clip(a.lang, 5).toLowerCase() || 'fr';
  return {
    title: clip(a.title, 50) || 'BD',
    lang, dir: /^(ar|fa|ur|he)/.test(lang) ? 'rtl' : 'ltr',
    style: clip(a.style, 200) || 'colorful comic book style, clean line art',
    characters: clip(a.characters, 900), setting: clip(a.setting, 300),
    panels: panels.slice(0, n), cols: 2, rows: n / 2,
  };
}

// Prompt per una sola immagine con la griglia di vignette (nessuna lettera: i testi li mette Sahbi).
export function comicPrompt(c) {
  const pos = c.rows === 2 ? ['top-left', 'top-right', 'bottom-left', 'bottom-right'] : ['top-left', 'top-right', 'middle-left', 'middle-right', 'bottom-left', 'bottom-right'];
  const order = c.dir === 'rtl' ? 'Reading order is right-to-left (Arabic manga order): panel 1 is top-RIGHT, panel 2 top-LEFT, and so on row by row.' : 'Reading order is left-to-right, row by row.';
  const P = c.dir === 'rtl' ? pos.map((x) => x.replace('left', 'L').replace('right', 'left').replace('L', 'right')) : pos;
  return [
    `A single comic book page: exactly ${c.panels.length} panels arranged in a grid of 2 columns and ${c.rows} rows, all panels the same size, separated by clean white gutters with thin black panel borders.`,
    `Art style: ${c.style}. High quality, expressive faces, consistent colors and lighting.`,
    c.characters ? `Characters (they must look EXACTLY the same in every panel: same face, hair, clothes and colors): ${c.characters}` : '',
    c.setting ? `Setting: ${c.setting}` : '',
    order,
    ...c.panels.map((p, i) => `Panel ${i + 1} (${P[i]}): ${p.scene}`),
    'In EVERY panel keep the top 25% of the panel calm and simple (sky, wall or plain background) so speech bubbles can be added later.',
    'IMPORTANT: absolutely NO text anywhere: no letters, no words, no numbers, no speech bubbles, no captions, no sound effects, no signs with writing, no logo, no signature.',
  ].filter(Boolean).join('\n');
}

const GUIDE = {
  fr: "📣 **Et maintenant ?**\n1. **Télécharge** ta BD (bouton ⬇️) ou **partage-la** directement.\n2. **Publie** sur Instagram ou TikTok : une vignette par image en carrousel, avec 5-10 hashtags (#bd #comics #darija…).\n3. **Fais une série** : même personnage, un épisode par semaine → les gens reviennent.\n4. **Vends** : un recueil en PDF sur Gumroad ou Etsy, un livre pour enfants imprimé avec Amazon KDP (indique que les images sont faites avec l'IA), ou des cadeaux imprimés chez un imprimeur.\nDis-moi « publier » ou « vendre » et je te guide pas à pas. Tu veux changer la fin, la langue ou le style ?",
  it: "📣 **E adesso?**\n1. **Scarica** la tua BD (pulsante ⬇️) o **condividila** subito.\n2. **Pubblica** su Instagram o TikTok: una vignetta per immagine in carosello, con 5-10 hashtag.\n3. **Fai una serie**: stesso personaggio, un episodio a settimana → la gente torna.\n4. **Vendi**: una raccolta in PDF su Gumroad o Etsy, un libro per bambini stampato con Amazon KDP (indica che le immagini sono fatte con l'IA), o regali stampati in tipografia.\nScrivimi « pubblicare » o « vendere » e ti guido passo passo. Vuoi cambiare la fine, la lingua o lo stile?",
  en: "📣 **What's next?**\n1. **Download** your comic (⬇️ button) or **share** it right away.\n2. **Post** on Instagram or TikTok: one panel per image as a carousel, with 5-10 hashtags.\n3. **Make a series**: same character, one episode a week → people come back.\n4. **Sell**: a PDF collection on Gumroad or Etsy, a children's book printed with Amazon KDP (disclose that the images are AI-made), or printed gifts at a print shop.\nTell me “publish” or “sell” and I'll guide you step by step. Want to change the ending, language or style?",
  ar: "📣 **وماذا بعد؟**\n1. **حمّل** قصتك المصورة (زر ⬇️) أو **شاركها** مباشرة.\n2. **انشرها** على إنستغرام أو تيك توك: كل مربع في صورة (كاروسيل) مع 5-10 هاشتاغات.\n3. **اصنع سلسلة**: نفس الشخصية، حلقة كل أسبوع ← الناس يرجعون.\n4. **بِعها**: مجموعة PDF على Gumroad أو Etsy، كتاب أطفال مطبوع عبر Amazon KDP (صرّح أن الصور مصنوعة بالذكاء الاصطناعي)، أو هدايا مطبوعة عند مطبعة.\nقل لي « نشر » أو « بيع » ونرشدك خطوة بخطوة. تحب تبدّل النهاية، اللغة أو الأسلوب؟",
};
export const comicGuide = (lang) => GUIDE[String(lang || '').slice(0, 2)] || GUIDE.fr;
