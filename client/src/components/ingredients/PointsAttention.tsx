import { TrendingUp, Truck, Euro, Package } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

export type VueRapide = 'tout' | 'hausse' | 'sansFournisseur' | 'sansPrix';

interface Props {
  total: number;
  nbCategories: number;
  nbFournisseurs: number;
  hausses: number;
  sansFournisseur: number;
  sansPrix: number;
  vue: VueRapide;
  onVue: (v: VueRapide) => void;
}

/**
 * Les questions qu'un cuisinier se pose en ouvrant ses ingrédients, une tuile chacune :
 * combien j'en ai, qu'est-ce qui a augmenté, qu'est-ce qui n'a pas de fournisseur, pas de prix.
 * Chaque tuile filtre la liste (un second appui revient à « tout »).
 */
export default function PointsAttention({ total, nbCategories, nbFournisseurs, hausses, sansFournisseur, sansPrix, vue, onVue }: Props) {
  const tuiles: { cle: VueRapide; icone: LucideIcon; valeur: number; titre: string; detail: string; ton: 'neutre' | 'rouge' | 'ambre' }[] = [
    {
      cle: 'tout', icone: Package, valeur: total, titre: total > 1 ? 'Ingrédients' : 'Ingrédient',
      detail: `${nbCategories} catégorie${nbCategories > 1 ? 's' : ''} · ${nbFournisseurs} fournisseur${nbFournisseurs > 1 ? 's' : ''}`,
      ton: 'neutre',
    },
    { cle: 'hausse', icone: TrendingUp, valeur: hausses, titre: 'En hausse', detail: 'plus de 10 % en 90 jours', ton: hausses > 0 ? 'rouge' : 'neutre' },
    { cle: 'sansFournisseur', icone: Truck, valeur: sansFournisseur, titre: 'Sans fournisseur', detail: 'à rattacher', ton: sansFournisseur > 0 ? 'ambre' : 'neutre' },
    { cle: 'sansPrix', icone: Euro, valeur: sansPrix, titre: 'Sans prix', detail: 'coût des recettes faussé', ton: sansPrix > 0 ? 'ambre' : 'neutre' },
  ];

  const couleurValeur = {
    neutre: 'text-[#111111] dark:text-white',
    rouge: 'text-red-600 dark:text-red-400',
    ambre: 'text-amber-600 dark:text-amber-400',
  };

  return (
    <div role="group" aria-label="Points d'attention" className="grid grid-cols-2 lg:grid-cols-4 gap-2 mb-4">
      {tuiles.map(({ cle, icone: Icone, valeur, titre, detail, ton }) => {
        const actif = vue === cle && cle !== 'tout';
        return (
          <button
            key={cle}
            type="button"
            onClick={() => onVue(vue === cle ? 'tout' : cle)}
            aria-pressed={cle === 'tout' ? vue === 'tout' : actif}
            className={`min-h-[64px] text-left rounded-2xl border px-3 py-2.5 flex items-center gap-3 transition-colors ${
              actif
                ? 'border-[#111111] dark:border-white bg-[#F5F5F5] dark:bg-[#171717]'
                : 'border-[#E5E7EB] dark:border-[#1A1A1A] bg-white dark:bg-[#0A0A0A] hover:bg-[#FAFAFA] dark:hover:bg-[#111111]'
            }`}
          >
            <Icone aria-hidden="true" className={`w-5 h-5 shrink-0 ${couleurValeur[ton]}`} />
            <span className="min-w-0">
              <span className="flex flex-wrap items-baseline gap-x-1.5">
                <span className={`text-xl font-bold font-satoshi tabular-nums leading-tight ${couleurValeur[ton]}`}>{valeur}</span>
                <span className="text-sm font-medium leading-tight text-[#111111] dark:text-white">{titre}</span>
              </span>
              <span className="hidden sm:block text-xs text-[#737373] dark:text-[#A3A3A3] mt-0.5">{detail}</span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
