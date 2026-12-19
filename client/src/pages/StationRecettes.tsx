/**
 * Station Recettes (/station-recettes) — 2026-12-19.
 *
 * Demande du cuisinier : « les recettes balance ne font pas partie de l'inventaire ».
 * Toute la pesée de recettes est regroupée ici, à part de la Station Inventaire (/station) :
 *  - Pesée guidée : choisir une recette → GuidedWeighing (un ingrédient après l'autre) ;
 *  - Pesée & coûts : l'ancien onglet « Recette » de la Station Balance, à l'identique ;
 *  - Créer en pesant : WeighToCreate (nouvelle fiche technique en pesant).
 * La balance est celle de StationsShell (useStationScale) : aucun ré-appairage en passant
 * d'une station à l'autre.
 */
import { useState, useEffect, useMemo, Suspense } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowLeft, ChefHat, Bluetooth, BluetoothOff, Wifi, Maximize, Minimize, AlertTriangle, RefreshCw,
  Play, Search, Scale, PlusCircle, Calculator, Loader2, Users,
} from 'lucide-react';
import { lazyRetry } from '../utils/lazyRetry';
import { useToast } from '../hooks/useToast';
import { useStationScale } from '../hooks/useStationScale';
import { fetchRecipes } from '../services/api';
import type { Recipe } from '../types';
import StationSwitch from '../components/station/StationSwitch';
import RecipeWeighPanel from '../components/station/RecipeWeighPanel';

const GuidedWeighing = lazyRetry(() => import('../components/recipes/GuidedWeighing'));
const WeighToCreate = lazyRetry(() => import('../components/recipes/WeighToCreate'));

type Mode = 'guidee' | 'couts' | 'creer';

const MODES: { id: Mode; label: string; court: string; icon: typeof Scale }[] = [
  { id: 'guidee', label: 'Pesée guidée', court: 'Guidée', icon: Play },
  { id: 'couts', label: 'Pesée & coûts', court: 'Coûts', icon: Calculator },
  { id: 'creer', label: 'Créer en pesant', court: 'Créer', icon: PlusCircle },
];

const BTN_BAR = 'flex items-center justify-center gap-2 min-h-[56px] rounded-xl font-semibold text-sm transition-all active:scale-95';

