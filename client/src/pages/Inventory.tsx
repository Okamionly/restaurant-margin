import { formatCurrency } from '../utils/currency';
import { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Package, AlertTriangle, Plus, RefreshCw, Pencil, Trash2, Search,
  ArrowUpDown, Download, Printer, TrendingUp, CheckCircle2, XCircle, MinusCircle,
  PackagePlus, Loader2, PieChart, Scale, Clock, MapPin, X, Trash, ScanBarcode, Camera, XOctagon,
  ShoppingCart, ChevronDown, ChevronUp, Timer, Flame, BarChart3, CheckSquare, Square,
  MessageCircle, CalendarClock, TrendingDown, RotateCcw
} from 'lucide-react';
import SearchBar, { type SearchSuggestion } from '../components/SearchBar';
import FilterPanel, { type FilterDef, type FilterValues } from '../components/FilterPanel';
import {
  fetchInventory, fetchInventoryAlerts, fetchInventoryValue, fetchInventorySuggestions,
  addToInventory, updateInventoryItem, restockInventoryItem, deleteInventoryItem,
  createWasteLog, fetchIngredients, fetchAutoReorderSuggestions, confirmAutoReorder
} from '../services/api';
import type { AutoReorderGroup } from '../services/api';
import type { InventoryItem, InventoryValue, Ingredient } from '../types';

// ── BarcodeDetector type declaration for Web API ────────
declare global {
  interface BarcodeDetectorOptions {
    formats?: string[];
  }
  class BarcodeDetector {
    constructor(options?: BarcodeDetectorOptions);
    detect(source: ImageBitmapSource): Promise<{ rawValue: string; format: string }[]>;
    static getSupportedFormats(): Promise<string[]>;
  }
}

import { useToast } from '../hooks/useToast';
import { useRestaurant } from '../hooks/useRestaurant';
import Modal from '../components/Modal';
import ConfirmDialog from '../components/ConfirmDialog';
import WeighModal from '../components/WeighModal';
import VoiceWeighInventory from '../components/inventory/VoiceWeighInventory';
import { useTranslation } from '../hooks/useTranslation';
import { updateOnboardingStep } from '../components/OnboardingWizard';

// getUnitDivisor moved to ../utils/units (single source of truth).
// Unit conversion divisor (price is always per bulk unit: kg/L).
import { getUnitDivisor } from '../utils/units';

const CATEGORY_EMOJIS: Record<string, string> = {
  'Viandes': '🥩',
  'Poissons & Fruits de mer': '🐟',
  'Legumes': '🥦',
  'Légumes': '🥦',
  'Fruits': '🍎',
  'Produits laitiers': '🧀',
  'Épices & Condiments': '🌶️',
  'Féculents & Céréales': '🌾',
  'Huiles & Matières grasses': '🫒',
  'Boissons': '🥤',
  'Autres': '📦',
};

const LOCATIONS = ['Cuisine', 'Chambre froide', 'Congélateur', 'Réserve sèche', 'Bar'] as const;
type LocationType = typeof LOCATIONS[number] | '';

const LOCATION_COLORS: Record<string, string> = {
  'Cuisine': 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400',
  'Chambre froide': 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-400',
  'Congélateur': 'bg-teal-100 text-teal-700 dark:bg-teal-900/30 dark:text-teal-400',
  'Réserve sèche': 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400',
  'Bar': 'bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400',
};

const WASTE_REASONS = [
  { value: 'expired', label: 'Périmé' },
  { value: 'damaged', label: 'Abîmé' },
  { value: 'overproduction', label: 'Surproduction' },
  { value: 'spoiled', label: 'Avarié' },
  { value: 'other', label: 'Autre' },
];

type SortKey = 'name' | 'currentStock' | 'value' | 'status';
type SortDir = 'asc' | 'desc';

// Parse extra metadata from notes field (JSON encoded)
interface ItemMeta {
  expirationDate?: string;
  location?: string;
  _originalNotes?: string;
}

function parseMeta(notes: string | null): ItemMeta {
  if (!notes) return {};
  try {
    const parsed = JSON.parse(notes);
    if (typeof parsed === 'object' && parsed !== null && (parsed.expirationDate || parsed.location)) {
      return parsed;
    }
  } catch { /* not JSON, treat as plain notes */ }
  return { _originalNotes: notes || undefined };
}

function serializeMeta(meta: ItemMeta): string {
  const clean: Record<string, unknown> = {};
  if (meta.expirationDate) clean.expirationDate = meta.expirationDate;
  if (meta.location) clean.location = meta.location;
  if (meta._originalNotes) clean._originalNotes = meta._originalNotes;
  return Object.keys(clean).length > 0 ? JSON.stringify(clean) : '';
}

