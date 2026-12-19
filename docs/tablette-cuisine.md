# Tablette cuisine — journal de bord

Objectif du fondateur (2026-12-06) : une tablette qui s'ouvre directement sur l'outil,
prête à l'emploi pour le cuisinier. Interface **facile au doigt, pas compliquée, mais
complète et soignée graphiquement**. Tout doit aussi marcher sur téléphone.

Cibles, dans cet ordre de priorité :

| Cible | Route | Fichier |
|---|---|---|
| Balance | `/station` | `client/src/pages/WeighStation.tsx` |
| Factures | `/scanner-factures` | `client/src/pages/InvoiceScanner.tsx` |
| Cuisine | `/kitchen-mode` | `client/src/pages/KitchenMode.tsx` |
| Site public | `/`, `/pricing`, articles, outils | `client/src/pages/Landing.tsx`, `Pricing.tsx`… |

Tenu par la routine quotidienne `restaumargin-tablette-tactile`. Mesure :
`node scripts/mesure-mobile.mjs http://localhost:5190 mesures-mobile` (serveur Vite
lancé avant ; API simulée, aucun compte réel).

## Règles d'interface tactile (non négociables)

- Zone tactile ≥ 48 × 48 px (gants, mains mouillées) ; espace ≥ 8 px entre deux boutons.
- Texte ≥ 14 px ; chiffres clés (poids, total, minuteur) très grands et lisibles à 1 m.
- Une action principale évidente par écran ; le reste dans un menu « Plus », jamais supprimé.
- Rien qui n'existe qu'au survol ; aucune bulle ou infobulle qui masque une commande.
- Contraste AA minimum, lisible sous l'éclairage d'une cuisine (thème sombre soigné).
- Confirmation avant toute action destructrice ; retour visuel immédiat à chaque appui.
- Aucun texte coupé, français accentué, aucun mot anglais dans l'interface.
- Portrait ET paysage sur Samsung Galaxy Tab A9+ (800 × 1280), téléphones 360 et 390 px.

## État de départ (mesure du 2026-12-06)

| Cible | 360 px : cibles < 44 px | 390 px | Tablette 800 px | Textes < 12 px (tablette) |
|---|---|---|---|---|
| Balance | 3 | 3 | 0 | 4 |
| Factures | 5 | 5 | **21** | 11 |
| Cuisine | 6 | 6 | **22** | 11 |
| Site accueil | 11 | 11 | 11 | 0 |
| Site guide marge | 28 | 29 | 29 | 0 |

Aucun débordement horizontal, aucune erreur JS, aucune clé de traduction brute.

Vu sur les captures (Cuisine, tablette) : une bulle d'aide masque la barre d'outils ;
le bouton « Commande » est coupé ; « Donnees demo », « Prets », « Tps moy » sans accents
ni abréviation claire.

## À construire (pistes, la routine les ordonne)

