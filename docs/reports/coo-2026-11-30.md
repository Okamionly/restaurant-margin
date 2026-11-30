# Rapport COO — 2026-11-30

## Santé des services

| Service  | Statut |
|----------|--------|
| database | ✅ ok  |
| ai       | ✅ ok (claude-sonnet-4-6) |
| api      | ✅ ok  |

Uptime : 2s — Temps de réponse : 1 201 ms

## Données produit

- Utilisateurs totaux : 21
- Recettes : 64 | Ingrédients : 442
- Nouveaux utilisateurs (24h) : 0 | (48h) : 0
- Abonnés Pro/Business : 0 — MRR estimé : 0 €

## CI (5 derniers runs — branche main)

| Workflow                          | Résultat | SHA     |
|-----------------------------------|----------|---------|
| CI                                | ✅ success | cf78e2c |
| CI                                | ✅ success | aa61b8d |
| Taches automatiques RestauMargin  | ✅ success | 42b0652 |
| CI                                | ✅ success | 42b0652 |
| CI                                | ✅ success | 44190c7 |

## Tâches GitHub Actions — crons.yml (6 dernières)

| Heure (UTC)         | Événement | Résultat   |
|---------------------|-----------|------------|
| 2026-11-30 08:49    | schedule  | ✅ success |
| 2026-11-30 03:27    | schedule  | ✅ success |
| 2026-11-29 21:45    | schedule  | ✅ success |
| 2026-11-29 20:46    | schedule  | ✅ success |
| 2026-11-29 18:37    | schedule  | ✅ success |
| 2026-11-29 15:55    | schedule  | ✅ success |

## Agents (dernier rapport)

| Agent | Âge dernier rapport | Statut |
|-------|---------------------|--------|
| CTO   | ~20 h               | ✅ ok  |
| CMO   | ~3 h                | ✅ ok  |
| CFO   | ~17 h               | ✅ ok  |
| QA    | ~14 h               | ✅ ok  |

Aucun agent en panne.

## Commits récents

```
cf78e2c docs(seo): rapport quotidien 2026-11-30
aa61b8d seo(sources): attributions INSEE non vérifiables retirées de 8 articles
42b0652 cmo: post + analyse 2026-11-30
44190c7 mrr: rapport hebdo
60eccb3 ceo: digest quotidien
```

## 3 actions du jour

1. **Acquisition** : 0 nouveaux utilisateurs aujourd'hui — surveiller la prochaine fenêtre de publication CMO pour relancer le funnel organique.
2. **Conversion** : 0 abonnés payants sur 21 comptes — prioriser l'activation des utilisateurs en essai (séquence onboarding / relance fin d'essai via crons).
3. **Stabilité** : temps de réponse API à 1 201 ms — vérifier si un slow query Prisma/Supabase est à l'origine ; objectif < 500 ms.
