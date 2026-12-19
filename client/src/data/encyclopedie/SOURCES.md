# Encyclopédie de cuisine — sources et licences

## ingredients.json

- **Source** : Table de composition nutritionnelle des aliments **Ciqual 2025**, Anses
  (Agence nationale de sécurité sanitaire de l'alimentation, de l'environnement et du travail),
  version du 19/11/2025, fichiers `alim_2025_11_03.xml` et `alim_grp_2025_11_03.xml`.
- **Dépôt officiel** : https://doi.org/10.5281/zenodo.17550133 (déposé par Ciqual / Anses).
  La page data.gouv.fr de la version 2020 renvoie vers cette nouvelle version.
- **Licence** : **CC BY 4.0** (Creative Commons Attribution 4.0 International), telle
  qu'indiquée sur le dépôt 2025. La version 2020 était publiée sur data.gouv.fr sous Licence
  Ouverte (Etalab) ; c'est la licence du dépôt 2025 qui s'applique ici. Les deux exigent
  la même chose : citer la source.
- **Mention à afficher si les données sont montrées à l'utilisateur** :
  « Source : Anses, Table de composition nutritionnelle des aliments Ciqual 2025 ».

### Ce que RestauMargin a modifié (à signaler, comme le demande CC BY)

- Seuls les **noms d'aliments** (et le code Ciqual `c`) sont repris ; aucune valeur nutritionnelle.
- Filtre : uniquement des produits bruts ou achetables par un restaurant (plats industriels,
  produits sucrés ou allégés, variantes cuites écartés).
- Noms simplifiés en nom de cuisine (ex. « Crème 30% MG, fluide, UHT » → « Crème liquide entière 30 % »).
- Ajouts rédigés par RestauMargin : synonymes, famille, unité usuelle, saisonnalité en France
  (fruits, légumes, herbes), allergènes majeurs UE quand c'est évident (indicatif : la fiche
  fournisseur fait foi).
- Les entrées marquées `x: 1` sont des **compléments de cuisine absents de Ciqual**
  (bouquet garni, sucre glace, crozets…), rédigés par RestauMargin.

Régénération : `client/scripts/encyclopedie/build_ingredients.py <dossier_ciqual> <sortie.json>`.

## recettes.json

- **Rédigé par RestauMargin** : recettes classiques de la cuisine française et de bistrot.
  Listes d'ingrédients factuelles et étapes courtes écrites pour l'application. Aucun texte
  copié d'un livre ou d'un site, aucun nom de chef, aucune citation.
- Les quantités sont indicatives.
- Source éditable : `client/scripts/encyclopedie/recettes.txt`, converti par
  `build_recettes.py`, qui refuse tout ingrédient absent de `ingredients.json`.

## Chargement

Les deux fichiers sont chargés **à la demande** (`import()` dynamique dans
`client/src/utils/encyclopedie.ts`). Ne jamais les importer statiquement : ils
grossiraient le chunk d'entrée.
