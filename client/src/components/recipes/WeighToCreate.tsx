/**
 * « Créer en pesant » : le cuisinier pèse librement, choisit ou annonce le produit (« beurre »),
 * le poids s'ajoute à la fiche. Coût de la ligne, coût total, coût par portion, marge et coefficient
 * sont recalculés en direct (formule identique au serveur, voir utils/weighingSession.ts).
 * À la fin, enregistrement comme nouvelle recette via POST /api/recipes (createRecipe).
 *
 * Sans balance : saisie au pavé numérique, même flux.
 */
import { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { X, Scale, Search, Plus, Trash2, RotateCcw, Save, Loader2, Check, Volume2 } from 'lucide-react';
import { useScale } from '../../hooks/useScale';
import { fetchIngredients, createRecipe } from '../../services/api';
import type { Ingredient, Recipe } from '../../types';
import { RECIPE_CATEGORIES } from '../../types';
import { formatCurrency } from '../../utils/currency';
import {
  unitKind, amountToQuantity, lineCost, computeTotals, mergeLines, normalizeSpeech, findIngredientByVoice,
  matchVoiceCommand, parseDecimalFr, formatAmount, spokenAmount,
} from '../../utils/weighingSession';
import {
  useLiveWeight, useSpeech, useWakeLock, useFullscreenOverlay, NumPad, ScaleChip, MicButton, VoiceToggle,
  BTN_GHOST, BTN_CTA, BTN_SUCCESS, type ScaleApi,
} from './GuidedWeighing';

interface WeighToCreateProps {
  onClose: () => void;
  /** Appelé après l'enregistrement réussi de la recette. */
  onSaved?: (recipe: Recipe) => void;
  /** Ingrédients déjà chargés par la page (sinon chargés ici). */
  ingredients?: Ingredient[];
  /** Balance déjà connectée par la page (évite une seconde connexion Bluetooth). */
  scale?: ScaleApi;
}

interface Line {
  key: number;
  ingredient: Ingredient;
  amount: number; // grammes (masse/volume) ou nombre (comptage)
}

const INPUT = 'w-full min-h-[56px] px-4 rounded-xl bg-[#F5F5F5] dark:bg-[#262626] border border-[#E5E7EB] dark:border-[#262626] text-[#111111] dark:text-white text-base focus:outline-none focus:ring-2 focus:ring-teal-600';

function fr(n: number, d = 1): string {
  return n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: d });
}

function marginColor(pct: number): string {
  if (pct >= 70) return 'text-emerald-600 dark:text-emerald-400';
  if (pct >= 60) return 'text-amber-600 dark:text-amber-400';
  return 'text-red-600 dark:text-red-400';
}