function getExpirationStatus(expirationDate?: string): 'expired' | 'soon3' | 'soon7' | 'ok' {
  if (!expirationDate) return 'ok';
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const exp = new Date(expirationDate);
  exp.setHours(0, 0, 0, 0);
  const diffDays = Math.floor((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'expired';
  if (diffDays <= 3) return 'soon3';
  if (diffDays <= 7) return 'soon7';
  return 'ok';
}

function getDaysUntilExpiry(expirationDate?: string): number | null {
  if (!expirationDate) return null;
  const now = new Date();
  now.setHours(0, 0, 0, 0);
  const exp = new Date(expirationDate);
  exp.setHours(0, 0, 0, 0);
  return Math.floor((exp.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
}

function getStatus(item: InventoryItem): 'ok' | 'low' | 'critical' {
  if (item.currentStock <= 0) return 'critical';
  if (item.currentStock < item.minStock) return 'low';
  return 'ok';
}

function getStatusOrder(status: string): number {
  if (status === 'critical') return 0;
  if (status === 'low') return 1;
  return 2;
}

function getExpirationOrder(expStatus: string): number {
  if (expStatus === 'expired') return 0;
  if (expStatus === 'soon3') return 1;
  if (expStatus === 'soon7') return 2;
  return 3;
}

/** Calculate daily consumption rate from restock history */
function getDailyConsumptionRate(item: InventoryItem): number | null {
  if (!item.lastRestockDate || !item.lastRestockQuantity) return null;
  const restockDate = new Date(item.lastRestockDate);
  const now = new Date();
  const daysSinceRestock = Math.max(1, (now.getTime() - restockDate.getTime()) / (1000 * 60 * 60 * 24));
  // consumed = what was added minus what remains extra above previous level
  const consumed = item.lastRestockQuantity - Math.max(0, item.currentStock - (item.minStock * 0.5));
  if (consumed <= 0) return null;
  return consumed / daysSinceRestock;
}

/** Calculate days remaining based on consumption rate */
function getDaysRemaining(item: InventoryItem): number | null {
  if (item.currentStock <= 0) return 0;
  const rate = getDailyConsumptionRate(item);
  if (!rate || rate <= 0) return null;
  return Math.floor(item.currentStock / rate);
}

/** Get depletion date prediction */
function getDepletionDate(item: InventoryItem): Date | null {
  const days = getDaysRemaining(item);
  if (days === null) return null;
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d;
}

/** Urgency level for days remaining */
function getDaysRemainingUrgency(days: number | null): 'critical' | 'warning' | 'ok' | 'unknown' {
  if (days === null) return 'unknown';
  if (days < 3) return 'critical';
  if (days < 7) return 'warning';
  return 'ok';
}

/** Build WhatsApp message for a supplier order */
function buildWhatsAppMessage(supplierName: string, orderItems: { name: string; qty: number; unit: string }[]): string {
  let msg = `Bonjour,\n\nCommande pour ${supplierName} :\n\n`;
  orderItems.forEach((item, i) => {
    msg += `${i + 1}. ${item.name} : ${item.qty} ${item.unit}\n`;
  });
  msg += `\nMerci de confirmer la disponibilité et le délai de livraison.\n\nCordialement`;
  return encodeURIComponent(msg);
}

/** Compute stock fill % for the progress bar */
function getStockPercent(item: InventoryItem): number {
  const max = item.maxStock && item.maxStock > 0 ? item.maxStock : item.minStock * 3;
  if (max <= 0) return item.currentStock > 0 ? 100 : 0;
  return Math.min(100, Math.max(0, (item.currentStock / max) * 100));
}

/** Stock bar color based on fill percentage */
function getStockBarColor(pct: number): string {
  if (pct < 20) return 'bg-red-500';
  if (pct < 50) return 'bg-amber-500';
  return 'bg-emerald-500';
}

function getStockBarTrack(pct: number): string {
  if (pct < 20) return 'bg-red-100 dark:bg-red-900/30';
  if (pct < 50) return 'bg-amber-100 dark:bg-amber-900/30';
  return 'bg-emerald-100 dark:bg-emerald-900/30';
}

/** Valeur d'un article en stock (prix au kg/L ramené à l'unité de stock). */
function valeurArticle(item: InventoryItem): number {
  return (item.currentStock / getUnitDivisor(item.ingredient.unit)) * item.ingredient.pricePerUnit;
}

/** Nombre au format français (virgule décimale). */
function fmtNum(n: number, maxDecimales = 2): string {
  return n.toLocaleString('fr-FR', { maximumFractionDigits: maxDecimales });
}

/** Part en pourcentage, format français. */
function fmtPct(part: number, total: number): string {
  if (total <= 0) return '0 %';
  return `${((part / total) * 100).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} %`;
}

// Palette des catégories : contrastée en clair comme en sombre
const CAT_COLORS = ['#0D9488', '#F59E0B', '#8B5CF6', '#3B82F6', '#EC4899', '#10B981', '#F97316', '#06B6D4', '#6366F1', '#EF4444'];

/** Barre de niveau : remplissage = stock / maximum (ou 3 × minimum), trait = seuil minimum. */
function StockBar({ item }: { item: InventoryItem }) {
  const pct = getStockPercent(item);
  const max = item.maxStock && item.maxStock > 0 ? item.maxStock : item.minStock * 3;
  const minPct = max > 0 && item.minStock > 0 ? Math.min(100, (item.minStock / max) * 100) : null;
  const status = getStatus(item);
  const couleur = status === 'critical' ? 'bg-red-500' : status === 'low' ? 'bg-amber-500' : 'bg-emerald-500';
  return (
    <div
      className="relative h-2.5 w-full rounded-full bg-mono-950 dark:bg-mono-300"
      role="img"
      aria-label={`Niveau ${Math.round(pct)} %${minPct !== null ? `, minimum à ${Math.round(minPct)} %` : ''}`}
    >
      <div className={`h-full rounded-full ${couleur}`} style={{ width: `${item.currentStock > 0 ? Math.max(pct, 4) : 0}%` }} />
      {minPct !== null && (
        <div className="absolute -top-1 -bottom-1 w-0.5 rounded bg-[#111111] dark:bg-white" style={{ left: `calc(${minPct}% - 1px)` }} />
      )}
    </div>
  );
}

function StatutPastille({ status }: { status: 'ok' | 'low' | 'critical' }) {
  if (status === 'ok') {
    return <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400"><CheckCircle2 className="w-3 h-3" /> OK</span>;
  }
  if (status === 'low') {
    return <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400"><MinusCircle className="w-3 h-3" /> Bas</span>;
  }
  return <span className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold bg-red-600 text-white"><Flame className="w-3 h-3" /> Rupture</span>;
}

/** Les cinq actions d'un article, en cibles tactiles de 44 px. */
function ActionsArticle({ onPerte, onPeser, onReappro, onModifier, onSupprimer, nom }: {
  onPerte: () => void; onPeser: () => void; onReappro: () => void; onModifier: () => void; onSupprimer: () => void; nom: string;
}) {
  const b = 'inline-flex items-center justify-center w-11 h-11 rounded-xl transition-colors';
  return (
    <div className="flex items-center justify-end gap-0.5">
      <button onClick={onPeser} className={`${b} hover:bg-emerald-50 dark:hover:bg-emerald-900/30 text-emerald-600 dark:text-emerald-400`} title="Peser avec la balance" aria-label={`Peser ${nom}`}><Scale className="w-5 h-5" /></button>
      <button onClick={onReappro} className={`${b} hover:bg-teal-50 dark:hover:bg-teal-900/30 text-teal-600 dark:text-teal-400`} title="Réapprovisionner" aria-label={`Réapprovisionner ${nom}`}><RefreshCw className="w-5 h-5" /></button>
      <button onClick={onModifier} className={`${b} hover:bg-mono-950 dark:hover:bg-[#171717] text-[#737373] dark:text-mono-700`} title="Modifier" aria-label={`Modifier ${nom}`}><Pencil className="w-5 h-5" /></button>
      <button onClick={onPerte} className={`${b} hover:bg-red-50 dark:hover:bg-red-900/30 text-red-500 dark:text-red-400`} title="Déclarer une perte" aria-label={`Déclarer une perte sur ${nom}`}><Trash className="w-5 h-5" /></button>
      <button onClick={onSupprimer} className={`${b} hover:bg-red-50 dark:hover:bg-red-900/30 text-red-600 dark:text-red-400`} title="Supprimer de l'inventaire" aria-label={`Supprimer ${nom} de l'inventaire`}><Trash2 className="w-5 h-5" /></button>
    </div>
  );
}

export default function Inventory() {
  const { t } = useTranslation();
  const { showToast } = useToast();
  const { selectedRestaurant, loading: restaurantLoading } = useRestaurant();
  const [items, setItems] = useState<InventoryItem[]>([]);
  const [alerts, setAlerts] = useState<InventoryItem[]>([]);
  const [valueData, setValueData] = useState<InventoryValue | null>(null);
  const [suggestions, setSuggestions] = useState<Ingredient[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterLocation, setFilterLocation] = useState<LocationType>('');
  const [filterAlertOnly, setFilterAlertOnly] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('name');
  const [sortDir, setSortDir] = useState<SortDir>('asc');

  // Advanced filters (via FilterPanel)
  const [inventoryFilters, setInventoryFilters] = useState<FilterValues>({
    stockLevel: [],
    category: '',
    expiry: { from: '', to: '' },
  });

  // Catégories repliées dans la liste groupée
  const [catsRepliees, setCatsRepliees] = useState<Set<string>>(new Set());

  // Modals
  const [showAddModal, setShowAddModal] = useState(false);
  const [showRestockModal, setShowRestockModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<number | null>(null);
  const [showWasteModal, setShowWasteModal] = useState(false);

  // Weigh modal
  const [weighTarget, setWeighTarget] = useState<InventoryItem | null>(null);

  // Barcode scanner
  const [showScanner, setShowScanner] = useState(false);
  const [scannerSupported, setScannerSupported] = useState(true);
  const [scannerError, setScannerError] = useState('');
  const [lastScannedBarcode, setLastScannedBarcode] = useState('');
  const [allIngredients, setAllIngredients] = useState<Ingredient[]>([]);
  // FIX 2026-09-25 : la boucle du scanner (setInterval) garde la fonction du rendu
  // ou elle a ete creee, ou allIngredients valait encore [] : le premier scan ne
  // trouvait jamais l'ingredient. La reference voit toujours la liste a jour.
  const allIngredientsRef = useRef<Ingredient[]>([]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const scanIntervalRef = useRef<number | null>(null);

  // Auto-reorder
  const [showReorderModal, setShowReorderModal] = useState(false);
  const [reorderGroups, setReorderGroups] = useState<AutoReorderGroup[]>([]);
  const [reorderLoading, setReorderLoading] = useState(false);
  const [reorderConfirming, setReorderConfirming] = useState(false);
  const [editedQuantities, setEditedQuantities] = useState<Record<string, number>>({});
  const [expandedSuppliers, setExpandedSuppliers] = useState<Set<string>>(new Set());
  const [reorderBelowCount, setReorderBelowCount] = useState(0);

  // Inventaire à la balance piloté à la voix (plein écran)
  const [showVoiceWeigh, setShowVoiceWeigh] = useState(false);

  // Smart dashboard visibility
  const [showSmartDashboard, setShowSmartDashboard] = useState(true);

  // Quick restock inline
  const [quickRestockId, setQuickRestockId] = useState<number | null>(null);
  const [quickRestockQty, setQuickRestockQty] = useState('');

  // Bulk selection
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set());

  // Forms
  const [addForm, setAddForm] = useState({ ingredientId: 0, currentStock: '', minStock: '', unit: '', expirationDate: '', location: '' as LocationType });
  const [restockForm, setRestockForm] = useState({ id: 0, name: '', quantity: '' });
  const [editForm, setEditForm] = useState({ id: 0, currentStock: '', minStock: '', maxStock: '', unit: '', notes: '', expirationDate: '', location: '' as LocationType });
  const [editingStockId, setEditingStockId] = useState<number | null>(null);
  const [inlineStock, setInlineStock] = useState('');
  const [savingBulk, setSavingBulk] = useState(false);

  // Waste form
  const [wasteForm, setWasteForm] = useState({ itemId: 0, ingredientId: 0, ingredientName: '', unit: '', quantity: '', reason: 'expired', notes: '' });

  async function loadData() {
    try {
      setLoading(true);
      const [inv, alertsData, val, sugg] = await Promise.all([
        fetchInventory(),
        fetchInventoryAlerts(),
        fetchInventoryValue(),
        fetchInventorySuggestions(),
      ]);
      setItems(inv);
      setAlerts(alertsData);
      setValueData(val);
      setSuggestions(sugg);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur de chargement';
      showToast(message, 'error');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (restaurantLoading || !selectedRestaurant) return;
    loadData();
  }, [selectedRestaurant, restaurantLoading]);

  // Compute alert counts
  const criticalCount = useMemo(() => items.filter(i => i.currentStock <= 0).length, [items]);
  const lowCount = useMemo(() => items.filter(i => i.currentStock > 0 && i.currentStock < i.minStock).length, [items]);

  // Compute below-minimum count for auto-reorder badge
  useEffect(() => {
    const belowMin = items.filter(i => i.currentStock < i.minStock && i.minStock > 0).length;
    setReorderBelowCount(belowMin);
  }, [items]);

  // Compute total stock value from items directly (for the big card)
  const computedTotalValue = useMemo(() => {
    return items.reduce((sum, item) => {
      return sum + (item.currentStock / getUnitDivisor(item.ingredient.unit)) * item.ingredient.pricePerUnit;
    }, 0);
  }, [items]);

  // Expiring soon items
  const expiringItems = useMemo(() => {
    return items
      .map(item => {
        const meta = parseMeta(item.notes);
        const days = getDaysUntilExpiry(meta.expirationDate);
        return { item, days, expirationDate: meta.expirationDate };
      })
      .filter(x => x.days !== null && x.days <= 7)
      .sort((a, b) => (a.days ?? 999) - (b.days ?? 999));
  }, [items]);

  // ── SMART AUTO-REORDER: Items below minStock with order details ──
  const reorderItems = useMemo(() => {
    return items
      .filter(i => i.currentStock < i.minStock && i.minStock > 0)
      .map(item => {
        const suggestedQty = Math.max(0, item.minStock * 2 - item.currentStock);
        const unitPrice = item.ingredient.pricePerUnit / getUnitDivisor(item.ingredient.unit);
        const estimatedCost = suggestedQty * unitPrice;
        return {
          item,
          suggestedQty: Math.round(suggestedQty * 100) / 100,
          estimatedCost: Math.round(estimatedCost * 100) / 100,
          supplier: item.ingredient.supplier || 'Non assigné',
        };
      })
      .sort((a, b) => a.item.currentStock / a.item.minStock - b.item.currentStock / b.item.minStock);
  }, [items]);

  // Group reorder items by supplier
  const reorderBySupplier = useMemo(() => {
    const map = new Map<string, typeof reorderItems>();
    reorderItems.forEach(ri => {
      const key = ri.supplier;
      if (!map.has(key)) map.set(key, []);
      map.get(key)!.push(ri);
    });
    return Array.from(map.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  }, [reorderItems]);

  // ── SMART STOCK PREDICTIONS: Days remaining per item ──
  const stockPredictions = useMemo(() => {
    return items
      .map(item => {
        const daysLeft = getDaysRemaining(item);
        const depletionDate = getDepletionDate(item);
        const urgency = getDaysRemainingUrgency(daysLeft);
        const dailyRate = getDailyConsumptionRate(item);
        return { item, daysLeft, depletionDate, urgency, dailyRate };
      })
      .filter(p => p.urgency === 'critical' || p.urgency === 'warning')
      .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999));
  }, [items]);

  // ── FIFO ALERTS: Items with new stock added but old stock still near expiry ──
  const fifoAlerts = useMemo(() => {
    return items
      .filter(item => {
        const meta = parseMeta(item.notes);
        if (!meta.expirationDate) return false;
        const daysToExpiry = getDaysUntilExpiry(meta.expirationDate);
        // FIFO alert: item has been recently restocked but old stock expires soon
        if (daysToExpiry !== null && daysToExpiry <= 3 && item.lastRestockDate) {
          const restockDate = new Date(item.lastRestockDate);
          const daysSinceRestock = (new Date().getTime() - restockDate.getTime()) / (1000 * 60 * 60 * 24);
          return daysSinceRestock < 7; // Restocked within last 7 days but expiring within 3
        }
        return false;
      })
      .map(item => {
        const meta = parseMeta(item.notes);
        return { item, expirationDate: meta.expirationDate!, daysLeft: getDaysUntilExpiry(meta.expirationDate)! };
      });
  }, [items]);

  // ── CATÉGORIES : nombre d'articles, valeur et alertes (tuiles, graphique, en-têtes de groupe) ──
  const categoryStats = useMemo(() => {
    const map = new Map<string, { count: number; value: number; alerts: number }>();
    items.forEach(item => {
      const cat = item.ingredient.category;
      const st = map.get(cat) || { count: 0, value: 0, alerts: 0 };
      st.count += 1;
      st.value += valeurArticle(item);
      if (getStatus(item) !== 'ok') st.alerts += 1;
      map.set(cat, st);
    });
    return Array.from(map.entries())
      .map(([category, st]) => ({ category, ...st, value: Math.round(st.value * 100) / 100 }))
      .sort((a, b) => b.value - a.value || a.category.localeCompare(b.category));
  }, [items]);

  // Une couleur stable par catégorie (ordre de valeur), partagée par la barre, les tuiles et les en-têtes
  const catColorMap = useMemo(() => {
    const m = new Map<string, string>();
    categoryStats.forEach((c, i) => m.set(c.category, CAT_COLORS[i % CAT_COLORS.length]));
    return m;
  }, [categoryStats]);
  const catColor = (cat: string) => catColorMap.get(cat) || '#A3A3A3';

  // Alertes serveur qui ne figurent pas déjà dans la liste « à commander »
  const alertsHorsCommande = useMemo(() => {
    const ids = new Set(reorderItems.map(r => r.item.id));
    return alerts.filter(a => !ids.has(a.id));
  }, [alerts, reorderItems]);

  // Smart search suggestions for inventory
  const inventorySearchSuggestions = useMemo<SearchSuggestion[]>(() => {
    if (!search.trim()) return [];
    const q = search.toLowerCase();
    return items
      .filter((item) => item.ingredient?.name?.toLowerCase().includes(q))
      .slice(0, 8)
      .map((item) => ({
        id: `inv-${item.id}`,
        label: item.ingredient.name,
        category: 'Inventaire',
        icon: Package,
        onSelect: () => setSearch(item.ingredient.name),
      }));
  }, [search, items]);

  // Filter definitions for inventory FilterPanel
  const inventoryFilterDefs = useMemo<FilterDef[]>(() => [
    {
      key: 'stockLevel',
      label: 'Niveau de stock',
      type: 'checkbox-group',
      options: [
        { value: 'critical', label: 'Critique' },
        { value: 'low', label: 'Bas' },
        { value: 'ok', label: 'OK' },
        { value: 'over', label: 'Excédentaire' },
      ],
    },
    {
      key: 'category',
      label: 'Catégorie',
      type: 'select',
      placeholder: 'Toutes les catégories',
      options: Object.keys(CATEGORY_EMOJIS).map((c) => ({ value: c, label: c })),
    },
    {
      key: 'expiry',
      label: 'Date d\'expiration',
      type: 'date-range',
    },
  ], []);

  // Filtered and sorted items
  const filteredItems = useMemo(() => {
    let result = [...items];
    if (search) {
      const q = search.toLowerCase();
      result = result.filter(item => item.ingredient?.name?.toLowerCase().includes(q));
    }
    if (filterCategory) {
      result = result.filter(item => item.ingredient?.category === filterCategory);
    }
    if (filterLocation) {
      result = result.filter(item => {
        const meta = parseMeta(item.notes);
        return meta.location === filterLocation;
      });
    }
    if (filterAlertOnly) {
      result = result.filter(item => {
        const status = getStatus(item);
        return status === 'critical' || status === 'low';
      });
    }

    // Advanced filters
    const fStockLevel: string[] = inventoryFilters.stockLevel || [];
    const fCategory = inventoryFilters.category || '';
    const fExpiry = inventoryFilters.expiry || { from: '', to: '' };

    if (fStockLevel.length > 0) {
      result = result.filter(item => {
        const status = getStatus(item);
        return fStockLevel.includes(status);
      });
    }
    if (fCategory) {
      result = result.filter(item => item.ingredient?.category === fCategory);
    }
    if (fExpiry.from || fExpiry.to) {
      result = result.filter(item => {
        const meta = parseMeta(item.notes);
        if (!meta.expirationDate) return false;
        const d = new Date(meta.expirationDate);
        if (fExpiry.from && d < new Date(fExpiry.from)) return false;
        if (fExpiry.to && d > new Date(fExpiry.to)) return false;
        return true;
      });
    }

    result.sort((a, b) => {
      // Always sort expired items to top
      const metaA = parseMeta(a.notes);
      const metaB = parseMeta(b.notes);
      const expA = getExpirationOrder(getExpirationStatus(metaA.expirationDate));
      const expB = getExpirationOrder(getExpirationStatus(metaB.expirationDate));
      if (expA !== expB) return expA - expB;

      let cmp = 0;
      switch (sortKey) {
        case 'name':
          cmp = a.ingredient.name.localeCompare(b.ingredient.name);
          break;
        case 'currentStock':
          cmp = a.currentStock - b.currentStock;
          break;
        case 'value':
          cmp = ((a.currentStock / getUnitDivisor(a.ingredient.unit)) * a.ingredient.pricePerUnit) - ((b.currentStock / getUnitDivisor(b.ingredient.unit)) * b.ingredient.pricePerUnit);
          break;
        case 'status':
          cmp = getStatusOrder(getStatus(a)) - getStatusOrder(getStatus(b));
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return result;
  }, [items, search, filterCategory, filterLocation, filterAlertOnly, sortKey, sortDir, inventoryFilters]);

  function toggleSort(key: SortKey) {
    if (sortKey === key) setSortDir(d => d === 'asc' ? 'desc' : 'asc');
    else { setSortKey(key); setSortDir('asc'); }
  }

  // Liste groupée par catégorie (même ordre que les tuiles : de la plus grosse valeur à la plus petite)
  const groupedItems = useMemo(() => {
    const ordre = new Map(categoryStats.map((c, i) => [c.category, i]));
    const map = new Map<string, InventoryItem[]>();
    filteredItems.forEach(item => {
      const cat = item.ingredient.category;
      if (!map.has(cat)) map.set(cat, []);
      map.get(cat)!.push(item);
    });
    return Array.from(map.entries()).sort((a, b) => (ordre.get(a[0]) ?? 999) - (ordre.get(b[0]) ?? 999));
  }, [filteredItems, categoryStats]);

  // --- Bulk selection helpers ---
  function toggleSelect(id: number) {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAll() {
    if (selectedIds.size === filteredItems.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(filteredItems.map(i => i.id)));
    }
  }

  function handleBulkExportCSV() {
    const selected = filteredItems.filter(i => selectedIds.has(i.id));
    if (selected.length === 0) { showToast('Aucun article sélectionné', 'error'); return; }
    const header = '"Ingredient";"Categorie";"Stock actuel";"Unite";"Stock min";"Stock max";"Valeur";"Statut";"Emplacement";"Date expiration"\n';
    const rows = selected.map(item => {
      const val = ((item.currentStock / getUnitDivisor(item.ingredient.unit)) * item.ingredient.pricePerUnit).toFixed(2);
      const status = getStatus(item) === 'ok' ? 'OK' : getStatus(item) === 'low' ? 'Bas' : 'Critique';
      const meta = parseMeta(item.notes);
      return `"${item.ingredient.name}";"${item.ingredient.category}";${item.currentStock};"${item.unit}";${item.minStock};${item.maxStock || ''};${val};"${status}";"${meta.location || ''}";"${meta.expirationDate || ''}"`;
    }).join('\n');
    const blob = new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inventaire_selection_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast(`${selected.length} article(s) exporté(s) en CSV`, 'success');
  }

  async function handleBulkReorder() {
    const selected = items.filter(i => selectedIds.has(i.id) && i.currentStock < i.minStock);
    if (selected.length === 0) {
      showToast('Aucun article en stock bas dans la sélection', 'error');
      return;
    }
    // Open the reorder modal which handles the full workflow
    openReorderModal();
  }

  // --- Quick Restock inline ---
  async function handleQuickRestock(itemId: number) {
    const qty = parseFloat(quickRestockQty);
    if (!qty || qty <= 0) { showToast('Quantité invalide', 'error'); return; }
    try {
      await restockInventoryItem(itemId, qty);
      showToast(`+${fmtNum(qty)} ajouté au stock`, 'success');
      setQuickRestockId(null);
      setQuickRestockQty('');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    }
  }

  // --- Handlers ---
  async function handleAdd() {
    if (!addForm.ingredientId) { showToast('Sélectionnez un ingrédient', 'error'); return; }
    try {
      const meta: ItemMeta = {};
      if (addForm.expirationDate) meta.expirationDate = addForm.expirationDate;
      if (addForm.location) meta.location = addForm.location;
      const notesStr = serializeMeta(meta);

      await addToInventory({
        ingredientId: addForm.ingredientId,
        currentStock: parseFloat(addForm.currentStock) || 0,
        minStock: parseFloat(addForm.minStock) || 0,
        unit: addForm.unit || undefined,
        notes: notesStr || undefined,
      });
      showToast('Ingrédient ajouté à l\'inventaire', 'success');
      updateOnboardingStep('stockConfigured', true);
      setShowAddModal(false);
      setAddForm({ ingredientId: 0, currentStock: '', minStock: '', unit: '', expirationDate: '', location: '' });
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    }
  }

  async function handleRestock() {
    const qty = parseFloat(restockForm.quantity);
    if (!qty || qty <= 0) { showToast('Quantité invalide', 'error'); return; }
    try {
      await restockInventoryItem(restockForm.id, qty);
      showToast('Stock mis à jour', 'success');
      setShowRestockModal(false);
      setRestockForm({ id: 0, name: '', quantity: '' });
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    }
  }

  async function handleEdit() {
    try {
      // Merge existing meta with new values
      const existingItem = items.find(i => i.id === editForm.id);
      const existingMeta = existingItem ? parseMeta(existingItem.notes) : {};
      const meta: ItemMeta = {
        ...existingMeta,
        expirationDate: editForm.expirationDate || undefined,
        location: editForm.location || undefined,
      };
      // Preserve original notes text
      if (editForm.notes && editForm.notes !== serializeMeta(existingMeta)) {
        meta._originalNotes = editForm.notes;
      }
      const notesStr = serializeMeta(meta);

      const data: Partial<{ currentStock: number; minStock: number; maxStock: number | null; unit: string; notes: string }> = {};
      if (editForm.currentStock !== '') data.currentStock = parseFloat(editForm.currentStock);
      if (editForm.minStock !== '') data.minStock = parseFloat(editForm.minStock);
      data.maxStock = editForm.maxStock ? parseFloat(editForm.maxStock) : null;
      if (editForm.unit) data.unit = editForm.unit;
      data.notes = notesStr || undefined;
      await updateInventoryItem(editForm.id, data);
      showToast('Inventaire mis à jour', 'success');
      setShowEditModal(false);
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    }
  }

  async function handleDelete() {
    if (!deleteTarget) return;
    try {
      await deleteInventoryItem(deleteTarget);
      showToast('Supprimé de l\'inventaire', 'success');
      setDeleteTarget(null);
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    }
  }

  async function handleInlineStockSave(itemId: number) {
    const val = parseFloat(inlineStock);
    if (isNaN(val) || val < 0) { showToast('Valeur invalide', 'error'); return; }
    try {
      await updateInventoryItem(itemId, { currentStock: val });
      setEditingStockId(null);
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    }
  }

  async function handleBulkAdd() {
    setSavingBulk(true);
    try {
      let added = 0;
      for (const ing of suggestions) {
        try {
          await addToInventory({ ingredientId: ing.id, currentStock: 0, minStock: 0 });
          added++;
        } catch { /* skip duplicates */ }
      }
      showToast(`${added} ingrédient(s) ajouté(s) à l'inventaire`, 'success');
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    } finally {
      setSavingBulk(false);
    }
  }

  async function handleWeighComplete(data: { weight: number; mode: 'set' | 'add' }) {
    if (!weighTarget) return;
    try {
      const valueStr = weighTarget.ingredient.pricePerUnit > 0
        ? ` (${formatCurrency((data.weight / getUnitDivisor(weighTarget.ingredient.unit)) * weighTarget.ingredient.pricePerUnit)})`
        : '';
      if (data.mode === 'set') {
        await updateInventoryItem(weighTarget.id, { currentStock: data.weight });
        showToast(`Stock mis a jour : ${data.weight} ${weighTarget.unit}${valueStr}`, 'success');
      } else {
        await restockInventoryItem(weighTarget.id, data.weight);
        showToast(`Stock mis a jour : ${data.weight} ${weighTarget.unit}${valueStr}`, 'success');
      }
      setWeighTarget(null);
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur lors de la mise à jour';
      showToast(message, 'error');
    }
  }

  // ── Auto-Reorder ─────────────────────────────────────────────────
  async function openReorderModal() {
    setShowReorderModal(true);
    setReorderLoading(true);
    setEditedQuantities({});
    setExpandedSuppliers(new Set());
    try {
      const groups = await fetchAutoReorderSuggestions();
      setReorderGroups(groups);
      // Expand all suppliers by default
      setExpandedSuppliers(new Set(groups.map(g => g.supplier)));
      // Initialize edited quantities from suggestions
      const qtyMap: Record<string, number> = {};
      for (const group of groups) {
        for (const item of group.items) {
          qtyMap[`${group.supplier}-${item.ingredientId}`] = item.suggestedQty;
        }
      }
      setEditedQuantities(qtyMap);
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    } finally {
      setReorderLoading(false);
    }
  }

  function getEditedQty(supplier: string, ingredientId: number): number {
    const key = `${supplier}-${ingredientId}`;
    return editedQuantities[key] ?? 0;
  }

  function setEditedQty(supplier: string, ingredientId: number, qty: number) {
    const key = `${supplier}-${ingredientId}`;
    setEditedQuantities(prev => ({ ...prev, [key]: Math.max(0, qty) }));
  }

  function getGroupEstimatedCost(group: AutoReorderGroup): number {
    let total = 0;
    for (const item of group.items) {
      const qty = getEditedQty(group.supplier, item.ingredientId);
      const ratio = item.suggestedQty > 0 ? qty / item.suggestedQty : 0;
      total += item.estimatedCost * ratio;
    }
    return Math.round(total * 100) / 100;
  }

  function toggleSupplier(supplier: string) {
    setExpandedSuppliers(prev => {
      const next = new Set(prev);
      if (next.has(supplier)) next.delete(supplier);
      else next.add(supplier);
      return next;
    });
  }

  async function handleConfirmReorder(supplierFilter?: string) {
    setReorderConfirming(true);
    try {
      const groupsToOrder = supplierFilter
        ? reorderGroups.filter(g => g.supplier === supplierFilter)
        : reorderGroups;

      const orders = groupsToOrder.map(group => ({
        supplier: group.supplier,
        supplierId: group.supplierId,
        items: group.items
          .filter(item => getEditedQty(group.supplier, item.ingredientId) > 0)
          .map(item => {
            const qty = getEditedQty(group.supplier, item.ingredientId);
            const unitPrice = item.suggestedQty > 0 ? (item.estimatedCost / item.suggestedQty) : 0;
            return {
              ingredientId: item.ingredientId,
              productName: item.ingredient,
              quantity: qty,
              unit: item.unit,
              unitPrice: Math.round(unitPrice * 100) / 100,
            };
          }),
      })).filter(o => o.items.length > 0);

      if (orders.length === 0) {
        showToast('Aucun article avec une quantité > 0', 'error');
        setReorderConfirming(false);
        return;
      }

      const result = await confirmAutoReorder(orders);
      showToast(`${result.count} commande${result.count > 1 ? 's' : ''} créée${result.count > 1 ? 's' : ''}`, 'success');

      if (supplierFilter) {
        // Remove ordered supplier from the list
        setReorderGroups(prev => prev.filter(g => g.supplier !== supplierFilter));
      } else {
        setShowReorderModal(false);
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    } finally {
      setReorderConfirming(false);
    }
  }

  // ── WhatsApp Ordering ─────────────────────────────────────────────────
  function handleWhatsAppOrder(supplierName: string) {
    const supplierItems = reorderItems.filter(ri => ri.supplier === supplierName);
    if (supplierItems.length === 0) return;
    const orderList = supplierItems.map(ri => ({
      name: ri.item.ingredient.name,
      qty: ri.suggestedQty,
      unit: ri.item.unit,
    }));
    const msg = buildWhatsAppMessage(supplierName, orderList);
    window.open(`https://wa.me/?text=${msg}`, '_blank');
  }

  function handleWhatsAppOrderAll() {
    reorderBySupplier.forEach(([supplier]) => {
      handleWhatsAppOrder(supplier);
    });
  }

  // ── Barcode Scanner ─────────────────────────────────────────────────
  const stopScanner = useCallback(() => {
    if (scanIntervalRef.current) {
      clearInterval(scanIntervalRef.current);
      scanIntervalRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach(track => track.stop());
      streamRef.current = null;
    }
  }, []);

  async function startScanner() {
    setScannerError('');
    setLastScannedBarcode('');

    // Check BarcodeDetector support
    if (typeof BarcodeDetector === 'undefined') {
      setScannerSupported(false);
      setScannerError('Lecture de code-barres non prise en charge par ce navigateur. Utilisez Chrome 83+ ou Edge 83+.');
      return;
    }

    // Load all ingredients for barcode lookup
    try {
      const ings = await fetchIngredients();
      allIngredientsRef.current = ings;
      setAllIngredients(ings);
    } catch {
      // fallback: use suggestions + items
    }

    setShowScanner(true);

    // Wait for video element to mount
    setTimeout(async () => {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: 'environment', width: { ideal: 1280 }, height: { ideal: 720 } }
        });
        streamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const detector = new BarcodeDetector({
          formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39']
        });

        // Poll for barcodes
        scanIntervalRef.current = window.setInterval(async () => {
          if (!videoRef.current || videoRef.current.readyState < 2) return;
          try {
            const barcodes = await detector.detect(videoRef.current);
            if (barcodes.length > 0) {
              const code = barcodes[0].rawValue;
              setLastScannedBarcode(code);
              handleBarcodeDetected(code);
            }
          } catch {
            // detection frame error, continue
          }
        }, 300);
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Erreur caméra';
        setScannerError(`Impossible d'accéder à la caméra : ${message}`);
      }
    }, 100);
  }

  function handleBarcodeDetected(barcode: string) {
    stopScanner();
    setShowScanner(false);

    // Search in inventory items first
    const inventoryMatch = items.find(item => item.ingredient?.barcode === barcode);
    if (inventoryMatch) {
      openRestock(inventoryMatch);
      showToast(`Code-barres détecté : ${inventoryMatch.ingredient.name}`, 'success');
      return;
    }

    // Search in all ingredients (not yet in inventory)
    const ingredientMatch = (allIngredientsRef.current.length ? allIngredientsRef.current : allIngredients).find(ing => ing.barcode === barcode);
    if (ingredientMatch) {
      // Pre-fill add form with this ingredient
      setAddForm({
        ingredientId: ingredientMatch.id,
        currentStock: '',
        minStock: '',
        unit: ingredientMatch.unit,
        expirationDate: '',
        location: '',
      });
      setShowAddModal(true);
      showToast(`Code-barres détecté : ${ingredientMatch.name} (pas encore en inventaire)`, 'info');
      return;
    }

    // Not found
    showToast(`Code-barres ${barcode} introuvable. Ajoutez-le d'abord dans les ingrédients.`, 'error');
  }

  function closeScanner() {
    stopScanner();
    setShowScanner(false);
  }

  // Cleanup scanner on unmount
  useEffect(() => {
    return () => { stopScanner(); };
  }, [stopScanner]);

  // Waste handler
  async function handleWasteSubmit() {
    const qty = parseFloat(wasteForm.quantity);
    if (!qty || qty <= 0) { showToast('Quantité invalide', 'error'); return; }
    try {
      await createWasteLog({
        ingredientId: wasteForm.ingredientId,
        quantity: qty,
        unit: wasteForm.unit,
        reason: wasteForm.reason,
        date: new Date().toISOString(),
        notes: wasteForm.notes || undefined,
      });
      // Also reduce stock
      const item = items.find(i => i.id === wasteForm.itemId);
      if (item) {
        const newStock = Math.max(0, item.currentStock - qty);
        await updateInventoryItem(wasteForm.itemId, { currentStock: newStock });
      }
      showToast('Perte déclarée et stock mis à jour', 'success');
      setShowWasteModal(false);
      setWasteForm({ itemId: 0, ingredientId: 0, ingredientName: '', unit: '', quantity: '', reason: 'expired', notes: '' });
      loadData();
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Erreur';
      showToast(message, 'error');
    }
  }

  function openWaste(item: InventoryItem) {
    setWasteForm({
      itemId: item.id,
      ingredientId: item.ingredientId,
      ingredientName: item.ingredient.name,
      unit: item.unit,
      quantity: '',
      reason: 'expired',
      notes: '',
    });
    setShowWasteModal(true);
  }

  function handleExportCSV() {
    const header = '"Ingredient";"Categorie";"Stock actuel";"Unite";"Stock min";"Stock max";"Valeur";"Statut";"Emplacement";"Date expiration"\n';
    const rows = filteredItems.map(item => {
      const val = ((item.currentStock / getUnitDivisor(item.ingredient.unit)) * item.ingredient.pricePerUnit).toFixed(2);
      const status = getStatus(item) === 'ok' ? 'OK' : getStatus(item) === 'low' ? 'Bas' : 'Critique';
      const meta = parseMeta(item.notes);
      return `"${item.ingredient.name}";"${item.ingredient.category}";${item.currentStock};"${item.unit}";${item.minStock};${item.maxStock || ''};${val};"${status}";"${meta.location || ''}";"${meta.expirationDate || ''}"`;
    }).join('\n');
    const blob = new Blob(['\uFEFF' + header + rows], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `inventaire_${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Export CSV téléchargé', 'success');
  }

  function handlePrint() {
    window.print();
  }

  function openRestock(item: InventoryItem) {
    setRestockForm({ id: item.id, name: item.ingredient.name, quantity: '' });
    setShowRestockModal(true);
  }

  function openEdit(item: InventoryItem) {
    const meta = parseMeta(item.notes);
    setEditForm({
      id: item.id,
      currentStock: String(item.currentStock),
      minStock: String(item.minStock),
      maxStock: item.maxStock ? String(item.maxStock) : '',
      unit: item.unit,
      notes: meta._originalNotes || '',
      expirationDate: meta.expirationDate || '',
      location: (meta.location as LocationType) || '',
    });
    setShowEditModal(true);
  }

  // Last update date
  const lastUpdate = useMemo(() => {
    if (items.length === 0) return null;
    const dates = items.map(i => new Date(i.updatedAt).getTime()).filter(t => Number.isFinite(t));
    if (dates.length === 0) return null;
    return new Date(Math.max(...dates));
  }, [items]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-20">
        <Loader2 className="w-8 h-8 animate-spin text-teal-500" />
      </div>
    );
  }

  const totalAlertes = criticalCount + lowCount;
  const coutCommande = reorderItems.reduce((s, r) => s + r.estimatedCost, 0);
  const nbPerimes = expiringItems.filter(x => (x.days ?? 1) < 0).length;
  const fifoIds = new Set(fifoAlerts.map(f => f.item.id));
  const aFaireCommande = reorderItems.length > 0 || alertsHorsCommande.length > 0;
  const aFaireUtiliser = expiringItems.length > 0 || stockPredictions.length > 0;
  const sortValue = `${sortKey}-${sortDir}`;

  function allerA(id: string) {
    requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
  }

  function toggleCategorieRepliee(cat: string) {
    setCatsRepliees(prev => {
      const next = new Set(prev);
      if (next.has(cat)) next.delete(cat);
      else next.add(cat);
      return next;
    });
  }

  const tuileBase = 'text-left rounded-2xl border p-4 min-h-[104px] flex flex-col justify-between transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-teal-500';
  const actionSecondaire = 'flex items-center gap-1.5 px-3 min-h-[44px] rounded-xl border border-mono-900 dark:border-mono-200 text-sm text-[#737373] dark:text-mono-700 hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors';
  const actionPrincipale = 'relative flex items-center gap-1.5 px-4 min-h-[48px] rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111] text-sm font-medium hover:opacity-90 transition-opacity';
  const boutonIcone = 'inline-flex items-center justify-center w-11 h-11 rounded-xl transition-colors';

  return (
    <div className="space-y-5 min-w-0">
      {/* ══════ EN-TÊTE + ACTIONS ══════ */}
      <div className="flex flex-col xl:flex-row xl:items-end justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold font-satoshi flex items-center gap-2 text-mono-100 dark:text-white">
            <Package className="w-6 h-6 sm:w-7 sm:h-7 text-teal-600" />
            Inventaire
          </h1>
          <p className="text-sm font-general-sans text-mono-500 dark:text-mono-700 mt-1">
            Ce qui manque, ce qui part bientôt, puis tout le stock rangé par catégorie
            {lastUpdate && (
              <> · mis à jour le {lastUpdate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })} à {lastUpdate.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</>
            )}
          </p>
        </div>
        <div className="flex flex-col gap-2 no-print">
          <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2 xl:justify-end">
            <button
              onClick={() => setShowVoiceWeigh(true)}
              className="col-span-2 flex items-center justify-center gap-2 px-5 min-h-[56px] bg-teal-600 hover:bg-teal-500 text-white text-base font-semibold rounded-xl transition-colors"
            >
              <Scale className="w-5 h-5" /> Inventaire à la balance
            </button>
            <button onClick={() => { setAddForm({ ingredientId: 0, currentStock: '', minStock: '', unit: '', expirationDate: '', location: '' }); setShowAddModal(true); }} className={`${actionPrincipale} justify-center`}>
              <Plus className="w-4 h-4" /> Ajouter
            </button>
            <button onClick={startScanner} className={`${actionPrincipale} justify-center`}>
              <ScanBarcode className="w-4 h-4" /> Scanner
            </button>
            <button onClick={openReorderModal} className={`${actionPrincipale} justify-center col-span-2 sm:col-span-1`}>
              <ShoppingCart className="w-4 h-4" /> Réappro auto
              {reorderBelowCount > 0 && (
                <span className="absolute -top-1.5 -right-1.5 min-w-[22px] h-[22px] flex items-center justify-center px-1 text-[11px] font-bold rounded-full bg-red-600 text-white">
                  {reorderBelowCount}
                </span>
              )}
            </button>
          </div>
          <div className="flex flex-wrap gap-2 xl:justify-end">
            {suggestions.length > 0 && (
              <button onClick={handleBulkAdd} disabled={savingBulk} className={`${actionSecondaire} disabled:opacity-50`} title="Ajouter d'un coup tous les ingrédients qui ne sont pas encore en inventaire">
                {savingBulk ? <Loader2 className="w-4 h-4 animate-spin" /> : <PackagePlus className="w-4 h-4" />}
                Inventaire complet ({suggestions.length})
              </button>
            )}
            <button onClick={handleExportCSV} className={actionSecondaire}>
              <Download className="w-4 h-4" /> Export CSV
            </button>
            <button onClick={handlePrint} className={actionSecondaire}>
              <Printer className="w-4 h-4" /> Imprimer
            </button>
          </div>
        </div>
      </div>

      {/* ══════ SITUATION EN UN COUP D'ŒIL (4 tuiles cliquables) ══════ */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <button
          onClick={() => { setShowSmartDashboard(true); allerA('inv-a-commander'); }}
          disabled={!aFaireCommande}
          className={`${tuileBase} ${reorderItems.length > 0 ? 'bg-red-50 dark:bg-red-900/15 border-red-200 dark:border-red-900/60 hover:bg-red-100/70 dark:hover:bg-red-900/25' : 'bg-white dark:bg-mono-50 border-mono-900 dark:border-mono-200 disabled:cursor-default'}`}
        >
          <span className="flex items-center gap-1.5 text-sm font-medium text-[#737373] dark:text-mono-700">
            <ShoppingCart className="w-4 h-4" /> À commander
          </span>
          <span>
            <span className={`block text-3xl font-bold font-satoshi tabular-nums ${reorderItems.length > 0 ? 'text-red-600 dark:text-red-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {reorderItems.length}
            </span>
            <span className="block text-xs text-[#737373] dark:text-mono-700">
              {reorderItems.length > 0 ? `≈ ${formatCurrency(coutCommande)} · ${reorderBySupplier.length} fournisseur${reorderBySupplier.length > 1 ? 's' : ''}` : 'Rien à commander'}
            </span>
          </span>
        </button>

        <button
          onClick={() => { setFilterAlertOnly(v => !v); allerA('inv-liste'); }}
          className={`${tuileBase} ${filterAlertOnly ? 'ring-2 ring-[#111111] dark:ring-white' : ''} ${totalAlertes > 0 ? 'bg-amber-50 dark:bg-amber-900/15 border-amber-200 dark:border-amber-900/60 hover:bg-amber-100/70 dark:hover:bg-amber-900/25' : 'bg-white dark:bg-mono-50 border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717]'}`}
          aria-pressed={filterAlertOnly}
          title={filterAlertOnly ? 'Afficher tout le stock' : 'Ne montrer que les ruptures et stocks bas'}
        >
          <span className="flex items-center gap-1.5 text-sm font-medium text-[#737373] dark:text-mono-700">
            <AlertTriangle className="w-4 h-4" /> Ruptures et stock bas
          </span>
          <span>
            <span className={`block text-3xl font-bold font-satoshi tabular-nums ${totalAlertes > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {totalAlertes}
            </span>
            <span className="flex flex-wrap gap-1 mt-0.5">
              {criticalCount > 0 && <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-red-600 text-white">{criticalCount} en rupture</span>}
              {lowCount > 0 && <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-amber-500 text-white">{lowCount} stock bas</span>}
              {totalAlertes === 0 && <span className="text-xs text-[#737373] dark:text-mono-700">Tout est au-dessus du minimum</span>}
            </span>
          </span>
        </button>

        <button
          onClick={() => allerA('inv-a-utiliser')}
          disabled={!aFaireUtiliser}
          className={`${tuileBase} ${expiringItems.length > 0 ? 'bg-orange-50 dark:bg-orange-900/15 border-orange-200 dark:border-orange-900/60 hover:bg-orange-100/70 dark:hover:bg-orange-900/25' : 'bg-white dark:bg-mono-50 border-mono-900 dark:border-mono-200 disabled:cursor-default'}`}
        >
          <span className="flex items-center gap-1.5 text-sm font-medium text-[#737373] dark:text-mono-700">
            <Timer className="w-4 h-4" /> À utiliser sous 7 j
          </span>
          <span>
            <span className={`block text-3xl font-bold font-satoshi tabular-nums ${expiringItems.length > 0 ? 'text-orange-600 dark:text-orange-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
              {expiringItems.length}
            </span>
            <span className="flex flex-wrap gap-1 mt-0.5 text-xs text-[#737373] dark:text-mono-700">
              {expiringItems.length === 0 && 'Aucune date proche'}
              {nbPerimes > 0 && <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-red-600 text-white">{nbPerimes} périmé{nbPerimes > 1 ? 's' : ''}</span>}
              {fifoAlerts.length > 0 && <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-purple-600 text-white">{fifoAlerts.length} FIFO</span>}
            </span>
          </span>
        </button>

        <div className={`${tuileBase} bg-white dark:bg-mono-50 border-mono-900 dark:border-mono-200`}>
          <span className="flex items-center gap-1.5 text-sm font-medium text-[#737373] dark:text-mono-700">
            <TrendingUp className="w-4 h-4" /> Valeur du stock
          </span>
          <span>
            <span className="block text-2xl sm:text-3xl font-bold font-satoshi tabular-nums text-mono-100 dark:text-white tracking-tight">
              {formatCurrency(computedTotalValue)}
            </span>
            <span className="block text-xs text-[#737373] dark:text-mono-700">
              {items.length} article{items.length > 1 ? 's' : ''} · {categoryStats.length} catégorie{categoryStats.length > 1 ? 's' : ''}
            </span>
          </span>
        </div>
      </div>

      {/* ══════ À FAIRE MAINTENANT : commander / utiliser vite ══════ */}
      {(aFaireCommande || aFaireUtiliser) && (
        <div className={`grid gap-4 ${aFaireCommande && aFaireUtiliser ? 'xl:grid-cols-2' : ''} items-start`}>
          {aFaireCommande && (
            <section id="inv-a-commander" className="scroll-mt-20 bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 overflow-hidden min-w-0" aria-label="Ingrédients à commander">
              <button
                onClick={() => setShowSmartDashboard(!showSmartDashboard)}
                aria-expanded={showSmartDashboard}
                className="w-full flex items-center justify-between gap-3 px-4 py-3 min-h-[60px] hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors text-left"
              >
                <span className="flex items-center gap-3 min-w-0">
                  <span className="w-10 h-10 shrink-0 rounded-xl bg-red-100 dark:bg-red-900/30 flex items-center justify-center">
                    <ShoppingCart className="w-5 h-5 text-red-600 dark:text-red-400" />
                  </span>
                  <span className="min-w-0">
                    <span className="block font-bold text-base text-mono-100 dark:text-white">
                      {reorderItems.length} ingrédient{reorderItems.length > 1 ? 's' : ''} à commander
                    </span>
                    <span className="block text-xs text-[#737373] dark:text-mono-700">
                      {reorderBySupplier.length} fournisseur{reorderBySupplier.length > 1 ? 's' : ''} · coût estimé {formatCurrency(coutCommande)}
                    </span>
                  </span>
                </span>
                {showSmartDashboard ? <ChevronUp className="w-5 h-5 shrink-0 text-[#737373]" /> : <ChevronDown className="w-5 h-5 shrink-0 text-[#737373]" />}
              </button>

              {showSmartDashboard && (
                <div className="border-t border-mono-900 dark:border-mono-200">
                  <div className="p-3 sm:p-4 space-y-3">
                    {reorderBySupplier.map(([supplier, supplierItems]) => (
                      <div key={supplier} className="border border-mono-900 dark:border-mono-200 rounded-xl overflow-hidden">
                        <div className="flex items-center justify-between gap-2 px-3 py-2 bg-mono-1000 dark:bg-[#171717]">
                          <div className="flex items-center gap-2 min-w-0">
                            <div className="w-8 h-8 shrink-0 rounded-full bg-[#111111] dark:bg-white text-white dark:text-black flex items-center justify-center text-xs font-bold">
                              {supplier.charAt(0).toUpperCase()}
                            </div>
                            <div className="min-w-0">
                              <p className="font-semibold text-sm truncate">{supplier}</p>
                              <p className="text-xs text-[#737373] dark:text-mono-700">
                                {supplierItems.length} article{supplierItems.length > 1 ? 's' : ''} · {formatCurrency(supplierItems.reduce((s, r) => s + r.estimatedCost, 0))}
                              </p>
                            </div>
                          </div>
                          <button
                            onClick={() => handleWhatsAppOrder(supplier)}
                            className="shrink-0 flex items-center gap-1.5 px-3 min-h-[44px] bg-emerald-600 text-white text-sm font-medium rounded-xl hover:bg-emerald-700 transition-colors"
                            title="Commander via WhatsApp"
                          >
                            <MessageCircle className="w-4 h-4" /> WhatsApp
                          </button>
                        </div>
                        <ul className="divide-y divide-mono-900 dark:divide-mono-200">
                          {supplierItems.map(ri => {
                            const pct = ri.item.minStock > 0 ? Math.round((ri.item.currentStock / ri.item.minStock) * 100) : 0;
                            return (
                              <li key={ri.item.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                                <span className="text-base shrink-0">{CATEGORY_EMOJIS[ri.item.ingredient.category] || '📦'}</span>
                                <div className="min-w-0 flex-1">
                                  <p className="font-medium truncate">{ri.item.ingredient.name}</p>
                                  <p className="text-xs text-[#737373] dark:text-mono-700">
                                    <span className={ri.item.currentStock <= 0 ? 'text-red-600 dark:text-red-400 font-bold' : 'text-amber-600 dark:text-amber-400 font-semibold'}>
                                      {fmtNum(ri.item.currentStock)} {ri.item.unit}
                                    </span>
                                    {' '}/ min {fmtNum(ri.item.minStock)} · {pct} %
                                  </p>
                                </div>
                                <div className="text-right shrink-0">
                                  <p className="text-sm font-semibold tabular-nums">+{fmtNum(ri.suggestedQty)} {ri.item.unit}</p>
                                  <p className="text-xs text-[#737373] dark:text-mono-700 tabular-nums">≈ {formatCurrency(ri.estimatedCost)}</p>
                                </div>
                                <button
                                  onClick={() => openRestock(ri.item)}
                                  className={`${boutonIcone} shrink-0 text-teal-700 dark:text-teal-400 hover:bg-teal-50 dark:hover:bg-teal-900/30`}
                                  title="Réapprovisionner (marchandise reçue)"
                                  aria-label={`Réapprovisionner ${ri.item.ingredient.name}`}
                                >
                                  <RefreshCw className="w-4 h-4" />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ))}

                    {alertsHorsCommande.length > 0 && (
                      <div className="border border-red-200 dark:border-red-900/60 rounded-xl overflow-hidden">
                        <p className="px-3 py-2 text-sm font-semibold text-red-700 dark:text-red-400 bg-red-50 dark:bg-red-900/15">
                          Autres alertes de stock ({alertsHorsCommande.length})
                        </p>
                        <ul className="divide-y divide-mono-900 dark:divide-mono-200">
                          {alertsHorsCommande.map(item => (
                            <li key={item.id} className="flex items-center gap-2 px-3 py-2 text-sm">
                              <span className="text-base shrink-0">{CATEGORY_EMOJIS[item.ingredient.category] || '📦'}</span>
                              <div className="min-w-0 flex-1">
                                <p className="font-medium truncate">{item.ingredient.name}</p>
                                <p className="text-xs text-[#737373] dark:text-mono-700">{fmtNum(item.currentStock)} / {fmtNum(item.minStock)} {item.unit}</p>
                              </div>
                              <button onClick={() => openRestock(item)} className="shrink-0 px-3 min-h-[44px] text-sm rounded-xl bg-[#111111] dark:bg-white text-white dark:text-black hover:opacity-90 transition-opacity">
                                Réapprovisionner
                              </button>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>

                  {reorderItems.length > 0 && (
                    <div className="px-3 sm:px-4 pb-4 grid grid-cols-1 sm:grid-cols-2 gap-2">
                      <button
                        onClick={openReorderModal}
                        className="flex items-center justify-center gap-2 px-4 min-h-[52px] bg-[#111111] dark:bg-white text-white dark:text-black text-sm font-semibold rounded-xl hover:opacity-90 transition-opacity"
                      >
                        <ShoppingCart className="w-4 h-4" /> Commander tout
                      </button>
                      <button
                        onClick={handleWhatsAppOrderAll}
                        className="flex items-center justify-center gap-2 px-4 min-h-[52px] bg-emerald-600 text-white text-sm font-semibold rounded-xl hover:bg-emerald-700 transition-colors"
                      >
                        <MessageCircle className="w-4 h-4" /> Tout envoyer par WhatsApp
                      </button>
                    </div>
                  )}
                </div>
              )}
            </section>
          )}

          {aFaireUtiliser && (
            <div id="inv-a-utiliser" className="scroll-mt-20 space-y-4 min-w-0">
              {expiringItems.length > 0 && (
                <section className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-4" aria-label="À utiliser vite">
                  <h3 className="font-bold flex items-center gap-2 text-mono-100 dark:text-white">
                    <Timer className="w-5 h-5 text-orange-600 dark:text-orange-400" />
                    À utiliser vite ({expiringItems.length})
                  </h3>
                  {fifoAlerts.length > 0 && (
                    <p className="mt-1 flex items-start gap-1.5 text-xs text-purple-700 dark:text-purple-400">
                      <RotateCcw className="w-3.5 h-3.5 mt-0.5 shrink-0" />
                      Alerte FIFO ({fifoAlerts.length}) : stock ancien bientôt périmé alors qu'un réassort vient d'arriver — utilisez d'abord l'ancien.
                    </p>
                  )}
                  <ul className="mt-3 space-y-2">
                    {expiringItems.slice(0, 8).map(({ item, days, expirationDate }) => {
                      const d = days ?? 0;
                      const estFifo = fifoIds.has(item.id);
                      return (
                        <li key={item.id} className={`flex items-center gap-2 rounded-xl px-3 py-2 border ${d < 0 ? 'border-red-200 dark:border-red-900/60 bg-red-50 dark:bg-red-900/10' : d <= 3 ? 'border-orange-200 dark:border-orange-900/60 bg-orange-50/60 dark:bg-orange-900/10' : 'border-mono-900 dark:border-mono-200'}`}>
                          <span className={`shrink-0 w-14 text-center text-sm font-bold tabular-nums ${d < 0 ? 'text-red-600 dark:text-red-400' : d <= 3 ? 'text-orange-600 dark:text-orange-400' : 'text-amber-600 dark:text-amber-400'}`}>
                            {d < 0 ? 'Périmé' : d === 0 ? "Auj." : `${d} j`}
                          </span>
                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-medium truncate">{item.ingredient.name}</p>
                            <p className="text-xs text-[#737373] dark:text-mono-700">
                              {expirationDate ? new Date(expirationDate).toLocaleDateString('fr-FR') : ''} · {fmtNum(item.currentStock)} {item.unit}
                              {estFifo && <span className="ml-1 font-semibold text-purple-700 dark:text-purple-400">· FIFO, réassort récent</span>}
                            </p>
                          </div>
                          <button
                            onClick={() => openWaste(item)}
                            className="shrink-0 px-3 min-h-[44px] text-sm rounded-xl border border-mono-900 dark:border-mono-200 hover:bg-red-50 dark:hover:bg-red-900/20 text-red-600 dark:text-red-400 transition-colors"
                          >
                            Déclarer perte
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                  {expiringItems.length > 8 && (
                    <p className="text-xs text-[#737373] dark:text-mono-700 mt-2">+{expiringItems.length - 8} autre{expiringItems.length - 8 > 1 ? 's' : ''} — voir la colonne Expiration de la liste</p>
                  )}
                </section>
              )}

              {stockPredictions.length > 0 && (
                <section className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-4" aria-label="Prédictions de rupture">
                  <h3 className="font-bold flex items-center gap-2 text-mono-100 dark:text-white">
                    <CalendarClock className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                    Prédictions de rupture
                  </h3>
                  <p className="text-xs text-[#737373] dark:text-mono-700 mt-0.5">Estimées depuis le dernier réassort et la consommation depuis</p>
                  <ul className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {stockPredictions.slice(0, 6).map(({ item, daysLeft, depletionDate, urgency, dailyRate }) => (
                      <li
                        key={item.id}
                        className={`flex items-center gap-3 rounded-xl px-3 py-2 border ${urgency === 'critical' ? 'bg-red-50 dark:bg-red-900/10 border-red-200 dark:border-red-900/60' : 'bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-900/60'}`}
                      >
                        <TrendingDown className={`w-4 h-4 shrink-0 ${urgency === 'critical' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`} />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-semibold truncate">{item.ingredient.name}</p>
                          <p className="text-xs">
                            <span className={`font-bold ${urgency === 'critical' ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400'}`}>
                              {daysLeft === 0 ? 'Rupture !' : `${daysLeft} j restant${(daysLeft ?? 0) > 1 ? 's' : ''}`}
                            </span>
                            {dailyRate ? <span className="text-[#737373] dark:text-mono-700"> · {fmtNum(dailyRate, 1)} {item.unit}/j</span> : null}
                          </p>
                          {depletionDate && daysLeft !== null && daysLeft > 0 && (
                            <p className="text-xs text-[#737373] dark:text-mono-700">
                              Épuisé le {depletionDate.toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' })}
                            </p>
                          )}
                        </div>
                      </li>
                    ))}
                  </ul>
                  {stockPredictions.length > 6 && (
                    <p className="text-xs text-[#737373] dark:text-mono-700 mt-2">
                      +{stockPredictions.length - 6} autre{stockPredictions.length - 6 > 1 ? 's' : ''} en alerte
                    </p>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      )}

      {/* ══════ CATÉGORIES : tuiles = filtre + graphique de valeur ══════ */}
      {categoryStats.length > 0 && (
        <section className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 p-4" aria-label="Catégories">
          <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
            <h3 className="font-bold flex items-center gap-2 text-mono-100 dark:text-white">
              <PieChart className="w-5 h-5 text-teal-600" /> Où est la valeur du stock ?
            </h3>
            <p className="text-xs text-[#737373] dark:text-mono-700">Touchez une catégorie pour n'afficher qu'elle</p>
          </div>

          {/* Barre de répartition : une seule lecture, de la plus grosse catégorie à la plus petite */}
          <div className="mt-3 flex h-3 w-full rounded-full overflow-hidden bg-mono-950 dark:bg-mono-300" role="img" aria-label={`Répartition de la valeur : ${categoryStats.map(c => `${c.category} ${fmtPct(c.value, computedTotalValue)}`).join(', ')}`}>
            {computedTotalValue > 0 && categoryStats.map(c => (
              <div key={c.category} style={{ width: `${(c.value / computedTotalValue) * 100}%`, backgroundColor: catColor(c.category) }} title={`${c.category} : ${formatCurrency(c.value)} (${fmtPct(c.value, computedTotalValue)})`} />
            ))}
          </div>

          <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
            <button
              onClick={() => setFilterCategory('')}
              aria-pressed={filterCategory === ''}
              className={`text-left rounded-xl border p-3 min-h-[88px] transition-colors ${filterCategory === '' ? 'bg-[#111111] dark:bg-white text-white dark:text-[#111111] border-[#111111] dark:border-white' : 'border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717]'}`}
            >
              <span className="flex items-center gap-1.5 font-semibold text-sm"><Package className="w-4 h-4" /> Toutes</span>
              <span className={`block mt-1 text-xs ${filterCategory === '' ? 'opacity-80' : 'text-[#737373] dark:text-mono-700'}`}>{items.length} article{items.length > 1 ? 's' : ''}</span>
              <span className="block text-sm font-bold tabular-nums">{formatCurrency(computedTotalValue)}</span>
            </button>
            {categoryStats.map(c => {
              const actif = filterCategory === c.category;
              const part = computedTotalValue > 0 ? (c.value / computedTotalValue) * 100 : 0;
              return (
                <button
                  key={c.category}
                  onClick={() => { setFilterCategory(actif ? '' : c.category); if (!actif) allerA('inv-liste'); }}
                  aria-pressed={actif}
                  className={`text-left rounded-xl border p-3 min-h-[88px] transition-colors min-w-0 ${actif ? 'ring-2 ring-[#111111] dark:ring-white border-transparent bg-mono-1000 dark:bg-[#171717]' : 'border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717]'}`}
                >
                  <span className="flex items-start justify-between gap-1">
                    <span className="flex items-start gap-1.5 font-semibold text-sm min-w-0 break-words">
                      <span aria-hidden="true">{CATEGORY_EMOJIS[c.category] || '📦'}</span>
                      <span className="min-w-0">{c.category}</span>
                    </span>
                    {c.alerts > 0 && (
                      <span className="shrink-0 min-w-[22px] h-[22px] px-1 rounded-full bg-red-600 text-white text-[11px] font-bold flex items-center justify-center" title={`${c.alerts} en rupture ou stock bas`}>
                        {c.alerts}
                      </span>
                    )}
                  </span>
                  <span className="block mt-1 text-xs text-[#737373] dark:text-mono-700">{c.count} article{c.count > 1 ? 's' : ''} · {fmtPct(c.value, computedTotalValue)}</span>
                  <span className="block text-sm font-bold tabular-nums text-mono-100 dark:text-white">{formatCurrency(c.value)}</span>
                  <span className="mt-1.5 block h-1.5 w-full rounded-full bg-mono-950 dark:bg-mono-300 overflow-hidden">
                    <span className="block h-full rounded-full" style={{ width: `${part}%`, backgroundColor: catColor(c.category) }} />
                  </span>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* ══════ RECHERCHE, TRI, FILTRES ══════ */}
      <div id="inv-liste" className="scroll-mt-20 space-y-2">
        <div className="flex flex-col md:flex-row gap-2">
          <SearchBar
            value={search}
            onChange={setSearch}
            placeholder="Rechercher un ingrédient…"
            pageKey="inventory"
            suggestions={inventorySearchSuggestions}
            className="flex-1 min-w-0"
          />
          <div className="grid grid-cols-2 md:flex gap-2">
            <select
              value={filterLocation}
              onChange={e => setFilterLocation(e.target.value as LocationType)}
              aria-label="Emplacement"
              className="min-h-[44px] px-3 rounded-xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-mono-50 text-sm focus:ring-2 focus:ring-teal-500 outline-none min-w-0"
            >
              <option value="">Tous emplacements</option>
              {LOCATIONS.map(loc => (
                <option key={loc} value={loc}>{loc}</option>
              ))}
            </select>
            <select
              value={sortValue}
              onChange={e => { const [k, d] = e.target.value.split('-'); setSortKey(k as SortKey); setSortDir(d as SortDir); }}
              aria-label="Trier"
              className="min-h-[44px] px-3 rounded-xl border border-mono-900 dark:border-mono-200 bg-white dark:bg-mono-50 text-sm focus:ring-2 focus:ring-teal-500 outline-none min-w-0"
            >
              <option value="name-asc">Nom A → Z</option>
              <option value="name-desc">Nom Z → A</option>
              <option value="status-asc">Urgents d'abord</option>
              <option value="currentStock-asc">Stock croissant</option>
              <option value="currentStock-desc">Stock décroissant</option>
              <option value="value-desc">Valeur décroissante</option>
              <option value="value-asc">Valeur croissante</option>
            </select>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setFilterAlertOnly(v => !v)}
            aria-pressed={filterAlertOnly}
            className={`flex items-center gap-1.5 px-3 min-h-[44px] text-sm rounded-xl border transition-colors ${filterAlertOnly ? 'bg-red-600 border-red-600 text-white' : 'border-mono-900 dark:border-mono-200 text-[#737373] dark:text-mono-700 hover:bg-mono-950 dark:hover:bg-[#171717]'}`}
          >
            <AlertTriangle className="w-4 h-4" /> Alertes uniquement
            {filterAlertOnly && <X className="w-3.5 h-3.5" />}
          </button>
          {filterCategory && (
            <button
              onClick={() => setFilterCategory('')}
              className="flex items-center gap-1.5 px-3 min-h-[44px] text-sm rounded-xl bg-[#111111] dark:bg-white text-white dark:text-[#111111]"
            >
              {CATEGORY_EMOJIS[filterCategory] || '📦'} {filterCategory} <X className="w-3.5 h-3.5" />
            </button>
          )}
          <span className="text-sm text-[#737373] dark:text-mono-700 ml-auto">
            {filteredItems.length} article{filteredItems.length > 1 ? 's' : ''} affiché{filteredItems.length > 1 ? 's' : ''}
          </span>
        </div>
        <FilterPanel
          filters={inventoryFilterDefs}
          values={inventoryFilters}
          onFilterChange={setInventoryFilters}
          presetKey="inventory"
        />
      </div>

      {/* ══════ ACTIONS GROUPÉES ══════ */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 px-4 py-2 bg-teal-50 dark:bg-teal-900/20 border border-teal-200 dark:border-teal-800 rounded-2xl">
          <CheckSquare className="w-5 h-5 text-teal-600 dark:text-teal-400" />
          <span className="text-sm font-semibold text-teal-700 dark:text-teal-300">{selectedIds.size} sélectionné{selectedIds.size > 1 ? 's' : ''}</span>
          <div className="flex-1" />
          <button
            onClick={handleBulkReorder}
            className="flex items-center gap-1.5 px-3 min-h-[44px] bg-[#111111] dark:bg-white text-white dark:text-black text-sm font-medium rounded-xl hover:opacity-90 transition-opacity"
          >
            <ShoppingCart className="w-4 h-4" /> Commander tout
          </button>
          <button
            onClick={handleBulkExportCSV}
            className="flex items-center gap-1.5 px-3 min-h-[44px] bg-white dark:bg-[#171717] border border-mono-900 dark:border-mono-200 text-[#737373] dark:text-mono-700 text-sm font-medium rounded-xl hover:bg-mono-950 dark:hover:bg-mono-300 transition-colors"
          >
            <Download className="w-4 h-4" /> Exporter CSV
          </button>
          <button
            onClick={() => setSelectedIds(new Set())}
            className={`${boutonIcone} hover:bg-teal-100 dark:hover:bg-teal-900/40 text-teal-600 dark:text-teal-400`}
            aria-label="Désélectionner tout"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Légende de la barre de niveau */}
      {filteredItems.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#737373] dark:text-mono-700">
          <span className="inline-flex items-center gap-1.5"><span className="inline-block w-6 h-2 rounded-full bg-emerald-500" /> Niveau du stock (plein = stock maximum)</span>
          <span className="inline-flex items-center gap-1.5"><span className="inline-block w-0.5 h-3 bg-[#111111] dark:bg-white" /> Seuil minimum</span>
        </p>
      )}

      {/* ══════ TABLEAU (ordinateur et tablette paysage ≥ xl), groupé par catégorie ══════ */}
      <div className="hidden xl:block bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 overflow-hidden">
        <table className="w-full text-sm tabular-nums">
          <thead>
            <tr className="bg-mono-1000 dark:bg-[#171717] text-left">
              <th className="px-2 py-2 w-12">
                <button onClick={toggleSelectAll} className={`${boutonIcone} hover:bg-mono-900 dark:hover:bg-mono-300`} aria-label="Tout sélectionner">
                  {selectedIds.size === filteredItems.length && filteredItems.length > 0
                    ? <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" />
                    : <Square className="w-4 h-4 text-[#9CA3AF] dark:text-mono-500" />}
                </button>
              </th>
              <th className="px-3 py-2 font-medium">
                <button onClick={() => toggleSort('name')} className="flex items-center gap-1 min-h-[44px]">Ingrédient <ArrowUpDown className="w-3 h-3" /></button>
              </th>
              <th className="px-3 py-2 font-medium">
                <button onClick={() => toggleSort('currentStock')} className="flex items-center gap-1 min-h-[44px]">Stock <ArrowUpDown className="w-3 h-3" /></button>
              </th>
              <th className="px-3 py-2 font-medium w-[200px]">
                <button onClick={() => toggleSort('status')} className="flex items-center gap-1 min-h-[44px]">Niveau <ArrowUpDown className="w-3 h-3" /></button>
              </th>
              <th className="px-3 py-2 font-medium hidden min-[1400px]:table-cell">Expiration</th>
              <th className="px-3 py-2 font-medium hidden min-[1400px]:table-cell">
                <button onClick={() => toggleSort('value')} className="flex items-center gap-1 min-h-[44px]">Valeur <ArrowUpDown className="w-3 h-3" /></button>
              </th>
              <th className="px-3 py-2 font-medium text-right">Actions</th>
            </tr>
          </thead>
          {filteredItems.length === 0 ? (
            <tbody>
              <tr>
                <td colSpan={7} className="px-4 py-8 text-center text-[#737373] dark:text-mono-700">
                  {items.length === 0 ? "Aucun article dans l'inventaire. Ajoutez des ingrédients pour commencer." : 'Aucun résultat pour cette recherche.'}
                </td>
              </tr>
            </tbody>
          ) : groupedItems.map(([cat, catItems]) => {
            const replie = catsRepliees.has(cat);
            const st = categoryStats.find(c => c.category === cat);
            const alertesGroupe = catItems.filter(i => getStatus(i) !== 'ok').length;
            return (
              <tbody key={cat} className="divide-y divide-mono-900 dark:divide-mono-200 border-t border-mono-900 dark:border-mono-200">
                <tr className="bg-mono-1000/60 dark:bg-[#111111]">
                  <td colSpan={7} className="p-0">
                    <button onClick={() => toggleCategorieRepliee(cat)} aria-expanded={!replie} className="w-full flex items-center gap-2 px-4 min-h-[48px] text-left hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors">
                      {replie ? <ChevronDown className="w-4 h-4 text-[#737373]" /> : <ChevronUp className="w-4 h-4 text-[#737373]" />}
                      <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: catColor(cat) }} />
                      <span aria-hidden="true">{CATEGORY_EMOJIS[cat] || '📦'}</span>
                      <span className="font-semibold text-mono-100 dark:text-white">{cat}</span>
                      <span className="text-xs text-[#737373] dark:text-mono-700">{catItems.length} article{catItems.length > 1 ? 's' : ''}</span>
                      {alertesGroupe > 0 && <span className="px-1.5 py-0.5 rounded text-[11px] font-semibold bg-red-600 text-white">{alertesGroupe} alerte{alertesGroupe > 1 ? 's' : ''}</span>}
                      <span className="ml-auto font-semibold tabular-nums">{formatCurrency(st?.value ?? 0)}</span>
                    </button>
                  </td>
                </tr>
                {!replie && catItems.map(item => {
                  const status = getStatus(item);
                  const value = valeurArticle(item);
                  const meta = parseMeta(item.notes);
                  const expStatus = getExpirationStatus(meta.expirationDate);
                  const daysLeft = getDaysUntilExpiry(meta.expirationDate);
                  const isSelected = selectedIds.has(item.id);
                  const daysRem = getDaysRemaining(item);
                  const urgLevel = getDaysRemainingUrgency(daysRem);
                  return (
                    <tr
                      key={item.id}
                      className={`hover:bg-mono-1000 dark:hover:bg-[#171717]/40 transition-colors ${expStatus === 'expired' ? 'bg-red-50/50 dark:bg-red-900/10' : ''} ${isSelected ? 'bg-teal-50/50 dark:bg-teal-900/10' : ''}`}
                    >
                      <td className="px-2 py-2">
                        <button onClick={() => toggleSelect(item.id)} className={`${boutonIcone} hover:bg-mono-900 dark:hover:bg-mono-300`} aria-label={`Sélectionner ${item.ingredient.name}`}>
                          {isSelected ? <CheckSquare className="w-4 h-4 text-teal-600 dark:text-teal-400" /> : <Square className="w-4 h-4 text-[#9CA3AF] dark:text-mono-500" />}
                        </button>
                      </td>

                      {/* Nom + statut + emplacement */}
                      <td className="px-3 py-2">
                        <div className="font-medium flex items-center gap-1.5 flex-wrap">
                          {item.ingredient.name}
                          <StatutPastille status={status} />
                          {meta.location && (
                            <span className={`inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium ${LOCATION_COLORS[meta.location] || 'bg-mono-950 dark:bg-[#171717] text-[#6B7280] dark:text-mono-700'}`}>
                              <MapPin className="w-3 h-3" /> {meta.location}
                            </span>
                          )}
                        </div>
                        {/* Sous 1400 px, Expiration n'a pas de colonne : on la garde ici */}
                        {meta.expirationDate && daysLeft !== null && (
                          <div className={`min-[1400px]:hidden flex items-center gap-1 text-xs font-semibold ${daysLeft <= 3 ? 'text-red-600 dark:text-red-400' : daysLeft <= 7 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                            <Clock className="w-3 h-3" />
                            {daysLeft < 0 ? 'PÉRIMÉ' : daysLeft === 0 ? "Expire aujourd'hui" : `${daysLeft} j restant${daysLeft > 1 ? 's' : ''}`}
                            <span className="font-normal text-[#737373] dark:text-mono-700">· {new Date(meta.expirationDate).toLocaleDateString('fr-FR')}</span>
                          </div>
                        )}
                      </td>

                      {/* Stock (modifiable) */}
                      <td className="px-3 py-2">
                        {editingStockId === item.id ? (
                          <div className="flex items-center gap-1">
                            <input
                              type="number"
                              value={inlineStock}
                              onChange={e => setInlineStock(e.target.value)}
                              onKeyDown={e => { if (e.key === 'Enter') handleInlineStockSave(item.id); if (e.key === 'Escape') setEditingStockId(null); }}
                              className="w-20 px-2 min-h-[40px] text-sm border rounded-lg border-mono-900 dark:border-mono-200 dark:bg-[#171717] focus:ring-2 focus:ring-teal-500 outline-none"
                              autoFocus
                              step="0.01"
                            />
                            <button onClick={() => handleInlineStockSave(item.id)} className={`${boutonIcone} text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/30`} aria-label="Valider"><CheckCircle2 className="w-5 h-5" /></button>
                            <button onClick={() => setEditingStockId(null)} className={`${boutonIcone} text-[#737373] hover:bg-mono-950 dark:hover:bg-[#171717]`} aria-label="Annuler"><XCircle className="w-5 h-5" /></button>
                          </div>
                        ) : (
                          <button
                            className="text-left min-h-[44px] hover:text-teal-600 transition-colors"
                            onClick={() => { setEditingStockId(item.id); setInlineStock(String(item.currentStock)); }}
                            title="Toucher pour modifier le stock"
                          >
                            <span className="font-semibold text-base">{fmtNum(item.currentStock)}</span> <span className="text-xs text-[#737373] dark:text-mono-700">{item.unit}</span>
                            <span className="block text-xs text-[#737373] dark:text-mono-700">
                              min {fmtNum(item.minStock)}{item.maxStock ? ` · max ${fmtNum(item.maxStock)}` : ''}
                              <span className="min-[1400px]:hidden"> · {formatCurrency(value)}</span>
                            </span>
                          </button>
                        )}
                      </td>

                      {/* Niveau : barre + prédiction + réassort rapide */}
                      <td className="px-3 py-2">
                        <StockBar item={item} />
                        <div className="mt-1 flex items-center gap-2 text-xs">
                          <span className="tabular-nums text-[#737373] dark:text-mono-700">{Math.round(getStockPercent(item))} %</span>
                          {urgLevel !== 'unknown' && (
                            <span className={`font-medium ${urgLevel === 'critical' ? 'text-red-600 dark:text-red-400' : urgLevel === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-[#737373] dark:text-mono-700'}`}>
                              {daysRem === 0 ? 'Rupture !' : `≈ ${daysRem} j restant${(daysRem ?? 0) > 1 ? 's' : ''}`}
                            </span>
                          )}
                        </div>
                        {quickRestockId === item.id ? (
                          <div className="mt-1 flex items-center gap-1">
                            <input
                              type="number"
                              value={quickRestockQty}
                              onChange={e => setQuickRestockQty(e.target.value)}
                              onKeyDown={e => { if (e.key === 'Enter') handleQuickRestock(item.id); if (e.key === 'Escape') { setQuickRestockId(null); setQuickRestockQty(''); } }}
                              className="w-20 px-2 min-h-[40px] text-sm border rounded-lg border-mono-900 dark:border-mono-200 dark:bg-[#171717] focus:ring-2 focus:ring-teal-500 outline-none"
                              placeholder="Qté"
                              aria-label={`Quantité à ajouter à ${item.ingredient.name}`}
                              autoFocus
                              step="0.1"
                            />
                            <button onClick={() => handleQuickRestock(item.id)} className={`${boutonIcone} text-emerald-600 hover:bg-emerald-50 dark:hover:bg-emerald-900/30`} aria-label="Valider le réassort"><CheckCircle2 className="w-5 h-5" /></button>
                            <button onClick={() => { setQuickRestockId(null); setQuickRestockQty(''); }} className={`${boutonIcone} text-[#737373] hover:bg-mono-950 dark:hover:bg-[#171717]`} aria-label="Annuler"><XCircle className="w-5 h-5" /></button>
                          </div>
                        ) : (
                          <button
                            onClick={() => { setQuickRestockId(item.id); setQuickRestockQty(''); }}
                            className="mt-1 inline-flex items-center gap-1 px-3 min-h-[44px] rounded-lg text-xs font-medium bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400 hover:bg-teal-100 dark:hover:bg-teal-900/50 transition-colors"
                            title="Ajouter une quantité reçue"
                          >
                            <Plus className="w-3.5 h-3.5" /> Réassort rapide
                          </button>
                        )}
                      </td>

                      {/* Expiration (≥ 1400 px) */}
                      <td className="px-3 py-2 hidden min-[1400px]:table-cell">
                        {meta.expirationDate && daysLeft !== null ? (
                          <div className="flex flex-col gap-0.5">
                            <span className={`inline-flex items-center gap-1 text-xs font-semibold ${daysLeft < 0 ? 'text-red-600 dark:text-red-400' : daysLeft <= 3 ? 'text-red-500 dark:text-red-400' : daysLeft <= 7 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                              <Clock className="w-3 h-3" />
                              {daysLeft < 0 ? (
                                <span className="px-1.5 py-0.5 rounded bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-400 text-[11px] font-bold">PÉRIMÉ</span>
                              ) : daysLeft === 0 ? "Aujourd'hui" : <>{daysLeft} j restant{daysLeft > 1 ? 's' : ''}</>}
                            </span>
                            {daysLeft > 0 && (
                              <div className="w-20 h-1.5 rounded-full bg-mono-900 dark:bg-mono-300 overflow-hidden">
                                <div className={`h-full rounded-full ${daysLeft <= 3 ? 'bg-red-500' : daysLeft <= 7 ? 'bg-amber-500' : 'bg-emerald-500'}`} style={{ width: `${Math.min(100, (daysLeft / 30) * 100)}%` }} />
                              </div>
                            )}
                            <span className="text-xs text-[#737373] dark:text-mono-700">{new Date(meta.expirationDate).toLocaleDateString('fr-FR')}</span>
                          </div>
                        ) : (
                          <span className="text-xs text-[#A3A3A3] dark:text-mono-400">—</span>
                        )}
                      </td>

                      {/* Valeur (≥ 1400 px) */}
                      <td className="px-3 py-2 font-medium hidden min-[1400px]:table-cell">{formatCurrency(value)}</td>

                      {/* Actions */}
                      <td className="px-2 py-2">
                        <ActionsArticle
                          onPerte={() => openWaste(item)}
                          onPeser={() => setWeighTarget(item)}
                          onReappro={() => openRestock(item)}
                          onModifier={() => openEdit(item)}
                          onSupprimer={() => setDeleteTarget(item.id)}
                          nom={item.ingredient.name}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            );
          })}
        </table>
      </div>

      {/* ══════ CARTES (téléphone et tablette < xl), groupées par catégorie ══════ */}
      <div className="xl:hidden space-y-4 tabular-nums">
        {filteredItems.length === 0 ? (
          <div className="py-8 px-4 text-center text-[#737373] dark:text-mono-700 bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200">
            {items.length === 0 ? "Aucun article dans l'inventaire. Ajoutez des ingrédients pour commencer." : 'Aucun résultat pour cette recherche.'}
          </div>
        ) : groupedItems.map(([cat, catItems]) => {
          const replie = catsRepliees.has(cat);
          const st = categoryStats.find(c => c.category === cat);
          const alertesGroupe = catItems.filter(i => getStatus(i) !== 'ok').length;
          return (
            <section key={cat} aria-label={cat}>
              <button onClick={() => toggleCategorieRepliee(cat)} aria-expanded={!replie} className="w-full flex items-center gap-2 px-3 min-h-[52px] rounded-xl bg-mono-1000 dark:bg-[#111111] border border-mono-900 dark:border-mono-200 text-left">
                {replie ? <ChevronDown className="w-5 h-5 shrink-0 text-[#737373]" /> : <ChevronUp className="w-5 h-5 shrink-0 text-[#737373]" />}
                <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ backgroundColor: catColor(cat) }} />
                <span aria-hidden="true">{CATEGORY_EMOJIS[cat] || '📦'}</span>
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold text-mono-100 dark:text-white truncate">{cat}</span>
                  <span className="block text-xs text-[#737373] dark:text-mono-700">{catItems.length} article{catItems.length > 1 ? 's' : ''} · {formatCurrency(st?.value ?? 0)}</span>
                </span>
                {alertesGroupe > 0 && <span className="shrink-0 px-2 py-0.5 rounded-full text-xs font-bold bg-red-600 text-white">{alertesGroupe}</span>}
              </button>
              {!replie && (
                <div className="mt-2 grid grid-cols-1 md:grid-cols-2 gap-2">
                  {catItems.map(item => {
                    const status = getStatus(item);
                    const value = valeurArticle(item);
                    const meta = parseMeta(item.notes);
                    const expStatus = getExpirationStatus(meta.expirationDate);
                    const daysLeft = getDaysUntilExpiry(meta.expirationDate);
                    const isSelected = selectedIds.has(item.id);
                    const daysRem = getDaysRemaining(item);
                    const urgLevel = getDaysRemainingUrgency(daysRem);
                    return (
                      <div key={item.id} className={`p-3 rounded-2xl border bg-white dark:bg-mono-50 min-w-0 ${expStatus === 'expired' ? 'border-red-300 dark:border-red-800' : 'border-mono-900 dark:border-mono-200'} ${isSelected ? 'ring-2 ring-teal-500' : ''}`}>
                        <div className="flex items-start gap-1">
                          <button onClick={() => toggleSelect(item.id)} className={`${boutonIcone} -ml-2 -mt-2 shrink-0`} aria-label={`Sélectionner ${item.ingredient.name}`}>
                            {isSelected ? <CheckSquare className="w-5 h-5 text-teal-600 dark:text-teal-400" /> : <Square className="w-5 h-5 text-[#9CA3AF] dark:text-mono-500" />}
                          </button>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0 font-semibold break-words">{item.ingredient.name}</div>
                              <StatutPastille status={status} />
                            </div>
                            {meta.location && (
                              <span className={`mt-1 inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-[11px] font-medium ${LOCATION_COLORS[meta.location] || 'bg-mono-950 dark:bg-[#171717] text-[#6B7280] dark:text-mono-700'}`}>
                                <MapPin className="w-3 h-3" /> {meta.location}
                              </span>
                            )}
                          </div>
                        </div>

                        <div className="mt-2 flex items-end gap-3">
                          <div className="min-w-0 flex-1">
                            {editingStockId === item.id ? (
                              <div className="flex items-center gap-1">
                                <input type="number" value={inlineStock} onChange={e => setInlineStock(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleInlineStockSave(item.id); if (e.key === 'Escape') setEditingStockId(null); }} className="w-24 px-2 min-h-[44px] text-base border rounded-lg border-mono-900 dark:border-mono-200 dark:bg-[#171717] focus:ring-2 focus:ring-teal-500 outline-none" autoFocus step="0.01" aria-label="Nouveau stock" />
                                <button onClick={() => handleInlineStockSave(item.id)} className={`${boutonIcone} text-emerald-600`} aria-label="Valider"><CheckCircle2 className="w-5 h-5" /></button>
                                <button onClick={() => setEditingStockId(null)} className={`${boutonIcone} text-[#737373]`} aria-label="Annuler"><XCircle className="w-5 h-5" /></button>
                              </div>
                            ) : (
                              <button className="text-left min-h-[44px] hover:text-teal-600 transition-colors" onClick={() => { setEditingStockId(item.id); setInlineStock(String(item.currentStock)); }} title="Toucher pour modifier le stock">
                                <span className="text-xl font-bold">{fmtNum(item.currentStock)}</span> <span className="text-sm text-[#737373] dark:text-mono-700">{item.unit}</span>
                                <span className="block text-xs text-[#737373] dark:text-mono-700">
                                  min {fmtNum(item.minStock)}{item.maxStock ? ` · max ${fmtNum(item.maxStock)}` : ''} · {formatCurrency(value)}
                                </span>
                              </button>
                            )}
                          </div>
                          <div className="w-28 shrink-0 pb-1">
                            <StockBar item={item} />
                            <div className="mt-1 text-xs text-right tabular-nums text-[#737373] dark:text-mono-700">{Math.round(getStockPercent(item))} %</div>
                          </div>
                        </div>

                        {(urgLevel !== 'unknown' || (meta.expirationDate && daysLeft !== null)) && (
                          <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-xs font-semibold">
                            {urgLevel !== 'unknown' && (
                              <span className={urgLevel === 'critical' ? 'text-red-600 dark:text-red-400' : urgLevel === 'warning' ? 'text-amber-600 dark:text-amber-400' : 'text-[#737373] dark:text-mono-700'}>
                                {daysRem === 0 ? 'Rupture !' : `≈ ${daysRem} j de stock`}
                              </span>
                            )}
                            {meta.expirationDate && daysLeft !== null && (
                              <span className={`inline-flex items-center gap-1 ${daysLeft <= 3 ? 'text-red-600 dark:text-red-400' : daysLeft <= 7 ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'}`}>
                                <Clock className="w-3 h-3" />
                                {daysLeft < 0 ? 'PÉRIMÉ' : daysLeft === 0 ? "Expire aujourd'hui" : `${daysLeft} j restant${daysLeft > 1 ? 's' : ''}`}
                                <span className="font-normal text-[#737373] dark:text-mono-700">· {new Date(meta.expirationDate).toLocaleDateString('fr-FR')}</span>
                              </span>
                            )}
                          </div>
                        )}

                        {quickRestockId === item.id ? (
                          <div className="mt-2 flex items-center gap-1">
                            <input type="number" value={quickRestockQty} onChange={e => setQuickRestockQty(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') handleQuickRestock(item.id); if (e.key === 'Escape') { setQuickRestockId(null); setQuickRestockQty(''); } }} className="flex-1 min-w-0 px-2 min-h-[44px] text-base border rounded-lg border-mono-900 dark:border-mono-200 dark:bg-[#171717] focus:ring-2 focus:ring-teal-500 outline-none" placeholder={`Quantité reçue (${item.unit})`} aria-label={`Quantité à ajouter à ${item.ingredient.name}`} autoFocus step="0.1" />
                            <button onClick={() => handleQuickRestock(item.id)} className={`${boutonIcone} text-emerald-600`} aria-label="Valider le réassort"><CheckCircle2 className="w-5 h-5" /></button>
                            <button onClick={() => { setQuickRestockId(null); setQuickRestockQty(''); }} className={`${boutonIcone} text-[#737373]`} aria-label="Annuler"><XCircle className="w-5 h-5" /></button>
                          </div>
                        ) : (
                          <div className="mt-2 flex items-center gap-1 border-t border-mono-900 dark:border-mono-200 pt-2">
                            <button onClick={() => { setQuickRestockId(item.id); setQuickRestockQty(''); }} className="flex items-center gap-1 px-3 min-h-[44px] rounded-xl text-sm font-medium bg-teal-50 dark:bg-teal-900/30 text-teal-700 dark:text-teal-400" title="Ajouter une quantité reçue">
                              <Plus className="w-4 h-4" /> Réassort
                            </button>
                            <div className="ml-auto">
                              <ActionsArticle
                                onPerte={() => openWaste(item)}
                                onPeser={() => setWeighTarget(item)}
                                onReappro={() => openRestock(item)}
                                onModifier={() => openEdit(item)}
                                onSupprimer={() => setDeleteTarget(item.id)}
                                nom={item.ingredient.name}
                              />
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          );
        })}
      </div>

      {/* Add Modal */}
      <Modal isOpen={showAddModal} onClose={() => setShowAddModal(false)} title="Ajouter à l'inventaire">
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Ingrédient</label>
            <select
              value={addForm.ingredientId}
              onChange={e => {
                const id = parseInt(e.target.value);
                const ing = suggestions.find(s => s.id === id);
                setAddForm(f => ({ ...f, ingredientId: id, unit: ing?.unit || '' }));
              }}
              className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
            >
              <option value={0}>-- Sélectionner --</option>
              {suggestions.map(ing => (
                <option key={ing.id} value={ing.id}>{CATEGORY_EMOJIS[ing.category] || ''} {ing.name} ({ing.unit})</option>
              ))}
            </select>
            {suggestions.length === 0 && (
              <p className="text-xs text-[#9CA3AF] dark:text-mono-500 mt-1">Tous les ingrédients sont déjà dans l'inventaire.</p>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Stock initial</label>
              <input
                type="number"
                value={addForm.currentStock}
                onChange={e => setAddForm(f => ({ ...f, currentStock: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                placeholder="0"
                step="0.01"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Stock minimum</label>
              <input
                type="number"
                value={addForm.minStock}
                onChange={e => setAddForm(f => ({ ...f, minStock: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                placeholder="0"
                step="0.01"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Date d'expiration</label>
              <input
                type="date"
                value={addForm.expirationDate}
                onChange={e => setAddForm(f => ({ ...f, expirationDate: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Emplacement</label>
              <select
                value={addForm.location}
                onChange={e => setAddForm(f => ({ ...f, location: e.target.value as LocationType }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              >
                <option value="">-- Aucun --</option>
                {LOCATIONS.map(loc => (
                  <option key={loc} value={loc}>{loc}</option>
                ))}
              </select>
            </div>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setShowAddModal(false)} className="px-4 py-2 text-sm rounded-lg border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors">
              Annuler
            </button>
            <button onClick={handleAdd} className="px-4 py-2 text-sm bg-mono-100 dark:bg-white text-white dark:text-black rounded-lg hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors">
              Ajouter
            </button>
          </div>
        </div>
      </Modal>

      {/* Restock Modal */}
      <Modal isOpen={showRestockModal} onClose={() => setShowRestockModal(false)} title={`Réapprovisionner : ${restockForm.name}`}>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Quantité à ajouter</label>
            <input
              type="number"
              value={restockForm.quantity}
              onChange={e => setRestockForm(f => ({ ...f, quantity: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              placeholder="Quantité"
              step="0.01"
              autoFocus
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setShowRestockModal(false)} className="px-4 py-2 text-sm rounded-lg border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors">
              Annuler
            </button>
            <button onClick={handleRestock} className="px-4 py-2 text-sm bg-mono-100 dark:bg-white text-white dark:text-black rounded-lg hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors">
              Réapprovisionner
            </button>
          </div>
        </div>
      </Modal>

      {/* Edit Modal */}
      <Modal isOpen={showEditModal} onClose={() => setShowEditModal(false)} title="Modifier l'article">
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Stock actuel</label>
              <input
                type="number"
                value={editForm.currentStock}
                onChange={e => setEditForm(f => ({ ...f, currentStock: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                step="0.01"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Unité</label>
              <input
                type="text"
                value={editForm.unit}
                onChange={e => setEditForm(f => ({ ...f, unit: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Stock minimum</label>
              <input
                type="number"
                value={editForm.minStock}
                onChange={e => setEditForm(f => ({ ...f, minStock: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                step="0.01"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Stock maximum</label>
              <input
                type="number"
                value={editForm.maxStock}
                onChange={e => setEditForm(f => ({ ...f, maxStock: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
                step="0.01"
                placeholder="Optionnel"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-sm font-medium mb-1">Date d'expiration</label>
              <input
                type="date"
                value={editForm.expirationDate}
                onChange={e => setEditForm(f => ({ ...f, expirationDate: e.target.value }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              />
            </div>
            <div>
              <label className="block text-sm font-medium mb-1">Emplacement</label>
              <select
                value={editForm.location}
                onChange={e => setEditForm(f => ({ ...f, location: e.target.value as LocationType }))}
                className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              >
                <option value="">-- Aucun --</option>
                {LOCATIONS.map(loc => (
                  <option key={loc} value={loc}>{loc}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Notes</label>
            <textarea
              value={editForm.notes}
              onChange={e => setEditForm(f => ({ ...f, notes: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              rows={2}
              placeholder="Notes optionnelles..."
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setShowEditModal(false)} className="px-4 py-2 text-sm rounded-lg border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors">
              Annuler
            </button>
            <button onClick={handleEdit} className="px-4 py-2 text-sm bg-mono-100 dark:bg-white text-white dark:text-black rounded-lg hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors">
              Enregistrer
            </button>
          </div>
        </div>
      </Modal>

      {/* Waste Modal */}
      <Modal isOpen={showWasteModal} onClose={() => setShowWasteModal(false)} title={`Déclarer une perte : ${wasteForm.ingredientName}`}>
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium mb-1">Quantité perdue ({wasteForm.unit})</label>
            <input
              type="number"
              value={wasteForm.quantity}
              onChange={e => setWasteForm(f => ({ ...f, quantity: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              placeholder="Quantité"
              step="0.01"
              autoFocus
            />
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Raison</label>
            <select
              value={wasteForm.reason}
              onChange={e => setWasteForm(f => ({ ...f, reason: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
            >
              {WASTE_REASONS.map(r => (
                <option key={r.value} value={r.value}>{r.label}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium mb-1">Notes (optionnel)</label>
            <textarea
              value={wasteForm.notes}
              onChange={e => setWasteForm(f => ({ ...f, notes: e.target.value }))}
              className="w-full px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-teal-500 outline-none"
              rows={2}
              placeholder="Détails supplémentaires…"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button onClick={() => setShowWasteModal(false)} className="px-4 py-2 text-sm rounded-lg border border-mono-900 dark:border-mono-200 hover:bg-mono-1000 dark:hover:bg-[#171717] transition-colors">
              Annuler
            </button>
            <button onClick={handleWasteSubmit} className="px-4 py-2 text-sm bg-red-600 text-white rounded-lg hover:bg-red-700 transition-colors flex items-center gap-1.5">
              <Trash className="w-4 h-4" /> Déclarer la perte
            </button>
          </div>
        </div>
      </Modal>

      {/* Inventaire à la balance, piloté à la voix */}
      {showVoiceWeigh && (
        <VoiceWeighInventory
          items={items}
          onItemChanged={(it) => setItems((prev) => prev.some((x) => x.id === it.id) ? prev.map((x) => (x.id === it.id ? it : x)) : [...prev, it])}
          onClose={() => { setShowVoiceWeigh(false); loadData(); }}
        />
      )}

      {/* Weigh Modal */}
      {weighTarget && (
        <WeighModal
          isOpen={!!weighTarget}
          onClose={() => setWeighTarget(null)}
          ingredientId={weighTarget.ingredientId}
          ingredientName={weighTarget.ingredient.name}
          currentStock={weighTarget.currentStock}
          unit={weighTarget.unit}
          pricePerUnit={weighTarget.ingredient.pricePerUnit}
          onComplete={handleWeighComplete}
        />
      )}

      {/* Barcode Scanner Modal */}
      {showScanner && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/80">
          <div className="bg-white dark:bg-mono-50 rounded-2xl border border-mono-900 dark:border-mono-200 w-full max-w-lg mx-4 overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-mono-900 dark:border-mono-200">
              <h3 className="font-semibold flex items-center gap-2">
                <Camera className="w-5 h-5" /> Scanner un code-barres
              </h3>
              <button onClick={closeScanner} className="p-1 rounded hover:bg-mono-950 dark:hover:bg-[#171717] transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 space-y-3">
              {scannerError ? (
                <div className="flex flex-col items-center gap-3 py-8">
                  <XOctagon className="w-12 h-12 text-red-500" />
                  <p className="text-sm text-center text-red-600 dark:text-red-400">{scannerError}</p>
                  {!scannerSupported && (
                    <div className="text-center space-y-2">
                      <p className="text-xs text-[#9CA3AF] dark:text-mono-500">
                        Navigateurs compatibles : Chrome 83+, Edge 83+, Opera 69+
                      </p>
                      <div className="mt-3">
                        <label className="block text-sm font-medium mb-1">Saisie manuelle du code-barres</label>
                        <div className="flex gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            placeholder="Ex: 3017620422003"
                            value={lastScannedBarcode}
                            onChange={e => setLastScannedBarcode(e.target.value)}
                            className="flex-1 px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-mono-100 dark:focus:ring-white outline-none"
                            autoFocus
                            onKeyDown={e => { if (e.key === 'Enter' && lastScannedBarcode.trim()) { closeScanner(); handleBarcodeDetected(lastScannedBarcode.trim()); } }}
                          />
                          <button
                            onClick={() => { if (lastScannedBarcode.trim()) { closeScanner(); handleBarcodeDetected(lastScannedBarcode.trim()); } }}
                            className="px-4 py-2 text-sm bg-mono-100 dark:bg-white text-white dark:text-black rounded-lg hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors"
                          >
                            Rechercher
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <>
                  <div className="relative bg-black rounded-lg overflow-hidden aspect-video">
                    <video
                      ref={videoRef}
                      className="w-full h-full object-cover"
                      playsInline
                      muted
                    />
                    {/* Scan overlay */}
                    <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                      <div className="w-64 h-32 border-2 border-white/60 rounded-lg">
                        <div className="w-full h-0.5 bg-white/80 animate-pulse mt-[50%]" />
                      </div>
                    </div>
                  </div>
                  <p className="text-xs text-center text-[#9CA3AF] dark:text-mono-500">
                    Placez le code-barres dans le cadre. La détection est automatique.
                  </p>
                  {lastScannedBarcode && (
                    <div className="text-center text-sm font-mono bg-mono-950 dark:bg-[#171717] rounded-lg px-3 py-2">
                      Dernier code : {lastScannedBarcode}
                    </div>
                  )}
                  {/* Manual fallback input */}
                  <div className="border-t border-mono-900 dark:border-mono-200 pt-3 mt-2">
                    <label className="block text-xs text-[#9CA3AF] dark:text-mono-500 mb-1">Ou saisir manuellement</label>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        inputMode="numeric"
                        placeholder="Code-barres..."
                        value={lastScannedBarcode}
                        onChange={e => setLastScannedBarcode(e.target.value)}
                        className="flex-1 px-3 py-2 rounded-lg border border-mono-900 dark:border-mono-200 bg-white dark:bg-[#171717] text-sm focus:ring-2 focus:ring-mono-100 dark:focus:ring-white outline-none"
                        onKeyDown={e => { if (e.key === 'Enter' && lastScannedBarcode.trim()) { closeScanner(); handleBarcodeDetected(lastScannedBarcode.trim()); } }}
                      />
                      <button
                        onClick={() => { if (lastScannedBarcode.trim()) { closeScanner(); handleBarcodeDetected(lastScannedBarcode.trim()); } }}
                        disabled={!lastScannedBarcode.trim()}
                        className="px-4 py-2 text-sm bg-mono-100 dark:bg-white text-white dark:text-black rounded-lg hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors disabled:opacity-50"
                      >
                        OK
                      </button>
                    </div>
                  </div>
                </>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Auto-Reorder Modal */}
      <Modal isOpen={showReorderModal} onClose={() => setShowReorderModal(false)} title="Réapprovisionnement automatique" className="max-w-3xl">
        {reorderLoading ? (
          <div className="flex items-center justify-center py-12">
            <Loader2 className="w-8 h-8 animate-spin text-mono-100 dark:text-white" />
          </div>
        ) : reorderGroups.length === 0 ? (
          <div className="text-center py-12">
            <CheckCircle2 className="w-12 h-12 mx-auto mb-3 text-emerald-600 dark:text-emerald-400" />
            <p className="text-lg font-semibold">Tous les stocks sont suffisants</p>
            <p className="text-sm text-[#9CA3AF] dark:text-mono-500 mt-1">Aucun article en dessous du seuil minimum</p>
          </div>
        ) : (
          <div className="space-y-4">
            {/* Summary */}
            <div className="flex items-center justify-between px-4 py-3 bg-mono-950 dark:bg-[#171717] rounded-xl">
              <div>
                <span className="text-sm text-[#9CA3AF] dark:text-mono-500">Total estimé</span>
                <p className="text-xl font-bold">
                  {formatCurrency(reorderGroups.reduce((sum, g) => sum + getGroupEstimatedCost(g), 0))}
                </p>
              </div>
              <div className="text-right">
                <span className="text-sm text-[#9CA3AF] dark:text-mono-500">{reorderGroups.length} fournisseur{reorderGroups.length > 1 ? 's' : ''}</span>
                <p className="text-sm font-medium">{reorderGroups.reduce((sum, g) => sum + g.items.length, 0)} article{reorderGroups.reduce((sum, g) => sum + g.items.length, 0) > 1 ? 's' : ''}</p>
              </div>
            </div>

            {/* Per-supplier groups */}
            {reorderGroups.map(group => (
              <div key={group.supplier} className="border border-mono-900 dark:border-mono-200 rounded-xl overflow-hidden">
                {/* Supplier header */}
                <button
                  onClick={() => toggleSupplier(group.supplier)}
                  className="w-full flex items-center justify-between px-4 py-3 bg-white dark:bg-mono-50 hover:bg-[#F9FAFB] dark:hover:bg-mono-100 transition-colors"
                >
                  <div className="flex items-center gap-3">
                    <div className="w-8 h-8 rounded-full bg-mono-100 dark:bg-white text-white dark:text-black flex items-center justify-center text-sm font-bold">
                      {group.supplier.charAt(0).toUpperCase()}
                    </div>
                    <div className="text-left">
                      <p className="font-semibold text-sm">{group.supplier}</p>
                      <p className="text-xs text-[#9CA3AF] dark:text-mono-500">{group.items.length} article{group.items.length > 1 ? 's' : ''}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="text-sm font-semibold">{formatCurrency(getGroupEstimatedCost(group))}</span>
                    {expandedSuppliers.has(group.supplier) ? <ChevronUp className="w-4 h-4 text-[#9CA3AF]" /> : <ChevronDown className="w-4 h-4 text-[#9CA3AF]" />}
                  </div>
                </button>

                {/* Items table */}
                {expandedSuppliers.has(group.supplier) && (
                  <div className="border-t border-mono-900 dark:border-mono-200">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-[#9CA3AF] dark:text-mono-500 text-xs border-b border-mono-900 dark:border-mono-200">
                          <th className="text-left px-4 py-2 font-medium">Ingrédient</th>
                          <th className="text-right px-2 py-2 font-medium">Stock</th>
                          <th className="text-right px-2 py-2 font-medium">Min</th>
                          <th className="text-center px-2 py-2 font-medium">Qté à commander</th>
                          <th className="text-right px-4 py-2 font-medium">Coût est.</th>
                        </tr>
                      </thead>
                      <tbody>
                        {group.items.map(item => {
                          const editedQty = getEditedQty(group.supplier, item.ingredientId);
                          const ratio = item.suggestedQty > 0 ? editedQty / item.suggestedQty : 0;
                          const cost = item.estimatedCost * ratio;
                          return (
                            <tr key={item.ingredientId} className="border-b border-mono-900 dark:border-mono-200 last:border-b-0">
                              <td className="px-4 py-2.5">
                                <span className="font-medium">{item.ingredient}</span>
                                <span className="text-[#9CA3AF] dark:text-mono-500 ml-1 text-xs">({item.unit})</span>
                              </td>
                              <td className="text-right px-2 py-2.5">
                                <span className={item.currentStock <= 0 ? 'text-red-600 dark:text-red-400 font-semibold' : 'text-amber-600 dark:text-amber-400'}>
                                  {item.currentStock}
                                </span>
                              </td>
                              <td className="text-right px-2 py-2.5 text-[#9CA3AF] dark:text-mono-500">{item.minQuantity}</td>
                              <td className="text-center px-2 py-2.5">
                                <input
                                  type="number"
                                  min="0"
                                  step="0.1"
                                  value={editedQty}
                                  onChange={e => setEditedQty(group.supplier, item.ingredientId, parseFloat(e.target.value) || 0)}
                                  className="w-20 text-center px-2 py-1 rounded-lg border border-mono-900 dark:border-[#333333] bg-white dark:bg-[#171717] text-sm font-medium focus:ring-2 focus:ring-mono-100 dark:focus:ring-white outline-none"
                                />
                              </td>
                              <td className="text-right px-4 py-2.5 font-medium">{formatCurrency(cost)}</td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>

                    {/* Per-supplier order button */}
                    <div className="px-4 py-3 bg-[#F9FAFB] dark:bg-mono-50 border-t border-mono-900 dark:border-mono-200 flex items-center justify-between">
                      <span className="text-sm font-semibold">Sous-total : {formatCurrency(getGroupEstimatedCost(group))}</span>
                      <button
                        onClick={() => handleConfirmReorder(group.supplier)}
                        disabled={reorderConfirming}
                        className="flex items-center gap-1.5 px-4 py-2 bg-mono-100 dark:bg-white text-white dark:text-black text-sm font-medium rounded-lg hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors disabled:opacity-50"
                      >
                        {reorderConfirming ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />}
                        Commander
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ))}

            {/* Global order all button */}
            <div className="pt-2 border-t border-mono-900 dark:border-mono-200">
              <button
                onClick={() => handleConfirmReorder()}
                disabled={reorderConfirming}
                className="w-full flex items-center justify-center gap-2 px-4 py-3 bg-mono-100 dark:bg-white text-white dark:text-black text-sm font-semibold rounded-xl hover:bg-[#333] dark:hover:bg-[#E5E5E5] transition-colors disabled:opacity-50"
              >
                {reorderConfirming ? <Loader2 className="w-4 h-4 animate-spin" /> : <ShoppingCart className="w-4 h-4" />}
                Commander tout ({formatCurrency(reorderGroups.reduce((sum, g) => sum + getGroupEstimatedCost(g), 0))})
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* Delete Confirm */}
      <ConfirmDialog
        isOpen={deleteTarget !== null}
        title="Supprimer de l'inventaire"
        message="Êtes-vous sûr de vouloir supprimer cet article de l'inventaire ? Cette action est irréversible."
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
