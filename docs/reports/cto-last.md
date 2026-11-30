# Audit CTO — 2026-11-30

## Santé : 🟢 VERT

| Service     | Statut |
|-------------|--------|
| database    | ✅ ok  |
| ai          | ✅ ok (claude-sonnet-4-6) |
| api         | ✅ ok  |
| site public | ✅ joignable |

Uptime : 2 s (redémarrage récent), responseTime health : 1272 ms.

## CI — 🟢 VERT

10 derniers runs sur `main` : tous **success**.
Dernier commit : `c982a80` — coo: operations.

## Métriques

| Métrique | Valeur |
|---|---|
| Pages client | 188 |
| LOC total TypeScript | ~216 345 |
| LOC api/index.ts | 7 825 |
| Commits dernières 24 h | 10 |
| Utilisateurs totaux | 21 |
| Abonnés payants | 0 |
| MRR | 0 € |
| Recettes enregistrées | 64 |
| Ingrédients | 442 |

## TODO / FIXME / HACK

Aucun marqueur trouvé dans le code source. ✅

## Dette technique — Top 3

1. **api/index.ts à 7 825 lignes** — fichier monolithique critique. À découper en modules par domaine (auth, recettes, fournisseurs, IA, mercuriale…). Risque de collision de routes et de maintenabilité dégradée.

2. **188 pages React** — volume important. Vérifier que le lazy loading est appliqué systématiquement et auditer la taille des chunks bundle.

3. **responseTime 1272 ms sur /health?deep=1** — latence élevée pour un endpoint de santé. Probablement DB + IA testés en série. Passer en parallel ou mettre en cache 30 s.

## Refacto prioritaire

**Découpage de api/index.ts** : 7 825 lignes = risque de dette le plus élevé. Extraire chaque domaine en `api/routes/<domaine>.ts` et ne laisser dans `index.ts` que le bootstrap Express + middlewares.

## Incidents / alertes

Aucun.
