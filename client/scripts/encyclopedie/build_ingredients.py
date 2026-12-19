# -*- coding: utf-8 -*-
"""Construit ingredients.json (encyclopédie RestauMargin) depuis la table CIQUAL 2025 (ANSES).
Usage : python -I build_ingredients.py <dossier_ciqual> <fichier_sortie.json>
Source : https://doi.org/10.5281/zenodo.17550133 (CC BY 4.0)."""
import sys, re, json, unicodedata, xml.etree.ElementTree as ET

SRC, OUT = sys.argv[1], sys.argv[2]

def norm(s):
    s = s.lower().replace('œ', 'oe').replace('æ', 'ae')
    s = ''.join(c for c in unicodedata.normalize('NFD', s) if unicodedata.category(c) != 'Mn')
    s = re.sub(r"[^a-z0-9%]+", ' ', s).strip()
    return ' '.join(w[:-1] if len(w) > 3 and w.endswith(('s', 'x')) and not w.endswith('ss') else w for w in s.split())

# ---------- Sous-groupes retenus -> famille ----------
FAM = {
    '020101': 'legume', '020103': 'legume', '0202': 'legume', '020302': 'legume',
    '020303': 'feculent', '020401': 'fruit', '020404': 'fruit_sec', '0205': 'fruit_sec',
    '030102': 'feculent', '0304': 'epicerie', '030201': 'boulangerie', '0305': 'boulangerie',
    '040201': 'viande', '040202': 'viande', '040205': 'viande', '040206': 'viande',
    '040203': 'volaille', '040204': 'volaille', '040207': 'viande', '040208': 'abat',
    '040301': 'charcuterie', '040302': 'charcuterie', '040303': 'charcuterie', '040304': 'charcuterie',
    '040305': 'charcuterie', '040306': 'charcuterie', '040308': 'charcuterie',
    '0406': 'poisson', '0408': 'fruit_de_mer', '0407': 'fruit_de_mer', '0409': 'poisson',
    '041002': 'oeuf', '050101': 'cremerie', '050102': 'cremerie', '050103': 'cremerie',
    '050201': 'cremerie', '050202': 'cremerie', '0504': 'cremerie', '0901': 'cremerie',
    '050301': 'fromage', '050302': 'fromage', '050303': 'fromage', '050305': 'fromage',
    '0902': 'huile', '0701': 'epicerie', '0702': 'epicerie', '0704': 'epicerie',
    '100601': 'herbe', '100602': 'epice', '1005': 'epice', '1004': 'epice',
    '1002': 'epicerie', '1003': 'epicerie', '1007': 'epicerie', '100101': 'epicerie', '100103': 'epicerie',
    '1009': 'epicerie', '060301': 'boisson', '060302': 'boisson', '060303': 'boisson',
}
VOLAILLE = re.compile(r'^(Canard|Chapon|Caille|Oie|Pigeon|Pintade|Lapin|Faisan)')

# ---------- Exclusions ----------
EXCL_GLOBAL = re.compile(r"(?i:édulcorant)|Kombu ou kombu|Mimolette, sans|au poivre$|Merguez,|Lait (entier|demi-écrémé|écrémé), pasteurisé|aux céréales$|aliment moyen|allégé|allegé|enrichi|édulcorant|sans sucres ajoutés|réduite en|teneur réduite|"
    r"label rouge|, bio$|(?<!salade, )mélange|Mélange|à boire|aromatisé|sucré|L Casei|bifidus|esters|spécialité|Spécialité|sur lit|"
    r"aux fruits|copeaux|céréales croustillantes|fourr|Barre|barre|Bouchée|Confiserie|dragéifi|Rocher|Gâteau|"
    r"Fruits rouges, crus|Salade de fruits|Fruit cru|Fruit séché|Crudité|sans assaisonnement|Légumes pour|Julienne|"
    r"Printanière|ratatouille|couscous, surgelés|Légumes, |Petits pois et carottes|Fromage à pâte|Fromage pour|"
    r"type maasdam|enrobé de cire|Fromage bleu au lait|Fromage de chèvre à pâte|Fromage de brebis à pâte|"
    r"Fromage frais ou|olives, figues|salées?$|grillée?, salée|aromatisée|goût fumé|Fruits à coques|"
    r"précuit, à finir|préemballé \(|panini|Muffin|machine à pain|sans gluten|Pain \(|Pain de mie complet, sans|"
    r"Pain de mie blanc, sans|Pain aux graines|Pain complet au seigle|Pain blanc, sans sel|"
    r"Poulet éviscéré|hachage|jambonneau arrière|poitrine cutter|bardière|gorge découennée|Mouton, tête|"
    r"Sang, |Poule, viande crue|Poule, cuisse|Lait de grand|Lait de jument|Lait de bufflesse|1,2%|lactose|"
    r"Lait, sans précision|Lait entier, cru|Lait de chèvre, entier, cru|Yaourt ou lait fermenté, nature, à la crème|"
    r"Lait fermenté|Kéfir|riche en protéines|Mousse de fromage|Fromage blanc et crème|petit suisse, nature, 0%|"
    r"Fromage blanc, nature, 0% MG, enrichi|Huile combinée|Huile végétale|karité|palme|palmiste|coton|germe de blé|"
    r"Huile de son|Huile de pavot|cameline|chanvre|noyaux d'abricot|Matière grasse ou graisse|"
    r"Vermicelles multicolores|Caramel liquide|Edulcorant|Fructose|Chocolat, tablette|praline|praliné|"
    r"Chocolat noir aux|Chocolat au lait aux|Chocolat blanc aux|Pâte à tartiner|Préparation|Gelée, autres|"
    r"Confiture, autres|Confiture ou marmelade|Marmelade ou confiture d'autres|Gelée de mûre|Crème de pruneaux|"
    r"Herbes aromatiques fraîches|Meloukhia|rôti/cuit|grillé/poêlé, sans|Epice \(|Sel blanc alimentaire, iodé, fluoré|"
    r"Olive \(|Olive noire \(|Olives vertes, fourrées|Vin cuisiné|Alcool fort|Son de|Germe de blé|Tapenade|"
    r"Sirop pour|Sirop léger|Sauce tomate cuisinée|Bouillon de viande et légumes type pot-au-feu, dégraissé|"
    r"Gélifiant|Gelée royale|Pollen|Base de pizza|Lécithine|Extrait de levure|Levure de bière|Gelée au madère, déshydratée|"
    r"Maërl|Chlorelle|Ascophylle|Lichen|Gracilaire|Fucus|Haricot de mer|Ao-nori|Spiruline \(algue\)|Criste|"
    r"Kombu japonais|Kombu breton|Agar \(algue\), frais|Isolat|Protéine de soja|Vin doux|Pétillant|mousseux|Vin \(|"
    r"Bière faiblement|Bière sans alcool|Bière forte|Bière \"de|Bière \"spéciale|Cidre \(|Cidre aromatisé|Cidre doux|"
    r"Cidre traditionnel|Cidre bouché|prêt à boire|sans alcool, à diluer|Alcool pur|Marsala aux oeufs|Saké|"
    r"Pastis$|Ketchup allégé|Mayonnaise à teneur|Sauce (vinaigrette|bourguignonne|moutarde|au yaourt|américaine|aïoli|"
    r"crudités|burger|kebab|rouille|au poivre|froide|soja sucrée|pour nems|végétale|algérienne|andalouse|cocktail|"
    r"pommes frites|samouraï|au curry|Caesar|barbecue|tartare|au chocolat)|Crème anglaise|"
    r"Joëls|tout lieu de pêche|Rouget-barbet, filet|Rouget-barbet de roche, vapeur|Merlu blanc du Cap|"
    r"Chinchard (maigre|gras)|Hareng (maigre|gras)|Bar rayé|Loup tacheté|Maquereau espagnol|Pecten d'Amérique|"
    r"Pétoncle ou peigne du Pérou|Moule de Méditerranée|Crevette blanche|Crevette tropicale|Crevette sauvage|"
    r"Crevette bouquet|Fruits de mer|Calmar ou calamar ou encornet, (bouilli|frit|à la romaine)|décortiquées, cuites|"
    r"Escargot, cuit|Escargot en sauce|Grenouille, cuisse, grillée|Moule, bouillie|Clam, praire ou palourde, bouilli|"
    r"Poulpe, cuit|Homard, bouilli|Langouste, bouillie|Écrevisse, cuite|Coquille Saint-Jacques, noix et corail, cuite|"
    r"Rillettes de (crabe|poisson|saumon|thon|maquereau)|Tarama, au saumon|Terrine de (poisson|fruits)|"
    r"panée?|pané,|Beignet|Accra|Carpaccio|cinq baies|aneth et au citron|Maquereau, filet|roulés aux câpres|"
    r"marinés à l'huile|marinés à l'orientale|marinés, semi|Pilchard|Nuggets|Poisson pané|sauce tomate|"
    r"Surimi, fourré|Thon germon ou thon blanc, cuit|Thon germon ou thon blanc, à l'huile|Thon à la tomate|"
    r"Thon, à la catalane|Thon à l'huile de tournesol, miettes|Thon albacore, au naturel|Sardine, filets|"
    r"Sardine, à l'huile (de tournesol|d'arachide)|Hareng fumé, (au naturel|à l'huile)|Moules|Maquereau, mariné|"
    r"Anchois, filets, salés, à l'huile d(e tournesol|'olive)|Saumon, (sauvage|élevage), fumé|Saumon, appertisé|"
    r"Foie de morue, appertisé|Lieu ou colin d'Alaska, fumé|Oeufs de cabillaud|Jambon persillé|Filet de bacon|"
    r"Jambon cuit, (supérieur|choix)|Épaule de porc, cuite|Rond de jambon|Dés, allumettes|Jambon à l'os|"
    r"Jambon de (volaille|poulet|dinde)|Jambonneau, cuit|Jambon cru fumé, allégé|Saucisson sec (pur porc|de Lyon|aux noix|allégé)|"
    r"Saucisse sèche|Chipolata cuite|Saucisse de Toulouse cuite|Chair à saucisse crue$|Saucisse de Morteau bouillie|"
    r"Saucisse alsacienne|Saucisse de volaille|Merguez (crue \(|, pur|, boeuf)|Saucisse de foie|Saucisse cocktail|"
    r"Saucisse viennoise|Saucisse de jambon|Saucisse de bière|Saucisse de langue|Saucisse \(|knack, à teneur|"
    r"Confit de foie|Pâté au|Pâté ou terrine de campagne, à|Pâté breton|Pâté de lapin|Pâté de gibier|aux champignons|"
    r"Pâté de foie de porc|Mousse de|Pâté \(|Rillettes (traditionnelles|pur porc|supérieures|de Tours|d'oie|de poulet)|"
    r"Confit de canard, viande|Foie gras, canard, bloc, (sans|30|50)|Foie gras, canard, bloc \(|Galantine|Roulade|"
    r"Oeuf au jambon|Jambon en croûte|Museau|Andouille, réchauffée|Andouillette, grillée|Boudin noir, grillé|Boudin, grillé|"
    r"Boudin blanc, grillé|Boudin antillais|Lardon nature, cuit|Lardon fumé, cuit|Lardon, cru, à|Corned|Oreille de porc|"
    r"Haché de volaille|Rôti de volaille|Pavé au poivre|Chorizo supérieur|Salami (pur porc|type)|Saucisson pur porc cuit|"
    r"Saucisson brioché|Cervelas (obernois|à l'ail)|Mortadelle,|Mortadelle pistachée|Saucisson de cheval|"
    r"Vin blanc mousseux|Pain de mie brioché|Pain de seigle et froment|Pain au son|Pain azyme|"
    r"Pâte brisée, (préemballée, cuite|matière grasse végétale, préemballée, cuite|pur beurre, préemballée, cuite)|"
    r"Pâte feuilletée, pur beurre, préemballée, cuite|Pâte sablée, (préemballée, cuite|pur beurre, préemballée, cuite)|"
    r"Pâte à pizza, préemballée, cuite|cuite à sec|Blé de Khorasan|précuit, à cuire|Frik|Gari|Mil complet|Sorgho|Amarante|"
    r"Vermicelles de soja|nouilles asiatiques|Fécule de pomme de terre$|Farine de blé tendre ou froment (T110|T150|T80|avec levure)|"
    r"Farine de seigle T(85|130)|Farine de soja|Farine d'orge|Farine de millet|Amidon de riz|"
    r"Huile ou graisse de coco, sans précision|Huile ou graisse de coco \(coprah\)|Huile de beurre|Beurre à 80% MG minimum, doux, tendre|"
    r"Beurre à 80% MG, salé|Beurre à (60|39)|Beurre ou assimilé|Beurre sans précision|Matière grasse laitière|"
    r"Lait concentré sans sucres|Lait en poudre, demi|Lait de chèvre, demi|Crème ou spécialité|Crème 12 à 25% MG, légère, semi|"
    r"Crème chantilly|Crème 30% MG, semi-épaisse|Faisselle au|Faisselle, 0%|Fromage blanc, nature, 2-3% MG, enrichi|"
    r"Fromage blanc, nature, 2-3% MG, sucré|petit suisse, nature, 4%|Fromage blanc, nature, au lait de|Yaourt ou lait fermenté, nature, 0% MG, enrichi|"
    r"Yaourt ou lait fermenté, nature, (sucré|enrichi|sans)|Yaourt au lait de brebis, nature, 6%|Yaourt à la grecque nature, au lait de brebis|"
    r"Camembert, sans précision|Camembert au lait pasteurisé|Brie, sans précision|Maroilles, (laitier|fermier)|"
    r"Saint-Nectaire, (laitier|fermier)|Crottin de chèvre, (au lait cru|sans)|Raclette \(fromage\) (fumée|, au poivre)|"
    r"Raclette de Savoie|Gouda au cumin|Tomme ou tome, allégée|Tomme ou tome des Pyrénées|Mimolette (jeune|demi|extra|, sans)|"
    r"Cantal (jeune|entre)|Gruyère, sans précision|Emmental ou emmenthal, râpé|Fromage type feta, au lait de vache 100%, à l'huile|"
    r"Fromage type feta, au lait de brebis 100%, à l'huile|Fromage de lactosérum|Fromage à effilocher|"
    r"Mozzarella au lait de bufflonne|Fromage de chèvre lactique|Fromage de chèvre bûche, allégé|Fromage de chèvre à tartiner|"
    r"Sainte-Maure \(fromage|Boulette|Fromage de brebis corse|Chevrot|Fromage de chèvre sec|Chabichou|Pélardon|Picodon|Pouligny|"
    r"Huile ou beurre de karité|Huile pour friture|Huile d'argan|Lupin, graine|Haricot de Lima|Pois d'Angole|Moringa|"
    r"Pourpier|Bambou|Cresson alénois|Chicorée (rouge|verte)|Courge melonnette|Courge hokkaïdo|Courge, crue|Tomate (sans précision|noire|allongée)|"
    r"Pamplemousse chinois|Kaki de brousse|Datte du désert|Dourian|Fruit du jacquier|Anone|Feijoa|Cerise acérola|Ramboutan|"
    r"Tamarin|Mûre noire|Sureau|Pomme Canada|Pomme Chantecler|Pêche blanche, chair sans|Pêche, chair sans|Poire, chair, crue|"
    r"Pomme, chair sans peau|Pomme Granny Smith, chair sans|Pomme Golden, chair sans|Nectarine ou brugnon, chair|"
    r"Pomelo \(dit Pamplemousse\), chair|Raisin cru|Champignon, oronge|Champignon, tout type|Oignon, surgelé|"
    r"Tomate, séchée, à l'huile|Graine germée de haricot|Graine germée de lentille|Salade verte|Courge, graine|"
    r"Lin, brun|Luzerne, graine|Chanvre ou|Mélange apéritif|Noix de coco, amande immature|Châtaigne ou marron, appertisé|"
    r"Purée de marrons|Noisette grillée|Cacahuète, grillée|Pistache, grillée, salée|Noix de cajou, grillée, sans|Noix de cajou, grillée à sec|"
    r"Noix de pécan, salées|Amande, grillée|Noix de macadamia, grillée|Tournesol, graine, grillé|Sésame, grillé|Chia|"
    r"Abricot, dénoyauté, sec, moelleux|Pêche, chair et peau, sans noyau, sèche|Banane, chair sans peau, sèche|Pomme, sèche|"
    r"Baie de goji|Myrtille, surgelée|Framboise, surgelée|Mûre \(de ronce\), surgelée|Veau, steak haché 15%|Boeuf, steak haché (5|15|20)%|"
    r"Porc, maigre 80/20|Porc, palette, découennée|Porc, rôti filet avec|Porc, jambon sans jarret|Poulet, cuisse, viande et peau crues (bio|label)|"
    r"Poulet, filet sans peau cru, (bio|label)|Poulet blanc, viande|Poulet, viande et peau crues|Poulet, viande crue|"
    r"Poulet, cuisse, viande crue|Poulet, poitrine, viande et peau|Dinde, viande et peau|Dinde, viande crue|Dinde, cuisse, viande crue|"
    r"Faisan, viande crue|Caille, viande crue|Canard, viande crue|Oie, viande crue|Mouton, viande crue|"
    r"Agneau, côte ou côtelette|Agneau, épaule maigre|Lapin de garenne|Cheval, (tende|faux-filet|entrecôte|viande)|Chevreau|Autruche|"
    r"Hoki|Saumon argenté|Lingue bleue|Sole tropicale|Sébaste|Grenadier|Coulirou|Lompe|Orphie|Capelan|Corb|Bogue|Saupe|Denté|"
    r"Cardine|Carangue|Sabre|Requin|Vivaneau|Mahi|Loup de l'Atlantique|Thon listao|Thon germon ou thon blanc, cru|Thon albacore, cru|"
    r"Flétan du Groënland|Corégone|Pangas|Perche du Nil|Esturgeon|Lotte de rivière|Baudroie rousse|Bar commun ou loup \(Méditerranée\)|"
    r"Cabillaud ou morue du Pacifique|Dorade royale ou daurade ou vraie daurade, sauvage|Turbot, (sauvage|élevage)|Saumon, sauvage, cru|"
    r"Truite de mer|Merlu, filet|Lieu noir, surgelé|Grondin perlon|Foie de morue, cru|Empereur|Brème|Loup tacheté|"
    r"Crevette, surgelée|Huître, sans précision|Bigorneau, cuit|Coquille Saint-Jacques, noix et corail, crue|Ormeau|Clam, praire ou palourde, cru"
    )
