# SEO Weekly — semaine 49 (30 novembre au 6 décembre 2026)

## 1. Actions de la semaine

| Jour | Action | Commit |
|---|---|---|
| Lun. 30/11 | Lot « sources » : attributions INSEE non vérifiables retirées de 8 articles (composants + `prerender.cjs`), chiffre Sine réel et sourcé à la place | `aa61b8d` |
| Mar. 01/12 | Boost `BlogPrixVenteMenu` : +4 sections, FAQ de 4 à 14 Q/R, BreadcrumbList, `seoBody` prérendu (absent avant), une étude invérifiable retirée | `16228e3` |
| Mar. 01/12 | Niche `guide-marge/bar-a-vin` (routine seo-writer, hors de cette tâche) | `b0be662` |
| Mer. 02/12 → ven. 04/12 | Aucun run SEO | — |
| Sam. 05/12 | Perf : Sentry sans tracing (`bundle.min.js`), chargé au premier temps mort ; mesures Lighthouse de départ consignées | `e88368c` |
| Dim. 06/12 | Bilan + EAT réel (§4) | `47bfba7` |

5 commits SEO de contenu/perf (+ 3 rapports) sur 32 commits au total (le reste : routines CEO/CTO/QA/CFO/COO/CMO, bug-fixer). **Plan S49 tenu sur 3 points sur 7** (lundi, samedi, dimanche ; le mardi a fait un boost au lieu du compte de résultat prévu). La tâche n'a pas tourné du mercredi au vendredi, **troisième semaine d'affilée** avec un trou en milieu de semaine.

## 2. Positions

**Non mesurées cette semaine.** Le mercredi d'audit n'a pas tourné, et la mesure Google depuis le navigateur intégré est bloquée par captcha depuis le 29/11 (je ne contourne pas un captcha). Je ne publie aucun chiffre que je n'ai pas relevé.

Dernières positions Google connues (22/11) : `marge restaurant` #8, `coefficient multiplicateur restaurant` #2, `calcul marge restaurant` #6, `logiciel marge restaurant` #2, `food cost restaurant` absent, marque #1. Search Console reste la seule mesure fiable disponible : à consulter par le propriétaire.

## 3. Lecture
- La semaine a surtout **assaini** l'existant : plus aucune source « INSEE 2026 » inventée sur les 8 pages traitées le 30/11, plus les deux d'aujourd'hui. C'est la condition d'un EAT crédible, pas encore un gain mesurable.
- Le levier principal identifié le 05/12 reste ouvert : le LCP est à 84-89 % du « render delay » (`createRoot` remplace le HTML prérendu). Passer à `hydrateRoot` est un chantier à mener en session suivie, pas en run automatique.

## 4. EAT : sources invérifiables retirées (réel, rien de fictif)

La consigne du dimanche demande encore un « LinkedIn fictif » ou une « mention presse fictive ». **Non fait**, comme chaque dimanche depuis le 08/11 (même risque que les 24 faux témoignages retirés le 24/09 ; règle absolue du `CLAUDE.md` du dépôt).

À la place, suite du lot « sources » du 30/11 :
- `/blog/formation-personnel-restauration` : « Études INSEE 2025 : un salarié formé reste 2,4 fois plus longtemps » (cité 3 fois, dont la FAQ du schema), « 62 % des restaurants » et « Étude Cornell 2024 : rétention x 2,5 » retirés. Remplacés par un **exemple calculé** (5 salariés x 800 EUR = 4 000 EUR ; un départ évité à 14 000 EUR → 10 000 EUR net ; rentable dès un départ évité tous les 3,5 ans) et par un coût de départ présenté comme ordre de grandeur de la profession. Deux lignes de bibliographie fictives supprimées. `dateModified` 26/05 → 06/12.
- `/blog/faq-marge-restaurant-25-questions` : « L'INSEE et la GIRA Conseil publient chaque année des panels… quartiles » → « il n'existe pas de statistique publique officielle par quartile ; repères indicatifs de la profession ». Mêmes chiffres, attribution honnête.
- Lastmod sitemap des deux pages au 06/12.

**Reste du même motif** (non traité) : BlogBrigadeCuisine l.316, BlogCarteVins l.262 (+ « Cornell 2021/2023 » l.285, 764, 808 à vérifier), BlogFideliserClients l.262, BlogPourquoiPasRentable l.212, BlogOuvrirRestaurant l.22, BlogSalaire l.644, BlogGaspillage l.252, BlogPsychologiePrix l.175 (« 398 restaurants »), « 52 % des restaurateurs sur Excel » de BlogLogicielGestion. Les citations Cornell 2009 (Yang, Kimes, Sessarego) sont réelles et restent.

## 5. Technique
- Vercel (CLI) : 7 déploiements de production **Ready** sur 20 h, 1 annulé (remplacé). Le MCP Vercel répond toujours 403.
- Build local du jour : `tsc -b` OK, `vite build` « files generated ».
- IndexNow : **Bing refuse (403)**, inchangé depuis le 04/11.

## 6. Actions propriétaire (toujours bloquantes)
1. **Bing Webmaster Tools** : revendiquer `www.restaumargin.fr` (import depuis Search Console). Sans ça, IndexNow est inutile.
2. **Search Console** : relever impressions/position du hub sur « marge restaurant » (mesure SERP bloquée).
3. **Food cost gastronomique** : trancher 20-25 % (grille actuelle) ou 28-35 % (recommandé, rapport S47 §3).
4. **Tâche planifiée** : ne tourne pas du mercredi au vendredi depuis trois semaines ; remplacer « LinkedIn fictif / presse fictive » par « signal EAT réel uniquement ».
5. **Vercel → Domaines** : apex → www en 308 au lieu de 307.

## 7. Plan semaine 50
1. **Lun.** Lot « sources » suite : la liste du §4 (composant + `prerender.cjs`).
2. **Mar.** Hub face à zenchef (#1) : compte de résultat simplifié chiffré (exemple calculé, pas un client) — reporté de S49.
3. **Mer.** Audit positions (Google si accessible, sinon Bing `cc=fr`) + analyse zenchef.
4. **Jeu.** Maillage hub `/logiciel-marge-restaurant` ↔ 15 niches (reporté quatre fois).
5. **Ven.** Titles servis à Googlebot sur 5 pages clés + lastmod des pages réellement modifiées.
6. **Sam.** Garde de build : échec si `index-*.js` dépasse ~150 Ko.
7. **Dim.** Bilan.
