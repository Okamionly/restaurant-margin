# Audit CTO — 2026-12-05

## Santé globale : 🟢 VERT

| Service    | État |
|------------|------|
| Database   | ✅ ok |
| AI         | ✅ ok (claude-sonnet-4-6) |
| API        | ✅ ok |
| Site web   | ✅ joignable |

Uptime : 1 j — Temps de réponse health : 1179 ms (acceptable)

## CI — 🟢 VERT

Tous les workflows récents sur `main` sont en succès :

| Run ID       | Workflow                      | Résultat | SHA     |
|--------------|-------------------------------|----------|---------|
| 47510888364  | Taches automatiques           | success  | 59bcc4c |
| 47508331390  | CI                            | success  | 59bcc4c |
| 47508188194  | CI                            | success  | 49eeb76 |
| 47508154809  | CI                            | success  | f4a9afc |
| 47497846517  | Taches automatiques           | success  | cf7a513 |
| 47492857786  | CI                            | success  | cf7a513 |

Aucun job rouge détecté.

## Métriques

| Indicateur           | Valeur    |
|----------------------|-----------|
| Pages (client/src/pages/) | 188  |
| LOC api/index.ts     | 7 825     |
| LOC total TypeScript | ~216 600  |
| Commits (24 h)       | 7         |
| TODO/FIXME/HACK      | 0         |

## Données produit (API /agents/data)

| Métrique             | Valeur |
|----------------------|--------|
| Utilisateurs totaux  | 21     |
| Recettes             | 64     |
| Ingrédients          | 442    |
| Abonnés payants      | 0      |
| Nouveaux users (24h) | 0      |
| MRR estimé           | 0 €    |

## Dette technique — Top 3

### 1. 🔴 `api/index.ts` monolithique — 7 825 LOC
Toute la logique métier et les routes sont empilées dans un seul fichier. Risque de collision entre agents, diffs illisibles, maintenabilité dégradée. Seuil critique franchi (>5 000 LOC).

**Refacto prioritaire** : extraire les routes par domaine dans `api/routes/` (ingrédients, recettes, utilisateurs, planning, etc.) en suivant le pattern déjà utilisé pour `auth.ts`, `ai.ts`, `mercuriale.ts`.

### 2. 🟠 Volume de pages — 188 fichiers dans `client/src/pages/`
Croissance rapide sans inventaire ni purge. Risque de pages orphelines (non routées, non testées, non i18nées).

**Action** : audit trimestriel des pages sans route déclarée dans App.tsx/AppLayout.tsx.

### 3. 🟡 Temps de réponse health — 1 179 ms
L'endpoint `/api/health?deep=1` répond en ~1,2 s. Pour un check de santé, c'est lent ; il effectue probablement une vraie requête DB à chaque appel.

**Action** : mettre un cache court (5 s) sur le check DB dans l'endpoint health, ou passer à un ping léger.

## Refacto prioritaire

**Découpage de `api/index.ts`** : c'est le seul chantier qui conditionne la vélocité de tous les agents. Chaque domaine > 200 LOC mérite son fichier dans `api/routes/`. Découpage suggéré : recettes, ingrédients, users, planning, fiches techniques, mercuriale (déjà fait), auth (déjà fait), ai (déjà fait).

## Derniers commits (20)

```
59bcc4c coo: operations
49eeb76 docs: bug-fixer log 2026-12-05
f4a9afc fix(ux): remplacer alert() par bannière inline dans PublicMenu
cf7a513 cmo: post + analyse 2026-12-05
bf285e5 ceo: digest quotidien
45ff100 qa: tests quotidiens 2026-12-04
eb2941d cfo: analyse quotidienne
760a681 cfo: analyse quotidienne
090e240 docs(seo): rapport quotidien 2026-12-01
16228e3 seo(boost): renforce BlogPrixVenteMenu +4 sections, +10 FAQ, seoBody prerendu
c4b6ae1 cto: audit quotidien
54353ee coo: operations
4e149fd docs: bug-fixer log 2026-12-01
f141023 fix(i18n): traduire les 6 toasts punch-in/punch-out de Planning
1b2766f docs: seo-writer log 2026-12-01 — bar-a-vin
b0be662 feat(seo): nouvelle niche guide-marge/bar-a-vin
f598cfa cmo: post + analyse 2026-12-01
b76608b ceo: digest quotidien
d3fcdb2 qa: tests quotidiens
541604b cfo: analyse quotidienne
```

---
*Généré automatiquement le 2026-12-05 par l'audit CTO quotidien.*