COOKED = re.compile(r"\b(cuit|cuite|cuits|cuites|bouilli|bouillie|rôtie?|grillée?|poêlée?|frite?s?|braisé|réchauffé|vapeur|"
                    r"reconstituée|sautée|rissolée|préfrite|dauphine|duchesse|noisette, surgelée|Chips|Purée|Flocons|"
                    r"Potatoes|Rostis|Croquette|appertisée?|égouttée?|sous vide|cuisinée)", re.I)
COOKED_OK = {'040201','040202','040203','040204','040205','040206','040207','040208','1002', '0407', '040301', '040308', '0409', '0305', '1003', '100101', '0502', '050202', '050201', '040304', '040302', '040303', '040305', '040306'}

KEEP_0407 = re.compile(r"^(Crevette, cuite|Crevette grise, cuite|Bulot ou buccin, cuit|Crabe ou tourteau|Araignée de mer|Langoustine, bouillie|Coque, cuite)")
KEEP_0409 = re.compile(r"^(Saumon fumé$|Haddock|Hareng fumé, doux|Anchois, filets, salés, à l'huile, semi|Morue, salée|Thon, au naturel|"
                       r"Sardine, à l'huile, appertisée|Sardine, à l'huile d'olive|Caviar|Oeufs de lompe|Oeufs de saumon|Oeufs de truite|"
                       r"Tarama, aux oeufs|Crabe, miettes|Surimi, bâtonnets|Maquereau, fumé|Truite, élevage, fumée|Hareng mariné|Thon à l'huile de tournesol, entier)")
KEEP_0308 = re.compile(r"^(Confit de canard, appertisé|Canard, magret fumé|Foie gras, canard, (entier|cru)|Fromage de tête|Andouille|"
                       r"Andouillette|Boudin (noir|blanc), à cuire|Boudin blanc truffé|Lardon|Poitrine de porc|Bresaola|Pied de porc|"
                       r"Viande des Grisons|Chorizo$|Salami$|Saucisson à l'ail|Cervelas$|Mortadelle$)")
KEEP_1003 = re.compile(r"^(Bouillon|Gélatine|Levure|Court-bouillon|Vanille|Fond de|Fumet|Bicarbonate|Lait de coco|Gelée au madère$)")
KEEP_100101 = re.compile(r"^(Ketchup, préemballé|Mayonnaise \(|Sauce soja, préemballée|Harissa|Sauce nuoc|Sauce d'huître|Sauce teriyaki)")
KEEP_100103 = re.compile(r"^Coulis")
KEEP_0702 = re.compile(r"^(Chocolat (au lait, tablette|noir 50|noir 70|noir 40|blanc, tablette))")
KEEP_030201 = re.compile(r"^(Pain blanc \(|Pain au levain|Pain de tradition|Pain bis|Pain de campagne$|Pain complet ou|Pain de mie blanc, préemballé|"
                         r"Pain aux céréales et/ou graines$|Pain pita|Pain bagel|Pain pour burger ou hot dog \(bun\), préemballé|Tortilla|Blinis|Bretzel)")

