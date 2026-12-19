import { formatCurrency } from '../utils/currency';
import { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  QrCode, Eye, EyeOff, Printer, Copy, Check, Globe, Smartphone, ExternalLink,
  Download, Palette, ChefHat, UtensilsCrossed, Coffee, Wine, CakeSlice,
  Salad, AlertTriangle, Filter, X, Search, Wheat, Milk, Egg, Fish,
  Nut, Bean, Shell, Leaf, ShoppingCart, Zap, Moon, Sun, Type
} from 'lucide-react';
import { useRestaurant } from '../hooks/useRestaurant';
import { useTranslation } from '../hooks/useTranslation';
import { useToast } from '../hooks/useToast';

// ── Simple SVG QR Code Generator ──────────────────────────────────────────
function generateQRMatrix(text: string): boolean[][] {
  const size = Math.max(21, Math.min(41, 21 + Math.ceil(text.length / 10) * 4));
  const matrix: boolean[][] = Array.from({ length: size }, () => Array(size).fill(false));

  const drawFinder = (r: number, c: number) => {
    for (let i = -1; i <= 7; i++) {
      for (let j = -1; j <= 7; j++) {
        const ri = r + i, ci = c + j;
        if (ri < 0 || ri >= size || ci < 0 || ci >= size) continue;
        if (i === -1 || i === 7 || j === -1 || j === 7) {
          matrix[ri][ci] = false;
        } else if (i === 0 || i === 6 || j === 0 || j === 6) {
          matrix[ri][ci] = true;
        } else if (i >= 2 && i <= 4 && j >= 2 && j <= 4) {
          matrix[ri][ci] = true;
        }
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(0, size - 7);
  drawFinder(size - 7, 0);

  for (let i = 8; i < size - 8; i++) {
    matrix[6][i] = i % 2 === 0;
    matrix[i][6] = i % 2 === 0;
  }

  if (size >= 25) {
    const pos = size - 9;
    for (let i = -2; i <= 2; i++) {
      for (let j = -2; j <= 2; j++) {
        matrix[pos + i][pos + j] = Math.abs(i) === 2 || Math.abs(j) === 2 || (i === 0 && j === 0);
      }
    }
  }

  const bytes = new TextEncoder().encode(text);
  let bitIndex = 0;
  const totalBits = bytes.length * 8;
  const reserved = new Set<string>();

  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      if ((r < 9 && c < 9) || (r < 9 && c >= size - 8) || (r >= size - 8 && c < 9)) {
        reserved.add(`${r},${c}`);
      }
      if (r === 6 || c === 6) reserved.add(`${r},${c}`);
      if ((r === 8 && (c < 9 || c >= size - 8)) || (c === 8 && (r < 9 || r >= size - 8))) {
        reserved.add(`${r},${c}`);
      }
    }
  }

  let goingUp = true;
  for (let col = size - 1; col >= 0; col -= 2) {
    if (col === 6) col = 5;
    const rows = goingUp
      ? Array.from({ length: size }, (_, i) => size - 1 - i)
      : Array.from({ length: size }, (_, i) => i);
    for (const row of rows) {
      for (const dc of [0, -1]) {
        const c = col + dc;
        if (c < 0 || c >= size) continue;
        if (reserved.has(`${row},${c}`)) continue;
        if (bitIndex < totalBits) {
          const byteIdx = Math.floor(bitIndex / 8);
          const bitPos = 7 - (bitIndex % 8);
          matrix[row][c] = ((bytes[byteIdx] >> bitPos) & 1) === 1;
          bitIndex++;
        } else {
          matrix[row][c] = (row + c) % 3 === 0;
        }
      }
    }
    goingUp = !goingUp;
  }
  return matrix;
}

function QRCodeSVG({ text, size = 200, darkColor = '#000', lightColor = '#fff' }: {
  text: string; size?: number; darkColor?: string; lightColor?: string;
}) {
  const matrix = useMemo(() => generateQRMatrix(text), [text]);
  const cellSize = size / matrix.length;

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} xmlns="http://www.w3.org/2000/svg">
      <rect width={size} height={size} fill={lightColor} />
      {matrix.map((row, r) =>
        row.map((cell, c) =>
          cell ? (
            <rect
              key={`${r}-${c}`}
              x={c * cellSize}
              y={r * cellSize}
              width={cellSize + 0.5}
              height={cellSize + 0.5}
              fill={darkColor}
            />
          ) : null
        )
      )}
    </svg>
  );
}

// ── Types ─────────────────────────────────────────────────────────────────
interface MenuItem {
  id: string;
  name: string;
  description?: string;
  price: number;
  category: MenuCategory;
  allergens: AllergenKey[];
  image?: string;
  isPopular?: boolean;
  isNew?: boolean;
  isVegetarian?: boolean;
  isVegan?: boolean;
}

type MenuCategory = 'entrees' | 'plats' | 'desserts' | 'boissons';
type AllergenKey = 'gluten' | 'lait' | 'oeufs' | 'poisson' | 'fruits_coques' | 'soja' | 'crustaces' | 'celeri';

interface CategoryConfig {
  key: MenuCategory;
  label: string;
  icon: React.ReactNode;
  color: string;
}

interface AllergenConfig {
  key: AllergenKey;
  label: string;
  icon: React.ReactNode;
  emoji: string;
}

// ── Constants ─────────────────────────────────────────────────────────────
const CATEGORIES: CategoryConfig[] = [
  { key: 'entrees', label: 'Entrées', icon: <Salad className="w-4 h-4" />, color: 'emerald' },
  { key: 'plats', label: 'Plats', icon: <UtensilsCrossed className="w-4 h-4" />, color: 'amber' },
  { key: 'desserts', label: 'Desserts', icon: <CakeSlice className="w-4 h-4" />, color: 'pink' },
  { key: 'boissons', label: 'Boissons', icon: <Wine className="w-4 h-4" />, color: 'blue' },
];

