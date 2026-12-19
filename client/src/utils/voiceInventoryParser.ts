/**
 * @file client/src/utils/voiceInventoryParser.ts
 *
 * Analyse des phrases dites par un cuisinier pendant un inventaire à la balance
 * (19/12/2026). Module PUR : aucune I/O, aucun accès au DOM ni à l'horloge, pour
 * être testé sous vitest (tests/voiceInventoryParser.test.ts).
 *
 * Il couvre :
 *  - la normalisation (accents, œ, apostrophes, virgule décimale) ;
 *  - les intentions : ajoute / retire / remplace, oui / non, annule, suivant,
 *    répète, tare, choix « le deuxième », fin d'inventaire ;
 *  - les quantités dites en chiffres ou en lettres (« trois kilos », « 1,5 kg »,
 *    « un kilo et demi », « deux cent cinquante grammes », « 12 pièces ») ;
 *  - la correspondance floue d'un nom de produit (pluriels, accents, fautes de
 *    reconnaissance vocale) ;
 *  - la conversion d'unités, l'application d'une opération et sa valeur en €.
 */

import { getUnitDivisor } from './units';

// ─── Normalisation ───────────────────────────────────────────────────────

/** Minuscules, sans accents, œ/æ dépliés, apostrophes et ponctuation en espaces,
 *  virgule décimale entre deux chiffres convertie en point. */