# ---------- Renommages (nom canonique cuisine) ----------
RENAME = {
    'Crème 30% MG, épaisse, rayon frais': 'Crème fraîche épaisse',
    "Crème d'Isigny, >= 35% MG": 'Crème double 35 %',
    'Crème 30% MG, fluide, UHT': 'Crème liquide entière 30 %',
    'Crème 12 à 25% MG, légère, épaisse, rayon frais': 'Crème fraîche légère épaisse',
    'Crème 12 à 20% MG, légère, fluide, rayon frais': 'Crème liquide légère',
    'Beurre à 80% MG minimum, doux': 'Beurre doux',
    'Beurre à 80% MG, demi-sel': 'Beurre demi-sel',
    'Lait entier, UHT': 'Lait entier', 'Lait demi-écrémé, UHT': 'Lait demi-écrémé', 'Lait écrémé, UHT': 'Lait écrémé',
    'Lait de chèvre, entier, UHT': 'Lait de chèvre', 'Lait de brebis, entier': 'Lait de brebis',
    'Lait concentré sucré, entier': 'Lait concentré sucré',
    'Yaourt ou lait fermenté, nature': 'Yaourt nature', 'Yaourt ou lait fermenté, nature, 0% MG': 'Yaourt nature 0 %',
    'Yaourt à la grecque nature': 'Yaourt à la grecque', 'Yaourt au lait de brebis, nature, 3% MG environ': 'Yaourt de brebis nature',
    'Yaourt au lait de chèvre, nature': 'Yaourt de chèvre nature',
    'Fromage blanc, nature, 0% MG': 'Fromage blanc 0 %', 'Fromage blanc, nature, 2-3% MG': 'Fromage blanc 3 %',
    'Fromage blanc, nature, 7-8% MG': 'Fromage blanc 8 %', 'Faisselle, 6% MG environ': 'Faisselle',
    'Fromage frais type petit suisse, nature, 10% MG environ': 'Petit-suisse nature',
    'Oeuf cru': 'Œuf', 'Oeuf, blanc (blanc d\'oeuf), cru': "Blanc d'œuf", 'Oeuf, jaune (jaune d\'oeuf), cru': "Jaune d'œuf",
    'Oeuf de caille, cru': 'Œuf de caille', 'Oeuf de cane, cru': 'Œuf de cane', "Oeuf d'oie, cru": "Œuf d'oie", 'Oeuf de dinde, cru': 'Œuf de dinde',
    'Huile d\'olive vierge extra': "Huile d'olive vierge extra",
    'Huile ou beurre de cacao': 'Beurre de cacao', 'Huile ou graisse de coco, vierge': 'Huile de coco vierge',
    'Sucre blanc': 'Sucre en poudre', 'Sel blanc alimentaire, non iodé, non fluoré (marin, ignigène ou gemme)': 'Sel fin',
    'Sel blanc alimentaire, iodé, non fluoré (marin, ignigène ou gemme)': 'Sel fin iodé',
    'Fleur de sel, non iodée, non fluorée': 'Fleur de sel', 'Sel marin gris, non iodé, non fluoré': 'Gros sel gris',
    'Chocolat noir 50 % de cacao environ, tablette': 'Chocolat noir 50 %', 'Chocolat noir 70 % de cacao environ, de dégustation, tablette': 'Chocolat noir 70 %',
    'Chocolat noir 40% de cacao et plus, à pâtisser, tablette': 'Chocolat noir pâtissier', 'Chocolat au lait, tablette': 'Chocolat au lait',
    'Chocolat blanc, tablette': 'Chocolat blanc',
    'Pain blanc (par ex. : baguette, boule…)': 'Baguette', 'Pain de tradition française (par ex. : baguette, boule…)': 'Baguette tradition',
    'Pain de mie blanc, préemballé': 'Pain de mie', 'Pain pour burger ou hot dog (bun), préemballé': 'Pain burger (bun)',
    'Pain complet ou intégral (à la farine T150)': 'Pain complet', 'Pain bis (à la farine T80 ou T110)': 'Pain bis',
    'Pain aux céréales et/ou graines': 'Pain aux céréales', 'Tortilla souple (à garnir), à base de blé': 'Tortilla de blé',
    'Tortilla souple (à garnir), à base de maïs': 'Tortilla de maïs', 'Bretzel, pain frais': 'Bretzel',
    'Farine de blé tendre ou froment T55 (pour pains)': 'Farine de blé T55', 'Farine de blé tendre ou froment T45 (pour pâtisserie)': 'Farine de blé T45',
    'Farine de blé tendre ou froment T65': 'Farine de blé T65', 'Farine d\'épeautre (grand épeautre)': "Farine d'épeautre",
    'Farine de seigle T170': 'Farine de seigle', 'Amidon de maïs ou fécule de maïs': 'Fécule de maïs',
    'Pâtes sèches, standard, crues': 'Pâtes sèches', 'Pâtes fraîches, aux oeufs, crues': 'Pâtes fraîches aux œufs',
    'Pâtes sèches, aux oeufs, crues': 'Pâtes sèches aux œufs', 'Pâtes sèches, au blé complet, crues': 'Pâtes complètes',
    'Graine de couscous (semoule de blé dur précuite), à cuire': 'Semoule de couscous', 'Polenta ou semoule de maïs, précuite, à cuire': 'Polenta',
    'Riz thaï ou basmati, cru': 'Riz basmati', 'Riz blanc, cru': 'Riz blanc', 'Riz blanc étuvé, cru': 'Riz étuvé',
    'Vermicelles de riz sèches, crues': 'Vermicelles de riz', 'Gnocchi à la pomme de terre, à cuire': 'Gnocchi de pomme de terre',
    'Gnocchi à la semoule, à cuire': 'Gnocchi à la semoule', 'Boulgour de blé, cru': 'Boulgour',
    'Pâte brisée, pur beurre, préemballée, crue': 'Pâte brisée pur beurre', 'Pâte brisée, matière grasse végétale, préemballée, crue': 'Pâte brisée',
    'Pâte feuilletée, pur beurre, préemballée, crue': 'Pâte feuilletée pur beurre', 'Pâte feuilletée, matière grasse végétale, crue': 'Pâte feuilletée',
    'Pâte sablée, préemballée, crue': 'Pâte sablée', 'Pâte sablée, pur beurre, préemballée, crue': 'Pâte sablée pur beurre',
    'Pâte phyllo ou pâte filo, crue': 'Pâte filo', 'Pâte à pizza, préemballée, crue': 'Pâte à pizza', 'Pâte à pizza fine, préemballée, crue': 'Pâte à pizza fine',
    'Feuille de brick ou khatfa, préemballée': 'Feuille de brick',
    'Vin blanc sec': 'Vin blanc sec', 'Bière "coeur de marché" (4-5° alcool)': 'Bière blonde', 'Eau de vie de vin type armagnac ou cognac': 'Cognac',
    'Eau de vie type calvados': 'Calvados', 'Eau de vie de fruits': 'Eau-de-vie de fruits (kirsch, poire)', 'Apéritif à base de vin ou vermouth': 'Vermouth',
    'Bouillon de boeuf, déshydraté': 'Bouillon de bœuf déshydraté', 'Bouillon de légumes, déshydraté': 'Bouillon de légumes déshydraté',
    'Bouillon de volaille, déshydraté': 'Bouillon de volaille déshydraté', 'Fond de veau pour sauces et cuisson, déshydraté': 'Fond de veau déshydraté',
    'Fond de volaille pour sauces et cuisson, déshydraté': 'Fond de volaille déshydraté', 'Court-bouillon pour poissons, déshydraté': 'Court-bouillon déshydraté',
    'Fumet de poisson, prêt à consommer, préemballé': 'Fumet de poisson', 'Fond de veau, préemballé': 'Fond de veau',
    'Bouillon de viande et légumes type pot-au-feu, non dégraissé, déshydraté': 'Bouillon pot-au-feu déshydraté',
    'Gélatine, sèche': 'Gélatine', 'Levure de boulanger fraîche': 'Levure de boulanger fraîche', 'Levure de boulanger déshydratée': 'Levure de boulanger sèche',
    'Levure chimique ou poudre à lever': 'Levure chimique', 'Vanille, extrait alcoolique': 'Extrait de vanille', 'Vanille, extrait aqueux': 'Arôme de vanille',
    'Vanille, gousse': 'Gousse de vanille', 'Gelée au madère': 'Gelée au madère', 'Bicarbonate de soude': 'Bicarbonate de soude',
    'Ketchup, préemballé': 'Ketchup', 'Mayonnaise (70% MG min.), préemballée': 'Mayonnaise', 'Sauce soja, préemballée': 'Sauce soja',
    'Harissa (sauce au piment), préemballée': 'Harissa', 'Sauce nuoc mâm ou sauce au poisson, préemballée': 'Nuoc-mâm',
    "Sauce d'huître, préemballée": "Sauce d'huître", 'Sauce teriyaki, préemballée': 'Sauce teriyaki',
    'Coulis de fruits rouges (framboises, fraises, groseilles, cassis)': 'Coulis de fruits rouges',
    'Tofu nature, préemballé': 'Tofu', 'Tofu soyeux, préemballé': 'Tofu soyeux', 'Tofu fumé, préemballé': 'Tofu fumé', 'Seitan, préemballé': 'Seitan',
    'Préparation culinaire à base de soja, type "crème de soja"': 'Crème de soja',
    'Agar (algue), séché': 'Agar-agar', 'Nori (Porphyra sp., Pyropia), séchée ou déshydratée': 'Algue nori',
    'Kombu royal (Saccharina latissima), séché ou déshydraté': 'Algue kombu', 'Dulse (Palmaria palmata), séchée ou déshydratée': 'Algue dulse',
    'Laitue de mer (Ulva sp.), séchée ou déshydratée': 'Laitue de mer', 'Wakamé atlantique (Alaria esculenta), séché ou déshydraté': 'Algue wakamé',
    'Spiruline (Spirulina sp.), séchée ou déshydratée': 'Spiruline',
    'Moutarde': 'Moutarde de Dijon', 'Moutarde à l\'ancienne': "Moutarde à l'ancienne", 'Vinaigre': "Vinaigre d'alcool",
    'Cornichon, au vinaigre': 'Cornichons', 'Câpres, au vinaigre': 'Câpres', 'Oignon au vinaigre': 'Oignons grelots au vinaigre',
    'Cornichon, aigre-doux': 'Cornichons aigres-doux', 'Olive noire, en saumure, égouttée': 'Olives noires',
    'Olive verte, en saumure, égouttée': 'Olives vertes', 'Olive noire, à l\'huile (à la grecque)': 'Olives noires à la grecque',
    'Saumon fumé': 'Saumon fumé', 'Haddock (fumé) ou églefin fumé': 'Haddock', 'Hareng fumé, doux': 'Hareng fumé',
    'Anchois, filets, salés, à l\'huile, semi-conserve, égouttés': "Anchois à l'huile", 'Morue, salée, sèche': 'Morue salée',
    'Thon, au naturel, appertisé, égoutté': 'Thon au naturel (conserve)', 'Sardine, à l\'huile, appertisée, égouttée': "Sardines à l'huile",
    "Sardine, à l'huile d'olive, appertisée, égouttée": "Sardines à l'huile d'olive", 'Caviar, semi-conserve': 'Caviar',
    'Oeufs de lompe ou oeufs de lump, semi-conserve': 'Œufs de lompe', 'Oeufs de saumon du Pacifique, semi-conserve': 'Œufs de saumon',
    'Oeufs de truite, semi-conserve': 'Œufs de truite', 'Tarama, aux oeufs de cabillaud, préemballé': 'Tarama',
    'Crabe, miettes et ou pattes décortiquées, appertisé, égoutté': 'Chair de crabe (conserve)', 'Surimi, bâtonnets, tranche ou râpé saveur crabe': 'Surimi',
    'Maquereau, fumé': 'Maquereau fumé', 'Truite, élevage, fumée': 'Truite fumée', 'Hareng mariné ou rollmops, préemballé': 'Rollmops',
    "Thon à l'huile de tournesol, entier, appertisé, égoutté": "Thon à l'huile (conserve)",
    'Crevette, cuite': 'Crevette rose cuite', 'Crevette grise, cuite': 'Crevette grise cuite', 'Bulot ou buccin, cuit': 'Bulot cuit',
    'Crabe ou tourteau, bouilli/cuit à l\'eau': 'Tourteau cuit', 'Araignée de mer, bouillie/cuite à l\'eau': 'Araignée de mer cuite',
    "Langoustine, bouillie/cuite à l'eau": 'Langoustine cuite', 'Coque, cuite': 'Coques',
    'Confit de canard, appertisé': 'Confit de canard', 'Canard, magret fumé': 'Magret de canard fumé', 'Foie gras, canard, entier, cuit': 'Foie gras de canard mi-cuit',
    'Foie gras, canard, cru': 'Foie gras de canard cru', 'Lardon nature, cru': 'Lardons nature', 'Lardon fumé, cru': 'Lardons fumés',
    'Poitrine de porc en salaison, fumée, crue': 'Poitrine fumée', 'Poitrine de porc en salaison, nature, crue': 'Poitrine salée',
    'Poitrine de porc demi-sel': 'Petit salé (poitrine demi-sel)', 'Pied de porc demi-sel': 'Pied de porc demi-sel',
    'Andouillette, à cuire': 'Andouillette', 'Andouillette de Troyes, à cuire': 'Andouillette de Troyes', 'Boudin noir, à cuire': 'Boudin noir',
    'Boudin blanc, à cuire': 'Boudin blanc', 'Boudin blanc truffé, à cuire': 'Boudin blanc truffé',
    'Jambon de porc à cuire ou jambon à rôtir/cuire au four': 'Jambon à cuire', 'Jambon cuit, fumé': 'Jambon cuit fumé',
    'Jambon cuit, de Paris, découenné dégraissé': 'Jambon blanc', 'Jambon sec de Parme': 'Jambon de Parme', 'Jambon sec Serrano': 'Jambon Serrano',
    'Pancetta ou poitrine roulée sèche': 'Pancetta', 'Saucisson sec pur porc, qualité supérieure': 'Saucisson sec supérieur',
    'Rosette ou fuseau': 'Rosette', 'Chair à saucisse, pur porc, crue': 'Chair à saucisse', 'Farce porc et boeuf crue': 'Farce porc et bœuf',
    'Saucisse fumée à cuire': 'Saucisse fumée', 'Saucisse de Montbéliard, à cuire': 'Saucisse de Montbéliard', 'Saucisse de Toulouse crue': 'Saucisse de Toulouse',
    'Chipolata crue': 'Chipolata', 'Merguez, boeuf et mouton, crue': 'Merguez', 'Diot cru': 'Diot',
    'Saucisse de Strasbourg ou knack, à cuire': 'Saucisse de Strasbourg', 'Pâté ou terrine de campagne': 'Pâté de campagne', 'Pâté en croûte': 'Pâté en croûte',
    'Rillettes du Mans (porc)': 'Rillettes du Mans', 'Rillettes pur oie': "Rillettes d'oie", 'Rillettes de canard': 'Rillettes de canard',
    'Coeur, boeuf, cru': 'Cœur de bœuf', 'Langue, boeuf, crue': 'Langue de bœuf', 'Rognon, boeuf, cru': 'Rognon de bœuf', 'Tripes, boeuf, crues': 'Tripes de bœuf',
    'Gésier, poulet, cru': 'Gésier de volaille', 'Foie, volaille, cru': 'Foie de volaille', 'Foie, génisse, cru': 'Foie de génisse',
    'Boeuf, à bourguignon ou pot-au-feu, cru': 'Bœuf à bourguignon', 'Boeuf, steak haché 10% MG cru': 'Bœuf haché 10 %', 'Boeuf, steak ou bifteck cru': 'Steak de bœuf',
    'Veau, steak haché 20% MG cru': 'Veau haché', 'Porc, maigre 90/10 cru': 'Porc haché maigre', 'Poulet, filet sans peau cru': 'Suprême de poulet (filet)',
    'Poulet fermier, viande et peau crues': 'Poulet fermier entier', 'Poulet, cuisse, viande et peau crue': 'Cuisse de poulet',
    'Poulet, haut de cuisse, viande crue': 'Haut de cuisse de poulet', 'Poulet, pilon cru': 'Pilon de poulet', 'Poulet, aile, viande et peau crues': 'Aile de poulet',
    'Poule, viande et peau crues': 'Poule', 'Dinde, escalope crue': 'Escalope de dinde', 'Dinde, cuisse, viande et peau crues': 'Cuisse de dinde',
    'Dinde, aile crue': 'Aile de dinde', 'Dinde, haut de cuisse cru': 'Haut de cuisse de dinde', 'Canard, magret cru': 'Magret de canard',
    'Canard, cuisse avec peau, sans os, crue': 'Cuisse de canard', 'Canard, viande et peau crues': 'Canard', 'Oie, viande et peau crues': 'Oie',
    'Chapon, viande et peau crues': 'Chapon', 'Caille, viande et peau crues': 'Caille', 'Pigeon, viande crue': 'Pigeon', 'Pintade, poitrine crue': 'Suprême de pintade',
    'Pintade, cuisse crue': 'Cuisse de pintade', 'Lapin, viande crue': 'Lapin', 'Faisan, viande et peau crues': 'Faisan',
    'Sanglier, viande crue': 'Sanglier', 'Lièvre, viande crue': 'Lièvre', 'Chevreuil, viande crue': 'Chevreuil', 'Cerf, viande crue': 'Cerf',
    'Cheval, steak ou bifteck cru': 'Steak de cheval', 'Mouton, épaule crue': 'Épaule de mouton', 'Mouton, gigot cru': 'Gigot de mouton', 'Mouton, pied cru': 'Pied de mouton',
    'Agneau, côtelette crue': "Côtelette d'agneau", 'Agneau, gigot cru': "Gigot d'agneau", 'Agneau, épaule crue': "Épaule d'agneau",
    'Agneau, collier cru': "Collier d'agneau", 'Agneau, selle crue': "Selle d'agneau", 'Agneau, côte filet crue': "Côte filet d'agneau",
    'Agneau, côte première crue': "Côte première d'agneau", 'Agneau, côte découverte crue': "Côte découverte d'agneau",
    'Saumon, élevage, cru': 'Saumon', 'Cabillaud, cru': 'Cabillaud', 'Lotte ou baudroie, crue': 'Lotte', 'Bar commun ou loup, cru': 'Bar',
    'Dorade royale ou daurade ou vraie daurade, élevage, crue': 'Dorade royale', 'Dorade grise ou daurade grise, ou griset, crue': 'Dorade grise',
    'Dorade rose ou daurade rose ou pageot rose, crue': 'Dorade rose', 'Carrelet ou plie ou plie commune, cru': 'Carrelet (plie)',
    'Lieu jaune ou colin, cru': 'Lieu jaune', 'Lieu ou colin d\'Alaska, cru': "Colin d'Alaska", 'Flétan de l\'Atlantique ou flétan, cru': 'Flétan',
    'Rascasse ou rascasse de profondeur, crue': 'Rascasse', 'Roussette ou petite roussette ou saumonette, crue': 'Saumonette (roussette)',
    'Rouget-barbet de roche, cru': 'Rouget barbet', 'Julienne ou lingue, crue': 'Lingue (julienne)', 'Truite ou truite fario, élevage, crue': 'Truite',
    'Truite arc en ciel, élevage, crue': 'Truite arc-en-ciel', 'Carpe,  élevage, crue': 'Carpe', 'Perche ou perche européenne, crue': 'Perche',
    'Bonite ou bonite à dos rayé, crue': 'Bonite', 'Églefin, cru': 'Églefin', 'Congre ou congre commun, cru': 'Congre', 'Turbot, cru': 'Turbot',
    'Thon rouge, cru': 'Thon rouge', 'Thon, cru': 'Thon', 'Omble chevalier, cru': 'Omble chevalier', 'Truite saumonée, crue': 'Truite saumonée',
    'Calmar ou calamar ou encornet, cru': 'Encornet (calamar)', 'Coquille Saint-Jacques, noix, crue': 'Noix de Saint-Jacques',
    'Huître creuse, crue': 'Huître creuse', 'Huître plate, crue': 'Huître plate', 'Moule commune, crue': 'Moule', 'Bulot ou buccin, cru': 'Bulot',
    'Crevette, crue': 'Crevette crue', 'Grenouille, cuisse, crue': 'Cuisse de grenouille', 'Escargot, cru': 'Escargot',
    'Champignon de Paris ou champignon de couche, cru': 'Champignon de Paris', 'Champignon, chanterelle ou girolle, crue': 'Girolle',
    'Champignon, morille, crue': 'Morille', 'Champignon, truffe noire, crue': 'Truffe noire', 'Champignon, pleurote, crue': 'Pleurote',
    'Champignon, cèpe, cru': 'Cèpe', 'Champignon, rosé des prés, cru': 'Rosé des prés', 'Champignon noir, séché': 'Champignon noir séché',
    'Champignon, lentin comestible ou shiitaké, séché': 'Shiitaké séché', 'Salade ou chicorée frisée, crue': 'Frisée',
    'Chou chinois pé-tsaï, cru': 'Chou chinois', 'Chou chinois pak choï ou pak choy (feuilles vertes ressemblant à des blettes), cru': 'Pak choï',
    'Chou romanesco ou brocoli à pomme, cru': 'Chou romanesco', 'Bette ou blette, côte (sans feuille), crue': 'Blette',
    'Poivron, vert, jaune ou rouge, cru': 'Poivron', 'Pois mange-tout ou pois gourmand, cru': 'Pois gourmand',
    'Salsifis noir, ou scorsonère d\'Espagne, cru': 'Salsifis', 'Épinard, jeunes pousses pour salades, cru': "Pousses d'épinard",
    'Mesclun ou salade, mélange de jeunes pousses': 'Mesclun', 'Salicorne (Salicornia sp.), crue': 'Salicorne',
    'Courge butternut (doubeurre), chair sans peau, crue': 'Courge butternut', 'Chayote ou christophine ou chouchou, crue': 'Chayote',
    'Graine germée de luzerne, crue': 'Graines germées de luzerne', 'Graine germée de radis, fraîche, crue': 'Graines germées de radis',
    'Asperge, blanche ou violette, pelée, crue': 'Asperge blanche', 'Tomate côtelée ou coeur de boeuf, crue': 'Tomate cœur de bœuf',
    'Maïs doux, en épis, surgelé, cru': 'Maïs doux en épi', 'Fève à écosser, fraîche, crue': 'Fève fraîche', 'Fève, pelée, fraîche, surgelée, crue': 'Fève pelée',
    'Haricot flageolet, frais, surgelé, cru': 'Flageolet frais', 'Haricot flageolet, vert, sec': 'Flageolet sec',
    'Pomme de terre, sans peau, crue': 'Pomme de terre', 'Pomme de terre nouvelle ou primeur, crue': 'Pomme de terre nouvelle',
    'Igname, pelée, crue': 'Igname', 'Manioc, racine crue': 'Manioc', 'Taro, tubercule, cru': 'Taro', 'Tapioca ou perles du Japon, cru': 'Tapioca',
    'Ceriser, chair et peau, sans noyau, crue': 'Cerise', 'Fruit de la passion ou maracudja, chair sans peau, avec pépins, cru': 'Fruit de la passion',
    'Clémentine ou mandarine, chair sans peau, sans pépins, crue': 'Clémentine', 'Melon cantaloup (par ex.: Charentais), chair sans peau, sans pépins, cru': 'Melon charentais',
    'Prune mirabelle, sans noyau, crue': 'Mirabelle', 'Mûre (de ronce), crue': 'Mûre', 'Pomelo (dit Pamplemousse) jaune, chair sans peau, sans pépins, cru': 'Pamplemousse jaune',
    'Pomelo (dit Pamplemousse) rose, chair sans peau, sans pépins, cru': 'Pamplemousse rose', 'Prune Reine-Claude, sans noyau, crue': 'Reine-claude',
    'Raisin blanc, à gros grain (type Italia ou Dattier), cru': 'Raisin blanc', 'Citron vert ou lime, chair sans peau, sans pépins, cru': 'Citron vert',
    'Nectarine ou brugnon, jaune, chair et peau, sans noyau, crue': 'Nectarine jaune', 'Nectarine ou brugnon, blanche, chair et peau, sans noyau, crue': 'Nectarine blanche',
    'Canneberge ou cranberry, crue': 'Canneberge', 'Canneberge ou cranberry, séchée, sucrée': 'Canneberge séchée',
    'Melon miel ou melon honeydew, chair sans peau, sans pépins, cru': 'Melon miel', 'Prune violette, sans noyau, crue': 'Quetsche',
    'Nèfle du Japon, chair et peau, sans noyau, crue': 'Nèfle', 'Kumquat, chair et peau, sans pépin, cru': 'Kumquat',
    'Litchi, chair sans peau, sans noyau, cru': 'Litchi', 'Longan, chair sans peau, sans noyau, cru': 'Longan', 'Citron, zeste, cru': 'Zeste de citron',
    'Rhubarbe, tige, crue': 'Rhubarbe', 'Figue de Barbarie, chair et peau, avec pépins, crue': 'Figue de Barbarie', 'Banane plantain, crue': 'Banane plantain',
    'Abricot, dénoyauté, sec': 'Abricot sec', 'Datte, chair et peau, sans noyau, sèche': 'Datte', 'Figue, sèche': 'Figue sèche',
    'Pruneau, sans noyau, sec': 'Pruneau', 'Raisin sec': 'Raisins secs',
    'Amande, avec peau, sans sel ajouté': 'Amande', 'Amande, émondée, sans sel ajouté': 'Amande émondée', 'Noisette, sans sel ajouté': 'Noisette',
    'Noix, cerneau, séchée': 'Cerneaux de noix', 'Noix de coco, chair, fraîche': 'Noix de coco', 'Noix de coco, chair, sèche': 'Noix de coco râpée',
    'Noix du Brésil ou noix d\'Amazonie, sans sel ajouté': 'Noix du Brésil', 'Pistache, grillée, sans sel ajouté': 'Pistache',
    'Cacahuète, sans sel ajouté': 'Cacahuète', 'Noix de pécan, sans sel ajouté': 'Noix de pécan', 'Noix de macadamia, sans sel ajouté': 'Noix de macadamia',
    'Noix de cajou, grillée, salée': 'Noix de cajou', 'Sésame, graine': 'Graines de sésame', 'Sésame, graine décortiquée': 'Graines de sésame décortiquées',
    'Tournesol, graine': 'Graines de tournesol', 'Lin, graine': 'Graines de lin', 'Pignon de pin': 'Pignons de pin', 'Châtaigne, crue': 'Châtaigne',
    'Beurre de cacahuète ou pâte d\'arachide': 'Beurre de cacahuète', 'Tahin ou purée de sésame': 'Tahin (purée de sésame)',
    'Lentille corail, sèche': 'Lentilles corail', 'Lentille verte, sèche': 'Lentilles vertes', 'Lentille blonde, sèche': 'Lentilles blondes',
    'Haricot blanc, sec': 'Haricots blancs secs', 'Haricot rouge, sec': 'Haricots rouges secs', 'Pois cassé, sec': 'Pois cassés',
    'Pois chiche, sec': 'Pois chiches secs', 'Fève, sèche': 'Fèves sèches', 'Haricot mungo, sec': 'Haricot mungo', 'Soja, graine entière': 'Graines de soja',
    'Ail, cru': 'Ail', 'Ciboule ou ciboulette, fraîche': 'Ciboulette', 'Coriandre, fraiche': 'Coriandre fraîche', 'Raifort, frais': 'Raifort',
    'Ail séché, poudre': 'Ail en poudre', 'Herbes de Provence, séchées': 'Herbes de Provence', 'Laurier, feuille': 'Laurier',
    'Noix de muscade': 'Noix de muscade', 'Clou de girofle': 'Clou de girofle', 'Quatre épices, poudre': 'Quatre-épices',
    'Poivre de Cayenne ou piment de Cayenne, poudre': 'Piment de Cayenne', 'Gingembre, racine fraîche': 'Gingembre frais', 'Sel au céleri': 'Sel de céleri',
    'Huile ou graisse de coco (coprah), raffinée': 'Huile de coco', 'Lait de coco': 'Lait de coco', 'Miel': 'Miel', 'Sucre roux': 'Sucre roux (cassonade)',
    'Sucre vanillé': 'Sucre vanillé', 'Mélasse de canne': 'Mélasse', 'Sirop d\'érable': "Sirop d'érable", 'Sirop d\'agave': "Sirop d'agave",
    'Crème de marron ou confiture de châtaigne, préemballée': 'Crème de marron', 'Marmelade d\'orange ou confiture d\'orange (extra ou classique)': "Marmelade d'orange",
    'Gelée de groseille (extra ou classique)': 'Gelée de groseille', 'Confiture de lait': 'Confiture de lait',
    'Vinaigre de vin rouge': 'Vinaigre de vin rouge', 'Vinaigre balsamique': 'Vinaigre balsamique', 'Vinaigre de cidre': 'Vinaigre de cidre',
    'Crème de cassis': 'Crème de cassis', 'Cidre brut': 'Cidre brut', 'Bière brune': 'Bière brune', 'Bière blanche': 'Bière blanche',
    'Fromage type feta, au lait de brebis 100%': 'Feta', 'Fromage type feta, au lait de vache 100%': 'Fromage type feta (vache)',
    'Feta, au lait de brebis 70% minimum et lait de chèvre 30% maximum': 'Feta AOP', 'Brocciu ou brucciu corse, fromage à base de lactosérum de brebis et/ou de chèvre non affiné': 'Brocciu',
    'Brousse (fromage de brebis frais au lactosérum)': 'Brousse', 'Fromage de chèvre frais, type palet, crottin ou bûchette': 'Chèvre frais',
    'Mozzarella au lait de vache': 'Mozzarella', 'Fromage de chèvre bûche': 'Bûche de chèvre', 'Fromage de chèvre demi-sec': 'Chèvre demi-sec',
    'Fromage de chèvre à pâte molle et croûte fleurie (type camembert, cabécou)': 'Cabécou', 'Fromage de brebis à pâte molle et croûte fleurie': 'Brebis à croûte fleurie',
    'Crottin de Chavignol (fromage de chèvre)': 'Crottin de Chavignol', 'Rocamadour (fromage de chèvre)': 'Rocamadour', 'Valençay (fromage de chèvre)': 'Valençay',
    'Selles-sur-Cher (fromage de chèvre)': 'Selles-sur-Cher', 'Sainte-Maure de Touraine (fromage de chèvre)': 'Sainte-Maure de Touraine',
    'Camembert au lait cru ou thermisé': 'Camembert', 'Maroilles, sans précision': 'Maroilles', 'Roquefort (fromage de brebis)': 'Roquefort',
    'Fromage bleu d\'Auvergne': "Bleu d'Auvergne", 'Fromage bleu des Causses': 'Bleu des Causses', 'Bleu de Gex ou fromage bleu du Haut-Jura ou bleu de Septmoncel': 'Bleu de Gex',
    'Emmental ou emmenthal': 'Emmental', 'Emmental de Savoie ou emmenthal de Savoie': 'Emmental de Savoie', 'Gruyère IGP France': 'Gruyère',
    'Ossau-Iraty (fromage de brebis)': 'Ossau-Iraty', 'Pecorino (fromage de brebis)': 'Pecorino', 'Saint-Nectaire, sans précision': 'Saint-Nectaire',
    'Raclette (fromage)': 'Raclette', 'Saint-Paulin (fromage à pâte pressée non cuite demi-ferme)': 'Saint-Paulin', 'Tomme ou tome de vache': 'Tomme de vache',
    'Tomme ou tome de Savoie': 'Tomme de Savoie', 'Mimolette vieille (12 mois d\'affinage minimum)': 'Mimolette vieille',
    'Fromage à pâte molle et croûte mixte (lavée et fleurie) colorée': 'Fromage à croûte mixte',
    'Mont d\'or ou vacherin du Haut-Doubs (produit en France) ou vacherin-Mont d\'Or (produit en Suisse)': "Mont d'Or",
    'Fromage de chèvre à pâte molle non pressée non cuite et croûte naturelle': 'Chèvre affiné',
    'Fromage frais type petit suisse, nature, 10% MG environ': 'Petit-suisse nature',
    'Pomme, chair et peau, crue': 'Pomme', 'Poire, chair et peau, crue': 'Poire', 'Pêche, chair et peau, sans noyau, crue': 'Pêche',
    'Navet, pelé, cru': 'Navet', 'Concombre, chair et peau, cru': 'Concombre', 'Courgette, chair et peau, crue': 'Courgette',
    'Potimarron, chair sans peau, cru': 'Potimarron', 'Courge musquée, chair sans peau, crue': 'Courge musquée', 'Courge spaghetti, chair sans peau, crue': 'Courge spaghetti',
    'Citrouille, chair sans peau, crue': 'Citrouille', 'Avocat, chair sans peau, sans noyau, cru': 'Avocat', 'Gombo, fruit, cru': 'Gombo',
    'Huile de tournesol': 'Huile de tournesol', 'Huile de colza': 'Huile de colza',
    'Cannelle, poudre': 'Cannelle', 'Cardamome, poudre': 'Cardamome', 'Carvi, graine': 'Carvi', 'Coriandre, graine': 'Coriandre en graines',
    'Cumin, graine': 'Cumin', 'Curcuma, poudre': 'Curcuma', 'Curry, poudre': 'Curry', 'Fenouil, graine': 'Graines de fenouil', 'Fenugrec, graine': 'Fenugrec',
    'Gingembre, poudre': 'Gingembre en poudre', 'Paprika, poudre': 'Paprika', 'Pavot, graine': 'Graines de pavot', 'Poivre noir, poudre': 'Poivre noir',
    'Poivre blanc, poudre': 'Poivre blanc', 'Jambon cru': 'Jambon cru', 'Pintade, viande crue': 'Pintade', 'Asperge, verte, crue': 'Asperge verte',
    'Artichaut, fond, surgelé, cru': "Fond d'artichaut", 'Tomate, séchée': 'Tomates séchées', 'Carotte, déshydratée': 'Carotte déshydratée',
    'Oignon, séché': 'Oignon séché', 'Lait en poudre, entier': 'Lait en poudre entier', 'Lait en poudre, écrémé': 'Lait en poudre écrémé',
    'Persil, frais': 'Persil', 'Thym, frais': 'Thym', 'Romarin, frais': 'Romarin', 'Sauge, fraîche': 'Sauge', 'Basilic, frais': 'Basilic',
    'Menthe, fraîche': 'Menthe', 'Estragon, frais': 'Estragon', 'Aneth, frais': 'Aneth', 'Cerfeuil, frais': 'Cerfeuil',
    'Maïs doux, surgelé, cru': 'Maïs doux en grains', 'Champignon de Paris ou champignon de couche, surgelé, cru': 'Champignon de Paris',
    'Poivron, vert, jaune ou rouge, cru': 'Poivron', 'Petits pois, crus': 'Petits pois', 'Haricot vert, cru': 'Haricot vert',
}
ANIMAL = {'Bœuf': 'bœuf', 'Veau': 'veau', 'Porc': 'porc', 'Cheval': 'cheval', 'agneau': 'agneau', 'porc': 'porc', 'veau': 'veau', 'bœuf': 'bœuf',
          'poulet': 'poulet', 'dinde': 'dinde', 'canard': 'canard', 'oie': 'oie', 'lapin': 'lapin', 'génisse': 'génisse', 'volaille': 'volaille'}
