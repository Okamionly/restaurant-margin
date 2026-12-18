// Assistant IA « cuisinier en plein service » (19/12/2026).
import { describe, it, expect } from 'vitest';
import {
  momentCuisine, raccourcisDuMoment, lireSuggestion, texteParle, RACCOURCIS,
} from '../client/src/utils/cuisineIA';
import { extraireSuggestions, MAX_SUGGESTIONS } from '../api-lib/utils/chatSuggestions';

const a = (h: number, m = 0) => new Date(2026, 11, 19, h, m);

describe('momentCuisine', () => {
  it('suit les créneaux d’une cuisine française', () => {
    expect(momentCuisine(a(8))).toBe('mise_en_place');
    expect(momentCuisine(a(12, 15))).toBe('service');
    expect(momentCuisine(a(14, 29))).toBe('service');
    expect(momentCuisine(a(14, 30))).toBe('apres_service');
    expect(momentCuisine(a(18))).toBe('mise_en_place');
    expect(momentCuisine(a(20, 45))).toBe('service');
    expect(momentCuisine(a(23, 30))).toBe('apres_service');
    expect(momentCuisine(a(3))).toBe('hors_service');
  });
});

describe('raccourcisDuMoment', () => {
  it('met les vraies alertes en tête et garde 6 boutons', () => {
    const r = raccourcisDuMoment('mise_en_place', { lowStockCount: 3, lowMarginRecipes: 2 });
    expect(r).toHaveLength(6);
    expect(r[0].libelle).toBe('3 produits en rupture');
    expect(r[1].libelle).toBe('2 plats à faible marge');
  });
  it('en plein service, pas d’analyse de marge qui détourne du coup de feu', () => {
    const r = raccourcisDuMoment('service', { lowStockCount: 0, lowMarginRecipes: 5 });
    expect(r.some((x) => /faible marge/.test(x.libelle))).toBe(false);
    expect(r[0]).toEqual(RACCOURCIS.service[0]);
  });
  it('sans contexte chargé, n’invente aucune alerte', () => {
    expect(raccourcisDuMoment('apres_service', null)).toEqual(RACCOURCIS.apres_service);
  });
});

describe('lireSuggestion', () => {
  it('« … » final = phrase à compléter', () => {
    expect(lireSuggestion('Remplace la crème par …')).toEqual({ phrase: 'Remplace la crème par ', mode: 'completer' });
    expect(lireSuggestion('Remplace la crème par...')).toEqual({ phrase: 'Remplace la crème par ', mode: 'completer' });
    expect(lireSuggestion('Crée la fiche technique')).toEqual({ phrase: 'Crée la fiche technique', mode: 'envoyer' });
  });
});

describe('texteParle', () => {
  it('retire symboles et tableaux, dit les euros et les virgules', () => {
    const t = texteParle('## Coût\n**Food cost** : 30 %\n\n| Plat | Coût |\n|---|---|\n| Risotto | 3,20 € |\n\n> Allergène : lait');
    expect(t).not.toMatch(/[#*|>]/);
    expect(t).not.toMatch(/Risotto/);
    expect(t).toMatch(/Food cost : 30 %/);
    expect(t).toMatch(/Attention : Allergène : lait/);
    expect(texteParle('Prix 12,50 €')).toBe('Prix 12 virgule 50 euros');
  });
  it('coupe proprement à la fin d’une phrase', () => {
    const long = 'Phrase un assez longue pour remplir. '.repeat(40);
    const t = texteParle(long, 200);
    expect(t.length).toBeLessThanOrEqual(200);
    expect(t.endsWith('.')).toBe(true);
  });
});

describe('extraireSuggestions (serveur)', () => {
  it('retire le bloc du texte et rend les boutons', () => {
    const r = extraireSuggestions('Food cost : **30 %**.\n\n```suggestions\n["Crée la fiche technique", "Baisse le grammage à 160 g", "Remplace la crème par …"]\n```');
    expect(r.texte).toBe('Food cost : **30 %**.');
    expect(r.suggestions).toEqual(['Crée la fiche technique', 'Baisse le grammage à 160 g', 'Remplace la crème par …']);
  });
  it('accepte une liste à puces, dédoublonne et plafonne', () => {
    const r = extraireSuggestions('Ok\n```suggestions\n- Un\n- un\n- Deux\n- Trois\n- Quatre\n- Cinq\n```');
    expect(r.suggestions).toEqual(['Un', 'Deux', 'Trois', 'Quatre']);
    expect(r.suggestions.length).toBe(MAX_SUGGESTIONS);
  });
  it('un bloc non fermé (réponse coupée) ne s’affiche jamais', () => {
    const r = extraireSuggestions('Réponse.\n```suggestions\n["Crée');
    expect(r.texte).toBe('Réponse.');
    expect(r.suggestions).toEqual([]);
  });
  it('sans bloc, le texte est intact', () => {
    expect(extraireSuggestions('Juste une réponse.')).toEqual({ texte: 'Juste une réponse.', suggestions: [] });
  });
});
