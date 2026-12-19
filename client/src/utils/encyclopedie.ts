/**
 * Encyclopédie de cuisine embarquée : ingrédients et recettes classiques.
 *
 * Ingrédients : noms issus de la Table de composition nutritionnelle des aliments Ciqual 2025,
 * Anses (https://doi.org/10.5281/zenodo.17550133), licence CC BY 4.0. Noms simplifiés, synonymes,
 * familles, unités, saisons et allergènes ajoutés par RestauMargin. Recettes rédigées par RestauMargin.
 * Détail : client/src/data/encyclopedie/SOURCES.md
 *
 * Les JSON sont chargés par import() dynamique : ne jamais les importer statiquement.
 */

// ─── Types ──────────────────────────────────────────────────────────────────

export type Famille =
  | 'legume' | 'fruit' | 'fruit_sec' | 'herbe' | 'epice' | 'viande' | 'volaille' | 'abat'
  | 'charcuterie' | 'poisson' | 'fruit_de_mer' | 'oeuf' | 'cremerie' | 'fromage' | 'feculent'
  | 'boulangerie' | 'epicerie' | 'huile' | 'boisson';

export type Saison = 'printemps' | 'ete' | 'automne' | 'hiver';

/** Entrée de ingredients.json (clés courtes pour limiter le poids). */
export interface IngredientEncyclo {
  /** Nom canonique */
  n: string;
  /** Synonymes et variantes de cuisine */
  s?: string[];
  /** Famille */
  f: Famille;
  /** Unité usuelle d'achat */
  u: 'kg' | 'L' | 'pièce' | 'botte';
  /** Mois de pleine saison en France (1 à 12) */
  m?: number[];
  /** Allergènes majeurs UE, libellés de ALLERGENS (types/index.ts) */
  a?: string[];
  /** Code aliment Ciqual */
  c?: number;
  /** 1 = complément de cuisine absent de Ciqual */
  x?: 1;
}

export interface IngredientRecette {
  /** Nom canonique, présent dans ingredients.json */
  n: string;
  /** Quantité pour `RecetteEncyclo.p` portions */
  q: number;
  /** g, kg, ml, cl, L, pièce, botte, cs, cc, pincée */
  u: string;
}

export type CategorieRecette = 'Entrée' | 'Plat' | 'Dessert' | 'Sauce & base';

export interface RecetteEncyclo {
  id: string;
  nom: string;
  cat: CategorieRecette;
  /** Nombre de portions de référence */
  p: number;
  /** Préparation (min) */
  prep: number;
  /** Cuisson (min) */
  cuis: number;
  saisons: Saison[];
  ing: IngredientRecette[];
  etapes: string[];
}

export interface Encyclopedie {
  ingredients: IngredientEncyclo[];
  recettes: RecetteEncyclo[];
}

// ─── Libellés et correspondances ────────────────────────────────────────────

/** Libellé de la famille et catégorie correspondante dans INGREDIENT_CATEGORIES (types/index.ts). */
export const FAMILLES: Record<Famille, { label: string; categorie: string }> = {
  legume: { label: 'Légume', categorie: 'Légumes' },
  fruit: { label: 'Fruit', categorie: 'Fruits' },
  fruit_sec: { label: 'Fruit sec et graine', categorie: 'Fruits' },
  herbe: { label: 'Herbe aromatique', categorie: 'Épices & Condiments' },
  epice: { label: 'Épice et sel', categorie: 'Épices & Condiments' },
  viande: { label: 'Viande', categorie: 'Viandes' },
  volaille: { label: 'Volaille et lapin', categorie: 'Viandes' },
  abat: { label: 'Abat', categorie: 'Viandes' },
  charcuterie: { label: 'Charcuterie', categorie: 'Viandes' },
  poisson: { label: 'Poisson', categorie: 'Poissons & Fruits de mer' },
  fruit_de_mer: { label: 'Fruit de mer', categorie: 'Poissons & Fruits de mer' },
  oeuf: { label: 'Œuf', categorie: 'Produits laitiers' },
  cremerie: { label: 'Crèmerie', categorie: 'Produits laitiers' },
  fromage: { label: 'Fromage', categorie: 'Produits laitiers' },
  feculent: { label: 'Féculent et légume sec', categorie: 'Féculents & Céréales' },
  boulangerie: { label: 'Boulangerie et pâte', categorie: 'Féculents & Céréales' },
  epicerie: { label: 'Épicerie', categorie: 'Autres' },
  huile: { label: 'Huile et matière grasse', categorie: 'Huiles & Matières grasses' },
  boisson: { label: 'Boisson et alcool', categorie: 'Boissons' },
};

