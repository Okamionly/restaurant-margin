/**
 * Suggestions de relance du chat IA (19/12/2026).
 *
 * Le modèle termine sa réponse par un bloc :
 *   ```suggestions
 *   ["Créer la fiche technique", "Remplacer le beurre par …"]
 *   ```
 * On le retire du texte affiché et on renvoie au plus 4 boutons propres.
 * Une suggestion qui finit par « … » est un gabarit : l'écran la met dans le
 * champ pour que le cuisinier la complète, au lieu de l'envoyer telle quelle.
 */

export const MAX_SUGGESTIONS = 4;
const MAX_LONGUEUR = 60;

const BLOC = /```suggestions\s*\n?([\s\S]*?)```/g;

export interface TexteEtSuggestions {
  texte: string;
  suggestions: string[];
}

function nettoyer(s: unknown): string | null {
  if (typeof s !== 'string') return null;
  const v = s.replace(/\s+/g, ' ').replace(/^[-*•\d.)\s]+/, '').trim();
  if (v.length < 2 || v.length > MAX_LONGUEUR) return null;
  return v;
}

export function extraireSuggestions(brut: string): TexteEtSuggestions {
  const suggestions: string[] = [];
  const vu = new Set<string>();

  const ajouter = (s: unknown) => {
    const v = nettoyer(s);
    if (!v) return;
    const cle = v.toLowerCase();
    if (vu.has(cle) || suggestions.length >= MAX_SUGGESTIONS) return;
    vu.add(cle);
    suggestions.push(v);
  };

  for (const m of (brut || '').matchAll(BLOC)) {
    const contenu = m[1].trim();
    try {
      const parse = JSON.parse(contenu);
      if (Array.isArray(parse)) parse.forEach(ajouter);
    } catch {
      // Le modèle a écrit une liste au lieu du JSON : une suggestion par ligne.
      contenu.split('\n').forEach(ajouter);
    }
  }

  // Un bloc non fermé (réponse coupée) ne doit jamais s'afficher en brut.
  const texte = (brut || '')
    .replace(BLOC, '')
    .replace(/```suggestions[\s\S]*$/, '')
    .trim();

  return { texte, suggestions };
}
