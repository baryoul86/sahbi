for (const u of ['https://sahbi-git-prova-anteprima-baryoul86.vercel.app/', 'https://sahbi-git-prova-anteprima-baryoul86s-projects.vercel.app/', 'https://sahbi-git-main-baryoul86.vercel.app/', 'https://sahbi-git-main-baryoul86s-projects.vercel.app/']) {
  try { const r = await fetch(u, { redirect: 'manual' }); const t = await r.text(); console.log('PROBE', u, r.status, r.headers.get('location') || '', t.slice(0, 120).replace(/\s+/g, ' ')); } catch (e) { console.log('PROBE', u, 'ERR', e.message); }
}