export const SAISONS: Record<Saison, string> = {
  printemps: 'Printemps',
  ete: 'Été',
  automne: 'Automne',
  hiver: 'Hiver',
};

export const CATEGORIES_RECETTE: CategorieRecette[] = ['Entrée', 'Plat', 'Dessert', 'Sauce & base'];

/** Ingrédients supposés toujours présents en cuisine : ignorés dans le calcul de disponibilité. */
export const FOND_DE_PLACARD = ['Eau', 'Sel fin', 'Poivre noir', 'Glace pilée'];

// ─── Chargement paresseux ───────────────────────────────────────────────────

let chargement: Promise<Encyclopedie> | null = null;

/** Charge (une seule fois) les deux JSON par import dynamique. */
export function chargerEncyclopedie(): Promise<Encyclopedie> {
  if (!chargement) {
    chargement = Promise.all([
      import('../data/encyclopedie/ingredients.json'),
      import('../data/encyclopedie/recettes.json'),
    ])
      .then(([ing, rec]) => {
        const i = (ing as { default?: unknown }).default ?? ing;
        const r = (rec as { default?: unknown }).default ?? rec;
        return {
          ingredients: (i as { ingredients: IngredientEncyclo[] }).ingredients,
          recettes: (r as { recettes: RecetteEncyclo[] }).recettes,
        };
      })
      .catch((err) => {
        chargement = null; // permet un nouvel essai (ex. chunk perdu après déploiement)
        throw err;
      });
  }
  return chargement;
}

// ─── Normalisation et recherche floue ───────────────────────────────────────

/** Minuscules, sans accents ni ligatures, ponctuation retirée, pluriels simples ramenés au singulier. */
export function normaliser(texte: string): string {
  return texte
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9%]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((m) => (m.length > 3 && /[sx]$/.test(m) && !m.endsWith('ss') ? m.slice(0, -1) : m))
    .join(' ');
}

function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      const v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev = cur;
  }
  return prev[b.length];
}

function tolerance(mot: string): number {
  return mot.length >= 7 ? 2 : mot.length >= 4 ? 1 : 0;
}

/** Score d'un libellé normalisé pour une requête normalisée (0 = pas de correspondance). */
function scoreLibelle(q: string, lib: string): number {
  if (!q || !lib) return 0;
  if (lib === q) return 100;
  if (lib.startsWith(q)) return 90 - Math.min(10, (lib.length - q.length) / 3);
  const motsLib = lib.split(' ');
  const motsQ = q.split(' ');
  // Chaque mot de la requête est le début d'un mot du libellé
  if (motsQ.every((mq) => motsLib.some((ml) => ml.startsWith(mq)))) return 72 - Math.min(10, motsLib.length);
  if (lib.includes(q)) return 55;
  // Flou : chaque mot de la requête ressemble (ou commence) un mot du libellé
  let total = 0;
  for (const mq of motsQ) {
    const tol = tolerance(mq);
    if (tol === 0) {
      if (!motsLib.some((ml) => ml.startsWith(mq))) return 0;
      continue;
    }
    let meilleur = tol + 1;
    for (const ml of motsLib) {
      const d = Math.min(distance(mq, ml, tol), distance(mq, ml.slice(0, mq.length), tol));
      if (d < meilleur) meilleur = d;
    }
    if (meilleur > tol) return 0;
    total += meilleur;
  }
  return 45 - total * 8;
}

export interface Suggestion {
  ingredient: IngredientEncyclo;
  score: number;
  /** Synonyme qui a correspondu, si ce n'est pas le nom canonique */
  via?: string;
}

interface Index {
  source: IngredientEncyclo[];
  entrees: { ing: IngredientEncyclo; libs: { brut: string; norm: string; canon: boolean }[] }[];
  exact: Map<string, IngredientEncyclo>;
}
let index: Index | null = null;

function indexer(ingredients: IngredientEncyclo[]): Index {
  if (index && index.source === ingredients) return index;
  const exact = new Map<string, IngredientEncyclo>();
  const entrees = ingredients.map((ing) => {
    const libs = [{ brut: ing.n, norm: normaliser(ing.n), canon: true }].concat(
      (ing.s ?? []).map((s) => ({ brut: s, norm: normaliser(s), canon: false })),
    );
    return { ing, libs };
  });
  for (const e of entrees) if (!exact.has(e.libs[0].norm)) exact.set(e.libs[0].norm, e.ing);
  for (const e of entrees) for (const l of e.libs.slice(1)) if (!exact.has(l.norm)) exact.set(l.norm, e.ing);
  index = { source: ingredients, entrees, exact };
  return index;
}

