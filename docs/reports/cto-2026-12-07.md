# Audit CTO — 2026-12-07

## Santé globale : 🟢 VERT

| Service    | État |
|------------|------|
| Database   | ✅ ok |
| AI         | ✅ ok (claude-sonnet-4-6) |
| API        | ✅ ok |
| Site web   | ✅ joignable |

Uptime : 1 j — Temps de réponse health : 699 ms (stable, -48 ms vs hier)

## CI — 🟢 VERT

Tous les workflows récents sur `main` sont en succès :

| Run ID       | Workflow                      | Résultat | SHA     | Titre |
|--------------|-------------------------------|----------|---------|-------|
| 47816877097  | CI                            | success  | 912f865 | feat(balance): cadran en tête |
| 47798158580  | CI                            | success  | 2a19d1d | coo: operations |
| 47783113116  | Taches automatiques           | success  | e6f7671 | — |
| 47778304697  | CI                            | success  | e6f7671 | docs(seo): rapport quotidien |
| 47777714453  | CI                            | success  | fca65d9 | seo(sources): chiffres retirés |
| 47769934403  | CI                            | success  | 1f09148 | cmo: post + analyse |
| 47768683884  | CI                            | success  | 8402c56 | mrr: rapport hebdo |
| 47754079492  | CI                            | success  | 6589505 | ceo: digest quotidien |

Aucun job rouge détecté.

## Métriques

| Métrique             | Valeur    | vs hier   |
|----------------------|-----------|-----------|
| Pages frontend       | 188       | =         |
| LOC frontend (tsx/ts)| 205 708   | —         |
| LOC api/index.ts     | 7 855     | =         |
| Commits (24 h)       | 14        | +3        |
| TODO/FIXME/HACK      | 0         | =         |

## Activité du jour — commits notables (14 commits)

- **feat(balance)** : cadran en tête au téléphone, Valider pleine largeur, textes 12 px
- **fix(balance)** : station Balance lisible au téléphone (en-tête, onglets, étapes, catégories fusionnées)
- **feat(site)** : site public utilisable au doigt — curseurs tactiles, fil d'Ariane unique, liens 44 px
- **feat(recettes)** : menu du jour entrée + plat + dessert avec fiche de création
- **chore(tablette)** : outil de mesure mobile des 3 stations + journal de bord tablette cuisine
- **seo(sources)** : chiffres non vérifiables retirés de 6 articles

Journée dense : focus UX mobile/tablette (station Balance, site public) + nouvelle feature recettes.

## Dette technique — Top 3

1. **`api/index.ts` monolithique — 7 855 LOC** (priorité haute)  
   Fichier unique contenant toutes les routes API. Risque de collisions en cas de travail multi-agent, lisibilité dégradée, difficile à maintenir. À découper en modules `api/routes/*.ts` par domaine fonctionnel.

2. **Pas de tests unitaires visibles côté frontend**  
   La CI passe mais elle ne contient pas de tests unitaires React. Toute régression de composant passe entre les mailles. Prioriser les hooks critiques (`useTranslation`, auth flow) et les calculs de marge.

3. **`lazyRetry` non vérifié dans les nouveaux imports**  
   Plusieurs pages récentes à vérifier : s'assurer que tous les imports dans `AppLayout.tsx` utilisent bien `lazyRetry` et non `React.lazy` direct, pour la résilience en cas d'erreur réseau.

## Refacto prioritaire

**Découper `api/index.ts`** : extraire les routes par domaine (recettes, balance, mercuriale, auth, ai) vers `api/routes/`. L'architecture cible existe déjà partiellement (`api/routes/auth.ts`, `mercuriale.ts`, `ai.ts`). Chaque route extraite réduit le risque de merge conflit lors des passes multi-agents simultanées.

## Conclusion

Journée productive sur l'UX mobile/tablette. Zéro dette technique TODO/FIXME dans le code. CI et santé entièrement verts. Le seul point de vigilance structurel reste `api/index.ts` dont la taille stagne à 7 855 LOC.
