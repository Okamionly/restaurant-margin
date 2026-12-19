// Inventaire à la balance piloté à la voix (19/12/2026).
import { describe, it, expect } from 'vitest';
import {
  normalizeText, parseQuantity, parseVoiceInventoryCommand, matchProducts, resolveMatch,
  convertQuantity, convertScaleWeight, applyOperation, stockValue, formatNumberFr,
  spokenQuantity, confirmationSentence, unitKind, nameScore,
} from '../client/src/utils/voiceInventoryParser';

describe('normalizeText', () => {
  it('retire accents, œ, apostrophes et garde la virgule décimale', () => {
    expect(normalizeText("12 pièces d'Œufs")).toBe('12 pieces d oeufs');
    expect(normalizeText('Ajoute 1,5 kg de céleri-rave.')).toBe('ajoute 1.5 kg de celeri rave');
  });
});

describe('parseQuantity', () => {
  it('lit chiffres et unités', () => {
    expect(parseQuantity('3 kilos')).toEqual({ value: 3, unit: 'kg' });
    expect(parseQuantity('1,5 kg')).toEqual({ value: 1.5, unit: 'kg' });
    expect(parseQuantity('500g')).toEqual({ value: 500, unit: 'g' });
    expect(parseQuantity('25 cl')).toEqual({ value: 25, unit: 'cl' });
    expect(parseQuantity('12 pièces')).toEqual({ value: 12, unit: 'piece' });
  });
  it('lit les nombres en lettres', () => {
    expect(parseQuantity('trois kilos')).toEqual({ value: 3, unit: 'kg' });
    expect(parseQuantity('deux cent cinquante grammes')).toEqual({ value: 250, unit: 'g' });
    expect(parseQuantity('vingt et un litres')).toEqual({ value: 21, unit: 'l' });
    expect(parseQuantity('quatre vingt dix grammes')).toEqual({ value: 90, unit: 'g' });
    expect(parseQuantity('un kilo et demi')).toEqual({ value: 1.5, unit: 'kg' });
    expect(parseQuantity('un demi kilo')).toEqual({ value: 0.5, unit: 'kg' });
    expect(parseQuantity('deux virgule cinq kilos')).toEqual({ value: 2.5, unit: 'kg' });
  });
  it('« une tomate » : article, pas une quantité', () => {
    expect(parseQuantity('retire une tomate')).toBeNull();
    expect(parseQuantity('douze')).toEqual({ value: 12, unit: null });
  });
});

describe('parseVoiceInventoryCommand', () => {
  it('produit seul = proposition sans opération', () => {
    expect(parseVoiceInventoryCommand('Carottes')).toEqual({ type: 'stock', op: null, product: 'carottes', quantity: null });
  });
  it('ajoute / retire / remplace', () => {
    expect(parseVoiceInventoryCommand('ajoute 3 kilos de carottes')).toEqual({
      type: 'stock', op: 'add', product: 'carottes', quantity: { value: 3, unit: 'kg' },
    });
    expect(parseVoiceInventoryCommand('Enlève les tomates')).toMatchObject({ op: 'remove', product: 'tomates', quantity: null });
    expect(parseVoiceInventoryCommand('soustrais 200 grammes de beurre')).toMatchObject({ op: 'remove', product: 'beurre', quantity: { value: 200, unit: 'g' } });
    expect(parseVoiceInventoryCommand('remplace le stock de crème')).toMatchObject({ op: 'set', product: 'creme' });
    expect(parseVoiceInventoryCommand("farine c'est le stock")).toMatchObject({ op: 'set', product: 'farine' });
    expect(parseVoiceInventoryCommand('inventaire poireaux')).toMatchObject({ op: 'set', product: 'poireaux' });
    expect(parseVoiceInventoryCommand('carottes ajouter')).toMatchObject({ op: 'add', product: 'carottes' });
  });
  it('quantité sans verbe', () => {
    expect(parseVoiceInventoryCommand("12 pièces d'œufs")).toEqual({
      type: 'stock', op: null, product: 'oeufs', quantity: { value: 12, unit: 'piece' },
    });
  });
  it('commandes courtes', () => {
    expect(parseVoiceInventoryCommand('Oui')).toEqual({ type: 'confirm' });
    expect(parseVoiceInventoryCommand('valide')).toEqual({ type: 'confirm' });
    expect(parseVoiceInventoryCommand('OK.')).toEqual({ type: 'confirm' });
    expect(parseVoiceInventoryCommand("d'accord")).toEqual({ type: 'confirm' });
    expect(parseVoiceInventoryCommand('non')).toEqual({ type: 'reject' });
    expect(parseVoiceInventoryCommand('annule')).toEqual({ type: 'undo' });
    expect(parseVoiceInventoryCommand('annule la dernière')).toEqual({ type: 'undo' });
    expect(parseVoiceInventoryCommand('suivant')).toEqual({ type: 'next' });
    expect(parseVoiceInventoryCommand('répète')).toEqual({ type: 'repeat' });
    expect(parseVoiceInventoryCommand('tare')).toEqual({ type: 'tare' });
    expect(parseVoiceInventoryCommand("valide l'inventaire")).toEqual({ type: 'finish' });
    expect(parseVoiceInventoryCommand('le deuxième')).toEqual({ type: 'choose', index: 1 });
    expect(parseVoiceInventoryCommand('numéro 3')).toEqual({ type: 'choose', index: 2 });
    expect(parseVoiceInventoryCommand('')).toEqual({ type: 'unknown' });
  });
  it('« plus » au milieu d’un nom n’est pas une opération', () => {
    expect(parseVoiceInventoryCommand('plus 2 kilos de sucre')).toMatchObject({ op: 'add', product: 'sucre' });
  });
});

