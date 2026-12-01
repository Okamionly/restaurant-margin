# COO — Rapport opérations du 2026-12-01

## Santé des services

| Service  | Statut |
|----------|--------|
| Database | ✅ ok  |
| AI       | ✅ ok (claude-sonnet-4-6) |
| API      | ✅ ok  |

Uptime : 2 s au moment du check | Temps de réponse : 1266 ms

## Données produit

- Utilisateurs totaux : 21
- Recettes : 64 | Ingrédients : 442
- Nouveaux utilisateurs 24 h : 0
- Abonnés Pro : 0 | Business : 0 | Essai actif : 0
- MRR estimé : 0 €

## CI (5 derniers runs — branche main)

| Run                            | Conclusion | SHA     |
|--------------------------------|------------|---------|
| CI                             | ✅ success | 1b2766f |
| CI                             | ✅ success | b0be662 |
| CI                             | ✅ success | f598cfa |
| Taches automatiques RestauMargin | ✅ success | b76608b |
| CI                             | ✅ success | b76608b |

**Statut CI : VERT**

## Tâches GitHub Actions (crons.yml — 6 derniers runs)

| Horodatage              | Déclencheur | Résultat   |
|-------------------------|-------------|------------|
| 2026-12-01T06:53:46Z    | schedule    | ✅ success |
| 2026-12-01T02:50:50Z    | schedule    | ✅ success |
| 2026-11-30T23:15:27Z    | schedule    | ✅ success |
| 2026-11-30T23:12:23Z    | schedule    | ✅ success |
| 2026-11-30T19:49:20Z    | schedule    | ❌ failure |
| 2026-11-30T16:45:28Z    | schedule    | ✅ success |

> Un échec isolé le 30/11 à 19h49, récupéré au run suivant à 23h12. Pas de tendance alarmante.

## Agents (âge depuis dernier rapport committé)

| Agent | Âge   | Statut |
|-------|-------|--------|
| CTO   | ~20 h | ✅ ok  |
| CMO   | ~3 h  | ✅ ok  |
| CFO   | ~17 h | ✅ ok  |
| QA    | ~14 h | ✅ ok  |

Aucun agent en panne (seuil : 48 h).

## Derniers commits

```
1b2766f docs: seo-writer log 2026-12-01 — bar-a-vin
b0be662 feat(seo): nouvelle niche guide-marge/bar-a-vin
f598cfa cmo: post + analyse 2026-12-01
b76608b ceo: digest quotidien
d3fcdb2 qa: tests quotidiens
```

## 3 actions du jour

1. **Activation acquisition** — 0 nouveau utilisateur en 24 h : revoir la stratégie SEO niche (bar à vin en cours, bonne initiative CMO/seo-writer).
2. **Conversion essai → payant** — MRR = 0 € avec 21 comptes. Vérifier si l'email d'onboarding J+3 (crons) est bien envoyé et clique.
3. **Surveillance crons** — L'échec du 30/11 à 19h49 mérite investigation : consulter les logs du run GitHub Actions pour identifier la cause (quota API, timeout, erreur réseau).

