# Rapport QA — 2026-12-06

## Pages HTTP — 15/15 OK

| Code | H1 | URL |
|------|----|-----|
| 200  | 1  | / |
| 200  | 1  | /pricing |
| 200  | 1  | /login |
| 200  | 1  | /demo |
| 200  | 1  | /a-propos |
| 200  | 1  | /blog |
| 200  | 1  | /blog/calcul-marge-restaurant |
| 200  | 1  | /outils/calculateur-food-cost |
| 200  | 1  | /outils/generateur-qr-menu |
| 200  | 1  | /station-produit |
| 200  | 1  | /mentions-legales |
| 200  | 1  | /cgv |
| 200  | 1  | /reactivation |
| 200  | 1  | /guide-marge/pizzeria |
| 200  | 1  | /guide-marge/brasserie |

**H1 manquants** : aucun (13/13 pages prerendues OK)

## API

| Test | Attendu | Résultat |
|------|---------|----------|
| POST /api/auth/login (mauvais mdp) | 401 | ✅ 401 |
| GET /api/health?deep=1 — database | ok | ✅ ok |
| GET /api/health?deep=1 — ai | ok | ✅ ok (claude-sonnet-4-6) |

## CI — derniers passages sur main

| Workflow | Conclusion | Commit | Titre |
|----------|-----------|--------|-------|
| Taches automatiques RestauMargin | ✅ success | c0b01c4 | Taches automatiques RestauMargin |
| CI | ✅ success | c0b01c4 | fix(balance): station Balance lisible au téléphone |
| CI | ✅ success | 9ad22b3 | cfo: analyse quotidienne |
| Taches automatiques RestauMargin | ❌ failure | 7eea269 | Taches automatiques RestauMargin |
| CI | ✅ success | 7eea269 | feat(site): site public utilisable au doigt |

Dernier commit `c0b01c4` : CI ✅ success — aucune régression.

## Synthèse

**Statut : TOUT OK** — aucune régression détectée.