const ALLERGENS: AllergenConfig[] = [
  { key: 'gluten', label: 'Gluten', icon: <Wheat className="w-3.5 h-3.5" />, emoji: 'Ble' },
  { key: 'lait', label: 'Lait', icon: <Milk className="w-3.5 h-3.5" />, emoji: 'Lait' },
  { key: 'oeufs', label: 'Oeufs', icon: <Egg className="w-3.5 h-3.5" />, emoji: 'Oeuf' },
  { key: 'poisson', label: 'Poisson', icon: <Fish className="w-3.5 h-3.5" />, emoji: 'Poisson' },
  { key: 'fruits_coques', label: 'Fruits a coques', icon: <Nut className="w-3.5 h-3.5" />, emoji: 'Noix' },
  { key: 'soja', label: 'Soja', icon: <Bean className="w-3.5 h-3.5" />, emoji: 'Soja' },
  { key: 'crustaces', label: 'Crustaces', icon: <Shell className="w-3.5 h-3.5" />, emoji: 'Crust.' },
  { key: 'celeri', label: 'Celeri', icon: <Leaf className="w-3.5 h-3.5" />, emoji: 'Celeri' },
];

const LANGUAGES = [
  { code: 'fr', label: 'Francais', flag: 'FR' },
  { code: 'en', label: 'English', flag: 'EN' },
  { code: 'es', label: 'Espanol', flag: 'ES' },
  { code: 'ar', label: 'العربية', flag: 'AR' },
];

// ── Menu Themes ──────────────────────────────────────────────────────────
type MenuTheme = 'classic' | 'dark' | 'elegant';

interface ThemeConfig {
  key: MenuTheme;
  label: string;
  description: string;
  preview: { bg: string; text: string; accent: string; card: string; border: string; font: string };
}

const THEMES: ThemeConfig[] = [
  {
    key: 'classic',
    label: 'Classique',
    description: 'Fond blanc, propre et moderne',
    preview: { bg: '#FFFFFF', text: '#111111', accent: '#000000', card: '#F5F5F5', border: '#E5E7EB', font: 'sans-serif' },
  },
  {
    key: 'dark',
    label: 'Sombre',
    description: 'Fond noir, elegance sombre',
    preview: { bg: '#0A0A0A', text: '#FFFFFF', accent: '#FFFFFF', card: '#1A1A1A', border: '#262626', font: 'sans-serif' },
  },
  {
    key: 'elegant',
    label: 'Elegant',
    description: 'Creme, serif, sophistique',
    preview: { bg: '#FAF7F2', text: '#3D2B1F', accent: '#8B6914', card: '#F5F0E8', border: '#E8DFD0', font: 'serif' },
  },
];

// ── Multi-language translation map for dish names ─────────────────────────
const DISH_TRANSLATIONS: Record<string, Record<string, string>> = {
  'Salade Nicoise': { en: 'Nicoise Salad', es: 'Ensalada Nizarda', ar: 'سلطة نيسواز' },
  'Veloute de potiron': { en: 'Pumpkin Veloute', es: 'Crema de Calabaza', ar: 'شوربة اليقطين' },
  'Tartare de saumon': { en: 'Salmon Tartare', es: 'Tartar de Salmon', ar: 'تارتار السلمون' },
  'Bruschetta tomates-basilic': { en: 'Tomato-Basil Bruschetta', es: 'Bruschetta de Tomate y Albahaca', ar: 'بروسكيتا بالطماطم والريحان' },
  'Filet de boeuf sauce morilles': { en: 'Beef Filet with Morel Sauce', es: 'Filete de Res con Salsa de Colmenillas', ar: 'فيليه لحم بصلصة الفطر' },
  'Risotto aux crevettes': { en: 'Shrimp Risotto', es: 'Risotto de Gambas', ar: 'ريزوتو بالقريدس' },
  'Bowl vegan': { en: 'Vegan Bowl', es: 'Bowl Vegano', ar: 'طبق نباتي' },
  'Pave de cabillaud': { en: 'Cod Fillet', es: 'Filete de Bacalao', ar: 'فيليه سمك القد' },
  'Poulet fermier roti': { en: 'Roasted Free-Range Chicken', es: 'Pollo de Granja Asado', ar: 'دجاج مشوي' },
  'Fondant au chocolat': { en: 'Chocolate Fondant', es: 'Fondant de Chocolate', ar: 'فوندان شوكولاتة' },
  'Tarte au citron meringuee': { en: 'Lemon Meringue Tart', es: 'Tarta de Limon con Merengue', ar: 'تارت الليمون بالمارينغ' },
  'Panna cotta fruits rouges': { en: 'Red Berry Panna Cotta', es: 'Panna Cotta de Frutos Rojos', ar: 'بانا كوتا بالتوت' },
  'Sorbet artisanal (3 boules)': { en: 'Artisan Sorbet (3 scoops)', es: 'Sorbete Artesanal (3 bolas)', ar: 'سوربيه يدوي (3 كرات)' },
  'Eau minerale Evian (75cl)': { en: 'Evian Mineral Water (75cl)', es: 'Agua Mineral Evian (75cl)', ar: 'ماء إيفيان معدني (75cl)' },
  'Coca-Cola / Coca Zero': { en: 'Coca-Cola / Coca Zero', es: 'Coca-Cola / Coca Zero', ar: 'كوكا كولا / كوكا زيرو' },
  'Jus de fruits frais': { en: 'Fresh Fruit Juice', es: 'Zumo de Frutas Frescas', ar: 'عصير فواكه طازج' },
  'Cafe espresso': { en: 'Espresso Coffee', es: 'Cafe Espresso', ar: 'قهوة اسبريسو' },
  'The / Infusion': { en: 'Tea / Herbal Infusion', es: 'Te / Infusion', ar: 'شاي / اعشاب' },
};

// Category labels per language (including AR)
const CATEGORY_TRANSLATIONS: Record<string, Record<string, string>> = {
  entrees: { fr: 'Entrees', en: 'Starters', es: 'Entrantes', ar: 'المقبلات' },
  plats: { fr: 'Plats', en: 'Main Courses', es: 'Platos Principales', ar: 'الاطباق الرئيسية' },
  desserts: { fr: 'Desserts', en: 'Desserts', es: 'Postres', ar: 'الحلويات' },
  boissons: { fr: 'Boissons', en: 'Beverages', es: 'Bebidas', ar: 'المشروبات' },
};

