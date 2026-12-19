import { useCallback, useEffect, useMemo, useState } from 'react';
import { ChefHat, Clock, Leaf, Loader2, AlertTriangle, ChevronDown, ChevronUp, FilePlus2, RotateCcw, Check } from 'lucide-react';
import { useTranslation } from '../hooks/useTranslation';
import {
  chargerEncyclopedie,
  classerRecettes,
  saisonActuelle,
  CATEGORIES_RECETTE,
  SAISONS,
  type ArticleStock,
  type CategorieRecette,
  type Encyclopedie,
  type LigneRecette,
  type RecetteEncyclo,
  type RecettePossible,
  type Saison,
} from '../utils/encyclopedie';

/**
 * Brouillon de fiche technique transmis à `onCreerFiche`, aligné sur le type `Recipe`
 * (types/index.ts). Les ingrédients sont donnés par NOM (ceux de l'encyclopédie) : c'est au
 * parent de les relier aux ingrédients de l'utilisateur (id, prix) avant d'enregistrer.
 */
export interface BrouillonFiche {
  name: string;
  /** Une valeur de RECIPE_CATEGORIES ('Entrée', 'Plat', 'Dessert', 'Accompagnement') */
  category: string;
  nbPortions: number;
  prepTimeMinutes: number;
  cookTimeMinutes: number;
  /** Étapes numérotées, une par ligne */
  description: string;
  /** Quantités déjà mises à l'échelle de `nbPortions` */
  ingredients: LigneRecette[];
  /** Recette d'origine de l'encyclopédie */
  source: RecetteEncyclo;
}

export interface RecettesPossiblesProps {
  /** Stock courant. Les noms sont rapprochés de l'encyclopédie (accents, pluriels et synonymes tolérés). */
  stock: ArticleStock[];
  /** Appelé au clic sur « Créer la fiche ». Sans ce callback, le bouton n'est pas affiché. */
  onCreerFiche?: (brouillon: BrouillonFiche) => void;
  /** Portions voulues pour toutes les recettes ; par défaut, celles de chaque recette. */
  portions?: number;
  /** Filtre catégorie au montage. Défaut : 'toutes'. */
  categorieInitiale?: CategorieRecette | 'toutes';
  /** Filtre saison au montage : 'actuelle' (défaut, calculée à la date du jour), une saison, ou 'toutes'. */
  saisonInitiale?: Saison | 'actuelle' | 'toutes';
  /** Ne montrer que les recettes dont la part disponible atteint ce seuil (0 à 1). Défaut : 0. */
  partMin?: number;
  /** Nombre de recettes affichées avant « Voir plus ». Défaut : 12. */
  limite?: number;
  className?: string;
}

const CATEGORIE_FICHE: Record<CategorieRecette, string> = {
  'Entrée': 'Entrée',
  Plat: 'Plat',
  Dessert: 'Dessert',
  'Sauce & base': 'Accompagnement',
};

function fmtQte(l: LigneRecette): string {
  const q = Number.isInteger(l.quantite) ? String(l.quantite) : String(l.quantite).replace('.', ',');
  return `${q} ${l.unite}`;
}

function couleurPart(p: number): string {
  if (p >= 0.999) return 'bg-emerald-500';
  if (p >= 0.6) return 'bg-teal-600';
  if (p >= 0.3) return 'bg-amber-500';
  return 'bg-[#D4D4D4] dark:bg-[#404040]';
}

/**
 * Panneau « Ce que je peux cuisiner avec mon stock » : recettes classiques de l'encyclopédie
 * classées par part d'ingrédients disponibles, avec les manquants et un filtre catégorie/saison.
 * L'encyclopédie est chargée à la demande (import dynamique) au montage du panneau.
 */
