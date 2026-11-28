# CTO Audit — 2026-11-28

## Santé production : 🟢 VERT

| Service   | Statut | Détail                |
|-----------|--------|-----------------------|
| database  | ✅ ok  |                       |
| ai        | ✅ ok  | claude-sonnet-4-6     |
| api       | ✅ ok  |                       |

## CI — 🟢 VERT

- Dernière run CI `#1508` (bddd78e) : **success**
- 10/10 dernières runs CI : toutes **success**
- Aucun job rouge détecté

## Métriques

| Indicateur         | Valeur     |
|--------------------|------------|
| Pages React        | 188        |
| LOC total          | 205 259    |
| LOC api/index.ts   | 7 825      |
| Commits 24h        | 9          |
| CI runs total      | 1 508      |

## Commits 24h

```
bddd78e docs: bug-fixer log 2026-11-28
21344fa coo: operations
8d17a2d fix(routing): ajouter livraison-rentabilite dans SEGMENTS_APPLICATION
69ed863 docs(seo): rapport quotidien 2026-11-28 + CLAUDE.md (routes connectées dans AppLayout.tsx)
f8dbad7 perf(seo): AppLayout dans son propre chunk, fr.json sort du chunk d'entrée  ← perf majeure
4317e11 cmo: post + analyse 2026-11-28
f8df63b ceo: digest quotidien
450abee qa: tests quotidiens 2026-11-27 — 15/15 OK
018dbcf cfo: analyse quotidienne
```

## TODO / FIXME / HACK

Aucun balisage de dette trouvé dans client/src, api/, api-lib/.

## Dette technique — Top 3

1. **api/index.ts monolithique (7 825 LOC)** — fichier unique pour toute l'API backend. Diffs illisibles, risque de conflits en cas de travail parallèle. Priorité haute : découper par domaine (auth, ingredients, recipes, ai, mercuriale, referrals…) en modules Express séparés.

2. **188 pages React sans couverture de tests UI** — la CI compile mais ne teste pas les pages via Playwright ou équivalent. Un refactoring silencieux peut casser une page sans que la CI rouge. QA manuelle couvre aujourd'hui 15/15 scénarios mais sans automatisation.

3. **Dette silencieuse non balisée** — l'absence de TODO/FIXME peut indiquer un code propre, ou une dette non documentée. Avec 205 K LOC et 188 pages, un audit de cohérence UI (W&B, zéro slate, fonts Satoshi/General Sans) serait utile en complément.

## Refacto prioritaire

**Découper api/index.ts** : extraire chaque domaine dans `api/routes/<domain>.ts`, déjà amorcé pour `auth.ts`, `ai.ts`, `mercuriale.ts`. Reste à isoler : ingredients, recipes, food-cost, planning, notifications, settings, subscriptions. Gain en lisibilité et en testabilité.

## Événement notable

**perf(seo) f8dbad7** : AppLayout déplacé dans son propre chunk lazy. Chunk d'entrée réduit de 306,9 → 128,5 Ko bruts (gzip : 83,0 → 33,2 Ko, **−60 %**). Impact SEO et LCP significatif pour les visiteurs non connectés.
