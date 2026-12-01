# SEO Writer — 2026-12-01

## Niche ajoutée

**`bar-a-vin`** → `/guide-marge/bar-a-vin`

## Raison du choix

Parmi les 6 candidats restants (`restaurant-scolaire`, `hotel-restaurant`, `bar-a-vin`,
`salon-de-the`, `restaurant-italien`, `restaurant-asiatique`), `bar-a-vin` a été retenu car :

- Niche clairement distincte des 18 existantes : `bar-pub` est orienté consommation
  alcool généraliste ; `bar-a-vin` est centré sur la carte des vins, les vins naturels/bio,
  la marge au verre vs à la bouteille, et l'accord mets-vins — angles SEO propres.
- Requêtes cibles différenciées : « marge bar à vin », « calcul food cost vin au verre »,
  « coefficient multiplicateur vin », sans cannibalisation avec `bar-pub`.
- Problématiques métier spécifiques : pertes bouteilles ouvertes, prix d'achat vins naturels
  variables, coefficient acceptable par une clientèle avertie — 5 défis distincts.

## Contenu généré

- **NicheLanding.tsx** : entrée `bar-a-vin` avec slug, title, h1, tagline, description,
  heroSubtitle, avgMargin (68-78%), avgFoodCost (24-35%), avgCoef (3,5 à 5),
  5 challenges, 4 stats, 4 FAQ substantielles. Aucun testimonial.
- **sitemap.xml** : `<url>` ajoutée avec `<lastmod>2026-12-01</lastmod>`.
- **prerender.cjs** : entrée ajoutée avec titre et description uniques.

## Vérification

```
node scripts/verifier-preuve-sociale.cjs  → ✓ Aucune preuve sociale fabriquee detectee.
npx tsc --noEmit --skipLibCheck           → (aucune erreur)
npx vite build                            → ✓ built in 13.02s
node scripts/prerender.cjs               → [prerender] Generated 134 static HTML files (134 H1 distincts)
exit=0
```

## Commit

`b0be662` — feat(seo): nouvelle niche guide-marge/bar-a-vin — poussé sur `main`.