export default function RecettesPossibles({
  stock,
  onCreerFiche,
  portions,
  categorieInitiale = 'toutes',
  saisonInitiale = 'actuelle',
  partMin = 0,
  limite = 12,
  className = '',
}: RecettesPossiblesProps) {
  const { t } = useTranslation();
  const [encyclo, setEncyclo] = useState<Encyclopedie | null>(null);
  const [erreur, setErreur] = useState(false);
  const [categorie, setCategorie] = useState<CategorieRecette | 'toutes'>(categorieInitiale);
  const [saison, setSaison] = useState<Saison | 'toutes'>(
    saisonInitiale === 'actuelle' ? saisonActuelle() : saisonInitiale,
  );
  const [affichees, setAffichees] = useState(limite);
  const [ouverte, setOuverte] = useState<string | null>(null);

  const charger = useCallback(() => {
    setErreur(false);
    chargerEncyclopedie()
      .then(setEncyclo)
      .catch(() => setErreur(true));
  }, []);

  useEffect(() => {
    charger();
  }, [charger]);

  useEffect(() => {
    setAffichees(limite);
  }, [categorie, saison, limite]);

  const classees: RecettePossible[] = useMemo(() => {
    if (!encyclo) return [];
    return classerRecettes(encyclo, stock, {
      categorie: categorie === 'toutes' ? undefined : categorie,
      saison: saison === 'toutes' ? undefined : saison,
      portions,
      partMin,
    });
  }, [encyclo, stock, categorie, saison, portions, partMin]);

  const creer = (r: RecettePossible) => {
    if (!onCreerFiche) return;
    const rec = r.recette;
    onCreerFiche({
      name: rec.nom,
      category: CATEGORIE_FICHE[rec.cat],
      nbPortions: portions && portions > 0 ? portions : rec.p,
      prepTimeMinutes: rec.prep,
      cookTimeMinutes: rec.cuis,
      description: rec.etapes.map((e, i) => `${i + 1}. ${e}`).join('\n'),
      ingredients: [...r.disponibles, ...r.insuffisants, ...r.manquants].map(({ nom, quantite, unite }) => ({ nom, quantite, unite })),
      source: rec,
    });
  };

  const puce = (actif: boolean) =>
    `px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
      actif
        ? 'bg-[#111111] text-white dark:bg-white dark:text-[#111111]'
        : 'bg-[#F5F5F5] text-[#525252] hover:bg-[#E5E5E5] dark:bg-[#171717] dark:text-[#A3A3A3] dark:hover:bg-[#262626]'
    }`;

  return (
    <section
      className={`bg-white dark:bg-[#0A0A0A]/50 border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-2xl p-4 sm:p-5 ${className}`}
      aria-labelledby="recettes-possibles-titre"
    >
      <header className="flex items-start gap-3 mb-4">
        <div className="p-2 rounded-xl bg-teal-50 dark:bg-teal-900/30">
          <ChefHat className="w-5 h-5 text-teal-600 dark:text-teal-400" />
        </div>
        <div className="min-w-0">
          <h2 id="recettes-possibles-titre" className="font-satoshi text-base sm:text-lg font-bold text-[#111111] dark:text-white">
            {t('recettesPossibles.titre')}
          </h2>
          <p className="text-xs text-[#737373] dark:text-[#A3A3A3]">{t('recettesPossibles.sousTitre')}</p>
        </div>
      </header>

      {/* Filtres */}
      <div className="flex flex-col gap-2 mb-4">
        <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Catégorie">
          <button type="button" className={puce(categorie === 'toutes')} onClick={() => setCategorie('toutes')}>
            {t('recettesPossibles.toutes')}
          </button>
          {CATEGORIES_RECETTE.map((c) => (
            <button key={c} type="button" className={puce(categorie === c)} onClick={() => setCategorie(c)}>
              {c}
            </button>
          ))}
        </div>
        <div className="flex gap-1.5 overflow-x-auto pb-1" role="group" aria-label="Saison">
          <button type="button" className={puce(saison === 'toutes')} onClick={() => setSaison('toutes')}>
            {t('recettesPossibles.toutesSaisons')}
          </button>
          {(Object.keys(SAISONS) as Saison[]).map((s) => (
            <button key={s} type="button" className={puce(saison === s)} onClick={() => setSaison(s)}>
              {s === saisonActuelle() && <Leaf className="inline w-3 h-3 mr-1 -mt-0.5" />}
              {SAISONS[s]}
            </button>
          ))}
        </div>
      </div>

      {/* États */}
      {erreur && (
        <div className="flex items-center gap-3 p-4 rounded-xl border border-red-200 bg-red-50 text-red-700 dark:border-red-900/50 dark:bg-red-950/30 dark:text-red-300 text-sm">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span className="flex-1">{t('recettesPossibles.erreur')}</span>
          <button type="button" onClick={charger} className="inline-flex items-center gap-1 font-medium hover:underline">
            <RotateCcw className="w-3.5 h-3.5" />
            {t('recettesPossibles.reessayer')}
          </button>
        </div>
      )}
      {!encyclo && !erreur && (
        <div className="flex items-center justify-center gap-2 py-10 text-sm text-[#737373] dark:text-[#A3A3A3]">
          <Loader2 className="w-4 h-4 animate-spin" />
          {t('recettesPossibles.chargement')}
        </div>
      )}
      {encyclo && stock.length === 0 && (
        <p className="mb-3 text-xs text-[#737373] dark:text-[#A3A3A3]">{t('recettesPossibles.stockVide')}</p>
      )}
      {encyclo && classees.length === 0 && (
        <p className="py-8 text-center text-sm text-[#737373] dark:text-[#A3A3A3]">{t('recettesPossibles.aucune')}</p>
      )}

      {/* Liste */}
      {encyclo && classees.length > 0 && (
        <ul className="space-y-2">
          {classees.slice(0, affichees).map((r) => {
            const rec = r.recette;
            const deplie = ouverte === rec.id;
            const nbPortions = portions && portions > 0 ? portions : rec.p;
            return (
              <li key={rec.id} className="rounded-xl border border-[#E5E7EB] dark:border-[#1A1A1A] bg-white dark:bg-[#0A0A0A]">
                <div className="p-3">
                  <div className="flex items-start gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="text-sm font-semibold text-[#111111] dark:text-white">{rec.nom}</p>
                      <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[#737373] dark:text-[#A3A3A3]">
                        <span>{rec.cat}</span>
                        <span>· {nbPortions} {t('recettesPossibles.portions')}</span>
                        <span className="inline-flex items-center gap-0.5">
                          · <Clock className="w-3 h-3" /> {rec.prep + rec.cuis} min
                        </span>
                      </p>
                    </div>
                    <div className="text-right flex-shrink-0">
                      <p className="text-sm font-bold tabular-nums text-[#111111] dark:text-white">{r.pourcentage} %</p>
                      <p className="text-[10px] text-[#737373] dark:text-[#A3A3A3]">{t('recettesPossibles.disponible')}</p>
                    </div>
                  </div>

                  <div className="mt-2 h-1.5 rounded-full bg-[#F5F5F5] dark:bg-[#171717] overflow-hidden" aria-hidden="true">
                    <div className={`h-full rounded-full ${couleurPart(r.part)}`} style={{ width: `${Math.max(r.pourcentage, 2)}%` }} />
                  </div>

                  {r.manquants.length === 0 && r.insuffisants.length === 0 ? (
                    <p className="mt-2 inline-flex items-center gap-1 text-xs text-emerald-700 dark:text-emerald-400">
                      <Check className="w-3.5 h-3.5" />
                      {t('recettesPossibles.complet')}
                    </p>
                  ) : (
                    <div className="mt-2 space-y-1 text-xs">
                      {r.manquants.length > 0 && (
                        <p className="text-[#525252] dark:text-[#A3A3A3]">
                          <span className="font-medium text-[#111111] dark:text-white">{t('recettesPossibles.manquants')} : </span>
                          {r.manquants.map((m) => `${m.nom} (${fmtQte(m)})`).join(', ')}
                        </p>
                      )}
                      {r.insuffisants.length > 0 && (
                        <p className="text-amber-700 dark:text-amber-400">
                          <span className="font-medium">{t('recettesPossibles.insuffisants')} : </span>
                          {r.insuffisants.map((m) => `${m.nom} (${fmtQte({ ...m, quantite: m.enStock ?? 0 })} / ${fmtQte(m)})`).join(', ')}
                        </p>
                      )}
                    </div>
                  )}

                  <div className="mt-3 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => setOuverte(deplie ? null : rec.id)}
                      aria-expanded={deplie}
                      className="inline-flex items-center gap-1 text-xs font-medium text-[#525252] hover:text-[#111111] dark:text-[#A3A3A3] dark:hover:text-white transition-colors"
                    >
                      {deplie ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                      {t('recettesPossibles.etapes')}
                    </button>
                    {onCreerFiche && (
                      <button
                        type="button"
                        onClick={() => creer(r)}
                        className="ml-auto inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-teal-600 hover:bg-teal-500 text-white text-xs font-semibold transition-colors"
                      >
                        <FilePlus2 className="w-3.5 h-3.5" />
                        {t('recettesPossibles.creerFiche')}
                      </button>
                    )}
                  </div>

                  {deplie && (
                    <div className="mt-3 pt-3 border-t border-[#E5E7EB] dark:border-[#1A1A1A] grid gap-3 sm:grid-cols-2">
                      <ul className="space-y-0.5 text-xs text-[#525252] dark:text-[#A3A3A3]">
                        {[...r.disponibles, ...r.insuffisants, ...r.manquants].map((l) => (
                          <li key={l.nom} className="flex justify-between gap-2">
                            <span className={r.manquants.includes(l) ? 'text-[#A3A3A3] dark:text-[#525252] line-through' : ''}>{l.nom}</span>
                            <span className="tabular-nums whitespace-nowrap">{fmtQte(l)}</span>
                          </li>
                        ))}
                      </ul>
                      <ol className="list-decimal pl-4 space-y-1 text-xs text-[#525252] dark:text-[#A3A3A3]">
                        {rec.etapes.map((e, i) => (
                          <li key={i}>{e}</li>
                        ))}
                      </ol>
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {encyclo && classees.length > affichees && (
        <button
          type="button"
          onClick={() => setAffichees((n) => n + limite)}
          className="mt-3 w-full py-2 rounded-xl text-xs font-medium border border-[#E5E7EB] dark:border-[#1A1A1A] text-[#525252] hover:bg-[#F5F5F5] dark:text-[#A3A3A3] dark:hover:bg-[#171717] transition-colors"
        >
          {t('recettesPossibles.voirPlus')} ({classees.length - affichees})
        </button>
      )}

      <p className="mt-4 text-[10px] text-[#A3A3A3] dark:text-[#525252]">{t('recettesPossibles.source')}</p>
    </section>
  );
}
