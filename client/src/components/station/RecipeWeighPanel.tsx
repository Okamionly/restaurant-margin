/**
 * Pesée de recette « classique » (cible par ingrédient, coût théorique vs réel, sessions
 * sauvegardées pour le Rapport du jour). Déplacée À L'IDENTIQUE depuis l'onglet « Recette »
 * de WeighStation le 2026-12-19 : elle vit maintenant dans la Station Recettes.
 * Mêmes clés localStorage (historique + sessions) : la Station Inventaire continue de les
 * afficher dans Historique et Rapport.
 */
import { useState, useEffect, useMemo } from 'react';
import {
  BookOpen, ChefHat, Play, X, Scale, ChevronRight, Save, CheckCircle2, Minus, Plus, RotateCcw, Check,
} from 'lucide-react';
import { useToast } from '../../hooks/useToast';
import { useApiClient } from '../../hooks/useApiClient';
import type { StationScale } from '../../hooks/useStationScale';
import {
  type Ingredient, type HistoryEntry, type Recipe, type RecipeWeighEntry, type RecipeSession,
  getCategoryColor, formatEuros, convertWeight, loadHistory, saveHistory,
  loadTareProfiles, loadRecipeSessions, saveRecipeSessions,
  getAccuracyColor, getAccuracyClasses, getAccuracyIcon,
} from './peseeCommun';

interface RecipeWeighPanelProps {
  scale: StationScale;
  useSimulation: boolean;
  simWeight: number;
  setSimWeight: (fn: (w: number) => number) => void;
}

