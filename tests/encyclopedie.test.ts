import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  normaliser,
  rechercherIngredients,
  trouverIngredient,
  saisonActuelle,
  convertir,
  classerRecettes,
  chargerEncyclopedie,
  suggererIngredients,
  recettesPossibles,
  FAMILLES,
  type Encyclopedie,
  type IngredientEncyclo,
  type RecetteEncyclo,
} from '../client/src/utils/encyclopedie';

const dir = resolve(__dirname, '../client/src/data/encyclopedie');
const vrais: Encyclopedie = {
  ingredients: JSON.parse(readFileSync(resolve(dir, 'ingredients.json'), 'utf-8')).ingredients,
  recettes: JSON.parse(readFileSync(resolve(dir, 'recettes.json'), 'utf-8')).recettes,
};

const ING: IngredientEncyclo[] = [
  { n: 'Crème liquide entière 30 %', s: ['crème fleurette', 'crème liquide'], f: 'cremerie', u: 'L', a: ['Lait'] },
  { n: 'Crème fraîche épaisse', f: 'cremerie', u: 'kg', a: ['Lait'] },
  { n: 'Carotte', f: 'legume', u: 'kg', m: [1, 2, 3, 9, 10, 11, 12] },
  { n: 'Courgette', f: 'legume', u: 'kg', m: [6, 7, 8, 9] },
  { n: 'Œuf', f: 'oeuf', u: 'pièce', a: ['Oeufs'] },
  { n: 'Farine de blé T55', s: ['farine'], f: 'epicerie', u: 'kg', a: ['Gluten'] },
  { n: 'Beurre doux', s: ['beurre'], f: 'cremerie', u: 'kg', a: ['Lait'] },
  { n: 'Lait demi-écrémé', s: ['lait'], f: 'cremerie', u: 'L', a: ['Lait'] },
  { n: 'Sel fin', s: ['sel'], f: 'epice', u: 'kg' },
];
const REC: RecetteEncyclo[] = [
  {
    id: 'crepes', nom: 'Crêpes', cat: 'Dessert', p: 4, prep: 10, cuis: 20, saisons: ['printemps', 'ete', 'automne', 'hiver'],
    ing: [
      { n: 'Farine de blé T55', q: 250, u: 'g' }, { n: 'Œuf', q: 4, u: 'pièce' },
      { n: 'Lait demi-écrémé', q: 50, u: 'cl' }, { n: 'Beurre doux', q: 50, u: 'g' }, { n: 'Sel fin', q: 1, u: 'pincée' },
    ],
    etapes: ['Mélanger.', 'Cuire.'],
  },
  {
    id: 'puree-carottes', nom: 'Purée de carottes', cat: 'Plat', p: 4, prep: 10, cuis: 25, saisons: ['automne', 'hiver'],
    ing: [{ n: 'Carotte', q: 1, u: 'kg' }, { n: 'Beurre doux', q: 50, u: 'g' }, { n: 'Crème fraîche épaisse', q: 10, u: 'cl' }],
    etapes: ['Cuire.', 'Mixer.'],
  },
];
const MINI: Encyclopedie = { ingredients: ING, recettes: REC };

describe('normaliser', () => {
  it('retire accents, ligatures, ponctuation et pluriels simples', () => {
    expect(normaliser('Œufs')).toBe('oeuf');
    expect(normaliser('  Crème   FRAÎCHE ')).toBe('creme fraiche');
    expect(normaliser('Pommes de terre')).toBe('pomme de terre');
    expect(normaliser('Choux')).toBe('chou');
    expect(normaliser('Bas')).toBe('bas'); // mot court : pas de singularisation
  });
});

describe('rechercherIngredients', () => {
  it('classe préfixe > mot > flou', () => {
    const r = rechercherIngredients(ING, 'cre');
    expect(r[0].ingredient.n).toMatch(/^Crème/);
    const mot = rechercherIngredients(ING, 'fraiche');
    expect(mot[0].ingredient.n).toBe('Crème fraîche épaisse');
  });
  it('trouve via un synonyme et le signale', () => {
    const r = rechercherIngredients(ING, 'creme fleurette');
    expect(r[0].ingredient.n).toBe('Crème liquide entière 30 %');
    expect(r[0].via).toBe('crème fleurette');
  });
  it('tolère les fautes de frappe et les pluriels', () => {
    expect(rechercherIngredients(ING, 'carrotes')[0]?.ingredient.n).toBe('Carotte');
    expect(rechercherIngredients(ING, 'courgetes')[0]?.ingredient.n).toBe('Courgette');
    expect(rechercherIngredients(ING, 'oeufs')[0]?.ingredient.n).toBe('Œuf');
  });
  it('ignore une requête trop courte et ne renvoie rien d’absurde', () => {
    expect(rechercherIngredients(ING, 'c')).toEqual([]);
    expect(rechercherIngredients(ING, 'zzzzzz')).toEqual([]);
  });
  it('respecte la limite', () => {
    expect(rechercherIngredients(vrais.ingredients, 'fro', 3)).toHaveLength(3);
  });
});

describe('trouverIngredient', () => {
  it('résout nom canonique et synonyme exacts', () => {
    expect(trouverIngredient(ING, 'beurre')?.n).toBe('Beurre doux');
    expect(trouverIngredient(ING, 'OEUFS')?.n).toBe('Œuf');
    expect(trouverIngredient(ING, 'inconnu')).toBeUndefined();
  });
});

