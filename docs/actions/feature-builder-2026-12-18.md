# Feature Builder — 2026-12-18

## Fonctionnalité livrée

**Calculateur rendement matière** — Page `/rendement-matiere`

### Ce qui a été fait

- Création de `client/src/pages/RendementMatiere.tsx` (< 200 lignes)
- Ajout de l'import et de la route dans `client/src/AppLayout.tsx`
- Ajout du lien sidebar BUSINESS : `Scale` icon, label « Rendement matière »
- Ajout de `'rendement-matiere'` dans `SEGMENTS_APPLICATION` de `client/src/App.tsx`

### Fonctionnement

Saisie de N ingrédients (nom, prix brut €/kg, taux de perte %, grammage portion g).
Calculs :
- Coût net/kg = prix_brut / (1 - perte/100)
- Coût portion = coût_net/kg × grammage / 1000
- Prix de vente indicatif = coût_portion / 0,30 (food cost 30 %)
- Coefficient = prix_vente / coût_portion (≈ 3,33 à 30 %)

Tableau résultat dynamique + fourchettes de perte indicatives par catégorie (viandes, poissons, légumes racines, salades/herbes).

### Vérification

```
node scripts/verifier-preuve-sociale.cjs  → ✓ Aucune preuve sociale fabriquée détectée.
npx tsc --noEmit --skipLibCheck            → (pas d'erreurs)
npx vite build                             → ✓ built in 12.76s
node scripts/prerender.cjs                 → 134 fichiers HTML générés
exit=0
```

### Commits poussés

- `feat: add rendement-matiere calculator page`
- `docs: feature-builder log`
