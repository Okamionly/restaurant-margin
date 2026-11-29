# CTO Audit — 2026-11-29

## Santé production : 🟢 VERT

| Service   | Statut | Détail                |
|-----------|--------|-----------------------|
| database  | ✅ ok  |                       |
| ai        | ✅ ok  | claude-sonnet-4-6     |
| api       | ✅ ok  |                       |

> Temps de réponse health check : **1 209 ms** (légèrement élevé, à surveiller).

## CI — 🟢 VERT

- Dernière run CI `#1518` (14afe2e) : **success**
- 10/10 dernières runs CI : toutes **success**
- Aucun job rouge détecté

## Métriques

| Indicateur         | Valeur     |
|--------------------|------------|
| Pages React        | 188        |
| LOC total (TS/TSX) | 228 514    |
| LOC api/index.ts   | 7 825      |
| Commits 24h        | 10         |
| CI runs total      | 1 518      |
| Utilisateurs       | 21         |
| Nouveaux (24h)     | 0          |
| Abonnés payants    | 0          |
| MRR                | 0 €        |

## Commits 24h

```
14afe2e coo: operations
61230f2 docs: bug-fixer log 2026-11-29
7e26dae fix(i18n): traduire les 2 toasts hardcodés de MesParrainages
ea45248 docs(seo): rapport quotidien 2026-11-29
46e52cb seo(weekly+eat): bilan S48 + fausse attribution INSEE/FNIH retiree du hub
0a23292 cmo: post + analyse 2026-11-29
450d558 ceo: digest quotidien
f6fd452 qa: tests quotidiens
494d258 cfo: analyse quotidienne
bf6cee2 cto: audit quotidien
```

## TODO / FIXME / HACK

Aucun marqueur de dette trouvé dans le code source.

## Dette technique — Top 3

1. **`api/index.ts` : monolithe à 7 825 lignes** — toutes les routes API sont dans un seul fichier. Risque de conflits en cas de travail parallèle, temps de lecture/debug élevé. Refactoring en modules `api/routes/*.ts` prioritaire.

2. **Pages géantes** — `Recipes.tsx` (4 497 L), `Suppliers.tsx` (3 767 L), `Clients.tsx` (3 348 L), `HACCP.tsx` (3 270 L). Ces fichiers mélangent logique métier, état local et rendu. Découper en sous-composants réduirait le temps de compilation et faciliterait les tests.

3. **LOC en forte hausse** — +23 255 LOC en 24h (205 259 → 228 514). Rythme d'ajout très élevé pour un produit sans abonnés payants ; veiller à ne pas accumuler du code non utilisé.

## Refacto prioritaire

Découper `api/index.ts` en fichiers de routes séparés (`auth.ts`, `recipes.ts`, `ingredients.ts`, `suppliers.ts`, `ai.ts`, etc.). Les routes `mercuriale.ts` et `auth.ts` existent déjà — continuer la migration. Impact : lisibilité, testabilité, conflits Git réduits.

## Observations

- Fix i18n du jour (`7e26dae`) : les 2 toasts hardcodés de `MesParrainages` sont maintenant traduits — bonne hygiène.
- Fausse attribution INSEE/FNIH retirée du hub SEO (`46e52cb`) — conforme à la règle anti-preuve-sociale fabriquée du CLAUDE.md.
- Temps de réponse health check à 1 209 ms : normal sur un cold start Render/Railway mais à confirmer si récurrent sur requêtes chaudes.
