import React from 'react';
import SEOHead from '../components/SEOHead';
import PublicHeader from '../components/public/PublicHeader';
import BlogAuthor from '../components/BlogAuthor';
import PublicFooter from '../components/public/PublicFooter';

const jsonLd = {
  '@context': 'https://schema.org',
  '@type': 'Article',
  headline: 'Calcul du prix de vente d\'un menu restaurant : la méthode rentable',
  description: 'Comment calculer le prix d\'une formule entrée-plat-dessert avec le food cost pondéré, la règle des trois contraintes et la psychologie du prix fixe.',
  datePublished: '2026-09-25',
  dateModified: '2026-12-01',
  mainEntityOfPage: 'https://www.restaumargin.fr/blog/prix-vente-menu-restaurant-methode',
  author: { '@type': 'Organization', name: 'RestauMargin' },
  publisher: { '@type': 'Organization', name: 'RestauMargin', url: 'https://www.restaumargin.fr' },
};

const faqItems: { q: string; a: string }[] = [
  {
    q: 'Quel food cost cible pour une formule à moins de 15 € ?',
    a: 'À 14,90 € HT, votre budget matières est 4,47 € (30 %). C\'est faisable avec une entrée froide simple (1,20 €), un plat bistro sans protéine noble (2,80 €) et un dessert basique (0,90 €). Négociez vos volumes avec vos fournisseurs.',
  },
  {
    q: 'Faut-il changer le prix de la formule selon les saisons ?',
    a: 'Plutôt que de changer le prix affiché, adaptez les composantes : substituez les ingrédients hors-saison par des produits au coût bas en ce moment. Le prix reste stable ; le food cost reste maîtrisé.',
  },
  {
    q: 'Comment gérer un fournisseur qui augmente ses tarifs en cours d\'année ?',
    a: 'Recalculez le food cost pondéré à chaque hausse supérieure à 5 %. Si le food cost dépasse 32 %, ajustez sous 30 jours : reformuler, renégocier ou répercuter la hausse sur le prix.',
  },
  {
    q: 'Puis-je inclure le fromage comme composante d\'une formule 4 temps ?',
    a: 'Oui, mais un plateau de fromages représente souvent 2,00 à 2,80 € de coût matière. Intégrez-le dans le calcul : une formule à 4 temps n\'est rentable que si le prix de vente absorbe ce surcoût ou si les autres composantes sont allégées.',
  },
  {
    q: 'Comment calculer le prix de vente d\'un plat à partir de son coût matière ?',
    a: 'Divisez le coût matière par votre food cost cible exprimé en décimal, ce qui revient à le multiplier par le coefficient. Un plat à 4,20 € de matières avec un food cost cible de 30 % : 4,20 / 0,30 = 14,00 € HT, soit 15,40 € TTC avec la TVA à 10 %. Arrondissez ensuite au prix psychologique (15,50 € ou 15,90 €).',
  },
  {
    q: 'Quel coefficient multiplicateur appliquer en restauration ?',
    a: 'Le coefficient est l\'inverse du food cost : 30 % donne 3,33, 28 % donne 3,57, 25 % donne 4. Appliquez-le au coût matière pour obtenir le prix HT. Un coefficient unique sur toute la carte est une simplification : les desserts et les entrées supportent un coefficient plus élevé que les plats à protéine noble.',
  },
  {
    q: 'Le prix de vente se calcule-t-il en HT ou en TTC ?',
    a: 'Toujours en HT. La TVA collectée n\'est pas à vous : elle est reversée à l\'État. Calculez le food cost sur le prix HT, puis ajoutez la TVA applicable (10 % pour la consommation sur place, 20 % pour les boissons alcoolisées) pour obtenir le prix affiché.',
  },
  {
    q: 'Comment ventiler une formule qui contient une boisson alcoolisée ?',
    a: 'Une formule qui mélange des taux de TVA différents doit être ventilée : la part correspondant à la boisson alcoolisée est soumise à 20 %, le reste à 10 %. Votre logiciel de caisse doit permettre cette ventilation ; à défaut, rapprochez-vous de votre expert-comptable.',
  },
  {
    q: 'Faut-il inclure la main-d\'œuvre dans le prix de vente d\'un plat ?',
    a: 'Le food cost ne mesure que les matières. Pour intégrer la main-d\'œuvre, suivez le prime cost (matières + personnel), qui doit rester autour de 60 à 65 % du chiffre d\'affaires. Un plat à fort temps de préparation mérite un food cost cible plus bas pour compenser.',
  },
  {
    q: 'À quelle fréquence recalculer le prix de mes formules ?',
    a: 'À chaque changement de carte, à chaque hausse fournisseur supérieure à 5 % sur un ingrédient majeur, et au minimum une fois par trimestre. Avec des fiches techniques à jour, le recalcul prend quelques minutes.',
  },
  {
    q: 'Une formule moins chère que la carte fait-elle forcément perdre de l\'argent ?',
    a: 'Non. La remise est souvent financée par un plat du jour à food cost bas, une entrée et un dessert à faible coût matière, et une production simplifiée. Ce qui compte est le food cost pondéré de la formule et le volume additionnel qu\'elle génère, pas l\'écart affiché avec la carte.',
  },
  {
    q: 'Comment fixer le prix d\'un plat du jour qui change chaque jour ?',
    a: 'Fixez un prix stable et un budget matières maximal (par exemple 3,50 € pour un plat du jour à 12,90 € HT, soit 27 %). Le chef compose ensuite le plat dans ce budget. C\'est le budget qui varie le moins, pas la recette.',
  },
  {
    q: 'Quelle marge brute viser sur une formule midi ?',
    a: 'Une formule midi vise en général 68 à 72 % de marge brute, soit un food cost pondéré de 28 à 32 %. Sous 65 %, la formule ne couvre plus correctement le personnel du service.',
  },
  {
    q: 'Comment savoir si mon prix est trop élevé pour ma clientèle ?',
    a: 'Suivez le taux de prise de la formule et le ticket moyen sur plusieurs semaines. Une chute du taux de prise après une hausse, sans changement de fréquentation, indique un seuil psychologique franchi. Testez un palier inférieur (par exemple 25,90 € au lieu de 27,00 €) avant de conclure.',
  },
];

const faqJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: faqItems.map(({ q, a }) => ({
    '@type': 'Question',
    name: q,
    acceptedAnswer: { '@type': 'Answer', text: a },
  })),
};

const breadcrumbJsonLd = {
  '@context': 'https://schema.org',
  '@type': 'BreadcrumbList',
  itemListElement: [
    { '@type': 'ListItem', position: 1, name: 'Accueil', item: 'https://www.restaumargin.fr/' },
    { '@type': 'ListItem', position: 2, name: 'Blog', item: 'https://www.restaumargin.fr/blog' },
    { '@type': 'ListItem', position: 3, name: 'Prix de vente d\'un menu', item: 'https://www.restaumargin.fr/blog/prix-vente-menu-restaurant-methode' },
  ],
};

export default function BlogPrixVenteMenu() {
  return (
    <>
      <PublicHeader />
      <SEOHead
        title="Calcul du prix de vente d'un menu restaurant : la méthode rentable | RestauMargin"
        description="Comment calculer le prix d'une formule entrée-plat-dessert avec le food cost pondéré, la règle des trois contraintes et la psychologie du prix fixe. Méthode pratique avec exemples chiffrés."
        path="/blog/prix-vente-menu-restaurant-methode"
        type="article"
      />

      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(faqJsonLd) }}
      />
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />

      <main className="min-h-screen bg-white dark:bg-black text-[#111111] dark:text-white">
        <div className="max-w-3xl mx-auto px-4 py-16">

          {/* Breadcrumb */}
          <nav className="text-sm text-[#737373] dark:text-[#A3A3A3] mb-8">
            <a href="/" className="hover:text-teal-600">Accueil</a>
            {' / '}
            <a href="/blog" className="hover:text-teal-600">Blog</a>
            {' / '}
            <span>Prix de vente d'un menu</span>
          </nav>

          <h1 className="font-satoshi text-3xl md:text-4xl font-bold mb-4 leading-tight">
            Calcul du prix de vente d'un menu restaurant : la méthode rentable
          </h1>

          <p className="text-[#737373] dark:text-[#A3A3A3] text-sm mb-8">
            Publié le 25 septembre 2026 · Mis à jour le 1er décembre 2026 · 13 min de lecture
          </p>

          {/* Intro */}
          <p className="text-lg leading-relaxed mb-10">
            Proposer une formule entrée-plat-dessert semble simple : on additionne trois prix et on fait une remise. En réalité, cette logique détruit la marge de dizaines de restaurants chaque année. Le calcul d'un menu rentable repose sur un <strong>food cost pondéré</strong> de ses trois composantes, une lecture fine de la perception client et un arbitrage entre attractivité tarifaire et marge brute cible.
          </p>

          {/* Sommaire */}
          <div className="bg-[#F5F5F5] dark:bg-[#0A0A0A] border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-2xl p-6 mb-10">
            <p className="font-semibold mb-3">Table des matières</p>
            <ol className="space-y-1 text-teal-600 dark:text-teal-400 list-decimal list-inside text-sm">
              <li><a href="#section1" className="hover:underline">Pourquoi le prix d'un menu n'est pas la somme des plats</a></li>
              <li><a href="#section2" className="hover:underline">Calculer le food cost pondéré d'une formule</a></li>
              <li><a href="#section3" className="hover:underline">Fixer le prix de vente : la règle des trois contraintes</a></li>
              <li><a href="#section4" className="hover:underline">Effet d'ancrage et psychologie du menu à prix fixe</a></li>
              <li><a href="#section5" className="hover:underline">Carte vs formule : quel format protège mieux la marge ?</a></li>
              <li><a href="#section6" className="hover:underline">Calculer le prix de vente d'un plat à la carte</a></li>
              <li><a href="#section7" className="hover:underline">HT, TTC et TVA : passer du calcul au prix affiché</a></li>
              <li><a href="#section8" className="hover:underline">Cas concret : recalculer une formule après une hausse fournisseur</a></li>
              <li><a href="#section9" className="hover:underline">Les 6 erreurs qui faussent le prix d'un menu</a></li>
              <li><a href="#faq" className="hover:underline">Questions fréquentes</a></li>
            </ol>
          </div>

          {/* Section 1 */}
          <section id="section1" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              1. Pourquoi le prix d'un menu n'est pas la somme des plats
            </h2>
            <p className="mb-4">
              Beaucoup de restaurateurs calculent leur formule ainsi : entrée à 8 €, plat à 16 €, dessert à 6 € = 30 € à la carte → formule à 26 € (remise de 4 €). Erreur classique.
            </p>
            <p className="mb-4">
              Ce raisonnement ignore que <strong>chaque composante a un food cost différent</strong>. L'entrée (salade, velouté, terrine) tourne souvent autour de 18-22 % de food cost. Le plat principal (viande, poisson) grimpe facilement à 35-40 %. Le dessert redescend à 15-20 %.
            </p>
            <p className="mb-4">
              Si vous appliquez une remise uniforme sur la formule, vous réduisez mécaniquement votre marge sur le plat — le poste qui coûte déjà le plus cher. Résultat : un menu du jour à 14,90 € avec un plat du jour bœuf peut afficher un food cost global de <strong>34 % alors que votre cible est 30 %</strong>, soit 4 points de marge perdus sur chaque couvert.
            </p>
            <div className="bg-teal-50 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 rounded-xl p-4">
              <p className="text-sm font-semibold text-teal-700 dark:text-teal-300">La règle d'or</p>
              <p className="text-sm mt-1">Calculez le food cost de la formule comme un tout, pas plat par plat.</p>
            </div>
          </section>

          {/* Section 2 */}
          <section id="section2" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              2. Calculer le food cost pondéré d'une formule
            </h2>
            <p className="mb-4">
              La méthode correcte consiste à additionner les coûts matières réels de chaque composante, puis à diviser par le prix de vente HT de la formule.
            </p>
            <p className="font-semibold mb-3">Exemple concret :</p>
            <div className="overflow-x-auto mb-4">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-[#F5F5F5] dark:bg-[#1A1A1A]">
                    <th className="text-left p-3 border border-[#E5E7EB] dark:border-[#262626]">Composante</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Coût matière</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Food cost seul</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">Entrée : velouté de potimarron</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">1,40 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">17,5 %</td>
                  </tr>
                  <tr className="bg-[#FAFAFA] dark:bg-[#0A0A0A]">
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">Plat : pavé de saumon + légumes</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">5,20 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">32,5 %</td>
                  </tr>
                  <tr>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">Dessert : fondant chocolat</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">0,90 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">15,0 %</td>
                  </tr>
                  <tr className="font-bold bg-teal-50 dark:bg-teal-900/20">
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">Total matières</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">7,50 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">—</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mb-4">
              Prix de vente HT de la formule : <strong>25,00 €</strong><br />
              <strong>Food cost pondéré : 7,50 / 25,00 = 30 %</strong> ✓
            </p>
            <p className="mb-4">
              Ce calcul vous permet de vérifier que la formule respecte votre objectif de 30 % <em>avant</em> de l'afficher sur l'ardoise. Si le total matières dépasse votre seuil, vous avez trois leviers : remplacer un ingrédient, ajuster la portion, ou revoir le prix de vente.
            </p>
            <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">
              Point de vigilance : intégrez le coût du pain, du beurre d'accueil, de la mise en bouche. Ces à-côtés représentent 0,40 à 0,80 € par couvert — soit 2 à 3 points de food cost sur une formule à 15 €.
            </p>
          </section>

          {/* Section 3 */}
          <section id="section3" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              3. Fixer le prix de vente : la règle des trois contraintes
            </h2>
            <p className="mb-4">Un bon prix de vente est l'intersection de trois contraintes simultanées.</p>

            <div className="space-y-4 mb-6">
              <div className="border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4">
                <p className="font-semibold mb-1">Contrainte 1 — Le coût</p>
                <p className="text-sm">Votre <a href="/blog/reduire-food-cost" className="text-teal-600 hover:underline">food cost</a> cible vous donne un plancher de prix. Pour un food cost de 30 %, le prix de vente HT minimum est : total matières ÷ 0,30. Si le total matières est 7,50 €, le plancher est 25,00 € HT (27,50 € TTC avec TVA 10 %).</p>
              </div>
              <div className="border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4">
                <p className="font-semibold mb-1">Contrainte 2 — Le marché</p>
                <p className="text-sm">Observez les formules proposées dans votre zone de chalandise pour un positionnement comparable. Si la concurrence directe affiche des menus à 22-28 €, un menu à 35 € sera perçu comme hors-marché même s'il est objectivement justifié.</p>
              </div>
              <div className="border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4">
                <p className="font-semibold mb-1">Contrainte 3 — La perception client</p>
                <p className="text-sm">La question n'est pas "combien ça vaut ?" mais "combien mon client est prêt à payer sans friction ?". Le ticket moyen historique de votre établissement est votre meilleur indicateur.</p>
              </div>
            </div>

            <div className="bg-[#F5F5F5] dark:bg-[#0A0A0A] border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4">
              <p className="text-sm font-mono">Prix cible = max(plancher coût, médiane marché) × ajustement perception (0,9 à 1,1)</p>
            </div>
            <p className="mt-4 text-sm text-[#737373] dark:text-[#A3A3A3]">
              Si vos trois contraintes convergent autour de 25-27 €, caler à 25,90 € ou 26,50 € est souvent plus efficace que 27,00 € (seuil psychologique du palier des 30 €).
            </p>
          </section>

          {/* Section 4 */}
          <section id="section4" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              4. Effet d'ancrage et psychologie du menu à prix fixe
            </h2>
            <p className="mb-4">
              Le prix fixe d'une formule tire son attractivité d'un mécanisme cognitif bien documenté : <strong>l'effet d'ancrage</strong>. Lorsque le client voit "Formule midi 26 € — Entrée + Plat + Dessert", il compare mentalement à la somme des prix à la carte et perçoit une économie, même si la formule est en réalité aussi rentable.
            </p>
            <p className="font-semibold mb-3">Trois techniques pour amplifier cet effet :</p>
            <ul className="list-disc list-inside space-y-2 mb-4 text-sm">
              <li><strong>Affichez les prix à la carte à côté de la formule</strong> — pas pour inciter à commander à la carte, mais pour ancrer la valeur perçue.</li>
              <li><strong>Nommez les composantes</strong> — "Velouté du moment / Pavé de saumon Label Rouge, écrasé de pommes de terre / Fondant chocolat maison" se vend mieux que "Entrée + Plat + Dessert".</li>
              <li><strong>Proposez deux niveaux de formule</strong> — une formule à 19,90 € (entrée+plat ou plat+dessert) et une à 26,90 € (les trois). La première sert d'ancrage bas et augmente les prises de formule complète.</li>
            </ul>
            <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">
              Pour aller plus loin sur ces mécanismes (prix de charme, ancrage, leurre), lisez notre guide de la <a href="/blog/psychologie-des-prix-restaurant" className="text-teal-600 hover:underline">psychologie des prix en restaurant</a>. Mesurez l'effet sur votre propre salle : comparez le taux de prise de la formule complète sur quatre semaines avant et après l'affichage de l'économie.
            </p>
          </section>

          {/* Section 5 */}
          <section id="section5" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              5. Carte vs formule : quel format protège mieux la marge ?
            </h2>
            <p className="mb-4">La réponse dépend de votre flux de clients et de votre rapport main-d'œuvre/matières.</p>

            <div className="grid md:grid-cols-2 gap-4 mb-6">
              <div className="border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4">
                <p className="font-semibold text-teal-600 dark:text-teal-400 mb-2">La formule gagne sur :</p>
                <ul className="text-sm space-y-1 list-disc list-inside">
                  <li>La vitesse de service (cuisine optimisée → rotation plus rapide)</li>
                  <li>La gestion des stocks (achat précis)</li>
                  <li>Le food cost contrôlable (28-30 % cible)</li>
                </ul>
              </div>
              <div className="border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4">
                <p className="font-semibold mb-2">La carte gagne sur :</p>
                <ul className="text-sm space-y-1 list-disc list-inside">
                  <li>La marge unitaire des plats signatures</li>
                  <li>La fidélisation (variété perçue)</li>
                  <li>L'upsell (boissons, suppléments)</li>
                </ul>
              </div>
            </div>

            <div className="bg-teal-50 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 rounded-xl p-4">
              <p className="font-semibold text-teal-700 dark:text-teal-300 mb-1">Stratégie optimale</p>
              <p className="text-sm">Formule midi imposée (vitesse + maîtrise des coûts) + carte le soir (marge unitaire + expérience). Le déjeuner finance l'exploitation ; le dîner construit la marge.</p>
            </div>
          </section>


          {/* Section 6 */}
          <section id="section6" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              6. Calculer le prix de vente d'un plat à la carte
            </h2>
            <p className="mb-4">
              Le prix d'une formule se construit à partir du coût de ses plats. Avant de pondérer, il faut donc savoir fixer le prix d'un plat seul. La méthode tient en trois étapes.
            </p>
            <ol className="list-decimal list-inside space-y-3 mb-6">
              <li>
                <strong>Établir le coût matière exact</strong> grâce à une <a href="/blog/fiche-technique-restaurant" className="text-teal-600 hover:underline">fiche technique</a> : chaque ingrédient pesé, au prix d'achat réel, pertes d'épluchage et de cuisson comprises (le coût d'un filet de poisson se calcule sur le poids net utilisable, pas sur le poids acheté).
              </li>
              <li>
                <strong>Choisir le food cost cible du plat</strong> selon sa catégorie : une entrée ou un dessert supportent 18 à 25 %, un plat à protéine noble 30 à 35 %.
              </li>
              <li>
                <strong>Appliquer la formule</strong> : prix de vente HT = coût matière / food cost cible. C'est l'équivalent du <a href="/blog/coefficient-multiplicateur" className="text-teal-600 hover:underline">coefficient multiplicateur</a> (coefficient = 1 / food cost).
              </li>
            </ol>
            <div className="overflow-x-auto mb-4">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-[#F5F5F5] dark:bg-[#1A1A1A]">
                    <th className="text-left p-3 border border-[#E5E7EB] dark:border-[#262626]">Food cost cible</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Coefficient</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Plat à 4,20 € de matières : prix HT</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Prix TTC (TVA 10 %)</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">25 %</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">4,00</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">16,80 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">18,48 €</td>
                  </tr>
                  <tr className="bg-[#FAFAFA] dark:bg-[#0A0A0A]">
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">28 %</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">3,57</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">15,00 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">16,50 €</td>
                  </tr>
                  <tr>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">30 %</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">3,33</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">14,00 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">15,40 €</td>
                  </tr>
                  <tr className="bg-[#FAFAFA] dark:bg-[#0A0A0A]">
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">33 %</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">3,03</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">12,73 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">14,00 €</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mb-4">
              Le prix calculé est un plancher, pas un prix affiché. Il reste à le confronter au marché et à l'arrondir au palier psychologique : 15,40 € TTC devient 15,50 € ou 15,90 €. Pour classer ensuite vos plats selon leur marge et leur popularité, appliquez la méthode du <a href="/blog/menu-engineering-boston-matrix" className="text-teal-600 hover:underline">menu engineering</a>.
            </p>
            <div className="bg-teal-50 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 rounded-xl p-4">
              <p className="text-sm font-semibold text-teal-700 dark:text-teal-300">Raccourci</p>
              <p className="text-sm mt-1">Le <a href="/outils/calculateur-food-cost" className="text-teal-600 hover:underline">calculateur de food cost gratuit</a> fait ce calcul à partir du coût matière et du prix de vente, dans les deux sens.</p>
            </div>
          </section>

          {/* Section 7 */}
          <section id="section7" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              7. HT, TTC et TVA : passer du calcul au prix affiché
            </h2>
            <p className="mb-4">
              Tous les calculs de marge se font en hors taxes. La TVA encaissée est collectée pour le compte de l'État : l'inclure dans le calcul du food cost gonfle artificiellement votre marge apparente.
            </p>
            <ul className="list-disc list-inside space-y-2 mb-4">
              <li><strong>Consommation sur place</strong> : TVA à 10 % sur les plats et les boissons sans alcool.</li>
              <li><strong>Boissons alcoolisées</strong> : TVA à 20 %, y compris lorsqu'elles sont servies à table.</li>
              <li><strong>Vente à emporter</strong> : le taux dépend de la nature du produit et de sa consommation immédiate ou différée.</li>
            </ul>
            <p className="mb-4">
              Pour passer du HT au TTC : prix TTC = prix HT × (1 + taux). Pour l'opération inverse : prix HT = prix TTC / (1 + taux). Un menu affiché 27,50 € TTC à 10 % rapporte 25,00 € HT, et c'est sur ces 25,00 € que se calcule le food cost de 30 % de l'exemple de la section 2.
            </p>
            <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">
              Une formule qui inclut un verre de vin mélange deux taux et doit être ventilée en caisse. Le détail des taux et des cas particuliers est dans notre <a href="/blog/tva-restauration-taux-guide" className="text-teal-600 hover:underline">guide des taux de TVA en restauration</a>.
            </p>
          </section>

          {/* Section 8 */}
          <section id="section8" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              8. Cas concret : recalculer une formule après une hausse fournisseur
            </h2>
            <p className="mb-4">
              Reprenons la formule de la section 2 (25,00 € HT, 7,50 € de matières, food cost 30 %). Le fournisseur de poisson augmente le pavé de saumon : le coût du plat passe de 5,20 € à 6,10 €.
            </p>
            <div className="bg-[#F5F5F5] dark:bg-[#0A0A0A] border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4 mb-4 text-sm space-y-1">
              <p>Nouveau total matières : 1,40 + 6,10 + 0,90 = <strong>8,40 €</strong></p>
              <p>Nouveau food cost pondéré : 8,40 / 25,00 = <strong>33,6 %</strong> (+3,6 points)</p>
              <p>Marge brute par couvert : 16,60 € au lieu de 17,50 €, soit <strong>0,90 € perdus par formule</strong></p>
              <p>Sur 60 formules par jour et 22 jours de service : <strong>1 188 € de marge brute en moins par mois</strong></p>
            </div>
            <p className="font-semibold mb-3">Trois réponses possibles, chiffrées :</p>
            <div className="overflow-x-auto mb-4">
              <table className="w-full text-sm border-collapse">
                <thead>
                  <tr className="bg-[#F5F5F5] dark:bg-[#1A1A1A]">
                    <th className="text-left p-3 border border-[#E5E7EB] dark:border-[#262626]">Option</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Matières</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Prix HT</th>
                    <th className="text-right p-3 border border-[#E5E7EB] dark:border-[#262626]">Food cost</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">A. Répercuter : formule à 30,90 € TTC</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">8,40 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">28,09 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">29,9 %</td>
                  </tr>
                  <tr className="bg-[#FAFAFA] dark:bg-[#0A0A0A]">
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">B. Remplacer le saumon par un lieu noir (4,30 €)</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">6,60 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">25,00 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">26,4 %</td>
                  </tr>
                  <tr>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626]">C. Garder le saumon, alléger l'entrée (0,90 €) et le dessert (0,70 €)</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">7,70 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">25,00 €</td>
                    <td className="p-3 border border-[#E5E7EB] dark:border-[#262626] text-right">30,8 %</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className="mb-4">
              L'option A franchit le palier des 30 € TTC, risqué pour une formule midi. L'option B restaure la marge sans toucher au prix, à condition que le plat reste désirable. L'option C conserve le produit d'appel mais exige de vérifier que l'entrée et le dessert allégés gardent leur qualité perçue. Dans la plupart des bistrots, la combinaison B le midi et saumon à la carte le soir est la plus robuste. Avant de trancher, tentez aussi de <a href="/blog/negocier-fournisseurs-restaurant" className="text-teal-600 hover:underline">renégocier avec le fournisseur</a> : une remise de volume de quelques pour cent peut suffire.
            </p>
          </section>

          {/* Section 9 */}
          <section id="section9" className="mb-10">
            <h2 className="font-satoshi text-2xl font-bold mb-4">
              9. Les 6 erreurs qui faussent le prix d'un menu
            </h2>
            <ol className="list-decimal list-inside space-y-3 mb-4">
              <li><strong>Calculer sur le prix TTC</strong> : le food cost paraît plus bas qu'il n'est (7,50 € sur 27,50 € TTC donne 27,3 % au lieu de 30 %).</li>
              <li><strong>Oublier les à-côtés</strong> : pain, beurre, amuse-bouche, café offert. Ils pèsent 0,40 à 0,80 € par couvert.</li>
              <li><strong>Utiliser des prix fournisseurs périmés</strong> : une fiche technique qui date de l'an dernier ne dit plus rien de votre marge actuelle.</li>
              <li><strong>Ignorer les pertes</strong> : parage, cuisson, invendus. Un coût calculé sur le poids brut sous-estime le coût réel du plat.</li>
              <li><strong>Appliquer un coefficient unique à toute la carte</strong> : les plats chers en matières deviennent hors-marché, les desserts sont sous-valorisés.</li>
              <li><strong>Ne jamais confronter le prix au marché</strong> : un prix juste sur le papier peut être refusé par la clientèle de votre quartier.</li>
            </ol>
            <p className="mb-4">
              Ces erreurs se cumulent : il n'est pas rare de découvrir 3 à 5 points d'écart entre le food cost calculé et le food cost réel mesuré par l'inventaire. Le <a href="/blog/calcul-marge-restaurant" className="text-teal-600 hover:underline">guide complet du calcul de marge restaurant</a> détaille comment mesurer ce food cost réel, et le <a href="/blog/prime-cost-restaurant" className="text-teal-600 hover:underline">prime cost</a> permet d'y ajouter le coût du personnel.
            </p>
            <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">
              Pour automatiser ce suivi sur toute la carte, voyez comment fonctionne un <a href="/logiciel-marge-restaurant" className="text-teal-600 hover:underline">logiciel de marge restaurant</a>, ou testez d'abord le <a href="/outils/calculateur-marge-restaurant" className="text-teal-600 hover:underline">calculateur de marge</a>.
            </p>
          </section>

          {/* FAQ */}
          <section id="faq" className="mb-12">
            <h2 className="font-satoshi text-2xl font-bold mb-6">Questions fréquentes sur le prix de vente d'un menu</h2>
            <div className="space-y-4">
              {faqItems.map(({ q, a }) => (
                <details key={q} className="border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-xl p-4">
                  <summary className="font-semibold cursor-pointer">{q}</summary>
                  <p className="mt-3 text-sm text-[#737373] dark:text-[#A3A3A3]">{a}</p>
                </details>
              ))}
            </div>
          </section>

          {/* CTA */}
          <div className="bg-[#111111] dark:bg-white rounded-2xl p-8 text-center">
            <h3 className="font-satoshi text-xl font-bold text-white dark:text-[#111111] mb-3">
              Calculez le food cost de vos formules automatiquement
            </h3>
            <p className="text-[#A3A3A3] dark:text-[#737373] mb-6 text-sm">
              RestauMargin calcule le food cost pondéré de chaque formule, simule l'impact d'un changement d'ingrédient et compare carte vs formule sur votre marge nette.
            </p>
            <a
              href="https://www.restaumargin.fr/pricing"
              className="inline-block bg-teal-600 hover:bg-teal-500 text-white font-semibold px-6 py-3 rounded-xl transition-colors"
            >
              Essai gratuit 7 jours — sans carte bancaire
            </a>
          </div>

          <BlogAuthor publishedDate="2026-09-25" updatedDate="2026-12-01" readTime="13 min" variant="footer" />
        </div>
      </main>
      <PublicFooter />
    </>
  );
}
