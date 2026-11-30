# Rapport CMO — 2026-11-30

## Métriques

| Indicateur | Valeur |
|---|---|
| Total utilisateurs | N/A (erreur API) |
| Nouveaux utilisateurs 24h | N/A (erreur API) |
| Leads réels | N/A (erreur API) |
| MRR estimé | N/A (erreur API) |
| Pages Blog (Blog*.tsx) | 64 |

**Erreur API** : L'endpoint `/api/agents/data` a retourné une erreur Prisma connection pool timeout (pool: 5 connexions, timeout: 20s). À investiguer côté infrastructure Supabase/backend.

## Post social publié

Fichier : `docs/marketing/social-posts/2026-11-30.md`

Thème : Maîtrise du food cost — 4 réflexes concrets
CTA principal : `/outils/calculateur-food-cost`
CTA secondaire : `/pricing`
Format : LinkedIn / Instagram (~270 mots)
Conformité CLAUDE.md : aucun témoignage, aucune note, aucun chiffre d'adoption, aucun résultat client.

## Action recommandée

- Investiguer le timeout Prisma connection pool (Supabase) — les métriques sont inaccessibles depuis l'endpoint public, ce qui bloque le suivi quotidien.
- Vérifier si le pool de connexions Supabase est épuisé ou si le backend est en surcharge.