export function normalizeText(text: string): string {
  return (text || '')
    .toLowerCase()
    .replace(/œ/g, 'oe')
    .replace(/æ/g, 'ae')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/(\d)\s*[,.]\s*(\d)/g, '$1.$2')
    .replace(/[’'`´]/g, ' ')
    .replace(/-/g, ' ')
    .replace(/[^a-z0-9.\s]/g, ' ')
    .replace(/(^|\s)\.|\.(\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(text: string): string[] {
  const n = normalizeText(text);
  return n ? n.split(' ') : [];
}

// ─── Unités ──────────────────────────────────────────────────────────────

/** Unité canonique d'une quantité dite. */
export type SpokenUnit = 'kg' | 'g' | 'mg' | 'l' | 'cl' | 'ml' | 'dl' | 'piece';
export type UnitKind = 'mass' | 'volume' | 'count';

const UNIT_WORDS: Record<string, SpokenUnit> = {
  kg: 'kg', kgs: 'kg', kilo: 'kg', kilos: 'kg', kilogramme: 'kg', kilogrammes: 'kg',
  g: 'g', gr: 'g', grs: 'g', gramme: 'g', grammes: 'g',
  mg: 'mg', milligramme: 'mg', milligrammes: 'mg',
  l: 'l', litre: 'l', litres: 'l',
  cl: 'cl', centilitre: 'cl', centilitres: 'cl',
  ml: 'ml', millilitre: 'ml', millilitres: 'ml',
  dl: 'dl', decilitre: 'dl', decilitres: 'dl',
  piece: 'piece', pieces: 'piece', pc: 'piece', pcs: 'piece', pce: 'piece', pces: 'piece',
  unite: 'piece', unites: 'piece',
  botte: 'piece', bottes: 'piece', barquette: 'piece', barquettes: 'piece',
  sachet: 'piece', sachets: 'piece', bouteille: 'piece', bouteilles: 'piece',
  boite: 'piece', boites: 'piece', carton: 'piece', cartons: 'piece',
  paquet: 'piece', paquets: 'piece', pot: 'piece', pots: 'piece',
};

const UNIT_FACTORS: Record<Exclude<SpokenUnit, 'piece'>, { kind: UnitKind; toBase: number }> = {
  kg: { kind: 'mass', toBase: 1 },
  g: { kind: 'mass', toBase: 0.001 },
  mg: { kind: 'mass', toBase: 0.000001 },
  l: { kind: 'volume', toBase: 1 },
  dl: { kind: 'volume', toBase: 0.1 },
  cl: { kind: 'volume', toBase: 0.01 },
  ml: { kind: 'volume', toBase: 0.001 },
};

/** Ramène une unité d'inventaire (« kg », « cL », « pièce », « botte »…) à une
 *  unité canonique. Toute unité inconnue est considérée comme un comptage. */
export function canonicalUnit(unit: string): SpokenUnit {
  const u = normalizeText(unit).replace(/\s+/g, '');
  return UNIT_WORDS[u] ?? 'piece';
}

export function unitKind(unit: string): UnitKind {
  const c = canonicalUnit(unit);
  return c === 'piece' ? 'count' : UNIT_FACTORS[c].kind;
}

/**
 * Convertit une quantité vers l'unité de l'article d'inventaire.
 * Masse ↔ volume : densité 1 supposée (eau, lait, crème…), signalée par `approx`.
 * Comptage ↔ masse/volume : impossible, renvoie null.
 */
export function convertQuantity(
  value: number,
  from: SpokenUnit | string,
  toItemUnit: string,
): { value: number; approx: boolean } | null {
  const f = canonicalUnit(from);
  const t = canonicalUnit(toItemUnit);
  if (f === 'piece' || t === 'piece') {
    return f === t ? { value, approx: false } : null;
  }
  const ff = UNIT_FACTORS[f];
  const tf = UNIT_FACTORS[t];
  const v = (value * ff.toBase) / tf.toBase;
  return { value: round3(v), approx: ff.kind !== tf.kind };
}

/** Poids lu sur la balance (toujours en kg) converti dans l'unité de l'article. */
export function convertScaleWeight(weightKg: number, toItemUnit: string) {
  return convertQuantity(weightKg, 'kg', toItemUnit);
}

export function round3(n: number): number {
  return Math.round(n * 1000) / 1000;
}

// ─── Nombres dits en lettres ─────────────────────────────────────────────

const NUMBER_WORDS: Record<string, number> = {
  zero: 0, un: 1, une: 1, deux: 2, trois: 3, quatre: 4, cinq: 5, six: 6, sept: 7,
  huit: 8, neuf: 9, dix: 10, onze: 11, douze: 12, treize: 13, quatorze: 14,
  quinze: 15, seize: 16, vingt: 20, vingts: 20, trente: 30, quarante: 40,
  cinquante: 50, soixante: 60, cent: 100, cents: 100, mille: 1000,
};

function isNumberWord(t: string): boolean {
  return t in NUMBER_WORDS;
}

/** Lit une suite de mots-nombres à partir de i. Renvoie la valeur et le nombre
 *  de jetons consommés (« et » accepté à l'intérieur : « vingt et un »). */
function readNumberWords(toks: string[], i: number): { value: number; used: number } | null {
  let total = 0;
  let current = 0;
  let used = 0;
  let any = false;
  let j = i;
  while (j < toks.length) {
    const t = toks[j];
    if (t === 'et' && any && j + 1 < toks.length && isNumberWord(toks[j + 1]) && toks[j + 1] !== 'mille') {
      j++;
      continue;
    }
    if (!isNumberWord(t)) break;
    const v = NUMBER_WORDS[t];
    if (v === 100) current = (current || 1) * 100;
    else if (v === 1000) { total += (current || 1) * 1000; current = 0; }
    else if (v === 20 && current % 100 === 4) current = current - 4 + 80; // quatre-vingt
    else current += v;
    any = true;
    j++;
    used = j - i;
  }
  if (!any) return null;
  return { value: total + current, used };
}

// ─── Quantité ────────────────────────────────────────────────────────────

export interface SpokenQuantity {
  value: number;
  /** null = pas d'unité dite : la quantité est dans l'unité de l'article. */
  unit: SpokenUnit | null;
}

interface QuantityMatch extends SpokenQuantity {
  start: number;
  end: number; // exclusif
}

function findQuantity(toks: string[]): QuantityMatch | null {
  for (let i = 0; i < toks.length; i++) {
    const t = toks[i];
    let value: number | null = null;
    let j = i;
    let fromWords = false;

    if (/^\d+(\.\d+)?$/.test(t)) {
      value = parseFloat(t);
      j = i + 1;
    } else if (/^\d+(\.\d+)?[a-z]+$/.test(t)) {
      // « 500g », « 2kg »
      const m = t.match(/^(\d+(?:\.\d+)?)([a-z]+)$/)!;
      if (UNIT_WORDS[m[2]]) {
        return { value: parseFloat(m[1]), unit: UNIT_WORDS[m[2]], start: i, end: i + 1 };
      }
    } else if (t === 'demi' || t === 'demie') {
      value = 0.5;
      j = i + 1;
    } else if (isNumberWord(t)) {
      const r = readNumberWords(toks, i);
      if (r) { value = r.value; j = i + r.used; fromWords = true; }
    }
    if (value === null) continue;

    // « un virgule cinq »
    if (toks[j] === 'virgule' && j + 1 < toks.length) {
      const next = toks[j + 1];
      if (/^\d+$/.test(next)) { value = parseFloat(`${Math.trunc(value)}.${next}`); j += 2; }
      else if (isNumberWord(next)) {
        const r = readNumberWords(toks, j + 1);
        if (r) { value = parseFloat(`${Math.trunc(value)}.${r.value}`); j += 1 + r.used; }
      }
    }
    // « un demi kilo »
    if (toks[j] === 'demi' || toks[j] === 'demie') {
      if (value === 1) { value = 0.5; j++; }
    }

    let unit: SpokenUnit | null = null;
    if (j < toks.length && UNIT_WORDS[toks[j]]) { unit = UNIT_WORDS[toks[j]]; j++; }
    // « un kilo et demi »
    if (toks[j] === 'et' && (toks[j + 1] === 'demi' || toks[j + 1] === 'demie')) { value += 0.5; j += 2; }

    // « un » / « une » seuls = article (« retire une tomate »), pas une quantité.
    if (fromWords && unit === null && (t === 'un' || t === 'une') && j - i === 1) continue;

    return { value: round3(value), unit, start: i, end: j };
  }
  return null;
}

/** Extrait la première quantité d'une phrase, ou null. */
export function parseQuantity(text: string): SpokenQuantity | null {
  const q = findQuantity(tokens(text));
  return q ? { value: q.value, unit: q.unit } : null;
}

// ─── Intentions ──────────────────────────────────────────────────────────

export type StockOperation = 'add' | 'remove' | 'set';

export type VoiceInventoryIntent =
  | { type: 'confirm' }
  | { type: 'reject' }
  | { type: 'undo' }
  | { type: 'next' }
  | { type: 'repeat' }
  | { type: 'tare' }
  | { type: 'finish' }
  | { type: 'choose'; index: number }
  | { type: 'stock'; op: StockOperation | null; product: string | null; quantity: SpokenQuantity | null }
  | { type: 'unknown' };

const OP_WORDS: Record<string, StockOperation> = {
  ajoute: 'add', ajouter: 'add', ajoutes: 'add', ajoutez: 'add', rajoute: 'add',
  rajouter: 'add', rajoutez: 'add', ajout: 'add', plus: 'add', recu: 'add', recois: 'add',
  retire: 'remove', retirer: 'remove', retires: 'remove', retirez: 'remove',
  enleve: 'remove', enlever: 'remove', enleves: 'remove', enlevez: 'remove',
  soustrais: 'remove', soustraire: 'remove', soustrait: 'remove', soustrayez: 'remove',
  sors: 'remove', sortir: 'remove', sortez: 'remove', moins: 'remove', perte: 'remove',
  remplace: 'set', remplacer: 'set', remplaces: 'set', remplacez: 'set',
  inventaire: 'set', compte: 'set', compter: 'set', comptez: 'set',
};

/** Expressions de plusieurs mots qui valent « remplace ». */
const SET_PHRASES = ['c est le stock', 'c est tout', 'stock total', 'nouveau stock', 'il reste', 'il y a', 'au total'];

const CONFIRM_PHRASES = [
  'oui', 'ouais', 'ouai', 'oui oui', 'valide', 'valider', 'validez', 'ok', 'okay', 'o k', 'd accord',
  'confirme', 'confirmer', 'confirmez', 'c est bon', 'c est ca', 'parfait', 'exact', 'exactement',
  'vas y', 'go', 'yes', 'oui valide', 'ok valide', 'oui c est ca', 'oui c est bon', 'tout a fait',
];
const REJECT_PHRASES = [
  'non', 'non non', 'pas ca', 'c est pas ca', 'ce n est pas ca', 'mauvais', 'faux', 'non merci', 'stop', 'laisse tomber',
];
const UNDO_PHRASES = ['annule', 'annuler', 'annulez', 'annulation', 'retour arriere', 'defais', 'defaire'];
const NEXT_PHRASES = ['suivant', 'suivante', 'produit suivant', 'au suivant', 'next', 'passe', 'passer', 'on passe'];
const REPEAT_PHRASES = ['repete', 'repeter', 'repetez', 'redis', 'redit', 'quoi', 'pardon', 'comment', 'tu peux repeter', 'encore'];
const TARE_PHRASES = ['tare', 'tarer', 'fais la tare', 'faire la tare', 'remise a zero', 'remet a zero', 'remets a zero', 'zero', 'a zero'];
const FINISH_PHRASES = [
  'valide l inventaire', 'valider l inventaire', 'termine l inventaire', 'terminer l inventaire',
  'fin de l inventaire', 'fin d inventaire', 'cloture l inventaire', 'cloturer l inventaire', 'inventaire termine',
];

const ORDINALS: Record<string, number> = {
  premier: 0, premiere: 0, '1er': 0, '1ere': 0,
  deuxieme: 1, second: 1, seconde: 1, '2e': 1, '2eme': 1,
  troisieme: 2, '3e': 2, '3eme': 2,
};

/** Mots sans valeur pour identifier le produit. */
const FILLER = new Set([
  'de', 'du', 'des', 'd', 'la', 'le', 'les', 'l', 'au', 'aux', 'a', 'en', 'dans', 'sur', 'pour',
  'un', 'une', 'et', 'stock', 'stocks', 'balance', 's', 'il', 'te', 'plait', 'svp', 'merci',
  'euh', 'alors', 'bon', 'donc', 'moi', 'mets', 'met', 'mettre', 'ca', 'c', 'est', 'y',
  'produit', 'article', 'je', 'j', 'on', 'nous', 'ai', 'avons', 'voila', 'maintenant', 'ici',
]);

function stripFinalDots(s: string) {
  return s.replace(/\.+$/, '');
}

/** Analyse une phrase reconnue par la dictée. */
export function parseVoiceInventoryCommand(text: string): VoiceInventoryIntent {
  const norm = stripFinalDots(normalizeText(text));
  if (!norm) return { type: 'unknown' };

  if (FINISH_PHRASES.some((p) => norm === p || norm.startsWith(p + ' ') || norm.endsWith(' ' + p))) {
    return { type: 'finish' };
  }
  if (CONFIRM_PHRASES.includes(norm)) return { type: 'confirm' };
  if (REJECT_PHRASES.includes(norm)) return { type: 'reject' };

  const toks = norm.split(' ');
  if (UNDO_PHRASES.includes(norm) || (UNDO_PHRASES.includes(toks[0]) && toks.length <= 4)) return { type: 'undo' };
  if (NEXT_PHRASES.includes(norm)) return { type: 'next' };
  if (REPEAT_PHRASES.includes(norm)) return { type: 'repeat' };
  if (TARE_PHRASES.includes(norm)) return { type: 'tare' };

  // « le deuxième », « numéro 2 », « choix trois »
  if (toks.length <= 3) {
    for (const t of toks) {
      if (t in ORDINALS) return { type: 'choose', index: ORDINALS[t] };
    }
    const iNum = toks.findIndex((t) => t === 'numero' || t === 'choix' || t === 'num');
    if (iNum >= 0 && iNum + 1 < toks.length) {
      const nxt = toks[iNum + 1];
      const n = /^\d+$/.test(nxt) ? parseInt(nxt, 10) : NUMBER_WORDS[nxt];
      if (n && n >= 1 && n <= 9) return { type: 'choose', index: n - 1 };
    }
  }

  // Opération
  let op: StockOperation | null = null;
  const used = new Array(toks.length).fill(false);
  for (const phrase of SET_PHRASES) {
    const ptoks = phrase.split(' ');
    for (let i = 0; i + ptoks.length <= toks.length; i++) {
      if (ptoks.every((p, k) => toks[i + k] === p)) {
        op = 'set';
        for (let k = 0; k < ptoks.length; k++) used[i + k] = true;
      }
    }
  }
  toks.forEach((t, i) => {
    if (used[i]) return;
    const o = OP_WORDS[t];
    if (o) {
      // « plus » / « moins » ne valent opération qu'en tête de phrase ou devant une quantité.
      if ((t === 'plus' || t === 'moins') && i !== 0 && !/^\d/.test(toks[i + 1] || '') && !isNumberWord(toks[i + 1] || '')) return;
      if (!op) op = o;
      used[i] = true;
    }
  });

  // Quantité
  const q = findQuantity(toks.map((t, i) => (used[i] ? '_' : t)));
  if (q) for (let i = q.start; i < q.end; i++) used[i] = true;

  // Produit = ce qui reste, sans les mots de liaison.
  const rest = toks.filter((t, i) => !used[i] && !FILLER.has(t) && !CONFIRM_PHRASES.includes(t) && t !== '_');
  const product = rest.length ? rest.join(' ') : null;

  if (!op && !q && !product) return { type: 'unknown' };
  return {
    type: 'stock',
    op,
    product,
    quantity: q ? { value: q.value, unit: q.unit } : null,
  };
}

// ─── Correspondance floue ────────────────────────────────────────────────

function singular(t: string): string {
  if (t.length > 4 && t.endsWith('eaux')) return t.slice(0, -1);
  if (t.length > 4 && t.endsWith('aux')) return t.slice(0, -3) + 'al';
  if (t.length > 3 && (t.endsWith('s') || t.endsWith('x'))) return t.slice(0, -1);
  return t;
}

const NAME_STOP = new Set(['de', 'du', 'des', 'd', 'la', 'le', 'les', 'l', 'a', 'au', 'aux', 'en', 'et', 'un', 'une']);

export function nameTokens(name: string): string[] {
  return tokens(name)
    .filter((t) => !NAME_STOP.has(t) && !/^\d+(\.\d+)?$/.test(t))
    .map(singular);
}

/** Clé phonétique française simplifiée : rapproche ce que la dictée confond
 *  (« carotte » / « karote », « céleri » / « selery », « poireaux » / « poirot »). */
export function phoneticKey(token: string): string {
  let t = token;
  t = t.replace(/ph/g, 'f').replace(/qu/g, 'k').replace(/ch/g, '#').replace(/sh/g, '#');
  t = t.replace(/c(?=[eiy])/g, 's').replace(/c/g, 'k').replace(/g(?=[eiy])/g, 'j').replace(/gu(?=[eiy])/g, 'g');
  t = t.replace(/eaux?/g, 'o').replace(/aux?/g, 'o').replace(/ai|ei/g, 'e').replace(/y/g, 'i').replace(/w/g, 'v');
  t = t.replace(/(er|ez|et)$/g, 'e');
  t = t.replace(/h/g, '');
  t = t.replace(/(.)\1+/g, '$1');
  t = t.replace(/[estdx]+$/g, '');
  return t || token;
}

export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[b.length];
}

function similarity(a: string, b: string): number {
  const m = Math.max(a.length, b.length);
  return m === 0 ? 1 : 1 - levenshtein(a, b) / m;
}

function tokenSimilarity(q: string, n: string): number {
  if (q === n) return 1;
  let s = similarity(q, n);
  if (phoneticKey(q) === phoneticKey(n)) s = Math.max(s, 0.9);
  else s = Math.max(s, similarity(phoneticKey(q), phoneticKey(n)) * 0.92);
  if (q.length >= 3 && n.startsWith(q)) s = Math.max(s, 0.8);
  return s;
}

/** Score 0..1 entre ce qui a été dit et un nom de produit. */
export function nameScore(query: string, name: string): number {
  const q = nameTokens(query);
  const n = nameTokens(name);
  if (!q.length || !n.length) return 0;
  if (q.join(' ') === n.join(' ')) return 1;

  let weighted = 0;
  let weights = 0;
  for (const qt of q) {
    const best = Math.max(...n.map((nt) => tokenSimilarity(qt, nt)));
    const w = Math.max(qt.length, 2);
    weighted += best * w;
    weights += w;
  }
  const tokenScore = weighted / weights;
  const covered = n.filter((nt) => q.some((qt) => tokenSimilarity(qt, nt) >= 0.75)).length / n.length;
  const combined = tokenScore * 0.8 + covered * 0.2;
  const whole = similarity(q.join(''), n.join(''));
  return Math.min(1, Math.max(combined, whole));
}

export interface ProductLike {
  key: string;
  name: string;
}

export interface ScoredProduct<T extends ProductLike = ProductLike> {
  product: T;
  score: number;
}

/** Classe les produits par proximité avec la phrase dite. */
export function matchProducts<T extends ProductLike>(query: string, products: T[], max = 5): ScoredProduct<T>[] {
  if (!query || !query.trim()) return [];
  return products
    .map((product) => ({ product, score: nameScore(query, product.name) }))
    .filter((s) => s.score > 0.35)
    .sort((a, b) => b.score - a.score || a.product.name.localeCompare(b.product.name, 'fr'))
    .slice(0, max);
}

export type MatchResolution<T extends ProductLike> =
  | { kind: 'unique'; product: T; score: number }
  | { kind: 'ambiguous'; choices: ScoredProduct<T>[] }
  | { kind: 'none' };

export const MATCH_UNIQUE_MIN = 0.72;
export const MATCH_GAP_MIN = 0.1;
export const MATCH_CHOICE_MIN = 0.45;

/** Unique si le meilleur est net et assez loin du second, sinon 2-3 choix. */
export function resolveMatch<T extends ProductLike>(scored: ScoredProduct<T>[]): MatchResolution<T> {
  const ok = scored.filter((s) => s.score >= MATCH_CHOICE_MIN);
  if (!ok.length) return { kind: 'none' };
  const [top, second] = ok;
  const sameName = second && normalizeText(second.product.name) === normalizeText(top.product.name);
  const net = !second || top.score - second.score >= MATCH_GAP_MIN || (top.score === 1 && second.score < 1);
  if (top.score >= MATCH_UNIQUE_MIN && !sameName && net) {
    return { kind: 'unique', product: top.product, score: top.score };
  }
  return { kind: 'ambiguous', choices: ok.slice(0, 3) };
}

// ─── Opérations et valeur ────────────────────────────────────────────────

/** Nouveau stock après une opération (jamais négatif). */
export function applyOperation(op: StockOperation, before: number, quantity: number): number {
  if (op === 'add') return round3(before + quantity);
  if (op === 'remove') return round3(Math.max(0, before - quantity));
  return round3(Math.max(0, quantity));
}

/**
 * Valeur en € d'une quantité de stock. Même formule que la page Inventaire et
 * GET /api/inventory/value : stock / diviseur(unité de l'ingrédient) × prix.
 */
export function stockValue(quantity: number, ingredientUnit: string, pricePerUnit: number): number {
  return (quantity / getUnitDivisor(ingredientUnit)) * (pricePerUnit || 0);
}

// ─── Affichage et voix ───────────────────────────────────────────────────

/** « 1,25 » — virgule décimale, 3 décimales au plus. */
export function formatNumberFr(n: number, maxDecimals = 3): string {
  const r = Math.round(n * 10 ** maxDecimals) / 10 ** maxDecimals;
  const s = String(Math.abs(r));
  const [ent, dec] = s.split('.');
  const entGroupe = ent.replace(/\B(?=(\d{3})+(?!\d))/g, '\u202f');
  return (r < 0 ? '-' : '') + entGroupe + (dec ? ',' + dec : '');
}

/** « 1,25 kg », « 12 pièce » → affichage court avec l'unité de l'article. */
export function formatQuantity(n: number, unit: string): string {
  return `${formatNumberFr(n)} ${unit}`.trim();
}

const SPOKEN_UNITS: Record<SpokenUnit, [string, string]> = {
  kg: ['kilo', 'kilos'], g: ['gramme', 'grammes'], mg: ['milligramme', 'milligrammes'],
  l: ['litre', 'litres'], cl: ['centilitre', 'centilitres'], ml: ['millilitre', 'millilitres'],
  dl: ['décilitre', 'décilitres'], piece: ['pièce', 'pièces'],
};

/** Quantité telle qu'elle doit être prononcée : « 2,5 kilos », « 1 pièce ». */
export function spokenQuantity(n: number, unit: string): string {
  const c = canonicalUnit(unit);
  const abs = Math.abs(n);
  const plural = abs >= 2;
  const known = normalizeText(unit).replace(/\s+/g, '') in UNIT_WORDS;
  let label: string;
  if (c === 'piece' && known && !/^(piece|pieces|unite|unites|pc|pcs|pce|pces)$/.test(normalizeText(unit))) {
    // botte, barquette, sachet… : on garde le mot de l'utilisateur, au pluriel si besoin.
    label = plural && !/[sx]$/.test(unit) ? `${unit}s` : unit;
  } else if (!known) {
    label = unit;
  } else {
    label = SPOKEN_UNITS[c][plural ? 1 : 0];
  }
  return `${formatNumberFr(abs)} ${label}`.trim();
}

/** Phrase de confirmation prononcée après une opération. */
export function confirmationSentence(
  name: string,
  op: StockOperation,
  quantity: number,
  before: number,
  after: number,
  unit: string,
): string {
  const ecart = round3(after - before);
  if (op === 'add') return `${name} : plus ${spokenQuantity(quantity, unit)}. Stock ${spokenQuantity(after, unit)}.`;
  if (op === 'remove') return `${name} : moins ${spokenQuantity(quantity, unit)}. Stock ${spokenQuantity(after, unit)}.`;
  if (ecart === 0) return `${name} : stock compté ${spokenQuantity(after, unit)}, aucun écart.`;
  return `${name} : stock compté ${spokenQuantity(after, unit)}, écart ${ecart > 0 ? 'plus' : 'moins'} ${spokenQuantity(Math.abs(ecart), unit)}.`;
}

export const OPERATION_LABELS: Record<StockOperation, string> = {
  add: 'Ajouter',
  remove: 'Retirer',
  set: 'Remplacer (compté)',
};
