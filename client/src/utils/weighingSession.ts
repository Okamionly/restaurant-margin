/**
 * @file client/src/utils/weighingSession.ts
 *
 * Logique PURE de la pesée en direct (pesée guidée d'une recette + création en pesant).
 * Aucune I/O, aucun Date.now : tout est passé en argument, donc testable (tests/weighingSession.test.ts).
 *
 * Conventions du modèle de données (vérifiées dans api-lib/utils/marginCalculator.ts) :
 *  - RecipeIngredient.quantity est exprimée dans l'unité de l'ingrédient (ingredient.unit) ;
 *  - pricePerUnit est le prix de l'unité de référence (kg ou L) quand l'unité est g/mg/cL/mL/dL
 *    (voir getUnitDivisor), sinon le prix de l'unité elle-même (pièce, botte…) ;
 *  - la perte (wastePercent) suit la stratégie « rendement » 1/(1-w) du serveur
 *    (calculateRecipeMargin), pour que le coût affiché ici soit celui de la fiche enregistrée.
 *
 * La balance renvoie des grammes. Les volumes sont convertis avec une densité de 1 (1 g = 1 mL),
 * approximation assumée et affichée à l'écran. Les unités de comptage (pièce, botte, barquette,
 * sachet) ne se pèsent pas : elles se saisissent au pavé numérique.
 */
import { getUnitDivisor } from './units';

// ─── Unités ───────────────────────────────────────────────────────────────

export type WeighKind = 'mass' | 'volume' | 'count';

export function unitKind(unit: string): WeighKind {
  const u = (unit || '').toLowerCase().trim();
  if (u === 'g' || u === 'kg' || u === 'mg') return 'mass';
  if (u === 'l' || u === 'cl' || u === 'ml' || u === 'dl') return 'volume';
  return 'count';
}

/** Grammes par unité de recette (densité 1 pour les volumes). null pour une unité de comptage. */
function gramsPerUnit(unit: string): number | null {
  const u = (unit || '').toLowerCase().trim();
  switch (u) {
    case 'mg': return 0.001;
    case 'g': return 1;
    case 'kg': return 1000;
    case 'ml': return 1;
    case 'cl': return 10;
    case 'dl': return 100;
    case 'l': return 1000;
    default: return null;
  }
}

/** Convertit des grammes pesés en quantité dans l'unité de l'ingrédient. null si unité de comptage. */
export function gramsToQuantity(grams: number, unit: string): number | null {
  const gpu = gramsPerUnit(unit);
  if (gpu === null) return null;
  return grams / gpu;
}

/** Convertit une quantité (unité de l'ingrédient) en grammes à peser. null si unité de comptage. */
export function quantityToGrams(quantity: number, unit: string): number | null {
  const gpu = gramsPerUnit(unit);
  if (gpu === null) return null;
  return quantity * gpu;
}

/**
 * « Montant de pesée » = ce que le cuisinier lit/saisit : des grammes pour une masse ou un volume,
 * un nombre d'unités pour un comptage.
 */
export function quantityToAmount(quantity: number, unit: string): number {
  const g = quantityToGrams(quantity, unit);
  return g === null ? quantity : g;
}

export function amountToQuantity(amount: number, unit: string): number {
  const q = gramsToQuantity(amount, unit);
  return q === null ? amount : q;
}

// ─── Mise à l'échelle ─────────────────────────────────────────────────────

/** Met une quantité à l'échelle d'un nombre de portions. Portions invalides → 1. */
export function scaleQuantity(quantity: number, basePortions: number, targetPortions: number): number {
  const base = basePortions > 0 ? basePortions : 1;
  const target = targetPortions > 0 ? targetPortions : base;
  return (quantity * target) / base;
}

// ─── Tolérance ────────────────────────────────────────────────────────────

export type ToleranceStatus = 'empty' | 'under' | 'ok' | 'over';

/**
 * Tolérance effective : ±pct % de la cible, mais jamais moins que minAbs (en unités de pesée).
 * Sans ce plancher, 5 g de sel à ±3 % (0,15 g) serait impossible à atteindre sur une balance au gramme.
 */
export function toleranceAmount(target: number, pct = 3, minAbs = 1): number {
  return Math.max(Math.abs(target) * (pct / 100), minAbs);
}

export function toleranceStatus(actual: number, target: number, pct = 3, minAbs = 1): ToleranceStatus {
  if (!(actual > 0)) return 'empty';
  if (!(target > 0)) return 'over';
  const diff = actual - target;
  if (Math.abs(diff) <= toleranceAmount(target, pct, minAbs)) return 'ok';
  return diff < 0 ? 'under' : 'over';
}