export default function WeighToCreate({ onClose, onSaved, ingredients: provided, scale: externalScale }: WeighToCreateProps) {
  const ownScale = useScale();
  const scale = externalScale ?? ownScale;
  const live = useLiveWeight(scale);
  const speech = useSpeech();
  useWakeLock();
  // Échap passe par la même confirmation que la croix (requestClose, défini plus bas, appelé plus tard).
  useFullscreenOverlay(() => requestClose());

  const [catalog, setCatalog] = useState<Ingredient[]>(provided ?? []);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  useEffect(() => {
    if (provided && provided.length > 0) { setCatalog(provided); return; }
    let alive = true;
    fetchIngredients()
      .then((list) => { if (alive) setCatalog(list); })
      .catch(() => { if (alive) setCatalogError('Impossible de charger les produits.'); });
    return () => { alive = false; };
  }, [provided]);

  const [name, setName] = useState('');
  const [category, setCategory] = useState(RECIPE_CATEGORIES[1] ?? 'Plat');
  const [priceStr, setPriceStr] = useState('');
  const [portionsStr, setPortionsStr] = useState('1');
  const [lines, setLines] = useState<Line[]>([]);
  const [selected, setSelected] = useState<Ingredient | null>(null);
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const keyRef = useRef(1);

  const kind = selected ? unitKind(selected.unit) : 'mass';
  const usesNumPad = kind === 'count' || !live.connected;
  const amount = kind === 'count' ? live.manualValue : live.net;
  const sellingPrice = Math.max(0, parseDecimalFr(priceStr) || 0);
  const portions = Math.max(1, Math.round(parseDecimalFr(portionsStr) || 1));

  const results = useMemo(() => {
    const q = normalizeSpeech(query);
    if (!q) return catalog.slice(0, 8);
    return catalog
      .filter((i) => normalizeSpeech(i.name).includes(q))
      .sort((a, b) => Number(normalizeSpeech(b.name).startsWith(q)) - Number(normalizeSpeech(a.name).startsWith(q)) || a.name.length - b.name.length)
      .slice(0, 8);
  }, [catalog, query]);

  const costOf = (ing: Ingredient, amt: number) =>
    lineCost({ quantity: amountToQuantity(amt, ing.unit), unit: ing.unit, pricePerUnit: ing.pricePerUnit });

  const pendingCost = selected && amount > 0 ? costOf(selected, amount) : 0;

  // Totaux en direct : lignes ajoutées + pesée en cours (le prix bouge pendant qu'on verse).
  const totals = useMemo(() => {
    const all = lines.map((l) => ({ quantity: amountToQuantity(l.amount, l.ingredient.unit), unit: l.ingredient.unit, pricePerUnit: l.ingredient.pricePerUnit }));
    if (selected && amount > 0) all.push({ quantity: amountToQuantity(amount, selected.unit), unit: selected.unit, pricePerUnit: selected.pricePerUnit });
    return computeTotals(all, sellingPrice, portions);
  }, [lines, selected, amount, sellingPrice, portions]);

  const choose = useCallback((ing: Ingredient) => {
    setSelected(ing);
    setQuery('');
    if (unitKind(ing.unit) === 'count') live.setManualStr('');
    speech.speak(ing.name);
  }, [live, speech]);

  const addLine = useCallback(() => {
    if (!selected) { setFlash('Choisissez d’abord un produit.'); return; }
    if (!(amount > 0)) { setFlash('Pesez ou saisissez une quantité.'); return; }
    const k = unitKind(selected.unit);
    setLines((prev) => [...prev, { key: keyRef.current++, ingredient: selected, amount }]);
    speech.speak(`${selected.name}, ${spokenAmount(amount, k, selected.unit)}, ajouté`);
    setFlash(`${selected.name} : ${formatAmount(amount, k, selected.unit)} ajouté`);
    setSelected(null);
    live.tare(); // tare automatique : le produit suivant se pèse dans le même récipient
  }, [selected, amount, speech, live]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), 2500);
    return () => clearTimeout(id);
  }, [flash]);

  // Interprète vocal : commande d'abord, sinon nom de produit.
  speech.setHandler((t: string) => {
    const cmd = matchVoiceCommand(t);
    if (cmd === 'next') return addLine();
    if (cmd === 'tare') return live.tare();
    if (cmd === 'repeat') {
      if (selected) speech.speak(`${selected.name}, ${spokenAmount(Math.max(amount, 0), kind, selected.unit)}`);
      return;
    }
    if (cmd === 'skip') { setSelected(null); return; }
    if (cmd) return;
    const found = findIngredientByVoice(t, catalog);
    if (found) choose(found);
    else setFlash(`Produit non trouvé : « ${t} »`);
  });

  const updateLineAmount = (key: number, str: string) => {
    const v = parseDecimalFr(str);
    setLines((prev) => prev.map((l) => (l.key === key ? { ...l, amount: Number.isFinite(v) && v >= 0 ? v : 0 } : l)));
  };

  const canSave = name.trim().length > 0 && lines.some((l) => l.amount > 0) && !saving;

  const save = async () => {
    if (!canSave) return;
    setSaving(true);
    setSaveError(null);
    try {
      const merged = mergeLines(lines.map((l) => ({ ingredientId: l.ingredient.id, quantity: amountToQuantity(l.amount, l.ingredient.unit) })));
      const recipe = await createRecipe({
        name: name.trim(),
        category,
        sellingPrice,
        nbPortions: portions,
        description: 'Fiche créée en pesant.',
        ingredients: merged.map((m) => ({ ingredientId: m.ingredientId, quantity: m.quantity, wastePercent: 0 })),
      });
      speech.speak('Recette enregistrée.');
      onSaved?.(recipe);
      onClose();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : 'Enregistrement impossible.');
    } finally {
      setSaving(false);
    }
  };

  const requestClose = () => {
    if (lines.length > 0 && !window.confirm('Quitter sans enregistrer ? Les pesées seront perdues.')) return;
    onClose();
  };

  return (
    <div className="fixed inset-0 z-[120] bg-white dark:bg-black text-[#111111] dark:text-white flex flex-col font-general-sans" role="dialog" aria-modal="true" aria-label="Créer une recette en pesant">
      <header className="flex items-center gap-2 px-3 sm:px-5 py-2 border-b border-[#E5E7EB] dark:border-[#1A1A1A]">
        <button type="button" onClick={requestClose} aria-label="Fermer" className="min-h-[56px] min-w-[56px] rounded-xl flex items-center justify-center hover:bg-[#F5F5F5] dark:hover:bg-[#171717]">
          <X aria-hidden="true" className="w-6 h-6" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[#737373] dark:text-[#A3A3A3] flex items-center gap-1"><Scale aria-hidden="true" className="w-3.5 h-3.5" /> Créer en pesant</div>
          <div className="font-satoshi font-bold truncate">{name.trim() || 'Nouvelle recette'}</div>
        </div>
        <VoiceToggle speech={speech} />
        <MicButton speech={speech} />
        <ScaleChip scale={scale} />
      </header>

      {(speech.micError || scale.error || catalogError || flash || (speech.listening && speech.heard)) && (
        <div className="px-3 sm:px-5 pt-2 text-sm space-y-0.5" aria-live="polite">
          {speech.micError && <p className="text-red-600 dark:text-red-400">{speech.micError}</p>}
          {scale.error && <p className="text-red-600 dark:text-red-400">{scale.error}</p>}
          {catalogError && <p className="text-red-600 dark:text-red-400">{catalogError}</p>}
          {flash && <p className="text-[#111111] dark:text-white font-medium">{flash}</p>}
          {speech.listening && speech.heard && !speech.micError && <p className="text-[#737373] dark:text-[#A3A3A3]">Entendu : « {speech.heard} »</p>}
        </div>
      )}

      <main className="flex-1 overflow-y-auto grid lg:grid-cols-[1fr_420px] gap-4 p-3 sm:p-5">
        {/* ── Pesée ── */}
        <section className="flex flex-col gap-3 min-w-0">
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-4 sm:p-5">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="text-sm text-[#737373] dark:text-[#A3A3A3]">{selected ? 'Produit' : 'Choisissez ou annoncez un produit'}</div>
                <div className="font-satoshi font-bold text-3xl sm:text-4xl truncate">{selected?.name ?? '—'}</div>
                {selected && (
                  <div className="text-sm text-[#737373] dark:text-[#A3A3A3] tabular-nums">
                    {formatCurrency(selected.pricePerUnit)} / {['g', 'mg'].includes(selected.unit.toLowerCase()) ? 'kg' : ['cl', 'ml', 'dl'].includes(selected.unit.toLowerCase()) ? 'L' : selected.unit}
                    {kind === 'volume' && ' · pesé à 1 g par mL'}
                  </div>
                )}
              </div>
              {live.connected && kind !== 'count' && (
                <span className={`text-xs mt-1 shrink-0 ${live.stable ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#A3A3A3]'}`}>{live.stable ? 'Stable' : 'Mesure…'}</span>
              )}
            </div>
            <div className="mt-3 flex items-end justify-between gap-3 flex-wrap">
              <div className="text-6xl sm:text-7xl font-satoshi font-bold tabular-nums leading-none" aria-live="polite">
                {formatAmount(Math.max(amount, 0), kind, selected?.unit ?? 'g')}
              </div>
              <div className="text-right">
                <div className="text-xs text-[#737373] dark:text-[#A3A3A3]">Coût de la ligne</div>
                <div className="text-3xl font-bold tabular-nums">{formatCurrency(pendingCost)}</div>
              </div>
            </div>
          </div>

          {usesNumPad && (
            <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-3 space-y-2">
              <div className="text-sm text-[#737373] dark:text-[#A3A3A3]">{kind === 'count' && selected ? `Nombre de ${selected.unit}` : 'Poids en grammes (sans balance)'}</div>
              <NumPad value={live.manualStr} onChange={live.setManualStr} />
            </div>
          )}

          <div className="grid grid-cols-2 gap-3">
            <button type="button" onClick={live.tare} className={BTN_GHOST}><RotateCcw aria-hidden="true" className="w-5 h-5" /> {live.connected ? 'Tare' : 'Effacer'}</button>
            <button type="button" onClick={addLine} disabled={!selected || !(amount > 0)} className={BTN_SUCCESS}><Plus aria-hidden="true" className="w-5 h-5" /> Ajouter à la fiche</button>
          </div>

          <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-3 space-y-2">
            <label className="relative block">
              <span className="sr-only">Rechercher un produit</span>
              <Search aria-hidden="true" className="w-5 h-5 absolute left-4 top-1/2 -translate-y-1/2 text-[#A3A3A3]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                onKeyDown={(e) => { if (e.key === 'Enter' && results[0]) choose(results[0]); }}
                placeholder={speech.sttSupported ? 'Rechercher ou dire « beurre »' : 'Rechercher un produit'}
                className={`${INPUT} pl-12`}
              />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {results.map((ing) => (
                <button
                  key={ing.id}
                  type="button"
                  onClick={() => choose(ing)}
                  className={`min-h-[56px] px-4 rounded-xl text-left border transition-colors flex items-center justify-between gap-2 ${selected?.id === ing.id
                    ? 'border-teal-600 bg-teal-50 dark:bg-teal-950/30'
                    : 'border-[#E5E7EB] dark:border-[#262626] hover:bg-[#F5F5F5] dark:hover:bg-[#171717]'}`}
                >
                  <span className="truncate font-medium">{ing.name}</span>
                  <span className="text-xs text-[#737373] dark:text-[#A3A3A3] shrink-0">{ing.unit}</span>
                </button>
              ))}
              {results.length === 0 && (
                <p className="text-sm text-[#737373] dark:text-[#A3A3A3] px-1 py-2">
                  {catalog.length === 0 ? 'Aucun produit : ajoutez vos ingrédients dans la page Ingrédients.' : 'Aucun produit ne correspond.'}
                </p>
              )}
            </div>
          </div>
        </section>

        {/* ── Fiche ── */}
        <section className="flex flex-col gap-3 min-w-0">
          <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-3 space-y-2">
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Nom de la recette" aria-label="Nom de la recette" className={INPUT} />
            <div className="grid grid-cols-3 gap-2">
              <select value={category} onChange={(e) => setCategory(e.target.value)} aria-label="Catégorie" className={INPUT}>
                {RECIPE_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <label className="relative">
                <span className="sr-only">Prix de vente</span>
                <input value={priceStr} onChange={(e) => setPriceStr(e.target.value)} inputMode="decimal" placeholder="Prix de vente" className={INPUT} />
              </label>
              <label className="relative">
                <span className="sr-only">Portions</span>
                <input value={portionsStr} onChange={(e) => setPortionsStr(e.target.value)} inputMode="numeric" placeholder="Portions" className={`${INPUT} pr-14`} />
                <span className="absolute right-3 top-1/2 -translate-y-1/2 text-xs text-[#737373] dark:text-[#A3A3A3] pointer-events-none">port.</span>
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {[
              { l: 'Coût total', v: formatCurrency(totals.foodCost) },
              { l: 'Coût par portion', v: formatCurrency(totals.costPerPortion) },
              { l: 'Marge', v: sellingPrice > 0 ? `${fr(totals.marginPercent)} %` : '—', c: sellingPrice > 0 ? marginColor(totals.marginPercent) : '' },
              { l: 'Coefficient', v: sellingPrice > 0 && totals.coefficient > 0 ? `× ${fr(totals.coefficient, 2)}` : '—' },
            ].map((k) => (
              <div key={k.l} className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-3">
                <div className="text-xs text-[#737373] dark:text-[#A3A3A3]">{k.l}</div>
                <div className={`text-2xl font-bold tabular-nums ${k.c || ''}`}>{k.v}</div>
              </div>
            ))}
          </div>
          {sellingPrice > 0 && (
            <p className="text-xs text-[#737373] dark:text-[#A3A3A3] -mt-1">Coût matière {fr(totals.foodCostPercent)} % du prix de vente · main-d’œuvre non comptée (temps non saisis).</p>
          )}

          <ul className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] divide-y divide-[#E5E7EB] dark:divide-[#1A1A1A]">
            {lines.map((l) => {
              const k = unitKind(l.ingredient.unit);
              return (
                <li key={l.key} className="flex items-center gap-2 px-3 py-2">
                  <span className="flex-1 min-w-0 truncate font-medium">{l.ingredient.name}</span>
                  <label className="relative w-28 shrink-0">
                    <span className="sr-only">Quantité de {l.ingredient.name}</span>
                    <input
                      defaultValue={fr(l.amount, 2)}
                      onBlur={(e) => updateLineAmount(l.key, e.target.value)}
                      inputMode="decimal"
                      className="w-full min-h-[48px] pl-2 pr-9 rounded-lg bg-[#F5F5F5] dark:bg-[#262626] border border-[#E5E7EB] dark:border-[#262626] text-right tabular-nums"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-[#737373] pointer-events-none">{k === 'count' ? l.ingredient.unit.slice(0, 4) : 'g'}</span>
                  </label>
                  <span className="w-20 text-right tabular-nums text-sm shrink-0">{formatCurrency(costOf(l.ingredient, l.amount))}</span>
                  <button type="button" onClick={() => setLines((prev) => prev.filter((x) => x.key !== l.key))} aria-label={`Retirer ${l.ingredient.name}`} className="min-h-[48px] min-w-[48px] rounded-lg flex items-center justify-center text-[#737373] hover:text-red-600 hover:bg-[#F5F5F5] dark:hover:bg-[#171717]">
                    <Trash2 aria-hidden="true" className="w-5 h-5" />
                  </button>
                </li>
              );
            })}
            {selected && amount > 0 && (
              <li className="flex items-center gap-2 px-3 py-2 text-[#737373] dark:text-[#A3A3A3] italic">
                <span className="flex-1 min-w-0 truncate">{selected.name} (en cours)</span>
                <span className="tabular-nums text-sm">{formatAmount(amount, kind, selected.unit)}</span>
                <span className="w-20 text-right tabular-nums text-sm">{formatCurrency(pendingCost)}</span>
                <span className="w-[48px]" />
              </li>
            )}
            {lines.length === 0 && !(selected && amount > 0) && (
              <li className="px-4 py-6 text-center text-sm text-[#737373] dark:text-[#A3A3A3]">
                Choisissez un produit, pesez, puis « Ajouter à la fiche »{speech.sttSupported ? ' (ou dites « suivant »)' : ''}.
              </li>
            )}
          </ul>

          {saveError && <p className="text-sm text-red-600 dark:text-red-400">{saveError}</p>}
          <div className="grid grid-cols-[auto_1fr] gap-3 mt-auto">
            <button type="button" onClick={() => speech.speak(`Coût total ${formatCurrency(totals.foodCost)}, ${formatCurrency(totals.costPerPortion)} par portion`)} aria-label="Annoncer le coût" className={`${BTN_GHOST} w-16`}>
              <Volume2 aria-hidden="true" className="w-5 h-5" />
            </button>
            <button type="button" onClick={save} disabled={!canSave} className={`${BTN_CTA} text-lg`}>
              {saving ? <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin" /> : lines.length > 0 && name.trim() ? <Save aria-hidden="true" className="w-5 h-5" /> : <Check aria-hidden="true" className="w-5 h-5" />}
              {saving ? 'Enregistrement…' : 'Enregistrer la recette'}
            </button>
          </div>
          {!name.trim() && lines.length > 0 && <p className="text-xs text-[#737373] dark:text-[#A3A3A3] -mt-1">Donnez un nom à la recette pour l’enregistrer.</p>}
        </section>
      </main>
    </div>
  );
}
