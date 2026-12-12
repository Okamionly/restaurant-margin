# Audit CTO — 2026-12-12

## Santé production : 🟢 VERT

| Service    | Statut | Détail                   |
|------------|--------|--------------------------|
| database   | ✅ ok  |                          |
| ai         | ✅ ok  | claude-sonnet-4-6        |
| api        | ✅ ok  | responseTime 677 ms      |
| site       | ✅ ok  | restaumargin.fr joignable |

## CI (source de vérité) : 🟢 VERT

Dernier run : `e6a030f` — **CI ✅ success**  
10 runs consécutifs sur main : tous `success`.  
Aucun job rouge.

## Métriques

| Indicateur         | Valeur    |
|--------------------|-----------|
| Pages frontend     | 188       |
| LOC totales (TS)   | 229 064   |
| api/index.ts       | 7 855 LOC |
| AppLayout.tsx      | 1 035 LOC |
| App.tsx            | 440 LOC   |
| Commits (24 h)     | 10        |

### Commits des dernières 24 h
- `e6a030f` feat(cuisine): mode kiosque, onglets de statut au doigt et menu Plus sur les cartes
- `ac485dc` coo: operations
- `b9b9525` docs: bug-fixer log 2026-12-12
- `4ab1e0c` fix(dlc-tracker): réinitialise le formulaire à la fermeture
- `7490f90` docs(seo): rapport quotidien 2026-12-12
- `bf74174` perf(seo): gtag.js charge après load (au lieu du head)
- `b6f1ed9` cmo: post + analyse 2026-12-12
- `795ee7a` ceo: digest quotidien
- `d6684cb` qa: tests quotidiens
- `51f202d` cfo: analyse quotidienne

## Dette technique — Top 3

1. **`api/index.ts` (7 855 LOC) — fichier monolithique critique**  
   Toute la logique API dans un seul fichier. Risque de merge conflict permanent,
   tests unitaires impossibles, onboarding difficile. Refactoring prioritaire
   en modules `api/routes/` déjà partiellement amorcé.

2. **`AppLayout.tsx` (1 035 LOC) — sidebar + routing + logique mixés**  
   La sidebar, le routing applicatif et certains états globaux cohabitent.
   À découper : `Sidebar.tsx`, `AppRoutes.tsx`, logique état dans hooks dédiés.

3. **Absence de TODO/FIXME détectés** (0 occurrences dans le scan)  
   Aucune dette marquée explicitement — ce qui peut indiquer soit un code propre,
   soit un manque de marquage des problèmes connus. À surveiller lors des reviews.

## Refactoring prioritaire

**`api/index.ts` → découpage en routes modulaires**  
Le fichier dépasse 7 800 lignes. Les routes `mercuriale`, `auth`, `ai` sont déjà
dans `api/routes/` mais la majorité de la logique reste dans le monolithe.
Plan suggéré :
- Identifier les blocs de routes par domaine (ingredients, recipes, users, subscriptions…)
- Extraire chacun en `api/routes/<domaine>.ts`
- Importer dans un `api/index.ts` réduit à < 200 lignes
- Impact : lisibilité, maintenabilité, testabilité

## Évaluation globale : 🟢 VERT

Aucune alerte critique. CI verte, production stable, 10 commits actifs en 24 h
(cadence soutenue). La dette principale reste le monolithe `api/index.ts` —
sans urgence immédiate mais à planifier avant la prochaine étape de croissance.