/** Écart relatif en % (positif = trop). 0 si la cible est nulle. */
export function deviationPct(actual: number, target: number): number {
  if (!(target > 0)) return 0;
  return ((actual - target) / target) * 100;
}

/** Taux de remplissage pour l'anneau, borné à [0, 1.5]. */
export function fillRatio(actual: number, target: number): number {
  if (!(target > 0)) return actual > 0 ? 1.5 : 0;
  return Math.min(Math.max(actual / target, 0), 1.5);
}

// ─── Stabilité ────────────────────────────────────────────────────────────

export interface WeightSample {
  t: number;      // horodatage en ms
  grams: number;  // poids net
}

/** Garde les échantillons des keepMs dernières millisecondes. */
export function pruneSamples(samples: WeightSample[], now: number, keepMs = 3000): WeightSample[] {
  return samples.filter((s) => s.t >= now - keepMs && s.t <= now);
}

/**
 * Poids stable : sur la fenêtre [now - windowMs, now], au moins 3 échantillons couvrant
 * au moins 75 % de la fenêtre, et un écart max-min inférieur à la tolérance
 * (par défaut max(2 g, 1 % du poids)).
 */
export function isWeightStable(
  samples: WeightSample[],
  now: number,
  opts: { windowMs?: number; toleranceG?: number } = {},
): boolean {
  const windowMs = opts.windowMs ?? 1200;
  const recent = samples.filter((s) => s.t >= now - windowMs && s.t <= now);
  if (recent.length < 3) return false;
  const span = recent[recent.length - 1].t - recent[0].t;
  if (span < windowMs * 0.75) return false;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const s of recent) {
    if (s.grams < min) min = s.grams;
    if (s.grams > max) max = s.grams;
    sum += s.grams;
  }
  const mean = sum / recent.length;
  const tol = opts.toleranceG ?? Math.max(2, Math.abs(mean) * 0.01);
  return max - min <= tol;
}

// ─── Coûts ────────────────────────────────────────────────────────────────

export interface CostLine {
  quantity: number;       // dans l'unité de l'ingrédient
  unit: string;
  pricePerUnit: number;
  wastePercent?: number;
}

/** Coût d'une ligne, formule identique à computeFoodCost(…, 'yield') côté serveur. */
export function lineCost(line: CostLine): number {
  const q = Number(line.quantity) || 0;
  const price = Number(line.pricePerUnit) || 0;
  const w = line.wastePercent ?? 0;
  const multiplier = w <= 0 ? 1 : w < 100 ? 1 / (1 - w / 100) : 1 + w / 100;
  return (q / getUnitDivisor(line.unit)) * price * multiplier;
}

export interface SessionTotals {
  foodCost: number;
  costPerPortion: number;
  marginAmount: number;
  marginPercent: number;
  foodCostPercent: number;
  coefficient: number;
}

/**
 * Totaux en direct (coût matière seul : la main-d'œuvre dépend des temps de préparation,
 * non saisis pendant la pesée). Mêmes définitions que calculateRecipeMargin.
 */
export function computeTotals(lines: CostLine[], sellingPrice: number, nbPortions: number): SessionTotals {
  const foodCost = lines.reduce((acc, l) => acc + lineCost(l), 0);
  const portions = nbPortions > 0 ? nbPortions : 1;
  const costPerPortion = foodCost / portions;
  const sp = Number(sellingPrice) || 0;
  const marginAmount = sp - costPerPortion;
  return {
    foodCost,
    costPerPortion,
    marginAmount,
    marginPercent: sp > 0 ? (marginAmount / sp) * 100 : 0,
    foodCostPercent: sp > 0 ? (costPerPortion / sp) * 100 : 0,
    coefficient: costPerPortion > 0 ? sp / costPerPortion : 0,
  };
}

// ─── Pesée guidée ─────────────────────────────────────────────────────────

export interface SourceIngredient {
  ingredientId: number;
  quantity: number;
  wastePercent?: number;
  ingredient: { name: string; unit: string; pricePerUnit: number };
}

export interface GuidedStep {
  ingredientId: number;
  name: string;
  unit: string;
  kind: WeighKind;
  pricePerUnit: number;
  wastePercent: number;
  targetQuantity: number; // unité de l'ingrédient, mis à l'échelle
  targetAmount: number;   // grammes (masse/volume) ou nombre (comptage)
}