def de(x):
    return ("d'" if x[0].lower() in 'aeiouéèêhœ' else 'de ') + x
def pretty(n):
    m = re.match(r"^(Bœuf|Veau|Porc|Cheval), (.+)$", n)
    if m: return m.group(2)[0].upper() + m.group(2)[1:] + ' ' + de(ANIMAL[m.group(1)])
    m = re.match(r"^(Cervelle|Cœur|Foie|Langue|Ris|Rognon), (\w+)$", n)
    if m and m.group(2) in ANIMAL: return m.group(1) + ' ' + de(m.group(2))
    n = re.sub(r', (séchée?s?|déshydratée?s?)$', r' \1', n)
    n = re.sub(r' \(extra ou classique\)$', '', n)
    n = re.sub(r'^Confiture de prune, par ex.*$', 'Confiture de prune', n)
    return n

STOP_SEG = re.compile(r"^(crue?s?|frais|fraîche|fraiche|chair et peau|chair sans peau|sans noyau|sans pépins?|avec pépins|dénoyauté|"
                      r"pelée?|sans peau|surgelée?s?|préemballée?|rayon frais|sans sel ajouté|élevage|sauvage|à cuire|tout type|"
                      r"découennée?|dégraissée?|désossée?|sans jarret|sans bateau|viande crue|viande et peau crues|viande crue)$")

