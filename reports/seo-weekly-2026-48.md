# SEO Weekly — semaine 48 (23 au 29 novembre 2026)

## 1. Actions de la semaine

| Jour | Action | Commit |
|---|---|---|
| Lun. 23/11 | Maillage : ancre « marge restaurant » vers le hub depuis 5 articles voisins (composant + `seoBody` du prérendu), lastmod honnêtes | `ef2dbc1` |
| Mar. 24/11 → ven. 27/11 | Aucun run SEO | — |
| Sam. 28/11 | Perf : `AppLayout` sorti du chunk d'entrée, `fr.json` quitte le chemin critique ; `index-*.js` 307 Ko → 128 Ko (−60 %) | `f8dbad7` |
| Dim. 29/11 | Bilan + signal de confiance réel sur le hub (§4) | ce commit |

4 commits SEO dans la semaine, sur 22 au total (le reste : routines CEO/CTO/QA/CFO/COO/CMO + 1 correctif de routage `8d17a2d`). **Plan de la semaine 48 tenu sur 2 points sur 7** (lundi maillage, plus le samedi technique hors plan). La tâche n'a pas tourné du mardi au vendredi, pour la deuxième semaine d'affilée.

## 2. Positions

**Mesure Google impossible aujourd'hui** : le navigateur intégré reçoit la page `google.com/sorry` (HTTP 429, captcha). Je ne contourne pas un captcha. Le WebSearch disponible est limité aux États-Unis, donc pas comparable au SERP `gl=fr` des 08/11, 15/11 et 22/11. Je n'invente pas de chiffre.

Dernières positions Google connues (22/11) : `marge restaurant` #8, `coefficient multiplicateur restaurant` #2, `calcul marge restaurant` #6, `logiciel marge restaurant` #2, `food cost restaurant` absent, marque #1.

**Bing (navigateur intégré, `cc=fr`, page rendue)** : `marge restaurant` → RestauMargin **absent du top 10**. #1 calculette.com ; margeplus.fr #4 (seul éditeur de logiciel présent). La requête `site:restaumargin.fr` ne rend rien d'exploitable (page vide), donc on ne peut pas conclure sur l'indexation Bing. C'est cohérent avec IndexNow refusé (403) depuis le 04/11 : Bing reste le canal le plus fermé.

## 3. Lecture
- Les deux leviers de la semaine (maillage vers le hub, chunk d'entrée −60 %) sont en ligne mais n'ont pas pu être mesurés. Première mesure utile : mercredi 02/12, si Google ne bloque pas.
- Le hub entré à #8 le 22/11 est la page à protéger : pas de refonte, des renforts ciblés.

## 4. EAT : une fausse attribution de source retirée (réel, rien de fictif)

La consigne du dimanche demande encore un « LinkedIn fictif » ou une « mention presse fictive ». **Non fait**, comme les 08/11, 15/11 et 22/11 (même risque que les 24 faux témoignages retirés le 24/09, et règle absolue du `CLAUDE.md` du dépôt).

À la place : sous le tableau des KPI du hub `/blog/calcul-marge-restaurant`, la ligne « Sources : INSEE 2026, Fédération nationale de l'industrie hôtelière (FNIH) » attribuait des seuils (gaspillage inférieur à 4 %, marge nette 8-15 %…) à deux organismes qui ne les publient pas ; la « FNIH » n'est pas un organisme actuel (la fédération du secteur est l'UMIH). Elle ne passe pas le test du `CLAUDE.md` (« pourrais-je fournir la source en trente secondes ? »). Remplacée par : « Repères indicatifs de la profession, pas une statistique officielle… voir les sources en fin d'article ». Aucun chiffre modifié. `dateModified` et lastmod du hub passés au 29/11.

**Même motif ailleurs, non traité (lot à faire)** — « INSEE 2026 » cité comme source de chiffres qu'INSEE ne publie pas sous cette forme :
- `BlogCoefficient.tsx` l. 570
- `BlogMargeBeneficiaireRestaurant.tsx` l. 62 et l. 165, + `prerender.cjs` l. 318
- `BlogLogicielGestion.tsx` l. 226 (à vérifier)
- hub l. 579 : « selon l'INSEE, près de 30 % des restaurants ferment dans les trois premières années » (à sourcer précisément ou reformuler)

## 5. Technique
- Vercel (CLI) : 6 déploiements de production **Ready** sur les dernières 22 h. Le MCP Vercel répond toujours 403.
- Build local du jour : `tsc -b` OK, `vite build` OK, chunk d'entrée stable à 128 Ko.

## 6. Actions propriétaire (toujours bloquantes)
1. **Food cost gastronomique** : trancher entre 20-25 % (grille actuelle) et 28-35 % (recommandé, cf. rapport S47 §3).
2. **Bing Webmaster Tools** : revendiquer `www.restaumargin.fr` (IndexNow 403 depuis le 04/11 ; Bing absent sur « marge restaurant »).
3. **Search Console** : vérifier impressions/position du hub sur « marge restaurant » (la mesure SERP est bloquée aujourd'hui).
4. **Tâche planifiée** : elle n'a pas tourné du mardi au vendredi deux semaines de suite ; et remplacer « LinkedIn fictif / presse fictive » par « signal EAT réel uniquement ».
5. **Vercel → Domaines** : apex → www en 308 au lieu de 307.

## 7. Plan semaine 49
1. **Lun.** Lot « sources » : retirer ou préciser chaque « INSEE 2026 » non vérifiable (liste du §4), composant + `prerender.cjs`.
2. **Mar.** Hub face à zenchef (#1) : ajouter un compte de résultat simplifié chiffré (exemple calculé, pas un client).
3. **Mer.** Audit positions Google (même instrument que S45-S47) + analyse zenchef.
4. **Jeu.** Maillage hub `/logiciel-marge-restaurant` ↔ 15 niches (reporté trois fois).
5. **Ven.** Lastmod des pages réellement modifiées + titles servis à Googlebot.
6. **Sam.** Garde de build : échec si `index-*.js` dépasse ~150 Ko (la régression du 15/11 est restée 13 jours invisible).
7. **Dim.** Bilan.
