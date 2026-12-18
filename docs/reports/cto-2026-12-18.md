# Audit CTO — 2026-12-18

## Santé production : 🟢 VERT

| Service  | Statut | Détail            |
|----------|--------|-------------------|
| database | ✅ ok  |                   |
| ai       | ✅ ok  | claude-sonnet-4-6 |
| api      | ✅ ok  |                   |
| site     | ✅ ok  | HTTP 200          |

## CI (source de vérité) : 🟢 VERT

Dernier run CI sur main : `ef79566` — success. Les 10 derniers runs (CI + Taches automatiques) sont tous `success`. Aucun job rouge.

## Métriques

| Indicateur      | Valeur    |
|-----------------|-----------|
| Pages frontend  | 188       |
| api/index.ts    | 7 856 LOC |
| TODO/FIXME/HACK | 0         |
| Commits (24 h)  | 3         |

- `ef79566` feat(ia): Claude pour tous les appels IA, Groq/NVIDIA en secours automatique
- `f032fe4` qa: tests quotidiens
- `df6b9cb` cfo: analyse quotidienne

## Dette technique — Top 3

1. `api/index.ts` (7 856 LOC) : monolithe, conflits de merge et tests difficiles.
2. `AppLayout.tsx` : sidebar, routing et état mêlés, à découper.
3. Routage IA récent (Claude principal, Groq/NVIDIA en secours) : vérifier que les tests couvrent le basculement.

## Refactoring prioritaire

Extraire `api/index.ts` par domaine vers `api/routes/<domaine>.ts` (ingrédients, recettes, abonnements), pour le ramener sous 200 lignes.

## Évaluation globale : 🟢 VERT

Aucune alerte. Données d'usage (`/api/agents/data`) : 22 comptes, 0 abonné payant.