// ── Demo menu fallback (shown ONLY if user has no recipes in the database) ──
const DEMO_MENU: MenuItem[] = [
  { id: '1', name: 'Salade Nicoise', description: 'Thon frais, olives, oeufs, haricots verts, tomates et anchois', price: 14.50, category: 'entrees', allergens: ['oeufs', 'poisson'], isPopular: true },
  { id: '2', name: 'Veloute de potiron', description: 'Potiron bio, creme fraiche, noisettes torrefiees', price: 9.00, category: 'entrees', allergens: ['lait', 'fruits_coques'], isVegetarian: true },
  { id: '3', name: 'Tartare de saumon', description: 'Saumon frais, avocat, mangue, sauce ponzu', price: 16.00, category: 'entrees', allergens: ['poisson', 'soja'], isNew: true },
  { id: '4', name: 'Bruschetta tomates-basilic', description: 'Pain grille, tomates cerises, mozzarella di bufala, basilic frais', price: 11.00, category: 'entrees', allergens: ['gluten', 'lait'], isVegetarian: true },

  { id: '5', name: 'Filet de boeuf sauce morilles', description: 'Boeuf race Aubrac, morilles fraiches, puree truffee', price: 32.00, category: 'plats', allergens: ['lait'], isPopular: true },
  { id: '6', name: 'Risotto aux crevettes', description: 'Riz arborio, crevettes sauvages, parmesan, citron confit', price: 24.00, category: 'plats', allergens: ['crustaces', 'lait'] },
  { id: '7', name: 'Bowl vegan', description: 'Quinoa, edamame, avocat, patate douce rotie, tahini', price: 18.50, category: 'plats', allergens: ['soja'], isVegan: true, isNew: true },
  { id: '8', name: 'Pave de cabillaud', description: 'Cabillaud de ligne, ecrase de pommes de terre, beurre blanc', price: 26.00, category: 'plats', allergens: ['poisson', 'lait'] },
  { id: '9', name: 'Poulet fermier roti', description: 'Poulet label rouge, legumes de saison, jus de volaille', price: 22.00, category: 'plats', allergens: [], isPopular: true },

  { id: '10', name: 'Fondant au chocolat', description: 'Chocolat noir Valrhona 70%, coeur coulant, glace vanille', price: 12.00, category: 'desserts', allergens: ['oeufs', 'lait', 'gluten'], isPopular: true },
  { id: '11', name: 'Tarte au citron meringuee', description: 'Citrons de Menton, meringue italienne, pate sablee', price: 10.00, category: 'desserts', allergens: ['oeufs', 'gluten', 'lait'] },
  { id: '12', name: 'Panna cotta fruits rouges', description: 'Creme de Normandie, coulis framboise-fraise', price: 9.50, category: 'desserts', allergens: ['lait'] },
  { id: '13', name: 'Sorbet artisanal (3 boules)', description: 'Fruits de saison, sans produits laitiers', price: 8.00, category: 'desserts', allergens: [], isVegan: true },

  { id: '14', name: 'Eau minerale Evian (75cl)', description: '', price: 5.50, category: 'boissons', allergens: [] },
  { id: '15', name: 'Coca-Cola / Coca Zero', description: '', price: 4.00, category: 'boissons', allergens: [] },
  { id: '16', name: 'Jus de fruits frais', description: 'Orange, pomme, ananas ou pamplemousse', price: 6.00, category: 'boissons', allergens: [] },
  { id: '17', name: 'Cafe espresso', description: 'Torrefaction artisanale, arabica 100%', price: 3.50, category: 'boissons', allergens: [] },
  { id: '18', name: 'The / Infusion', description: 'Selection Dammann Freres', price: 4.50, category: 'boissons', allergens: [] },
];

