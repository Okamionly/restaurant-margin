// Pesée en direct (19/12/2026) : logique pure de la pesée guidée et de la création en pesant.
import { describe, it, expect } from 'vitest';
import {
  unitKind, gramsToQuantity, quantityToGrams, quantityToAmount, amountToQuantity,
  scaleQuantity, toleranceStatus, toleranceAmount, deviationPct, fillRatio,
  isWeightStable, pruneSamples, lineCost, computeTotals, buildGuidedSteps, summarizeGuided,
  mergeLines, formatGrams, spokenAmount, parseDecimalFr, matchVoiceCommand, findIngredientByVoice,
  type WeightSample,
} from '../client/src/utils/weighingSession';
import { calculateRecipeMargin } from '../api-lib/utils/marginCalculator';

describe('unités', () => {
  it('classe masse / volume / comptage', () => {
    expect(unitKind('g')).toBe('mass');
    expect(unitKind('kg')).toBe('mass');
    expect(unitKind('cL')).toBe('volume');
    expect(unitKind('L')).toBe('volume');
    expect(unitKind('pièce')).toBe('count');
    expect(unitKind('botte')).toBe('count');
  });
  it('convertit les grammes pesés dans l’unité de la recette', () => {
    expect(gramsToQuantity(250, 'g')).toBe(250);
    expect(gramsToQuantity(250, 'kg')).toBe(0.25);
    expect(gramsToQuantity(250, 'cL')).toBe(25); // densité 1
    expect(gramsToQuantity(250, 'pièce')).toBeNull();
    expect(quantityToGrams(0.25, 'kg')).toBe(250);
    expect(quantityToGrams(1.5, 'L')).toBe(1500);
    expect(quantityToAmount(3, 'pièce')).toBe(3);
    expect(amountToQuantity(3, 'pièce')).toBe(3);
    expect(amountToQuantity(500, 'kg')).toBe(0.5);
  });
});

describe('mise à l’échelle', () => {
  it('proportionnelle aux portions', () => {
    expect(scaleQuantity(250, 4, 8)).toBe(500);
    expect(scaleQuantity(250, 4, 2)).toBe(125);
    expect(scaleQuantity(0.3, 10, 1)).toBeCloseTo(0.03, 10);
  });
  it('portions invalides : base 1, cible = base', () => {
    expect(scaleQuantity(100, 0, 3)).toBe(300);
    expect(scaleQuantity(100, 4, 0)).toBe(100);
  });
});

describe('tolérance ±3 %', () => {
  it('vert dans la tolérance, orange en dessous, rouge au-dessus', () => {
    expect(toleranceStatus(250, 250)).toBe('ok');
    expect(toleranceStatus(257, 250)).toBe('ok');   // +2,8 %
    expect(toleranceStatus(243, 250)).toBe('ok');   // -2,8 %
    expect(toleranceStatus(240, 250)).toBe('under');
    expect(toleranceStatus(260, 250)).toBe('over');
    expect(toleranceStatus(0, 250)).toBe('empty');
  });
  it('plancher absolu pour les petites quantités', () => {
    expect(toleranceAmount(5)).toBe(1);
    expect(toleranceStatus(6, 5)).toBe('ok');
    expect(toleranceStatus(7, 5)).toBe('over');
    expect(toleranceStatus(4, 3, 3, 0)).toBe('over'); // comptage : pas de plancher
  });
  it('écart et remplissage', () => {
    expect(deviationPct(275, 250)).toBeCloseTo(10, 10);
    expect(deviationPct(10, 0)).toBe(0);
    expect(fillRatio(125, 250)).toBe(0.5);
    expect(fillRatio(1000, 250)).toBe(1.5);
    expect(fillRatio(-5, 250)).toBe(0);
  });
});

describe('stabilité', () => {
  const series = (vals: number[], step = 250, start = 0): WeightSample[] => vals.map((g, i) => ({ t: start + i * step, grams: g }));
  it('stable quand le poids ne bouge plus sur la fenêtre', () => {
    const s = series([248, 250, 250, 251, 250, 250]);
    expect(isWeightStable(s, 1250)).toBe(true);
  });
  it('instable pendant qu’on verse', () => {
    const s = series([100, 140, 180, 220, 250, 260]);
    expect(isWeightStable(s, 1250)).toBe(false);
  });
  it('instable sans assez d’historique', () => {
    expect(isWeightStable(series([250, 250]), 250)).toBe(false);
    expect(isWeightStable(series([250, 250, 250], 100), 200)).toBe(false); // couvre 200 ms < 900
  });
  it('élague les vieux échantillons', () => {
    const s = series([1, 2, 3, 4], 1000);
    expect(pruneSamples(s, 3000, 1500).map((x) => x.grams)).toEqual([3, 4]);
  });
});