def clean(nom):
    return pretty(clean0(nom))

def clean0(nom):
    if nom in RENAME: return RENAME[nom]
    segs = [s.strip() for s in nom.split(',')]
    out = []
    for i, s in enumerate(segs):
        s = re.sub(r'\s+(crue?s?)$', '', s)
        if i > 0 and (not s or STOP_SEG.match(s)): continue
        out.append(s)
    n = ', '.join(out)
    n = re.sub(r'\bBoeuf\b', 'Bœuf', n); n = re.sub(r'\bboeuf\b', 'bœuf', n)
    n = re.sub(r'\bOeuf', 'Œuf', n); n = re.sub(r'\boeuf', 'œuf', n)
    n = re.sub(r'\bCoeur', 'Cœur', n); n = re.sub(r'\bcoeur', 'cœur', n)
    return n

# ---------- Synonymes de cuisine (clé = nom canonique) ----------
SYN = {
    'Crème liquide entière 30 %': ['crème liquide', 'crème fleurette', 'crème entière liquide', 'crème fraîche liquide', 'crème UHT', 'crème 30 %'],
    'Crème fraîche épaisse': ['crème épaisse', 'crème fraîche', 'crème crue épaisse'],
    'Crème double 35 %': ['crème double', 'crème d\'Isigny'], 'Crème liquide légère': ['crème légère liquide', 'crème 15 %'],
    'Crème fraîche légère épaisse': ['crème légère épaisse'],
    'Beurre doux': ['beurre', 'beurre doux AOP', 'beurre extra-fin'], 'Beurre demi-sel': ['beurre salé'],
    'Lait entier': ['lait'], 'Lait demi-écrémé': ['lait demi écrémé', 'lait 1/2 écrémé'],
    'Œuf': ['œufs', 'oeuf', 'oeufs', 'œuf entier', 'œuf frais', 'œuf calibre moyen'],
    "Jaune d'œuf": ["jaunes d'œufs", 'jaune'], "Blanc d'œuf": ["blancs d'œufs", 'blanc'],
    'Sucre en poudre': ['sucre', 'sucre blanc', 'sucre semoule', 'sucre cristal'], 'Sucre roux (cassonade)': ['cassonade', 'vergeoise', 'sucre roux'],
    'Farine de blé T55': ['farine', 'farine de blé', 'farine T55', 'farine boulangère'], 'Farine de blé T45': ['farine pâtissière', 'farine T45', 'farine de gruau'],
    'Fécule de maïs': ['maïzena', 'amidon de maïs', 'fécule'], 'Sel fin': ['sel', 'sel de table'], 'Gros sel gris': ['gros sel', 'sel gris', 'sel de Guérande'],
    'Poivre noir': ['poivre', 'poivre moulu', 'poivre du moulin', 'poivre en grains'], 'Poivre blanc': ['poivre blanc moulu'],
    "Huile d'olive vierge extra": ["huile d'olive"], 'Huile de tournesol': ['huile neutre', 'huile de friture'], 'Huile de colza': [],
    'Pomme de terre': ['pommes de terre', 'patate', 'pomme de terre à chair ferme', 'pomme de terre farineuse', 'bintje', 'charlotte'],
    'Pomme de terre nouvelle': ['pommes de terre grenaille', 'grenaille', 'primeur'],
    'Oignon': ['oignons', 'oignon blanc'], 'Oignon jaune': ['oignon de cuisine'], 'Oignon rouge': ['oignon violet'],
    'Échalote': ['échalotes', 'échalote grise'], 'Ail': ['gousse d\'ail', 'ail rose', 'ail blanc', 'ail violet'],
    'Carotte': ['carottes', 'carotte fane'], 'Poireau': ['poireaux', 'blanc de poireau'], 'Céleri branche': ['céleri', 'branche de céleri'],
    'Céleri-rave': ['céleri boule'], 'Tomate ronde': ['tomate', 'tomates', 'tomate grappe'], 'Tomate cerise': ['tomates cerises'],
'Champignon de Paris': ['champignons', 'champignon blanc', 'champignons de couche'],
    'Persil': ['persil plat', 'persil frisé'], 'Ciboulette': ['ciboule'], 'Thym': ['thym frais', 'branche de thym'], 'Laurier': ['feuille de laurier', 'laurier sauce'],
    'Gousse de vanille': ['vanille', 'vanille bourbon'], 'Extrait de vanille': ['vanille liquide'],
    'Gélatine': ['feuille de gélatine', 'gélatine en feuilles', 'gélatine en poudre'], 'Levure chimique': ['poudre à lever', 'levure pâtissière'],
    'Levure de boulanger fraîche': ['levure fraîche', 'levure de boulanger'],
    'Citron': ['citron jaune', 'jus de citron'], 'Citron vert': ['lime', 'citron vert (lime)'], 'Orange': ['oranges', 'jus d\'orange'],
    'Pomme': ['pommes', 'pomme à cuire'], 'Pomme Golden': ['golden'], 'Pomme Granny Smith': ['granny smith', 'granny'],
    'Poire': ['poires'], 'Poire Williams': ['williams'], 'Fraise': ['fraises'], 'Framboise': ['framboises'],
    'Suprême de poulet (filet)': ['blanc de poulet', 'filet de poulet', 'escalope de poulet', 'suprême de volaille'],
    'Poulet fermier entier': ['poulet', 'poulet entier', 'poulet fermier', 'volaille'], 'Cuisse de poulet': ['cuisses de poulet'],
    'Bœuf à bourguignon': ['bœuf à braiser', 'bœuf à pot-au-feu', 'paleron', 'macreuse', 'gîte'], 'Bœuf haché 10 %': ['bœuf haché', 'viande hachée', 'steak haché'],
    'Bœuf, filet': ['filet de bœuf', 'tournedos'], 'Bœuf, entrecôte': ['entrecôte'], 'Bœuf, faux-filet': ['faux-filet', 'contre-filet'],
    'Bœuf, rumsteck': ['rumsteck', 'pavé de rumsteck'], 'Bœuf, bavette d\'aloyau': ['bavette'], 'Bœuf, onglet': ['onglet'], 'Bœuf, côte': ['côte de bœuf'],
    'Bœuf, joue': ['joue de bœuf'], 'Bœuf, paleron': ['paleron de bœuf'], 'Bœuf, plat de côtes': ['plat de côtes'], 'Bœuf, queue': ['queue de bœuf'],
    'Bœuf, jarret': ['jarret de bœuf'], 'Veau, escalope': ['escalope de veau'], 'Veau, épaule': ['épaule de veau', 'veau à blanquette', 'tendron'],
    'Veau, jarret': ['jarret de veau', 'osso buco'], 'Veau, noix': ['noix de veau'], 'Veau, côte': ['côte de veau'], 'Veau, poitrine': ['poitrine de veau', 'tendron de veau'],
    'Porc, échine': ['échine de porc'], 'Porc, filet mignon': ['filet mignon'], 'Porc, épaule': ['épaule de porc', 'porc à braiser'], 'Porc, côte': ['côte de porc'],
    'Porc, poitrine': ['poitrine de porc', 'poitrine fraîche'], 'Porc, travers': ['travers de porc', 'ribs'], 'Porc, rôti': ['rôti de porc'],
    'Porc, palette': ['palette de porc'], 'Porc, rouelle de jambon': ['rouelle de porc'], 'Porc, carré': ['carré de porc'],
    "Gigot d'agneau": ['gigot'], "Épaule d'agneau": ['épaule d\'agneau désossée'], 'Magret de canard': ['magret'], 'Cuisse de canard': ['cuisse de canard confite crue'],
    'Lardons fumés': ['lardons', 'lardon fumé'], 'Lardons nature': ['lardons natures', 'lardons salés'], 'Poitrine fumée': ['bacon', 'poitrine de porc fumée'],
    'Jambon blanc': ['jambon cuit', 'jambon de Paris', 'jambon'], 'Jambon cru': ['jambon sec'], 'Chair à saucisse': ['farce à saucisse'],
    'Saumon': ['pavé de saumon', 'filet de saumon', 'saumon frais'], 'Cabillaud': ['dos de cabillaud', 'filet de cabillaud', 'morue fraîche'],
    'Lotte': ['baudroie', 'queue de lotte'], 'Bar': ['loup', 'loup de mer', 'filet de bar'], 'Dorade royale': ['daurade', 'daurade royale', 'dorade'],
    'Merlu': ['colin', 'merlu blanc'], 'Lieu jaune': ['colin jaune'], 'Sole': ['filet de sole'], 'Thon': ['thon frais', 'thon albacore'],
    'Noix de Saint-Jacques': ['Saint-Jacques', 'coquilles Saint-Jacques', 'noix de coquilles'], 'Moule': ['moules', 'moules de bouchot'],
    'Crevette crue': ['crevettes', 'gambas', 'crevette tigrée'], 'Crevette rose cuite': ['crevettes roses', 'crevette bouquet'], 'Encornet (calamar)': ['calamar', 'encornet', 'calmar'],
    'Huître creuse': ['huîtres', 'huître'], 'Langoustine': ['langoustines'], 'Homard': ['homard bleu'],
    'Mozzarella': ['mozzarella di latte'], 'Parmesan': ['parmigiano', 'parmigiano reggiano'], 'Emmental': ['emmental râpé', 'gruyère râpé', 'fromage râpé'],
    'Comté': ['comté AOP'], 'Gruyère': ['gruyère français'], 'Chèvre frais': ['fromage de chèvre frais', 'chèvre'], 'Bûche de chèvre': ['fromage de chèvre'],
    'Fromage blanc 3 %': ['fromage blanc'], 'Yaourt nature': ['yaourt', 'yogourt'], 'Mascarpone': [], 'Ricotta': [],
    'Chocolat noir pâtissier': ['chocolat noir', 'chocolat de couverture', 'chocolat pâtissier'], 'Chocolat noir 70 %': ['chocolat 70 %'],
    'Amande émondée': ['poudre d\'amande', 'amandes en poudre', 'amandes effilées'], 'Noisette': ['noisettes', 'poudre de noisette'],
    'Cerneaux de noix': ['noix', 'noix décortiquées'], 'Pignons de pin': ['pignons'], 'Raisins secs': ['raisins de Corinthe'],
    'Vin blanc sec': ['vin blanc', 'vin blanc de cuisine'], 'Vin rouge': ['vin rouge de cuisine'], 'Cognac': ['armagnac', 'brandy'],
    'Eau-de-vie de fruits (kirsch, poire)': ['kirsch', 'eau-de-vie', 'alcool de poire'], 'Bière blonde': ['bière'],
    'Fond de veau': ['fond brun', 'fond brun de veau', 'jus de veau'], 'Fond de veau déshydraté': ['fond de veau en poudre'],
    'Fond de volaille déshydraté': ['fond blanc de volaille', 'fond blanc'], 'Bouillon de volaille déshydraté': ['bouillon de volaille', 'bouillon de poule', 'cube de bouillon'],
    'Bouillon de légumes déshydraté': ['bouillon de légumes'], 'Bouillon de bœuf déshydraté': ['bouillon de bœuf'], 'Fumet de poisson': ['fumet'],
    'Moutarde de Dijon': ['moutarde', 'moutarde forte'], "Moutarde à l'ancienne": ['moutarde en grains'], "Vinaigre d'alcool": ['vinaigre blanc', 'vinaigre cristal'],
    'Vinaigre de vin rouge': ['vinaigre de vin'], 'Cornichons': ['cornichon'], 'Câpres': ['câpre'],
    'Pâte feuilletée pur beurre': ['pâte feuilletée', 'feuilletage'], 'Pâte brisée pur beurre': ['pâte brisée', 'pâte à foncer'],
    'Pâte sablée pur beurre': ['pâte sablée', 'pâte sucrée'], 'Pâtes sèches': ['pâtes', 'spaghetti', 'penne', 'tagliatelles sèches', 'coquillettes', 'macaroni'],
    'Pâtes fraîches aux œufs': ['tagliatelles fraîches', 'pâtes fraîches'], 'Riz blanc': ['riz', 'riz long'], 'Riz rond': ['riz arborio', 'riz à risotto', 'riz carnaroli', 'riz à dessert'],
    'Semoule de blé dur': ['semoule', 'semoule fine'], 'Semoule de couscous': ['couscous', 'graine de couscous'],
    'Lentilles vertes': ['lentilles', 'lentilles du Puy'], 'Haricots blancs secs': ['haricots blancs', 'lingots', 'cocos'],
    'Pois chiches secs': ['pois chiches'], 'Baguette': ['pain', 'pain blanc'], 'Pain de mie': ['pain de mie blanc'], 'Pain de campagne': ['pain rustique'],
    'Noix de muscade': ['muscade', 'muscade râpée'], 'Clou de girofle': ['girofle', 'clous de girofle'], 'Cannelle': ['cannelle en poudre', 'bâton de cannelle'],
    'Safran': ['pistils de safran'], 'Piment d\'Espelette': ['espelette'], 'Gingembre frais': ['gingembre'], 'Coriandre fraîche': ['coriandre', 'cilantro'],
    'Estragon': ['estragon frais'], 'Cerfeuil': ['cerfeuil frais'], 'Basilic': ['basilic frais'], 'Menthe': ['menthe fraîche'], 'Aneth': ['aneth frais'],
    'Romarin': ['romarin frais'], 'Sauge': ['sauge fraîche'], 'Herbes de Provence': ['herbes séchées'],
    'Épinard': ['épinards', 'épinard en branches'], 'Haricot vert': ['haricots verts', 'haricots extra-fins'], 'Petits pois': ['petit pois'],
    'Chou vert': ['chou', 'chou frisé de Milan', 'chou de Milan'], 'Chou-fleur': ['chou fleur'], 'Brocoli': ['brocolis'], 'Courgette': ['courgettes'],
    'Aubergine': ['aubergines'], 'Poivron rouge': ['poivrons rouges'], 'Poivron vert': ['poivrons verts'], 'Poivron jaune': ['poivrons jaunes'],
    'Laitue': ['salade', 'salade verte', 'laitue beurre'], 'Concombre': ['concombres'], 'Radis rouge': ['radis', 'radis roses'], 'Navet': ['navets', 'navet nouveau'],
    'Betterave rouge': ['betterave'], 'Endive': ['endives', 'chicon'], 'Asperge verte': ['asperges vertes', 'asperge'], 'Asperge blanche': ['asperges blanches'],
    'Potiron': ['courge'], 'Fenouil': ['bulbe de fenouil'], 'Artichaut': ['artichauts', 'artichaut breton', 'fond d\'artichaut'], 'Avocat': ['avocats'],
    'Girolle': ['girolles', 'chanterelle'], 'Cèpe': ['cèpes', 'bolet'], 'Morille': ['morilles'], 'Châtaigne': ['marron', 'marrons'],
    'Banane': ['bananes'], 'Abricot': ['abricots'], 'Cerise': ['cerises', 'griotte'], 'Pêche': ['pêches'], 'Prune': ['prunes'], 'Ananas': [],
    'Mangue': ['mangues'], 'Kiwi': ['kiwis'], 'Raisin blanc': ['raisin'], 'Rhubarbe': ['tige de rhubarbe'], 'Myrtille': ['myrtilles', 'bleuet'],
    'Miel': ['miel liquide', 'miel de fleurs'], 'Confiture d\'abricot': ['nappage abricot'], 'Lait de coco': ['crème de coco'],
    'Mayonnaise': ['mayo'], 'Sauce soja': ['soja salé', 'shoyu'], 'Olives noires': ['olive noire'], 'Olives vertes': ['olive verte'],
    'Escargot': ['escargots de Bourgogne', 'escargots'], 'Foie gras de canard cru': ['foie gras cru', 'lobe de foie gras'], 'Foie de volaille': ['foies de volaille'],
    'Veau, carré': ['carré de veau'], 'Ris, veau': ['ris de veau'], 'Rognon, veau': ['rognon de veau'], 'Lapin': ['lapin entier', 'râble de lapin'],
    'Pintade': ['pintade entière'], 'Canard': ['canard entier', 'canette'],
}