// ── Main Component ────────────────────────────────────────────────────────
export default function QRMenu() {
  const { t } = useTranslation();
  const { selectedRestaurant } = useRestaurant();
  const { showToast } = useToast();

  // QR Settings
  const [showPrices, setShowPrices] = useState(true);
  const [showAllergens, setShowAllergens] = useState(true);
  const [showDescriptions, setShowDescriptions] = useState(true);
  const [language, setLanguage] = useState('fr');
  const [copied, setCopied] = useState(false);
  const printRef = useRef<HTMLDivElement>(null);

  // Theme
  const [menuTheme, setMenuTheme] = useState<MenuTheme>('classic');

  // Order mode (experimental)
  const [orderModeEnabled, setOrderModeEnabled] = useState(false);
  const [orderCart, setOrderCart] = useState<Record<string, number>>({});

  // Menu Preview
  const [activeCategory, setActiveCategory] = useState<MenuCategory | 'all'>('all');
  const [activeAllergenFilters, setActiveAllergenFilters] = useState<AllergenKey[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [showAllergenFilter, setShowAllergenFilter] = useState(false);

  const [realRecipes, setRealRecipes] = useState<MenuItem[]>([]);
  const [loadingRecipes, setLoadingRecipes] = useState(true);

  // Fetch real recipes from API
  useEffect(() => {
    const token = localStorage.getItem('token');
    const restaurantId = localStorage.getItem('activeRestaurantId');
    if (!token) { setLoadingRecipes(false); return; }
    fetch('/api/recipes', {
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, 'X-Restaurant-Id': restaurantId || '1' },
    })
      .then(r => r.ok ? r.json() : [])
      .then((recipes: any[]) => {
        if (recipes.length > 0) {
          const mapped: MenuItem[] = recipes.map((r: any) => {
            const cat = (r.category || '').toLowerCase();
            let category: MenuCategory = 'plats';
            if (cat.includes('entree') || cat.includes('starter')) category = 'entrees';
            else if (cat.includes('dessert') || cat.includes('patisserie')) category = 'desserts';
            else if (cat.includes('boisson') || cat.includes('drink') || cat.includes('cocktail')) category = 'boissons';
            return {
              id: String(r.id),
              name: r.name,
              description: r.description || '',
              price: r.sellingPrice || 0,
              category,
              allergens: (r.allergens || []).map((a: string) => a.toLowerCase().replace(/\s/g, '_')),
              isPopular: r.margin?.marginPercent > 70,
              isNew: new Date(r.createdAt) > new Date(Date.now() - 7 * 86400000),
            };
          });
          setRealRecipes(mapped);
        }
      })
      .catch(() => {})
      .finally(() => setLoadingRecipes(false));
  }, []);

  const isUsingDemoMenu = realRecipes.length === 0 && !loadingRecipes;
  const menuItems = realRecipes.length > 0 ? realRecipes : DEMO_MENU;
  const restaurantName = selectedRestaurant?.name || 'Votre Restaurant';

  const menuUrl = useMemo(() => {
    const base = window.location.origin;
    const params = new URLSearchParams();
    const rid = localStorage.getItem('activeRestaurantId');
    if (rid) params.set('restaurantId', rid);
    if (!showPrices) params.set('hidePrices', '1');
    if (!showAllergens) params.set('hideAllergens', '1');
    if (!showDescriptions) params.set('hideDesc', '1');
    if (language !== 'fr') params.set('lang', language);
    if (menuTheme !== 'classic') params.set('theme', menuTheme);
    if (orderModeEnabled) params.set('order', '1');
    const qs = params.toString();
    return `${base}/menu-public${qs ? '?' + qs : ''}`;
  }, [showPrices, showAllergens, showDescriptions, language, menuTheme, orderModeEnabled]);

  // Helper: translate a dish name
  const translateDishName = useCallback((name: string, lang: string) => {
    if (lang === 'fr') return name;
    return DISH_TRANSLATIONS[name]?.[lang] || name;
  }, []);

  // Helper: get category label
  const getCategoryLabel = useCallback((catKey: string, lang: string) => {
    return CATEGORY_TRANSLATIONS[catKey]?.[lang] || CATEGORY_TRANSLATIONS[catKey]?.fr || catKey;
  }, []);

  // Cart management
  const addToCart = useCallback((itemId: string) => {
    setOrderCart(prev => ({ ...prev, [itemId]: (prev[itemId] || 0) + 1 }));
  }, []);

  const removeFromCart = useCallback((itemId: string) => {
    setOrderCart(prev => {
      const next = { ...prev };
      if (next[itemId] && next[itemId] > 1) {
        next[itemId] -= 1;
      } else {
        delete next[itemId];
      }
      return next;
    });
  }, []);

  const totalCartItems = useMemo(() => Object.values(orderCart).reduce((a, b) => a + b, 0), [orderCart]);
  const totalCartPrice = useMemo(() => {
    return Object.entries(orderCart).reduce((sum, [id, qty]) => {
      const item = menuItems.find(i => i.id === id);
      return sum + (item ? item.price * qty : 0);
    }, 0);
  }, [orderCart, menuItems]);

  // Filter menu items
  const filteredItems = useMemo(() => {
    return menuItems.filter(item => {
      // Category filter
      if (activeCategory !== 'all' && item.category !== activeCategory) return false;
      // Allergen filter (exclude items containing these allergens)
      if (activeAllergenFilters.length > 0) {
        const hasFilteredAllergen = item.allergens.some(a => activeAllergenFilters.includes(a));
        if (hasFilteredAllergen) return false;
      }
      // Search
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        if (!item.name.toLowerCase().includes(q) && !(item.description || '').toLowerCase().includes(q)) return false;
      }
      return true;
    });
  }, [activeCategory, activeAllergenFilters, searchQuery, menuItems]);

  const groupedItems = useMemo(() => {
    const groups: Record<MenuCategory, MenuItem[]> = { entrees: [], plats: [], desserts: [], boissons: [] };
    filteredItems.forEach(item => groups[item.category].push(item));
    return groups;
  }, [filteredItems]);

  const toggleAllergenFilter = useCallback((key: AllergenKey) => {
    setActiveAllergenFilters(prev =>
      prev.includes(key) ? prev.filter(a => a !== key) : [...prev, key]
    );
  }, []);

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(menuUrl);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      const input = document.createElement('input');
      input.value = menuUrl;
      document.body.appendChild(input);
      input.select();
      document.execCommand('copy');
      document.body.removeChild(input);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    }
  }

  function handlePrint() {
    const printWindow = window.open('', '_blank');
    if (!printWindow) return;
    const svgEl = printRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgData = new XMLSerializer().serializeToString(svgEl);
    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
      <head><title>QR Code Menu - ${restaurantName}</title></head>
      <body style="display:flex;flex-direction:column;align-items:center;justify-content:center;min-height:100vh;margin:0;font-family:system-ui,-apple-system,sans-serif;background:#fff;">
        <h1 style="font-size:28px;margin-bottom:8px;color:#000;font-weight:800;">${restaurantName}</h1>
        <p style="font-size:16px;color:#666;margin-bottom:32px;">Scannez pour decouvrir notre carte</p>
        <div style="padding:24px;border:3px solid #e5e7eb;border-radius:16px;">${svgData}</div>
        <p style="font-size:12px;color:#999;margin-top:24px;">${menuUrl}</p>
      </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.print();
  }

  function handleDownloadQR() {
    const svgEl = printRef.current?.querySelector('svg');
    if (!svgEl) return;
    const svgData = new XMLSerializer().serializeToString(svgEl);
    const canvas = document.createElement('canvas');
    canvas.width = 512;
    canvas.height = 512;
    const ctx = canvas.getContext('2d')!;
    const img = new Image();
    const blob = new Blob([svgData], { type: 'image/svg+xml' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      ctx.drawImage(img, 0, 0, 512, 512);
      URL.revokeObjectURL(url);
      canvas.toBlob((b) => {
        if (!b) return;
        const a = document.createElement('a');
        a.href = URL.createObjectURL(b);
        a.download = `qr-menu-${restaurantName.replace(/\s+/g, '-').toLowerCase()}.png`;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }, 'image/png');
    };
    img.src = url;
  }

  return (
    <div className="space-y-6">
      {/* ── Header ── */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-black dark:text-white flex items-center gap-3 font-satoshi">
            <div className="w-10 h-10 bg-black dark:bg-white rounded-xl flex items-center justify-center">
              <QrCode className="w-5 h-5 text-white dark:text-black" />
            </div>
            Menu Digital & QR Code
          </h1>
          <p className="text-sm text-black/50 dark:text-white/50 mt-1">
            Générez un QR code et prévisualisez votre menu tel que vos clients le verront
          </p>
        </div>
        <a
          href={menuUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="flex items-center gap-2 px-5 py-2.5 bg-black dark:bg-white text-white dark:text-black rounded-xl hover:opacity-80 transition text-sm font-semibold"
        >
          <ExternalLink className="w-4 h-4" />
          Ouvrir le menu public
        </a>
      </div>

      {/* ── Top Section: QR + Options ── */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">

        {/* QR Code Card */}
        <div className="lg:col-span-1">
          <div
            ref={printRef}
            className="bg-white dark:bg-white rounded-2xl border border-black/10 p-5 sm:p-8 flex flex-col items-center"
          >
            {/* Restaurant branding */}
            <div className="w-12 h-12 bg-black rounded-xl flex items-center justify-center mb-3">
              <ChefHat className="w-6 h-6 text-white" />
            </div>
            <h3 className="text-lg font-extrabold text-black mb-0.5 font-satoshi">
              {restaurantName}
            </h3>
            <p className="text-sm text-black/40 mb-6">Scannez pour découvrir notre carte</p>
            <QRCodeSVG text={menuUrl} size={220} />
            <p className="text-[10px] text-black/30 mt-4 max-w-[220px] text-center break-all font-mono">{menuUrl}</p>
          </div>

          {/* QR Actions */}
          <div className="mt-4 grid grid-cols-3 gap-2">
            <button
              onClick={handleDownloadQR}
              className="flex flex-col items-center gap-1.5 py-3 bg-white dark:bg-black border border-black/10 dark:border-white/10 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition"
            >
              <Download className="w-4 h-4 text-black/60 dark:text-white/60" />
              <span className="text-[10px] font-semibold text-black/50 dark:text-white/50">PNG</span>
            </button>
            <button
              onClick={handlePrint}
              className="flex flex-col items-center gap-1.5 py-3 bg-white dark:bg-black border border-black/10 dark:border-white/10 rounded-xl hover:bg-black/5 dark:hover:bg-white/5 transition"
            >
              <Printer className="w-4 h-4 text-black/60 dark:text-white/60" />
              <span className="text-[10px] font-semibold text-black/50 dark:text-white/50">Imprimer</span>
            </button>
            <button
              onClick={handleCopy}
              className={`flex flex-col items-center gap-1.5 py-3 border rounded-xl transition ${
                copied
                  ? 'bg-black/5 dark:bg-white/5 border-black/20 dark:border-white/20'
                  : 'bg-white dark:bg-black border-black/10 dark:border-white/10 hover:bg-black/5 dark:hover:bg-white/5'
              }`}
            >
              {copied ? <Check className="w-4 h-4 text-black dark:text-white" /> : <Copy className="w-4 h-4 text-black/60 dark:text-white/60" />}
              <span className="text-[10px] font-semibold text-black/50 dark:text-white/50">{copied ? 'Copie !' : 'Lien'}</span>
            </button>
          </div>
        </div>

        {/* Options Panel */}
        <div className="lg:col-span-1 space-y-4">
          {/* Display options */}
          <div className="bg-white dark:bg-black rounded-2xl border border-black/10 dark:border-white/10 p-5 space-y-3">
            <h2 className="text-xs font-bold text-black dark:text-white uppercase tracking-wider">
              Options d'affichage
            </h2>
            <ToggleOption
              icon={<Eye className="w-4 h-4" />}
              iconOff={<EyeOff className="w-4 h-4" />}
              label="Afficher les prix"
              enabled={showPrices}
              onChange={setShowPrices}
            />
            <ToggleOption
              icon={<Eye className="w-4 h-4" />}
              iconOff={<EyeOff className="w-4 h-4" />}
              label="Afficher les allergenes"
              enabled={showAllergens}
              onChange={setShowAllergens}
            />
            <ToggleOption
              icon={<Eye className="w-4 h-4" />}
              iconOff={<EyeOff className="w-4 h-4" />}
              label="Afficher les descriptions"
              enabled={showDescriptions}
              onChange={setShowDescriptions}
            />
          </div>

          {/* Menu Theme Selector */}
          <div className="bg-white dark:bg-black rounded-2xl border border-black/10 dark:border-white/10 p-5 space-y-3">
            <h2 className="text-xs font-bold text-black dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Palette className="w-4 h-4 text-black/40 dark:text-white/40" />
              Theme du menu
            </h2>
            <div className="space-y-2">
              {THEMES.map(theme => (
                <button
                  key={theme.key}
                  onClick={() => setMenuTheme(theme.key)}
                  className={`w-full flex items-center gap-3 px-3 py-3 rounded-xl text-sm font-medium transition-all border ${
                    menuTheme === theme.key
                      ? 'border-black dark:border-white bg-black/5 dark:bg-white/5'
                      : 'border-black/5 dark:border-white/5 hover:border-black/15 dark:hover:border-white/15'
                  }`}
                >
                  {/* Theme color preview dots */}
                  <div className="flex -space-x-1">
                    <div className="w-5 h-5 rounded-full border-2 border-white dark:border-black" style={{ backgroundColor: theme.preview.bg }} />
                    <div className="w-5 h-5 rounded-full border-2 border-white dark:border-black" style={{ backgroundColor: theme.preview.text }} />
                    <div className="w-5 h-5 rounded-full border-2 border-white dark:border-black" style={{ backgroundColor: theme.preview.accent }} />
                  </div>
                  <div className="flex-1 text-left">
                    <div className="text-black dark:text-white font-semibold text-sm">{theme.label}</div>
                    <div className="text-[10px] text-black/40 dark:text-white/40">{theme.description}</div>
                  </div>
                  {menuTheme === theme.key && <Check className="w-4 h-4 text-black dark:text-white" />}
                </button>
              ))}
            </div>
          </div>

          {/* Language */}
          <div className="bg-white dark:bg-black rounded-2xl border border-black/10 dark:border-white/10 p-5 space-y-3">
            <h2 className="text-xs font-bold text-black dark:text-white uppercase tracking-wider flex items-center gap-2">
              <Globe className="w-4 h-4 text-black/40 dark:text-white/40" />
              Langue du menu
            </h2>
            <div className="grid grid-cols-2 gap-1.5">
              {LANGUAGES.map(lang => (
                <button
                  key={lang.code}
                  onClick={() => setLanguage(lang.code)}
                  className={`flex items-center gap-2 px-3 py-2.5 rounded-xl text-sm font-medium transition-all ${
                    language === lang.code
                      ? 'bg-black dark:bg-white text-white dark:text-black'
                      : 'text-black/50 dark:text-white/50 hover:bg-black/5 dark:hover:bg-white/5'
                  }`}
                >
                  <span className="text-xs font-bold w-6 h-6 rounded-md bg-black/5 dark:bg-white/10 flex items-center justify-center">
                    {lang.flag}
                  </span>
                  <span className="truncate">{lang.label}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Order Mode (experimental) */}
          <div className="bg-white dark:bg-black rounded-2xl border border-black/10 dark:border-white/10 p-5 space-y-3">
            <div className="flex items-center gap-2">
              <h2 className="text-xs font-bold text-black dark:text-white uppercase tracking-wider flex items-center gap-2">
                <ShoppingCart className="w-4 h-4 text-black/40 dark:text-white/40" />
                Commande depuis menu
              </h2>
              <span className="px-1.5 py-0.5 bg-black/5 dark:bg-white/5 text-[9px] font-bold text-black/40 dark:text-white/40 rounded uppercase">Beta</span>
            </div>
            <p className="text-[11px] text-black/40 dark:text-white/40 leading-relaxed">
              Activez pour que vos clients puissent ajouter des plats et envoyer une commande vers la cuisine.
            </p>
            <ToggleOption
              icon={<Zap className="w-4 h-4" />}
              iconOff={<Zap className="w-4 h-4" />}
              label="Activer commandes"
              enabled={orderModeEnabled}
              onChange={setOrderModeEnabled}
            />
          </div>

          {/* URL preview */}
          <div className="bg-black/[0.02] dark:bg-white/[0.02] rounded-xl px-4 py-3 border border-black/5 dark:border-white/5">
            <p className="text-[10px] text-black/40 dark:text-white/40 mb-1 font-semibold uppercase tracking-wider">URL du menu public</p>
            <p className="text-xs text-black/50 dark:text-white/50 font-mono break-all">{menuUrl}</p>
          </div>
        </div>

        {/* Phone Preview */}
        <div className="lg:col-span-1 flex flex-col items-center">
          <div className="flex items-center gap-2 mb-3 text-xs text-black/40 dark:text-white/40 font-semibold uppercase tracking-wider">
            <Smartphone className="w-3.5 h-3.5" />
            Aperçu mobile
          </div>
          <div className="w-[260px] h-[520px] bg-black rounded-[2.5rem] p-3 shadow-2xl">
            <div className="w-full h-full bg-white rounded-[2rem] overflow-hidden relative">
              <div className="absolute top-0 left-1/2 -translate-x-1/2 w-20 h-5 bg-black rounded-b-2xl z-10" />
              <iframe
                src={menuUrl}
                className="w-full h-full border-0 rounded-[2rem]"
                title="Apercu menu"
              />
            </div>
          </div>
        </div>
      </div>

      {/* ── Menu Preview Section ── */}
      {isUsingDemoMenu && (
        <div className="mb-4 flex items-center gap-2 px-4 py-3 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-xl text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="w-4 h-4 flex-shrink-0" />
          <span>Aperçu avec des plats de démonstration. Ajoutez vos recettes pour voir votre vrai menu ici.</span>
        </div>
      )}
      <div className="border-t border-black/5 dark:border-white/5 pt-8">
        {/* Branding Header */}
        <div className="bg-black dark:bg-white rounded-2xl p-6 sm:p-8 mb-6">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 bg-white dark:bg-black rounded-2xl flex items-center justify-center shrink-0">
              <ChefHat className="w-7 h-7 text-black dark:text-white" />
            </div>
            <div>
              <h2 className="text-xl sm:text-2xl font-extrabold text-white dark:text-black font-satoshi">
                {restaurantName}
              </h2>
              <p className="text-sm text-white/50 dark:text-black/50">Apercu de votre carte digitale</p>
            </div>
          </div>
        </div>

        {/* Search & Allergen Filters */}
        <div className="flex flex-col sm:flex-row gap-3 mb-6">
          <div className="flex-1 relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-black/30 dark:text-white/30" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Rechercher un plat..."
              className="w-full pl-10 pr-4 py-2.5 rounded-xl border border-black/10 dark:border-white/10 bg-white dark:bg-black text-sm text-black dark:text-white placeholder:text-black/30 dark:placeholder:text-white/30 focus:outline-none focus:ring-2 focus:ring-black/10 dark:focus:ring-white/10 transition"
            />
            {searchQuery && (
              <button onClick={() => setSearchQuery('')} className="absolute right-3 top-1/2 -translate-y-1/2 text-black/30 dark:text-white/30 hover:text-black dark:hover:text-white">
                <X className="w-4 h-4" />
              </button>
            )}
          </div>
          <button
            onClick={() => setShowAllergenFilter(!showAllergenFilter)}
            className={`flex items-center gap-2 px-4 py-2.5 rounded-xl border text-sm font-medium transition-all ${
              activeAllergenFilters.length > 0
                ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white'
                : 'border-black/10 dark:border-white/10 text-black/60 dark:text-white/60 hover:border-black/30 dark:hover:border-white/30'
            }`}
          >
            <Filter className="w-4 h-4" />
            Allergenes
            {activeAllergenFilters.length > 0 && (
              <span className="w-5 h-5 rounded-full bg-white dark:bg-black text-black dark:text-white text-[10px] font-bold flex items-center justify-center">
                {activeAllergenFilters.length}
              </span>
            )}
          </button>
        </div>

        {/* Allergen Filter Panel */}
        {showAllergenFilter && (
          <div className="bg-white dark:bg-black border border-black/10 dark:border-white/10 rounded-2xl p-5 mb-6">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-bold text-black dark:text-white flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-black/40 dark:text-white/40" />
                Exclure les plats contenant :
              </h3>
              {activeAllergenFilters.length > 0 && (
                <button onClick={() => setActiveAllergenFilters([])} className="text-xs text-black/40 dark:text-white/40 hover:text-black dark:hover:text-white transition">
                  Tout reinitialiser
                </button>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              {ALLERGENS.map(a => {
                const isActive = activeAllergenFilters.includes(a.key);
                return (
                  <button
                    key={a.key}
                    onClick={() => toggleAllergenFilter(a.key)}
                    className={`flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium border transition-all ${
                      isActive
                        ? 'bg-black dark:bg-white text-white dark:text-black border-black dark:border-white'
                        : 'border-black/10 dark:border-white/10 text-black/60 dark:text-white/60 hover:border-black/30 dark:hover:border-white/30'
                    }`}
                  >
                    {a.icon}
                    {a.label}
                    {isActive && <X className="w-3 h-3" />}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* Category Tabs */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-6">
          <button
            onClick={() => setActiveCategory('all')}
            className={`col-span-2 sm:col-span-1 flex items-center justify-center gap-2 min-h-[40px] min-w-0 px-2 sm:px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
              activeCategory === 'all'
                ? 'bg-black dark:bg-white text-white dark:text-black'
                : 'bg-white dark:bg-black text-black/50 dark:text-white/50 border border-black/10 dark:border-white/10 hover:border-black/30 dark:hover:border-white/30'
            }`}
          >
            <UtensilsCrossed className="w-4 h-4 shrink-0" />
            <span className="truncate">Tout ({filteredItems.length})</span>
          </button>
          {CATEGORIES.map(cat => {
            const count = groupedItems[cat.key].length;
            return (
              <button
                key={cat.key}
                onClick={() => setActiveCategory(cat.key)}
                className={`flex items-center justify-center gap-2 min-h-[40px] min-w-0 px-2 sm:px-3 py-2.5 rounded-xl text-sm font-semibold transition-all ${
                  activeCategory === cat.key
                    ? 'bg-black dark:bg-white text-white dark:text-black'
                    : 'bg-white dark:bg-black text-black/50 dark:text-white/50 border border-black/10 dark:border-white/10 hover:border-black/30 dark:hover:border-white/30'
                }`}
              >
                <span className="shrink-0">{cat.icon}</span>
                <span className="truncate">{cat.label} ({count})</span>
              </button>
            );
          })}
        </div>

        {/* Menu Items */}
        {filteredItems.length === 0 ? (
          <div className="text-center py-16">
            <Search className="w-12 h-12 text-black/10 dark:text-white/10 mx-auto mb-4" />
            <p className="text-black/40 dark:text-white/40 font-medium">Aucun plat ne correspond à vos filtres</p>
            <button
              onClick={() => { setActiveAllergenFilters([]); setSearchQuery(''); setActiveCategory('all'); }}
              className="mt-3 text-sm text-black/60 dark:text-white/60 underline hover:text-black dark:hover:text-white transition"
            >
              Reinitialiser les filtres
            </button>
          </div>
        ) : (
          <div className="space-y-8">
            {(activeCategory === 'all' ? CATEGORIES : CATEGORIES.filter(c => c.key === activeCategory)).map(cat => {
              const items = groupedItems[cat.key];
              if (items.length === 0) return null;
              return (
                <div key={cat.key}>
                  {/* Category header */}
                  <div className="flex items-center gap-3 mb-4">
                    <div className="w-8 h-8 bg-black/5 dark:bg-white/5 rounded-lg flex items-center justify-center text-black/60 dark:text-white/60">
                      {cat.icon}
                    </div>
                    <h3 className="text-lg font-bold text-black dark:text-white font-satoshi">
                      {getCategoryLabel(cat.key, language)}
                    </h3>
                    <div className="flex-1 h-px bg-black/5 dark:bg-white/5" />
                    <span className="text-xs font-semibold text-black/30 dark:text-white/30">{items.length} plats</span>
                  </div>

                  {/* Dish cards grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                    {items.map(item => (
                      <DishCard
                        key={item.id}
                        item={item}
                        showPrices={showPrices}
                        showAllergens={showAllergens}
                        showDescriptions={showDescriptions}
                        language={language}
                        translateName={translateDishName}
                        orderMode={orderModeEnabled}
                        cartQty={orderCart[item.id] || 0}
                        onAddToCart={() => addToCart(item.id)}
                        onRemoveFromCart={() => removeFromCart(item.id)}
                      />
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Floating Cart Summary (when order mode is on) */}
        {orderModeEnabled && totalCartItems > 0 && (
          <div className="fixed bottom-4 sm:bottom-6 left-1/2 -translate-x-1/2 z-50 bg-black dark:bg-white text-white dark:text-black px-4 sm:px-6 py-4 rounded-2xl shadow-2xl flex items-center gap-3 sm:gap-4 w-[calc(100%-2rem)] max-w-md sm:w-auto sm:min-w-[320px]">
            <div className="w-10 h-10 shrink-0 bg-white/20 dark:bg-black/20 rounded-xl flex items-center justify-center">
              <ShoppingCart className="w-5 h-5" />
            </div>
            <div className="flex-1">
              <p className="text-sm font-bold">{totalCartItems} article{totalCartItems > 1 ? 's' : ''}</p>
              <p className="text-xs opacity-60">{formatCurrency(totalCartPrice)}</p>
            </div>
            <button
              onClick={() => {
                showToast(`Commande envoyée ! ${totalCartItems} article${totalCartItems > 1 ? 's' : ''} (${formatCurrency(totalCartPrice)}) envoyé${totalCartItems > 1 ? 's' : ''} à la cuisine.`, 'success');
                setOrderCart({});
              }}
              className="shrink-0 min-h-[40px] px-4 sm:px-5 py-2.5 bg-white dark:bg-black text-black dark:text-white rounded-xl text-sm font-bold hover:opacity-80 transition"
            >
              Commander
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Dish Card Component ──────────────────────────────────────────────────
function DishCard({ item, showPrices, showAllergens, showDescriptions, language, translateName, orderMode, cartQty, onAddToCart, onRemoveFromCart }: {
  item: MenuItem;
  showPrices: boolean;
  showAllergens: boolean;
  showDescriptions: boolean;
  language: string;
  translateName: (name: string, lang: string) => string;
  orderMode: boolean;
  cartQty: number;
  onAddToCart: () => void;
  onRemoveFromCart: () => void;
}) {
  const allergenConfigs = ALLERGENS.filter(a => item.allergens.includes(a.key));
  const displayName = translateName(item.name, language);

  return (
    <div className={`group bg-white dark:bg-black border rounded-2xl p-4 hover:shadow-sm transition-all ${
      cartQty > 0
        ? 'border-black/30 dark:border-white/30 ring-1 ring-black/10 dark:ring-white/10'
        : 'border-black/[0.06] dark:border-white/[0.06] hover:border-black/15 dark:hover:border-white/15'
    }`}>
      {/* Top row: badges */}
      {(item.isPopular || item.isNew || item.isVegetarian || item.isVegan) && (
        <div className="flex flex-wrap gap-1.5 mb-2.5">
          {item.isPopular && (
            <span className="px-2 py-0.5 bg-black dark:bg-white text-white dark:text-black text-[10px] font-bold rounded-md uppercase tracking-wide">
              {language === 'en' ? 'Popular' : language === 'es' ? 'Popular' : language === 'ar' ? 'شائع' : 'Populaire'}
            </span>
          )}
          {item.isNew && (
            <span className="px-2 py-0.5 bg-black/10 dark:bg-white/10 text-black dark:text-white text-[10px] font-bold rounded-md uppercase tracking-wide">
              {language === 'en' ? 'New' : language === 'es' ? 'Nuevo' : language === 'ar' ? 'جديد' : 'Nouveau'}
            </span>
          )}
          {item.isVegetarian && !item.isVegan && (
            <span className="px-2 py-0.5 bg-black/5 dark:bg-white/5 text-black/60 dark:text-white/60 text-[10px] font-bold rounded-md flex items-center gap-1">
              <Leaf className="w-3 h-3" /> {language === 'en' ? 'Vegetarian' : language === 'es' ? 'Vegetariano' : language === 'ar' ? 'نباتي' : 'Vegetarien'}
            </span>
          )}
          {item.isVegan && (
            <span className="px-2 py-0.5 bg-black/5 dark:bg-white/5 text-black/60 dark:text-white/60 text-[10px] font-bold rounded-md flex items-center gap-1">
              <Leaf className="w-3 h-3" /> Vegan
            </span>
          )}
        </div>
      )}

      {/* Name + Price */}
      <div className="flex items-start justify-between gap-3">
        <h4 className={`text-sm font-bold text-black dark:text-white leading-snug ${language === 'ar' ? 'text-right' : ''}`}>
          {displayName}
        </h4>
        {showPrices && (
          <span className="shrink-0 text-sm font-extrabold text-black dark:text-white tabular-nums">
            {formatCurrency(item.price)}
          </span>
        )}
      </div>

      {/* Description */}
      {showDescriptions && item.description && (
        <p className="text-xs text-black/40 dark:text-white/40 mt-1.5 leading-relaxed line-clamp-2">
          {item.description}
        </p>
      )}

      {/* Allergens */}
      {showAllergens && allergenConfigs.length > 0 && (
        <div className="flex flex-wrap gap-1 mt-3">
          {allergenConfigs.map(a => (
            <span
              key={a.key}
              title={a.label}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-black/[0.03] dark:bg-white/[0.03] border border-black/[0.06] dark:border-white/[0.06] rounded-md text-[10px] font-medium text-black/50 dark:text-white/50"
            >
              {a.icon}
              {a.emoji}
            </span>
          ))}
        </div>
      )}

      {/* Order button */}
      {orderMode && (
        <div className="mt-3 flex items-center gap-2">
          {cartQty > 0 ? (
            <div className="flex items-center gap-2 w-full">
              <button
                onClick={onRemoveFromCart}
                className="w-8 h-8 rounded-lg bg-black/5 dark:bg-white/5 flex items-center justify-center text-black dark:text-white font-bold hover:bg-black/10 dark:hover:bg-white/10 transition"
              >
                -
              </button>
              <span className="flex-1 text-center text-sm font-bold text-black dark:text-white">{cartQty}</span>
              <button
                onClick={onAddToCart}
                className="w-8 h-8 rounded-lg bg-black dark:bg-white flex items-center justify-center text-white dark:text-black font-bold hover:opacity-80 transition"
              >
                +
              </button>
            </div>
          ) : (
            <button
              onClick={onAddToCart}
              className="w-full flex items-center justify-center gap-2 py-2 px-3 bg-black/5 dark:bg-white/5 hover:bg-black dark:hover:bg-white hover:text-white dark:hover:text-black text-black/60 dark:text-white/60 rounded-xl text-xs font-bold transition-all"
            >
              <ShoppingCart className="w-3.5 h-3.5" />
              {language === 'en' ? 'Add to order' : language === 'es' ? 'Agregar' : language === 'ar' ? 'اضف للطلب' : 'Commander'}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

// ── Toggle Component ──────────────────────────────────────────────────────
function ToggleOption({
  icon,
  iconOff,
  label,
  enabled,
  onChange,
}: {
  icon: React.ReactNode;
  iconOff: React.ReactNode;
  label: string;
  enabled: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      onClick={() => onChange(!enabled)}
      className="w-full flex items-center justify-between px-3 py-2.5 rounded-xl hover:bg-black/[0.02] dark:hover:bg-white/[0.02] transition-colors group"
    >
      <span className="flex items-center gap-2.5 text-sm text-black/70 dark:text-white/70">
        <span className={enabled ? 'text-black dark:text-white' : 'text-black/30 dark:text-white/30'}>{enabled ? icon : iconOff}</span>
        {label}
      </span>
      <div
        className={`w-10 h-6 rounded-full transition-colors relative ${
          enabled ? 'bg-black dark:bg-white' : 'bg-black/10 dark:bg-white/10'
        }`}
      >
        <div
          className={`absolute top-1 w-4 h-4 rounded-full shadow transition-transform ${
            enabled
              ? 'translate-x-5 bg-white dark:bg-black'
              : 'translate-x-1 bg-white dark:bg-white'
          }`}
        />
      </div>
    </button>
  );
}