describe('coûts', () => {
  it('ligne au gramme avec prix au kilo', () => {
    expect(lineCost({ quantity: 250, unit: 'g', pricePerUnit: 12 })).toBeCloseTo(3, 10);
    expect(lineCost({ quantity: 2, unit: 'pièce', pricePerUnit: 0.5 })).toBeCloseTo(1, 10);
  });
  it('même coût que le calcul serveur (perte en rendement)', () => {
    const ings = [
      { quantity: 200, wastePercent: 20, ingredient: { unit: 'g', pricePerUnit: 20 } },
      { quantity: 0.5, wastePercent: 0, ingredient: { unit: 'kg', pricePerUnit: 8 } },
    ];
    const server = calculateRecipeMargin({ ingredients: ings, sellingPrice: 18, nbPortions: 2 });
    const t = computeTotals(ings.map((i) => ({ quantity: i.quantity, wastePercent: i.wastePercent, unit: i.ingredient.unit, pricePerUnit: i.ingredient.pricePerUnit })), 18, 2);
    expect(t.foodCost).toBeCloseTo(server.foodCost, 2);
    expect(t.costPerPortion).toBeCloseTo(server.costPerPortion, 2);
    expect(t.marginPercent).toBeCloseTo(server.marginPercent, 1);
    expect(t.coefficient).toBeCloseTo(server.coefficient, 2);
  });
  it('totaux sans prix de vente ni ligne', () => {
    const t = computeTotals([], 0, 0);
    expect(t).toEqual({ foodCost: 0, costPerPortion: 0, marginAmount: 0, marginPercent: 0, foodCostPercent: 0, coefficient: 0 });
  });
});

describe('pesée guidée', () => {
  const recipe = [
    { ingredientId: 1, quantity: 250, wastePercent: 0, ingredient: { name: 'Beurre', unit: 'g', pricePerUnit: 10 } },
    { ingredientId: 2, quantity: 0.5, wastePercent: 0, ingredient: { name: 'Farine', unit: 'kg', pricePerUnit: 2 } },
    { ingredientId: 3, quantity: 2, wastePercent: 0, ingredient: { name: 'Œuf', unit: 'pièce', pricePerUnit: 0.3 } },
  ];
  it('construit les étapes à l’échelle', () => {
    const steps = buildGuidedSteps(recipe, 4, 8);
    expect(steps.map((s) => s.targetAmount)).toEqual([500, 1000, 4]);
    expect(steps[2].kind).toBe('count');
  });
  it('récapitulatif : écarts, sautés et coût réel vs théorique', () => {
    const steps = buildGuidedSteps(recipe, 4, 4);
    const sum = summarizeGuided(steps, [{ actualAmount: 275 }, { actualAmount: 500 }, { actualAmount: null }], 4);
    expect(sum.theoreticalCost).toBeCloseTo(2.5 + 1 + 0.6, 10);
    expect(sum.actualCost).toBeCloseTo(2.75 + 1, 10);
    expect(sum.okCount).toBe(1);
    expect(sum.overCount).toBe(1);
    expect(sum.skippedCount).toBe(1);
    expect(sum.lines[0].deviationPct).toBeCloseTo(10, 10);
    expect(sum.lines[2].status).toBe('skipped');
    expect(sum.actualPerPortion).toBeCloseTo(3.75 / 4, 10);
  });
});

describe('création en pesant', () => {
  it('fusionne les pesées d’un même produit et ignore les vides', () => {
    expect(mergeLines([{ ingredientId: 1, quantity: 100 }, { ingredientId: 2, quantity: 0 }, { ingredientId: 1, quantity: 50.5 }]))
      .toEqual([{ ingredientId: 1, quantity: 150.5 }]);
  });
});

describe('format et voix', () => {
  it('format français à virgule', () => {
    expect(formatGrams(250)).toBe('250 g');
    expect(formatGrams(1250)).toBe('1,25 kg');
    expect(formatGrams(2.5)).toBe('2,5 g');
    expect(spokenAmount(250, 'mass', 'g')).toBe('250 grammes');
    expect(spokenAmount(1, 'mass', 'g')).toBe('1 gramme');
    expect(spokenAmount(1250, 'mass', 'g')).toBe('1,25 kilo');
    expect(spokenAmount(3, 'count', 'pièce')).toBe('3 pièce');
  });
  it('lit les décimales françaises', () => {
    expect(parseDecimalFr('12,5')).toBe(12.5);
    expect(parseDecimalFr('1 250')).toBe(1250);
    expect(parseDecimalFr('abc')).toBeNaN();
    expect(parseDecimalFr('')).toBeNaN();
  });
  it('reconnaît les commandes', () => {
    expect(matchVoiceCommand('Suivant')).toBe('next');
    expect(matchVoiceCommand('tu peux répéter')).toBe('repeat');
    expect(matchVoiceCommand('Tare')).toBe('tare');
    expect(matchVoiceCommand('tarte')).toBeNull();
    expect(matchVoiceCommand('je passe')).toBe('skip');
    expect(matchVoiceCommand('beurre')).toBeNull();
  });
  it('trouve le produit annoncé', () => {
    const items = [
      { id: 1, name: 'Beurre doux' }, { id: 2, name: 'Beurre demi-sel' },
      { id: 3, name: 'Crème fraîche' }, { id: 4, name: 'Farine T55' },
    ];
    expect(findIngredientByVoice('du beurre', items)?.id).toBe(1);
    expect(findIngredientByVoice('beurre demi sel', items)?.id).toBe(2);
    expect(findIngredientByVoice('la creme fraiche', items)?.id).toBe(3);
    expect(findIngredientByVoice('farine', items)?.id).toBe(4);
    expect(findIngredientByVoice('chocolat', items)).toBeNull();
  });
});
