# QA RestauMargin — 2026-12-07

**Date** : 2026-12-07  
**Heure** : 19:23 UTC  
**Résultat global** : ✅ Tout OK

---

## 1. Pages HTTP (15/15)

| Code | H1 | URL |
|------|----|-----|
| 200 | 1 | / |
| 200 | 1 | /pricing |
| 200 | 1 | /login |
| 200 | 1 | /demo |
| 200 | 1 | /a-propos |
| 200 | 1 | /blog |
| 200 | 1 | /blog/calcul-marge-restaurant |
| 200 | 1 | /outils/calculateur-food-cost |
| 200 | 1 | /outils/generateur-qr-menu |
| 200 | 1 | /station-produit |
| 200 | 1 | /mentions-legales |
| 200 | 1 | /cgv |
| 200 | 1 | /reactivation |
| 200 | 1 | /guide-marge/pizzeria |
| 200 | 1 | /guide-marge/brasserie |

**Pages OK** : 15/15  
**H1 manquants** : 0

---

## 2. API

| Test | Attendu | Résultat |
|------|---------|----------|
| POST /api/auth/login (mauvais mdp) | 401 | ✅ 401 |
| GET /api/health?deep=1 — database | ok | ✅ ok |
| GET /api/health?deep=1 — ai | ok | ✅ ok (claude-sonnet-4-6) |

---

## 3. CI (derniers passages sur main)

| Workflow | Conclusion | Commit | Titre |
|----------|-----------|--------|-------|
| Taches automatiques RestauMargin | success | 9b8cbc8 | Taches automatiques RestauMargin |
| CI | success | 9b8cbc8 | cfo: analyse quotidienne |
| Taches automatiques RestauMargin | success | 0c40e09 | Taches automatiques RestauMargin |
| CI | success | 0c40e09 | cto: audit quotidien |
| CI | success | 912f865 | feat(balance): cadran en tête au téléphone |

**CI rouge** : aucun

---

## Conclusion

Aucune régression détectée. Pas de notification envoyée.
