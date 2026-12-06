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