1. Mode kiosque : ouvrir directement une station (réglage « Ouvrir l'application sur… »),
   plein écran, sans menu latéral, retour protégé.
2. Cuisine : barre d'outils lisible en portrait, gros boutons de statut des commandes.
3. Factures : parcours photo → vérification → validation en 3 écrans au doigt.
4. Balance : poids géant, tare et validation en un geste.

## Journal

<!-- La routine ajoute une entrée par jour : date, cible, mesures avant → après, ce qui a changé, prochaine étape. -->

### 2026-12-06 (dimanche) — Site public

Mesure (cibles tactiles < 44 px, 360 / 390 / tablette 800) :

| Page | Avant | Après |
|---|---|---|
| Accueil | 11 / 11 / 11 | 0 / 0 / 0 |
| Tarifs | 6 / 6 / 6 | 0 / 0 / 0 |
| Guide marge | 28 / 29 / 29 | 2 / 3 / 3 |
| Calculateur marge | 4 / 4 / 4 (et 9 textes < 12 px) | 0 / 0 / 0 (0 texte < 12 px) |

Stations inchangées (Balance 3/3/0, Factures 5/5/21, Cuisine 6/6/22). Aucun débordement,
aucune erreur JS.

Ce qui a changé :
- **Curseurs tactiles** (classe `curseur-tactile` dans `index.css`) : zone de prise de 44 px,
  piste fine de 8 px, bouton rond de 28 px bordé de blanc ; simulateurs de l'accueil (vert)
  et des tarifs (noir, via `--curseur`). Avant : 8 à 16 px de haut au doigt.
- **Fil d'Ariane des articles** : il apparaissait deux fois (barre grise + hero). Le hero
  (`BlogArticleHero`) prend `filAriane={false}` sur les 61 pages qui ont déjà la barre ; la
  barre passe en 14 px avec des liens de 44 px. Les pages sans barre gardent celui du hero,
  désormais tactile.
- Sommaires des articles : lignes de 44 px. Logo de l'en-tête et du pied de page, e-mail de
  contact, lien « calculez la marge d'un plat », champs du formulaire de l'accueil (16 px sur
  téléphone : plus de zoom automatique iOS), bouton « Essai gratuit » du calculateur : 44 px.
- Calculateur : libellés de résultats 10 px gris clair (#999, contraste insuffisant) → 12 px
  #737373.
- `scripts/mesure-mobile.mjs` accepte `CHROMIUM_PATH` (le Playwright du projet n'a pas son
  navigateur dans l'environnement de la routine).

Prochaine étape : lundi Balance. Sur le site, restent dans le guide le lien « Qui sommes-nous »
de l'encadré auteur et les liens en ligne du texte ; la bulle d'assistant couvre parfois le bas
d'un paragraphe au téléphone (envisager de la replier pendant le défilement).

### 2026-12-06 (dimanche soir) — Balance, d'après la capture du téléphone du fondateur

Bugs vus sur un vrai téléphone (thème clair), invisibles à la mesure automatique (0 débordement,
3 cibles < 44 px) : la capture reste indispensable.

Corrigé dans `WeighStation.tsx` :
- En-tête : la rangée de boutons sortait de l'écran (paramètres coupé) et le statut était une
  pastille vide. Au téléphone : statut écrit sur sa ligne (« Déconnectée »), 5 boutons sur la
  suivante ; « Mode Bluetooth » sur 2 lignes → « Bluetooth ».
- Onglets : libellés tronqués → grille de 4 colonnes au téléphone (Peser, Recette, Historique,
  Rapport), libellés complets dès 640 px.
- Étapes 1 à 5 : coupées aux deux bords → réparties sur la largeur, sans icône au téléphone.
- Actions rapides écrasées par le flex (« cartes fantômes ») → `shrink-0`.
- Couleurs pâles du thème sombre illisibles en clair (catégories, onglet et étape actifs, actions
  rapides, prix) → variantes claires `text-*-700` + `dark:`.
- Catégories en double (« Légumes » et « Legumes ») → fusion par clé sans accent, libellé accentué ;
  puces de 44 px, 14 px de texte.
- Prix « 2.80 € » → « 2,80 € » (`formatEuros`, local à la page) ; liste en 12 px minimum.
- ~30 textes sans accents corrigés (pesée, ingrédient, coût théorique, pièce…).

Prochaine étape Balance (jeudi) : la liste d'ingrédients ne montre que 2-3 lignes au téléphone
sous les filtres (envisager de replier les catégories) ; le cadran garde « 0.000 » (point) ; le
cadran reste sombre en thème clair (choix à confirmer avec le fondateur).

### 2026-12-07 (lundi) — Balance : le cadran passe en tête

Mesure (Balance, 360 / 390 / tablette 800) :

| Indicateur | Avant | Après |
|---|---|---|
| Cibles tactiles < 44 px | 3 / 3 / 0 | 0 / 0 / 0 |
| Textes < 12 px | 4 / 4 / 4 | 0 / 0 / 0 |

Factures (5/5/21) et Cuisine (6/6/22) inchangées. Aucun débordement, aucune erreur JS.

Vu sur les captures AVANT : au téléphone, le cadran de poids n'apparaissait qu'après 7 bandeaux
(en-tête, onglets, étapes 1-5 sans libellé, actions rapides, recherche, consigne), donc hors de
l'écran ; Tare désactivée presque invisible ; « 0.000 » avec un point ; boutons d'unité de 32 px.

Ce qui a changé (`WeighStation.tsx`) :
- **Sous 1024 px (téléphone, tablette portrait), le cadran passe en tête** de l'onglet Peser ;
  la liste d'ingrédients et l'historique suivent. Toutes les fonctions sont conservées.
- À la place de la consigne : deux gros boutons, **« Choisir un ingrédient »** (descend à la
  recherche et l'active) et **« Pesée rapide »**. Choisir un ingrédient ramène au cadran.
- Actions : **Valider en pleine largeur (64 px)**, Tare et Effacer dessous à parts égales ;
  « Reset » → « Effacer » ; Tare désactivée lisible (opacité 50 %).
- Étapes 1-5 masquées au téléphone (simples chiffres sans libellé) ; conservées dès 640 px.
- Cadran : « 0 » en grammes, « 0,000 » sinon, virgule décimale sur les poids.
- Boutons d'unité ≥ 48 px ; statistiques du jour, historique vide, tare, catégorie et stock
  passés de 9-11 px à 12 px ; accents (Ingrédient, Pesée rapide, Aucun résultat, Définir le
  stock, Pas de stock enregistré, Le plus pesé…).

Prochaine étape Balance (jeudi) : capture avec un ingrédient sélectionné et un poids simulé
(la mesure n'a pas d'ingrédients : vérifier la carte de stock et l'aperçu sous le cadran) ;
bouton d'effacement de la recherche trop petit (≈ 22 px) ; décision du fondateur sur le cadran
sombre en thème clair.

### 2026-12-12 (samedi) — Cuisine : mode kiosque et onglets de statut

Mesure (Cuisine, 360 / 390 / tablette 800) :

| Indicateur | Avant | Après |
|---|---|---|
| Cibles tactiles < 44 px | 6 / 6 / 22 | 1 / 1 / 1 |
| Textes < 12 px | 3 / 3 / 11 | 0 / 0 / 0 |

La cible restante est le lien d'évitement « Aller au contenu principal » (invisible, clavier
seulement). Balance (0/0/0) et Factures (5/5/21) inchangées ; site inchangé. Aucun débordement,
aucune erreur JS. Captures complémentaires avec les données de démo (800, 390, 1280 paysage).

Vu sur les captures AVANT : la bulle d'aide « Affichez les fiches techniques… » masquait la barre
d'outils (bouton « Commande » coupé) ; au téléphone, la barre de navigation du bas et la bulle IA
recouvraient « Données démo » ; en portrait, les trois colonnes s'empilaient (il fallait faire
défiler toutes les « Nouvelles » pour voir ce qui était prêt) ; les actions Modifier / Scinder /
Imprimer / Supprimer n'apparaissaient qu'au survol de la souris (introuvables au doigt) ; le menu
des réglages s'ouvrait vers le haut, hors de l'écran, et était rogné ; « BUMP », « HOLD »,
« RUSH HOUR », « Prets », « Tps moy », « Donnees demo » ; « cible » en 10 px gris foncé.

Ce qui a changé :
- **Mode kiosque** (`AppLayout.tsx`, `ecranKiosque`) : sur `/kitchen-mode`, ni menu latéral, ni
  en-tête mobile, ni fil d'Ariane, ni barre du bas, ni bulle IA, ni bulle d'aide, ni enquête NPS.
  Le retour se fait par la flèche de l'écran Cuisine.
- **Onglets de statut sous 1024 px** (`KitchenMode.tsx`) : trois gros boutons de 64 px
  « Nouvelles / En cours / Prêtes » avec leur compteur et leur couleur ; une seule colonne
  affichée. On peut aussi glisser une commande sur un onglet. En paysage (≥ 1024 px), les trois
  colonnes restent côte à côte.
- **Bouton de statut d'un plat** : l'icône est complétée par la prochaine action écrite
  (« Lancer », « Prêt », « Servir ») ; 84 × 64 px.
- **Menu Plus** sur chaque carte (bouton « … » de 56 px) : Modifier, Scinder, Imprimer, Supprimer,
  libellés, 56 px. Aucune fonction supprimée.
- « BUMP » → « Tout envoyer », « Pause » → « Mettre en pause » (contraste relevé), « HOLD » →
  « PAUSE », « BUMPED » → « Envoyée », « RUSH HOUR » → « Coup de feu ».
- Réglages : bouton de 48 px libellé, menu ouvert vers le bas, entrées de 52 px ; plus de rognage.
- Barre de stats : « En prépa », « Temps moyen », « Prêts » ; « En attente » et « Prêts » masqués
  sous 1024 px (ils sont dans les onglets) — « Stats » n'est plus coupé.
- Accents : préparation, prêt, allergène(s), entrée, végétarien, œufs, crustacés, céleri,
  sésame, démo, vue complète ; noms accessibles sur les boutons icônes (son, plein écran, postes,
  tables, retour, rappel).

Prochaine étape Cuisine (mercredi) : carte au téléphone (le badge RUSH et le nom du serveur se
replient sur trois lignes ; envisager de masquer le numéro de commande sous 400 px) ; fenêtres
Nouvelle commande, Tables, Statistiques à vérifier au doigt. Prochain passage : dimanche, site.

### 2026-12-18 (vendredi) — Factures : la photo d'abord

Mesure (Factures, 360 / 390 / tablette 800) :

| Indicateur | Avant | Après |
|---|---|---|
| Cibles tactiles < 44 px | 5 / 5 / 21 | 1 / 1 / 1 |
| Textes < 12 px | 3 / 3 / 11 | 0 / 0 / 0 |

La cible restante est le lien d'évitement (invisible, clavier). Balance 0/0/0 et Cuisine 1/1/1
inchangées ; site inchangé. Aucun débordement, aucune erreur JS.

Vu sur les captures AVANT : au téléphone, la bulle d'aide « Scannez vos factures… » masquait le
titre, l'enquête NPS et la bulle « + » recouvraient les onglets, « OCR Manuel » sortait de
l'écran (onglets en `w-fit`) ; le bouton « Prendre en photo » n'apparaissait qu'après les 4
statistiques, sous la ligne de flottaison, et n'existait pas du tout sur tablette (`sm:hidden`) ;
en tablette, les 21 petites cibles venaient du menu latéral (liens de 36 px).

Ce qui a changé :
- **Écran d'accueil du scanner** (`InvoiceScanner.tsx`) : un grand bouton teal de 96 px
  « Photographier la facture » (appareil photo arrière), puis « Choisir un fichier » (64 px),
  sur téléphone ET tablette. Le glisser-déposer reste actif (texte visible dès 1024 px).
- Les 4 statistiques passent **sous** le parcours en dessous de 1024 px (inchangées au-delà).
- Onglets en grille pleine largeur, 52 px, icône au-dessus au téléphone : « Scanner »,
  « Historique », « Saisie texte » (ex « OCR Manuel », c'est un collage de texte).
- En-tête : « Ajouter une facture » (envoi multiple) → « Ajouter des factures », bouton
  secondaire de 48 px pour ne pas concurrencer la photo.
- Vérification : libellés 11 px → 12 px ; accents (Ingrédient à mettre à jour, Évolution,
  récente(s), détectée, différent, Comment ça marche) ; bouton de fermeture des alertes 48 px.
- **Stations sans bulles** (`AppLayout.tsx`, `ecranStation`) : sur `/station` et
  `/scanner-factures`, ni bulle d'aide, ni bulle « + », ni enquête NPS ; menu latéral et barre
  du bas conservés. La Cuisine reste en kiosque complet.
- Cadre commun (profite à toutes les pages) : liens du menu latéral, « Outils avancés », boutons
  thème/déconnexion et fil d'Ariane à 44 px sur écran tactile (`pointer: coarse`, inchangés à la
  souris) ; cloche 44 px ; textes 9-11 px du menu et de la barre du bas → 12 px.

Prochaine étape Factures (mardi) : capture d'une facture scannée (API simulée renvoyant des
lignes) pour juger l'écran de vérification au doigt : lignes éditables, validation en un gros
bouton en bas, et l'onglet Historique (filtres, cartes). Prochain passage : samedi, Cuisine.

### 2026-12-19 (samedi) — Cuisine : « Nouvelle commande » refaite au doigt, vrais gros boutons

Mesure (cibles tactiles < 44 px, 360 / 390 / tablette 800) :

| Page | Avant | Après |
|---|---|---|
| Cuisine | 1 / 1 / 1 | 1 / 1 / 1 (lien d'évitement invisible) |
| Site accueil, tarifs, calculateur | 18 / 18 / 18 (régression) | 0 / 0 / 0 |
| Site guide | 20 / 21 / 21 | 2 / 3 / 3 |

Balance 0/0/0 et Factures 1/1/1 inchangées. Aucun débordement, aucune erreur JS, 0 texte < 12 px.

Vu en testant (données de démo et fiches simulées, 360 et 800) :
- **Bug de fond** : la règle tactile globale de `index.css` (`button { min-height: 44px }` sous
  `pointer: coarse`) a une spécificité (0,1,1) supérieure aux classes Tailwind (0,1,0). Sur une
  vraie tablette, tous les `min-h-[64px]` / `[72px]` de la Cuisine retombaient à **44 px**
  (mesuré : 44 px pour « Envoyer en cuisine », annoncé à 72). Invisible dans le décompte « < 44 ».
- L'assistant d'accueil (« Quel type de restaurant… ») recouvrait tout l'écran Cuisine d'un
  compte neuf.
- « Nouvelle commande » : le choix des plats et le bouton d'envoi étaient sous la ligne de
  flottaison derrière serveur / priorité / notes ; liste des plats dans un cadre de 220 px qui
  défile dans la fenêtre qui défile ; aucun moyen d'ajouter un plat sans fiche technique (fenêtre
  inutilisable pour un compte sans fiches) ; quantité seulement par re-tap, suppression seule ;
  tables 1 à 12 codées en dur ; « NORMAL / RUSH », « cuisson speciale », « Commande » majuscule.
- Tablette portrait : une seule carte de 770 px de large par rangée.
- Pied de page public : liens à 40 px (régression d'un passage responsive).

Ce qui a changé :
- `index.css` : la règle des 44 px ne s'applique plus sous `[data-tactile-libre]` ; posé sur la
  racine de `KitchenMode.tsx`. Les boutons de la Cuisine ont enfin leur taille prévue (64-72 px).
- **Nouvelle commande** (`NewOrderModal`) : plein écran sous 1024 px, en 3 étapes numérotées
  — 1 Table (grille, nombre de tables du réglage), 2 Plats (recherche, tuiles 72 px avec
  compteur, **« Ajouter « … » » pour un plat libre**, lignes − / quantité / + de 52 px, la
  corbeille remplace − à 1), 3 Détails (priorité « Normale / Urgente / VIP », notes / allergies
  avec détection, serveur). **Bouton d'envoi collé en bas**, toujours visible :
  « Envoyer en cuisine · Table 7 · 4 plats » (« Envoyer · Table 7 · 4 plats » au téléphone),
  « Choisissez au moins un plat » quand il est désactivé.
- Cartes : badge « RUSH » → « URGENT » ; fenêtre Modifier : « Normale / Urgente / VIP ».
- **Grille 2 colonnes de 640 à 1023 px** (tablette portrait) ; une colonne au téléphone et par
  colonne de statut en paysage.
- `AppLayout.tsx` : pas d'assistant d'accueil sur les stations (il s'ouvre sur la page suivante).
- `PublicFooter.tsx` : liens 44 × 44 px minimum. Accents : « à votre activité » (assistant), « occupées » (Tables).

Prochaine étape Cuisine (mercredi) : en grille 2 colonnes, les lignes de plat se replient
(« En / attente », noms sur deux lignes) : passer le minuteur cible sous le nom ou masquer
l'œil dans le menu Plus sous 1024 px ; fenêtres Tables, Statistiques, Modifier et Scinder à
mesurer au doigt. **Balance et Factures** : vérifier si leurs gros boutons (Valider 64 px,
Photographier 96 px) sont eux aussi écrasés à 44 px sur tablette réelle, et poser
`data-tactile-libre` sur leur racine si la mesure reste à 0. Prochain passage : dimanche, site.
