# Audit CTO — 2026-12-06

## Santé globale : 🟢 VERT

| Service    | État |
|------------|------|
| Database   | ✅ ok |
| AI         | ✅ ok (claude-sonnet-4-6) |
| API        | ✅ ok |
| Site web   | ✅ joignable |

Uptime : 1 j — Temps de réponse health : 747 ms (bon, -432 ms vs hier)

## CI — 🟢 VERT

Tous les workflows récents sur `main` sont en succès :

| Run ID       | Workflow                      | Résultat | SHA     | Titre |
|--------------|-------------------------------|----------|---------|-------|
| 47644001207  | CI                            | success  | 3624fc8 | docs(seo): bilan semaine 49 |
| 47643925243  | CI                            | success  | 47bfba7 | seo(eat): sources retirées |
| 47637393437  | CI                            | success  | 086fcd3 | coo: operations |
| 47637237538  | CI                            | success  | c553ba7 | docs: bug-fixer log |
| 47637192613  | CI                            | success  | ed237a8 | fix(ux): DlcTracker confirmation inline |
| 47625373549  | Taches automatiques           | success  | 1cf382c | — |
| 47621697072  | CI                            | success  | 1cf382c | cmo: post + analyse |

Aucun job rouge détecté.

## Métriques

| Indicateur         | Valeur     | Évolution |
|--------------------|------------|-----------|
| Pages              | 188        | stable    |
| LOC TypeScript     | ~228 800   | +~500 est. |
| api/index.ts       | 7 825 LOC  | ↑ problème |
| AppLayout.tsx      | 1 025 LOC  | stable    |
| App.tsx            | 440 LOC    | stable    |
| Commits (24 h)     | 12         | actif     |
| TODO/FIXME/HACK    | 0          | ✅ propre  |

## Dette technique — Top 3

### 1. 🔴 `api/index.ts` : 7 825 LOC — fichier monolithique critique

Le backend entier tient dans un seul fichier. Toute évolution nécessite de naviguer dans ~8 000 lignes. Risque élevé de régressions croisées, diffs illisibles, merge conflicts, et impossibilité de tester un module isolément.

**Refacto prioritaire :** découper en modules `api/routes/*.ts` (auth, ingredients, recipes, orders, ai, mercuriale, etc.). L'infrastructure de routage Express est déjà présente dans `api/routes/` pour 3 domaines — étendre le pattern.

### 2. 🟠 `AppLayout.tsx` : 1 025 LOC — composant layout surchargé

Contient à la fois la sidebar, la topbar, la gestion des abonnements et le routage de l'espace connecté. Un split en `Sidebar.tsx`, `Topbar.tsx` + `AppLayout.tsx` (routing seul) allégerait la charge de modification.

### 3. 🟡 Croissance rapide du nombre de pages (188)

Sans inventaire ni convention de dépréciation, des pages obsolètes ou redondantes peuvent s'accumuler. Aucun TODO/FIXME trouvé — signe positif, mais une passe d'inventaire trimestrielle est recommandée.

## Refacto prioritaire

**Découper `api/index.ts`** en fichiers de routes thématiques.

Plan minimal (sans régression) :
1. Extraire les routes `/api/ingredients` → `api/routes/ingredients.ts`
2. Extraire les routes `/api/recipes` → `api/routes/recipes.ts`
3. Extraire les routes `/api/orders` → `api/routes/orders.ts`
4. `api/index.ts` ne conserve que le bootstrap Express + `app.use()`

Chaque extraction est testable indépendamment par la CI. Estimation : 4–6 h de travail, 0 régression fonctionnelle si les chemins de routes sont préservés.

## Résumé

- Site : opérationnel, temps de réponse en amélioration
- CI : verte, 12 commits pushés en 24 h (rythme soutenu)
- Code : propre (0 TODO), mais `api/index.ts` à 7 825 LOC est le principal frein à la vélocité future
