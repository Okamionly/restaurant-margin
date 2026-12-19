import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus, Pencil, Trash2, Search, ArrowUpDown, Printer, Loader2, Check, ChevronDown, ChevronUp, X, BookOpen, Scale, Package, Euro, Tag, Truck, TrendingUp, TrendingDown, CheckSquare, BarChart3, Bell, AlertTriangle, Minus, Flame, CheckCircle, Download, Upload, SlidersHorizontal, Filter, Percent, ShoppingBasket } from 'lucide-react';
import SearchBar, { type SearchSuggestion } from '../components/SearchBar';
import FilterPanel, { type FilterDef, type FilterValues } from '../components/FilterPanel';
import { LineChart, Line, XAxis, YAxis, Tooltip, ResponsiveContainer, ReferenceLine } from 'recharts';
import { searchCatalog, type CatalogProduct } from '../data/productCatalog';
import { fetchIngredients, createIngredient, updateIngredient, deleteIngredient, fetchSuppliers, createSupplier, fetchInventory, addToInventory, restockInventoryItem, updateInventoryItem, fetchPriceHistory } from '../services/api';
import type { Ingredient, Supplier, InventoryItem } from '../types';
import { INGREDIENT_CATEGORIES, UNITS, ALLERGENS } from '../types';
import { suggererIngredients, FAMILLES, type Suggestion, type IngredientEncyclo } from '../utils/encyclopedie';
import { useToast } from '../hooks/useToast';
import { useUndoDelete } from '../hooks/useUndoDelete';
import { useTranslation } from '../hooks/useTranslation';
import { useRestaurant } from '../hooks/useRestaurant';
import { isInSeason } from '../data/seasons';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import WeighModal from '../components/WeighModal';
import IngredientAvatar from '../components/IngredientAvatar';
import { formatCurrency, getCurrencySymbol } from '../utils/currency';
import { updateOnboardingStep } from '../components/OnboardingWizard';
import FoodIllustration from '../components/FoodIllustration';
import LoadingState from '../components/LoadingState';
import ErrorState from '../components/ErrorState';

// ── Price alert helpers (localStorage) ─────────────────────────────────
interface PriceAlert {
  ingredientId: number;
  threshold: number;
}

function getPriceAlerts(): PriceAlert[] {
  try {
    return JSON.parse(localStorage.getItem('restaumargin_price_alerts') || '[]');
  } catch { return []; }
}

function setPriceAlert(ingredientId: number, threshold: number) {
  const alerts = getPriceAlerts().filter(a => a.ingredientId !== ingredientId);
  if (threshold > 0) alerts.push({ ingredientId, threshold });
  localStorage.setItem('restaumargin_price_alerts', JSON.stringify(alerts));
}

function removePriceAlert(ingredientId: number) {
  const alerts = getPriceAlerts().filter(a => a.ingredientId !== ingredientId);
  localStorage.setItem('restaumargin_price_alerts', JSON.stringify(alerts));
}

function getAlertForIngredient(ingredientId: number): number | null {
  const alert = getPriceAlerts().find(a => a.ingredientId === ingredientId);
  return alert ? alert.threshold : null;
}

// ── Price history response type ────────────────────────────────────────
interface PriceHistoryResponse {
  data: { date: string; price: number }[];
  minPrice: number;
  maxPrice: number;
  avgPrice: number;
  currentPrice: number;
  trend: 'up' | 'down' | 'stable';
  volatility: number;
  supplierPrices: { supplierId: number | null; supplierName: string; price: number }[];
}

// ── Category color mapping ─────────────────────────────────────────────
const CATEGORY_COLORS: Record<string, { border: string; bg: string; text: string; darkBorder: string; darkBg: string }> = {
  'Viandes': { border: 'border-red-400', bg: 'bg-red-50', text: 'text-red-700', darkBorder: 'dark:border-red-800', darkBg: 'dark:bg-red-950/30' },
  'Poissons & Fruits de mer': { border: 'border-blue-400', bg: 'bg-blue-50', text: 'text-blue-700', darkBorder: 'dark:border-blue-800', darkBg: 'dark:bg-blue-950/30' },
  'Légumes': { border: 'border-green-400', bg: 'bg-green-50', text: 'text-green-700', darkBorder: 'dark:border-green-800', darkBg: 'dark:bg-green-950/30' },
  'Fruits': { border: 'border-orange-400', bg: 'bg-orange-50', text: 'text-orange-700', darkBorder: 'dark:border-orange-800', darkBg: 'dark:bg-orange-950/30' },
  'Produits laitiers': { border: 'border-yellow-400', bg: 'bg-yellow-50', text: 'text-yellow-700', darkBorder: 'dark:border-yellow-800', darkBg: 'dark:bg-yellow-950/30' },
  'Épices & Condiments': { border: 'border-amber-400', bg: 'bg-amber-50', text: 'text-amber-700', darkBorder: 'dark:border-amber-800', darkBg: 'dark:bg-amber-950/30' },
  'Féculents & Céréales': { border: 'border-lime-400', bg: 'bg-lime-50', text: 'text-lime-700', darkBorder: 'dark:border-lime-800', darkBg: 'dark:bg-lime-950/30' },
  'Huiles & Matières grasses': { border: 'border-yellow-500', bg: 'bg-yellow-50', text: 'text-yellow-700', darkBorder: 'dark:border-yellow-700', darkBg: 'dark:bg-yellow-950/30' },
  'Boissons': { border: 'border-cyan-400', bg: 'bg-cyan-50', text: 'text-cyan-700', darkBorder: 'dark:border-cyan-800', darkBg: 'dark:bg-cyan-950/30' },
  'Autres': { border: 'border-gray-400', bg: 'bg-gray-50', text: 'text-gray-700', darkBorder: 'dark:border-gray-700', darkBg: 'dark:bg-gray-900/30' },
};

// ── Supplier badge colors (hash-based) ─────────────────────────────────
const SUPPLIER_BADGE_COLORS = [
  { bg: 'bg-violet-100 dark:bg-violet-900/30', text: 'text-violet-700 dark:text-violet-300', hover: 'hover:bg-violet-200 dark:hover:bg-violet-900/50' },
  { bg: 'bg-sky-100 dark:bg-sky-900/30', text: 'text-sky-700 dark:text-sky-300', hover: 'hover:bg-sky-200 dark:hover:bg-sky-900/50' },
  { bg: 'bg-rose-100 dark:bg-rose-900/30', text: 'text-rose-700 dark:text-rose-300', hover: 'hover:bg-rose-200 dark:hover:bg-rose-900/50' },
  { bg: 'bg-emerald-100 dark:bg-emerald-900/30', text: 'text-emerald-700 dark:text-emerald-300', hover: 'hover:bg-emerald-200 dark:hover:bg-emerald-900/50' },
  { bg: 'bg-amber-100 dark:bg-amber-900/30', text: 'text-amber-700 dark:text-amber-300', hover: 'hover:bg-amber-200 dark:hover:bg-amber-900/50' },
  { bg: 'bg-teal-100 dark:bg-teal-900/30', text: 'text-teal-700 dark:text-teal-300', hover: 'hover:bg-teal-200 dark:hover:bg-teal-900/50' },
  { bg: 'bg-indigo-100 dark:bg-indigo-900/30', text: 'text-indigo-700 dark:text-indigo-300', hover: 'hover:bg-indigo-200 dark:hover:bg-indigo-900/50' },
  { bg: 'bg-pink-100 dark:bg-pink-900/30', text: 'text-pink-700 dark:text-pink-300', hover: 'hover:bg-pink-200 dark:hover:bg-pink-900/50' },
];

function getSupplierBadgeColor(name: string) {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = name.charCodeAt(i) + ((hash << 5) - hash);
  }
  return SUPPLIER_BADGE_COLORS[Math.abs(hash) % SUPPLIER_BADGE_COLORS.length];
}

// ── CSS-only Sparkline Component ───────────────────────────────────────
function PriceSparkline({ prices }: { prices: number[] }) {
  if (prices.length < 2) return null;
  // Take last 6 values
  const pts = prices.slice(-6);
  const min = Math.min(...pts);
  const max = Math.max(...pts);
  const range = max - min || 1;
  const trending = pts[pts.length - 1] > pts[0] ? 'up' : pts[pts.length - 1] < pts[0] ? 'down' : 'stable';
  const color = trending === 'up' ? '#EF4444' : trending === 'down' ? '#10B981' : '#737373';

  // Generate SVG path
  const width = 60;
  const height = 20;
  const stepX = width / (pts.length - 1);
  const points = pts.map((p, i) => ({
    x: i * stepX,
    y: height - ((p - min) / range) * (height - 4) - 2,
  }));

  const pathD = points.map((p, i) => (i === 0 ? `M ${p.x} ${p.y}` : `L ${p.x} ${p.y}`)).join(' ');

  return (
    <svg width={width} height={height} className="inline-block ml-1.5 align-middle" viewBox={`0 0 ${width} ${height}`}>
      <path d={pathD} fill="none" stroke={color} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      {points.map((p, i) => (
        <circle key={i} cx={p.x} cy={p.y} r="2" fill={color} />
      ))}
    </svg>
  );
}