export function buildGuidedSteps(
  ingredients: SourceIngredient[],
  basePortions: number,
  targetPortions: number,
): GuidedStep[] {
  return ingredients.map((ri) => {
    const unit = ri.ingredient.unit || 'kg';
    const targetQuantity = scaleQuantity(Number(ri.quantity) || 0, basePortions, targetPortions);
    return {
      ingredientId: ri.ingredientId,
      name: ri.ingredient.name,
      unit,
      kind: unitKind(unit),
      pricePerUnit: Number(ri.ingredient.pricePerUnit) || 0,
      wastePercent: Number(ri.wastePercent) || 0,
      targetQuantity,
      targetAmount: quantityToAmount(targetQuantity, unit),
    };
  });
}

export interface StepOutcome {
  /** Montant réellement pesé/saisi, null si l'étape a été sautée ou pas encore faite. */
  actualAmount: number | null;
}

export interface GuidedSummaryLine {
  name: string;
  kind: WeighKind;
  unit: string;
  targetAmount: number;
  actualAmount: number | null;
  status: ToleranceStatus | 'skipped';
  deviationPct: number | null;
  theoreticalCost: number;
  actualCost: number;
}

export interface GuidedSummary {
  lines: GuidedSummaryLine[];
  theoreticalCost: number;
  actualCost: number;
  deltaCost: number;
  deltaPct: number;
  okCount: number;
  underCount: number;
  overCount: number;
  skippedCount: number;
  theoreticalPerPortion: number;
  actualPerPortion: number;
}

/**
 * Récapitulatif final. Une étape sautée compte 0 en coût réel (rien n'a été pesé)
 * et est exclue des comptes ok/sous/sur.
 */
export function summarizeGuided(
  steps: GuidedStep[],
  outcomes: StepOutcome[],
  portions: number,
  tolerancePct = 3,
): GuidedSummary {
  let theoreticalCost = 0;
  let actualCost = 0;
  let okCount = 0;
  let underCount = 0;
  let overCount = 0;
  let skippedCount = 0;
  const lines: GuidedSummaryLine[] = steps.map((s, i) => {
    const actual = outcomes[i]?.actualAmount ?? null;
    const base = { quantity: s.targetQuantity, unit: s.unit, pricePerUnit: s.pricePerUnit, wastePercent: s.wastePercent };
    const theo = lineCost(base);
    theoreticalCost += theo;
    if (actual === null) {
      skippedCount++;
      return { name: s.name, kind: s.kind, unit: s.unit, targetAmount: s.targetAmount, actualAmount: null, status: 'skipped', deviationPct: null, theoreticalCost: theo, actualCost: 0 };
    }
    const real = lineCost({ ...base, quantity: amountToQuantity(actual, s.unit) });
    actualCost += real;
    const status = toleranceStatus(actual, s.targetAmount, tolerancePct, s.kind === 'count' ? 0 : 1);
    if (status === 'ok') okCount++;
    else if (status === 'over') overCount++;
    else underCount++;
    return { name: s.name, kind: s.kind, unit: s.unit, targetAmount: s.targetAmount, actualAmount: actual, status, deviationPct: deviationPct(actual, s.targetAmount), theoreticalCost: theo, actualCost: real };
  });
  const p = portions > 0 ? portions : 1;
  const deltaCost = actualCost - theoreticalCost;
  return {
    lines,
    theoreticalCost,
    actualCost,
    deltaCost,
    deltaPct: theoreticalCost > 0 ? (deltaCost / theoreticalCost) * 100 : 0,
    okCount,
    underCount,
    overCount,
    skippedCount,
    theoreticalPerPortion: theoreticalCost / p,
    actualPerPortion: actualCost / p,
  };
}

// ─── Création en pesant : fusion des lignes ───────────────────────────────

export interface CreatedLine {
  ingredientId: number;
  quantity: number;
}

/** Fusionne les lignes d'un même ingrédient (le cuisinier peut peser le beurre en deux fois). */
export function mergeLines(lines: CreatedLine[]): CreatedLine[] {
  const map = new Map<number, number>();
  for (const l of lines) {
    if (!(l.quantity > 0)) continue;
    map.set(l.ingredientId, (map.get(l.ingredientId) ?? 0) + l.quantity);
  }
  return Array.from(map, ([ingredientId, quantity]) => ({ ingredientId, quantity: Math.round(quantity * 1000) / 1000 }));
}

// ─── Format français ──────────────────────────────────────────────────────

function fr(n: number, maxDecimals: number): string {
  return n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: maxDecimals });
}

/** « 250 g », « 1,25 kg » (virgule décimale). */
export function formatGrams(grams: number): string {
  const g = Number(grams) || 0;
  if (Math.abs(g) >= 1000) return `${fr(g / 1000, 3)} kg`;
  if (Math.abs(g) < 10 && g !== Math.round(g)) return `${fr(g, 1)} g`;
  return `${fr(Math.round(g), 0)} g`;
}