export default function RecipeWeighPanel({ scale, useSimulation, simWeight, setSimWeight }: RecipeWeighPanelProps) {
  const { showToast } = useToast();
  const { authHeaders } = useApiClient();
  const { reading } = scale;

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [selectedRecipe, setSelectedRecipe] = useState<Recipe | null>(null);
  const [recipeSession, setRecipeSession] = useState<RecipeSession | null>(null);
  const [activeRecipeIngIdx, setActiveRecipeIngIdx] = useState<number | null>(null);
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [tare, setTare] = useState(0);
  const [tareProfiles] = useState(loadTareProfiles);

  useEffect(() => {
    fetch('/api/recipes', { headers: authHeaders() })
      .then(r => r.ok ? r.json() : [])
      .then(list => setRecipes(Array.isArray(list) ? list : []))
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const currentWeight = useSimulation ? simWeight : (reading?.weight ?? 0);
  const netWeight = Math.max(0, currentWeight - tare);
  const isStable = useSimulation ? true : (reading?.stable ?? false);
  const netConverted = selected ? convertWeight(netWeight, selected.unit) : Math.round(netWeight * 1000);
  // Virgule décimale française sur le cadran (« 1,250 kg »).
  const weightForDisplay = `${netConverted}`.replace('.', ',');
  const unitForDisplay = selected?.unit ?? 'g';

  function handleTare() {
    setTare(currentWeight);
    showToast('Tare effectuee', 'success');
  }

  function handleTareFromProfile(profile: { name: string; weightGrams: number }) {
    setTare(profile.weightGrams / 1000);
    showToast(`Tare "${profile.name}" appliquée (${profile.weightGrams} g)`, 'success');
  }

  // ═══════════════════════════════════════════════════════════
  // RECIPE MODE FUNCTIONS
  // ═══════════════════════════════════════════════════════════

  function startRecipeSession(recipe: Recipe) {
    const entries: RecipeWeighEntry[] = recipe.ingredients.map(ri => ({
      ingredientId: ri.ingredientId,
      ingredientName: ri.ingredient.name,
      targetQty: ri.quantity,
      actualQty: null,
      unit: ri.ingredient.unit,
      pricePerUnit: ri.ingredient.pricePerUnit,
      status: 'pending',
    }));
    const session: RecipeSession = {
      recipeId: recipe.id,
      recipeName: recipe.name,
      entries,
      startedAt: new Date().toISOString(),
    };
    setRecipeSession(session);
    setActiveRecipeIngIdx(0);
    // Select the first pending ingredient on the scale
    const firstIng = recipe.ingredients[0]?.ingredient;
    if (firstIng) {
      setSelected({ id: firstIng.id, name: firstIng.name, unit: firstIng.unit, category: firstIng.category, pricePerUnit: firstIng.pricePerUnit });
    }
  }

  function confirmRecipeIngredient() {
    if (!recipeSession || activeRecipeIngIdx === null) return;
    const updated = { ...recipeSession };
    updated.entries = [...updated.entries];
    const netConv = selected ? convertWeight(netWeight, selected.unit) : 0;
    if (netConv <= 0) return;
    updated.entries[activeRecipeIngIdx] = {
      ...updated.entries[activeRecipeIngIdx],
      actualQty: netConv,
      status: 'weighed',
    };
    setRecipeSession(updated);

    // Also log to history
    const entry: HistoryEntry = {
      ingredientName: updated.entries[activeRecipeIngIdx].ingredientName,
      ingredientCategory: selected?.category || '',
      weight: netConv,
      unit: updated.entries[activeRecipeIngIdx].unit,
      timestamp: new Date().toISOString(),
      status: 'success',
      stockAction: 'remove',
      recipeId: updated.recipeId,
      recipeName: updated.recipeName,
    };
    // Historique commun aux deux stations : relu au moment d'écrire (la Station Inventaire
    // l'affiche dans son onglet Historique).
    saveHistory([entry, ...loadHistory()].slice(0, 200));

    // Move to next pending ingredient
    const nextIdx = updated.entries.findIndex((e, i) => i > activeRecipeIngIdx! && e.status === 'pending');
    if (nextIdx >= 0) {
      setActiveRecipeIngIdx(nextIdx);
      const nextIng = selectedRecipe?.ingredients[nextIdx]?.ingredient;
      if (nextIng) {
        setSelected({ id: nextIng.id, name: nextIng.name, unit: nextIng.unit, category: nextIng.category, pricePerUnit: nextIng.pricePerUnit });
      }
      setTare(0);
    } else {
      setActiveRecipeIngIdx(null);
    }
    showToast(`${updated.entries[activeRecipeIngIdx].ingredientName} pese !`, 'success');
  }

  function saveRecipeSession() {
    if (!recipeSession) return;
    saveRecipeSessions([recipeSession, ...loadRecipeSessions()].slice(0, 100));
    showToast('Pesee de recette sauvegardee !', 'success');
    setRecipeSession(null);
    setActiveRecipeIngIdx(null);
    setSelectedRecipe(null);
    setSelected(null);
  }

  const recipeWeighedCount = recipeSession?.entries.filter(e => e.status === 'weighed').length ?? 0;
  const recipeTotalCount = recipeSession?.entries.length ?? 0;
  const recipeProgress = recipeTotalCount > 0 ? (recipeWeighedCount / recipeTotalCount) * 100 : 0;

  // Recipe cost comparison
  const recipeTheoreticalCost = useMemo(() => {
    if (!recipeSession) return 0;
    return recipeSession.entries.reduce((sum, e) => {
      const u = e.unit.toLowerCase();
      let kgQty = e.targetQty;
      if (u === 'g') kgQty = e.targetQty / 1000;
      else if (u === 'cl') kgQty = e.targetQty / 100;
      else if (u === 'ml') kgQty = e.targetQty / 1000;
      return sum + kgQty * e.pricePerUnit;
    }, 0);
  }, [recipeSession]);

  const recipeActualCost = useMemo(() => {
    if (!recipeSession) return 0;
    return recipeSession.entries.reduce((sum, e) => {
      if (e.actualQty === null) return sum;
      const u = e.unit.toLowerCase();
      let kgQty = e.actualQty;
      if (u === 'g') kgQty = e.actualQty / 1000;
      else if (u === 'cl') kgQty = e.actualQty / 100;
      else if (u === 'ml') kgQty = e.actualQty / 1000;
      return sum + kgQty * e.pricePerUnit;
    }, 0);
  }, [recipeSession]);

  return (
      <div className="flex-1 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">

        {/* LEFT: Recipe selector / ingredient list */}
        <div className="lg:w-96 xl:w-[28rem] bg-white dark:bg-black/40 border-b lg:border-b-0 lg:border-r border-mono-900 dark:border-mono-200/60 flex flex-col overflow-hidden shrink-0">

          {!recipeSession ? (
            <>
              {/* Recipe selector */}
              <div className="p-4 border-b border-mono-900 dark:border-mono-200/60">
                <p className="text-sm font-semibold text-mono-100 dark:text-white mb-2 flex items-center gap-2">
                  <BookOpen className="w-4 h-4 text-teal-400" />
                  Sélectionner une recette
                </p>
                <select
                  value={selectedRecipe?.id || ''}
                  onChange={e => {
                    const r = recipes.find(r => r.id === Number(e.target.value));
                    setSelectedRecipe(r || null);
                  }}
                  className="w-full px-3 py-3 min-h-[48px] bg-mono-1000 dark:bg-mono-50/80 rounded-xl text-mono-100 dark:text-white text-sm border border-mono-900 dark:border-mono-200/50 focus:outline-none focus:ring-2 focus:ring-teal-500/60"
                >
                  <option value="">-- Choisir une recette --</option>
                  {recipes.map(r => (
                    <option key={r.id} value={r.id}>{r.name} ({r.ingredients?.length || 0} ingrédients)</option>
                  ))}
                </select>
              </div>

              {/* Selected recipe preview */}
              {selectedRecipe && selectedRecipe.ingredients && (
                <div className="flex-1 overflow-y-auto">
                  <div className="p-4 border-b border-mono-900 dark:border-mono-200/60">
                    <h3 className="text-lg font-bold text-mono-100 dark:text-white">{selectedRecipe.name}</h3>
                    <div className="flex items-center gap-3 mt-1">
                      <span className="text-xs text-[#9CA3AF] dark:text-mono-500">{selectedRecipe.category}</span>
                      <span className="text-xs text-teal-400">{selectedRecipe.ingredients.length} ingrédients</span>
                      <span className="text-xs text-emerald-400">{formatEuros(selectedRecipe.sellingPrice ?? 0)}</span>
                    </div>
                  </div>
                  <div className="p-3 space-y-1">
                    {selectedRecipe.ingredients.map((ri, idx) => (
                      <div key={ri.id || idx} className="flex items-center justify-between px-3 py-2.5 rounded-xl bg-mono-1000/40 dark:bg-mono-50/40 border border-mono-900 dark:border-mono-200/30">
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-mono-100 dark:text-white truncate">{ri.ingredient.name}</p>
                          <span className={`text-[10px] px-1.5 py-0.5 rounded border ${getCategoryColor(ri.ingredient.category)}`}>
                            {ri.ingredient.category}
                          </span>
                        </div>
                        <span className="text-sm font-bold text-teal-400 tabular-nums">
                          {ri.quantity} {ri.ingredient.unit}
                        </span>
                      </div>
                    ))}
                  </div>
                  <div className="p-4">
                    <button
                      onClick={() => startRecipeSession(selectedRecipe)}
                      className="w-full flex items-center justify-center gap-2 px-6 py-4 min-h-[56px] bg-teal-600 hover:bg-teal-500 text-white rounded-2xl font-bold text-lg transition-all active:scale-95 shadow-lg shadow-teal-900/30"
                    >
                      <Play className="w-6 h-6" />
                      Commencer la pesee
                    </button>
                  </div>
                </div>
              )}

              {!selectedRecipe && (
                <div className="flex-1 flex flex-col items-center justify-center py-12 text-[#9CA3AF] dark:text-mono-500">
                  <ChefHat className="w-12 h-12 mb-3" />
                  <p className="text-sm">Choisissez une recette pour commencer</p>
                </div>
              )}
            </>
          ) : (
            <>
              {/* Active recipe session */}
              <div className="p-4 border-b border-mono-900 dark:border-mono-200/60 bg-teal-900/10">
                <div className="flex items-center justify-between mb-2">
                  <div>
                    <p className="text-xs text-teal-400 uppercase tracking-wider font-medium">Pesee en cours</p>
                    <h3 className="text-lg font-bold text-mono-100 dark:text-white">{recipeSession.recipeName}</h3>
                  </div>
                  <button
                    onClick={() => { setRecipeSession(null); setActiveRecipeIngIdx(null); setSelected(null); }}
                    className="p-2 hover:bg-red-900/20 rounded-lg text-red-400 transition-all"
                    title="Annuler"
                  >
                    <X className="w-5 h-5" />
                  </button>
                </div>

                {/* Progress bar */}
                <div className="mb-2">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-[#6B7280] dark:text-mono-700">{recipeWeighedCount}/{recipeTotalCount} ingrédients peses</span>
                    <span className="text-teal-400 font-medium">{Math.round(recipeProgress)}%</span>
                  </div>
                  <div className="h-2.5 bg-mono-950 dark:bg-[#171717] rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-teal-600 to-emerald-500 rounded-full transition-all duration-500"
                      style={{ width: `${recipeProgress}%` }}
                    />
                  </div>
                </div>

                {/* Cost comparison */}
                <div className="grid grid-cols-2 gap-2 mt-3">
                  <div className="px-3 py-2 bg-mono-1000 dark:bg-mono-50/80 rounded-lg border border-mono-900 dark:border-mono-200/50">
                    <p className="text-[10px] text-[#9CA3AF] dark:text-mono-500 uppercase">Coût théorique</p>
                    <p className="text-sm font-bold text-mono-100 dark:text-white">{formatEuros(recipeTheoreticalCost)}</p>
                  </div>
                  <div className={`px-3 py-2 rounded-lg border ${
                    recipeActualCost > recipeTheoreticalCost * 1.05 ? 'bg-red-900/20 border-red-500/30' :
                    recipeActualCost < recipeTheoreticalCost * 0.95 ? 'bg-emerald-900/20 border-emerald-500/30' :
                    'bg-mono-1000 dark:bg-mono-50/80 border-mono-900 dark:border-mono-200/50'
                  }`}>
                    <p className="text-[10px] text-[#9CA3AF] dark:text-mono-500 uppercase">Coût réel</p>
                    <p className={`text-sm font-bold ${
                      recipeActualCost > recipeTheoreticalCost * 1.05 ? 'text-red-400' :
                      recipeActualCost < recipeTheoreticalCost * 0.95 ? 'text-emerald-400' :
                      'text-mono-100 dark:text-white'
                    }`}>{formatEuros(recipeActualCost)}</p>
                  </div>
                </div>
              </div>

              {/* Ingredient list with status */}
              <div className="flex-1 overflow-y-auto p-2 space-y-1">
                {recipeSession.entries.map((entry, idx) => {
                  const isActive = activeRecipeIngIdx === idx;
                  const isWeighed = entry.status === 'weighed';
                  const accuracy = isWeighed && entry.actualQty !== null ? getAccuracyColor(entry.targetQty, entry.actualQty) : null;
                  const AccIcon = accuracy ? getAccuracyIcon(accuracy) : null;
                  return (
                    <button
                      key={idx}
                      onClick={() => {
                        if (!isWeighed) {
                          setActiveRecipeIngIdx(idx);
                          const ing = selectedRecipe?.ingredients[idx]?.ingredient;
                          if (ing) {
                            setSelected({ id: ing.id, name: ing.name, unit: ing.unit, category: ing.category, pricePerUnit: ing.pricePerUnit });
                          }
                          setTare(0);
                        }
                      }}
                      className={`w-full flex items-center gap-3 px-3 py-3 min-h-[52px] rounded-xl text-left transition-all ${
                        isActive ? 'bg-teal-600/20 border-2 border-teal-500/50 shadow-lg shadow-teal-900/20' :
                        isWeighed ? `border ${getAccuracyClasses(accuracy!)}` :
                        'bg-mono-1000/40 dark:bg-mono-50/40 border border-mono-900 dark:border-mono-200/30 hover:bg-mono-950 dark:hover:bg-[#171717]'
                      }`}
                    >
                      {/* Status icon */}
                      <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                        isActive ? 'bg-teal-600 text-white' :
                        isWeighed && AccIcon ? 'bg-transparent' :
                        'bg-mono-950 dark:bg-[#171717] text-[#9CA3AF] dark:text-mono-500'
                      }`}>
                        {isActive ? <Scale className="w-4 h-4" /> :
                         isWeighed && AccIcon ? <AccIcon className="w-5 h-5" /> :
                         <span className="text-xs font-bold">{idx + 1}</span>}
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className={`text-sm font-medium truncate ${isActive ? 'text-mono-100 dark:text-white' : isWeighed ? '' : 'text-[#6B7280] dark:text-mono-700'}`}>
                          {entry.ingredientName}
                        </p>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[10px] text-[#9CA3AF] dark:text-mono-500">Cible : {entry.targetQty} {entry.unit}</span>
                          {isWeighed && entry.actualQty !== null && (
                            <span className={`text-[10px] font-bold ${accuracy === 'green' ? 'text-emerald-400' : accuracy === 'amber' ? 'text-amber-400' : 'text-red-400'}`}>
                              Pese : {entry.actualQty.toFixed(2)} {entry.unit}
                            </span>
                          )}
                        </div>
                      </div>

                      {isActive && <ChevronRight className="w-4 h-4 text-teal-400 shrink-0" />}
                    </button>
                  );
                })}
              </div>

              {/* Save session button */}
              <div className="p-3 border-t border-mono-900 dark:border-mono-200/60">
                <button
                  onClick={saveRecipeSession}
                  disabled={recipeWeighedCount === 0}
                  className="w-full flex items-center justify-center gap-2 px-4 py-3 min-h-[48px] bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white rounded-xl font-medium text-sm transition-all active:scale-95"
                >
                  <Save className="w-4 h-4" />
                  Sauvegarder la pesee ({recipeWeighedCount}/{recipeTotalCount})
                </button>
              </div>
            </>
          )}
        </div>

        {/* CENTER: Scale display for recipe mode */}
        <div className="flex-1 flex flex-col items-center justify-center gap-4 px-4 py-6">
          {recipeSession && activeRecipeIngIdx !== null ? (
            <>
              <div className="text-center">
                <p className="text-[10px] text-teal-400 uppercase tracking-[0.2em]">Ingrédient à peser</p>
                <p className="text-2xl font-bold text-mono-100 dark:text-white mt-1">{recipeSession.entries[activeRecipeIngIdx].ingredientName}</p>
                <p className="text-lg text-teal-400 font-medium mt-1">
                  Cible : {recipeSession.entries[activeRecipeIngIdx].targetQty} {recipeSession.entries[activeRecipeIngIdx].unit}
                </p>
              </div>

              {/* Scale display */}
              <div
                className="relative w-full max-w-md aspect-[2/1] rounded-2xl flex flex-col items-center justify-center transition-all duration-500"
                style={{
                  background: 'linear-gradient(135deg, #0a0e17 0%, #111827 50%, #0a0e17 100%)',
                  border: `2px solid ${netWeight > 0 && isStable ? '#10b981' : netWeight > 0 ? '#3b82f6' : '#1e293b'}`,
                }}
              >
                <div className="absolute inset-0 rounded-2xl opacity-[0.03] pointer-events-none"
                  style={{ backgroundImage: 'repeating-linear-gradient(0deg, transparent, transparent 2px, rgba(255,255,255,0.1) 2px, rgba(255,255,255,0.1) 4px)' }}
                />
                <div className="relative z-10 flex items-baseline gap-2">
                  <span className={`font-black tabular-nums tracking-tight transition-all duration-300 text-5xl sm:text-6xl ${
                    netWeight > 0 && isStable ? 'text-emerald-400' : netWeight > 0 ? 'text-teal-300' : 'text-[#6B7280]'
                  }`}>
                    {netWeight <= 0 ? '0' : weightForDisplay}
                  </span>
                  <span className="font-bold text-xl text-[#9CA3AF] dark:text-mono-500">{unitForDisplay}</span>
                </div>
                {tare > 0 && <p className="relative z-10 text-xs text-amber-400/70 mt-1">Tare : {(tare * 1000).toFixed(0)} g</p>}
              </div>

              {/* Accuracy indicator for current ingredient */}
              {netConverted > 0 && (() => {
                const target = recipeSession.entries[activeRecipeIngIdx].targetQty;
                const color = getAccuracyColor(target, netConverted);
                const AccuracyIcon = getAccuracyIcon(color);
                const diffPct = target > 0 ? Math.round(Math.abs(netConverted - target) / target * 100) : 0;
                return (
                  <div className={`flex items-center gap-2 px-4 py-2 rounded-xl border ${getAccuracyClasses(color)}`}>
                    <AccuracyIcon className="w-5 h-5" />
                    <span className="text-sm font-medium">
                      {color === 'green' ? 'Quantité correcte' :
                       color === 'amber' ? `Écart de ${diffPct}% — acceptable` :
                       `Écart de ${diffPct}% — trop important`}
                    </span>
                  </div>
                );
              })()}

              {/* Simulation controls in recipe mode */}
              {useSimulation && (
                <div className="flex items-center gap-4 bg-mono-1000 dark:bg-mono-50/60 px-5 py-3 rounded-2xl border border-amber-600/30">
                  <p className="text-amber-400 font-medium uppercase tracking-wider text-xs">Sim</p>
                  <button onClick={() => setSimWeight(w => Math.max(0, +(w - 0.05).toFixed(3)))} className="w-12 h-12 rounded-xl bg-mono-950 dark:bg-[#171717] hover:bg-mono-900 dark:hover:bg-[#222] flex items-center justify-center active:scale-90 transition-all">
                    <Minus className="w-5 h-5" />
                  </button>
                  <span className="text-mono-100 dark:text-white font-mono w-24 text-lg text-center tabular-nums">{simWeight.toFixed(3)} kg</span>
                  <button onClick={() => setSimWeight(w => +(w + 0.05).toFixed(3))} className="w-12 h-12 rounded-xl bg-mono-950 dark:bg-[#171717] hover:bg-mono-900 dark:hover:bg-[#222] flex items-center justify-center active:scale-90 transition-all">
                    <Plus className="w-5 h-5" />
                  </button>
                </div>
              )}

              {/* Tare profile quick select */}
              <div className="flex flex-wrap items-center gap-1.5">
                {tareProfiles.slice(0, 4).map(tp => (
                  <button
                    key={tp.id}
                    onClick={() => handleTareFromProfile(tp)}
                    className="px-3 py-2 min-h-[40px] rounded-lg text-xs font-medium bg-purple-900/20 text-purple-300 border border-purple-500/30 hover:bg-purple-900/40 transition-all active:scale-95"
                  >
                    {tp.name} ({tp.weightGrams}g)
                  </button>
                ))}
              </div>

              {/* Action buttons */}
              <div className="flex items-center gap-3">
                <button
                  onClick={handleTare}
                  disabled={currentWeight <= 0}
                  className="flex items-center gap-2 px-6 py-4 min-h-[56px] bg-mono-1000 dark:bg-mono-50 hover:bg-mono-950 dark:hover:bg-[#171717] disabled:opacity-30 rounded-2xl font-semibold text-mono-100 dark:text-white transition-all active:scale-95 border border-mono-900 dark:border-mono-200/50"
                >
                  <RotateCcw className="w-5 h-5" /> Tare
                </button>
                <button
                  onClick={confirmRecipeIngredient}
                  disabled={netConverted <= 0}
                  className="flex items-center gap-2 px-10 py-4 min-h-[56px] bg-teal-600 hover:bg-teal-500 disabled:opacity-30 rounded-2xl font-bold text-white text-lg transition-all active:scale-95 shadow-lg shadow-teal-900/30"
                >
                  <Check className="w-6 h-6" /> Confirmer
                </button>
              </div>
            </>
          ) : recipeSession ? (
            <div className="text-center">
              <CheckCircle2 className="w-16 h-16 text-emerald-400 mx-auto mb-4" />
              <h3 className="text-2xl font-bold text-mono-100 dark:text-white mb-2">Pesee terminée !</h3>
              <p className="text-[#6B7280] dark:text-mono-700 mb-4">
                {recipeWeighedCount}/{recipeTotalCount} ingredients peses
              </p>
              <div className="flex items-center justify-center gap-4 mb-6">
                <div className="px-4 py-3 bg-mono-1000 dark:bg-mono-50/80 rounded-xl border border-mono-900 dark:border-mono-200/50">
                  <p className="text-[10px] text-[#9CA3AF] dark:text-mono-500">Théorique</p>
                  <p className="text-lg font-bold text-mono-100 dark:text-white">{formatEuros(recipeTheoreticalCost)}</p>
                </div>
                <span className="text-[#9CA3AF] dark:text-mono-500">&rarr;</span>
                <div className={`px-4 py-3 rounded-xl border ${
                  recipeActualCost > recipeTheoreticalCost * 1.05 ? 'bg-red-900/20 border-red-500/30' : 'bg-emerald-900/20 border-emerald-500/30'
                }`}>
                  <p className="text-[10px] text-[#9CA3AF] dark:text-mono-500">Réel</p>
                  <p className={`text-lg font-bold ${recipeActualCost > recipeTheoreticalCost * 1.05 ? 'text-red-400' : 'text-emerald-400'}`}>
                    {formatEuros(recipeActualCost)}
                  </p>
                </div>
              </div>
              <button
                onClick={saveRecipeSession}
                className="px-8 py-4 min-h-[56px] bg-emerald-600 hover:bg-emerald-500 text-white rounded-2xl font-bold text-lg transition-all active:scale-95"
              >
                <Save className="w-5 h-5 inline mr-2" />
                Sauvegarder
              </button>
            </div>
          ) : (
            <div className="text-center text-[#6B7280] dark:text-mono-700">
              <BookOpen className="w-16 h-16 mx-auto mb-4 opacity-30" />
              <p className="text-lg">Sélectionnez une recette dans le panneau de gauche</p>
            </div>
          )}
        </div>
      </div>
  );
}