describe('correspondance floue', () => {
  const produits = [
    'Carottes', 'Tomates grappe', 'Tomates cerises', 'Œufs frais', 'Crème liquide 35%',
    'Beurre doux', 'Poireaux', 'Céleri rave', 'Farine T55', 'Poulet fermier',
  ].map((name, i) => ({ key: String(i), name }));

  it('tolère accents, pluriels et fautes de dictée', () => {
    expect(resolveMatch(matchProducts('carotte', produits))).toMatchObject({ kind: 'unique', product: { name: 'Carottes' } });
    expect(resolveMatch(matchProducts('oeuf', produits))).toMatchObject({ kind: 'unique', product: { name: 'Œufs frais' } });
    expect(resolveMatch(matchProducts('creme', produits))).toMatchObject({ kind: 'unique', product: { name: 'Crème liquide 35%' } });
    expect(resolveMatch(matchProducts('poirot', produits))).toMatchObject({ kind: 'unique', product: { name: 'Poireaux' } });
    expect(resolveMatch(matchProducts('selery', produits))).toMatchObject({ kind: 'unique', product: { name: 'Céleri rave' } });
    expect(resolveMatch(matchProducts('farines', produits))).toMatchObject({ kind: 'unique', product: { name: 'Farine T55' } });
  });
  it('ambigu : propose 2-3 choix', () => {
    const r = resolveMatch(matchProducts('tomates', produits));
    expect(r.kind).toBe('ambiguous');
    if (r.kind === 'ambiguous') {
      expect(r.choices.map((c) => c.product.name).sort()).toEqual(['Tomates cerises', 'Tomates grappe']);
    }
    expect(resolveMatch(matchProducts('tomates cerises', produits))).toMatchObject({ kind: 'unique', product: { name: 'Tomates cerises' } });
  });
  it('rien de proche : aucun', () => {
    expect(resolveMatch(matchProducts('saumon', produits)).kind).toBe('none');
    expect(nameScore('', 'Carottes')).toBe(0);
  });
});

describe('unités et opérations', () => {
  it('convertit', () => {
    expect(convertQuantity(3, 'kg', 'g')).toEqual({ value: 3000, approx: false });
    expect(convertQuantity(250, 'g', 'kg')).toEqual({ value: 0.25, approx: false });
    expect(convertQuantity(25, 'cl', 'L')).toEqual({ value: 0.25, approx: false });
    expect(convertQuantity(12, 'piece', 'pièce')).toEqual({ value: 12, approx: false });
    expect(convertQuantity(12, 'piece', 'kg')).toBeNull();
    expect(convertQuantity(2, 'kg', 'botte')).toBeNull();
    expect(convertScaleWeight(1.2, 'L')).toEqual({ value: 1.2, approx: true });
    expect(unitKind('cL')).toBe('volume');
    expect(unitKind('barquette')).toBe('count');
  });
  it('applique sans jamais passer sous zéro', () => {
    expect(applyOperation('add', 5, 2.5)).toBe(7.5);
    expect(applyOperation('remove', 1, 3)).toBe(0);
    expect(applyOperation('set', 5, 4.2)).toBe(4.2);
    expect(applyOperation('add', 0.1, 0.2)).toBe(0.3);
  });
  it('valeur en € : même formule que la page Inventaire', () => {
    expect(stockValue(500, 'g', 8)).toBe(4);
    expect(stockValue(-0.8, 'kg', 2.5)).toBe(-2);
  });
  it('affiche et prononce en français', () => {
    expect(formatNumberFr(1.25)).toBe('1,25');
    expect(formatNumberFr(-0.8)).toBe('-0,8');
    expect(spokenQuantity(2.5, 'kg')).toBe('2,5 kilos');
    expect(spokenQuantity(1, 'pièce')).toBe('1 pièce');
    expect(spokenQuantity(3, 'botte')).toBe('3 bottes');
    expect(confirmationSentence('Carottes', 'add', 2, 5, 7, 'kg')).toBe('Carottes : plus 2 kilos. Stock 7 kilos.');
    expect(confirmationSentence('Carottes', 'set', 4.2, 5, 4.2, 'kg')).toBe('Carottes : stock compté 4,2 kilos, écart moins 0,8 kilo.');
    expect(confirmationSentence('Œufs', 'set', 12, 12, 12, 'pièce')).toBe('Œufs : stock compté 12 pièces, aucun écart.');
  });
});