export default function StationRecettes() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const scale = useStationScale();
  const { status, error, deviceName, kioskMode, setKioskMode, connect, disconnect } = scale;

  const [mode, setMode] = useState<Mode>('guidee');
  const [useSimulation, setUseSimulation] = useState(false);
  const [simWeight, setSimWeight] = useState(0);

  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [guided, setGuided] = useState<Recipe | null>(null);
  const [creating, setCreating] = useState(false);

  function loadRecipes() {
    setLoading(true);
    setLoadError(false);
    fetchRecipes()
      .then(list => setRecipes(Array.isArray(list) ? list : []))
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }
  useEffect(loadRecipes, []);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = q ? recipes.filter(r => r.name.toLowerCase().includes(q) || (r.category || '').toLowerCase().includes(q)) : recipes;
    return [...list].sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [recipes, search]);

  const statusLabel = status === 'connected' ? 'Connectée'
    : status === 'connecting' ? 'Connexion...'
    : status === 'reconnecting' ? 'Reconnexion...'
    : status === 'error' ? 'Erreur'
    : status === 'unsupported' ? 'Non prise en charge'
    : 'Déconnectée';
  const statusDot = status === 'connected' ? 'bg-emerald-400 shadow-[0_0_8px_rgba(52,211,153,0.6)]'
    : status === 'connecting' || status === 'reconnecting' ? 'bg-teal-400 animate-pulse'
    : status === 'error' || status === 'unsupported' ? 'bg-red-400'
    : 'bg-[#D4D4D4] dark:bg-[#404040]';

  return (
    <div className={`min-h-screen lg:h-screen bg-white dark:bg-black text-[#111111] dark:text-white flex flex-col select-none lg:overflow-hidden ${kioskMode ? 'kiosk-mode' : ''}`}>

      {/* ===== TOP BAR (même gabarit que la Station Inventaire) ===== */}
      <header className={`flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 bg-white dark:bg-black border-b border-[#E5E7EB] dark:border-[#1A1A1A] ${kioskMode ? 'py-1.5' : 'py-2 sm:py-3'}`}>
        <div className="flex items-center gap-2 sm:gap-3">
          {!kioskMode && (
            <button
              onClick={() => navigate('/')}
              className="flex items-center gap-2 px-4 py-2.5 min-h-[48px] bg-[#F5F5F5] dark:bg-[#171717] hover:bg-[#E5E7EB] dark:hover:bg-[#262626] rounded-xl text-[#111111] dark:text-white font-medium text-sm transition-all active:scale-95"
            >
              <ArrowLeft className="w-5 h-5" />
              <span className="hidden sm:inline">Retour</span>
            </button>
          )}
          <div className="flex items-center gap-2">
            <ChefHat className={`text-teal-500 ${kioskMode ? 'w-7 h-7' : 'w-5 h-5 sm:w-6 sm:h-6'}`} />
            <span className={`font-bold tracking-tight font-satoshi ${kioskMode ? 'text-xl' : 'text-base sm:text-lg'}`}>Station Recettes</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-1.5 sm:gap-3 w-full sm:w-auto">
          <div className="flex items-center gap-2 px-3 py-1.5 rounded-full bg-[#F5F5F5] dark:bg-[#171717] border border-[#E5E7EB] dark:border-[#262626] w-full sm:w-auto">
            <div className={`w-2.5 h-2.5 rounded-full transition-colors duration-300 ${statusDot}`} />
            <span className="text-xs text-[#525252] dark:text-[#A3A3A3] whitespace-nowrap">
              {useSimulation ? 'Simulation' : statusLabel}
              {status === 'connected' && deviceName && !useSimulation && <span className="ml-1 text-emerald-500">({deviceName})</span>}
            </span>
          </div>

          {/* Simulation : sert au mode « Pesée & coûts », comme dans l'ancien onglet */}
          <button
            onClick={() => setUseSimulation(s => !s)}
            className={`px-3 py-2.5 min-h-[48px] rounded-xl text-sm font-medium whitespace-nowrap transition-all active:scale-95 ${
              useSimulation ? 'bg-amber-500 text-white border border-amber-500' : 'bg-[#F5F5F5] dark:bg-[#171717] text-[#525252] dark:text-[#A3A3A3] hover:bg-[#E5E7EB] dark:hover:bg-[#262626] border border-[#E5E7EB] dark:border-[#262626]'
            }`}
          >
            {useSimulation ? 'Simulation' : 'Bluetooth'}
          </button>

          {!useSimulation && (
            <button
              onClick={status === 'connected' ? disconnect : connect}
              disabled={status === 'connecting' || status === 'reconnecting'}
              className={`flex items-center gap-2 px-4 py-2.5 min-h-[48px] rounded-xl font-medium text-sm transition-all active:scale-95 ${
                status === 'connected' ? 'bg-emerald-600 hover:bg-emerald-500 text-white'
                : status === 'connecting' || status === 'reconnecting' ? 'bg-teal-700 text-white cursor-wait'
                : status === 'error' || status === 'unsupported' ? 'bg-red-600 hover:bg-red-500 text-white'
                : 'bg-[#111111] dark:bg-white hover:opacity-90 text-white dark:text-[#111111]'
              }`}
            >
              {status === 'connected' ? <Wifi className="w-5 h-5" />
                : status === 'connecting' || status === 'reconnecting' ? <Bluetooth className="w-5 h-5 animate-spin" />
                : <BluetoothOff className="w-5 h-5" />}
              <span className="hidden sm:inline">
                {status === 'connected' ? 'Déconnecter' : status === 'connecting' ? 'Connexion...' : status === 'reconnecting' ? 'Reconnexion...' : 'Connecter une balance'}
              </span>
            </button>
          )}

          <button
            onClick={() => setKioskMode(k => !k)}
            className={`p-2.5 min-h-[48px] min-w-[48px] flex items-center justify-center rounded-xl transition-all active:scale-95 ${
              kioskMode ? 'bg-teal-600 text-white border border-teal-500/50' : 'bg-[#F5F5F5] dark:bg-[#171717] text-[#737373] dark:text-[#A3A3A3] hover:bg-[#E5E7EB] dark:hover:bg-[#262626] border border-[#E5E7EB] dark:border-[#262626]'
            }`}
            title={kioskMode ? 'Quitter Mode Kiosque' : 'Mode Kiosque'}
          >
            {kioskMode ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
          </button>
        </div>
      </header>

      {/* Sélecteur de station */}
      <div className="px-3 sm:px-4 py-2 bg-white dark:bg-black border-b border-[#E5E7EB] dark:border-[#1A1A1A]">
        <StationSwitch className="w-full sm:max-w-md" />
      </div>

      {error && !useSimulation && (
        <div className="flex items-center gap-2 px-4 sm:px-6 py-2.5 bg-red-50 dark:bg-red-900/40 text-red-700 dark:text-red-300 text-sm border-b border-red-200 dark:border-red-800/50">
          <AlertTriangle className="w-4 h-4 shrink-0" />
          <span className="min-w-0">{error}</span>
          {status === 'error' && (
            <button onClick={connect} className="ml-auto flex items-center gap-1.5 px-3 py-1.5 min-h-[40px] bg-red-100 dark:bg-red-800/60 hover:bg-red-200 dark:hover:bg-red-700/60 rounded-lg text-xs font-medium transition-colors">
              <RefreshCw className="w-3.5 h-3.5" /> Reessayer
            </button>
          )}
        </div>
      )}
      {status === 'reconnecting' && !useSimulation && (
        <div className="flex items-center gap-2 px-4 sm:px-6 py-2.5 bg-teal-50 dark:bg-teal-900/40 text-teal-700 dark:text-teal-300 text-sm border-b border-teal-200 dark:border-teal-800/50">
          <RefreshCw className="w-4 h-4 shrink-0 animate-spin" />
          Reconnexion en cours... La balance a été deconnectee.
        </div>
      )}

      {/* ===== MODES ===== */}
      <div role="tablist" aria-label="Type de pesée" className="grid grid-cols-3 gap-1 px-2 sm:px-4 py-2 bg-[#FAFAFA] dark:bg-[#0A0A0A] border-b border-[#E5E7EB] dark:border-[#1A1A1A]">
        {MODES.map(m => (
          <button
            key={m.id}
            role="tab"
            aria-selected={mode === m.id}
            onClick={() => setMode(m.id)}
            className={`${BTN_BAR} flex-col sm:flex-row gap-0.5 sm:gap-2 px-1 sm:px-4 text-xs sm:text-sm border ${
              mode === m.id
                ? 'bg-teal-50 dark:bg-teal-600/20 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-500/30'
                : 'text-[#525252] dark:text-[#A3A3A3] hover:bg-[#F5F5F5] dark:hover:bg-[#171717] border-transparent'
            }`}
          >
            <m.icon className="w-5 h-5 sm:w-4 sm:h-4" />
            <span className="sm:hidden">{m.court}</span>
            <span className="hidden sm:inline">{m.label}</span>
          </button>
        ))}
      </div>

      {/* ===== PESÉE GUIDÉE ===== */}
      {mode === 'guidee' && (
        <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-4">
          <div className="max-w-5xl mx-auto">
            <p className="text-sm text-[#737373] dark:text-[#A3A3A3] mb-3">
              Choisissez une recette : la balance guide chaque ingrédient, avec tare automatique et annonce vocale.
            </p>
            <div className="relative mb-4">
              <Search className="absolute left-4 top-1/2 -translate-y-1/2 w-5 h-5 text-[#A3A3A3]" aria-hidden="true" />
              <input
                type="search"
                value={search}
                onChange={e => setSearch(e.target.value)}
                placeholder="Rechercher une recette"
                aria-label="Rechercher une recette"
                className="w-full min-h-[56px] pl-12 pr-4 rounded-xl bg-[#F5F5F5] dark:bg-[#262626] border border-[#E5E7EB] dark:border-[#262626] text-base text-[#111111] dark:text-white placeholder:text-[#A3A3A3] focus:outline-none focus:ring-2 focus:ring-teal-600"
              />
            </div>

            {loading ? (
              <div className="flex items-center justify-center py-16 text-[#737373] dark:text-[#A3A3A3]"><Loader2 className="w-8 h-8 animate-spin" /></div>
            ) : loadError ? (
              <div className="text-center py-12">
                <p className="text-[#737373] dark:text-[#A3A3A3] mb-4">Impossible de charger les recettes.</p>
                <button onClick={loadRecipes} className={`${BTN_BAR} mx-auto px-6 bg-[#111111] dark:bg-white text-white dark:text-[#111111]`}>
                  <RefreshCw className="w-5 h-5" /> Réessayer
                </button>
              </div>
            ) : filtered.length === 0 ? (
              <div className="text-center py-12 text-[#737373] dark:text-[#A3A3A3]">
                <ChefHat className="w-12 h-12 mx-auto mb-3 opacity-40" />
                <p className="mb-4">{recipes.length === 0 ? 'Aucune recette pour le moment.' : 'Aucune recette ne correspond.'}</p>
                {recipes.length === 0 && (
                  <button onClick={() => setMode('creer')} className={`${BTN_BAR} mx-auto px-6 bg-teal-600 hover:bg-teal-500 text-white`}>
                    <PlusCircle className="w-5 h-5" /> Créer en pesant
                  </button>
                )}
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {filtered.map(r => {
                  const nb = r.ingredients?.length ?? 0;
                  return (
                    <button
                      key={r.id}
                      onClick={() => setGuided(r)}
                      disabled={nb === 0}
                      className="text-left min-h-[88px] p-4 rounded-2xl bg-white dark:bg-[#0A0A0A] border border-[#E5E7EB] dark:border-[#1A1A1A] hover:border-teal-500 dark:hover:border-teal-500 transition-colors active:scale-[0.98] disabled:opacity-50 flex items-center gap-3"
                    >
                      <div className="w-12 h-12 rounded-xl bg-teal-50 dark:bg-teal-600/20 text-teal-600 dark:text-teal-300 flex items-center justify-center shrink-0">
                        <Scale className="w-6 h-6" aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <p className="font-bold text-base truncate">{r.name}</p>
                        <p className="text-xs text-[#737373] dark:text-[#A3A3A3] mt-0.5 flex flex-wrap items-center gap-x-2">
                          {r.category && <span>{r.category}</span>}
                          <span>{nb} ingrédient{nb > 1 ? 's' : ''}</span>
                          <span className="inline-flex items-center gap-0.5"><Users className="w-3 h-3" aria-hidden="true" />{r.nbPortions || 1}</span>
                        </p>
                      </div>
                      <Play className="w-5 h-5 text-teal-600 dark:text-teal-400 shrink-0" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ===== PESÉE & COÛTS (ancien onglet « Recette », à l'identique) ===== */}
      {mode === 'couts' && (
        <RecipeWeighPanel scale={scale} useSimulation={useSimulation} simWeight={simWeight} setSimWeight={setSimWeight} />
      )}

      {/* ===== CRÉER EN PESANT ===== */}
      {mode === 'creer' && (
        <div className="flex-1 overflow-y-auto px-3 sm:px-6 py-6">
          <div className="max-w-xl mx-auto text-center">
            <div className="w-16 h-16 rounded-2xl bg-teal-50 dark:bg-teal-600/20 text-teal-600 dark:text-teal-300 flex items-center justify-center mx-auto mb-4">
              <PlusCircle className="w-8 h-8" aria-hidden="true" />
            </div>
            <h2 className="text-xl font-bold font-satoshi mb-2">Créer une recette en pesant</h2>
            <p className="text-[#737373] dark:text-[#A3A3A3] mb-6">
              Pesez chaque produit, annoncez-le ou choisissez-le : coût, coût par portion et marge se calculent en direct.
              La fiche est enregistrée dans vos recettes.
            </p>
            <button
              onClick={() => setCreating(true)}
              className="w-full flex items-center justify-center gap-2 min-h-[64px] px-6 rounded-2xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] font-bold text-lg transition-all active:scale-95 hover:opacity-90"
            >
              <Scale className="w-6 h-6" aria-hidden="true" /> Commencer
            </button>
          </div>
        </div>
      )}

      {guided && (
        <Suspense fallback={null}>
          <GuidedWeighing recipe={guided} scale={scale} onClose={() => setGuided(null)} />
        </Suspense>
      )}
      {creating && (
        <Suspense fallback={null}>
          <WeighToCreate
            scale={scale}
            onClose={() => setCreating(false)}
            onSaved={(r: Recipe) => { showToast(`Recette « ${r.name} » enregistrée`, 'success'); loadRecipes(); }}
          />
        </Suspense>
      )}
    </div>
  );
}
