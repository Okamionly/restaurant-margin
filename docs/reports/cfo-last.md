# CFO Analyse — 2026-12-18

> Données issues de `/api/agents/data` (2026-12-18T16:19Z). Rapport précédent : 2026-12-12.

## Métriques clés

| Indicateur | 2026-12-18 | 2026-12-12 | Variation |
|---|---|---|---|
| **MRR** | 0 € (Pro 0 + Business 0) | 0 € | = |
| **ARR** | 0 € | 0 € | = |
| Abonnés Pro / Business | 0 / 0 | 0 / 0 | = |
| Essais en cours | 1 | 0 | +1 |
| Utilisateurs totaux | 22 | 21 | +1 |
| Recettes | 65 | 64 | +1 |
| Ingrédients | 446 | 442 | +4 |
| Leads réels | 0 | 0 | = |
| Nouveaux inscrits 24h / 48h | 0 / 0 | 0 / 0 | = |

Conversion essai → payant : 0 abonné payant pour 1 essai en cours (0 %, échantillon de 1, non significatif).

## Alertes

1. 🔴 **Phase amorçage, focus acquisition** — MRR = 0 € (< 100 €).
2. 🔴 **Investiguer acquisition** — realLeadsCount = 0 ; 0 nouvel inscrit sur 48 h.
3. 🟠 **Conversion lente** — 1 essai pour 0 payant (1 > 5 × 0) : seuil franchi mécaniquement, à relativiser vu la taille de l'échantillon.

## Recommandations chiffrées

1. **Convertir l'essai en cours** : 1 essai actif ; le contacter avant la fin des 7 jours. Un seul abonné à 19 €/mois ferait passer le MRR de 0 à 19 € (ARR 228 €).
2. **Relancer l'acquisition** : +1 utilisateur en 6 jours (21 → 22) et 0 lead. Objectif : au moins 1 nouvelle inscription par semaine, mesurée via `newUsers24h`/`totalUsers`.
3. **Activer la base existante** : 22 comptes dont 1 seul en essai. Relancer les comptes inactifs pour obtenir de nouveaux essais ; chaque essai supplémentaire fait progresser le ratio essais/payants.

## Notification
MRR inchangé (0 € → 0 €) : aucune notification.