/**
 * Recherche pure (synchrone) : classement nom exact > début > début de mot > flou.
 * Le nom canonique passe devant un synonyme à score égal.
 */
export function rechercherIngredients(
  ingredients: IngredientEncyclo[],
  texte: string,
  limite = 8,
): Suggestion[] {
  const q = normaliser(texte);
  if (q.length < 2) return [];
  const { entrees } = indexer(ingredients);
  const res: Suggestion[] = [];
  for (const e of entrees) {
    let best = 0;
    let via: string | undefined;
    for (const l of e.libs) {
      const s = scoreLibelle(q, l.norm) - (l.canon ? 0 : 2);
      if (s > best) {
        best = s;
        via = l.canon ? undefined : l.brut;
      }
    }
    if (best > 0) res.push({ ingredient: e.ing, score: Math.round(best * 10) / 10, via });
  }
  res.sort((a, b) => b.score - a.score || a.ingredient.n.length - b.ingredient.n.length || a.ingredient.n.localeCompare(b.ingredient.n, 'fr'));
  return res.slice(0, limite);
}

/** Retrouve l'entrée de l'encyclopédie par nom canonique ou synonyme exact (insensible aux accents et pluriels). */
export function trouverIngredient(ingredients: IngredientEncyclo[], nom: string): IngredientEncyclo | undefined {
  return indexer(ingredients).exact.get(normaliser(nom));
}

/** Suggestions d'ingrédients pour la saisie (charge l'encyclopédie au premier appel). */
export async function suggererIngredients(texte: string, limite = 8): Promise<Suggestion[]> {
  if (normaliser(texte).length < 2) return [];
  const { ingredients } = await chargerEncyclopedie();
  return rechercherIngredients(ingredients, texte, limite);
}

// ─── Saison ─────────────────────────────────────────────────────────────────

/** Saison météorologique en France : printemps mars-mai, été juin-août, automne sept.-nov., hiver déc.-fév. */
export function saisonActuelle(date: Date = new Date()): Saison {
  const m = date.getMonth() + 1;
  if (m >= 3 && m <= 5) return 'printemps';
  if (m >= 6 && m <= 8) return 'ete';
  if (m >= 9 && m <= 11) return 'automne';
  return 'hiver';
}

/** Vrai si l'ingrédient est en pleine saison ce mois-ci (faux s'il n'a pas de saisonnalité connue). */
export function estDeSaison(ing: IngredientEncyclo, date: Date = new Date()): boolean {
  return !!ing.m?.includes(date.getMonth() + 1);
}

// ─── Recettes possibles selon le stock ──────────────────────────────────────

export interface ArticleStock {
  nom: string;
  quantite: number;
  unite: string;
}

export interface LigneRecette {
  nom: string;
  quantite: number;
  unite: string;
  /** Quantité en stock dans l'unité de la recette, si comparable */
  enStock?: number;
}

export interface RecettePossible {
  recette: RecetteEncyclo;
  /** Part d'ingrédients disponibles en quantité suffisante, de 0 à 1 (fond de placard exclu) */
  part: number;
  /** part × 100, arrondi */
  pourcentage: number;
  disponibles: LigneRecette[];
  /** Absents du stock */
  manquants: LigneRecette[];
  /** En stock mais en quantité insuffisante (comptés comme non disponibles) */
  insuffisants: LigneRecette[];
}

export interface OptionsRecettes {
  categorie?: CategorieRecette;
  saison?: Saison;
  /** Portions voulues ; par défaut celles de la recette */
  portions?: number;
  /** Ne garder que les recettes à partir de cette part (0 à 1). Défaut 0 : toutes. */
  partMin?: number;
  /** Ingrédients ignorés dans le calcul. Défaut : FOND_DE_PLACARD */
  fondDePlacard?: string[];
}

type Dimension = 'masse' | 'volume' | 'piece' | 'botte' | 'pincee';
const UNITES: Record<string, { dim: Dimension; base: number }> = {
  mg: { dim: 'masse', base: 0.001 }, g: { dim: 'masse', base: 1 }, kg: { dim: 'masse', base: 1000 },
  ml: { dim: 'volume', base: 1 }, cl: { dim: 'volume', base: 10 }, dl: { dim: 'volume', base: 100 }, l: { dim: 'volume', base: 1000 },
  litre: { dim: 'volume', base: 1000 }, cs: { dim: 'volume', base: 15 }, cc: { dim: 'volume', base: 5 },
  piece: { dim: 'piece', base: 1 }, pc: { dim: 'piece', base: 1 }, unite: { dim: 'piece', base: 1 },
  botte: { dim: 'botte', base: 1 }, pincee: { dim: 'pincee', base: 1 },
};
function unite(u: string) {
  return UNITES[normaliser(u).replace(/ /g, '')];
}

