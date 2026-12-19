/**
 * Briques communes aux deux stations de pesée (2026-12-19) :
 * Station Inventaire (/station, WeighStation) et Station Recettes (/station-recettes).
 * Sorties telles quelles de WeighStation.tsx : mêmes clés localStorage, même historique partagé.
 */
import { AlertTriangle, CheckCircle2, AlertCircle } from 'lucide-react';
import { formatCurrency } from '../../utils/currency';

export type Ingredient = { id: number; name: string; unit: string; category: string; pricePerUnit: number };

export type StockMode = 'remove' | 'add' | 'set';

export type HistoryEntry = {
  ingredientName: string;
  ingredientCategory: string;
  weight: number;
  unit: string;
  timestamp: string;
  status: 'success' | 'error';
  stockAction?: StockMode;
  stockBefore?: number;
  stockAfter?: number;
  recipeId?: number;
  recipeName?: string;
};

// ── Recipe types ──
export type RecipeIngredient = {
  id: number;
  ingredientId: number;
  quantity: number;
  wastePercent: number;
  ingredient: Ingredient;
};

export type Recipe = {
  id: number;
  name: string;
  category: string;
  sellingPrice: number;
  nbPortions: number;
  ingredients: RecipeIngredient[];
};

// ── Recipe weighing session ──
export type RecipeWeighEntry = {
  ingredientId: number;
  ingredientName: string;
  targetQty: number;
  actualQty: number | null;
  unit: string;
  pricePerUnit: number;
  status: 'pending' | 'weighed';
};

export type RecipeSession = {
  recipeId: number;
  recipeName: string;
  entries: RecipeWeighEntry[];
  startedAt: string;
};

// ── Tare Profile ──
export type TareProfile = {
  id: string;
  name: string;
  weightGrams: number;
};

export const DEFAULT_TARE_PROFILES: TareProfile[] = [
  { id: 'gn1-1', name: 'Bac GN 1/1', weightGrams: 850 },
  { id: 'bol-inox', name: 'Bol inox', weightGrams: 320 },
  { id: 'assiette', name: 'Assiette', weightGrams: 450 },
  { id: 'bac-gn-1-2', name: 'Bac GN 1/2', weightGrams: 520 },
  { id: 'saladier', name: 'Saladier', weightGrams: 680 },
];