# ---------- Unité usuelle ----------
UNIT_L = re.compile(r"^(Lait(?! en poudre)|Crème liquide|Huile|Vin|Vinaigre|Bière|Cidre|Champagne|Cognac|Calvados|Rhum|Whisky|Gin$|Vodka|Liqueur|Vermouth|Marsala|Crème de cassis|Eau-de-vie|Pastis|Fumet|Fond de veau$|Sauce soja|Nuoc|Lait de coco|Crème de soja|Sirop|Coulis|Sauce|Extrait|Arôme|Mélasse)")
UNIT_PIECE = re.compile(r"^(Œuf|Avocat|Citron|Orange|Pamplemousse|Ananas|Mangue|Melon|Pastèque|Noix de coco$|Artichaut|Laitue|Batavia|Salade|Scarole|Frisée|"
                        r"Chou-fleur|Chou romanesco|Chou vert|Chou rouge|Chou blanc|Chou frisé|Chou chinois|Concombre|Fenouil|Céleri-rave|Potiron|Citrouille|"
                        r"Potimarron|Courge|Baguette|Pain|Bretzel|Tortilla|Blinis|Pâte (brisée|feuilletée|sablée|à pizza|filo)|Feuille de brick|Huître|"
                        r"Pigeon|Caille|Poulet fermier entier|Canard$|Pintade$|Lapin$|Poule$|Chapon|Faisan|Oie$|Kiwi|Grenade|Fruit de la passion|Mozzarella|Burrata|"
                        r"Camembert|Rocamadour|Crottin|Cabécou|Saint-Marcellin|Saint-Félicien|Selles|Valençay|Chèvre frais|Petit-suisse|Yaourt|Clémentine|"
                        r"Pak choï|Maïs doux en épi|Gousse de vanille|Langouste|Homard|Tourteau|Araignée)")