/** Convertit une quantité vers l'unité cible si les dimensions sont compatibles, sinon undefined. */
export function convertir(quantite: number, de: string, vers: string): number | undefined {
  const a = unite(de);
  const b = unite(vers);
  if (!a || !b || a.dim !== b.dim) return undefined;
  return (quantite * a.base) / b.base;
}

/** Index du stock : nom canonique (ou nom normalisé si inconnu de l'encyclopédie) → articles. */
function indexerStock(ingredients: IngredientEncyclo[], stock: ArticleStock[]) {
  const map = new Map<string, ArticleStock[]>();
  const ajouter = (cle: string, a: ArticleStock) => {
    const l = map.get(cle);
    if (l) l.push(a);
    else map.set(cle, [a]);
  };
  for (const a of stock) {
    if (!a?.nom || !(a.quantite > 0)) continue;
    let ing = trouverIngredient(ingredients, a.nom);
    if (!ing) {
      // Libellé fournisseur : on accepte la meilleure suggestion seulement si elle commence par le texte
      const s = rechercherIngredients(ingredients, a.nom, 1)[0];
      if (s && s.score >= 80) ing = s.ingredient;
    }
    ajouter(ing ? ing.n : normaliser(a.nom), a);
  }
  return map;
}

/** Classement pur (testable) des recettes selon la part d'ingrédients disponibles en stock. */
export function classerRecettes(
  { ingredients, recettes }: Encyclopedie,
  stock: ArticleStock[],
  options: OptionsRecettes = {},
): RecettePossible[] {
  const placard = new Set((options.fondDePlacard ?? FOND_DE_PLACARD).map(normaliser));
  const parStock = indexerStock(ingredients, stock);
  const res: RecettePossible[] = [];
  for (const r of recettes) {
    if (options.categorie && r.cat !== options.categorie) continue;
    if (options.saison && !r.saisons.includes(options.saison)) continue;
    const facteur = options.portions && options.portions > 0 ? options.portions / r.p : 1;
    const disponibles: LigneRecette[] = [];
    const manquants: LigneRecette[] = [];
    const insuffisants: LigneRecette[] = [];
    let compte = 0;
    for (const i of r.ing) {
      const ligne: LigneRecette = { nom: i.n, quantite: Math.round(i.q * facteur * 100) / 100, unite: i.u };
      if (placard.has(normaliser(i.n))) {
        disponibles.push(ligne);
        continue;
      }
      compte++;
      const articles = parStock.get(i.n) ?? parStock.get(normaliser(i.n));
      if (!articles) {
        manquants.push(ligne);
        continue;
      }
      // Petites mesures (pincée, cuillère) ou unités non comparables : la présence en stock suffit
      const petite = ['cs', 'cc', 'pincee'].includes(normaliser(i.u));
      let total = 0;
      let comparable = false;
      for (const a of articles) {
        const v = convertir(a.quantite, a.unite, i.u);
        if (v !== undefined) {
          total += v;
          comparable = true;
        }
      }
      if (petite || !comparable || total >= ligne.quantite - 1e-9) {
        disponibles.push(comparable ? { ...ligne, enStock: Math.round(total * 100) / 100 } : ligne);
      } else {
        insuffisants.push({ ...ligne, enStock: Math.round(total * 100) / 100 });
      }
    }
    const part = compte === 0 ? 1 : (compte - manquants.length - insuffisants.length) / compte;
    if (part < (options.partMin ?? 0)) continue;
    res.push({ recette: r, part, pourcentage: Math.round(part * 100), disponibles, manquants, insuffisants });
  }
  res.sort(
    (a, b) =>
      b.part - a.part ||
      a.manquants.length + a.insuffisants.length - (b.manquants.length + b.insuffisants.length) ||
      a.recette.nom.localeCompare(b.recette.nom, 'fr'),
  );
  return res;
}

/**
 * Recettes classées par part d'ingrédients disponibles dans le stock, avec la liste des manquants.
 * Charge l'encyclopédie au premier appel.
 */
export async function recettesPossibles(stock: ArticleStock[], options: OptionsRecettes = {}): Promise<RecettePossible[]> {
  return classerRecettes(await chargerEncyclopedie(), stock, options);
}
