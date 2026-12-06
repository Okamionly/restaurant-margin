// Mesure mobile des 3 stations (Balance, Factures, Cuisine) et du site public.
// Cree le 2026-12-06 pour la routine quotidienne « restaumargin-stations-mobile ».
//
// L'application tourne en local (serveur Vite deja lance) ; l'API est remplacee par des
// reponses de test : aucun compte reel, aucune donnee reelle, aucun mot de passe.
// Pour chaque page et chaque format, on mesure ce qu'un restaurateur subit sur un
// telephone ou une tablette, et on prend une capture a LIRE ensuite (la mesure ne suffit pas).
//
// Usage : node scripts/mesure-mobile.mjs http://localhost:5190 [dossier-de-sortie]
// Sortie : <dossier>/mesures.json, <dossier>/resume.md, <dossier>/*.jpg
import { createRequire } from 'module';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const racine = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const require = createRequire(path.join(racine, 'client', 'package.json'));
const { chromium, devices } = require('playwright');

const origine = (process.argv[2] || 'http://localhost:5190').replace(/\/$/, '');
const sortie = process.argv[3] || path.join(racine, 'mesures-mobile');
fs.mkdirSync(sortie, { recursive: true });

export const CIBLES = [
  { nom: 'balance', chemin: '/station', app: true },
  { nom: 'factures', chemin: '/scanner-factures', app: true },
  { nom: 'cuisine', chemin: '/kitchen-mode', app: true },
  { nom: 'site-accueil', chemin: '/', app: false },
  { nom: 'site-tarifs', chemin: '/pricing', app: false },
  { nom: 'site-guide', chemin: '/blog/calcul-marge-restaurant', app: false },
  { nom: 'site-calculateur', chemin: '/outils/calculateur-marge-restaurant', app: false },
];
const FORMATS = {
  'telephone-360': { ...devices['Galaxy S9+'], viewport: { width: 360, height: 740 }, deviceScaleFactor: 2 },
  'telephone-390': { ...devices['iPhone 13'], deviceScaleFactor: 2 },
  // Samsung Galaxy Tab A9+ (cible du CLAUDE.md), en portrait.
  'tablette-800': { viewport: { width: 800, height: 1280 }, deviceScaleFactor: 1.5, isMobile: true, hasTouch: true },
};

const utilisateur = { id: 1, email: 'test@example.com', name: 'Compte de test', role: 'admin', plan: 'pro', emailVerified: true, trialEndsAt: null, createdAt: '2026-01-01T00:00:00.000Z' };
const restaurant = { id: 1, name: 'Restaurant de test', role: 'owner' };

async function brancher(page) {
  await page.route('**/api/**', (route) => {
    const u = route.request().url();
    let corps = [];
    if (/\/auth\/me/.test(u)) corps = utilisateur;
    else if (/\/restaurants(\?|$)/.test(u)) corps = [restaurant];
    else if (/\/health/.test(u)) corps = { status: 'ok' };
    route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(corps) });
  });
  await page.addInitScript(() => {
    localStorage.setItem('token', 'jeton-de-test-local');
    localStorage.setItem('selectedRestaurantId', '1');
    localStorage.setItem('cookie-consent', 'refused');
  });
}