UNIT_BOTTE = re.compile(r"^(Persil|Ciboulette|Cerfeuil|Coriandre fraîche|Basilic|Menthe|Estragon|Aneth|Radis rouge|Cresson|Oseille|Thym|Romarin|Sauge|Bouquet garni|Asperge)")
def unite(n, f):
    if re.search(r'séch|poudre|déshydrat', n): return 'kg'
    if f == 'herbe' and not n.startswith(('Ail', 'Raifort', 'Gingembre')): return 'botte'
    if UNIT_BOTTE.match(n): return 'botte'
    if UNIT_PIECE.match(n) and f not in ('epicerie', 'epice', 'huile', 'herbe'): return 'pièce'
    if UNIT_L.match(n) or f == 'boisson': return 'L'
    return 'kg'

# ---------- Saisonnalité France (mois 1-12) ----------
SAISON = [
    (r'^Asperge', [4,5,6]), (r'^Artichaut', [5,6,7,8,9]), (r'^Aubergine', [6,7,8,9]), (r'^Betterave', [1,2,3,9,10,11,12]),
    (r'^Blette', [6,7,8,9,10]), (r'^Brocoli', [6,7,8,9,10,11]), (r'^Carotte', [1,2,3,4,5,6,7,8,9,10,11,12]), (r'^Céleri-rave', [1,2,3,9,10,11,12]),
    (r'^Céleri branche', [6,7,8,9,10]), (r'^(Champignon de Paris|Pleurote)', list(range(1,13))), (r'^Girolle', [6,7,8,9,10]), (r'^Cèpe', [8,9,10,11]),
    (r'^Morille', [3,4,5]), (r'^Truffe noire', [12,1,2]), (r'^Rosé des prés', [8,9,10]), (r'^Chou de Bruxelles', [10,11,12,1,2]),
    (r'^Chou-fleur', [1,2,3,4,9,10,11,12]), (r'^Chou romanesco', [9,10,11,12]), (r'^Chou (vert|rouge|blanc|frisé|kale)', [1,2,3,10,11,12]),
    (r'^Chou-rave', [5,6,7,8,9,10]), (r'^Concombre', [5,6,7,8,9]), (r'^Courgette', [5,6,7,8,9]), (r'^(Courge|Potiron|Potimarron|Citrouille)', [9,10,11,12,1]),
    (r'^Cresson', [3,4,5,9,10]), (r'^Endive', [1,2,3,4,10,11,12]), (r'^Épinard|^Pousses d', [3,4,5,9,10,11]), (r'^Fenouil', [6,7,8,9,10]),
    (r'^Fève', [5,6,7]), (r'^Haricot vert|^Haricot beurre|^Haricot plat', [6,7,8,9]), (r'^Flageolet frais', [7,8,9]), (r'^(Laitue|Batavia|Salade feuille|Salade sucrine)', [4,5,6,7,8,9,10]),
    (r'^Frisée|^Scarole', [8,9,10,11,12]), (r'^Mâche', [10,11,12,1,2,3]), (r'^Navet', [1,2,3,4,10,11,12]), (r'^Oignon|^Échalote|^Ail$', list(range(1,13))),
    (r'^Oseille', [4,5,6,7,8,9]), (r'^Panais', [10,11,12,1,2,3]), (r'^Petits pois|^Pois gourmand', [5,6,7]), (r'^Poireau', [1,2,3,4,9,10,11,12]),
    (r'^Poivron|^Piment$', [7,8,9,10]), (r'^Pomme de terre nouvelle', [5,6,7]), (r'^Pomme de terre$', list(range(1,13))), (r'^Radis rouge', [3,4,5,6,7,8,9]),
    (r'^Radis noir', [10,11,12,1,2,3]), (r'^Rutabaga|^Topinambour|^Crosne', [10,11,12,1,2,3]), (r'^Salsifis', [10,11,12,1,2]), (r'^Tomate', [6,7,8,9]),
    (r'^Maïs doux', [8,9,10]), (r'^Pissenlit', [3,4]), (r'^Roquette', [4,5,6,7,8,9,10]), (r'^Mesclun', [4,5,6,7,8,9,10]), (r'^Salicorne', [5,6,7,8]),
    (r'^Cardon', [10,11,12]), (r'^Pak choï|^Chou chinois', [9,10,11]), (r'^Patate douce', [9,10,11,12]),
    (r'^Abricot$', [6,7,8]), (r'^Cassis|^Groseille', [6,7,8]), (r'^Cerise', [5,6,7]), (r'^Châtaigne', [10,11,12]), (r'^Citron', [12,1,2,3]),
    (r'^Clémentine|^Orange|^Pamplemousse|^Kumquat', [11,12,1,2,3]), (r'^Coing', [9,10,11]), (r'^Figue$', [8,9,10]), (r'^Fraise', [5,6,7]),
    (r'^Framboise', [6,7,8,9]), (r'^Kiwi', [11,12,1,2,3,4]), (r'^Melon', [6,7,8,9]), (r'^Mirabelle', [8,9]), (r'^Myrtille', [7,8,9]), (r'^Mûre', [8,9]),
    (r'^Nectarine|^Pêche', [6,7,8,9]), (r'^Pastèque', [7,8]), (r'^Poire', [8,9,10,11,12,1]), (r'^Pomme($| )', [8,9,10,11,12,1,2,3]),
    (r'^Prune|^Quetsche|^Reine-claude', [7,8,9]), (r'^Raisin (blanc|noir|Chasselas)', [8,9,10]), (r'^Rhubarbe', [4,5,6]), (r'^Kaki', [10,11,12]),
    (r'^Noisette$|^Cerneaux de noix|^Amande$', [9,10]), (r'^Canneberge$', [10,11]), (r'^Nèfle', [4,5]),
]
SAISON = [(re.compile(p), m) for p, m in SAISON]

