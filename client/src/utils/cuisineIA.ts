/**
 * Assistant IA « cuisinier en plein service » (19/12/2026).
 * Logique PURE (aucun DOM) : moment de la journée, raccourcis adaptés au moment,
 * texte à lire à voix haute. Testée dans tests/cuisineIA.test.ts.
 */

export type MomentCuisine = 'mise_en_place' | 'service' | 'apres_service' | 'hors_service';

export const LIBELLE_MOMENT: Record<MomentCuisine, string> = {
  mise_en_place: 'Mise en place',
  service: 'En plein service',
  apres_service: 'Après le service',
  hors_service: 'Gestion',
};

/** Créneaux types d'une cuisine française (midi et soir). */
export function momentCuisine(d: Date = new Date()): MomentCuisine {
  const m = d.getHours() * 60 + d.getMinutes();
  const h = (hh: number, mm = 0) => hh * 60 + mm;
  if (m >= h(5) && m < h(11)) return 'mise_en_place';
  if (m >= h(11) && m < h(14, 30)) return 'service';
  if (m >= h(14, 30) && m < h(17, 30)) return 'apres_service';
  if (m >= h(17, 30) && m < h(18, 30)) return 'mise_en_place';
  if (m >= h(18, 30) && m < h(23)) return 'service';
  if (m >= h(23) || m < h(2)) return 'apres_service';
  return 'hors_service';
}

export type IconeRaccourci =
  | 'alerte' | 'allergene' | 'remplacer' | 'balance' | 'euro' | 'etoile' | 'perte'
  | 'liste' | 'panier' | 'thermo' | 'multiplier' | 'toque' | 'bilan' | 'tendance' | 'feuille';

/**
 * envoyer : la phrase part telle quelle.
 * completer : la phrase va dans le champ, curseur à la fin, le cuisinier la finit
 * (à la voix ou au clavier) — c'est le « presque deviner ».
 */
export interface Raccourci {
  libelle: string;
  phrase: string;
  mode: 'envoyer' | 'completer';
  icone: IconeRaccourci;
}

const R = (libelle: string, phrase: string, mode: Raccourci['mode'], icone: IconeRaccourci): Raccourci => ({ libelle, phrase, mode, icone });

export const RACCOURCIS: Record<MomentCuisine, Raccourci[]> = {
  service: [
    R('Allergènes d’un plat', 'Allergènes du plat ', 'completer', 'allergene'),
    R('Il me manque…', 'Il me manque ', 'completer', 'remplacer'),
    R('Grammage d’une portion', 'Grammage d’une portion de ', 'completer', 'balance'),
    R('Plat à pousser', 'Quel plat dois-je pousser ce service pour gagner le plus ?', 'envoyer', 'etoile'),
    R('Coût d’un plat', 'Coût de revient du plat ', 'completer', 'euro'),
    R('Noter une perte', 'Perte : ', 'completer', 'perte'),
  ],
  mise_en_place: [
    R('Ma mise en place', 'Fais-moi la liste de mise en place du jour à partir de mes recettes et de mes stocks.', 'envoyer', 'liste'),
    R('Ce qui va manquer', 'Qu’est-ce qui risque de manquer pour le prochain service ?', 'envoyer', 'alerte'),
    R('Préparer la commande', 'Prépare la commande fournisseur à passer aujourd’hui.', 'envoyer', 'panier'),
    R('Adapter les quantités', 'Quantités pour 40 couverts de ', 'completer', 'multiplier'),
    R('Plat du jour', 'Propose un plat du jour avec mes stocks : coût, prix de vente et marge.', 'envoyer', 'toque'),
    R('Relever une température', 'Température chambre froide : ', 'completer', 'thermo'),
  ],
  apres_service: [
    R('Commande de demain', 'Prépare la commande de demain selon mes stocks bas.', 'envoyer', 'panier'),
    R('Noter les pertes', 'Pertes du service : ', 'completer', 'perte'),
    R('Plats peu rentables', 'Quels plats me rapportent le moins et que faire pour chacun ?', 'envoyer', 'tendance'),
    R('Stocks bas', 'Quels produits sont sous le stock minimum ?', 'envoyer', 'alerte'),
    R('Réduire le gaspillage', 'Où est-ce que je perds de la marchandise et comment réduire ces pertes ?', 'envoyer', 'feuille'),
    R('Bilan rapide', 'Fais-moi un bilan rapide : marges, alertes et priorités pour demain.', 'envoyer', 'bilan'),
  ],
  hors_service: [
    R('Optimiser ma carte', 'Analyse ma carte : les plats les moins rentables et quoi changer pour chacun (prix ou composition).', 'envoyer', 'tendance'),
    R('Menu de la semaine', 'Fais-moi un menu de la semaine.', 'envoyer', 'liste'),
    R('Comparer mes fournisseurs', 'Compare mes fournisseurs par catégorie et dis-moi où je paie trop cher.', 'envoyer', 'panier'),
    R('Nouvelle fiche technique', 'Crée-moi une fiche technique pour ', 'completer', 'toque'),
    R('Réduire le gaspillage', 'Où est-ce que je perds de la marchandise et comment réduire ces pertes ?', 'envoyer', 'feuille'),
    R('Mon plat star', 'Quel est mon plat star et pourquoi ?', 'envoyer', 'etoile'),
  ],
};