// Clé de catégorie sans accent ni casse : « Légumes » et « Legumes » sont la même catégorie.
export function cleCategorie(cat: string) {
  return (cat || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
}

// Libellé affiché, accentué, pour les catégories connues.
export const LIBELLES_CATEGORIE: Record<string, string> = {
  'viandes': 'Viandes',
  'poissons': 'Poissons',
  'legumes': 'Légumes',
  'fruits': 'Fruits',
  'produits laitiers': 'Produits laitiers',
  'epicerie': 'Épicerie',
  'autres': 'Autres',
};

export function libelleCategorie(cat: string) {
  return LIBELLES_CATEGORIE[cleCategorie(cat)] ?? cat;
}

export const CATEGORY_COLORS: Record<string, string> = {
  'viandes': 'bg-red-50 dark:bg-red-500/20 text-red-700 dark:text-red-300 border-red-200 dark:border-red-500/30',
  'poissons': 'bg-teal-50 dark:bg-teal-500/20 text-teal-700 dark:text-teal-300 border-teal-200 dark:border-teal-500/30',
  'legumes': 'bg-green-50 dark:bg-green-500/20 text-green-700 dark:text-green-300 border-green-200 dark:border-green-500/30',
  'fruits': 'bg-yellow-50 dark:bg-yellow-500/20 text-yellow-800 dark:text-yellow-300 border-yellow-200 dark:border-yellow-500/30',
  'produits laitiers': 'bg-orange-50 dark:bg-orange-500/20 text-orange-700 dark:text-orange-300 border-orange-200 dark:border-orange-500/30',
  'epicerie': 'bg-purple-50 dark:bg-purple-500/20 text-purple-700 dark:text-purple-300 border-purple-200 dark:border-purple-500/30',
};

export function getCategoryColor(cat: string) {
  return CATEGORY_COLORS[cleCategorie(cat)] ?? 'bg-[#F5F5F5] dark:bg-[#171717] text-[#525252] dark:text-[#A3A3A3] border-[#E5E7EB] dark:border-[#262626]';
}

// Prix à la française : virgule décimale (« 2,80 € »).
export function formatEuros(montant: number) {
  return formatCurrency(montant).replace('.', ',');
}

// Scale gives kg, convert to target unit
export function convertWeight(kg: number, unit: string): number {
  switch (unit.toLowerCase()) {
    case 'g': return Math.round(kg * 1000);
    case 'kg': return Math.round(kg * 1000) / 1000;
    case 'l': return Math.round(kg * 100) / 100;
    case 'cl': return Math.round(kg * 1000) / 10;
    case 'ml': return Math.round(kg * 1000 * 10);
    default: return Math.round(kg * 1000) / 1000;
  }
}

// localStorage persistence for history
export const HISTORY_KEY = 'weighstation_history';
export const TARE_PROFILES_KEY = 'weighstation_tare_profiles';
export const SCALE_PROFILES_KEY = 'weighstation_scale_profiles';
export const RECIPE_SESSIONS_KEY = 'weighstation_recipe_sessions';
export const RECENT_INGREDIENTS_KEY = 'weighstation_recent_ingredients';

export function loadRecentIngredients(): number[] {
  try {
    const raw = localStorage.getItem(RECENT_INGREDIENTS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export function saveRecentIngredients(ids: number[]) {
  localStorage.setItem(RECENT_INGREDIENTS_KEY, JSON.stringify(ids.slice(0, 5)));
}

export function addToRecent(id: number) {
  const recent = loadRecentIngredients().filter(rid => rid !== id);
  recent.unshift(id);
  saveRecentIngredients(recent.slice(0, 5));
}

export function loadHistory(): HistoryEntry[] {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export function saveHistory(entries: HistoryEntry[]) {
  localStorage.setItem(HISTORY_KEY, JSON.stringify(entries.slice(0, 200)));
}

export function loadTareProfiles(): TareProfile[] {
  try {
    const raw = localStorage.getItem(TARE_PROFILES_KEY);
    return raw ? JSON.parse(raw) : DEFAULT_TARE_PROFILES;
  } catch { return DEFAULT_TARE_PROFILES; }
}

export function saveTareProfiles(profiles: TareProfile[]) {
  localStorage.setItem(TARE_PROFILES_KEY, JSON.stringify(profiles));
}

export function loadRecipeSessions(): RecipeSession[] {
  try {
    const raw = localStorage.getItem(RECIPE_SESSIONS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch { return []; }
}

export function saveRecipeSessions(sessions: RecipeSession[]) {
  localStorage.setItem(RECIPE_SESSIONS_KEY, JSON.stringify(sessions.slice(0, 100)));
}

// ── Accuracy color helpers ──
export function getAccuracyColor(target: number, actual: number): 'green' | 'amber' | 'red' {
  if (target <= 0) return 'green';
  const diff = Math.abs(actual - target) / target;
  if (diff <= 0.05) return 'green';
  if (diff <= 0.15) return 'amber';
  return 'red';
}

export function getAccuracyClasses(color: 'green' | 'amber' | 'red') {
  switch (color) {
    case 'green': return 'text-emerald-400 bg-emerald-900/30 border-emerald-500/30';
    case 'amber': return 'text-amber-400 bg-amber-900/30 border-amber-500/30';
    case 'red': return 'text-red-400 bg-red-900/30 border-red-500/30';
  }
}

export function getAccuracyIcon(color: 'green' | 'amber' | 'red') {
  switch (color) {
    case 'green': return CheckCircle2;
    case 'amber': return AlertTriangle;
    case 'red': return AlertCircle;
  }
}
