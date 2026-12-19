import { useState, useEffect, useMemo, useCallback } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  TrendingUp, ChefHat,
  AlertTriangle, Plus, Printer,
  Package, ClipboardList, FileText,
  Sparkles, ArrowRight, ArrowUpRight, ArrowDownRight,
  Building2, ShoppingBasket, Mic, Check,
  X, Loader2, Copy, Mail, Download, Trophy,
  Sun, Moon, Settings2, GripVertical,
  Scale, ScanLine, ShoppingCart, Eye, EyeOff,
  Lightbulb, Zap, Target, Info,
} from 'lucide-react';
import { fetchRecipes, fetchIngredients } from '../services/api';
import type { Recipe, Ingredient } from '../types';
import { useTranslation } from '../hooks/useTranslation';
import { useRestaurant } from '../hooks/useRestaurant';
import { useFocusTrap } from '../hooks/useFocusTrap';
import { formatCurrency, getCurrencySymbol } from '../utils/currency';

/** Pourcentage au format français : « 67,6 % » (espace insécable). */
const pctFr = (v: number) => `${v.toLocaleString('fr-FR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}\u00A0%`;
import { trackEvent } from '../utils/analytics';
import { useToast } from '../hooks/useToast';
import LoadingState from '../components/LoadingState';
import ErrorState from '../components/ErrorState';

// ── Unit conversion divisor ────────────────────────────────────────────────
// getUnitDivisor moved to ../utils/units to avoid duplication (was copy-pasted
// in Dashboard.tsx, Recipes.tsx, Inventory.tsx — now single source of truth).
import { getUnitDivisor } from '../utils/units';

// ── Tab definitions ────────────────────────────────────────────────────────
type TabKey = 'overview' | 'margins' | 'costs' | 'profitability' | 'pnl';

// ── Widget Customization ──────────────────────────────────────────────────
type WidgetId = 'welcome' | 'ai-insight' | 'kpis' | 'alerts' | 'quick-actions' | 'top5' | 'onboarding' | 'today-focus';

interface WidgetDef {
  id: WidgetId;
  label: string;
  icon: typeof Sparkles;
}

// 'welcome' widget retired 2026-04-28 (audit allègement) — ne servait qu'à afficher
// "Bonjour Chef + date" déjà visible dans l'OS. La carte prenait de la hauteur sans valeur.
// Le type WidgetId garde 'welcome' pour rétrocompatibilité localStorage (anciens layouts).
const ALL_WIDGETS: WidgetDef[] = [
  { id: 'ai-insight', label: 'AI Insight du jour', icon: Lightbulb },
  { id: 'kpis', label: 'KPIs principaux', icon: TrendingUp },
  { id: 'alerts', label: 'Alertes intelligentes', icon: AlertTriangle },
  { id: 'today-focus', label: 'Priorité du jour', icon: Target },
  { id: 'quick-actions', label: 'Actions rapides', icon: Zap },
  { id: 'top5', label: 'Top 5 Recettes', icon: Trophy },
  { id: 'onboarding', label: 'Onboarding', icon: Check },
];

const DEFAULT_WIDGET_ORDER: WidgetId[] = ['ai-insight', 'kpis', 'alerts', 'today-focus', 'quick-actions', 'top5', 'onboarding'];
const WIDGET_LAYOUT_KEY = 'restaumargin_widget_layout';

function loadWidgetLayout(): { visible: WidgetId[]; order: WidgetId[] } {
  try {
    const raw = localStorage.getItem(WIDGET_LAYOUT_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      return { visible: parsed.visible || DEFAULT_WIDGET_ORDER, order: parsed.order || DEFAULT_WIDGET_ORDER };
    }
  } catch { /* ignore */ }
  return { visible: [...DEFAULT_WIDGET_ORDER], order: [...DEFAULT_WIDGET_ORDER] };
}

function saveWidgetLayout(visible: WidgetId[], order: WidgetId[]) {
  localStorage.setItem(WIDGET_LAYOUT_KEY, JSON.stringify({ visible, order }));
}