// ── Auto-categorization helper ────────────────────────────────────────
const AUTO_CATEGORY_RULES: { pattern: RegExp; category: string }[] = [
  { pattern: /poulet|boeuf|bœuf|agneau|porc|veau|canard|dinde|lapin|steak|filet|entrecote|côte|saucisse/i, category: 'Viandes' },
  { pattern: /saumon|cabillaud|thon|crevette|moule|huitre|huître|sardine|bar|lotte|sole|dorade|gambas|homard|langoustine|poulpe|calmar/i, category: 'Poissons & Fruits de mer' },
  { pattern: /tomate|carotte|oignon|salade|courgette|pomme de terre|aubergine|poivron|brocoli|chou|navet|radis|concombre|haricot vert|epinard|épinard|asperge|artichaut|fenouil|celeri|céleri|betterave|petit pois/i, category: 'Légumes' },
  { pattern: /pomme|fraise|citron|orange|banane|mangue|framboise|myrtille|poire|peche|pêche|abricot|cerise|kiwi|ananas|melon|pastèque|raisin|figue/i, category: 'Fruits' },
  { pattern: /lait|creme|crème|beurre|fromage|yaourt|yogourt|mascarpone|mozzarella|parmesan|gruyere|gruyère|emmental|ricotta|cheddar|roquefort|chevre|chèvre/i, category: 'Produits laitiers' },
  { pattern: /farine|huile|sel|poivre|sucre|riz|pates|pâtes|semoule|quinoa|boulgour|polenta|maïzena|levure|chapelure|amidon/i, category: 'Féculents & Céréales' },
  { pattern: /huile d'olive|huile de tournesol|huile de colza|beurre clarifie|saindoux|margarine|graisse/i, category: 'Huiles & Matières grasses' },
  { pattern: /cumin|paprika|curry|curcuma|cannelle|muscade|gingembre|safran|thym|romarin|basilic|persil|coriandre|ciboulette|aneth|oregano|origan|laurier|estragon|menthe|vanille|vinaigre|moutarde|ketchup|mayonnaise|sauce soja|tabasco/i, category: 'Épices & Condiments' },
  { pattern: /eau|jus|vin|biere|bière|cafe|café|the|thé|sirop|soda|limonade|lait d'amande|lait de coco/i, category: 'Boissons' },
];

function suggestCategory(name: string): string | null {
  const trimmed = name.trim().toLowerCase();
  if (!trimmed) return null;
  for (const rule of AUTO_CATEGORY_RULES) {
    if (rule.pattern.test(trimmed)) return rule.category;
  }
  return null;
}

// ── Price change calculation helper ───────────────────────────────────
function computePriceChange(prices: number[]): { direction: 'up' | 'down' | 'stable'; percent: number } | null {
  if (!prices || prices.length < 2) return null;
  const oldest = prices[0];
  const latest = prices[prices.length - 1];
  if (oldest === 0) return null;
  const pct = ((latest - oldest) / oldest) * 100;
  if (Math.abs(pct) < 0.5) return { direction: 'stable', percent: 0 };
  return { direction: pct > 0 ? 'up' : 'down', percent: Math.abs(pct) };
}

// ── Price Watch helpers (localStorage) ─────────────────────────────────
const PRICE_WATCH_KEY = 'restaumargin_price_watch';

function getWatchedIngredientIds(): Set<number> {
  try {
    const raw = localStorage.getItem(PRICE_WATCH_KEY);
    return raw ? new Set(JSON.parse(raw)) : new Set();
  } catch { return new Set(); }
}

function saveWatchedIngredientIds(ids: Set<number>) {
  localStorage.setItem(PRICE_WATCH_KEY, JSON.stringify([...ids]));
}

const emptyForm = { name: '', unit: 'kg', pricePerUnit: '', supplier: '', supplierId: null as number | null, category: 'Légumes', allergens: [] as string[], barcode: '' };

type SortKey = 'name' | 'category' | 'pricePerUnit' | 'unit' | 'supplier';
type SortDir = 'asc' | 'desc';

export default function Ingredients() {
  const navigate = useNavigate();
  const { showToast } = useToast();
  const { deleteWithUndo } = useUndoDelete();
  const { t } = useTranslation();
  const { selectedRestaurant, loading: restaurantLoading } = useRestaurant();
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState(false);
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());
  const [bulkCategoryOpen, setBulkCategoryOpen] = useState(false);
  const [bulkSupplierOpen, setBulkSupplierOpen] = useState(false);

  // Bulk price update
  const [showBulkPriceModal, setShowBulkPriceModal] = useState(false);
  const [bulkPricePercent, setBulkPricePercent] = useState('');
  const [bulkPriceDirection, setBulkPriceDirection] = useState<'increase' | 'decrease'>('increase');

  // Delete confirm
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);
  const [showBulkDeleteConfirm, setShowBulkDeleteConfirm] = useState(false);

  // Weigh modal
  const [weighTarget, setWeighTarget] = useState<Ingredient | null>(null);
  const [inventoryItems, setInventoryItems] = useState<InventoryItem[]>([]);

  // New: form enhancements state
  const [saving, setSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [formErrors, setFormErrors] = useState<Record<string, boolean>>({});
  const [nameQuery, setNameQuery] = useState('');
  const [showNameSuggestions, setShowNameSuggestions] = useState(false);
  const [supplierQuery, setSupplierQuery] = useState('');
  const [showSupplierDropdown, setShowSupplierDropdown] = useState(false);
  const [showNewSupplierForm, setShowNewSupplierForm] = useState(false);
  const [newSupplierName, setNewSupplierName] = useState('');
  const nameInputRef = useRef<HTMLInputElement>(null);
  const supplierDropdownRef = useRef<HTMLDivElement>(null);
  const nameDropdownRef = useRef<HTMLDivElement>(null);

  // Price history state (edit form mini-chart)
  const [priceHistory, setPriceHistory] = useState<{ date: string; price: number }[]>([]);
  const [priceHistoryLoading, setPriceHistoryLoading] = useState(false);

  // Price tracker modal state
  const [trackerIngredient, setTrackerIngredient] = useState<Ingredient | null>(null);
  const [trackerData, setTrackerData] = useState<PriceHistoryResponse | null>(null);
  const [trackerLoading, setTrackerLoading] = useState(false);
  const [trackerPeriod, setTrackerPeriod] = useState<30 | 90 | 365>(30);
  const [alertInput, setAlertInput] = useState('');
  const [alertsChecked, setAlertsChecked] = useState(false);

  // Advanced filters (via FilterPanel)
  const [advancedFilters, setAdvancedFilters] = useState<FilterValues>({
    supplier: '',
    price: { min: '', max: '' },
    unit: '',
    allergen: [],
  });

  // Price watch (tracked ingredients)
  const [watchedIds, setWatchedIds] = useState<Set<number>>(getWatchedIngredientIds);

  // All-ingredient price histories for sparklines (simple simulation from updatedAt)
  const [allPriceHistories, setAllPriceHistories] = useState<Record<number, number[]>>({});

  // Last price for edited ingredient
  const lastPrice = useMemo(() => {
    if (!editingId) return null;
    const ing = ingredients.find((i) => i.id === editingId);
    return ing ? ing.pricePerUnit : null;
  }, [editingId, ingredients]);

  // Suppliers from database
  const filteredSuppliersList = useMemo(() => {
    if (!supplierQuery.trim()) return suppliers;
    const q = supplierQuery.toLowerCase();
    return suppliers.filter((s) => s.name.toLowerCase().includes(q));
  }, [suppliers, supplierQuery]);

  // Name suggestions from existing ingredients (for duplicate detection)
  const nameSuggestions = useMemo(() => {
    if (!nameQuery || nameQuery.length < 2) return [];
    const q = nameQuery.toLowerCase();
    return ingredients.filter((i) => i.name.toLowerCase().includes(q)).slice(0, 5);
  }, [nameQuery, ingredients]);

  // Catalog suggestions (new products with reference prices)
  // Encyclopédie de cuisine (chargée à la demande) : suggestions de noms pour un nouvel ingrédient
  const [encycloSugg, setEncycloSugg] = useState<Suggestion[]>([]);
  useEffect(() => {
    if (editingId || nameQuery.trim().length < 2) { setEncycloSugg([]); return; }
    let actif = true;
    suggererIngredients(nameQuery, 6).then((r) => { if (actif) setEncycloSugg(r); }).catch(() => {});
    return () => { actif = false; };
  }, [nameQuery, editingId]);
  function choisirEncyclo(e: IngredientEncyclo) {
    const categorie = FAMILLES[e.f]?.categorie;
    setForm((prev) => ({
      ...prev,
      name: e.n,
      unit: (UNITS as readonly string[]).includes(e.u) ? e.u : prev.unit,
      category: categorie && (INGREDIENT_CATEGORIES as readonly string[]).includes(categorie) ? categorie : prev.category,
      allergens: e.a?.length ? e.a.filter((a) => (ALLERGENS as readonly string[]).includes(a)) : prev.allergens,
    }));
    setNameQuery(e.n);
    setShowNameSuggestions(false);
  }

  const catalogSuggestions = useMemo(() => {
    if (!nameQuery || nameQuery.length < 2) return [];
    const existingNames = new Set(ingredients.map(i => i.name.toLowerCase()));
    return searchCatalog(nameQuery, 10).filter(p => !existingNames.has(p.name.toLowerCase()));
  }, [nameQuery, ingredients]);

  // Entrées d'encyclopédie qui ne doublonnent ni un ingrédient existant ni le catalogue de prix
  const encycloVisibles = useMemo(() => {
    const deja = new Set([...ingredients.map(i => i.name), ...catalogSuggestions.map(p => p.name)].map(n => n.toLowerCase()));
    return encycloSugg.filter(s => !deja.has(s.ingredient.n.toLowerCase()));
  }, [encycloSugg, ingredients, catalogSuggestions]);

  // KPI summary values
  const summaryStats = useMemo(() => {
    const total = ingredients.length;
    const avgPrice = total > 0
      ? ingredients.reduce((sum, i) => sum + i.pricePerUnit, 0) / total
      : 0;
    const catPrices: Record<string, { sum: number; count: number }> = {};
    ingredients.forEach((i) => {
      if (!catPrices[i.category]) catPrices[i.category] = { sum: 0, count: 0 };
      catPrices[i.category].sum += i.pricePerUnit;
      catPrices[i.category].count += 1;
    });
    let expensiveCat = '—';
    let maxAvg = 0;
    Object.entries(catPrices).forEach(([cat, { sum, count }]) => {
      const avg = sum / count;
      if (avg > maxAvg) { maxAvg = avg; expensiveCat = cat; }
    });
    const uniqueSuppliers = new Set(ingredients.filter((i) => i.supplierId).map((i) => i.supplierId)).size;
    return { total, avgPrice, expensiveCat, uniqueSuppliers };
  }, [ingredients]);

  // Category counts for pill filters
  const categoryCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    ingredients.forEach((i) => {
      counts[i.category] = (counts[i.category] || 0) + 1;
    });
    return counts;
  }, [ingredients]);

  // Category summary cards data
  const categorySummaries = useMemo(() => {
    const data: Record<string, { count: number; totalSpend: number; avgPrice: number }> = {};
    ingredients.forEach((i) => {
      if (!data[i.category]) data[i.category] = { count: 0, totalSpend: 0, avgPrice: 0 };
      data[i.category].count += 1;
      data[i.category].totalSpend += i.pricePerUnit;
    });
    Object.keys(data).forEach((cat) => {
      data[cat].avgPrice = data[cat].count > 0 ? data[cat].totalSpend / data[cat].count : 0;
    });
    return data;
  }, [ingredients]);

  // Cost alert: detect ingredients with >10% price increase (simulated via updatedAt recency)
  const costAlertIds = useMemo(() => {
    const alertSet = new Set<number>();
    const stableSet = new Set<number>();
    ingredients.forEach((ing) => {
      const history = allPriceHistories[ing.id];
      if (history && history.length >= 2) {
        const oldest = history[0];
        const latest = history[history.length - 1];
        const pctChange = oldest > 0 ? ((latest - oldest) / oldest) * 100 : 0;
        if (pctChange > 10) {
          alertSet.add(ing.id);
        } else {
          stableSet.add(ing.id);
        }
      } else {
        stableSet.add(ing.id);
      }
    });
    return { alertIds: alertSet, stableIds: stableSet };
  }, [ingredients, allPriceHistories]);

  // Close dropdowns on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (supplierDropdownRef.current && !supplierDropdownRef.current.contains(e.target as Node)) {
        setShowSupplierDropdown(false);
      }
      if (nameDropdownRef.current && !nameDropdownRef.current.contains(e.target as Node)) {
        setShowNameSuggestions(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  useEffect(() => {
    if (restaurantLoading || !selectedRestaurant) return;
    loadIngredients();
  }, [selectedRestaurant, restaurantLoading]);

  // Fetch price history when editing an ingredient
  useEffect(() => {
    if (!editingId) {
      setPriceHistory([]);
      return;
    }
    setPriceHistoryLoading(true);
    // La route renvoie { data, minPrice, ... } quand ingredientId est fourni :
    // c'est data qui porte les points de la mini-courbe.
    fetchPriceHistory<PriceHistoryResponse>({ ingredientId: editingId })
      .then((r) => setPriceHistory(Array.isArray(r?.data) ? r.data : []))
      .catch(() => setPriceHistory([]))
      .finally(() => setPriceHistoryLoading(false));
  }, [editingId]);

  // Mini-courbes : UN seul appel pour tout le restaurant, regroupe ici par
  // ingredient (auparavant une requete par ingredient, jusqu'a 231 par chargement).
  useEffect(() => {
    if (ingredients.length === 0) return;
    fetchPriceHistory<{ ingredientId: number; price: number }[]>({ period: 90 })
      .then((rows) => {
        const histories: Record<number, number[]> = {};
        for (const r of Array.isArray(rows) ? rows : []) {
          (histories[r.ingredientId] ||= []).push(r.price);
        }
        setAllPriceHistories(histories);
      })
      .catch((e) => console.warn('[Ingrédients] historique des prix :', e?.message));
  }, [ingredients]);

  async function loadIngredients() {
    try {
      const [data, sups, inv] = await Promise.all([fetchIngredients(), fetchSuppliers(), fetchInventory().catch(() => [] as InventoryItem[])]);
      setIngredients(data);
      setSuppliers(sups);
      setInventoryItems(inv);
      setLoadError(false);
      // Check price alerts once per session
      if (!alertsChecked) {
        setAlertsChecked(true);
        const alerts = getPriceAlerts();
        for (const alert of alerts) {
          const ing = data.find((i: Ingredient) => i.id === alert.ingredientId);
          if (ing && ing.pricePerUnit > alert.threshold) {
            showToast(
              `Alerte prix : ${ing.name} a ${ing.pricePerUnit.toFixed(2).replace('.', ',')} € (seuil: ${alert.threshold.toFixed(2).replace('.', ',')} €)`,
              'error'
            );
          }
        }
      }
    } catch {
      setLoadError(true);
      showToast(t('ingredients.loadError'), 'error');
    } finally {
      setLoading(false);
    }
  }

  // Fetch enhanced price history for the tracker modal
  async function fetchTrackerData(ingredientId: number, period: number) {
    setTrackerLoading(true);
    try {
      setTrackerData(await fetchPriceHistory<PriceHistoryResponse>({ ingredientId, period }));
    } catch {
      setTrackerData(null);
    } finally {
      setTrackerLoading(false);
    }
  }

  // Open price tracker modal
  function openPriceTracker(ing: Ingredient) {
    setTrackerIngredient(ing);
    setTrackerPeriod(30);
    setAlertInput(String(getAlertForIngredient(ing.id) || ''));
    fetchTrackerData(ing.id, 30);
  }

  // Change period in tracker
  function changeTrackerPeriod(period: 30 | 90 | 365) {
    setTrackerPeriod(period);
    if (trackerIngredient) {
      fetchTrackerData(trackerIngredient.id, period);
    }
  }

  // Save alert threshold
  function saveAlertThreshold() {
    if (!trackerIngredient) return;
    const val = parseFloat(alertInput);
    if (val > 0) {
      setPriceAlert(trackerIngredient.id, val);
      showToast(t('ingredients.alertSet').replace('{name}', trackerIngredient.name).replace('{price}', val.toFixed(2)), 'success');
    } else {
      removePriceAlert(trackerIngredient.id);
      showToast(t('ingredients.alertRemoved').replace('{name}', trackerIngredient.name), 'success');
    }
  }

  // Smart search suggestions
  const searchSuggestions = useMemo<SearchSuggestion[]>(() => {
    if (!search.trim()) return [];
    const q = search.toLowerCase();
    return ingredients
      .filter((i) => i.name.toLowerCase().includes(q))
      .slice(0, 8)
      .map((i) => ({
        id: `ing-${i.id}`,
        label: i.name,
        category: 'Ingredients',
        icon: ShoppingBasket,
        onSelect: () => setSearch(i.name),
      }));
  }, [search, ingredients]);

  // Filter definitions for FilterPanel
  const ingredientFilterDefs = useMemo<FilterDef[]>(() => [
    {
      key: 'supplier',
      label: 'Fournisseur',
      type: 'select',
      placeholder: 'Tous les fournisseurs',
      options: suppliers.map((s) => ({ value: s.name, label: s.name })),
    },
    {
      key: 'price',
      label: 'Fourchette de prix',
      type: 'range',
      step: 0.01,
      unit: getCurrencySymbol(),
    },
    {
      key: 'unit',
      label: 'Unite',
      type: 'select',
      placeholder: 'Toutes les unites',
      options: UNITS.map((u) => ({ value: u, label: u })),
    },
    {
      key: 'allergen',
      label: 'Allergenes',
      type: 'tags',
      options: ALLERGENS.map((a) => ({ value: a, label: a })),
    },
  ], [suppliers]);

  const filtered = useMemo(() => {
    const filterSupplier = advancedFilters.supplier || '';
    const filterPriceMin = advancedFilters.price?.min || '';
    const filterPriceMax = advancedFilters.price?.max || '';
    const filterUnit = advancedFilters.unit || '';
    const filterAllergens: string[] = advancedFilters.allergen || [];

    let result = ingredients.filter((i) => {
      const q = search.toLowerCase();
      const matchSearch = i.name.toLowerCase().includes(q) ||
        (i.supplier && i.supplier.toLowerCase().includes(q)) ||
        (i.supplierRef?.name && i.supplierRef.name.toLowerCase().includes(q)) ||
        i.category.toLowerCase().includes(q);
      const matchCategory = !filterCategory || i.category === filterCategory;
      const matchSupplier = !filterSupplier || (i.supplierRef?.name || i.supplier || '').toLowerCase().includes(filterSupplier.toLowerCase());
      const matchPriceMin = !filterPriceMin || i.pricePerUnit >= parseFloat(filterPriceMin);
      const matchPriceMax = !filterPriceMax || i.pricePerUnit <= parseFloat(filterPriceMax);
      const matchUnit = !filterUnit || i.unit === filterUnit;
      const matchAllergen = filterAllergens.length === 0 || filterAllergens.some((a) => (i as any).allergens?.includes(a));
      return matchSearch && matchCategory && matchSupplier && matchPriceMin && matchPriceMax && matchUnit && matchAllergen;
    });
    result.sort((a, b) => {
      let aVal: string | number = a[sortKey as keyof typeof a] as string | number;
      let bVal: string | number = b[sortKey as keyof typeof b] as string | number;
      if (typeof aVal === 'string') aVal = (aVal || '').toLowerCase();
      if (typeof bVal === 'string') bVal = (bVal || '').toLowerCase();
      if (aVal < bVal) return sortDir === 'asc' ? -1 : 1;
      if (aVal > bVal) return sortDir === 'asc' ? 1 : -1;
      return 0;
    });
    return result;
  }, [ingredients, search, filterCategory, sortKey, sortDir, advancedFilters]);

  function togglePriceWatch(id: number) {
    const updated = new Set(watchedIds);
    if (updated.has(id)) {
      updated.delete(id);
    } else {
      updated.add(id);
    }
    setWatchedIds(updated);
    saveWatchedIngredientIds(updated);
  }

  // Get watched ingredients list
  const watchedIngredients = useMemo(() => {
    return ingredients.filter(i => watchedIds.has(i.id));
  }, [ingredients, watchedIds]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) {
      setSortDir(sortDir === 'asc' ? 'desc' : 'asc');
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  }

  function openNew() {
    setForm(emptyForm);
    setEditingId(null);
    setFormErrors({});
    setNameQuery('');
    setSupplierQuery('');
    setShowNewSupplierForm(false);
    setShowForm(true);
  }

  function openEdit(ing: Ingredient) {
    const supplierName = ing.supplier || ing.supplierRef?.name || '';
    const supplierIdVal = ing.supplierId || ing.supplierRef?.id || null;
    setForm({
      name: ing.name,
      unit: ing.unit,
      pricePerUnit: String(ing.pricePerUnit),
      supplier: supplierName,
      supplierId: supplierIdVal,
      category: ing.category,
      allergens: ing.allergens || [],
      barcode: ing.barcode || '',
    });
    setEditingId(ing.id);
    setFormErrors({});
    setNameQuery(ing.name);
    setSupplierQuery(supplierName);
    setShowNewSupplierForm(false);
    setShowForm(true);
  }

  function toggleAllergen(allergen: string) {
    setForm((prev) => ({
      ...prev,
      allergens: prev.allergens.includes(allergen)
        ? prev.allergens.filter((a) => a !== allergen)
        : [...prev.allergens, allergen],
    }));
  }

  // Handle name change with autocomplete + auto-categorization
  function handleNameChange(value: string) {
    setNameQuery(value);
    // Auto-suggest category based on ingredient name keywords
    const suggested = suggestCategory(value);
    if (suggested && !editingId) {
      setForm({ ...form, name: value, category: suggested });
    } else {
      setForm({ ...form, name: value });
    }
    setShowNameSuggestions(value.length >= 2);
    if (formErrors.name && value.trim()) {
      setFormErrors((prev) => ({ ...prev, name: false }));
    }
  }

  // Auto-fill unit and category when selecting an existing ingredient name
  function selectNameSuggestion(ing: Ingredient) {
    setForm({
      ...form,
      name: ing.name,
      unit: ing.unit,
      category: ing.category,
    });
    setNameQuery(ing.name);
    setShowNameSuggestions(false);
  }

  // Auto-fill from catalog product (new product with reference price)
  function selectCatalogProduct(product: CatalogProduct) {
    setForm({
      ...form,
      name: product.name,
      unit: product.unit,
      pricePerUnit: String(product.prixMoy),
      category: product.category,
    });
    setNameQuery(product.name);
    setShowNameSuggestions(false);
  }

  // Supplier selection
  function selectSupplier(sup: Supplier) {
    setForm({ ...form, supplier: sup.name, supplierId: sup.id });
    setSupplierQuery(sup.name);
    setShowSupplierDropdown(false);
  }

  function handleSupplierInputChange(value: string) {
    setSupplierQuery(value);
    const match = suppliers.find((s) => s.name.toLowerCase() === value.toLowerCase());
    setForm({ ...form, supplier: value, supplierId: match ? match.id : null });
    setShowSupplierDropdown(true);
  }

  async function addNewSupplier() {
    if (!newSupplierName.trim()) return;
    try {
      const newSup = await createSupplier({ name: newSupplierName.trim(), phone: null, email: null, address: null, city: null, postalCode: null, region: null, country: 'France', siret: null, website: null, notes: null, categories: [], contactName: null, delivery: false, minOrder: null, paymentTerms: null, whatsappPhone: null });
      setSuppliers([...suppliers, newSup]);
      setForm({ ...form, supplier: newSup.name, supplierId: newSup.id });
      setSupplierQuery(newSup.name);
      setShowNewSupplierForm(false);
      setNewSupplierName('');
      setShowSupplierDropdown(false);
      showToast(t('ingredients.supplierCreated'), 'success');
    } catch {
      showToast(t('ingredients.supplierCreateError'), 'error');
    }
  }

  // Keyboard shortcut: Enter to save (handled by form), Escape handled by Modal
  const handleFormKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      const formEl = (e.target as HTMLElement).closest('form');
      if (formEl) formEl.requestSubmit();
    }
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();

    // Validation
    const errors: Record<string, boolean> = {};
    if (!form.name.trim()) errors.name = true;
    if (!form.pricePerUnit || parseFloat(form.pricePerUnit) <= 0) errors.pricePerUnit = true;
    if (!form.unit) errors.unit = true;
    if (!form.category) errors.category = true;

    if (Object.keys(errors).length > 0) {
      setFormErrors(errors);
      return;
    }

    setFormErrors({});
    setSaving(true);

    const data = {
      name: form.name,
      unit: form.unit,
      pricePerUnit: parseFloat(form.pricePerUnit),
      supplier: form.supplier || null,
      supplierId: form.supplierId,
      category: form.category,
      allergens: form.allergens,
      barcode: form.barcode || null,
    };

    try {
      if (editingId) {
        await updateIngredient(editingId, data);
      } else {
        await createIngredient(data);
        updateOnboardingStep('ingredientAdded', true);
      }
      setSaveSuccess(true);
      setTimeout(() => {
        setSaveSuccess(false);
        setShowForm(false);
        showToast(editingId ? t('ingredients.ingredientUpdated') : t('ingredients.ingredientCreated'), 'success');
        loadIngredients();
      }, 600);
    } catch {
      showToast(t('ingredients.saveError'), 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleDeleteConfirm() {
    if (!deleteTarget) return;
    // Snapshot the ingredient before deleting for undo
    const targetIng = ingredients.find((i) => i.id === deleteTarget);
    setDeleteTarget(null);
    if (!targetIng) return;

    await deleteWithUndo({
      deleteFn: () => deleteIngredient(deleteTarget),
      restoreFn: () =>
        createIngredient({
          name: targetIng.name,
          unit: targetIng.unit,
          pricePerUnit: targetIng.pricePerUnit,
          supplier: targetIng.supplier,
          supplierId: targetIng.supplierId,
          category: targetIng.category,
          allergens: targetIng.allergens,
          barcode: targetIng.barcode,
        }),
      itemLabel: targetIng.name,
      onDeleted: () => loadIngredients(),
      onRestored: () => loadIngredients(),
    });
  }

  // Weigh and add to inventory
  function openWeigh(ing: Ingredient) {
    setWeighTarget(ing);
  }

  async function handleWeighComplete(data: { weight: number; mode: 'set' | 'add' }) {
    if (!weighTarget) return;
    try {
      const valueStr = weighTarget.pricePerUnit > 0
        ? ` (${formatCurrency(data.weight * weighTarget.pricePerUnit)})`
        : '';
      const invItem = inventoryItems.find(i => i.ingredientId === weighTarget.id);
      if (invItem) {
        if (data.mode === 'set') {
          await updateInventoryItem(invItem.id, { currentStock: data.weight });
          showToast(t('ingredients.stockUpdated').replace('{weight}', String(data.weight)).replace('{unit}', weighTarget.unit).replace('{value}', valueStr), 'success');
        } else {
          await restockInventoryItem(invItem.id, data.weight);
          showToast(t('ingredients.stockUpdated').replace('{weight}', String(data.weight)).replace('{unit}', weighTarget.unit).replace('{value}', valueStr), 'success');
        }
      } else {
        await addToInventory({
          ingredientId: weighTarget.id,
          currentStock: data.weight,
          minStock: 0,
          unit: weighTarget.unit,
        });
        showToast(t('ingredients.addedToInventory').replace('{weight}', String(data.weight)).replace('{unit}', weighTarget.unit).replace('{name}', weighTarget.name).replace('{value}', valueStr), 'success');
      }
      setWeighTarget(null);
      loadIngredients();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : t('ingredients.inventoryError');
      showToast(message, 'error');
    }
  }

  // ── Bulk selection helpers ───────────────────────────────────────────
  function toggleSelectOne(id: number) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selectedIds.size === filtered.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filtered.map((i) => i.id)));
    }
  }

  async function bulkDelete() {
    const ids = Array.from(selectedIds);
    try {
      await Promise.all(ids.map((id) => deleteIngredient(id)));
      showToast(t('ingredients.bulkDeleted').replace('{count}', String(ids.length)), 'success');
      setSelectedIds(new Set());
      setShowBulkDeleteConfirm(false);
      loadIngredients();
    } catch {
      showToast(t('ingredients.deleteError'), 'error');
      setShowBulkDeleteConfirm(false);
    }
  }

  async function bulkChangeCategory(category: string) {
    const ids = Array.from(selectedIds);
    try {
      await Promise.all(ids.map((id) => updateIngredient(id, { category })));
      showToast(t('ingredients.bulkCategoryChanged').replace('{count}', String(ids.length)), 'success');
      setSelectedIds(new Set());
      setBulkCategoryOpen(false);
      loadIngredients();
    } catch {
      showToast(t('ingredients.saveError'), 'error');
    }
  }

  async function bulkChangeSupplier(supplierId: number, supplierName: string) {
    const ids = Array.from(selectedIds);
    try {
      await Promise.all(ids.map((id) => updateIngredient(id, { supplierId, supplier: supplierName })));
      showToast(t('ingredients.bulkSupplierAssigned').replace('{count}', String(ids.length)), 'success');
      setSelectedIds(new Set());
      setBulkSupplierOpen(false);
      loadIngredients();
    } catch {
      showToast(t('ingredients.saveError'), 'error');
    }
  }

  // ── Bulk Price Update ─────────────────────────────────────────────
  function openBulkPriceUpdate() {
    setBulkPricePercent('');
    setBulkPriceDirection('increase');
    setShowBulkPriceModal(true);
  }

  const bulkPricePreview = useMemo(() => {
    const pct = parseFloat(bulkPricePercent);
    if (isNaN(pct) || pct <= 0) return [];
    const ids = Array.from(selectedIds);
    return ids.map((id) => {
      const ing = ingredients.find(i => i.id === id);
      if (!ing) return null;
      const multiplier = bulkPriceDirection === 'increase' ? (1 + pct / 100) : (1 - pct / 100);
      const newPrice = Math.max(0, ing.pricePerUnit * multiplier);
      return { id: ing.id, name: ing.name, oldPrice: ing.pricePerUnit, newPrice, unit: ing.unit };
    }).filter(Boolean) as { id: number; name: string; oldPrice: number; newPrice: number; unit: string }[];
  }, [selectedIds, ingredients, bulkPricePercent, bulkPriceDirection]);

  async function applyBulkPriceUpdate() {
    if (bulkPricePreview.length === 0) return;
    try {
      await Promise.all(bulkPricePreview.map(item =>
        updateIngredient(item.id, { pricePerUnit: Math.round(item.newPrice * 100) / 100 })
      ));
      showToast(t('ingredients.bulkPriceUpdated').replace('{count}', String(bulkPricePreview.length)), 'success');
      setShowBulkPriceModal(false);
      setSelectedIds(new Set());
      loadIngredients();
    } catch {
      showToast(t('ingredients.saveError'), 'error');
    }
  }

  // ── Export CSV ────────────────────────────────────────────────────
  function exportCSV() {
    const header = ['Nom', 'Categorie', 'Prix unitaire', 'Unite', 'Fournisseur', 'Allergenes', 'Code-barres'];
    const rows = ingredients.map(ing => [
      ing.name,
      ing.category,
      ing.pricePerUnit.toFixed(2),
      ing.unit,
      ing.supplierRef?.name || ing.supplier || '',
      (ing.allergens || []).join('; '),
      ing.barcode || '',
    ]);
    const csvContent = [header, ...rows].map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['﻿' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ingredients_restaumargin_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(t('ingredients.csvExported').replace('{count}', String(ingredients.length)), 'success');
  }

  // ── Export Selected CSV ─────────────────────────────────────────────
  function exportSelectedCSV() {
    if (selectedIds.size === 0) return;
    const header = ['Nom', 'Categorie', 'Prix unitaire', 'Unite', 'Fournisseur', 'Allergenes', 'Code-barres'];
    const selectedIngs = ingredients.filter(ing => selectedIds.has(ing.id));
    const rows = selectedIngs.map(ing => [
      ing.name,
      ing.category,
      ing.pricePerUnit.toFixed(2),
      ing.unit,
      ing.supplierRef?.name || ing.supplier || '',
      (ing.allergens || []).join('; '),
      ing.barcode || '',
    ]);
    const csvContent = [header, ...rows].map(row => row.map(cell => `"${String(cell).replace(/"/g, '""')}"`).join(';')).join('\n');
    const blob = new Blob(['﻿' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `selection_ingredients_${new Date().toISOString().split('T')[0]}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(t('ingredients.csvExported').replace('{count}', String(selectedIngs.length)), 'success');
  }

  function downloadCSVTemplate() {
    const header = ['Nom', 'Categorie', 'Prix unitaire', 'Unite', 'Fournisseur', 'Allergenes', 'Code-barres'];
    const exampleRow = ['Tomate cerise', 'Legumes', '3.50', 'kg', 'Metro', 'Aucun', ''];
    const csvContent = [header, exampleRow].map(row => row.map(cell => `"${cell}"`).join(';')).join('\n');
    const blob = new Blob(['﻿' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'template_ingredients_restaumargin.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  function handleImportClick() {
    fileInputRef.current?.click();
  }

  // Check if any advanced filter is active (kept for backward compat)
  const hasAdvancedFilters = !!(advancedFilters.supplier || advancedFilters.price?.min || advancedFilters.price?.max || advancedFilters.unit || (advancedFilters.allergen?.length > 0));

  function clearAdvancedFilters() {
    setAdvancedFilters({ supplier: '', price: { min: '', max: '' }, unit: '', allergen: [] });
  }

  function SortHeader({ label, field }: { label: string; field: SortKey }) {
    return (
      <button onClick={() => toggleSort(field)} className="flex items-center gap-1 font-medium hover:text-mono-100 dark:hover:text-white">
        {label}
        <ArrowUpDown aria-hidden="true" className={`w-3 h-3 ${sortKey === field ? 'text-mono-100 dark:text-white' : 'text-[#737373] dark:text-mono-500'}`} />
      </button>
    );
  }

  if (loading) return <LoadingState label={t('ingredients.loading')} />;
  if (loadError) return <ErrorState message={t('ingredients.loadError')} onRetry={loadIngredients} />;

  return (
    <div>
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 sm:gap-4 mb-4 sm:mb-6">
        <h2 className="text-xl sm:text-2xl font-bold font-satoshi text-mono-100 dark:text-white">{t('ingredients.title')}</h2>
        <div className="flex flex-wrap gap-2 w-full sm:w-auto">
          <button onClick={exportCSV} className="hidden sm:flex btn-secondary items-center gap-2 text-sm no-print" title="Exporter CSV">
            <Download aria-hidden="true" className="w-4 h-4" /> Exporter CSV
          </button>
          <button onClick={handleImportClick} className="hidden sm:flex btn-secondary items-center gap-2 text-sm no-print" title="Importer CSV">
            <Upload aria-hidden="true" className="w-4 h-4" /> Importer CSV
          </button>
          <button onClick={() => window.print()} className="hidden sm:flex btn-secondary items-center gap-2 text-sm no-print" title={t('ingredients.printTooltip')}>
            <Printer aria-hidden="true" className="w-4 h-4" /> {t('ingredients.print')}
          </button>
          <button onClick={openNew} className="btn-primary flex items-center gap-2 flex-1 sm:flex-none justify-center">
            <Plus aria-hidden="true" className="w-4 h-4" /> {t('ingredients.add')}
          </button>
        </div>
      </div>

      {/* ── Category Summary Cards ──────────────────────────────────── */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2 sm:gap-3 mb-4 sm:mb-6">
        {INGREDIENT_CATEGORIES.filter(cat => categorySummaries[cat]).map((cat) => {
          const summary = categorySummaries[cat];
          const colors = CATEGORY_COLORS[cat] || CATEGORY_COLORS['Autres'];
          return (
            <button
              key={cat}
              onClick={() => setFilterCategory(filterCategory === cat ? '' : cat)}
              className={`${colors.bg} ${colors.darkBg} rounded-2xl border-l-4 ${colors.border} ${colors.darkBorder} p-3 text-left transition-all hover:scale-[1.02] ${filterCategory === cat ? 'ring-2 ring-mono-100 dark:ring-white' : ''}`}
            >
              <p className={`text-xs font-semibold ${colors.text} dark:text-white/70 truncate`}>{cat}</p>
              <p className="text-lg font-bold font-satoshi tabular-nums text-mono-100 dark:text-white mt-0.5">{summary.count}</p>
              <div className="flex items-center justify-between mt-1">
                <span className="text-[10px] text-[#737373] dark:text-mono-700">Moy. {summary.avgPrice.toFixed(2).replace('.', ',')}{getCurrencySymbol()}</span>
                <span className="text-[10px] text-[#737373] dark:text-mono-500">Tot. {summary.totalSpend.toFixed(0).replace('.', ',')}{getCurrencySymbol()}</span>
              </div>
            </button>
          );
        })}
      </div>

      {/* KPI Summary Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6 mb-4 sm:mb-6">
        <div className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-5 sm:p-6 flex items-center gap-2 sm:gap-3">
          <div className="p-2 sm:p-2.5 rounded-xl bg-mono-950 dark:bg-[#171717]">
            <Package aria-hidden="true" className="w-5 h-5 text-mono-100 dark:text-white" />
          </div>
          <div>
            <p className="text-xs font-general-sans text-mono-500 dark:text-mono-700">{t('ingredients.totalIngredients')}</p>
            <p className="text-xl font-bold font-satoshi tabular-nums text-mono-100 dark:text-white">{summaryStats.total}</p>
          </div>
        </div>
        <div className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-5 sm:p-6 flex items-center gap-2 sm:gap-3">
          <div className="p-2 sm:p-2.5 rounded-xl bg-mono-950 dark:bg-[#171717]">
            <Euro aria-hidden="true" className="w-5 h-5 text-mono-100 dark:text-white" />
          </div>
          <div>
            <p className="text-xs font-general-sans text-mono-500 dark:text-mono-700">{t('ingredients.avgPrice')}</p>
            <p className="text-xl font-bold font-satoshi tabular-nums text-mono-100 dark:text-white">{summaryStats.avgPrice.toFixed(2).replace('.', ',')} {getCurrencySymbol()}</p>
          </div>
        </div>
        <div className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-5 sm:p-6 flex items-center gap-2 sm:gap-3">
          <div className="p-2 sm:p-2.5 rounded-xl bg-mono-950 dark:bg-[#171717]">
            <Tag aria-hidden="true" className="w-5 h-5 text-mono-100 dark:text-white" />
          </div>
          <div>
            <p className="text-xs font-general-sans text-mono-500 dark:text-mono-700">{t('ingredients.expensiveCategory')}</p>
            <p className="text-lg font-bold font-satoshi text-mono-100 dark:text-white truncate">{summaryStats.expensiveCat}</p>
          </div>
        </div>
        <div className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-5 sm:p-6 flex items-center gap-2 sm:gap-3">
          <div className="p-2 sm:p-2.5 rounded-xl bg-mono-950 dark:bg-[#171717]">
            <Truck aria-hidden="true" className="w-5 h-5 text-mono-100 dark:text-white" />
          </div>
          <div>
            <p className="text-xs font-general-sans text-mono-500 dark:text-mono-700">{t('ingredients.linkedSuppliers')}</p>
            <p className="text-xl font-bold font-satoshi tabular-nums text-mono-100 dark:text-white">{summaryStats.uniqueSuppliers}</p>
          </div>
        </div>
      </div>

      {/* ── Prix Surveilles Section ───────────────────────────────────── */}
      {watchedIngredients.length > 0 && (
        <div className="mb-4 sm:mb-6">
          <div className="flex items-center gap-2 mb-3">
            <div className="w-7 h-7 rounded-lg bg-teal-600 flex items-center justify-center">
              <Bell aria-hidden="true" className="w-3.5 h-3.5 text-white" />
            </div>
            <h3 className="text-sm font-bold text-mono-100 dark:text-white">Prix surveilles</h3>
            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-teal-100 dark:bg-teal-900/30 text-teal-700 dark:text-teal-300">
              {watchedIngredients.length}
            </span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 sm:gap-3">
            {watchedIngredients.map(ing => {
              const sparklinePrices = allPriceHistories[ing.id];
              const change = computePriceChange(sparklinePrices);
              const hasAlert = change && change.direction !== 'stable';
              return (
                <div
                  key={ing.id}
                  className={`relative bg-white dark:bg-mono-50 rounded-xl border p-3 flex items-center gap-3 transition-all ${hasAlert ? 'border-red-300 dark:border-red-800 shadow-sm shadow-red-100 dark:shadow-red-950/20' : 'border-mono-900 dark:border-mono-200'}`}
                >
                  {hasAlert && (
                    <div className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-red-500 flex items-center justify-center animate-pulse">
                      <AlertTriangle aria-hidden="true" className="w-2.5 h-2.5 text-white" />
                    </div>
                  )}
                  <IngredientAvatar name={ing.name} category={ing.category} size="sm" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-semibold text-mono-100 dark:text-white truncate">{ing.name}</span>
                    </div>
                    <div className="flex items-center gap-1.5 mt-0.5">
                      <span className="text-xs font-mono text-[#737373] dark:text-mono-700">{ing.pricePerUnit.toFixed(2).replace('.', ',')} {getCurrencySymbol()}/{ing.unit}</span>
                      {change && change.direction !== 'stable' && (
                        <span
                          aria-label={`Prix en ${change.direction === 'up' ? 'hausse' : 'baisse'} de ${change.percent.toFixed(1).replace('.', ',')}%`}
                          className={`inline-flex items-center gap-0.5 text-[9px] font-bold px-1.5 py-0.5 rounded-full ${
                            change.direction === 'up'
                              ? 'text-red-600 bg-red-50 dark:bg-red-950/40 dark:text-red-400'
                              : 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400'
                          }`}
                        >
                          {change.direction === 'up' ? <TrendingUp className="w-2.5 h-2.5" aria-hidden="true" /> : <TrendingDown className="w-2.5 h-2.5" aria-hidden="true" />}
                          <span aria-hidden="true">{change.percent.toFixed(1).replace('.', ',')}%</span>
                        </span>
                      )}
                    </div>
                  </div>
                  {sparklinePrices && <PriceSparkline prices={sparklinePrices} />}
                  <button
                    onClick={() => togglePriceWatch(ing.id)}
                    className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-md text-teal-500 hover:bg-teal-50 dark:hover:bg-teal-900/20 transition-colors flex-shrink-0"
                    title="Retirer de la surveillance"
                  >
                    <X aria-hidden="true" className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* ── Smart Search + Advanced Filters ─────────────────────────── */}
      <div className="mb-3 space-y-2">
        <div className="flex gap-2">
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder={t('ingredients.searchPlaceholder') + ', catégorie, fournisseur...'}
            pageKey="ingredients"
            suggestions={searchSuggestions}
            className="flex-1"
          />
        </div>
        <FilterPanel
          filters={ingredientFilterDefs}
          values={advancedFilters}
          onFilterChange={setAdvancedFilters}
          presetKey="ingredients"
        />
      </div>

      {/* Category pill filters */}
      <div className="flex flex-wrap gap-2 mb-4">
        <button
          onClick={() => setFilterCategory('')}
          className={`px-3 py-1.5 min-h-[44px] inline-flex items-center justify-center rounded-full text-sm font-medium transition-colors ${
            !filterCategory
              ? 'bg-mono-100 dark:bg-white text-white dark:text-black'
              : 'bg-mono-950 dark:bg-[#171717] text-[#737373] dark:text-mono-700 hover:bg-mono-900 dark:hover:bg-mono-300'
          }`}
        >
          {t('ingredients.allCategories')} ({ingredients.length})
        </button>
        {INGREDIENT_CATEGORIES.map((cat) => (
          <button
            key={cat}
            onClick={() => setFilterCategory(filterCategory === cat ? '' : cat)}
            className={`px-3 py-1.5 min-h-[44px] inline-flex items-center justify-center rounded-full text-sm font-medium transition-colors ${
              filterCategory === cat
                ? 'bg-mono-100 dark:bg-white text-white dark:text-black'
                : 'bg-mono-950 dark:bg-[#171717] text-[#737373] dark:text-mono-700 hover:bg-mono-900 dark:hover:bg-mono-300'
            }`}
          >
            {cat} ({categoryCounts[cat] || 0})
          </button>
        ))}
      </div>

      {/* ── Import/Export bar (mobile) ──────────────────────────────── */}
      <div className="flex sm:hidden gap-2 mb-3">
        <button onClick={exportCSV} className="flex-1 btn-secondary flex items-center justify-center gap-2 text-xs">
          <Download aria-hidden="true" className="w-3.5 h-3.5" /> Exporter
        </button>
        <button onClick={handleImportClick} className="flex-1 btn-secondary flex items-center justify-center gap-2 text-xs">
          <Upload aria-hidden="true" className="w-3.5 h-3.5" /> Importer
        </button>
      </div>

      {/* Table */}
      {/* Ordinateur (>= lg) : tableau dense. Catégorie, Tendance, Unité et Statut ont leur colonne dès xl ;
          entre lg et xl ils sont repliés dans les cellules Nom et Prix (aucune information retirée). */}
      <div className="hidden lg:block bg-white dark:bg-mono-50 rounded-2xl shadow overflow-x-auto border border-mono-900 dark:border-mono-200">
        <table className="w-full text-sm tabular-nums">
          <thead className="bg-mono-1000 dark:bg-mono-50 text-[#737373] dark:text-mono-700 text-left">
            <tr>
              <th scope="col" className="px-3 py-3 w-10">
                <input
                  type="checkbox"
                  checked={filtered.length > 0 && selectedIds.size === filtered.length}
                  onChange={toggleSelectAll}
                  className="w-4 h-4 rounded accent-mono-100 dark:accent-white cursor-pointer"
                  aria-label="Tout sélectionner"
                />
              </th>
              <th scope="col" className="px-3 py-3"><SortHeader label={t('ingredients.nameColumn')} field="name" /></th>
              <th scope="col" className="px-3 py-3 hidden xl:table-cell"><SortHeader label={t('ingredients.categoryColumn')} field="category" /></th>
              <th scope="col" className="px-3 py-3"><SortHeader label={t('ingredients.unitPriceColumn')} field="pricePerUnit" /></th>
              <th scope="col" className="px-3 py-3 font-medium text-xs hidden xl:table-cell">Tendance</th>
              <th scope="col" className="px-3 py-3 hidden xl:table-cell"><SortHeader label={t('ingredients.unitColumn')} field="unit" /></th>
              <th scope="col" className="px-3 py-3"><SortHeader label={t('ingredients.supplierColumn')} field="supplier" /></th>
              <th scope="col" className="px-3 py-3 font-medium text-xs hidden xl:table-cell">Statut</th>
              <th scope="col" className="px-3 py-3 font-medium">{t('ingredients.actionsColumn')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-mono-900 dark:divide-mono-200">
            {filtered.length === 0 ? (
              ingredients.length === 0 ? (
                <tr>
                  <td colSpan={9} className="p-0">
                    <div className="py-16 px-6 flex flex-col items-center text-center">
                      <div className="mb-4">
                        <FoodIllustration recipeName="tomate" size="lg" />
                      </div>
                      <h3 className="text-lg font-bold text-mono-100 dark:text-white font-satoshi mb-1">
                        Ajoutez votre premier ingrédient
                      </h3>
                      <p className="text-sm text-[#737373] dark:text-mono-500 max-w-sm mb-2">
                        Commencez par ajouter vos ingrédients avec leurs prix fournisseur. L'IA peut suggerer les prix du marche.
                      </p>
                      <div className="flex flex-wrap gap-2 justify-center my-3">
                        <span className="text-xs px-3 py-1 rounded-full bg-mono-950 dark:bg-[#171717] border border-mono-900 dark:border-mono-200 text-[#737373] dark:text-mono-700">
                          Ex: Poulet (filet) — 9.50 EUR/kg
                        </span>
                        <span className="text-xs px-3 py-1 rounded-full bg-mono-950 dark:bg-[#171717] border border-mono-900 dark:border-mono-200 text-[#737373] dark:text-mono-700">
                          Ex: Tomates — 2.80 EUR/kg
                        </span>
                      </div>
                      <button
                        onClick={openNew}
                        className="mt-3 inline-flex items-center gap-2 px-5 py-2.5 bg-mono-100 dark:bg-white text-white dark:text-mono-100 text-sm font-medium rounded-xl hover:bg-[#333333] dark:hover:bg-mono-900 transition-colors"
                      >
                        <Plus aria-hidden="true" className="w-4 h-4" /> Ajouter un ingrédient
                      </button>
                    </div>
                  </td>
                </tr>
              ) : (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-[#737373] dark:text-mono-500">
                    {t('ingredients.noResults')}
                  </td>
                </tr>
              )
            ) : (
              filtered.map((ing) => {
                const supplierName = ing.supplierRef?.name || ing.supplier || '';
                const badgeColor = supplierName ? getSupplierBadgeColor(supplierName) : null;
                const sparklinePrices = allPriceHistories[ing.id];
                const isAlert = costAlertIds.alertIds.has(ing.id);
                const isStable = costAlertIds.stableIds.has(ing.id);

                return (
                  <tr key={ing.id} className={`hover:bg-mono-1000 dark:hover:bg-mono-50 ${selectedIds.has(ing.id) ? 'bg-mono-950 dark:bg-[#171717]' : ''}`}>
                    <td className="px-3 py-3">
                      <input
                        type="checkbox"
                        checked={selectedIds.has(ing.id)}
                        onChange={() => toggleSelectOne(ing.id)}
                        className="w-4 h-4 rounded accent-mono-100 dark:accent-white cursor-pointer"
                        aria-label={`Sélectionner ${ing.name}`}
                      />
                    </td>
                    <td className="px-3 py-3 font-medium text-mono-100 dark:text-white">
                      <div className="flex items-center gap-2.5">
                        <IngredientAvatar name={ing.name} category={ing.category} size="sm" />
                        <span className="min-w-0">
                          {ing.name}
                          {isInSeason(ing.name) && (
                            <span className="ml-1 text-xs text-emerald-500" title="Produit de saison">&#127807;</span>
                          )}
                          {/* Entre lg et xl : catégorie, unité et statut repliés sous le nom */}
                          <span className="xl:hidden mt-1 flex flex-wrap items-center gap-1.5 font-normal">
                            <span className="px-2 py-0.5 rounded-full text-[11px] bg-mono-950 dark:bg-[#171717] text-mono-100 dark:text-white">{ing.category}</span>
                            <span className="text-[11px] text-[#737373] dark:text-mono-700">{ing.unit}</span>
                            {isAlert ? (
                              <span className="inline-flex text-red-500" title="Prix en hausse >10%"><Flame aria-hidden="true" className="w-3.5 h-3.5" /></span>
                            ) : isStable ? (
                              <span className="inline-flex text-emerald-500" title="Prix stable"><CheckCircle aria-hidden="true" className="w-3.5 h-3.5" /></span>
                            ) : null}
                          </span>
                        </span>
                      </div>
                    </td>
                    <td className="px-3 py-3 hidden xl:table-cell">
                      <span className="px-2 py-1 rounded-full text-xs bg-mono-950 dark:bg-[#171717] text-mono-100 dark:text-white">{ing.category}</span>
                    </td>
                    <td className="px-3 py-3">
                      <button
                        onClick={() => openPriceTracker(ing)}
                        className="inline-flex items-center gap-1.5 font-mono text-[#737373] dark:text-mono-700 hover:text-mono-100 dark:hover:text-white transition-colors group"
                        title="Voir l'historique des prix"
                      >
                        {ing.pricePerUnit.toFixed(2).replace('.', ',')} {getCurrencySymbol()}
                        {/* Price change indicator */}
                        {(() => {
                          const change = computePriceChange(allPriceHistories[ing.id]);
                          if (!change || change.direction === 'stable') return null;
                          return (
                            <span
                              aria-label={`Prix en ${change.direction === 'up' ? 'hausse' : 'baisse'} de ${change.percent.toFixed(1).replace('.', ',')}%`}
                              className={`inline-flex items-center gap-0.5 text-[10px] font-semibold ml-1 px-1.5 py-0.5 rounded-full ${
                                change.direction === 'up'
                                  ? 'text-red-600 bg-red-50 dark:bg-red-950/40 dark:text-red-400'
                                  : 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400'
                              }`}
                            >
                              {change.direction === 'up' ? <TrendingUp className="w-3 h-3" aria-hidden="true" /> : <TrendingDown className="w-3 h-3" aria-hidden="true" />}
                              <span aria-hidden="true">{change.percent.toFixed(1).replace('.', ',')}%</span>
                            </span>
                          );
                        })()}
                        <BarChart3 aria-hidden="true" className="w-3.5 h-3.5 opacity-0 group-hover:opacity-100 transition-opacity" />
                        {getAlertForIngredient(ing.id) !== null && (
                          <Bell aria-hidden="true" className={`w-3 h-3 ${ing.pricePerUnit > (getAlertForIngredient(ing.id) || 0) ? 'text-red-500' : 'text-[#737373] dark:text-mono-500'}`} />
                        )}
                      </button>
                      {/* Entre lg et xl : la tendance passe sous le prix */}
                      {sparklinePrices && sparklinePrices.length >= 2 && (
                        <div className="xl:hidden mt-1">
                          <PriceSparkline prices={sparklinePrices} />
                        </div>
                      )}
                    </td>
                    {/* Sparkline */}
                    <td className="px-3 py-3 hidden xl:table-cell">
                      {sparklinePrices && sparklinePrices.length >= 2 ? (
                        <PriceSparkline prices={sparklinePrices} />
                      ) : (
                        <span className="text-[10px] text-[#737373] dark:text-mono-500">--</span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-[#737373] dark:text-mono-700 hidden xl:table-cell">{ing.unit}</td>
                    {/* Supplier Badge */}
                    <td className="px-3 py-3">
                      {supplierName && badgeColor ? (
                        <button
                          onClick={() => navigate('/suppliers')}
                          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-medium transition-colors ${badgeColor.bg} ${badgeColor.text} ${badgeColor.hover}`}
                          title={`Voir le fournisseur : ${supplierName}`}
                        >
                          <Truck aria-hidden="true" className="w-3 h-3 flex-shrink-0" />
                          {supplierName}
                        </button>
                      ) : (
                        <span className="text-[#737373] dark:text-mono-500 italic text-xs">{t('ingredients.notAssigned')}</span>
                      )}
                    </td>
                    {/* Cost Alert */}
                    <td className="px-3 py-3 hidden xl:table-cell">
                      {isAlert ? (
                        <span className="inline-flex items-center gap-1 text-red-500" title="Prix en hausse >10%">
                          <Flame aria-hidden="true" className="w-4 h-4" />
                        </span>
                      ) : isStable ? (
                        <span className="inline-flex items-center gap-1 text-emerald-500" title="Prix stable">
                          <CheckCircle aria-hidden="true" className="w-4 h-4" />
                        </span>
                      ) : (
                        <span className="text-[#737373] dark:text-mono-500">
                          <Minus aria-hidden="true" className="w-4 h-4" />
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      {/* Entre lg et xl : 4 boutons en carré 2×2 pour tenir sans défilement */}
                      <div className="grid grid-cols-2 xl:flex gap-0.5 w-max">
                        <button
                          onClick={() => togglePriceWatch(ing.id)}
                          className={`p-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded transition-colors ${watchedIds.has(ing.id) ? 'bg-teal-100 dark:bg-teal-900/30' : 'hover:bg-teal-50 dark:hover:bg-teal-900/20'}`}
                          title={watchedIds.has(ing.id) ? 'Retirer la surveillance' : 'Surveiller le prix'}
                          aria-label={watchedIds.has(ing.id) ? 'Ne plus surveiller' : 'Surveiller le prix'}
                        >
                          <Bell aria-hidden="true" className={`w-4 h-4 ${watchedIds.has(ing.id) ? 'text-teal-600 dark:text-teal-400 fill-teal-600 dark:fill-teal-400' : 'text-[#737373] dark:text-mono-500'}`} />
                        </button>
                        <button onClick={() => openWeigh(ing)} className="p-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/30" title={t('ingredients.weighTooltip')} aria-label="Peser l'ingrédient">
                          <Scale aria-hidden="true" className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                        </button>
                        <button onClick={() => openEdit(ing)} className="p-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded hover:bg-mono-950 dark:hover:bg-[#171717]" title={t('ingredients.editTooltip')} aria-label="Modifier l'ingrédient">
                          <Pencil aria-hidden="true" className="w-4 h-4 text-[#737373] dark:text-mono-700" />
                        </button>
                        <button onClick={() => setDeleteTarget(ing.id)} className="p-2.5 min-w-[44px] min-h-[44px] flex items-center justify-center rounded hover:bg-red-100 dark:hover:bg-red-900/30" title={t('ingredients.deleteTooltip')} aria-label="Supprimer l'ingrédient">
                          <Trash2 aria-hidden="true" className="w-4 h-4 text-red-500" />
                        </button>
                      </div>
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>

      {/* Téléphone et tablette (< lg) : une carte par ingrédient, 2 colonnes dès sm */}
      <div className="lg:hidden grid grid-cols-1 sm:grid-cols-2 gap-2 tabular-nums">
        {filtered.length === 0 ? (
          <div className="sm:col-span-2 py-12 px-4 flex flex-col items-center text-center bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200">
            {ingredients.length === 0 ? (
              <>
                <FoodIllustration recipeName="tomate" size="lg" />
                <h3 className="text-lg font-bold text-mono-100 dark:text-white font-satoshi mb-1 mt-3">Ajoutez votre premier ingrédient</h3>
                <p className="text-sm text-[#737373] dark:text-mono-500 max-w-sm mb-3">Commencez par ajouter vos ingrédients avec leurs prix fournisseur.</p>
                <button onClick={openNew} className="inline-flex items-center gap-2 px-5 py-2.5 bg-mono-100 dark:bg-white text-white dark:text-mono-100 text-sm font-medium rounded-xl hover:bg-[#333333] dark:hover:bg-mono-900 transition-colors">
                  <Plus aria-hidden="true" className="w-4 h-4" /> Ajouter un ingrédient
                </button>
              </>
            ) : (
              <span className="text-[#737373] dark:text-mono-500 text-sm">{t('ingredients.noResults')}</span>
            )}
          </div>
        ) : (
          filtered.map((ing) => {
            const supplierName = ing.supplierRef?.name || ing.supplier || '';
            const badgeColor = supplierName ? getSupplierBadgeColor(supplierName) : null;
            const sparklinePrices = allPriceHistories[ing.id];
            const isAlert = costAlertIds.alertIds.has(ing.id);
            const isStable = costAlertIds.stableIds.has(ing.id);
            const change = computePriceChange(allPriceHistories[ing.id]);
            return (
              <div key={ing.id} className={`p-3 rounded-2xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-mono-50 ${selectedIds.has(ing.id) ? 'ring-2 ring-mono-100 dark:ring-white' : ''}`}>
                <div className="flex items-start gap-2.5">
                  <label className="-m-2 inline-flex items-center justify-center min-w-[40px] min-h-[40px] shrink-0 cursor-pointer">
                    <input type="checkbox" checked={selectedIds.has(ing.id)} onChange={() => toggleSelectOne(ing.id)} className="w-4 h-4 rounded accent-mono-100 dark:accent-white cursor-pointer" aria-label={`Sélectionner ${ing.name}`} />
                  </label>
                  <IngredientAvatar name={ing.name} category={ing.category} size="sm" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="font-medium text-mono-100 dark:text-white break-words">
                          {ing.name}
                          {isInSeason(ing.name) && (<span className="ml-1 text-xs text-emerald-500" title="Produit de saison">&#127807;</span>)}
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full text-[11px] bg-mono-950 dark:bg-[#171717] text-mono-100 dark:text-white">{ing.category}</span>
                          <span className="text-[11px] text-[#737373] dark:text-mono-700">{ing.unit}</span>
                          {isAlert ? (<Flame aria-hidden="true" className="w-3.5 h-3.5 text-red-500" />) : isStable ? (<CheckCircle aria-hidden="true" className="w-3.5 h-3.5 text-emerald-500" />) : null}
                        </div>
                      </div>
                      <button onClick={() => openPriceTracker(ing)} className="shrink-0 min-h-[40px] text-right font-mono text-sm text-mono-100 dark:text-white" title="Voir l'historique des prix">
                        <span className="flex items-center gap-1 justify-end">
                          {ing.pricePerUnit.toFixed(2).replace('.', ',')} {getCurrencySymbol()}
                          {getAlertForIngredient(ing.id) !== null && (<Bell aria-hidden="true" className={`w-3 h-3 ${ing.pricePerUnit > (getAlertForIngredient(ing.id) || 0) ? 'text-red-500' : 'text-[#737373] dark:text-mono-500'}`} />)}
                        </span>
                        {change && change.direction !== 'stable' && (
                          <span className={`mt-0.5 inline-flex items-center gap-0.5 text-[10px] font-semibold px-1.5 py-0.5 rounded-full ${change.direction === 'up' ? 'text-red-600 bg-red-50 dark:bg-red-950/40 dark:text-red-400' : 'text-emerald-600 bg-emerald-50 dark:bg-emerald-950/40 dark:text-emerald-400'}`}>
                            {change.direction === 'up' ? <TrendingUp aria-hidden="true" className="w-3 h-3" /> : <TrendingDown aria-hidden="true" className="w-3 h-3" />}
                            {change.percent.toFixed(1).replace('.', ',')}%
                          </span>
                        )}
                      </button>
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-2">
                      {supplierName && badgeColor ? (
                        <button onClick={() => navigate('/suppliers')} className={`inline-flex items-center gap-1.5 px-3 min-h-[40px] rounded-full text-xs font-medium transition-colors min-w-0 ${badgeColor.bg} ${badgeColor.text} ${badgeColor.hover}`} title={`Voir le fournisseur : ${supplierName}`}>
                          <Truck aria-hidden="true" className="w-3 h-3 flex-shrink-0" /> <span className="truncate">{supplierName}</span>
                        </button>
                      ) : (
                        <span className="text-[#737373] dark:text-mono-500 italic text-xs">{t('ingredients.notAssigned')}</span>
                      )}
                      {sparklinePrices && sparklinePrices.length >= 2 ? (<PriceSparkline prices={sparklinePrices} />) : null}
                    </div>
                    <div className="mt-2 flex gap-1">
                      <button onClick={() => togglePriceWatch(ing.id)} className={`p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded transition-colors ${watchedIds.has(ing.id) ? 'bg-teal-100 dark:bg-teal-900/30' : 'hover:bg-teal-50 dark:hover:bg-teal-900/20'}`} aria-label={watchedIds.has(ing.id) ? 'Ne plus surveiller' : 'Surveiller le prix'}>
                        <Bell aria-hidden="true" className={`w-4 h-4 ${watchedIds.has(ing.id) ? 'text-teal-600 dark:text-teal-400 fill-teal-600 dark:fill-teal-400' : 'text-[#737373] dark:text-mono-500'}`} />
                      </button>
                      <button onClick={() => openWeigh(ing)} className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded hover:bg-emerald-100 dark:hover:bg-emerald-900/30" aria-label="Peser l'ingrédient"><Scale aria-hidden="true" className="w-4 h-4 text-emerald-600 dark:text-emerald-400" /></button>
                      <button onClick={() => openEdit(ing)} className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded hover:bg-mono-950 dark:hover:bg-[#171717]" aria-label="Modifier l'ingrédient"><Pencil aria-hidden="true" className="w-4 h-4 text-[#737373] dark:text-mono-700" /></button>
                      <button onClick={() => setDeleteTarget(ing.id)} className="p-2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded hover:bg-red-100 dark:hover:bg-red-900/30 ml-auto" aria-label="Supprimer l'ingrédient"><Trash2 aria-hidden="true" className="w-4 h-4 text-red-500" /></button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      <p className="text-sm text-[#737373] dark:text-mono-500 mt-3">{t('ingredients.ingredientCount').replace('{count}', String(filtered.length))}</p>

      {/* Hidden file input for CSV import */}
      <input type="file" aria-label="Importer un fichier CSV" ref={fileInputRef} accept=".csv" className="hidden" onChange={(e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = (evt) => {
          try {
            const text = evt.target?.result as string;
            const lines = text.split('\n').filter(l => l.trim());
            if (lines.length < 2) { showToast(t('ingredients.csvEmpty'), 'error'); return; }
            const headers = lines[0].split(',').map(h => h.replace(/"/g, '').trim().toLowerCase());
            const nameIdx = headers.findIndex(h => h === 'nom' || h === 'name');
            const catIdx = headers.findIndex(h => h === 'categorie' || h === 'category');
            const unitIdx = headers.findIndex(h => h === 'unite' || h === 'unit');
            const priceIdx = headers.findIndex(h => h.includes('prix') || h.includes('price') || h.includes('cout') || h.includes('cost'));
            const supplierIdx = headers.findIndex(h => h.includes('fournisseur') || h.includes('supplier'));
            if (nameIdx === -1) { showToast(t('ingredients.csvColumnMissing'), 'error'); return; }
            let importCount = 0;
            for (let i = 1; i < lines.length; i++) {
              const cols = lines[i].split(',').map(c => c.replace(/"/g, '').trim());
              const name = cols[nameIdx];
              if (!name) continue;
              const newIngredient = {
                id: Date.now() + i,
                name,
                category: catIdx !== -1 ? cols[catIdx] || 'Autre' : 'Autre',
                unit: unitIdx !== -1 ? cols[unitIdx] || 'kg' : 'kg',
                price: priceIdx !== -1 ? parseFloat(cols[priceIdx]) || 0 : 0,
                supplier: supplierIdx !== -1 ? cols[supplierIdx] || '' : '',
                stock: 0,
                alertThreshold: 5,
                lastUpdated: new Date().toISOString().split('T')[0],
              };
              setIngredients(prev => [...prev, newIngredient as any]);
              importCount++;
            }
            showToast(t('ingredients.csvImported').replace('{imported}', String(importCount)), 'success');
          } catch { showToast(t('ingredients.csvReadError'), 'error'); }
        };
        reader.readAsText(file);
        e.target.value = '';
      }} />

      {/* ── Bulk Actions Floating Bar ──────────────────────────────────── */}
      {selectedIds.size > 0 && (
        <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 bg-mono-100 dark:bg-white text-white dark:text-black rounded-2xl shadow-2xl px-4 sm:px-6 py-3 flex flex-wrap items-center gap-2 sm:gap-4 animate-in slide-in-from-bottom-4 max-w-[95vw]">
          <span className="text-sm font-medium flex items-center gap-2">
            <CheckSquare aria-hidden="true" className="w-4 h-4" />
            {selectedIds.size} ingredient{selectedIds.size > 1 ? 's' : ''} sélectionné{selectedIds.size > 1 ? 's' : ''}
          </span>
          <div className="w-px h-6 bg-white/20 dark:bg-black/20 hidden sm:block" />

          {/* Export selected CSV */}
          <button
            onClick={exportSelectedCSV}
            className="flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-sm font-medium bg-white/10 dark:bg-black/10 hover:bg-white/20 dark:hover:bg-black/20 transition-colors"
          >
            <Download aria-hidden="true" className="w-4 h-4" />
            <span className="hidden sm:inline">Exporter selection CSV</span>
            <span className="sm:hidden">CSV</span>
          </button>

          {/* Bulk price update */}
          <button
            onClick={openBulkPriceUpdate}
            className="flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-sm font-medium bg-amber-600 hover:bg-amber-500 text-white transition-colors"
          >
            <Percent aria-hidden="true" className="w-4 h-4" />
            <span className="hidden sm:inline">Mettre a jour les prix</span>
            <span className="sm:hidden">Prix</span>
          </button>

          {/* Bulk delete with confirmation */}
          <button
            onClick={() => setShowBulkDeleteConfirm(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-sm font-medium bg-red-600 hover:bg-red-500 text-white transition-colors"
          >
            <Trash2 aria-hidden="true" className="w-4 h-4" />
            <span className="hidden sm:inline">Supprimer selection ({selectedIds.size})</span>
            <span className="sm:hidden">{selectedIds.size}</span>
          </button>

          {/* Bulk change category */}
          <div className="relative">
            <button
              onClick={() => { setBulkCategoryOpen(!bulkCategoryOpen); setBulkSupplierOpen(false); }}
              className="flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-sm font-medium bg-white/10 dark:bg-black/10 hover:bg-white/20 dark:hover:bg-black/20 transition-colors"
            >
              <Tag aria-hidden="true" className="w-4 h-4" />
              <span className="hidden sm:inline">Changer catégorie</span>
              <ChevronDown aria-hidden="true" className="w-3 h-3" />
            </button>
            {bulkCategoryOpen && (
              <div className="absolute bottom-full left-0 mb-2 w-48 bg-white dark:bg-mono-50 rounded-lg shadow-xl border border-mono-900 dark:border-mono-200 max-h-56 overflow-y-auto">
                {INGREDIENT_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    onClick={() => bulkChangeCategory(cat)}
                    className="w-full text-left px-3 py-2 text-sm text-mono-100 dark:text-white hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors"
                  >
                    {cat}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Bulk change supplier */}
          <div className="relative">
            <button
              onClick={() => { setBulkSupplierOpen(!bulkSupplierOpen); setBulkCategoryOpen(false); }}
              className="flex items-center gap-1.5 px-3 py-1.5 min-h-[44px] rounded-lg text-sm font-medium bg-white/10 dark:bg-black/10 hover:bg-white/20 dark:hover:bg-black/20 transition-colors"
            >
              <Truck aria-hidden="true" className="w-4 h-4" />
              <span className="hidden sm:inline">Changer fournisseur</span>
              <ChevronDown aria-hidden="true" className="w-3 h-3" />
            </button>
            {bulkSupplierOpen && (
              <div className="absolute bottom-full left-0 mb-2 w-56 bg-white dark:bg-mono-50 rounded-lg shadow-xl border border-mono-900 dark:border-mono-200 max-h-56 overflow-y-auto">
                {suppliers.length === 0 ? (
                  <div className="px-3 py-2 text-sm text-[#737373] dark:text-mono-500">Aucun fournisseur</div>
                ) : suppliers.map((sup) => (
                  <button
                    key={sup.id}
                    onClick={() => bulkChangeSupplier(sup.id, sup.name)}
                    className="w-full text-left px-3 py-2 text-sm text-mono-100 dark:text-white hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors"
                  >
                    {sup.name}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Close selection */}
          <button
            onClick={() => { setSelectedIds(new Set()); setBulkCategoryOpen(false); setBulkSupplierOpen(false); }}
            className="min-w-[44px] min-h-[44px] flex items-center justify-center rounded-lg hover:bg-white/10 dark:hover:bg-black/10 transition-colors ml-1"
            aria-label="Fermer la selection"
          >
            <X aria-hidden="true" className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* ── Bulk Price Update Modal ──────────────────────────────────── */}
      <Modal isOpen={showBulkPriceModal} onClose={() => setShowBulkPriceModal(false)} title="Mettre a jour les prix en lot">
        <div className="space-y-4">
          <p className="text-sm text-[#737373] dark:text-mono-700">
            Appliquer un ajustement de prix a <strong className="text-mono-100 dark:text-white">{selectedIds.size}</strong> ingredient(s) selectionne(s).
          </p>

          <div className="flex items-center gap-3">
            <div className="flex rounded-lg border border-mono-900 dark:border-mono-200 overflow-hidden">
              <button
                onClick={() => setBulkPriceDirection('increase')}
                className={`px-4 py-2 min-h-[44px] inline-flex items-center justify-center text-sm font-medium transition-colors ${bulkPriceDirection === 'increase' ? 'bg-red-500 text-white' : 'bg-white dark:bg-mono-50 text-[#737373] dark:text-mono-700'}`}
              >
                <TrendingUp aria-hidden="true" className="w-4 h-4 inline mr-1" /> Hausse
              </button>
              <button
                onClick={() => setBulkPriceDirection('decrease')}
                className={`px-4 py-2 min-h-[44px] inline-flex items-center justify-center text-sm font-medium transition-colors ${bulkPriceDirection === 'decrease' ? 'bg-emerald-500 text-white' : 'bg-white dark:bg-mono-50 text-[#737373] dark:text-mono-700'}`}
              >
                <TrendingDown aria-hidden="true" className="w-4 h-4 inline mr-1" /> Baisse
              </button>
            </div>
            <div className="flex items-center gap-2">
              <input
                aria-label="Pourcentage d'ajustement du prix"
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={bulkPricePercent}
                onChange={(e) => setBulkPricePercent(e.target.value)}
                className="input w-24 text-center"
                placeholder="5"
              />
              <span className="text-sm text-[#737373] dark:text-mono-700 font-medium">%</span>
            </div>
          </div>

          {/* Preview table */}
          {bulkPricePreview.length > 0 && (
            <div className="bg-mono-1000 dark:bg-mono-50 rounded-xl border border-mono-900 dark:border-mono-200 overflow-hidden max-h-64 overflow-y-auto">
              <table className="w-full text-sm">
                <thead className="bg-mono-950 dark:bg-[#171717]">
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left text-xs font-medium text-[#737373] dark:text-mono-700">Ingrédient</th>
                    <th scope="col" className="px-3 py-2 text-right text-xs font-medium text-[#737373] dark:text-mono-700">Avant</th>
                    <th scope="col" className="px-3 py-2 text-center text-xs font-medium text-[#737373] dark:text-mono-700"></th>
                    <th scope="col" className="px-3 py-2 text-right text-xs font-medium text-[#737373] dark:text-mono-700">Apres</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-mono-900 dark:divide-mono-200">
                  {bulkPricePreview.map((item) => (
                    <tr key={item.id}>
                      <td className="px-3 py-2 font-medium text-mono-100 dark:text-white">{item.name}</td>
                      <td className="px-3 py-2 text-right font-mono text-[#737373] dark:text-mono-700">{item.oldPrice.toFixed(2).replace('.', ',')}{getCurrencySymbol()}/{item.unit}</td>
                      <td className="px-3 py-2 text-center">
                        {bulkPriceDirection === 'increase'
                          ? <TrendingUp aria-hidden="true" className="w-3.5 h-3.5 text-red-500 mx-auto" />
                          : <TrendingDown aria-hidden="true" className="w-3.5 h-3.5 text-emerald-500 mx-auto" />
                        }
                      </td>
                      <td className={`px-3 py-2 text-right font-mono font-semibold ${bulkPriceDirection === 'increase' ? 'text-red-500' : 'text-emerald-500'}`}>
                        {item.newPrice.toFixed(2).replace('.', ',')}{getCurrencySymbol()}/{item.unit}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          <div className="flex justify-end gap-3 pt-2">
            <button onClick={() => setShowBulkPriceModal(false)} className="btn-secondary">Annuler</button>
            <button
              onClick={applyBulkPriceUpdate}
              disabled={bulkPricePreview.length === 0}
              className="btn-primary flex items-center gap-2 disabled:opacity-50"
            >
              <Check aria-hidden="true" className="w-4 h-4" /> Appliquer les changements
            </button>
          </div>
        </div>
      </Modal>

      {/* Form Modal */}
      <Modal isOpen={showForm} onClose={() => setShowForm(false)} title={editingId ? t('ingredients.editModalTitle') : t('ingredients.newModalTitle')}>
        {/* Price History Chart (edit mode only) */}
        {editingId && (
          <div className="mb-4 bg-mono-1000 dark:bg-mono-50 rounded-xl border border-mono-900 dark:border-mono-200 p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-semibold text-[#737373] dark:text-mono-700 uppercase tracking-wider">
                Historique des prix (30j)
              </span>
              {priceHistory.length >= 2 && (() => {
                const first = priceHistory[0].price;
                const last = priceHistory[priceHistory.length - 1].price;
                const diff = last - first;
                const pct = first > 0 ? ((diff / first) * 100).toFixed(1) : '0';
                const isUp = diff > 0;
                const isDown = diff < 0;
                return (
                  <span
                    aria-label={isUp ? `Prix en hausse de ${pct}%` : isDown ? `Prix en baisse de ${pct}%` : `Prix stable`}
                    className={`flex items-center gap-1 text-xs font-semibold ${isUp ? 'text-red-500' : isDown ? 'text-emerald-500' : 'text-[#737373] dark:text-mono-500'}`}
                  >
                    {isUp && <TrendingUp className="w-3.5 h-3.5" aria-hidden="true" />}
                    {isDown && <TrendingDown className="w-3.5 h-3.5" aria-hidden="true" />}
                    <span aria-hidden="true">{isUp ? '+' : ''}{pct}%</span>
                  </span>
                );
              })()}
            </div>
            {priceHistoryLoading ? (
              <LoadingState size="sm" label={t('ingredients.loading')} />
            ) : priceHistory.length === 0 ? (
              <p className="text-xs text-[#737373] dark:text-mono-500 text-center py-3">
                Pas d'historique disponible
              </p>
            ) : (
              <div className="h-28">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={priceHistory} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 10, fill: '#737373' }}
                      tickFormatter={(v: string) => {
                        const d = new Date(v);
                        return `${d.getDate()}/${d.getMonth() + 1}`;
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#737373' }}
                      width={40}
                      tickFormatter={(v: number) => `${v.toFixed(1)}`}
                      axisLine={false}
                      tickLine={false}
                      domain={['auto', 'auto']}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#000000',
                        border: '1px solid #1A1A1A',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#FFFFFF',
                      }}
                      formatter={(value: unknown) => [`${Number(value).toFixed(2).replace('.', ',')} €`, 'Prix']}
                      labelFormatter={(label: unknown) => {
                        const d = new Date(String(label));
                        return d.toLocaleDateString('fr-FR');
                      }}
                    />
                    <Line
                      type="monotone"
                      dataKey="price"
                      stroke="#111111"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 3, fill: '#111111' }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        )}

        <form onSubmit={handleSubmit} onKeyDown={handleFormKeyDown} className={`space-y-4 transition-colors duration-500 ${saveSuccess ? 'bg-green-50 dark:bg-green-900/20 rounded-lg p-2 -m-2' : ''}`}>
          {/* Name with autocomplete */}
          <div className="relative" ref={nameDropdownRef}>
            <label htmlFor="ingredient-name" className="label">{t('ingredients.nameLabel')}</label>
            <input
              id="ingredient-name"
              ref={nameInputRef}
              required
              aria-invalid={!!formErrors.name}
              aria-describedby={formErrors.name ? 'ingredient-name-error' : undefined}
              className={`input w-full ${formErrors.name ? 'border-red-500 ring-1 ring-red-500' : ''}`}
              value={form.name}
              onChange={(e) => handleNameChange(e.target.value)}
              onFocus={() => { if (nameQuery.length >= 2) setShowNameSuggestions(true); }}
              placeholder={t('ingredients.namePlaceholder')}
              autoComplete="off"
            />
            {formErrors.name && (
              <p id="ingredient-name-error" role="alert" className="text-xs text-red-500 mt-1">
                {t('ingredients.nameRequired')}
              </p>
            )}
            {/* Name suggestions dropdown */}
            {showNameSuggestions && (nameSuggestions.length > 0 || catalogSuggestions.length > 0 || encycloVisibles.length > 0) && (
              <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white dark:bg-mono-50 rounded-lg shadow-xl border border-mono-900 dark:border-mono-200 max-h-64 overflow-y-auto">
                {nameSuggestions.length > 0 && (
                  <>
                    <div className="px-3 py-1.5 text-xs text-[#737373] dark:text-mono-500 border-b border-mono-900 dark:border-mono-200 bg-mono-1000 dark:bg-mono-50">
                      {t('ingredients.existingIngredients')}
                    </div>
                    {nameSuggestions.map((ing) => (
                      <button
                        key={ing.id}
                        type="button"
                        onClick={() => selectNameSuggestion(ing)}
                        className="w-full text-left px-3 py-2 hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors border-b border-mono-900 dark:border-mono-200 last:border-0"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-mono-100 dark:text-white">{ing.name}</span>
                          <span className="text-xs text-[#737373] dark:text-mono-500">{ing.category} - {ing.pricePerUnit.toFixed(2).replace('.', ',')}{getCurrencySymbol()}/{ing.unit}</span>
                        </div>
                        {ing.supplier && <div className="text-xs text-[#737373] dark:text-mono-500 mt-0.5">{t('ingredients.supplierPrefix')}{ing.supplier}</div>}
                      </button>
                    ))}
                  </>
                )}
                {catalogSuggestions.length > 0 && (
                  <>
                    <div className="px-3 py-1.5 text-xs text-mono-100 dark:text-white border-b border-mono-900 dark:border-mono-200 bg-mono-950 dark:bg-[#171717] flex items-center gap-1.5">
                      <BookOpen aria-hidden="true" className="w-3 h-3" /> {t('ingredients.catalogTitle')}
                    </div>
                    {catalogSuggestions.map((product, idx) => (
                      <button
                        key={`cat-${idx}`}
                        type="button"
                        onClick={() => selectCatalogProduct(product)}
                        className="w-full text-left px-3 py-2 hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors border-b border-mono-900 dark:border-mono-200 last:border-0"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-mono-100 dark:text-white">{product.name}</span>
                          <span className="text-xs font-semibold text-mono-100 dark:text-white">{product.prixMoy.toFixed(2).replace('.', ',')}{getCurrencySymbol()}/{product.unit}</span>
                        </div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-xs text-[#737373] dark:text-mono-500">{product.category}</span>
                          <span className="text-xs text-[#737373] dark:text-mono-500">|</span>
                          <span className="text-xs text-green-600">{product.prixMin.toFixed(2).replace('.', ',')}{getCurrencySymbol()}</span>
                          <span className="text-xs text-[#737373] dark:text-mono-500">&mdash;</span>
                          <span className="text-xs text-red-500">{product.prixMax.toFixed(2).replace('.', ',')}{getCurrencySymbol()}</span>
                          <span className="text-xs text-[#737373] dark:text-mono-500 ml-auto">{product.fournisseurs.join(', ')}</span>
                        </div>
                      </button>
                    ))}
                  </>
                )}
                {encycloVisibles.length > 0 && (
                  <>
                    <div className="px-3 py-1.5 text-xs text-[#737373] dark:text-[#A3A3A3] border-b border-mono-900 dark:border-mono-200 bg-mono-1000 dark:bg-mono-50 flex items-center gap-1.5">
                      <BookOpen aria-hidden="true" className="w-3 h-3" /> Encyclopédie — remplit unité, catégorie et allergènes
                    </div>
                    {encycloVisibles.map((s) => (
                      <button
                        key={`enc-${s.ingredient.n}`}
                        type="button"
                        onClick={() => choisirEncyclo(s.ingredient)}
                        className="w-full text-left px-3 min-h-[44px] py-2 hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors border-b border-mono-900 dark:border-mono-200 last:border-0"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-medium text-mono-100 dark:text-white">{s.ingredient.n}</span>
                          <span className="text-xs text-[#737373] dark:text-[#A3A3A3] shrink-0">{FAMILLES[s.ingredient.f]?.categorie} · {s.ingredient.u}</span>
                        </div>
                        {(s.via || (s.ingredient.a && s.ingredient.a.length > 0)) && (
                          <div className="text-xs text-[#737373] dark:text-[#A3A3A3] mt-0.5">
                            {s.via ? `aussi appelé « ${s.via} »` : ''}{s.via && s.ingredient.a?.length ? ' · ' : ''}{s.ingredient.a?.length ? `allergènes : ${s.ingredient.a.join(', ')}` : ''}
                          </div>
                        )}
                      </button>
                    ))}
                  </>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label htmlFor="ingredient-price" className="label">{t('ingredients.unitPriceLabel')}</label>
              <input
                id="ingredient-price"
                required
                type="number"
                step="0.01"
                min="0"
                className={`input w-full ${formErrors.pricePerUnit ? 'border-red-500 ring-1 ring-red-500' : ''}`}
                value={form.pricePerUnit}
                onChange={(e) => {
                  setForm({ ...form, pricePerUnit: e.target.value });
                  if (formErrors.pricePerUnit && parseFloat(e.target.value) > 0) {
                    setFormErrors((prev) => ({ ...prev, pricePerUnit: false }));
                  }
                }}
              />
              {formErrors.pricePerUnit && <p className="text-xs text-red-500 mt-1">{t('ingredients.priceRequired')}</p>}
              {editingId && lastPrice !== null && (
                <p className="text-xs text-[#737373] dark:text-mono-700 mt-1">
                  {t('ingredients.lastPrice').replace('{price}', lastPrice.toFixed(2))}
                </p>
              )}
            </div>
            <div>
              <label htmlFor="ingredient-unit" className="label">{t('ingredients.unitLabel')}</label>
              <select
                id="ingredient-unit"
                required
                className={`input w-full ${formErrors.unit ? 'border-red-500 ring-1 ring-red-500' : ''}`}
                value={form.unit}
                onChange={(e) => setForm({ ...form, unit: e.target.value })}
              >
                {UNITS.map((u) => <option key={u} value={u}>{u}</option>)}
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="ingredient-category" className="label">{t('ingredients.categoryLabel')}</label>
            <select
              id="ingredient-category"
              required
              className={`input w-full ${formErrors.category ? 'border-red-500 ring-1 ring-red-500' : ''}`}
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            >
              {INGREDIENT_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
            {!editingId && suggestCategory(form.name) && suggestCategory(form.name) === form.category && (
              <p className="text-xs text-teal-600 dark:text-teal-400 mt-1 flex items-center gap-1">
                <Check aria-hidden="true" className="w-3 h-3" /> Catégorie detectee automatiquement
              </p>
            )}
          </div>

          {/* Supplier dropdown with autocomplete */}
          <div className="relative" ref={supplierDropdownRef}>
            <div className="flex items-center justify-between">
              <label htmlFor="ingredient-supplier" className="label">{t('ingredients.supplierLabelText')}</label>
              <button
                type="button"
                onClick={() => setShowNewSupplierForm(!showNewSupplierForm)}
                className="min-h-[44px] inline-flex items-center text-xs text-mono-100 dark:text-white hover:text-[#333] dark:hover:text-[#E5E5E5] font-medium"
              >
                {showNewSupplierForm ? t('ingredients.cancelCreateSupplier') : t('ingredients.createSupplier')}
              </button>
            </div>

            {showNewSupplierForm ? (
              <div className="flex gap-2 mt-1">
                <input
                  aria-label="Nom du nouveau fournisseur"
                  className="input flex-1"
                  value={newSupplierName}
                  onChange={(e) => setNewSupplierName(e.target.value)}
                  placeholder={t('ingredients.newSupplierPlaceholder')}
                  autoFocus
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addNewSupplier(); } }}
                />
                <button
                  type="button"
                  onClick={addNewSupplier}
                  className="btn-primary text-sm px-3"
                  disabled={!newSupplierName.trim()}
                >
                  {t('ingredients.addSupplierBtn')}
                </button>
              </div>
            ) : (
              <div className="relative">
                <input
                  id="ingredient-supplier"
                  className="input w-full pr-8"
                  value={supplierQuery}
                  onChange={(e) => handleSupplierInputChange(e.target.value)}
                  onFocus={() => setShowSupplierDropdown(true)}
                  placeholder={t('ingredients.supplierSelectPlaceholder')}
                  autoComplete="off"
                />
                <ChevronDown aria-hidden="true" className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 text-[#737373] dark:text-mono-500 pointer-events-none" />
                {form.supplier && (
                  <button
                    type="button"
                    onClick={() => { setForm({ ...form, supplier: '', supplierId: null }); setSupplierQuery(''); }}
                    aria-label="Effacer le fournisseur"
                    className="absolute right-8 top-1/2 -translate-y-1/2 min-w-[44px] min-h-[44px] flex items-center justify-center rounded hover:bg-mono-950 dark:hover:bg-[#171717]"
                  >
                    <X aria-hidden="true" className="w-3 h-3 text-[#737373] dark:text-mono-500" />
                  </button>
                )}
                {showSupplierDropdown && (
                  <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white dark:bg-mono-50 rounded-lg shadow-xl border border-mono-900 dark:border-mono-200 max-h-48 overflow-y-auto">
                    {filteredSuppliersList.length === 0 ? (
                      <div className="px-3 py-2 text-sm text-[#737373] dark:text-mono-500">
                        {suppliers.length === 0 ? t('ingredients.noExistingSuppliers') : t('ingredients.noMatch')}
                      </div>
                    ) : (
                      filteredSuppliersList.map((s) => (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => selectSupplier(s)}
                          className={`w-full text-left px-3 py-2 text-sm hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors ${form.supplierId === s.id ? 'bg-mono-950 dark:bg-[#171717] font-medium text-mono-100 dark:text-white' : 'text-[#737373] dark:text-mono-700'}`}
                        >
                          {s.name}
                        </button>
                      ))
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          <div>
            <label className="label">{t('ingredients.allergensLabel')}</label>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2 mt-1">
              {ALLERGENS.map((allergen) => (
                <label key={allergen} className="flex items-center gap-2 text-sm text-[#737373] dark:text-mono-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={form.allergens.includes(allergen)}
                    onChange={() => toggleAllergen(allergen)}
                    className="rounded border-mono-900 dark:border-mono-200 text-mono-100 focus:ring-mono-100 dark:focus:ring-white"
                  />
                  {allergen}
                </label>
              ))}
            </div>
          </div>

          {/* Barcode */}
          <div>
            <label htmlFor="ingredient-barcode" className="label">Code-barres (EAN/UPC)</label>
            <input
              id="ingredient-barcode"
              type="text"
              className="input w-full"
              value={form.barcode}
              onChange={(e) => setForm({ ...form, barcode: e.target.value })}
              placeholder="Ex: 3017620422003"
              inputMode="numeric"
            />
            <p className="text-xs text-[#737373] dark:text-mono-500 mt-1">Optionnel. Permet le scan rapide en inventaire.</p>
          </div>

          <div className="flex items-center justify-between pt-2">
            <div className="flex items-center gap-2">
              <span className="text-xs text-[#737373] dark:text-mono-500">{t('ingredients.saveShortcut')}</span>
              {editingId && (
                <button
                  type="button"
                  onClick={() => {
                    const ing = ingredients.find(i => i.id === editingId);
                    if (ing) { setShowForm(false); openWeigh(ing); }
                  }}
                  className="flex items-center gap-1 px-2 py-1 min-h-[44px] text-xs bg-mono-950 dark:bg-[#171717] text-mono-100 dark:text-white rounded border border-mono-900 dark:border-mono-200 hover:bg-mono-900 dark:hover:bg-mono-300 transition-colors"
                >
                  <Scale aria-hidden="true" className="w-3 h-3" /> {t('ingredients.weigh')}
                </button>
              )}
            </div>
            <div className="flex gap-3">
              <button type="button" onClick={() => setShowForm(false)} className="btn-secondary">{t('ingredients.cancel')}</button>
              <button
                type="submit"
                className={`btn-primary flex items-center gap-2 min-w-[120px] justify-center transition-all ${saveSuccess ? 'bg-green-600 hover:bg-green-700' : ''}`}
                disabled={saving}
              >
                {saving ? (
                  <><Loader2 aria-hidden="true" className="w-4 h-4 animate-spin" /> {t('ingredients.saving')}</>
                ) : saveSuccess ? (
                  <><Check aria-hidden="true" className="w-4 h-4" /> {t('ingredients.saved')}</>
                ) : (
                  editingId ? t('ingredients.edit') : t('ingredients.add')
                )}
              </button>
            </div>
          </div>
        </form>
      </Modal>

      {/* ── Price Tracker Modal ──────────────────────────────────────── */}
      <Modal
        isOpen={!!trackerIngredient}
        onClose={() => { setTrackerIngredient(null); setTrackerData(null); }}
        title={trackerIngredient ? `Historique des prix — ${trackerIngredient.name}` : 'Historique des prix'}
        className="max-w-2xl"
      >
        {trackerIngredient && (
          <div className="space-y-5">
            {/* Period selector */}
            <div className="flex gap-2">
              {([30, 90, 365] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => changeTrackerPeriod(p)}
                  className={`px-3 py-1.5 min-h-[44px] inline-flex items-center justify-center rounded-full text-sm font-medium transition-colors ${
                    trackerPeriod === p
                      ? 'bg-mono-100 dark:bg-white text-white dark:text-black'
                      : 'bg-mono-950 dark:bg-[#171717] text-[#737373] dark:text-mono-700 hover:bg-mono-900 dark:hover:bg-mono-300'
                  }`}
                >
                  {p === 30 ? '30 jours' : p === 90 ? '90 jours' : '1 an'}
                </button>
              ))}
            </div>

            {/* Chart */}
            {trackerLoading ? (
              <LoadingState label={t('ingredients.loading')} />
            ) : trackerData && trackerData.data.length > 0 ? (
              <div className="h-56 bg-mono-1000 dark:bg-mono-50 rounded-xl border border-mono-900 dark:border-mono-200 p-3">
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={trackerData.data} margin={{ top: 8, right: 12, bottom: 4, left: 0 }}>
                    <XAxis
                      dataKey="date"
                      tick={{ fontSize: 10, fill: '#737373' }}
                      tickFormatter={(v: string) => {
                        const d = new Date(v);
                        return `${d.getDate()}/${d.getMonth() + 1}`;
                      }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fontSize: 10, fill: '#737373' }}
                      width={45}
                      tickFormatter={(v: number) => `${v.toFixed(2)}`}
                      axisLine={false}
                      tickLine={false}
                      domain={['auto', 'auto']}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: '#000000',
                        border: '1px solid #1A1A1A',
                        borderRadius: '8px',
                        fontSize: '12px',
                        color: '#FFFFFF',
                      }}
                      formatter={(value: unknown) => [`${Number(value).toFixed(2).replace('.', ',')} €`, 'Prix']}
                      labelFormatter={(label: unknown) => {
                        const d = new Date(String(label));
                        return d.toLocaleDateString('fr-FR');
                      }}
                    />
                    {/* Average reference line */}
                    <ReferenceLine
                      y={trackerData.avgPrice}
                      stroke="#737373"
                      strokeDasharray="4 4"
                      strokeWidth={1}
                    />
                    {/* Alert threshold line */}
                    {getAlertForIngredient(trackerIngredient.id) !== null && (
                      <ReferenceLine
                        y={getAlertForIngredient(trackerIngredient.id)!}
                        stroke="#EF4444"
                        strokeDasharray="6 3"
                        strokeWidth={1.5}
                        label={{ value: 'Alerte', position: 'right', fill: '#EF4444', fontSize: 10 }}
                      />
                    )}
                    <Line
                      type="monotone"
                      dataKey="price"
                      stroke="#111111"
                      strokeWidth={2}
                      dot={false}
                      activeDot={{ r: 4, fill: '#111111', stroke: '#fff', strokeWidth: 2 }}
                    />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <div className="text-center py-8 text-[#737373] dark:text-mono-500">
                <BarChart3 aria-hidden="true" className="w-8 h-8 mx-auto mb-2 opacity-40" />
                <p className="text-sm">Pas d'historique de prix disponible</p>
                <p className="text-xs mt-1">L'historique s'enregistré a chaque modification de prix.</p>
              </div>
            )}

            {/* Stats cards */}
            {trackerData && trackerData.data.length > 0 && (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="bg-mono-950 dark:bg-[#171717] rounded-xl p-3">
                  <p className="text-[10px] uppercase tracking-wider text-[#737373] dark:text-mono-500 font-semibold">Min</p>
                  <p className="text-lg font-bold text-mono-100 dark:text-white">{trackerData.minPrice.toFixed(2).replace('.', ',')} {getCurrencySymbol()}</p>
                </div>
                <div className="bg-mono-950 dark:bg-[#171717] rounded-xl p-3">
                  <p className="text-[10px] uppercase tracking-wider text-[#737373] dark:text-mono-500 font-semibold">Max</p>
                  <p className="text-lg font-bold text-mono-100 dark:text-white">{trackerData.maxPrice.toFixed(2).replace('.', ',')} {getCurrencySymbol()}</p>
                </div>
                <div className="bg-mono-950 dark:bg-[#171717] rounded-xl p-3">
                  <p className="text-[10px] uppercase tracking-wider text-[#737373] dark:text-mono-500 font-semibold">Moyenne</p>
                  <p className="text-lg font-bold text-mono-100 dark:text-white">{trackerData.avgPrice.toFixed(2).replace('.', ',')} {getCurrencySymbol()}</p>
                </div>
                <div className="bg-mono-950 dark:bg-[#171717] rounded-xl p-3">
                  <p className="text-[10px] uppercase tracking-wider text-[#737373] dark:text-mono-500 font-semibold">Actuel</p>
                  <div className="flex items-center gap-1.5">
                    <p className="text-lg font-bold text-mono-100 dark:text-white">{trackerData.currentPrice.toFixed(2).replace('.', ',')} {getCurrencySymbol()}</p>
                    {trackerData.trend === 'up' && <TrendingUp aria-hidden="true" className="w-4 h-4 text-red-500" />}
                    {trackerData.trend === 'down' && <TrendingDown aria-hidden="true" className="w-4 h-4 text-emerald-500" />}
                    {trackerData.trend === 'stable' && <Minus aria-hidden="true" className="w-4 h-4 text-[#737373] dark:text-mono-500" />}
                  </div>
                </div>
              </div>
            )}

            {/* Volatility indicator */}
            {trackerData && trackerData.data.length > 1 && (
              <div className="flex items-center gap-3 bg-mono-1000 dark:bg-mono-50 rounded-xl border border-mono-900 dark:border-mono-200 p-3">
                <div className="flex-1">
                  <p className="text-xs font-semibold text-[#737373] dark:text-mono-700 uppercase tracking-wider mb-1">Volatilite</p>
                  <div className="flex items-center gap-2">
                    <div className="flex-1 h-2 bg-mono-900 dark:bg-mono-300 rounded-full overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all ${
                          trackerData.volatility > 15 ? 'bg-red-500' : trackerData.volatility > 5 ? 'bg-yellow-500' : 'bg-emerald-500'
                        }`}
                        style={{ width: `${Math.min(100, trackerData.volatility * 3)}%` }}
                      />
                    </div>
                    <span className={`text-xs font-semibold ${
                      trackerData.volatility > 15 ? 'text-red-500' : trackerData.volatility > 5 ? 'text-yellow-500' : 'text-emerald-500'
                    }`}>
                      {trackerData.volatility > 15 ? 'Haute' : trackerData.volatility > 5 ? 'Moyenne' : 'Basse'}
                      {' '}({trackerData.volatility.toFixed(1).replace('.', ',')}%)
                    </span>
                  </div>
                </div>
              </div>
            )}

            {/* Supplier comparison */}
            {trackerData && trackerData.supplierPrices.length > 1 && (
              <div className="bg-mono-1000 dark:bg-mono-50 rounded-xl border border-mono-900 dark:border-mono-200 p-3">
                <p className="text-xs font-semibold text-[#737373] dark:text-mono-700 uppercase tracking-wider mb-2">
                  Comparaison fournisseurs
                </p>
                <div className="space-y-2">
                  {trackerData.supplierPrices
                    .sort((a, b) => a.price - b.price)
                    .map((sp, idx) => {
                      const cheapest = trackerData.supplierPrices.reduce((min, s) => s.price < min.price ? s : min, trackerData.supplierPrices[0]);
                      const isCheapest = sp.price === cheapest.price;
                      const pctDiff = cheapest.price > 0 ? ((sp.price - cheapest.price) / cheapest.price * 100) : 0;
                      return (
                        <div key={idx} className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <Truck aria-hidden="true" className="w-3.5 h-3.5 text-[#737373] dark:text-mono-500" />
                            <span className={`text-sm ${isCheapest ? 'font-semibold text-mono-100 dark:text-white' : 'text-[#737373] dark:text-mono-700'}`}>
                              {sp.supplierName}
                            </span>
                            {isCheapest && (
                              <span className="text-[10px] px-1.5 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400 font-semibold">
                                Meilleur prix
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-2">
                            <span className={`text-sm font-mono ${isCheapest ? 'font-bold text-mono-100 dark:text-white' : 'text-[#737373] dark:text-mono-700'}`}>
                              {sp.price.toFixed(2).replace('.', ',')} {getCurrencySymbol()}
                            </span>
                            {!isCheapest && pctDiff > 0 && (
                              <span className="text-[10px] text-red-500 font-semibold">+{pctDiff.toFixed(1).replace('.', ',')}%</span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                </div>
              </div>
            )}

            {/* Price alert threshold */}
            <div className="bg-mono-1000 dark:bg-mono-50 rounded-xl border border-mono-900 dark:border-mono-200 p-3">
              <div className="flex items-center gap-2 mb-2">
                <Bell aria-hidden="true" className="w-4 h-4 text-[#737373] dark:text-mono-700" />
                <p className="text-xs font-semibold text-[#737373] dark:text-mono-700 uppercase tracking-wider">
                  Alerte si prix depasse
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  aria-label="Seuil d'alerte de prix"
                  type="number"
                  step="0.01"
                  min="0"
                  className="input flex-1"
                  value={alertInput}
                  onChange={(e) => setAlertInput(e.target.value)}
                  placeholder={`Ex: ${(trackerIngredient.pricePerUnit * 1.1).toFixed(2)} €`}
                />
                <span className="text-sm text-[#737373] dark:text-mono-500">{getCurrencySymbol()}/{trackerIngredient.unit}</span>
                <button
                  onClick={saveAlertThreshold}
                  className="btn-primary text-sm px-4"
                >
                  {parseFloat(alertInput) > 0 ? t('ingredients.alertSaveBtn') : t('ingredients.deleteTooltip')}
                </button>
              </div>
              {getAlertForIngredient(trackerIngredient.id) !== null && (
                <p className="text-xs mt-2 flex items-center gap-1.5">
                  <AlertTriangle aria-hidden="true" className={`w-3 h-3 ${trackerIngredient.pricePerUnit > (getAlertForIngredient(trackerIngredient.id) || 0) ? 'text-red-500' : 'text-emerald-500'}`} />
                  <span className={trackerIngredient.pricePerUnit > (getAlertForIngredient(trackerIngredient.id) || 0) ? 'text-red-500 font-semibold' : 'text-emerald-500'}>
                    {trackerIngredient.pricePerUnit > (getAlertForIngredient(trackerIngredient.id) || 0)
                      ? t('ingredients.alertAbove').replace('{price}', trackerIngredient.pricePerUnit.toFixed(2))
                      : t('ingredients.alertBelow').replace('{price}', (getAlertForIngredient(trackerIngredient.id) ?? 0).toFixed(2))
                    }
                  </span>
                </p>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Weigh Modal */}
      {weighTarget && (
        <WeighModal
          isOpen={!!weighTarget}
          onClose={() => setWeighTarget(null)}
          ingredientId={weighTarget.id}
          ingredientName={weighTarget.name}
          currentStock={inventoryItems.find(i => i.ingredientId === weighTarget.id)?.currentStock ?? 0}
          unit={weighTarget.unit}
          pricePerUnit={weighTarget.pricePerUnit}
          onComplete={handleWeighComplete}
        />
      )}

      {/* Delete Confirm */}
      <ConfirmDialog
        isOpen={deleteTarget !== null}
        onConfirm={handleDeleteConfirm}
        onCancel={() => setDeleteTarget(null)}
        title={t('ingredients.deleteTitle')}
        message={t('ingredients.deleteMessage')}
      />

      {/* Bulk Delete Confirm */}
      <ConfirmDialog
        isOpen={showBulkDeleteConfirm}
        onConfirm={bulkDelete}
        onCancel={() => setShowBulkDeleteConfirm(false)}
        title={`Supprimer ${selectedIds.size} ingrédient${selectedIds.size > 1 ? 's' : ''}`}
        message={`Etes-vous sur de vouloir supprimer ${selectedIds.size} ingrédient${selectedIds.size > 1 ? 's' : ''} ? Cette action est irreversible.`}
      />
    </div>
  );
}