/** Montant de pesée lisible : grammes, ou « 3 pièce(s) ». */
export function formatAmount(amount: number, kind: WeighKind, unit: string): string {
  if (kind !== 'count') return formatGrams(amount);
  return `${fr(amount, 2)} ${unit}`;
}

/** Texte à prononcer : « 250 grammes », « 1,25 kilo », « 1 gramme », « 3 pièce ». */
export function spokenAmount(amount: number, kind: WeighKind, unit: string): string {
  if (kind === 'count') return `${fr(amount, 2)} ${unit}`;
  const g = Number(amount) || 0;
  if (Math.abs(g) >= 1000) {
    const kg = g / 1000;
    return `${fr(kg, 3)} ${kg >= 2 ? 'kilos' : 'kilo'}`;
  }
  const r = Math.round(g);
  return `${fr(r, 0)} ${r >= 2 ? 'grammes' : 'gramme'}`;
}

/** Lit « 12,5 », « 12.5 », « 1 250 » → nombre ; NaN si illisible. */
export function parseDecimalFr(input: string): number {
  const s = (input || '').replace(/[\s\u00A0\u202F]/g, '').replace(',', '.');
  if (s === '' || !/^-?\d*\.?\d*$/.test(s) || s === '.' || s === '-') return NaN;
  return Number(s);
}

// ─── Voix ─────────────────────────────────────────────────────────────────

export function normalizeSpeech(text: string): string {
  return (text || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’']/g, ' ')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export type VoiceCommand = 'next' | 'tare' | 'repeat' | 'skip' | 'back' | 'finish';

const COMMAND_PHRASES: [VoiceCommand, string[]][] = [
  ['repeat', ['repete', 'repeter', 'redis', 'redire', 'encore une fois']],
  ['tare', ['tare', 'tarer', 'zero', 'remise a zero', 'remets a zero']],
  ['skip', ['passe', 'passer', 'sauter', 'saute', 'je passe']],
  ['back', ['precedent', 'precedente', 'retour', 'reviens']],
  ['finish', ['termine', 'terminer', 'fini', 'finir', 'c est fini']],
  ['next', ['suivant', 'suivante', 'prochain', 'ensuite', 'valide', 'valider', 'ok', 'okay', 'c est bon', 'ajoute', 'ajouter']],
];

/** Reconnaît une commande vocale (mots entiers, accents ignorés). null si aucune. */
export function matchVoiceCommand(transcript: string): VoiceCommand | null {
  const t = ` ${normalizeSpeech(transcript)} `;
  if (t.trim() === '') return null;
  for (const [cmd, phrases] of COMMAND_PHRASES) {
    for (const p of phrases) {
      if (t.includes(` ${p} `)) return cmd;
    }
  }
  return null;
}

const STOP_WORDS = new Set(['le', 'la', 'les', 'l', 'du', 'de', 'des', 'd', 'un', 'une', 'et', 'avec', 'mets', 'met', 'prends', 'prend', 'produit', 'ingredient']);

function meaningfulWords(text: string): string[] {
  return normalizeSpeech(text).split(' ').filter((w) => w && !STOP_WORDS.has(w));
}

/**
 * Trouve l'ingrédient annoncé à la voix (« du beurre » → Beurre doux).
 * Score : nom identique > nom contenu dans la phrase > mots de la phrase en préfixe des mots du nom.
 * Renvoie null sous le seuil.
 */
export function findIngredientByVoice<T extends { id: number; name: string }>(transcript: string, items: T[]): T | null {
  const words = meaningfulWords(transcript);
  if (words.length === 0) return null;
  const phrase = words.join(' ');
  let best: T | null = null;
  let bestScore = 0;
  for (const it of items) {
    const nameWords = meaningfulWords(it.name);
    if (nameWords.length === 0) continue;
    const name = nameWords.join(' ');
    let score = 0;
    if (name === phrase) score = 100;
    else if (` ${phrase} `.includes(` ${name} `)) score = 85 + Math.min(name.length, 10);
    else {
      const matched = words.filter((w) => w.length >= 3 && nameWords.some((nw) => nw.startsWith(w) || w.startsWith(nw)));
      if (matched.length > 0) {
        const coverPhrase = matched.length / words.length;
        const coverName = matched.length / nameWords.length;
        score = 40 + 30 * coverPhrase + 20 * coverName;
      }
    }
    if (score > bestScore || (score === bestScore && best && it.name.length < best.name.length)) {
      bestScore = score;
      best = it;
    }
  }
  return bestScore >= 60 ? best : null;
}