// ── Widget Picker Modal ───────────────────────────────────────────────────
function WidgetPickerModal({ visible, order, onSave, onClose }: {
  visible: WidgetId[]; order: WidgetId[]; onSave: (v: WidgetId[], o: WidgetId[]) => void; onClose: () => void;
}) {
  const [localVisible, setLocalVisible] = useState<WidgetId[]>([...visible]);
  const [localOrder, setLocalOrder] = useState<WidgetId[]>([...order]);
  const [dragIdx, setDragIdx] = useState<number | null>(null);

  const toggle = (id: WidgetId) => {
    setLocalVisible(prev => prev.includes(id) ? prev.filter(w => w !== id) : [...prev, id]);
  };

  const moveUp = (idx: number) => {
    if (idx <= 0) return;
    setLocalOrder(prev => {
      const next = [...prev];
      [next[idx - 1], next[idx]] = [next[idx], next[idx - 1]];
      return next;
    });
  };

  const moveDown = (idx: number) => {
    if (idx >= localOrder.length - 1) return;
    setLocalOrder(prev => {
      const next = [...prev];
      [next[idx], next[idx + 1]] = [next[idx + 1], next[idx]];
      return next;
    });
  };

  const handleDragStart = (idx: number) => setDragIdx(idx);
  const handleDragOver = (e: React.DragEvent, idx: number) => {
    e.preventDefault();
    if (dragIdx === null || dragIdx === idx) return;
    setLocalOrder(prev => {
      const next = [...prev];
      const [moved] = next.splice(dragIdx, 1);
      next.splice(idx, 0, moved);
      return next;
    });
    setDragIdx(idx);
  };
  const handleDragEnd = () => setDragIdx(null);

  const trapRef = useFocusTrap<HTMLDivElement>(true);
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      onKeyDown={(e) => { if (e.key === 'Escape') onClose(); }}
    >
      <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={onClose} />
      <div
        ref={trapRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="widget-customizer-title"
        className="relative w-full max-w-md bg-white dark:bg-black rounded-2xl border border-mono-900 dark:border-mono-200 shadow-2xl overflow-hidden"
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-mono-900 dark:border-mono-200">
          <div className="flex items-center gap-3">
            <div className="p-2 bg-mono-100 dark:bg-white rounded-lg">
              <Settings2 className="w-4 h-4 text-white dark:text-black" aria-hidden="true" />
            </div>
            <h3 id="widget-customizer-title" className="text-lg font-bold font-satoshi text-mono-100 dark:text-white">Personnaliser</h3>
          </div>
          <button onClick={onClose} aria-label="Fermer le personnalisateur de widgets" className="p-2 rounded-lg hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors">
            <X className="w-5 h-5 text-[#737373]" aria-hidden="true" />
          </button>
        </div>

        <div className="px-6 py-4 space-y-1 max-h-[60vh] overflow-y-auto">
          <p className="text-xs text-[#737373] dark:text-mono-500 mb-3">Glissez pour reordonner, cliquez pour afficher/masquer.</p>
          {localOrder.map((wId, idx) => {
            const def = ALL_WIDGETS.find(w => w.id === wId);
            if (!def) return null;
            const isVisible = localVisible.includes(wId);
            const Icon = def.icon;
            return (
              <div
                key={wId}
                draggable
                onDragStart={() => handleDragStart(idx)}
                onDragOver={(e) => handleDragOver(e, idx)}
                onDragEnd={handleDragEnd}
                className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-all cursor-grab active:cursor-grabbing
                  ${dragIdx === idx ? 'border-teal-400 dark:border-teal-500 bg-teal-50/50 dark:bg-teal-900/10' : 'border-mono-900 dark:border-mono-200 bg-white dark:bg-mono-50'}
                  ${!isVisible ? 'opacity-50' : ''}`}
              >
                <GripVertical className="w-4 h-4 text-[#737373] flex-shrink-0" aria-hidden="true" />
                <Icon className="w-4 h-4 text-[#737373] dark:text-mono-700 flex-shrink-0" aria-hidden="true" />
                <span className="text-sm font-medium text-mono-100 dark:text-white flex-1">{def.label}</span>
                <div className="flex items-center gap-1">
                  <button onClick={() => moveUp(idx)} aria-label={`Monter le widget ${def.label}`} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded hover:bg-mono-950 dark:hover:bg-[#171717] text-[#737373] hover:text-[#737373]">
                    <ArrowUpRight className="w-3.5 h-3.5 rotate-[-45deg]" aria-hidden="true" />
                  </button>
                  <button onClick={() => moveDown(idx)} aria-label={`Descendre le widget ${def.label}`} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded hover:bg-mono-950 dark:hover:bg-[#171717] text-[#737373] hover:text-[#737373]">
                    <ArrowDownRight className="w-3.5 h-3.5 rotate-[45deg]" aria-hidden="true" />
                  </button>
                  <button onClick={() => toggle(wId)} aria-label={isVisible ? `Masquer ${def.label}` : `Afficher ${def.label}`} aria-pressed={isVisible} className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors">
                    {isVisible
                      ? <Eye className="w-4 h-4 text-teal-600 dark:text-teal-400" aria-hidden="true" />
                      : <EyeOff className="w-4 h-4 text-[#737373]" aria-hidden="true" />}
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="flex items-center justify-end gap-2 px-6 py-4 border-t border-mono-900 dark:border-mono-200">
          <button onClick={onClose} className="px-4 py-2 text-sm font-medium rounded-xl text-[#737373] hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors">
            Annuler
          </button>
          <button
            onClick={() => { onSave(localVisible, localOrder); onClose(); }}
            className="px-4 py-2 text-sm font-medium rounded-xl bg-mono-100 dark:bg-white text-white dark:text-black hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors"
          >
            Enregistrer
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Welcome Message ───────────────────────────────────────────────────────
function WelcomeMessage({ restaurantName, firstName }: { restaurantName: string; firstName: string }) {
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Bonjour' : hour < 18 ? 'Bon apres-midi' : 'Bonsoir';
  const TimeIcon = hour >= 6 && hour < 20 ? Sun : Moon;
  const today = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });

  return (
    <div className="flex items-center gap-4 px-6 py-4 rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black">
      <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-900/20">
        <TimeIcon className="w-6 h-6 text-amber-500 dark:text-amber-400" aria-hidden="true" />
      </div>
      <div className="min-w-0">
        <h2 className="text-lg font-bold text-mono-100 dark:text-white font-satoshi truncate">
          {greeting}, {firstName || 'Chef'} !
        </h2>
        <p className="text-sm text-[#737373] dark:text-mono-500">
          Aujourd'hui : {today}
          {restaurantName && restaurantName !== 'Mon Restaurant' && (
            <span> · <span className="text-[#737373] dark:text-mono-700 font-medium">{restaurantName}</span></span>
          )}
        </p>
      </div>
    </div>
  );
}

// ── AI Daily Insight ──────────────────────────────────────────────────────
function AIDailyInsight({ recipes, ingredients }: { recipes: Recipe[]; ingredients: Ingredient[] }) {
  const insight = useMemo(() => {
    const dayOfYear = Math.floor((Date.now() - new Date(new Date().getFullYear(), 0, 0).getTime()) / 86400000);
    const insights: string[] = [];

    // Best margin recipe
    if (recipes.length > 0) {
      const best = [...recipes].sort((a, b) => b.margin.marginPercent - a.margin.marginPercent)[0];
      if (best) insights.push(`Votre plat le plus rentable est "${best.name}" (${best.margin.marginPercent.toFixed(0).replace('.', ',')}% marge)`);
    }

    // Worst margin recipe
    if (recipes.length > 0) {
      const worst = [...recipes].sort((a, b) => a.margin.marginPercent - b.margin.marginPercent)[0];
      if (worst && worst.margin.marginPercent < 50) insights.push(`"${worst.name}" a seulement ${worst.margin.marginPercent.toFixed(0).replace('.', ',')}% de marge — pensez a ajuster le prix`);
    }

    // Low-margin count
    const lowMargin = recipes.filter(r => r.margin.marginPercent < 50).length;
    if (lowMargin > 0) insights.push(`${lowMargin} recette${lowMargin > 1 ? 's ont' : ' a'} une marge < 50% — a surveiller`);

    // Ingredients without price
    const noPrice = ingredients.filter(i => !i.pricePerUnit || i.pricePerUnit === 0).length;
    if (noPrice > 0) insights.push(`${noPrice} ingrédient${noPrice > 1 ? 's' : ''} sans prix — complétez pour des marges précises`);

    // Average food cost
    if (recipes.length > 0) {
      const avgFC = recipes.reduce((s, r) => s + r.margin.costPerPortion, 0) / recipes.length;
      const avgSP = recipes.reduce((s, r) => s + r.sellingPrice, 0) / recipes.length;
      if (avgSP > 0) {
        const pct = (avgFC / avgSP) * 100;
        if (pct <= 30) insights.push(`Votre food cost moyen est a ${pct.toFixed(0).replace('.', ',')}% — excellent, maintenez ce cap !`);
        else insights.push(`Votre food cost moyen est a ${pct.toFixed(0).replace('.', ',')}% — l'objectif est < 30%`);
      }
    }

    // Recipe count encouragement
    if (recipes.length > 0 && recipes.length < 5) insights.push(`Vous avez ${recipes.length} recette${recipes.length > 1 ? 's' : ''} — ajoutez-en pour une analyse plus précise`);

    if (insights.length === 0) return 'Ajoutez des recettes et ingrédients pour recevoir des insights IA quotidiens';
    return insights[dayOfYear % insights.length];
  }, [recipes, ingredients]);

  return (
    <div className="flex items-center gap-3 px-5 py-3 rounded-2xl border border-teal-200 dark:border-teal-800/40 bg-teal-50 dark:bg-teal-900/10">
      <Lightbulb className="w-5 h-5 text-teal-600 dark:text-teal-400 flex-shrink-0" aria-hidden="true" />
      <p className="text-sm font-medium text-teal-800 dark:text-teal-300 flex-1">{insight}</p>
    </div>
  );
}

// ── Smart Alert System ───────────────────────────────────────────────────
interface SmartAlert {
  type: 'critical' | 'warning' | 'info';
  message: string;
  link: string;
}

function SmartAlerts({ recipes, ingredients, navigate }: {
  recipes: Recipe[]; ingredients: Ingredient[]; navigate: (path: string) => void;
}) {
  const alerts = useMemo<SmartAlert[]>(() => {
    const result: SmartAlert[] = [];

    if (recipes.length === 0) {
      result.push({ type: 'info', message: 'Commencez par créer votre première recette', link: '/recipes?action=new' });
      return result;
    }

    // Critical margin recipes (<30%)
    const criticalRecipes = recipes.filter(r => r.margin.marginPercent < 30);
    if (criticalRecipes.length > 0) {
      result.push({
        type: 'critical',
        message: `${criticalRecipes.length} recette${criticalRecipes.length > 1 ? 's ont' : ' a'} une marge critique (<30%)`,
        link: '/recipes',
      });
    }

    // Food cost too high (>35%)
    if (recipes.length > 0) {
      const avgSP = recipes.reduce((s, r) => s + r.sellingPrice, 0) / recipes.length;
      const avgFC = recipes.reduce((s, r) => s + r.margin.costPerPortion, 0) / recipes.length;
      if (avgSP > 0) {
        const foodCostPct = (avgFC / avgSP) * 100;
        if (foodCostPct > 35) {
          result.push({
            type: 'critical',
            message: `Food cost trop élevé (${foodCostPct.toFixed(0).replace('.', ',')}%)`,
            link: '/recipes',
          });
        }
      }
    }

    // Warning margin recipes (30-50%)
    const warningRecipes = recipes.filter(r => r.margin.marginPercent >= 30 && r.margin.marginPercent < 50);
    if (warningRecipes.length > 0) {
      result.push({
        type: 'warning',
        message: `${warningRecipes.length} recette${warningRecipes.length > 1 ? 's' : ''} sous 50% de marge`,
        link: '/recipes',
      });
    }

    // Ingredients without price
    const noPrice = ingredients.filter(i => !i.pricePerUnit || i.pricePerUnit === 0).length;
    if (noPrice > 0) {
      result.push({
        type: 'warning',
        message: `${noPrice} ingrédient${noPrice > 1 ? 's' : ''} sans prix — marges imprécises`,
        link: '/ingredients',
      });
    }

    return result;
  }, [recipes, ingredients]);

  if (alerts.length === 0) return null;

  const colorMap = {
    critical: {
      border: 'border-red-200 dark:border-red-800/40',
      bg: 'bg-red-50 dark:bg-red-900/10',
      text: 'text-red-800 dark:text-red-300',
      link: 'text-red-700 dark:text-red-400',
      icon: 'text-red-600 dark:text-red-400',
    },
    warning: {
      border: 'border-amber-200 dark:border-amber-800/40',
      bg: 'bg-amber-50 dark:bg-amber-900/10',
      text: 'text-amber-800 dark:text-amber-300',
      link: 'text-amber-700 dark:text-amber-400',
      icon: 'text-amber-600 dark:text-amber-400',
    },
    info: {
      border: 'border-teal-200 dark:border-teal-800/40',
      bg: 'bg-teal-50 dark:bg-teal-900/10',
      text: 'text-teal-800 dark:text-teal-300',
      link: 'text-teal-700 dark:text-teal-400',
      icon: 'text-teal-600 dark:text-teal-400',
    },
  };

  return (
    <div className="space-y-2">
      {alerts.map((alert, i) => {
        const colors = colorMap[alert.type];
        const Icon = alert.type === 'info' ? Info : AlertTriangle;
        return (
          <button
            key={i}
            onClick={() => navigate(alert.link)}
            className={`w-full flex items-center gap-3 px-5 py-3 rounded-2xl border ${colors.border} ${colors.bg} transition-all hover:opacity-90 active:scale-[0.99] text-left`}
          >
            <Icon className={`w-5 h-5 ${colors.icon} flex-shrink-0`} aria-hidden="true" />
            <p className={`text-sm font-medium ${colors.text} flex-1`}>
              {alert.message}
            </p>
            <ArrowRight className={`w-4 h-4 ${colors.link} flex-shrink-0`} aria-hidden="true" />
          </button>
        );
      })}
    </div>
  );
}

// ── Today's Focus ────────────────────────────────────────────────────────
function TodayFocus({ recipes, navigate }: { recipes: Recipe[]; navigate: (path: string) => void }) {
  const focus = useMemo(() => {
    if (recipes.length === 0) return null;

    const worst = [...recipes].sort((a, b) => a.margin.marginPercent - b.margin.marginPercent)[0];
    if (!worst || worst.margin.marginPercent >= 70) return null;

    const marginPct = worst.margin.marginPercent;
    const currentCost = worst.margin.totalCostPerPortion || worst.margin.costPerPortion;
    const sellingPrice = worst.sellingPrice;

    // Generate actionable suggestion based on the situation
    let suggestion: string;
    if (marginPct < 30) {
      const targetPrice = currentCost / 0.30; // price needed for 70% margin
      suggestion = `Augmentez le prix de vente a ${targetPrice.toFixed(2)} ou réduisez les ingrédients coûteux`;
    } else if (marginPct < 50) {
      suggestion = `Cherchez des ingrédients alternatifs moins chers ou augmentez légèrement le prix`;
    } else {
      suggestion = `Optimisez les portions ou négociez les prix fournisseurs pour gagner quelques points`;
    }

    return { recipe: worst, marginPct, suggestion, recipeId: worst.id };
  }, [recipes]);

  if (!focus) return null;

  return (
    <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
      <div className="flex items-center gap-3 mb-4">
        <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-900/20">
          <Target className="w-5 h-5 text-amber-600 dark:text-amber-400" aria-hidden="true" />
        </div>
        <div>
          <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi">Priorité du jour</h3>
          <p className="text-xs text-[#737373] dark:text-mono-500">Basée sur vos données actuelles</p>
        </div>
      </div>
      <div className="flex items-start gap-4 p-4 rounded-xl bg-mono-1000 dark:bg-mono-50 border border-mono-900 dark:border-mono-200">
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-mono-100 dark:text-white mb-1">
            Améliorer la marge de "{focus.recipe.name}" ({focus.marginPct.toFixed(0).replace('.', ',')}%)
          </p>
          <p className="text-xs text-mono-500 dark:text-mono-700 leading-relaxed">
            {focus.suggestion}
          </p>
        </div>
        <button
          onClick={() => navigate(`/recipes/${focus.recipeId}`)}
          className="flex-shrink-0 inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium rounded-lg bg-mono-100 dark:bg-white text-white dark:text-black hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors"
        >
          Voir <ArrowRight className="w-3 h-3" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

// ── Quick Actions Widget ──────────────────────────────────────────────────
function QuickActionsWidget({ navigate }: { navigate: (path: string) => void }) {
  const actions = [
    { label: 'Nouvelle pesee', path: '/station', icon: Scale, color: 'bg-emerald-500 hover:bg-emerald-400', darkColor: 'dark:bg-emerald-600 dark:hover:bg-emerald-500' },
    { label: 'Nouvelle recette', path: '/recipes?action=new', icon: ChefHat, color: 'bg-teal-500 hover:bg-teal-400', darkColor: 'dark:bg-teal-600 dark:hover:bg-teal-500' },
    { label: 'Commande', path: '/commandes', icon: ShoppingCart, color: 'bg-blue-500 hover:bg-blue-400', darkColor: 'dark:bg-blue-600 dark:hover:bg-blue-500' },
    { label: 'Scanner', path: '/scanner-factures', icon: ScanLine, color: 'bg-purple-500 hover:bg-purple-400', darkColor: 'dark:bg-purple-600 dark:hover:bg-purple-500' },
  ];

  return (
    <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
      <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-4">Actions rapides</h3>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {actions.map(a => {
          const Icon = a.icon;
          return (
            <button
              key={a.path}
              onClick={() => navigate(a.path)}
              className={`flex flex-col items-center gap-2.5 p-4 rounded-xl text-white transition-all ${a.color} ${a.darkColor} shadow-sm hover:shadow-md`}
            >
              <Icon className="w-6 h-6" aria-hidden="true" />
              <span className="text-xs font-semibold text-center leading-tight">{a.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Onboarding Steps ───────────────────────────────────────────────────────
const ONBOARDING_STEPS = [
  { id: 'restaurant', label: 'Nommez votre restaurant', icon: Building2, link: '/settings' },
  { id: 'ingredient', label: 'Ajoutez votre premier ingrédient', icon: ShoppingBasket, link: '/ingredients' },
  { id: 'recipe', label: 'Creez une recette avec l\'IA', icon: Sparkles, link: '/assistant' },
  { id: 'voice', label: 'Testez la commande vocale', icon: Mic, link: '/assistant' },
  { id: 'mercuriale', label: 'Explorez la mercuriale', icon: TrendingUp, link: '/mercuriale' },
] as const;

const ONBOARDING_STORAGE_KEY = 'onboarding_completed_steps';

function getCompletedSteps(): string[] {
  try {
    const raw = localStorage.getItem(ONBOARDING_STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

function saveCompletedSteps(steps: string[]) {
  localStorage.setItem(ONBOARDING_STORAGE_KEY, JSON.stringify(steps));
}

// ── Onboarding Checklist ───────────────────────────────────────────────────
function OnboardingChecklist({ restaurantName, ingredientCount, recipeCount, navigate }: {
  restaurantName: string; ingredientCount: number; recipeCount: number; navigate: (path: string) => void;
}) {
  const [completedSteps, setCompletedSteps] = useState<string[]>(getCompletedSteps);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    const auto: string[] = [];
    if (restaurantName && restaurantName !== 'Mon Restaurant') auto.push('restaurant');
    if (ingredientCount > 0) auto.push('ingredient');
    if (recipeCount > 0) auto.push('recipe');
    const stored = getCompletedSteps();
    const merged = Array.from(new Set([...stored, ...auto]));
    if (merged.length !== stored.length || merged.some(s => !stored.includes(s))) {
      saveCompletedSteps(merged);
      setCompletedSteps(merged);
    }
  }, [restaurantName, ingredientCount, recipeCount]);

  const markDone = useCallback((id: string) => {
    setCompletedSteps(prev => {
      if (prev.includes(id)) return prev;
      const next = [...prev, id];
      saveCompletedSteps(next);
      return next;
    });
  }, []);

  const progress = Math.round((completedSteps.length / ONBOARDING_STEPS.length) * 100);
  const allDone = completedSteps.length === ONBOARDING_STEPS.length;
  const currentStepId = ONBOARDING_STEPS.find(s => !completedSteps.includes(s.id))?.id;

  if (dismissed && allDone) return null;

  return (
    <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
      <div className="flex items-center justify-between mb-4">
        <div>
          <h3 className="text-lg font-bold text-mono-100 dark:text-white font-satoshi">
            {allDone ? 'Bravo ! Vous êtes prêt' : 'Premiers pas avec RestauMargin'}
          </h3>
          <p className="text-sm text-[#737373] dark:text-mono-500 mt-0.5">
            {allDone ? 'Toutes les étapes sont completees.' : `${completedSteps.length}/${ONBOARDING_STEPS.length} étapes complétées`}
          </p>
        </div>
        {allDone && (
          <button onClick={() => setDismissed(true)} className="text-xs text-[#737373] hover:text-[#737373] transition-colors">
            Masquer
          </button>
        )}
      </div>

      <div className="h-2 bg-mono-950 dark:bg-[#171717] rounded-full overflow-hidden mb-5">
        <div className="h-full rounded-full bg-teal-500 transition-all duration-700" style={{ width: `${progress}%` }} />
      </div>

      {!allDone && (
        <div className="space-y-2">
          {ONBOARDING_STEPS.map(step => {
            const done = completedSteps.includes(step.id);
            const isCurrent = step.id === currentStepId;
            const Icon = step.icon;
            return (
              <button
                key={step.id}
                onClick={() => {
                  if (step.id === 'voice' || step.id === 'mercuriale') markDone(step.id);
                  navigate(step.link);
                }}
                className={`w-full flex items-center gap-3 px-4 py-3 rounded-xl transition-all text-left
                  ${done ? 'bg-teal-50 dark:bg-teal-900/10 border border-teal-200/50 dark:border-teal-800/30'
                    : isCurrent ? 'bg-white dark:bg-mono-50 border border-teal-400/50 dark:border-teal-500/30 shadow-sm'
                    : 'bg-mono-1000 dark:bg-mono-50/30 border border-mono-900/50 dark:border-mono-200/30 opacity-60'
                  }`}
              >
                <div className={`w-8 h-8 rounded-full flex items-center justify-center
                  ${done ? 'bg-teal-500 text-white' : isCurrent ? 'bg-teal-100 dark:bg-teal-900/40 text-teal-600' : 'bg-mono-900 dark:bg-[#171717] text-[#737373]'}`}>
                  {done ? <Check className="w-4 h-4" aria-hidden="true" /> : <Icon className="w-4 h-4" aria-hidden="true" />}
                </div>
                <span className={`text-sm font-medium ${done ? 'text-teal-700 dark:text-teal-300 line-through' : 'text-mono-100 dark:text-white'}`}>
                  {step.label}
                </span>
                {isCurrent && !done && <ArrowRight className="w-4 h-4 ml-auto text-teal-500" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}

      {allDone && (
        <div className="flex items-center gap-3 p-3 bg-teal-50 dark:bg-teal-900/20 rounded-xl border border-teal-200/50 dark:border-teal-800/30">
          <Trophy className="w-5 h-5 text-amber-500" aria-hidden="true" />
          <p className="text-sm text-teal-700 dark:text-teal-300">
            Votre restaurant est configure. Explorez maintenant vos marges et optimisez votre carte !
          </p>
        </div>
      )}
    </div>
  );
}

// ══════════════════════════════════════════════════════════════════════════════
// MAIN DASHBOARD
// ══════════════════════════════════════════════════════════════════════════════
export default function Dashboard() {
  const { t } = useTranslation();
  const { selectedRestaurant, loading: restaurantLoading } = useRestaurant();
  const [recipes, setRecipes] = useState<Recipe[]>([]);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [activeTab, setActiveTab] = useState<TabKey>('overview');
  const navigate = useNavigate();
  const { showToast } = useToast();

  // ── Widget customization state ────────────────────────────────────────
  const [widgetLayout, setWidgetLayout] = useState(loadWidgetLayout);
  const [widgetPickerOpen, setWidgetPickerOpen] = useState(false);

  const isWidgetVisible = useCallback((id: WidgetId) => widgetLayout.visible.includes(id), [widgetLayout.visible]);

  const handleSaveLayout = useCallback((visible: WidgetId[], order: WidgetId[]) => {
    setWidgetLayout({ visible, order });
    saveWidgetLayout(visible, order);
  }, []);

  // ── AI Report state ────────────────────────────────────────────────────
  const [reportModalOpen, setReportModalOpen] = useState(false);
  const [reportLoading, setReportLoading] = useState(false);
  const [reportData, setReportData] = useState<{ report: string; generatedAt: string; keyMetrics: any } | null>(null);
  const [reportCopied, setReportCopied] = useState(false);
  const [reportEmailSending, setReportEmailSending] = useState(false);
  const [reportEmailSent, setReportEmailSent] = useState(false);
  const reportTrapRef = useFocusTrap<HTMLDivElement>(reportModalOpen);

  // ── P&L state ──────────────────────────────────────────────────────────
  const [pnlPeriod, setPnlPeriod] = useState<'week' | 'month' | 'year'>('month');
  const [pnlData, setPnlData] = useState<any>(null);
  const [pnlLoading, setPnlLoading] = useState(false);

  // ── Weekly AI Report ───────────────────────────────────────────────────
  const REPORT_CACHE_KEY = 'restaumargin_weekly_report';
  const REPORT_CACHE_TTL = 24 * 60 * 60 * 1000;

  const fetchWeeklyReport = useCallback(async () => {
    try {
      const cached = localStorage.getItem(REPORT_CACHE_KEY);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Date.now() - new Date(parsed.generatedAt).getTime() < REPORT_CACHE_TTL) {
          setReportData(parsed);
          setReportModalOpen(true);
          return;
        }
        localStorage.removeItem(REPORT_CACHE_KEY);
      }
    } catch { /* ignore */ }

    setReportLoading(true);
    setReportModalOpen(true);
    try {
      const token = localStorage.getItem('token');
      const restaurantId = localStorage.getItem('activeRestaurantId');
      const res = await fetch('/api/ai/weekly-report', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(restaurantId ? { 'X-Restaurant-Id': restaurantId } : {}),
        },
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Erreur serveur' }));
        throw new Error(err.error || 'Erreur serveur');
      }
      const data = await res.json();
      setReportData(data);
      localStorage.setItem(REPORT_CACHE_KEY, JSON.stringify(data));
    } catch (err: any) {
      setReportData({ report: `Erreur: ${err.message}`, generatedAt: new Date().toISOString(), keyMetrics: null });
    } finally {
      setReportLoading(false);
    }
  }, []);

  const copyReport = useCallback(() => {
    if (!reportData?.report) return;
    navigator.clipboard.writeText(reportData.report).then(() => {
      setReportCopied(true);
      setTimeout(() => setReportCopied(false), 2000);
      showToast(t('dashboard.reportCopied'), 'success');
    }).catch(() => {
      showToast(t('dashboard.reportCopyError'), 'error');
    });
  }, [reportData, showToast, t]);

  const sendReportByEmail = useCallback(async () => {
    if (!reportData) return;
    setReportEmailSending(true);
    try {
      const token = localStorage.getItem('token');
      const restaurantId = localStorage.getItem('activeRestaurantId');
      const res = await fetch('/api/ai/weekly-report/send-email', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
          ...(restaurantId ? { 'X-Restaurant-Id': restaurantId } : {}),
        },
        body: JSON.stringify({ report: reportData.report, keyMetrics: reportData.keyMetrics }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({ error: 'Erreur' }));
        throw new Error(err.error || 'Erreur envoi email');
      }
      setReportEmailSent(true);
      setTimeout(() => setReportEmailSent(false), 3000);
      showToast(t('dashboard.reportEmailSent'), 'success');
    } catch (err: any) {
      showToast(err.message || t('dashboard.reportEmailError'), 'error');
    } finally {
      setReportEmailSending(false);
    }
  }, [reportData, showToast, t]);

  // ── Tab definitions ────────────────────────────────────────────────────
  const TABS: { key: TabKey; label: string }[] = [
    { key: 'overview', label: t("dashboard.tabOverview") },
    { key: 'margins', label: t("dashboard.tabMargins") },
    { key: 'costs', label: t("dashboard.tabCosts") },
    { key: 'profitability', label: t("dashboard.tabProfitability") },
    { key: 'pnl', label: t('dashboard.tabPnl') },
  ];

  // ── Data fetching ──────────────────────────────────────────────────────
  useEffect(() => {
    trackEvent('page_view', { page: 'dashboard' });
  }, []);

  // Chargement des donnees principales. Extrait en callback pour que l'etat
  // d'erreur (ErrorState « Reessayer ») rejoue exactement le meme fetch — aucune
  // logique metier modifiee, juste l'ajout de l'etat d'erreur (critere U3).
  const loadData = useCallback(() => {
    if (restaurantLoading || !selectedRestaurant) return;
    setLoadError(false);
    setLoading(true);
    Promise.all([fetchRecipes(), fetchIngredients()])
      .then(([r, i]) => { setRecipes(r); setIngredients(i); })
      .catch(() => setLoadError(true))
      .finally(() => setLoading(false));
  }, [selectedRestaurant, restaurantLoading]);

  useEffect(() => { loadData(); }, [loadData]);

  // ── P&L data fetch ─────────────────────────────────────────────────────
  useEffect(() => {
    if (activeTab !== 'pnl' || restaurantLoading || !selectedRestaurant) return;
    setPnlLoading(true);
    const token = localStorage.getItem('token');
    const restaurantId = localStorage.getItem('activeRestaurantId');
    fetch(`/api/analytics/pnl?period=${pnlPeriod}`, {
      headers: {
        Authorization: `Bearer ${token}`,
        ...(restaurantId ? { 'X-Restaurant-Id': restaurantId } : {}),
      },
    })
      .then(r => r.ok ? r.json() : null)
      .then(data => { if (data) setPnlData(data); })
      .catch(() => {})
      .finally(() => setPnlLoading(false));
  }, [activeTab, pnlPeriod, selectedRestaurant, restaurantLoading]);

  // ── Computed stats ─────────────────────────────────────────────────────
  const stats = useMemo(() => {
    const totalRecipes = recipes.length;
    if (totalRecipes === 0) return null;

    const avgMargin = recipes.reduce((s, r) => s + r.margin.marginPercent, 0) / totalRecipes;
    const avgFoodCost = recipes.reduce((s, r) => s + r.margin.costPerPortion, 0) / totalRecipes;
    const avgTotalCost = recipes.reduce((s, r) => s + (r.margin.totalCostPerPortion || r.margin.costPerPortion), 0) / totalRecipes;
    const avgSellingPrice = recipes.reduce((s, r) => s + r.sellingPrice, 0) / totalRecipes;
    const avgFoodCostPct = avgSellingPrice > 0 ? (avgFoodCost / avgSellingPrice) * 100 : 0;

    // Sorted lists
    const sortedByMarginAsc = [...recipes].sort((a, b) => a.margin.marginPercent - b.margin.marginPercent);
    const sortedByMarginDesc = [...recipes].sort((a, b) => b.margin.marginPercent - a.margin.marginPercent);
    const sortedByCostDesc = [...recipes].sort((a, b) =>
      (b.margin.totalCostPerPortion || b.margin.costPerPortion) - (a.margin.totalCostPerPortion || a.margin.costPerPortion));

    // Alerts
    const lowMarginRecipes = recipes.filter(r => r.margin.marginPercent < 50);
    const alertRecipes = recipes.filter(r => r.margin.marginPercent < 60);

    // Category breakdown for costs
    const foodCostMap = new Map<string, number>();
    recipes.forEach(r => {
      (r.ingredients || []).forEach(ri => {
        if (!ri.ingredient) return;
        const cat = ri.ingredient.category || 'Autres';
        const cost = (ri.quantity / getUnitDivisor(ri.ingredient.unit)) * ri.ingredient.pricePerUnit * (1 + ri.wastePercent / 100);
        foodCostMap.set(cat, (foodCostMap.get(cat) || 0) + cost);
      });
    });
    const foodCostData = Array.from(foodCostMap.entries())
      .map(([name, value]) => ({ name, value: Math.round(value * 100) / 100 }))
      .sort((a, b) => b.value - a.value);
    const totalFoodCostAll = foodCostData.reduce((s, d) => s + d.value, 0);

    return {
      totalRecipes, avgMargin, avgFoodCost, avgTotalCost, avgFoodCostPct,
      sortedByMarginAsc, sortedByMarginDesc, sortedByCostDesc,
      lowMarginRecipes, alertRecipes,
      foodCostData, totalFoodCostAll,
    };
  }, [recipes]);

  // ── KPI Trend computation (localStorage weekly snapshots) ───────────────
  const TREND_KEY = 'restaumargin_kpi_trends';
  const trends = useMemo(() => {
    if (!stats) return null;
    const now = Date.now();
    const weekMs = 7 * 24 * 60 * 60 * 1000;

    // Load previous snapshot
    let prevSnapshot: { avgMargin: number; avgFoodCostPct: number; avgTotalCost: number; timestamp: number } | null = null;
    try {
      const raw = localStorage.getItem(TREND_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed.timestamp && now - parsed.timestamp < weekMs * 4) {
          prevSnapshot = parsed;
        }
      }
    } catch { /* ignore */ }

    // Save current snapshot if no snapshot or older than 7 days
    if (!prevSnapshot || now - prevSnapshot.timestamp > weekMs) {
      const current = {
        avgMargin: Math.round(stats.avgMargin * 10) / 10,
        avgFoodCostPct: Math.round(stats.avgFoodCostPct * 10) / 10,
        avgTotalCost: Math.round(stats.avgTotalCost * 100) / 100,
        timestamp: now,
      };
      // Only save as previous if we had a previous, otherwise save as baseline
      if (prevSnapshot) {
        // Keep the old snapshot as comparison, save new as current
        localStorage.setItem(TREND_KEY, JSON.stringify(current));
      } else {
        localStorage.setItem(TREND_KEY, JSON.stringify(current));
      }
    }

    if (!prevSnapshot) return null;

    const marginDiff = Math.round((stats.avgMargin - prevSnapshot.avgMargin) * 10) / 10;
    const foodCostDiff = Math.round((stats.avgFoodCostPct - prevSnapshot.avgFoodCostPct) * 10) / 10;
    const costDiff = Math.round((stats.avgTotalCost - prevSnapshot.avgTotalCost) * 100) / 100;

    return { marginDiff, foodCostDiff, costDiff };
  }, [stats]);

  // ── Loading — skeleton shimmer ──────────────────────────────────────
  if (loading) {
    return (
      <div
        role="status"
        aria-live="polite"
        aria-busy="true"
        className="space-y-6 max-w-6xl mx-auto animate-fade-in"
      >
        <span className="sr-only">Chargement du tableau de bord…</span>
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div>
            <div className="skeleton h-8 w-48 mb-2" />
            <div className="skeleton h-4 w-32" />
          </div>
          <div className="flex gap-2">
            <div className="skeleton h-10 w-32 rounded-xl" />
            <div className="skeleton h-10 w-36 rounded-xl" />
          </div>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          {[1, 2, 3].map(i => (
            <div key={i} className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
              <div className="skeleton h-3 w-24 mb-4" />
              <div className="skeleton h-10 w-28 mb-3" />
              <div className="skeleton h-3 w-20 mb-3" />
              <div className="skeleton h-2 w-full rounded-full" />
            </div>
          ))}
        </div>
        <div className="skeleton h-12 w-full rounded-xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="skeleton h-48 rounded-2xl" />
          <div className="skeleton h-48 rounded-2xl" />
        </div>
      </div>
    );
  }

  // ── Erreur de chargement — message + « Reessayer » (rejoue loadData) ──────
  if (loadError) {
    return (
      <div className="space-y-6 max-w-6xl mx-auto">
        <h1 className="text-2xl sm:text-3xl font-black font-satoshi text-mono-100 dark:text-white tracking-tight">
          {t("dashboard.title")}
        </h1>
        <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black">
          <ErrorState
            message="Impossible de charger vos recettes et ingredients. Vérifiez votre connexion, puis reessayez."
            onRetry={loadData}
          />
        </div>
      </div>
    );
  }

  // ── Margin color helper ────────────────────────────────────────────────
  const marginColor = (pct: number) =>
    pct >= 70 ? 'text-emerald-600 dark:text-emerald-400'
    : pct >= 50 ? 'text-amber-600 dark:text-amber-400'
    : 'text-red-600 dark:text-red-400';

  const marginBg = (pct: number) =>
    pct >= 70 ? 'bg-emerald-50 dark:bg-emerald-900/20'
    : pct >= 50 ? 'bg-amber-50 dark:bg-amber-900/20'
    : 'bg-red-50 dark:bg-red-900/20';

  const foodCostColor = (pct: number) =>
    pct <= 30 ? 'text-emerald-600 dark:text-emerald-400'
    : pct <= 35 ? 'text-amber-600 dark:text-amber-400'
    : 'text-red-600 dark:text-red-400';

  const foodCostBg = (pct: number) =>
    pct <= 30 ? 'bg-emerald-50 dark:bg-emerald-900/20'
    : pct <= 35 ? 'bg-amber-50 dark:bg-amber-900/20'
    : 'bg-red-50 dark:bg-red-900/20';

  // ── Bar width helper ───────────────────────────────────────────────────
  const barPct = (val: number, max: number) => max > 0 ? `${Math.min((val / max) * 100, 100)}%` : '0%';

  const barColor = (pct: number) =>
    pct >= 70 ? '#059669' : pct >= 50 ? '#D97706' : '#DC2626';

  // ══════════════════════════════════════════════════════════════════════════
  // RENDER
  // ══════════════════════════════════════════════════════════════════════════
  return (
    <div className="space-y-6 max-w-6xl mx-auto">

      {/* ── HEADER ──────────────────────────────────────────────────────── */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black font-satoshi text-mono-100 dark:text-white tracking-tight">
            {t("dashboard.title")}
          </h1>
          <p className="text-sm text-[#737373] dark:text-mono-500 mt-1 font-general-sans">
            {stats ? stats.totalRecipes : 0} {t("dashboard.recipesCount")} · {ingredients.length} {t("dashboard.ingredientsCount")}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => navigate('/recipes?action=new')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] bg-mono-100 dark:bg-white text-white dark:text-black text-sm font-medium rounded-xl hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors active:scale-95"
          >
            <Plus className="w-4 h-4" aria-hidden="true" /> {t("dashboard.newRecipe")}
          </button>
          <button
            onClick={() => navigate('/ingredients?action=new')}
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] bg-white dark:bg-mono-50 text-[#737373] dark:text-[#E5E5E5] text-sm font-medium rounded-xl border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors"
          >
            <Package className="w-4 h-4" aria-hidden="true" /> {t("dashboard.addIngredient")}
          </button>
          <Link to="/recipes" className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] bg-white dark:bg-mono-50 text-[#737373] dark:text-[#E5E5E5] text-sm font-medium rounded-xl border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors">
            <ClipboardList className="w-4 h-4" aria-hidden="true" /> {t("dashboard.viewRecipes")}
          </Link>
          <Link to="/inventory" className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] bg-white dark:bg-mono-50 text-[#737373] dark:text-[#E5E5E5] text-sm font-medium rounded-xl border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors">
            <FileText className="w-4 h-4" aria-hidden="true" /> {t("dashboard.viewInventory")}
          </Link>
          <button
            onClick={fetchWeeklyReport}
            disabled={reportLoading}
            aria-label="Générer le rapport IA hebdomadaire"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] bg-mono-100 dark:bg-white text-white dark:text-black text-sm font-medium rounded-xl hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors no-print disabled:opacity-50 disabled:cursor-not-allowed"
          >
            {reportLoading
              ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
              : <Sparkles className="w-4 h-4" aria-hidden="true" />} <span className="hidden sm:inline">Rapport</span> IA
          </button>
          <button
            onClick={() => window.print()}
            className="hidden sm:inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] bg-white dark:bg-mono-50 text-[#737373] dark:text-[#E5E5E5] text-sm font-medium rounded-xl border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors no-print"
          >
            <Printer className="w-4 h-4" aria-hidden="true" /> {t("dashboard.print")}
          </button>
          <button
            onClick={() => setWidgetPickerOpen(true)}
            aria-label="Personnaliser les widgets du tableau de bord"
            className="inline-flex items-center gap-1.5 px-4 py-2.5 min-h-[44px] bg-white dark:bg-mono-50 text-[#737373] dark:text-[#E5E5E5] text-sm font-medium rounded-xl border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors no-print"
          >
            <Settings2 className="w-4 h-4" aria-hidden="true" /> <span className="hidden sm:inline">Personnaliser</span>
          </button>
        </div>
      </div>

      {/* ── 3 BIG KPI CARDS ─────────────────────────────────────────────── */}
      {isWidgetVisible('kpis') && <div className="grid grid-cols-3 gap-2 sm:gap-4" data-tour-id="tour-kpis">
        {/* Marge moyenne */}
        <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-3 sm:p-6 card-hover min-w-0 animate-kpi-1">
          <p className="text-[10px] sm:text-xs font-medium uppercase tracking-wider text-[#737373] dark:text-mono-500 mb-1 sm:mb-2 truncate">Marge<span className="hidden sm:inline"> moyenne</span></p>
          <div className="flex items-end gap-2">
            <span className={`text-xl sm:text-4xl font-black font-satoshi tabular-nums whitespace-nowrap animate-number-reveal ${stats ? marginColor(stats.avgMargin) : 'text-[#737373]'}`}>
              {stats ? pctFr(stats.avgMargin) : '--'}
            </span>
            {stats && (
              <span className={`hidden sm:inline mb-1 ${stats.avgMargin >= 70 ? 'text-emerald-500' : 'text-red-400'}`}>
                {stats.avgMargin >= 70 ? <ArrowUpRight className="w-5 h-5" aria-hidden="true" /> : <ArrowDownRight className="w-5 h-5" aria-hidden="true" />}
              </span>
            )}
          </div>
          <p className="text-[11px] sm:text-xs leading-tight text-[#737373] dark:text-mono-500 mt-1 sm:mt-2">
            {stats ? (stats.avgMargin >= 70 ? 'Objectif atteint' : 'Objectif : 70 %') : 'Ajoutez des recettes'}
          </p>
          {stats && (
            <div className="mt-2 sm:mt-3 h-1.5 sm:h-2 bg-mono-950 dark:bg-[#171717] rounded-full overflow-hidden">
              <div className="h-full rounded-full transition-all duration-700" style={{ width: `${Math.min(stats.avgMargin, 100)}%`, backgroundColor: barColor(stats.avgMargin) }} />
            </div>
          )}
          {trends ? (
            <p className={`text-xs font-medium mt-2 tabular-nums ${trends.marginDiff >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
              {trends.marginDiff >= 0 ? '↑' : '↓'} {trends.marginDiff >= 0 ? '+' : ''}{trends.marginDiff}% vs semaine dernière
            </p>
          ) : stats ? (
            <p className="hidden sm:block text-xs text-[#737373] dark:text-mono-400 mt-2 italic">Tendance disponible la semaine prochaine</p>
          ) : null}
        </div>

        {/* Food Cost moyen */}
        <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-3 sm:p-6 card-hover min-w-0 animate-kpi-2">
          <p className="text-[10px] sm:text-xs font-medium uppercase tracking-wider text-[#737373] dark:text-mono-500 mb-1 sm:mb-2 truncate">Food cost<span className="hidden sm:inline"> moyen</span></p>
          <div className="flex items-end gap-2">
            <span className={`text-xl sm:text-4xl font-black font-satoshi tabular-nums whitespace-nowrap animate-number-reveal-d1 ${stats ? foodCostColor(stats.avgFoodCostPct) : 'text-[#737373]'}`}>
              {stats ? pctFr(stats.avgFoodCostPct) : '--'}
            </span>
            {stats && (
              <span className={`hidden sm:inline mb-1 ${stats.avgFoodCostPct <= 30 ? 'text-emerald-500' : 'text-red-400'}`}>
                {stats.avgFoodCostPct <= 30 ? <ArrowDownRight className="w-5 h-5" aria-hidden="true" /> : <ArrowUpRight className="w-5 h-5" aria-hidden="true" />}
              </span>
            )}
          </div>
          <p className="text-[11px] sm:text-xs leading-tight text-[#737373] dark:text-mono-500 mt-1 sm:mt-2">
            {stats ? (stats.avgFoodCostPct <= 30 ? 'Excellent' : stats.avgFoodCostPct <= 35 ? 'Objectif : < 30 %' : 'Trop élevé (< 30 %)') : 'Ajoutez des recettes'}
          </p>
          {stats && (
            <div className="mt-2 sm:mt-3 h-1.5 sm:h-2 bg-mono-950 dark:bg-[#171717] rounded-full overflow-hidden">
              <div className="h-full rounded-full transition-all duration-700 bg-red-500" style={{ width: `${Math.min(stats.avgFoodCostPct * 2.5, 100)}%` }} />
            </div>
          )}
          {trends ? (
            <p className={`text-xs font-medium mt-2 tabular-nums ${trends.foodCostDiff <= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
              {trends.foodCostDiff <= 0 ? '↓' : '↑'} {trends.foodCostDiff >= 0 ? '+' : ''}{trends.foodCostDiff}% vs semaine dernière
            </p>
          ) : stats ? (
            <p className="hidden sm:block text-xs text-[#737373] dark:text-mono-400 mt-2 italic">Tendance disponible la semaine prochaine</p>
          ) : null}
        </div>

        {/* Cout moyen total */}
        <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-3 sm:p-6 card-hover min-w-0 animate-kpi-3">
          <p className="text-[10px] sm:text-xs font-medium uppercase tracking-wider text-[#737373] dark:text-mono-500 mb-1 sm:mb-2 truncate">Coût<span className="hidden sm:inline"> moyen</span> / portion</p>
          <span className="text-xl sm:text-4xl font-black font-satoshi tabular-nums whitespace-nowrap text-mono-100 dark:text-white animate-number-reveal-d2">
            {stats && stats.avgTotalCost > 0 ? formatCurrency(stats.avgTotalCost) : '--'}
          </span>
          <p className="text-[11px] sm:text-xs leading-tight text-[#737373] dark:text-mono-500 mt-1 sm:mt-2">
            {stats ? `Food cost : ${formatCurrency(stats.avgFoodCost)}` : 'Ajoutez des recettes'}
          </p>
          {trends ? (
            <p className={`text-xs font-medium mt-2 tabular-nums ${trends.costDiff <= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500 dark:text-red-400'}`}>
              {trends.costDiff <= 0 ? '↓' : '↑'} {trends.costDiff >= 0 ? '+' : ''}{trends.costDiff.toFixed(2)} vs semaine dernière
            </p>
          ) : stats ? (
            <p className="hidden sm:block text-xs text-[#737373] dark:text-mono-400 mt-2 italic">Tendance disponible la semaine prochaine</p>
          ) : null}
        </div>
      </div>}

      {/* ── SMART ALERT BANNER ──────────────────────────────────────────── */}
      {isWidgetVisible('alerts') && (
        <SmartAlerts recipes={recipes} ingredients={ingredients} navigate={navigate} />
      )}

      {/* ── TABS ────────────────────────────────────────────────────────── */}
      <div className="grid grid-cols-3 sm:flex gap-1 p-1 bg-mono-950 dark:bg-mono-50 rounded-xl sm:overflow-x-auto scrollbar-hide">
        {TABS.map(tab => (
          <button
            key={tab.key}
            onClick={() => setActiveTab(tab.key)}
            className={`px-2 sm:px-4 py-2 sm:py-2.5 min-h-[44px] text-[13px] sm:text-sm leading-tight font-medium rounded-lg transition-all sm:whitespace-nowrap
              ${activeTab === tab.key
                ? 'bg-white dark:bg-[#171717] text-mono-100 dark:text-white shadow-sm'
                : 'text-[#737373] dark:text-mono-500 hover:text-[#737373] dark:hover:text-mono-700'
              }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* ── TAB CONTENT ─────────────────────────────────────────────────── */}

      {/* OVERVIEW TAB */}
      {activeTab === 'overview' && (
        <div className="space-y-6">
          {/* Render widgets in user-defined order */}
          {widgetLayout.order.filter(wId => isWidgetVisible(wId)).map(wId => {
            switch (wId) {
              case 'welcome':
                // Widget retired 2026-04-28 — kept as no-op for backward compat
                // with users who have 'welcome' persisted in their localStorage layout.
                return null;

              case 'ai-insight':
                return <AIDailyInsight key={wId} recipes={recipes} ingredients={ingredients} />;

              case 'kpis':
                return null; // KPIs are rendered above tabs (always visible)

              case 'alerts':
                return null; // Smart alerts are rendered above tabs (always visible)

              case 'today-focus':
                return <TodayFocus key={wId} recipes={recipes} navigate={navigate} />;

              case 'quick-actions':
                return <div key={wId} data-tour-id="tour-quick-actions"><QuickActionsWidget navigate={navigate} /></div>;

              case 'top5':
                return stats && stats.sortedByMarginAsc.length > 0 ? (
                  <div key={wId} className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
                    <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-4">
                      Top 5 — Marges à améliorer
                    </h3>
                    <div className="hidden md:block overflow-x-auto">
                      <table className="w-full text-sm">
                        <thead>
                          <tr className="border-b border-mono-900 dark:border-mono-200">
                            <th scope="col" className="text-left py-2 text-xs font-semibold text-[#737373] dark:text-mono-500 uppercase tracking-wider">Recette</th>
                            <th scope="col" className="text-right py-2 text-xs font-semibold text-[#737373] dark:text-mono-500 uppercase tracking-wider">Coût</th>
                            <th scope="col" className="text-right py-2 text-xs font-semibold text-[#737373] dark:text-mono-500 uppercase tracking-wider">Prix vente</th>
                            <th scope="col" className="text-right py-2 text-xs font-semibold text-[#737373] dark:text-mono-500 uppercase tracking-wider">Marge %</th>
                          </tr>
                        </thead>
                        <tbody>
                          {stats.sortedByMarginAsc.slice(0, 5).map((recipe, i) => (
                            <tr key={recipe.id} className="border-b border-mono-950 dark:border-mono-200/50 hover:bg-mono-1000 dark:hover:bg-mono-50 transition-colors">
                              <td className="py-3">
                                <Link to={`/recipes/${recipe.id}`} className="flex items-center gap-2 group">
                                  <span className="text-xs font-bold text-[#737373] dark:text-mono-400 w-5">{i + 1}</span>
                                  <span className="font-medium text-mono-100 dark:text-[#E5E5E5] truncate max-w-[200px] group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                                    {recipe.name}
                                  </span>
                                </Link>
                              </td>
                              <td className="py-3 text-right text-[#737373] dark:text-mono-500 tabular-nums">
                                {formatCurrency(recipe.margin.totalCostPerPortion || recipe.margin.costPerPortion)}
                              </td>
                              <td className="py-3 text-right text-mono-100 dark:text-mono-700 font-medium tabular-nums">
                                {formatCurrency(recipe.sellingPrice)}
                              </td>
                              <td className="py-3 text-right">
                                <span className={`inline-block px-2 py-0.5 rounded-md text-xs font-bold tabular-nums ${marginColor(recipe.margin.marginPercent)} ${marginBg(recipe.margin.marginPercent)}`}>
                                  {recipe.margin.marginPercent.toFixed(1).replace('.', ',')}%
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    {/* Mobile (< md) : cartes empilees — memes donnees que la table */}
                    <div className="md:hidden space-y-2">
                      {stats.sortedByMarginAsc.slice(0, 5).map((recipe, i) => (
                        <Link
                          key={recipe.id}
                          to={`/recipes/${recipe.id}`}
                          className="block bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-3"
                        >
                          <div className="flex items-center gap-2">
                            <span className="text-xs font-bold text-[#737373] dark:text-mono-400 w-5 shrink-0">{i + 1}</span>
                            <span className="flex-1 min-w-0 truncate font-medium text-mono-100 dark:text-[#E5E5E5]">{recipe.name}</span>
                            <span className={`shrink-0 inline-block px-2 py-0.5 rounded-md text-xs font-bold tabular-nums ${marginColor(recipe.margin.marginPercent)} ${marginBg(recipe.margin.marginPercent)}`}>
                              {recipe.margin.marginPercent.toFixed(1).replace('.', ',')}%
                            </span>
                          </div>
                          <div className="grid grid-cols-2 gap-2 mt-2 text-sm">
                            <div>
                              <p className="text-xs text-[#737373] dark:text-mono-500">Coût</p>
                              <p className="text-[#737373] dark:text-mono-500 tabular-nums">{formatCurrency(recipe.margin.totalCostPerPortion || recipe.margin.costPerPortion)}</p>
                            </div>
                            <div>
                              <p className="text-xs text-[#737373] dark:text-mono-500">Prix vente</p>
                              <p className="font-medium text-mono-100 dark:text-mono-700 tabular-nums">{formatCurrency(recipe.sellingPrice)}</p>
                            </div>
                          </div>
                        </Link>
                      ))}
                    </div>
                    <Link to="/recipes" className="inline-flex items-center gap-1 text-xs text-teal-600 dark:text-teal-400 hover:underline font-medium mt-4">
                      Voir toutes les recettes <ArrowRight className="w-3 h-3" aria-hidden="true" />
                    </Link>
                  </div>
                ) : null;

              case 'onboarding':
                return recipes.length < 5 ? (
                  <div key={wId} data-tour-id="tour-checklist">
                    <OnboardingChecklist
                      restaurantName={selectedRestaurant?.name || ''}
                      ingredientCount={ingredients.length}
                      recipeCount={recipes.length}
                      navigate={navigate}
                    />
                  </div>
                ) : null;

              default:
                return null;
            }
          })}

          {/* Empty state — "Commencez ici" onboarding card */}
          {(!stats || stats.totalRecipes === 0) && recipes.length === 0 && (
            <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black overflow-hidden">
              {/* Header */}
              <div className="px-6 py-8 text-center border-b border-mono-900 dark:border-mono-200 bg-[#F9FAFB] dark:bg-mono-50">
                <div className="text-5xl mb-3">&#128104;&#8205;&#127859;</div>
                <h3 className="text-xl font-bold text-mono-100 dark:text-white font-satoshi mb-1">Commencez ici</h3>
                <p className="text-sm text-[#737373] dark:text-mono-500 max-w-sm mx-auto">
                  3 étapes simples pour maîtriser vos marges et optimiser votre restaurant
                </p>
              </div>

              {/* 3 steps */}
              <div className="grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-mono-900 dark:divide-mono-200">
                {/* Step 1 */}
                <Link to="/ingredients" className="group p-6 flex flex-col items-center text-center hover:bg-[#F9FAFB] dark:hover:bg-mono-50/50 transition-colors">
                  <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-900/20 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                    <ShoppingBasket className="w-6 h-6 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                  </div>
                  <div className="text-xs font-bold text-emerald-600 dark:text-emerald-400 mb-1">Étape 1</div>
                  <h4 className="text-sm font-bold text-mono-100 dark:text-white mb-1">Ajoutez vos ingrédients</h4>
                  <p className="text-xs text-[#737373] dark:text-mono-500 leading-relaxed">
                    Saisissez vos ingrédients et leurs prix fournisseur
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-emerald-600 dark:text-emerald-400 group-hover:gap-2 transition-all">
                    Commencer <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </span>
                </Link>

                {/* Step 2 */}
                <Link to="/recipes" className="group p-6 flex flex-col items-center text-center hover:bg-[#F9FAFB] dark:hover:bg-mono-50/50 transition-colors">
                  <div className="w-12 h-12 rounded-2xl bg-blue-50 dark:bg-blue-900/20 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                    <ClipboardList className="w-6 h-6 text-blue-600 dark:text-blue-400" aria-hidden="true" />
                  </div>
                  <div className="text-xs font-bold text-blue-600 dark:text-blue-400 mb-1">Étape 2</div>
                  <h4 className="text-sm font-bold text-mono-100 dark:text-white mb-1">Creez vos fiches techniques</h4>
                  <p className="text-xs text-[#737373] dark:text-mono-500 leading-relaxed">
                    Associez ingrédients et prix de vente pour chaque plat
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-blue-600 dark:text-blue-400 group-hover:gap-2 transition-all">
                    Créer <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </span>
                </Link>

                {/* Step 3 */}
                <Link to="/analytics" className="group p-6 flex flex-col items-center text-center hover:bg-[#F9FAFB] dark:hover:bg-mono-50/50 transition-colors">
                  <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-900/20 flex items-center justify-center mb-3 group-hover:scale-110 transition-transform">
                    <TrendingUp className="w-6 h-6 text-amber-600 dark:text-amber-400" aria-hidden="true" />
                  </div>
                  <div className="text-xs font-bold text-amber-600 dark:text-amber-400 mb-1">Étape 3</div>
                  <h4 className="text-sm font-bold text-mono-100 dark:text-white mb-1">Analysez vos marges</h4>
                  <p className="text-xs text-[#737373] dark:text-mono-500 leading-relaxed">
                    Visualisez food cost, marges et rentabilité en un clic
                  </p>
                  <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-amber-600 dark:text-amber-400 group-hover:gap-2 transition-all">
                    Analyser <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </span>
                </Link>
              </div>
            </div>
          )}
        </div>
      )}

      {/* MARGINS TAB */}
      {activeTab === 'margins' && stats && (
        <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
          <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-4">
            Marge par recette
          </h3>
          <div className="space-y-3">
            {stats.sortedByMarginDesc.map((recipe, i) => {
              const max = stats.sortedByMarginDesc[0]?.margin.marginPercent || 100;
              return (
                <Link key={recipe.id} to={`/recipes/${recipe.id}`} className="block group">
                  <div className="flex items-center gap-3">
                    <span className="text-xs font-bold text-[#737373] dark:text-mono-500 w-5 text-right tabular-nums">{i + 1}</span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-medium text-mono-100 dark:text-white truncate pr-2 group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">
                          {recipe.name}
                        </span>
                        <span className="text-sm font-bold tabular-nums flex-shrink-0" style={{ color: barColor(recipe.margin.marginPercent) }}>
                          {recipe.margin.marginPercent.toFixed(1).replace('.', ',')}%
                        </span>
                      </div>
                      <div className="h-2 bg-mono-950 dark:bg-[#171717] rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full transition-all duration-500"
                          style={{ width: barPct(recipe.margin.marginPercent, max), backgroundColor: barColor(recipe.margin.marginPercent) }}
                        />
                      </div>
                    </div>
                  </div>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* COSTS TAB */}
      {activeTab === 'costs' && stats && (
        <div className="space-y-6">
          {/* Cost per recipe table */}
          <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
            <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-4">
              Coût par recette
            </h3>
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-mono-900 dark:border-mono-200">
                    <th scope="col" className="text-left py-2 text-xs font-semibold text-[#737373] uppercase tracking-wider">Recette</th>
                    <th scope="col" className="text-right py-2 text-xs font-semibold text-[#737373] uppercase tracking-wider">Food Cost</th>
                    <th scope="col" className="text-right py-2 text-xs font-semibold text-[#737373] uppercase tracking-wider">Coût Total</th>
                    <th scope="col" className="text-right py-2 text-xs font-semibold text-[#737373] uppercase tracking-wider">% du prix</th>
                  </tr>
                </thead>
                <tbody>
                  {stats.sortedByCostDesc.map(recipe => {
                    const totalCost = recipe.margin.totalCostPerPortion || recipe.margin.costPerPortion;
                    const pctOfPrice = recipe.sellingPrice > 0 ? (totalCost / recipe.sellingPrice) * 100 : 0;
                    return (
                      <tr key={recipe.id} className="border-b border-mono-950 dark:border-mono-200/50 hover:bg-mono-1000 dark:hover:bg-mono-50 transition-colors">
                        <td className="py-3">
                          <Link to={`/recipes/${recipe.id}`} className="font-medium text-mono-100 dark:text-[#E5E5E5] hover:text-teal-600 dark:hover:text-teal-400 transition-colors">
                            {recipe.name}
                          </Link>
                        </td>
                        <td className="py-3 text-right text-[#737373] tabular-nums">{formatCurrency(recipe.margin.costPerPortion)}</td>
                        <td className="py-3 text-right font-medium text-mono-100 dark:text-white tabular-nums">{formatCurrency(totalCost)}</td>
                        <td className="py-3 text-right">
                          <span className={`text-xs font-bold tabular-nums ${foodCostColor(pctOfPrice)}`}>
                            {pctOfPrice.toFixed(1).replace('.', ',')}%
                          </span>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* Mobile (< md) : cartes empilees — memes donnees que la table */}
            <div className="md:hidden space-y-2">
              {stats.sortedByCostDesc.map(recipe => {
                const totalCost = recipe.margin.totalCostPerPortion || recipe.margin.costPerPortion;
                const pctOfPrice = recipe.sellingPrice > 0 ? (totalCost / recipe.sellingPrice) * 100 : 0;
                return (
                  <Link
                    key={recipe.id}
                    to={`/recipes/${recipe.id}`}
                    className="block bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-3"
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex-1 min-w-0 truncate font-medium text-mono-100 dark:text-[#E5E5E5]">{recipe.name}</span>
                      <span className={`shrink-0 text-xs font-bold tabular-nums ${foodCostColor(pctOfPrice)}`}>{pctOfPrice.toFixed(1).replace('.', ',')}%</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 mt-2 text-sm">
                      <div>
                        <p className="text-xs text-[#737373] dark:text-mono-500">Food Cost</p>
                        <p className="text-[#737373] dark:text-mono-500 tabular-nums">{formatCurrency(recipe.margin.costPerPortion)}</p>
                      </div>
                      <div>
                        <p className="text-xs text-[#737373] dark:text-mono-500">Coût Total</p>
                        <p className="font-medium text-mono-100 dark:text-white tabular-nums">{formatCurrency(totalCost)}</p>
                      </div>
                    </div>
                  </Link>
                );
              })}
            </div>
          </div>

          {/* Cost by category */}
          {stats.foodCostData.length > 0 && (
            <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
              <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-4">
                Coût par catégorie d'ingrédient
              </h3>
              <div className="space-y-3">
                {stats.foodCostData.map(cat => {
                  const pct = stats.totalFoodCostAll > 0 ? (cat.value / stats.totalFoodCostAll) * 100 : 0;
                  return (
                    <div key={cat.name}>
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-sm font-medium text-mono-100 dark:text-white">{cat.name}</span>
                        <div className="flex items-center gap-3">
                          <span className="text-xs text-[#737373]">{pct.toFixed(0).replace('.', ',')}%</span>
                          <span className="text-sm font-bold text-mono-100 dark:text-white tabular-nums">{formatCurrency(cat.value)}</span>
                        </div>
                      </div>
                      <div className="h-2 bg-mono-950 dark:bg-[#171717] rounded-full overflow-hidden">
                        <div className="h-full rounded-full bg-teal-500 transition-all duration-500" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}

      {/* PROFITABILITY TAB */}
      {activeTab === 'profitability' && stats && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Best 5 */}
            <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
              <h3 className="text-base font-bold text-emerald-600 dark:text-emerald-400 font-satoshi mb-4">
                5 meilleures recettes
              </h3>
              <div className="space-y-3">
                {stats.sortedByMarginDesc.slice(0, 5).map((r, i) => (
                  <Link key={r.id} to={`/recipes/${r.id}`} className="flex items-center justify-between py-2 border-b border-mono-950 dark:border-mono-200/50 last:border-0 group">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-[#737373] w-4">{i + 1}</span>
                      <span className="text-sm font-medium text-mono-100 dark:text-white truncate group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">{r.name}</span>
                    </div>
                    <span className={`text-sm font-bold tabular-nums flex-shrink-0 ${marginColor(r.margin.marginPercent)}`}>
                      {r.margin.marginPercent.toFixed(1).replace('.', ',')}%
                    </span>
                  </Link>
                ))}
              </div>
            </div>

            {/* Worst 5 */}
            <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
              <h3 className="text-base font-bold text-red-600 dark:text-red-400 font-satoshi mb-4">
                5 recettes à améliorer
              </h3>
              <div className="space-y-3">
                {stats.sortedByMarginAsc.slice(0, 5).map((r, i) => (
                  <Link key={r.id} to={`/recipes/${r.id}`} className="flex items-center justify-between py-2 border-b border-mono-950 dark:border-mono-200/50 last:border-0 group">
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="text-xs font-bold text-[#737373] w-4">{i + 1}</span>
                      <span className="text-sm font-medium text-mono-100 dark:text-white truncate group-hover:text-teal-600 dark:group-hover:text-teal-400 transition-colors">{r.name}</span>
                    </div>
                    <div className="flex items-center gap-2 flex-shrink-0">
                      <span className="text-xs text-[#737373]">{formatCurrency(r.sellingPrice)}</span>
                      <span className={`text-sm font-bold tabular-nums ${marginColor(r.margin.marginPercent)}`}>
                        {r.margin.marginPercent.toFixed(1).replace('.', ',')}%
                      </span>
                    </div>
                  </Link>
                ))}
              </div>
            </div>
          </div>

          {/* Margin distribution */}
          <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
            <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-4">
              Distribution des marges
            </h3>
            <div className="grid grid-cols-5 gap-1.5 sm:gap-3">
              {(() => {
                const buckets = [
                  { label: '< 50%', count: recipes.filter(r => r.margin.marginPercent < 50).length, color: '#dc2626' },
                  { label: '50-60%', count: recipes.filter(r => r.margin.marginPercent >= 50 && r.margin.marginPercent < 60).length, color: '#ea580c' },
                  { label: '60-70%', count: recipes.filter(r => r.margin.marginPercent >= 60 && r.margin.marginPercent < 70).length, color: '#d97706' },
                  { label: '70-80%', count: recipes.filter(r => r.margin.marginPercent >= 70 && r.margin.marginPercent < 80).length, color: '#65a30d' },
                  { label: '> 80%', count: recipes.filter(r => r.margin.marginPercent >= 80).length, color: '#059669' },
                ];
                const maxCount = Math.max(1, ...buckets.map(b => b.count));
                return buckets.map(bucket => {
                  const height = Math.max((bucket.count / maxCount) * 80, 4);
                  return (
                    <div key={bucket.label} className="flex flex-col items-center gap-2">
                      <div className="w-full h-20 flex items-end justify-center">
                        <div
                          className="w-full max-w-[40px] rounded-t-md transition-all duration-500"
                          style={{ height: `${height}px`, backgroundColor: bucket.color }}
                        />
                      </div>
                      <span className="text-lg font-black text-mono-100 dark:text-white tabular-nums">{bucket.count}</span>
                      <span className="text-xs text-[#737373] dark:text-mono-500">{bucket.label}</span>
                    </div>
                  );
                });
              })()}
            </div>
          </div>
        </div>
      )}

      {/* P&L TAB */}
      {activeTab === 'pnl' && (
        <div className="space-y-6">
          {/* Period selector */}
          <div className="flex gap-2">
            {(['week', 'month', 'year'] as const).map(p => (
              <button
                key={p}
                onClick={() => setPnlPeriod(p)}
                aria-pressed={pnlPeriod === p}
                className={`px-4 py-2 min-h-[44px] text-sm font-medium rounded-lg transition-all
                  ${pnlPeriod === p
                    ? 'bg-mono-100 dark:bg-white text-white dark:text-black'
                    : 'bg-white dark:bg-mono-50 text-[#737373] border border-mono-900 dark:border-mono-200 hover:text-[#525252]'
                  }`}
              >
                {p === 'week' ? t('dashboard.week') : p === 'month' ? t('dashboard.month') : t('dashboard.year')}
              </button>
            ))}
          </div>

          {pnlLoading ? (
            <LoadingState label={t('dashboard.pnlLoading')} />
          ) : pnlData ? (
            <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
              <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-6">{t('dashboard.compteResultat')}</h3>
              <div className="space-y-4">
                {/* CA */}
                <div className="flex items-center justify-between py-3 border-b border-mono-900 dark:border-mono-200">
                  <span className="text-sm font-medium text-mono-100 dark:text-white">{t('dashboard.chiffreAffaires')}</span>
                  <span className="text-lg font-black text-mono-100 dark:text-white tabular-nums">{formatCurrency(pnlData.revenue)}</span>
                </div>
                {/* Food cost */}
                <div className="flex items-center justify-between py-3 border-b border-mono-900 dark:border-mono-200">
                  <div>
                    <span className="text-sm font-medium text-mono-100 dark:text-white">{t('dashboard.coutMatieres')}</span>
                    <span className="text-xs text-[#737373] ml-2">{pnlData.foodCostPercent}% {t('dashboard.ofRevenue')}</span>
                  </div>
                  <span className="text-lg font-bold text-red-600 dark:text-red-400 tabular-nums">- {formatCurrency(pnlData.foodCost)}</span>
                </div>
                {/* Labor cost */}
                {pnlData.laborCost > 0 && (
                  <div className="flex items-center justify-between py-3 border-b border-mono-900 dark:border-mono-200">
                    <div>
                      <span className="text-sm font-medium text-mono-100 dark:text-white">{t('dashboard.coutMainOeuvre')}</span>
                      <span className="text-xs text-[#737373] ml-2">{pnlData.laborCostPercent}% {t('dashboard.ofRevenue')}</span>
                    </div>
                    <span className="text-lg font-bold text-red-600 dark:text-red-400 tabular-nums">- {formatCurrency(pnlData.laborCost)}</span>
                  </div>
                )}
                {/* Gross margin */}
                <div className={`flex items-center justify-between py-4 rounded-xl px-4 ${
                  pnlData.grossMargin >= 0 ? 'bg-emerald-50 dark:bg-emerald-900/10' : 'bg-red-50 dark:bg-red-900/10'
                }`}>
                  <div>
                    <span className="text-sm font-bold text-mono-100 dark:text-white">{t('dashboard.margebrute')}</span>
                    <span className={`text-xs ml-2 font-bold ${pnlData.grossMargin >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                      {pnlData.grossMarginPercent}%
                    </span>
                  </div>
                  <span className={`text-xl font-black tabular-nums ${pnlData.grossMargin >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                    {formatCurrency(pnlData.grossMargin)}
                  </span>
                </div>
              </div>
            </div>
          ) : stats ? (
            /* Fallback P&L from local recipe data */
            <div className="rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black p-6">
              <h3 className="text-base font-bold text-mono-100 dark:text-white font-satoshi mb-6">{t('dashboard.pnlLocalEstimation')}</h3>
              <div className="space-y-4">
                <div className="flex items-center justify-between py-3 border-b border-mono-900 dark:border-mono-200">
                  <span className="text-sm text-mono-100 dark:text-white">{t('dashboard.coutParPortion')}</span>
                  <span className="text-lg font-bold text-mono-100 dark:text-white tabular-nums">{formatCurrency(stats.avgTotalCost)}</span>
                </div>
                <div className="flex items-center justify-between py-3 border-b border-mono-900 dark:border-mono-200">
                  <span className="text-sm text-mono-100 dark:text-white">{t('dashboard.foodCostMoyen')}</span>
                  <span className={`text-lg font-bold tabular-nums ${foodCostColor(stats.avgFoodCostPct)}`}>{stats.avgFoodCostPct.toFixed(1).replace('.', ',')}%</span>
                </div>
                <div className={`flex items-center justify-between py-4 rounded-xl px-4 ${marginBg(stats.avgMargin)}`}>
                  <span className="text-sm font-bold text-mono-100 dark:text-white">{t('dashboard.avgMargin')}</span>
                  <span className={`text-xl font-black tabular-nums ${marginColor(stats.avgMargin)}`}>{stats.avgMargin.toFixed(1).replace('.', ',')}%</span>
                </div>
              </div>
            </div>
          ) : null}
        </div>
      )}

      {/* No stats fallback for margin/cost/profitability tabs */}
      {activeTab !== 'overview' && activeTab !== 'pnl' && !stats && (
        <div className="text-center py-16 rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-black">
          <ChefHat className="w-12 h-12 mx-auto text-[#737373] dark:text-mono-400 mb-3" aria-hidden="true" />
          <p className="text-sm text-[#737373]">{t('dashboard.addRecipesForAnalysis')}</p>
          <Link to="/recipes?action=new" className="inline-flex items-center gap-1.5 px-4 py-2 mt-4 bg-mono-100 dark:bg-white text-white dark:text-black text-sm font-medium rounded-xl">
            <Plus className="w-4 h-4" aria-hidden="true" /> {t('dashboard.createRecipe')}
          </Link>
        </div>
      )}

      {/* ── WEEKLY AI REPORT MODAL ──────────────────────────────────────── */}
      {/* ── WIDGET PICKER MODAL ────────────────────────────────────── */}
      {widgetPickerOpen && (
        <WidgetPickerModal
          visible={widgetLayout.visible}
          order={widgetLayout.order}
          onSave={handleSaveLayout}
          onClose={() => setWidgetPickerOpen(false)}
        />
      )}

      {/* ── WEEKLY AI REPORT MODAL ──────────────────────────────────── */}
      {reportModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 no-print"
          onKeyDown={(e) => { if (e.key === 'Escape') setReportModalOpen(false); }}
        >
          <div className="absolute inset-0 bg-black/60 backdrop-blur-sm" onClick={() => setReportModalOpen(false)} />
          <div
            ref={reportTrapRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="weekly-report-title"
            className="relative w-full max-w-3xl max-h-[90vh] overflow-hidden bg-white dark:bg-black rounded-2xl border border-mono-900 dark:border-mono-200 shadow-2xl flex flex-col"
          >
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-mono-900 dark:border-mono-200">
              <div className="flex items-center gap-3">
                <div className="p-2 bg-mono-100 dark:bg-white rounded-lg">
                  <Sparkles className="w-5 h-5 text-white dark:text-black" aria-hidden="true" />
                </div>
                <div>
                  <h3 id="weekly-report-title" className="text-lg font-bold font-satoshi text-mono-100 dark:text-white">Rapport Hebdomadaire IA</h3>
                  {reportData?.generatedAt && (
                    <p className="text-xs text-[#737373] dark:text-mono-500">
                      {new Date(reportData.generatedAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' })}
                    </p>
                  )}
                </div>
              </div>
              <button onClick={() => setReportModalOpen(false)} aria-label="Fermer" className="p-2 rounded-lg hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors">
                <X className="w-5 h-5 text-[#737373]" aria-hidden="true" />
              </button>
            </div>

            {/* Content */}
            <div className="flex-1 overflow-y-auto px-6 py-5">
              {reportLoading ? (
                <div
                  role="status"
                  aria-live="polite"
                  aria-busy="true"
                  className="flex flex-col items-center justify-center py-20 gap-4"
                >
                  <Loader2 className="w-8 h-8 text-mono-100 dark:text-white animate-spin" aria-hidden="true" />
                  <p className="text-sm text-[#737373]">Analyse de vos données en cours...</p>
                </div>
              ) : reportData ? (
                <>
                  {reportData.keyMetrics && (
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 mb-6">
                      {[
                        { value: reportData.keyMetrics.recipeCount, label: 'Recettes' },
                        { value: `${reportData.keyMetrics.avgMargin}%`, label: 'Marge moy.' },
                        { value: `${reportData.keyMetrics.totalRevenue}${getCurrencySymbol()}`, label: 'CA semaine' },
                      ].map((m, i) => (
                        <div key={i} className="bg-mono-1000 dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-xl p-4 text-center">
                          <p className="text-2xl font-black font-satoshi text-mono-100 dark:text-white">{m.value}</p>
                          <p className="text-xs text-[#737373] mt-1">{m.label}</p>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="space-y-3">
                    {reportData.report.split('\n').filter((p: string) => p.trim()).map((paragraph: string, i: number) => (
                      <p key={i} className="text-sm leading-relaxed text-[#374151] dark:text-mono-800">{paragraph}</p>
                    ))}
                  </div>
                </>
              ) : null}
            </div>

            {/* Footer */}
            {reportData && !reportLoading && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-4 border-t border-mono-900 dark:border-mono-200 bg-mono-1000 dark:bg-mono-50">
                <p className="hidden sm:block text-xs text-[#737373]">Rapport en cache 24h</p>
                <div className="flex items-center gap-2">
                  <button onClick={copyReport} className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium rounded-lg bg-white dark:bg-[#171717] text-[#737373] dark:text-[#E5E5E5] border border-mono-900 dark:border-mono-200 hover:bg-mono-950 dark:hover:bg-mono-300 transition-colors">
                    {reportCopied ? <><Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" /> Copie !</> : <><Copy className="w-3.5 h-3.5" aria-hidden="true" /> Copier</>}
                  </button>
                  <button onClick={sendReportByEmail} disabled={reportEmailSending} className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium rounded-lg bg-white dark:bg-[#171717] text-[#737373] dark:text-[#E5E5E5] border border-mono-900 dark:border-mono-200 hover:bg-mono-950 dark:hover:bg-mono-300 transition-colors disabled:opacity-50">
                    {reportEmailSending ? <><Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" /> Envoi...</> : reportEmailSent ? <><Check className="w-3.5 h-3.5 text-emerald-500" aria-hidden="true" /> Envoyé !</> : <><Mail className="w-3.5 h-3.5" aria-hidden="true" /> Email</>}
                  </button>
                  <button onClick={() => window.print()} className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[44px] text-xs font-medium rounded-lg bg-mono-100 dark:bg-white text-white dark:text-black hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors">
                    <Download className="w-3.5 h-3.5" aria-hidden="true" /> PDF
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