/** Les alertes réelles du restaurant passent devant les raccourcis du moment. */
export function raccourcisDuMoment(
  moment: MomentCuisine,
  ctx: { lowStockCount: number; lowMarginRecipes: number } | null,
): Raccourci[] {
  const alertes: Raccourci[] = [];
  if (ctx && ctx.lowStockCount > 0) {
    alertes.push(R(`${ctx.lowStockCount} produit${ctx.lowStockCount > 1 ? 's' : ''} en rupture`, 'Quels produits sont en rupture et prépare la commande pour les remplacer.', 'envoyer', 'alerte'));
  }
  if (ctx && ctx.lowMarginRecipes > 0 && moment !== 'service') {
    alertes.push(R(`${ctx.lowMarginRecipes} plat${ctx.lowMarginRecipes > 1 ? 's' : ''} à faible marge`, 'Quels plats ont une marge sous 60 % et que faire pour chacun ?', 'envoyer', 'tendance'));
  }
  const vus = new Set(alertes.map((a) => a.libelle));
  return [...alertes, ...RACCOURCIS[moment].filter((r) => !vus.has(r.libelle))].slice(0, 6);
}

/** Une suggestion de l'IA qui finit par « … » (ou « ... ») est un gabarit à compléter. */
export function lireSuggestion(s: string): { phrase: string; mode: Raccourci['mode'] } {
  const m = /^(.*?)\s*(…|\.\.\.)\s*$/.exec(s);
  if (m) return { phrase: m[1].trimEnd() + ' ', mode: 'completer' };
  return { phrase: s, mode: 'envoyer' };
}

/** Markdown → phrase lisible par la synthèse vocale (sans symboles ni tableaux). */
export function texteParle(md: string, max = 700): string {
  let t = (md || '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^\s*\|.*\|\s*$/gm, ' ')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/^\s*#{1,6}\s*/gm, '')
    .replace(/^\s*>\s?/gm, 'Attention : ')
    .replace(/^\s*[-*•]\s+/gm, '')
    .replace(/[*_`#|]/g, '')
    .replace(/€/g, ' euros')
    .replace(/(\d),(\d)/g, '$1 virgule $2')
    .replace(/\s*\n{2,}\s*/g, '. ')
    .replace(/\s*\n\s*/g, ', ')
    .replace(/\s{2,}/g, ' ')
    .replace(/\.\s*\./g, '.')
    .trim();
  if (t.length > max) {
    const coupe = t.slice(0, max);
    const fin = Math.max(coupe.lastIndexOf('. '), coupe.lastIndexOf('? '));
    t = fin > max * 0.5 ? coupe.slice(0, fin + 1) : coupe;
  }
  return t;
}
