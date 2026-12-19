import { lazy, Suspense, useCallback, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ChefHat, ChevronDown, ChevronUp, Loader2 } from 'lucide-react';
import { fetchInventory, fetchIngredients, createRecipe } from '../services/api';
import { useToast } from '../hooks/useToast';
import { normaliser, type ArticleStock } from '../utils/encyclopedie';
import { quantityToGrams, amountToQuantity, unitKind } from '../utils/weighingSession';
import type { BrouillonFiche } from './RecettesPossibles';

// Le panneau et l'encyclopédie ne sont téléchargés qu'à l'ouverture de la section.
const RecettesPossibles = lazy(() => import('./RecettesPossibles'));

/**
 * Section repliable « Idées avec mon stock » de la page Recettes (déplacée de l'Inventaire le
 * 19/12/2026 : l'inventaire ne garde que l'inventaire). Rien n'est chargé tant qu'elle est fermée :
 * à la première ouverture, l'inventaire est lu pour construire le stock, puis les recettes de
 * l'encyclopédie sont classées par part d'ingrédients disponibles.
 */
export default function IdeesAvecMonStock() {
  const { showToast } = useToast();
  const navigateTo = useNavigate();
  const [ouvert, setOuvert] = useState(false);
  const [stock, setStock] = useState<ArticleStock[] | null>(null);
  const [chargement, setChargement] = useState(false);
  const [erreur, setErreur] = useState(false);

  const chargerStock = useCallback(async () => {
    setChargement(true);
    setErreur(false);
    try {
      const items = await fetchInventory();
      setStock(
        items
          .filter((i) => i.ingredient && i.currentStock > 0)
          .map((i) => ({ nom: i.ingredient.name, quantite: i.currentStock, unite: i.unit || i.ingredient.unit })),
      );
    } catch {
      setErreur(true);
    } finally {
      setChargement(false);
    }
  }, []);

  function basculer() {
    const suivant = !ouvert;
    setOuvert(suivant);
    if (suivant && stock === null && !chargement) chargerStock();
  }

  // Logique de création de fiche reprise telle quelle de l'Inventaire.
  const creerFicheDepuisEncyclo = useCallback(async (b: BrouillonFiche) => {
    try {
      const ings = await fetchIngredients();
      const parNom = new Map(ings.map((g) => [normaliser(g.name), g]));
      const lignes: { ingredientId: number; quantity: number; wastePercent: number }[] = [];
      const manquants: string[] = [];
      for (const l of b.ingredients) {
        const g = parNom.get(normaliser(l.nom));
        if (!g) { manquants.push(l.nom); continue; }
        const grammes = quantityToGrams(l.quantite, l.unite);
        const compte = unitKind(g.unit) === 'count';
        let q: number | null = null;
        if (grammes != null && !compte) q = amountToQuantity(grammes, g.unit);
        else if (grammes == null && compte) q = l.quantite;
        if (q == null || !(q > 0)) { manquants.push(l.nom); continue; }
        lignes.push({ ingredientId: g.id, quantity: q, wastePercent: 0 });
      }
      const note = manquants.length ? `\n\nIngrédients à ajouter à la fiche : ${manquants.join(', ')}` : '';
      const r = await createRecipe({
        name: b.name, category: b.category, sellingPrice: 0, nbPortions: b.nbPortions,
        description: b.description + note, prepTimeMinutes: b.prepTimeMinutes, cookTimeMinutes: b.cookTimeMinutes,
        ingredients: lignes,
      });
      showToast(manquants.length
        ? `Fiche créée — ${manquants.length} ingrédient(s) à compléter, prix de vente à saisir`
        : 'Fiche créée — prix de vente à saisir', 'success');
      if (r?.id) navigateTo(`/recipes/${r.id}`);
    } catch {
      showToast('Impossible de créer la fiche', 'error');
    }
  }, [navigateTo, showToast]);

  return (
    <section
      aria-label="Idées avec mon stock"
      className="mb-4 sm:mb-6 bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 overflow-hidden"
    >
      <button
        type="button"
        onClick={basculer}
        aria-expanded={ouvert}
        className="w-full flex items-center gap-3 px-4 py-3 min-h-[56px] text-left hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors"
      >
        <span className="w-10 h-10 shrink-0 rounded-xl bg-teal-50 dark:bg-teal-900/30 flex items-center justify-center">
          <ChefHat aria-hidden="true" className="w-5 h-5 text-teal-600 dark:text-teal-400" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold text-mono-100 dark:text-white">Idées avec mon stock</span>
          <span className="block text-xs text-[#737373] dark:text-mono-700">
            Les recettes classiques que je peux cuisiner avec ce que j'ai en inventaire
          </span>
        </span>
        {ouvert
          ? <ChevronUp aria-hidden="true" className="w-5 h-5 shrink-0 text-[#737373] dark:text-mono-700" />
          : <ChevronDown aria-hidden="true" className="w-5 h-5 shrink-0 text-[#737373] dark:text-mono-700" />}
      </button>

      {ouvert && (
        <div className="border-t border-mono-900 dark:border-mono-200 p-3 sm:p-4">
          {chargement ? (
            <div className="flex items-center justify-center gap-2 py-8 text-sm text-[#737373] dark:text-mono-700">
              <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-teal-600" /> Lecture de l'inventaire…
            </div>
          ) : erreur ? (
            <div className="flex flex-col items-center gap-3 py-6 text-sm text-center">
              <p className="text-red-600 dark:text-red-400">Impossible de lire l'inventaire.</p>
              <button
                type="button"
                onClick={chargerStock}
                className="px-4 min-h-[44px] rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-medium"
              >
                Réessayer
              </button>
            </div>
          ) : stock !== null && (
            <Suspense
              fallback={(
                <div className="flex items-center justify-center py-8">
                  <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin text-teal-600" />
                </div>
              )}
            >
              <RecettesPossibles stock={stock} onCreerFiche={creerFicheDepuisEncyclo} />
            </Suspense>
          )}
        </div>
      )}
    </section>
  );
}