// CHROMIUM_PATH : navigateur deja installe quand la version de Playwright du projet n'a pas le sien.
const navigateur = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const resultats = [];
for (const cible of CIBLES) {
  for (const [format, options] of Object.entries(FORMATS)) {
    const ctx = await navigateur.newContext({ ...options, serviceWorkers: 'block', locale: 'fr-FR' });
    const page = await ctx.newPage();
    const erreurs = [];
    page.on('pageerror', (e) => erreurs.push(String(e.message).slice(0, 200)));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource|ERR_|net::/.test(m.text())) erreurs.push(m.text().slice(0, 200)); });
    if (cible.app) await brancher(page);
    else await page.addInitScript(() => localStorage.setItem('cookie-consent', 'refused'));
    try { await page.goto(origine + cible.chemin, { waitUntil: 'networkidle', timeout: 45000 }); } catch {}
    await page.waitForTimeout(2500);
    // Ecran d'accueil des nouveaux comptes (le compte de test en declenche un) : masque.
    await page.addStyleTag({ content: 'div.fixed.inset-0.z-\\[200\\]{display:none!important}' }).catch(() => {});
    const m = await page.evaluate(() => {
      const W = window.innerWidth;
      const vis = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
      const nom = (e) => e.tagName.toLowerCase() + (typeof e.className === 'string' && e.className.trim() ? '.' + e.className.trim().split(/\s+/).slice(0, 3).join('.') : '');
      const clippe = (e) => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const ox = getComputedStyle(a).overflowX; if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') return true; } return false; };
      const tout = Array.from(document.body.querySelectorAll('*'));
      const debordements = [];
      for (const e of tout) { if (debordements.length >= 8) break; const r = e.getBoundingClientRect(); if (r.width > 0 && r.right > W + 1 && !clippe(e) && vis(e)) debordements.push(nom(e).slice(0, 80) + ' -> ' + Math.round(r.right) + ' px « ' + (e.innerText || '').trim().slice(0, 30) + ' »'); }
      const cliquables = Array.from(document.querySelectorAll('a, button, [role="button"], input, select, textarea')).filter(vis);
      const petites = cliquables.filter((e) => { const r = e.getBoundingClientRect(); if (e.tagName === 'A' && e.closest('p, li') && getComputedStyle(e).display === 'inline') return false; return r.height < 44 || r.width < 44; });
      const textes = tout.filter((e) => e.children.length === 0 && (e.textContent || '').trim().length > 1 && vis(e));
      const minuscules = textes.filter((e) => parseFloat(getComputedStyle(e).fontSize) < 12);
      const brut = (document.body.innerText || '').match(/\b[a-z]+\.[a-z][A-Za-z]+(\.[a-zA-Z]+)?\b/g) || [];
      return {
        url: location.pathname,
        h1: Array.from(document.querySelectorAll('h1')).filter(vis).map((e) => e.innerText.trim().slice(0, 80)),
        debordePx: document.documentElement.scrollWidth - W,
        debordements,
        ciblesTactilesSous44: petites.length,
        exemplesCibles: petites.slice(0, 6).map((e) => { const r = e.getBoundingClientRect(); return nom(e).slice(0, 50) + ' ' + Math.round(r.width) + 'x' + Math.round(r.height) + ' « ' + (e.innerText || e.getAttribute('aria-label') || '').trim().slice(0, 24) + ' »'; }),
        textesSous12px: minuscules.length,
        exemplesTextes: minuscules.slice(0, 4).map((e) => getComputedStyle(e).fontSize + ' « ' + e.textContent.trim().slice(0, 30) + ' »'),
        // Cles de traduction affichees brutes (ex. « tooltip.dashboard ») : bug visible.
        clesBrutes: [...new Set(brut.filter((x) => !/^(www|restaumargin|example)\./.test(x) && !/\.(fr|com|io|png|jpg|pdf)$/.test(x)))].slice(0, 8),
      };
    }).catch((e) => ({ erreurMesure: String(e).slice(0, 200) }));
    const capture = `${cible.nom}-${format}.jpg`;
    await page.screenshot({ path: path.join(sortie, capture), type: 'jpeg', quality: 70 }).catch(() => {});
    await page.screenshot({ path: path.join(sortie, `${cible.nom}-${format}-page.jpg`), type: 'jpeg', quality: 55, fullPage: true }).catch(() => {});
    resultats.push({ cible: cible.nom, chemin: cible.chemin, format, erreurs: [...new Set(erreurs)].slice(0, 6), capture, ...m });
    await ctx.close();
  }
}
await navigateur.close();
fs.writeFileSync(path.join(sortie, 'mesures.json'), JSON.stringify(resultats, null, 1));

const lignes = ['| Cible | Format | Débordement | Cibles < 44 px | Textes < 12 px | Erreurs JS | Clés brutes |', '|---|---|---|---|---|---|---|'];
for (const r of resultats) lignes.push(`| ${r.cible} | ${r.format} | ${r.debordePx > 2 ? '**+' + r.debordePx + ' px**' : 'non'} | ${r.ciblesTactilesSous44 ?? '?'} | ${r.textesSous12px ?? '?'} | ${r.erreurs.length} | ${(r.clesBrutes || []).length} |`);
fs.writeFileSync(path.join(sortie, 'resume.md'), lignes.join('\n') + '\n');
console.log(lignes.join('\n'));
console.log(`\nCaptures et mesures : ${sortie}`);