# ---------- Allergènes (14 UE, libellés de l'appli) ----------
def allergenes(n, f):
    a = set(); l = n.lower()
    if f in ('fromage',) or (f == 'cremerie') or re.search(r'chocolat (au lait|blanc)|pur beurre|beurre|confiture de lait|lait|crème|brioch|boudin blanc', l):
        if not re.search(r'lait de coco|beurre de cacao|beurre de cacahuète|crème de soja|crème de marron|crème de cassis|beurre de karité', l): a.add('Lait')
    if re.search(r"farine de (blé|épeautre|seigle)|^pâtes|pâte (brisée|feuilletée|sablée|à pizza|filo)|feuille de brick|^pain|baguette|bretzel|tortilla de blé|"
                 r"blinis|semoule|couscous|boulgour|épeautre|seigle|orge|avoine|gnocchi|blé|seitan|pâté en croûte|bun", l): a.add('Gluten')
    if f == 'oeuf' or re.search(r"œuf|mayonnaise|aux œufs|blinis|boudin blanc", l) and not re.search(r'œufs de (lompe|saumon|truite)', l): a.add('Oeufs')
    if f == 'poisson' or re.search(r'anchois|nuoc|fumet|caviar|tarama|surimi|œufs de (lompe|saumon|truite)|court-bouillon', l): a.add('Poissons')
    if re.search(r'crevette|homard|langouste|crabe|écrevisse|araignée|tourteau|surimi', l): a.add('Crustacés')
    if re.search(r"huître|moule|saint-jacques|encornet|seiche|poulpe|bulot|bigorneau|clam|coque|escargot|ormeau|sauce d'huître", l): a.add('Mollusques')
    if re.search(r"amande|noisette|cerneaux|noix(?! de (coco|muscade))|cajou|pécan|macadamia|pistache|huile de noix", l): a.add('Fruits à coque')
    if re.search(r'cacahuète|arachide', l): a.add('Arachides')
    if re.search(r'sésame|tahin', l): a.add('Sésame')
    if re.search(r'soja|tofu|tempeh|miso|teriyaki', l): a.add('Soja')
    if re.search(r'céleri', l): a.add('Céleri')
    if re.search(r'moutarde', l): a.add('Moutarde')
    if re.search(r'^vin|champagne|vinaigre de vin|balsamique|abricot sec|raisins secs|cidre|vermouth|marsala|gelée au madère|pruneau|figue sèche|cognac', l): a.add('Sulfites')
    if re.search(r'lupin', l): a.add('Lupin')
    if 'Gluten' in a and 'sans gluten' in l: a.discard('Gluten')
    order = ['Gluten','Crustacés','Oeufs','Poissons','Arachides','Soja','Lait','Fruits à coque','Céleri','Moutarde','Sésame','Sulfites','Lupin','Mollusques']
    return [x for x in order if x in a]

# ---------- Compléments de cuisine absents de CIQUAL (rédigés, sans données nutritionnelles) ----------
COMPLEMENTS = [
    ('Bouquet garni', 'herbe', 'pièce', []), ('Poivre en grains', 'epice', 'kg', []), ("Piment d'Espelette", 'epice', 'kg', []),
    ('Baies roses', 'epice', 'kg', []), ('Anis étoilé (badiane)', 'epice', 'kg', []), ('Sucre glace', 'epicerie', 'kg', []),
    ('Cacao en poudre non sucré', 'epicerie', 'kg', []), ("Poudre d'amande", 'fruit_sec', 'kg', ['Fruits à coque']), ('Amandes effilées', 'fruit_sec', 'kg', ['Fruits à coque']),
    ("Pâte d'amande", 'epicerie', 'kg', ['Fruits à coque']), ('Pralin', 'epicerie', 'kg', ['Fruits à coque']), ('Chapelure', 'boulangerie', 'kg', ['Gluten']),
    ('Panko', 'boulangerie', 'kg', ['Gluten']), ('Vinaigre de xérès', 'epicerie', 'L', ['Sulfites']), ('Vinaigre de vin blanc', 'epicerie', 'L', ['Sulfites']),
    ('Porto', 'boisson', 'L', ['Sulfites']), ('Madère', 'boisson', 'L', ['Sulfites']), ("Liqueur d'orange", 'boisson', 'L', []),
    ('Graisse de canard', 'huile', 'kg', []), ('Saindoux', 'huile', 'kg', []), ('Crépine de porc', 'charcuterie', 'kg', []),
    ('Os à moelle', 'abat', 'kg', []), ('Joue de porc', 'viande', 'kg', []), ('Riz rond', 'feculent', 'kg', []),
    ('Semoule de blé dur', 'feculent', 'kg', ['Gluten']), ('Lasagnes (feuilles sèches)', 'feculent', 'kg', ['Gluten']),
    ('Fleur de courgette', 'legume', 'pièce', []), ('Ail des ours', 'herbe', 'botte', []),
    ('Crème de marron', 'epicerie', 'kg', []), ('Nappage neutre', 'epicerie', 'kg', []), ('Pâte à choux (prête)', 'boulangerie', 'kg', ['Gluten', 'Oeufs', 'Lait']),
    ('Glace vanille', 'cremerie', 'L', ['Lait', 'Oeufs']), ('Biscuits à la cuillère', 'boulangerie', 'kg', ['Gluten', 'Oeufs']),
    ('Café expresso', 'boisson', 'L', []), ('Concentré de tomate', 'epicerie', 'kg', []), ('Sauce Worcestershire', 'epicerie', 'L', ['Poissons']),
    ("Pain d'épices", 'boulangerie', 'kg', ['Gluten']), ('Baies de genièvre', 'epice', 'kg', []), ('Ras el hanout', 'epice', 'kg', []),
    ('Vin jaune', 'boisson', 'L', ['Sulfites']), ('Tête de veau', 'abat', 'kg', []), ('Crozets', 'feculent', 'kg', ['Gluten']), ('Eau', 'boisson', 'L', []), ('Glace pilée', 'boisson', 'kg', []),
]
SEASON_COMP = {'Fleur de courgette': [6,7,8], 'Ail des ours': [3,4,5]}

def main():
    global SYNP
    SYNP = {pretty(k): v for k, v in SYN.items()}
    root = ET.parse(SRC + '/alim.xml').getroot()
    entries, seen = [], {}
    for e in root:
        code = e.findtext('alim_code').strip(); nom = re.sub(r'\s+', ' ', e.findtext('alim_nom_fr').replace('\xa0', ' ')).strip().rstrip(' ,')
        s = e.findtext('alim_ssgrp_code').strip(); ss = e.findtext('alim_ssssgrp_code').strip()
        key = ss if ss in FAM else (s if s in FAM else None)
        if not key: continue
        if EXCL_GLOBAL.search(nom): continue
        if key not in COOKED_OK and COOKED.search(nom): continue
        if key == '0407' and not KEEP_0407.match(nom): continue
        if key == '0409' and not KEEP_0409.match(nom): continue
        if key == '040308' and not KEEP_0308.match(nom): continue
        if key == '1003' and not KEEP_1003.match(nom): continue
        if key == '100101' and not KEEP_100101.match(nom): continue
        if key == '100103' and not KEEP_100103.match(nom): continue
        if key == '0702' and not KEEP_0702.match(nom): continue
        if key == '030201' and not KEEP_030201.match(nom): continue
        if key == '0305' and not re.search(r'crue|Feuille de brick ou khatfa, préemballée$', nom): continue
        if key in ('0202',) and not re.search(r'crue?$|Tapioca', nom): continue
        f = FAM[key]
        n = clean(nom)
        if f == 'viande' and VOLAILLE.match(nom): f = 'volaille'
        k = norm(n)
        if k in seen: continue
        seen[k] = True
        entries.append({'n': n, 'f': f, 'c': int(code)})
    for n, f, u, a in COMPLEMENTS:
        k = norm(n)
        if k in seen: continue
        seen[k] = True
        entries.append({'n': n, 'f': f, 'u': u, 'a': a, 'x': 1})
    out = []
    for it in entries:
        n, f = it['n'], it['f']
        o = {'n': n}
        syn = [s for s in SYNP.get(n, []) if norm(s) != norm(n)]
        if syn: o['s'] = syn
        o['f'] = f
        o['u'] = it.get('u') or unite(n, f)
        if f in ('legume', 'fruit', 'fruit_sec', 'herbe'):
            for rx, m in SAISON:
                if rx.search(n): o['m'] = m; break
        if n in SEASON_COMP: o['m'] = SEASON_COMP[n]
        a = it['a'] if 'a' in it else allergenes(n, f)
        if a: o['a'] = a
        if 'c' in it: o['c'] = it['c']
        if it.get('x'): o['x'] = 1
        out.append(o)
    # Contrôle : un synonyme ne doit pas être le nom canonique d'une autre entrée
    canon = {norm(o['n']) for o in out}
    for o in out:
        if 's' in o: o['s'] = [s for s in o['s'] if norm(s) not in canon]
        if 's' in o and not o['s']: del o['s']
    out.sort(key=lambda o: norm(o['n']))
    missing = [k for k in SYNP if norm(k) not in canon]
    doc = {
        'source': "Table de composition nutritionnelle des aliments Ciqual 2025, ANSES (version du 19/11/2025), https://doi.org/10.5281/zenodo.17550133",
        'licence': 'CC BY 4.0 (Creative Commons Attribution 4.0 International)',
        'note': "Noms simplifiés, synonymes, familles, unités, saisons et allergènes ajoutés par RestauMargin ; les entrées marquées x=1 sont des compléments de cuisine absents de Ciqual.",
        'cles': {'n': 'nom canonique', 's': 'synonymes', 'f': 'famille', 'u': 'unité usuelle', 'm': 'mois de saison (1-12)', 'a': 'allergènes UE', 'c': 'code aliment Ciqual', 'x': 'complément hors Ciqual'},
        'ingredients': out,
    }
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump(doc, fh, ensure_ascii=False, separators=(',', ':'))
    import collections
    print('entrées', len(out), 'compléments', sum(1 for o in out if o.get('x')))
    print(collections.Counter(o['f'] for o in out))
    print('SYN sans entrée :', missing)

main()