describe('saisonActuelle', () => {
  it('suit les saisons météorologiques', () => {
    expect(saisonActuelle(new Date(2026, 0, 15))).toBe('hiver');
    expect(saisonActuelle(new Date(2026, 2, 1))).toBe('printemps');
    expect(saisonActuelle(new Date(2026, 6, 14))).toBe('ete');
    expect(saisonActuelle(new Date(2026, 9, 31))).toBe('automne');
    expect(saisonActuelle(new Date(2026, 11, 19))).toBe('hiver');
  });
});

describe('convertir', () => {
  it('convertit dans une même dimension et refuse sinon', () => {
    expect(convertir(1.5, 'kg', 'g')).toBe(1500);
    expect(convertir(50, 'cl', 'L')).toBe(0.5);
    expect(convertir(2, 'pièces', 'pièce')).toBe(2);
    expect(convertir(1, 'kg', 'L')).toBeUndefined();
  });
});

describe('classerRecettes', () => {
  it('classe par part disponible et liste les manquants', () => {
    const stock = [
      { nom: 'farine', quantite: 1, unite: 'kg' },
      { nom: 'Oeufs', quantite: 12, unite: 'pièce' },
      { nom: 'Lait', quantite: 2, unite: 'L' },
      { nom: 'Beurre', quantite: 0.5, unite: 'kg' },
    ];
    const r = classerRecettes(MINI, stock);
    expect(r[0].recette.id).toBe('crepes');
    expect(r[0].pourcentage).toBe(100); // le sel est de fond de placard
    const puree = r.find((x) => x.recette.id === 'puree-carottes')!;
    expect(puree.manquants.map((m) => m.nom).sort()).toEqual(['Carotte', 'Crème fraîche épaisse']);
    expect(puree.pourcentage).toBe(33);
  });
  it('compte une quantité insuffisante comme non disponible', () => {
    const r = classerRecettes(MINI, [{ nom: 'Carotte', quantite: 300, unite: 'g' }], { categorie: 'Plat' });
    expect(r).toHaveLength(1);
    expect(r[0].insuffisants[0]).toMatchObject({ nom: 'Carotte', quantite: 1, enStock: 0.3 });
  });
  it('met les quantités à l’échelle des portions', () => {
    const r = classerRecettes(MINI, [{ nom: 'Carotte', quantite: 1, unite: 'kg' }], { categorie: 'Plat', portions: 2 });
    expect(r[0].disponibles.find((d) => d.nom === 'Carotte')).toMatchObject({ quantite: 0.5 });
  });
  it('filtre saison, catégorie et part minimale', () => {
    expect(classerRecettes(MINI, [], { saison: 'ete' }).map((x) => x.recette.id)).toEqual(['crepes']);
    expect(classerRecettes(MINI, [], { partMin: 0.5 })).toEqual([]);
  });
  it('ignore les lignes de stock vides ou nulles', () => {
    const r = classerRecettes(MINI, [{ nom: 'Carotte', quantite: 0, unite: 'kg' }, { nom: '', quantite: 3, unite: 'kg' }], { categorie: 'Plat' });
    expect(r[0].pourcentage).toBe(0);
  });
});

describe('données embarquées', () => {
  it('ingredients.json : taille, unicité, familles et allergènes connus', () => {
    const ALLERGENS = ['Gluten', 'Crustacés', 'Oeufs', 'Poissons', 'Arachides', 'Soja', 'Lait', 'Fruits à coque', 'Céleri', 'Moutarde', 'Sésame', 'Sulfites', 'Lupin', 'Mollusques'];
    const ings = vrais.ingredients;
    expect(ings.length).toBeGreaterThan(500);
    expect(ings.length).toBeLessThan(1500);
    expect(new Set(ings.map((i) => normaliser(i.n))).size).toBe(ings.length);
    for (const i of ings) {
      expect(FAMILLES[i.f], i.n).toBeDefined();
      for (const a of i.a ?? []) expect(ALLERGENS, `${i.n}: ${a}`).toContain(a);
      for (const m of i.m ?? []) expect(m >= 1 && m <= 12).toBe(true);
    }
  });
  it('recettes.json : chaque ingrédient existe dans ingredients.json', () => {
    const noms = new Set(vrais.ingredients.map((i) => i.n));
    expect(vrais.recettes.length).toBeGreaterThanOrEqual(150);
    expect(vrais.recettes.length).toBeLessThanOrEqual(250);
    for (const r of vrais.recettes) {
      expect(r.etapes.length, r.nom).toBeGreaterThan(0);
      for (const i of r.ing) expect(noms.has(i.n), `${r.nom}: ${i.n}`).toBe(true);
    }
  });
  it('recherche réelle : synonymes de cuisine', () => {
    expect(rechercherIngredients(vrais.ingredients, 'crème fleurette')[0].ingredient.n).toMatch(/Crème liquide/);
    expect(rechercherIngredients(vrais.ingredients, 'echalotte')[0].ingredient.n).toBe('Échalote');
  });
});

describe('chargement paresseux', () => {
  it('charge une seule fois et alimente suggererIngredients et recettesPossibles', async () => {
    const a = chargerEncyclopedie();
    expect(chargerEncyclopedie()).toBe(a);
    const e = await a;
    expect(e.ingredients.length).toBe(vrais.ingredients.length);
    expect((await suggererIngredients('poireau'))[0].ingredient.n).toBe('Poireau');
    const r = await recettesPossibles([{ nom: 'Poireau', quantite: 3, unite: 'kg' }, { nom: 'Pomme de terre', quantite: 5, unite: 'kg' }]);
    expect(r[0].part).toBeGreaterThan(0);
  });
});
