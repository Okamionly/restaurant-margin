import { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import {
  Bot, Send, User, Sparkles, MessageSquare, Lightbulb, CheckCircle2, XCircle,
  ExternalLink, ChefHat, Package, ShoppingCart, TrendingUp, Star, Mic, MicOff,
  BarChart3, Camera, Copy, Check, Share2, ThumbsUp, ThumbsDown, History, Plus,
  Trash2, AlertTriangle, Shield, ChevronDown, FileDown, ArrowRight,
  UtensilsCrossed, Leaf, Scale, ClipboardList, Zap, Database,
  ChevronRight, X, Clock, Ratio, Volume2, VolumeX, Headphones, Wheat, Repeat,
  Euro, ListChecks, Thermometer, Calculator
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from '../hooks/useTranslation';
import { trackEvent } from '../utils/analytics';
import RichText from '../components/RichText';
import {
  momentCuisine, LIBELLE_MOMENT, raccourcisDuMoment, lireSuggestion, texteParle,
  type MomentCuisine, type Raccourci, type IconeRaccourci,
} from '../utils/cuisineIA';

// ---- Types ----

interface AIUsage {
  used: number;
  limit: number;
  percentage: number;
  tokens: number;
  estimatedCost: number;
  month: string;
}

interface ActionResult {
  type: string;
  success: boolean;
  id?: number;
  message: string;
  error?: string;
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  timestamp: Date;
  actions?: ActionResult[];
  image?: string;
  feedback?: 'up' | 'down' | null;
  isStreaming?: boolean;
  /** Relances proposées par l'IA (boutons sous la réponse). */
  suggestions?: string[];
}

interface Conversation {
  id: string;
  title: string;
  messages: Message[];
  createdAt: string;
  mode: AIMode;
}

interface ContextSuggestion {
  label: string;
  prompt: string;
  icon: typeof ChefHat;
  priority: number;
}

type AIMode = 'gestionnaire' | 'chef' | 'haccp';

interface RestaurantContext {
  lowStockCount: number;
  lowMarginRecipes: number;
  recentRecipeCount: number;
  priceChanges: number;
  totalRecipes: number;
  totalIngredients: number;
  totalSuppliers: number;
  /** null quand aucune recette n'a de marge calculee : on n'affiche rien plutot qu'un chiffre invente. */
  avgMargin: number | null;
}

interface PromptCard {
  icon: typeof ChefHat;
  title: string;
  description: string;
  prompt: string;
  gradient: string;
}

// ---- Constants ----

const AI_MODES: { key: AIMode; label: string; icon: typeof ChefHat; description: string }[] = [
  { key: 'gestionnaire', label: 'Gestionnaire', icon: TrendingUp, description: 'Couts, marges, efficacite' },
  { key: 'chef', label: 'Chef', icon: ChefHat, description: 'Recettes, techniques, creativite' },
  { key: 'haccp', label: 'HACCP', icon: Shield, description: 'Securite alimentaire, conformite' },
];

const MODE_PREFIXES: Record<AIMode, string> = {
  gestionnaire: '[Mode Gestionnaire] Focus sur les couts, marges et optimisation financiere.',
  chef: '[Mode Chef] Focus sur les recettes, techniques culinaires et creativite.',
  haccp: '[Mode HACCP] Focus sur la securite alimentaire, temperatures, tracabilite et conformite HACCP.',
};

const PROMPT_CARDS: PromptCard[] = [
  {
    icon: UtensilsCrossed,
    title: 'Optimise ma carte',
    description: 'Analyse la rentabilite de chaque plat et suggere des ajustements',
    prompt: 'Analyse ma carte et optimise-la : identifie les plats les moins rentables et propose des ajustements de prix ou de composition pour ameliorer mes marges',
    gradient: 'from-amber-500/10 to-orange-500/10',
  },
  {
    icon: TrendingUp,
    title: 'Analyse de marche',
    description: 'Tendances des prix et actualites du secteur restauration',
    prompt: 'Fais une analyse de marche complete : quelles sont les tendances actuelles des prix des matieres premieres en restauration ? Quels ingredients risquent d\'augmenter ? Quelles opportunites d\'achat existent en ce moment ? Base-toi sur les donnees de la mercuriale et du marche.',
    gradient: 'from-blue-500/10 to-indigo-500/10',
  },
  {
    icon: Scale,
    title: 'Optimiser mes fournisseurs',
    description: 'Analyse des prix et recommandations de changement',
    prompt: 'Analyse mes fournisseurs et leurs prix : identifie les ingredients pour lesquels je paie trop cher par rapport aux alternatives. Compare les prix entre fournisseurs pour chaque categorie et propose un plan d\'optimisation concret avec les economies estimees.',
    gradient: 'from-emerald-500/10 to-teal-500/10',
  },
  {
    icon: ClipboardList,
    title: 'Previsions de la semaine',
    description: 'Forecast hebdomadaire avec commandes et alertes',
    prompt: 'Genere les previsions pour la semaine prochaine : estime les besoins en ingredients en fonction de mon historique, identifie les commandes a passer maintenant, signale les risques de rupture de stock, et propose un planning d\'approvisionnement optimal.',
    gradient: 'from-violet-500/10 to-purple-500/10',
  },
  {
    icon: Lightbulb,
    title: 'Suggestions recettes tendance',
    description: 'Recettes populaires adaptees a votre inventaire',
    prompt: 'Suggere-moi des recettes tendance que je pourrais realiser avec mes ingredients actuels, en respectant une bonne marge',
    gradient: 'from-purple-500/10 to-pink-500/10',
  },
  {
    icon: Leaf,
    title: 'Reduis mon gaspillage',
    description: 'Strategies anti-gaspillage basees sur vos stocks',
    prompt: 'Analyse mes stocks et mes recettes pour identifier les sources de gaspillage alimentaire. Propose des strategies concretes pour les reduire',
    gradient: 'from-green-500/10 to-lime-500/10',
  },
  {
    icon: Scale,
    title: 'Compare mes fournisseurs',
    description: 'Benchmark prix et qualite de vos fournisseurs',
    prompt: 'Compare mes fournisseurs : identifie lesquels sont les plus chers par categorie et propose des alternatives pour reduire mes couts d\'achat',
    gradient: 'from-blue-500/10 to-cyan-500/10',
  },
  {
    icon: ClipboardList,
    title: 'Rapport hebdomadaire',
    description: 'Synthese de la semaine avec KPIs et alertes',
    prompt: 'Genere un rapport hebdomadaire complet : KPIs, alertes stock, evolution des marges, actions recommandees pour la semaine prochaine',
    gradient: 'from-rose-500/10 to-red-500/10',
  },
  {
    icon: TrendingUp,
    title: 'Analyse mes marges',
    description: 'Vue complete de vos marges avec recommandations',
    prompt: 'Analyse mes marges globales et identifie les points d\'amelioration. Donne-moi un rapport detaille avec des recommandations concretes',
    gradient: 'from-amber-500/10 to-orange-500/10',
  },
];

const ICONES_RACCOURCI: Record<IconeRaccourci, typeof ChefHat> = {
  alerte: AlertTriangle,
  allergene: Wheat,
  remplacer: Repeat,
  balance: Scale,
  euro: Euro,
  etoile: Star,
  perte: Trash2,
  liste: ListChecks,
  panier: ShoppingCart,
  thermo: Thermometer,
  multiplier: Calculator,
  toque: ChefHat,
  bilan: ClipboardList,
  tendance: TrendingUp,
  feuille: Leaf,
};

const CONVERSATION_STORAGE_KEY = 'rm_ai_conversations';
const FEEDBACK_STORAGE_KEY = 'rm_ai_feedback';
const MAX_CONVERSATIONS = 20;

// ---- Helpers ----

function getActionRoute(action: ActionResult): string | null {
  if (!action.id) return null;
  switch (action.type) {
    case 'create_recipe': return `/recipes/${action.id}`;
    case 'add_ingredient': return '/ingredients';
    case 'create_order': return '/commandes';
    default: return null;
  }
}

function getActionLabel(type: string): string {
  switch (type) {
    case 'create_recipe': return 'Fiche technique creee';
    case 'add_ingredient': return 'Ingredient ajoute';
    case 'create_order': return 'Commande creee';
    case 'send_order_email': return 'Email envoye au fournisseur';
    case 'suggest_menu': return 'Menu suggere';
    default: return 'Action executee';
  }
}

function loadConversations(): Conversation[] {
  try {
    const raw = localStorage.getItem(CONVERSATION_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return parsed.map((c: any) => ({
      ...c,
      messages: c.messages.map((m: any) => ({ ...m, timestamp: new Date(m.timestamp) })),
    }));
  } catch { return []; }
}

function saveConversations(convs: Conversation[]) {
  const trimmed = convs.slice(0, MAX_CONVERSATIONS);
  localStorage.setItem(CONVERSATION_STORAGE_KEY, JSON.stringify(trimmed));
}

function saveFeedback(messageId: string, feedback: 'up' | 'down') {
  try {
    const raw = localStorage.getItem(FEEDBACK_STORAGE_KEY);
    const data = raw ? JSON.parse(raw) : {};
    data[messageId] = { feedback, timestamp: new Date().toISOString() };
    localStorage.setItem(FEEDBACK_STORAGE_KEY, JSON.stringify(data));
  } catch {}
}

function generateConversationTitle(messages: Message[]): string {
  const firstUser = messages.find(m => m.role === 'user');
  if (!firstUser) return 'Nouvelle conversation';
  const text = firstUser.content.slice(0, 50);
  return text.length < firstUser.content.length ? text + '...' : text;
}

const AI_CACHE_PREFIX = 'rm_ai_cache_';
const AI_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

function getCachedResponse(cacheKey: string): { response: string; actions?: ActionResult[]; suggestions?: string[] } | null {
  try {
    const raw = sessionStorage.getItem(AI_CACHE_PREFIX + cacheKey);
    if (!raw) return null;
    const cached = JSON.parse(raw);
    if (Date.now() - cached.timestamp > AI_CACHE_TTL_MS) {
      sessionStorage.removeItem(AI_CACHE_PREFIX + cacheKey);
      return null;
    }
    return { response: cached.response, actions: cached.actions, suggestions: cached.suggestions };
  } catch { return null; }
}

function setCachedResponse(cacheKey: string, response: string, actions?: ActionResult[], suggestions?: string[]) {
  try {
    sessionStorage.setItem(AI_CACHE_PREFIX + cacheKey, JSON.stringify({
      response, actions, suggestions, timestamp: Date.now(),
    }));
  } catch {}
}

async function getAIResponse(
  message: string,
  history: Message[],
  image?: string,
  mode?: AIMode,
  cuisine?: { moment: MomentCuisine; vocal: boolean },
): Promise<{ response: string; actions?: ActionResult[]; suggestions?: string[] }> {
  const token = localStorage.getItem('token');
  const restaurantId = localStorage.getItem('activeRestaurantId');
  const recentHistory = history.slice(-6).map(m => ({
    role: m.role,
    content: m.content,
  }));

  const prefixedMessage = mode ? `${MODE_PREFIXES[mode]} ${message}` : message;

  // Check sessionStorage cache (skip if image is attached)
  // Le moment et le mode vocal changent la réponse : ils font partie de la clé.
  const suffixeCle = cuisine ? `_${cuisine.moment}_${cuisine.vocal ? 1 : 0}` : '';
  if (!image) {
    const cacheKey = btoa(unescape(encodeURIComponent(prefixedMessage.slice(0, 200) + '_' + recentHistory.length + suffixeCle)));
    const cached = getCachedResponse(cacheKey);
    if (cached) return cached;
  }

  const body: any = { message: prefixedMessage, history: recentHistory };
  if (cuisine) { body.moment = cuisine.moment; body.vocal = cuisine.vocal; }
  if (image) body.image = image;
  const res = await fetch('/api/ai/chat', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...(restaurantId ? { 'X-Restaurant-Id': restaurantId } : {}),
    },
    body: JSON.stringify(body),
  });
  // On lit d'abord en TEXTE puis on parse : res.json() direct plantait avec
  // "JSON.parse: unexpected character at line 1 column 1" des que la reponse
  // n'etait pas du JSON (page HTML d'un 504 Vercel, 502, ou basculement pendant
  // un deploiement) — et le bloc de gestion d'erreur ci-dessous n'etait alors
  // JAMAIS atteint, donc l'utilisateur voyait une erreur technique incomprehensible
  // au lieu de "Service IA indisponible".
  const raw = await res.text();
  let data: any = {};
  let parseFailed = false;
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {
    parseFailed = true;
  }

  if (!res.ok || parseFailed) {
    const errorDetail = (!parseFailed && (data.error || data.message)) || '';
    const statusText =
      res.status === 429 ? 'Quota depasse'
      : res.status === 503 ? 'Service IA indisponible'
      : res.status === 401 ? 'Session expiree, reconnectez-vous'
      : res.status === 504 || res.status === 502 ? "L'analyse a pris trop de temps. Reessayez, ou posez une question plus ciblee."
      : parseFailed ? "Reponse illisible du serveur (mise a jour en cours ?). Reessayez dans un instant."
      : `Erreur serveur (${res.status})`;
    throw new Error(errorDetail || statusText);
  }

  // Cache the response
  if (!image) {
    const cacheKey = btoa(unescape(encodeURIComponent(prefixedMessage.slice(0, 200) + '_' + recentHistory.length + suffixeCle)));
    setCachedResponse(cacheKey, data.response, data.actions, data.suggestions);
  }

  return { response: data.response, actions: data.actions, suggestions: Array.isArray(data.suggestions) ? data.suggestions : undefined };
}

async function fetchRestaurantContext(): Promise<RestaurantContext> {
  const token = localStorage.getItem('token');
  const restaurantId = localStorage.getItem('activeRestaurantId');
  const headers: Record<string, string> = {
    Authorization: `Bearer ${token || ''}`,
    ...(restaurantId ? { 'X-Restaurant-Id': restaurantId } : {}),
  };

  const defaults: RestaurantContext = {
    lowStockCount: 0,
    lowMarginRecipes: 0,
    recentRecipeCount: 0,
    priceChanges: 0,
    totalRecipes: 0,
    totalIngredients: 0,
    totalSuppliers: 0,
    avgMargin: null,
  };

  try {
    const [ingredientsRes, recipesRes, suppliersRes, inventoryRes] = await Promise.allSettled([
      fetch('/api/ingredients', { headers }),
      fetch('/api/recipes', { headers }),
      fetch('/api/suppliers', { headers }),
      fetch('/api/inventory', { headers }),
    ]);

    let ingredients: any[] = [];
    let recipes: any[] = [];
    let suppliers: any[] = [];
    let inventory: any[] = [];

    if (ingredientsRes.status === 'fulfilled' && ingredientsRes.value.ok) {
      ingredients = await ingredientsRes.value.json();
    }
    if (recipesRes.status === 'fulfilled' && recipesRes.value.ok) {
      recipes = await recipesRes.value.json();
    }
    if (suppliersRes.status === 'fulfilled' && suppliersRes.value.ok) {
      suppliers = await suppliersRes.value.json();
    }
    if (inventoryRes.status === 'fulfilled' && inventoryRes.value.ok) {
      inventory = await inventoryRes.value.json();
    }

    // FIX 2026-09-25 : le stock vit dans l'inventaire, pas sur l'ingredient (qui n'a
    // ni currentStock ni minStock) : ce compteur valait toujours 0.
    const lowStock = (Array.isArray(inventory) ? inventory : []).filter((i: any) =>
      typeof i.currentStock === 'number' && typeof i.minStock === 'number' && i.currentStock <= i.minStock
    ).length;

    // FIX 2026-09-25 : la marge est dans r.margin.marginPercent (types/index.ts). La
    // lecture de r.marginPercent ne trouvait rien, et le repli affichait « Marge moy.
    // 75 % » a TOUS les comptes, recettes ou pas. Sans marge calculee : null, pas de badge.
    const margins = recipes
      .map((r: any) => r.margin?.marginPercent ?? r.marginPercent ?? 0)
      .filter((m: number) => m > 0);
    const avgMargin = margins.length > 0 ? margins.reduce((a: number, b: number) => a + b, 0) / margins.length : null;
    const lowMarginRecipes = margins.filter((m: number) => m < 60).length;

    const oneWeekAgo = new Date();
    oneWeekAgo.setDate(oneWeekAgo.getDate() - 7);
    const recentRecipes = recipes.filter((r: any) => {
      const created = new Date(r.createdAt || r.created_at || 0);
      return created > oneWeekAgo;
    }).length;

    return {
      lowStockCount: lowStock,
      lowMarginRecipes,
      recentRecipeCount: recentRecipes,
      priceChanges: 0,
      totalRecipes: recipes.length,
      totalIngredients: ingredients.length,
      totalSuppliers: Array.isArray(suppliers) ? suppliers.length : 0,
      avgMargin: avgMargin === null ? null : Math.round(avgMargin),
    };
  } catch {
    return defaults;
  }
}

// Web Speech API types
interface SpeechRecognitionEvent extends Event {
  results: SpeechRecognitionResultList;
}

interface SpeechRecognitionErrorEvent extends Event {
  error: string;
}

const SpeechRecognitionAPI =
  typeof window !== 'undefined'
    ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    : null;

// Streaming simulation helper
function simulateStreaming(
  fullText: string,
  onUpdate: (partial: string) => void,
  onComplete: () => void
) {
  // 19/12/2026 : affichage en ~0,8 s quelle que soit la longueur. L'ancien rythme
  // (2 à 5 caractères toutes les 10 à 30 ms) faisait attendre 5 s une réponse
  // déjà reçue : intenable pour un cuisinier en plein service.
  let index = 0;
  const pas = Math.max(6, Math.ceil(fullText.length / 40));
  const chunkSize = () => pas;
  const speed = () => 20;

  function step() {
    if (index >= fullText.length) {
      onComplete();
      return;
    }
    const next = Math.min(index + chunkSize(), fullText.length);
    index = next;
    onUpdate(fullText.slice(0, index));
    setTimeout(step, speed());
  }
  setTimeout(step, 100);
}

// ---- Component ----

export default function AIAssistant() {
  const { t } = useTranslation();
  const navigate = useNavigate();

  // Core state
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [isTyping, setIsTyping] = useState(false);
  const [isStreaming, setIsStreaming] = useState(false);
  const [aiUsage, setAiUsage] = useState<AIUsage | null>(null);
  const [quotaReached, setQuotaReached] = useState(false);
  const [pendingImage, setPendingImage] = useState<string | null>(null);

  // Feature state
  const [aiMode, setAiMode] = useState<AIMode>('gestionnaire');
  const [modeDropdownOpen, setModeDropdownOpen] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [conversations, setConversations] = useState<Conversation[]>(() => loadConversations());
  const [currentConversationId, setCurrentConversationId] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [restaurantContext, setRestaurantContext] = useState<RestaurantContext | null>(null);

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const modeDropdownRef = useRef<HTMLDivElement>(null);
  const streamingIdRef = useRef<string | null>(null);

  const isEmptyChat = messages.length === 0;

  // Fetch AI usage on mount
  const fetchUsage = useCallback(async () => {
    try {
      const token = localStorage.getItem('token');
      const restaurantId = localStorage.getItem('activeRestaurantId');
      const res = await fetch('/api/ai/usage', {
        headers: {
          Authorization: `Bearer ${token}`,
          ...(restaurantId ? { 'X-Restaurant-Id': restaurantId } : {}),
        },
      });
      if (res.ok) {
        const data: AIUsage = await res.json();
        setAiUsage(data);
        setQuotaReached(data.used >= data.limit);
      }
    } catch (_) {}
  }, []);

  useEffect(() => { fetchUsage(); }, [fetchUsage]);

  // Fetch restaurant context for badges & smart suggestions
  useEffect(() => {
    fetchRestaurantContext().then(setRestaurantContext);
  }, []);

  // Moment de la cuisine (mise en place / service / après service), recalculé chaque minute.
  const [moment, setMoment] = useState<MomentCuisine>(() => momentCuisine());
  useEffect(() => {
    const id = setInterval(() => setMoment(momentCuisine()), 60_000);
    return () => clearInterval(id);
  }, []);

  // Raccourcis adaptés au moment, alertes réelles du restaurant en tête.
  const raccourcis = useMemo(
    () => raccourcisDuMoment(moment, restaurantContext),
    [moment, restaurantContext],
  );

  // Close mode dropdown on outside click
  useEffect(() => {
    function handleClick(e: MouseEvent) {
      if (modeDropdownRef.current && !modeDropdownRef.current.contains(e.target as Node)) {
        setModeDropdownOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClick);
    return () => document.removeEventListener('mousedown', handleClick);
  }, []);

  // Save conversation whenever messages change (skip empty)
  useEffect(() => {
    if (messages.length === 0) return;
    const convId = currentConversationId || Date.now().toString();
    if (!currentConversationId) setCurrentConversationId(convId);

    const conv: Conversation = {
      id: convId,
      title: generateConversationTitle(messages),
      messages,
      createdAt: new Date().toISOString(),
      mode: aiMode,
    };

    setConversations(prev => {
      const others = prev.filter(c => c.id !== convId);
      const updated = [conv, ...others].slice(0, MAX_CONVERSATIONS);
      saveConversations(updated);
      return updated;
    });
  }, [messages, currentConversationId, aiMode]);

  // ── Voix (19/12/2026) ─────────────────────────────────────────────────────
  // Dictée continue : le texte s'affiche pendant qu'on parle, et part tout seul
  // après un court silence (plus de compte à rebours à annuler).
  // Mains libres : la réponse est lue à voix haute, puis le micro se rouvre —
  // le cuisinier enchaîne sans toucher l'écran.
  const SILENCE_AVANT_ENVOI_MS = 1300;
  const [isListening, setIsListening] = useState(false);
  const [speechSupported] = useState(() => !!SpeechRecognitionAPI);
  const [ttsSupported] = useState(() => typeof window !== 'undefined' && 'speechSynthesis' in window);
  const [autoSendCountdown, setAutoSendCountdown] = useState<number | null>(null);
  const [mainsLibres, setMainsLibres] = useState(() => {
    try { return localStorage.getItem('rm_ai_mains_libres') === '1'; } catch { return false; }
  });
  const [isSpeaking, setIsSpeaking] = useState(false);
  const mainsLibresRef = useRef(mainsLibres);
  const recognitionRef = useRef<any>(null);
  const autoSendTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const countdownIntervalRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const silenceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const texteDicteRef = useRef('');
  const dicteeEnvoyeeRef = useRef(false);
  const viaVoixRef = useRef(false);
  const startListeningRef = useRef<((prefixe?: string) => void) | null>(null);

  useEffect(() => {
    mainsLibresRef.current = mainsLibres;
    try { localStorage.setItem('rm_ai_mains_libres', mainsLibres ? '1' : '0'); } catch { /* stockage plein */ }
  }, [mainsLibres]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, isTyping, isStreaming]);

  const cancelAutoSend = useCallback(() => {
    if (autoSendTimerRef.current) {
      clearTimeout(autoSendTimerRef.current);
      autoSendTimerRef.current = null;
    }
    if (countdownIntervalRef.current) {
      clearInterval(countdownIntervalRef.current);
      countdownIntervalRef.current = null;
    }
    if (silenceTimerRef.current) {
      clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    setAutoSendCountdown(null);
  }, []);

  const stopSpeaking = useCallback(() => {
    try { window.speechSynthesis?.cancel(); } catch { /* rien */ }
    setIsSpeaking(false);
  }, []);

  useEffect(() => {
    return () => {
      if (recognitionRef.current) {
        try { recognitionRef.current.stop(); } catch (_) {}
      }
      cancelAutoSend();
      try { window.speechSynthesis?.cancel(); } catch { /* rien */ }
    };
  }, [cancelAutoSend]);

  // Lit un texte à voix haute (voix française si le navigateur en a une).
  const speak = useCallback((markdown: string, ensuite?: () => void) => {
    if (!ttsSupported) { ensuite?.(); return; }
    const synth = window.speechSynthesis;
    synth.cancel();
    const texte = texteParle(markdown);
    if (!texte) { ensuite?.(); return; }
    const u = new SpeechSynthesisUtterance(texte);
    u.lang = 'fr-FR';
    const voix = synth.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('fr'));
    const preferee = voix.find((v) => /google|natural|neural|amelie|thomas|audrey/i.test(v.name)) || voix[0];
    if (preferee) u.voice = preferee;
    u.rate = 1.08;
    u.onend = () => { setIsSpeaking(false); ensuite?.(); };
    u.onerror = () => setIsSpeaking(false);
    setIsSpeaking(true);
    synth.speak(u);
  }, [ttsSupported]);

  const handleSendRef = useRef<((text?: string) => void) | null>(null);

  function envoyerDictee() {
    if (dicteeEnvoyeeRef.current) return;
    const texte = texteDicteRef.current.trim();
    if (texte.length < 2) return;
    dicteeEnvoyeeRef.current = true;
    viaVoixRef.current = true;
    handleSendRef.current?.(texte);
  }

  function stopListening() {
    if (silenceTimerRef.current) { clearTimeout(silenceTimerRef.current); silenceTimerRef.current = null; }
    if (recognitionRef.current) {
      try { recognitionRef.current.stop(); } catch (_) {}
    }
    setIsListening(false);
  }

  // prefixe : début de phrase déjà posé par un raccourci « à compléter ».
  function startListening(prefixe = '') {
    if (!SpeechRecognitionAPI || recognitionRef.current) return;
    cancelAutoSend();
    stopSpeaking();

    const recognition = new SpeechRecognitionAPI();
    recognition.lang = 'fr-FR';
    recognition.continuous = true;
    recognition.interimResults = true;
    texteDicteRef.current = '';
    dicteeEnvoyeeRef.current = false;
    let definitif = prefixe;

    recognition.onresult = (event: any) => {
      let provisoire = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const r = event.results[i];
        if (r.isFinal) definitif += r[0].transcript + ' ';
        else provisoire += r[0].transcript;
      }
      texteDicteRef.current = (definitif + provisoire).replace(/\s+/g, ' ').trim();
      setInput(texteDicteRef.current);
      // Chaque mot repousse l'envoi : on part après un vrai silence.
      if (silenceTimerRef.current) clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = setTimeout(() => {
        silenceTimerRef.current = null;
        try { recognition.stop(); } catch (_) {}
        envoyerDictee();
      }, SILENCE_AVANT_ENVOI_MS);
    };

    recognition.onend = () => {
      setIsListening(false);
      recognitionRef.current = null;
      // Le navigateur coupe parfois tout seul (mobile) : on envoie ce qui a été dit.
      if (silenceTimerRef.current) { clearTimeout(silenceTimerRef.current); silenceTimerRef.current = null; }
      envoyerDictee();
    };

    recognition.onerror = (event: SpeechRecognitionErrorEvent) => {
      if (event.error !== 'no-speech' && event.error !== 'aborted') {
        console.error('Speech recognition error:', event.error);
      }
      setIsListening(false);
      recognitionRef.current = null;
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
      setIsListening(true);
      trackEvent('voice_command');
    } catch {
      recognitionRef.current = null;
    }
  }
  startListeningRef.current = startListening;

  function toggleVoice() {
    if (isListening) {
      // Arrêt manuel : on envoie ce qui a déjà été dit.
      stopListening();
      return;
    }
    startListening(input.trim() ? input.trimEnd() + ' ' : '');
  }

  // Remplit le champ et place le curseur à la fin : le cuisinier complète.
  function completer(phrase: string) {
    cancelAutoSend();
    setInput(phrase);
    requestAnimationFrame(() => {
      const el = inputRef.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(phrase.length, phrase.length);
    });
    // En mains libres, on ouvre directement le micro pour finir la phrase à la voix.
    if (mainsLibresRef.current && speechSupported) {
      setTimeout(() => startListeningRef.current?.(phrase), 50);
    }
  }

  function lancerRaccourci(r: { phrase: string; mode: Raccourci['mode'] }) {
    if (r.mode === 'completer') completer(r.phrase);
    else handleSend(r.phrase);
  }

  function handlePhotoCapture() {
    const fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.capture = 'environment';
    fileInput.onchange = async (e) => {
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = reader.result as string;
        setPendingImage(dataUrl);
        setInput('Identifie cet ingredient et propose de l\'ajouter a mon inventaire');
      };
      reader.readAsDataURL(file);
    };
    fileInput.click();
  }

  async function handleSend(text?: string) {
    const messageText = (text || input).trim();
    if (!messageText || isTyping || isStreaming) return;
    // Question dictée : en mains libres, la réponse sera lue puis le micro se rouvrira.
    const viaVoix = viaVoixRef.current;
    viaVoixRef.current = false;
    const lireReponse = viaVoix && mainsLibresRef.current;
    stopSpeaking();

    const currentImage = pendingImage;
    const userMessage: Message = {
      id: Date.now().toString(),
      role: 'user',
      content: messageText,
      timestamp: new Date(),
      image: currentImage || undefined,
    };

    setMessages((prev) => [...prev, userMessage]);
    setInput('');
    setPendingImage(null);
    setIsTyping(true);
    trackEvent(currentImage ? 'ai_photo_sent' : 'ai_chat_sent');

    try {
      const imageBase64 = currentImage ? currentImage.split(',')[1] : undefined;
      const { response, actions, suggestions } = await getAIResponse(
        messageText, messages, imageBase64, aiMode,
        { moment, vocal: lireReponse },
      );

      // Start streaming simulation
      setIsTyping(false);
      setIsStreaming(true);

      const streamMsgId = (Date.now() + 1).toString();
      streamingIdRef.current = streamMsgId;

      // Add empty message for streaming
      const streamingMessage: Message = {
        id: streamMsgId,
        role: 'assistant',
        content: '',
        timestamp: new Date(),
        actions: actions && actions.length > 0 ? actions : undefined,
        suggestions: suggestions && suggestions.length > 0 ? suggestions : undefined,
        feedback: null,
        isStreaming: true,
      };
      setMessages((prev) => [...prev, streamingMessage]);

      // Simulate streaming
      simulateStreaming(
        response,
        (partial) => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === streamMsgId ? { ...m, content: partial } : m
            )
          );
        },
        () => {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === streamMsgId ? { ...m, content: response, isStreaming: false } : m
            )
          );
          setIsStreaming(false);
          streamingIdRef.current = null;
          fetchUsage();
          if (lireReponse) {
            // Lecture, puis on rouvre le micro pour la question suivante.
            speak(response, () => {
              if (mainsLibresRef.current) startListeningRef.current?.();
            });
          }
        }
      );
    } catch (err: any) {
      const rawMsg = err?.message || '';
      let errMsg: string;
      if (rawMsg.includes('Quota') || rawMsg.includes('429')) {
        setQuotaReached(true);
        errMsg = '**Quota mensuel atteint.** Vous avez utilisé vos 500 requêtes IA de ce mois. Le quota se renouvelle le 1er du mois ; écrivez à contact@restaumargin.fr si vous avez besoin de plus.';
      } else if (rawMsg.includes('503') || rawMsg.includes('indisponible')) {
        errMsg = '**Service IA temporairement indisponible.** Le serveur est en maintenance ou surcharge. Reessayez dans quelques minutes.';
      } else if (rawMsg.includes('401') || rawMsg.includes('Session')) {
        errMsg = '**Session expiree.** Veuillez vous reconnecter pour continuer a utiliser l\'assistant IA.';
      } else if (rawMsg.includes('fetch') || rawMsg.includes('NetworkError') || rawMsg.includes('Failed')) {
        errMsg = '**Erreur de connexion.** Verifiez votre connexion internet et reessayez.';
      } else if (rawMsg) {
        errMsg = `**Erreur :** ${rawMsg}`;
      } else {
        errMsg = "**Une erreur inattendue s'est produite.** Veuillez reessayer. Si le probleme persiste, contactez le support.";
      }
      const errorMessage: Message = {
        id: (Date.now() + 1).toString(),
        role: 'assistant',
        content: errMsg,
        timestamp: new Date(),
      };
      setMessages((prev) => [...prev, errorMessage]);
      setIsTyping(false);
      setIsStreaming(false);
    }
  }

  handleSendRef.current = handleSend;

  function handleKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      handleSend();
    }
  }

  function handleNewConversation() {
    setCurrentConversationId(null);
    setMessages([]);
    setShowHistory(false);
    trackEvent('ai_new_conversation');
    setTimeout(() => inputRef.current?.focus(), 100);
  }

  function handleLoadConversation(conv: Conversation) {
    setCurrentConversationId(conv.id);
    setMessages(conv.messages);
    setAiMode(conv.mode);
    setShowHistory(false);
    trackEvent('ai_load_conversation');
  }

  function handleDeleteConversation(convId: string, e: React.MouseEvent) {
    e.stopPropagation();
    if (!window.confirm('Supprimer cette conversation ?')) return;
    setConversations(prev => {
      const updated = prev.filter(c => c.id !== convId);
      saveConversations(updated);
      return updated;
    });
    if (currentConversationId === convId) {
      handleNewConversation();
    }
  }

  function handleCopyMessage(content: string, messageId: string) {
    navigator.clipboard.writeText(content).then(() => {
      setCopiedMessageId(messageId);
      setTimeout(() => setCopiedMessageId(null), 2000);
      trackEvent('ai_copy_message');
    });
  }

  function handleShareMessage(content: string) {
    const formatted = `--- RestauMargin IA ---\n\n${content}\n\n--- restaumargin.com ---`;
    navigator.clipboard.writeText(formatted).then(() => {
      trackEvent('ai_share_message');
    });
  }

  function handleFeedback(messageId: string, feedback: 'up' | 'down') {
    setMessages(prev => prev.map(m =>
      m.id === messageId ? { ...m, feedback: m.feedback === feedback ? null : feedback } : m
    ));
    saveFeedback(messageId, feedback);
    trackEvent('ai_feedback', { feedback });
  }

  function handleExportConversation() {
    const text = messages.map(m =>
      `[${m.role === 'user' ? 'Vous' : 'IA'}] ${m.timestamp.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}\n${m.content}\n`
    ).join('\n---\n\n');
    const blob = new Blob([text], { type: 'text/plain' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `conversation-ia-${new Date().toISOString().slice(0, 10)}.txt`;
    a.click();
    URL.revokeObjectURL(url);
    trackEvent('ai_export_conversation');
  }

  // ---- Rendering helpers ----

  function renderActions(actions: ActionResult[]) {
    return (
      <div className="mt-3 space-y-2">
        {actions.map((action, i) => {
          const route = getActionRoute(action);
          return (
            <div
              key={i}
              className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border ${
                action.success
                  ? 'bg-emerald-500/10 border-emerald-500/30'
                  : 'bg-red-500/10 border-red-500/30'
              }`}
            >
              {action.success ? (
                <CheckCircle2 className="w-5 h-5 text-emerald-500 flex-shrink-0" />
              ) : (
                <XCircle className="w-5 h-5 text-red-500 flex-shrink-0" />
              )}
              <div className="flex-1 min-w-0">
                <p className={`text-sm font-medium ${action.success ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
                  {getActionLabel(action.type)}
                </p>
                <p className="text-xs text-[#6B7280] dark:text-mono-700 truncate">{action.message}</p>
              </div>
              {action.success && route && (
                <button
                  onClick={() => navigate(route)}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs bg-black/5 dark:bg-white/10 hover:bg-black/10 dark:hover:bg-white/20 text-black dark:text-white rounded-lg transition-colors flex-shrink-0"
                >
                  <ExternalLink className="w-3 h-3" />
                  Voir
                </button>
              )}
            </div>
          );
        })}
      </div>
    );
  }

  // Quick action buttons after AI response
  function renderQuickActions(msg: Message) {
    if (msg.role !== 'assistant' || msg.isStreaming) return null;
    const hasActions = msg.actions && msg.actions.length > 0;

    const suggestions = msg.suggestions || [];
    const ouvrir = hasActions && msg.actions?.some(a => a.success) ? msg.actions?.find(a => a.success) : undefined;
    const routeOuvrir = ouvrir ? getActionRoute(ouvrir) : null;
    if (suggestions.length === 0 && !routeOuvrir) return null;

    // Boutons de relance proposés par l'IA : grands, au doigt, un geste = une action.
    return (
      <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2" aria-label="Suites proposées">
        {routeOuvrir && (
          <button
            onClick={() => navigate(routeOuvrir)}
            className="flex items-center gap-2.5 min-h-[48px] px-4 py-2.5 text-left text-sm font-semibold bg-teal-600 hover:bg-teal-500 text-white rounded-xl transition-colors"
          >
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span className="min-w-0">Ouvrir ce qui vient d'être créé</span>
          </button>
        )}
        {suggestions.map((s) => {
          const lu = lireSuggestion(s);
          const aCompleter = lu.mode === 'completer';
          return (
            <button
              key={s}
              onClick={() => lancerRaccourci(lu)}
              disabled={isTyping || isStreaming || quotaReached}
              className="group flex items-center gap-2.5 min-h-[48px] px-4 py-2.5 text-left text-sm font-medium bg-white dark:bg-[#0A0A0A] border border-[#E5E7EB] dark:border-[#262626] hover:border-[#111111] dark:hover:border-white text-[#111111] dark:text-white rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            >
              {aCompleter
                ? <MessageSquare className="w-4 h-4 shrink-0 text-[#737373] dark:text-[#A3A3A3]" />
                : <ArrowRight className="w-4 h-4 shrink-0 text-teal-600 dark:text-teal-400 transition-transform group-hover:translate-x-0.5" />}
              <span className="min-w-0 break-words">{s.replace(/\s*(…|\.\.\.)\s*$/, '…')}</span>
            </button>
          );
        })}
      </div>
    );
  }

  const currentModeInfo = AI_MODES.find(m => m.key === aiMode)!;
  const CurrentModeIcon = currentModeInfo.icon;

  // ---- RENDER ----

  return (
    <div className="flex flex-col h-[calc(100dvh-13.25rem)] lg:h-[calc(100vh-6rem)] max-w-4xl mx-auto -mx-1 sm:mx-auto">
      {/* ===== HEADER BAR ===== */}
      <div className="flex items-center gap-2 sm:gap-3 mb-2 sm:mb-3 px-1">
        <div className="hidden sm:block p-2 rounded-xl bg-black dark:bg-white">
          <Sparkles className="w-5 h-5 text-white dark:text-black" />
        </div>
        <div className="flex-1 min-w-0">
          <h1 className="text-lg sm:text-xl font-bold font-satoshi text-mono-100 dark:text-white tracking-tight">Assistant IA</h1>
          <p className="hidden sm:block text-xs font-general-sans text-mono-500 dark:text-mono-700">Votre copilote restaurant intelligent</p>
        </div>

        {/* Mode selector */}
        <div className="relative" ref={modeDropdownRef}>
          <button
            onClick={() => setModeDropdownOpen(!modeDropdownOpen)}
            className="flex items-center gap-2 px-3 py-2 rounded-xl bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 hover:border-black/30 dark:hover:border-white/30 transition-colors"
          >
            <CurrentModeIcon className="w-4 h-4 text-black dark:text-white" />
            <span className="text-xs font-medium text-black dark:text-white hidden sm:inline">{currentModeInfo.label}</span>
            <ChevronDown className={`w-3.5 h-3.5 text-[#6B7280] transition-transform ${modeDropdownOpen ? 'rotate-180' : ''}`} />
          </button>

          {modeDropdownOpen && (
            <div className="absolute right-0 top-full mt-2 w-60 bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-2xl shadow-2xl z-50 overflow-hidden">
              {AI_MODES.map(mode => {
                const Icon = mode.icon;
                const isActive = aiMode === mode.key;
                return (
                  <button
                    key={mode.key}
                    onClick={() => { setAiMode(mode.key); setModeDropdownOpen(false); trackEvent('ai_mode_change', { mode: mode.key }); }}
                    className={`w-full flex items-center gap-3 px-4 py-3 text-left transition-colors ${
                      isActive
                        ? 'bg-black dark:bg-white text-white dark:text-black'
                        : 'hover:bg-mono-975 dark:hover:bg-mono-100 text-black dark:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4 flex-shrink-0" />
                    <div>
                      <p className="text-sm font-medium">{mode.label}</p>
                      <p className={`text-[11px] ${isActive ? 'text-white/60 dark:text-black/60' : 'text-[#6B7280]'}`}>{mode.description}</p>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        {/* History */}
        <button
          onClick={() => setShowHistory(!showHistory)}
          className={`p-2 rounded-xl border transition-colors ${
            showHistory
              ? 'bg-black dark:bg-white border-black dark:border-white text-white dark:text-black'
              : 'bg-white dark:bg-mono-50 border-mono-900 dark:border-mono-200 hover:border-black/30 dark:hover:border-white/30 text-[#6B7280]'
          }`}
          title="Historique"
        >
          <History className="w-4 h-4" />
        </button>

        {/* New conversation */}
        <button
          onClick={handleNewConversation}
          className="p-2 rounded-xl bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 hover:border-black/30 dark:hover:border-white/30 text-[#6B7280] transition-colors"
          title="Nouvelle conversation"
        >
          <Plus className="w-4 h-4" />
        </button>
      </div>

      {/* ===== CONTEXT BADGES ===== */}
      {restaurantContext && (
        <div className="hidden sm:flex flex-wrap gap-2 mb-3 px-1">
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-full">
            <Database className="w-3 h-3 text-emerald-500" />
            <span className="text-[11px] font-medium text-black dark:text-white">{restaurantContext.totalRecipes} recettes</span>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-full">
            <Package className="w-3 h-3 text-blue-500" />
            <span className="text-[11px] font-medium text-black dark:text-white">{restaurantContext.totalIngredients} ingredients</span>
          </div>
          <div className="flex items-center gap-1.5 px-2.5 py-1 bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-full">
            <ShoppingCart className="w-3 h-3 text-purple-500" />
            <span className="text-[11px] font-medium text-black dark:text-white">{restaurantContext.totalSuppliers} fournisseurs</span>
          </div>
          {restaurantContext.avgMargin !== null && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-full">
              <Ratio className="w-3 h-3 text-amber-500" />
              <span className="text-[11px] font-medium text-black dark:text-white">Marge moy. {restaurantContext.avgMargin}%</span>
            </div>
          )}
          {restaurantContext.lowStockCount > 0 && (
            <div className="flex items-center gap-1.5 px-2.5 py-1 bg-red-500/10 border border-red-500/20 rounded-full">
              <AlertTriangle className="w-3 h-3 text-red-500" />
              <span className="text-[11px] font-medium text-red-600 dark:text-red-400">{restaurantContext.lowStockCount} alertes stock</span>
            </div>
          )}
        </div>
      )}

      {/* ===== QUOTA BAR (compact) ===== */}
      {aiUsage && (
        <div className={`mb-3 px-1 ${aiUsage.percentage > 80 || quotaReached ? '' : 'hidden sm:block'}`}>
          <div className="flex items-center gap-3">
            <div className="flex-1 h-1.5 bg-mono-975 dark:bg-mono-100 rounded-full overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-700 ${
                  aiUsage.percentage > 80 ? 'bg-red-500' : aiUsage.percentage > 50 ? 'bg-amber-500' : 'bg-black dark:bg-white'
                }`}
                style={{ width: `${Math.min(aiUsage.percentage, 100)}%` }}
              />
            </div>
            <span className="text-[10px] text-[#6B7280] whitespace-nowrap">{aiUsage.used}/{aiUsage.limit} requetes</span>
          </div>
          {quotaReached && (
            <p className="text-[11px] text-red-500 mt-1 font-medium">Quota mensuel atteint. Il se renouvelle le 1er du mois.</p>
          )}
        </div>
      )}

      {/* ===== HISTORY PANEL (overlay-style) ===== */}
      {showHistory && (
        <div className="mb-3 bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-2xl overflow-hidden max-h-72 shadow-lg">
          <div className="flex items-center justify-between px-4 py-3 border-b border-mono-900 dark:border-mono-200 sticky top-0 bg-white dark:bg-mono-50 z-10">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-black dark:text-white" />
              <p className="text-sm font-semibold text-black dark:text-white">Historique</p>
              <span className="text-[10px] text-[#6B7280] bg-mono-975 dark:bg-mono-100 px-2 py-0.5 rounded-full">{conversations.length}</span>
            </div>
            <button
              onClick={() => setShowHistory(false)}
              className="p-1 rounded-lg hover:bg-mono-975 dark:hover:bg-mono-100 text-[#6B7280] transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="overflow-y-auto max-h-56">
            {conversations.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <MessageSquare className="w-8 h-8 text-mono-900 dark:text-mono-200 mx-auto mb-2" />
                <p className="text-sm text-[#6B7280]">Aucune conversation sauvegardee</p>
              </div>
            ) : (
              conversations.map(conv => (
                <button
                  key={conv.id}
                  onClick={() => handleLoadConversation(conv)}
                  className={`w-full flex items-center gap-3 px-4 py-3 text-left hover:bg-mono-975 dark:hover:bg-mono-100 transition-colors border-b border-mono-900/50 dark:border-mono-200/50 last:border-b-0 group ${
                    conv.id === currentConversationId ? 'bg-mono-975 dark:bg-mono-100' : ''
                  }`}
                >
                  <MessageSquare className="w-4 h-4 text-[#6B7280] flex-shrink-0" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm text-black dark:text-white truncate font-medium">{conv.title}</p>
                    <p className="text-[11px] text-[#6B7280]">
                      {new Date(conv.createdAt).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                      {' '} -- {conv.messages.length} msg -- {conv.mode}
                    </p>
                  </div>
                  <button
                    onClick={(e) => handleDeleteConversation(conv.id, e)}
                    className="p-1.5 rounded-lg hover:bg-red-500/10 text-[#6B7280] hover:text-red-500 transition-colors flex-shrink-0 opacity-0 group-hover:opacity-100"
                    title="Supprimer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </button>
              ))
            )}
          </div>
        </div>
      )}

      {/* ===== MAIN CHAT AREA ===== */}
      <div className="flex-1 flex flex-col bg-white dark:bg-mono-50 border border-mono-900 dark:border-mono-200 rounded-2xl overflow-hidden min-h-0">
        <div className="flex-1 overflow-y-auto p-3 sm:p-4">
          {/* EMPTY STATE: Prompt Cards Grid */}
          {isEmptyChat && !isTyping ? (
            <div className="flex flex-col h-full max-w-3xl mx-auto w-full">
              {/* Le moment de la cuisine décide des boutons : on le dit clairement. */}
              <div className="flex items-center gap-3 mb-4 pt-1">
                <div className="w-11 h-11 rounded-2xl bg-[#111111] dark:bg-white flex items-center justify-center shrink-0">
                  <ChefHat className="w-5 h-5 text-white dark:text-[#111111]" />
                </div>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold uppercase tracking-wider text-teal-700 dark:text-teal-400">
                    {LIBELLE_MOMENT[moment]} · {new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                  </p>
                  <h2 className="text-lg sm:text-xl font-bold font-satoshi text-[#111111] dark:text-white leading-tight">
                    {moment === 'service' ? 'Une question rapide ? Touchez ou parlez.' : 'Que voulez-vous faire ?'}
                  </h2>
                </div>
              </div>

              {/* Raccourcis du moment : grands boutons, un geste = une action. */}
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-2.5">
                {raccourcis.map((r) => {
                  const Icon = ICONES_RACCOURCI[r.icone];
                  const alerte = r.icone === 'alerte';
                  return (
                    <button
                      key={r.libelle}
                      onClick={() => lancerRaccourci(r)}
                      disabled={quotaReached}
                      className={`group flex flex-col items-start gap-2 min-h-[84px] p-3.5 text-left rounded-2xl border transition-all disabled:opacity-50 disabled:cursor-not-allowed active:scale-[0.98] ${
                        alerte
                          ? 'bg-amber-50 dark:bg-amber-500/10 border-amber-300/70 dark:border-amber-500/30 hover:border-amber-500'
                          : 'bg-white dark:bg-[#0A0A0A] border-[#E5E7EB] dark:border-[#1A1A1A] hover:border-[#111111] dark:hover:border-white'
                      }`}
                    >
                      <Icon className={`w-5 h-5 ${alerte ? 'text-amber-600 dark:text-amber-400' : 'text-teal-600 dark:text-teal-400'}`} />
                      <span className="text-[14px] font-semibold leading-snug text-[#111111] dark:text-white">{r.libelle}</span>
                      {r.mode === 'completer' && (
                        <span className="text-[11px] text-[#737373] dark:text-[#A3A3A3] -mt-1">à compléter</span>
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Le grand micro : en cuisine, parler est plus rapide que taper. */}
              {speechSupported && (
                <button
                  onClick={toggleVoice}
                  disabled={quotaReached}
                  className={`mt-4 flex items-center justify-center gap-3 min-h-[56px] rounded-2xl text-[15px] font-semibold transition-colors disabled:opacity-50 ${
                    isListening
                      ? 'bg-red-500 hover:bg-red-600 text-white'
                      : 'bg-[#111111] dark:bg-white hover:bg-[#333333] dark:hover:bg-[#E5E5E5] text-white dark:text-[#111111]'
                  }`}
                >
                  {isListening ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
                  {isListening ? 'J’écoute… touchez pour envoyer' : 'Parler à l’assistant'}
                </button>
              )}

              {/* Analyses de fond : repliées pour ne pas encombrer le service. */}
              <details className="mt-5 group/det">
                <summary className="cursor-pointer list-none flex items-center gap-2 text-sm font-semibold text-[#737373] dark:text-[#A3A3A3] hover:text-[#111111] dark:hover:text-white">
                  <ChevronRight className="w-4 h-4 transition-transform group-open/det:rotate-90" />
                  Analyses approfondies
                </summary>
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {PROMPT_CARDS.map((card) => {
                    const Icon = card.icon;
                    return (
                      <button
                        key={card.title}
                        onClick={() => handleSend(card.prompt)}
                        disabled={quotaReached}
                        className="flex items-start gap-3 p-3 text-left rounded-xl border border-[#E5E7EB] dark:border-[#1A1A1A] hover:border-[#111111] dark:hover:border-white bg-white dark:bg-[#0A0A0A] transition-colors disabled:opacity-50"
                      >
                        <Icon className="w-4 h-4 mt-0.5 shrink-0 text-[#737373] dark:text-[#A3A3A3]" />
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-[#111111] dark:text-white">{card.title}</span>
                          <span className="block text-xs text-[#737373] dark:text-[#A3A3A3] leading-relaxed">{card.description}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </details>
            </div>
          ) : (
            /* MESSAGES LIST */
            <div className="space-y-5">
              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex gap-3 ${msg.role === 'user' ? 'flex-row-reverse' : 'flex-row'}`}
                >
                  {/* Avatar */}
                  <div
                    className={`hidden sm:flex flex-shrink-0 w-8 h-8 rounded-full items-center justify-center mt-0.5 ${
                      msg.role === 'user'
                        ? 'bg-black dark:bg-white'
                        : 'bg-emerald-500'
                    }`}
                  >
                    {msg.role === 'user' ? (
                      <User className="w-4 h-4 text-white dark:text-black" />
                    ) : (
                      <Bot className="w-4 h-4 text-white" />
                    )}
                  </div>

                  {/* Message content */}
                  <div className={`min-w-0 ${msg.role === 'user' ? 'max-w-[85%] sm:max-w-[80%]' : 'w-full sm:max-w-[85%] flex-1'}`}>
                    <div
                      className={`rounded-2xl ${
                        msg.role === 'user'
                          ? 'px-4 py-2.5 text-[15px] leading-relaxed bg-[#111111] dark:bg-white text-white dark:text-[#111111] rounded-tr-md'
                          : 'px-4 py-3.5 sm:px-5 sm:py-4 text-[15px] leading-7 bg-white dark:bg-[#0A0A0A] text-[#111111] dark:text-[#E5E5E5] border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-tl-md shadow-[0_1px_2px_rgba(0,0,0,0.04)]'
                      }`}
                    >
                      {msg.image && (
                        <img
                          src={msg.image}
                          alt="Photo envoyee"
                          className="w-40 h-40 object-cover rounded-xl mb-2 border border-white/20"
                        />
                      )}
                      <RichText content={msg.content} />
                      {msg.isStreaming && (
                        <span className="inline-block w-2 h-4 bg-emerald-500 rounded-sm ml-0.5 animate-pulse" />
                      )}
                      {msg.actions && msg.actions.length > 0 && !msg.isStreaming && renderActions(msg.actions)}
                    </div>

                    {/* Timestamp */}
                    <div className={`text-[10px] mt-1 px-1 ${msg.role === 'user' ? 'text-right text-[#6B7280]' : 'text-[#6B7280]'}`}>
                      {msg.timestamp.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}
                    </div>

                    {/* Assistant toolbar: copy, share, feedback, quick actions */}
                    {msg.role === 'assistant' && !msg.isStreaming && (
                      <>
                        <div className="flex items-center gap-1 mt-1 ml-1">
                          <button
                            onClick={() => handleCopyMessage(msg.content, msg.id)}
                            className="p-1.5 rounded-lg hover:bg-mono-975 dark:hover:bg-mono-200 text-[#9CA3AF] hover:text-black dark:hover:text-white transition-colors"
                            title="Copier"
                          >
                            {copiedMessageId === msg.id ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                          </button>
                          <button
                            onClick={() => handleShareMessage(msg.content)}
                            className="p-1.5 rounded-lg hover:bg-mono-975 dark:hover:bg-mono-200 text-[#9CA3AF] hover:text-black dark:hover:text-white transition-colors"
                            title="Partager"
                          >
                            <Share2 className="w-3.5 h-3.5" />
                          </button>
                          {ttsSupported && (
                            <button
                              onClick={() => (isSpeaking ? stopSpeaking() : speak(msg.content))}
                              className="p-1.5 rounded-lg hover:bg-mono-975 dark:hover:bg-mono-200 text-[#9CA3AF] hover:text-black dark:hover:text-white transition-colors"
                              title={isSpeaking ? 'Arrêter la lecture' : 'Lire à voix haute'}
                              aria-label={isSpeaking ? 'Arrêter la lecture' : 'Lire à voix haute'}
                            >
                              {isSpeaking ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                            </button>
                          )}
                          <button
                            onClick={() => handleExportConversation()}
                            className="p-1.5 rounded-lg hover:bg-mono-975 dark:hover:bg-mono-200 text-[#9CA3AF] hover:text-black dark:hover:text-white transition-colors"
                            title="Exporter la conversation"
                            aria-label="Exporter la conversation"
                          >
                            <FileDown className="w-3.5 h-3.5" />
                          </button>
                          <div className="w-px h-3 bg-mono-900 dark:bg-mono-200 mx-0.5" />
                          <button
                            onClick={() => handleFeedback(msg.id, 'up')}
                            className={`p-1.5 rounded-lg transition-colors ${
                              msg.feedback === 'up'
                                ? 'bg-emerald-500/10 text-emerald-500'
                                : 'hover:bg-mono-975 dark:hover:bg-mono-200 text-[#9CA3AF] hover:text-black dark:hover:text-white'
                            }`}
                            title="Bonne reponse"
                          >
                            <ThumbsUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => handleFeedback(msg.id, 'down')}
                            className={`p-1.5 rounded-lg transition-colors ${
                              msg.feedback === 'down'
                                ? 'bg-red-500/10 text-red-500'
                                : 'hover:bg-mono-975 dark:hover:bg-mono-200 text-[#9CA3AF] hover:text-black dark:hover:text-white'
                            }`}
                            title="Mauvaise reponse"
                          >
                            <ThumbsDown className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        {/* Quick Action Buttons */}
                        {msg.id === messages[messages.length - 1]?.id && renderQuickActions(msg)}
                      </>
                    )}
                  </div>
                </div>
              ))}

              {/* Typing indicator */}
              {isTyping && (
                <div className="flex gap-3">
                  <div className="flex-shrink-0 w-8 h-8 rounded-full flex items-center justify-center bg-emerald-500 mt-0.5">
                    <Bot className="w-4 h-4 text-white" />
                  </div>
                  <div className="bg-mono-1000 dark:bg-mono-100 border-l-2 border-l-emerald-500 rounded-2xl rounded-tl-md px-4 py-3">
                    <div className="flex items-center gap-3">
                      <div className="flex gap-1 items-center">
                        <span className="w-2 h-2 bg-emerald-500 rounded-full animate-bounce [animation-delay:0ms]" />
                        <span className="w-2 h-2 bg-emerald-500 rounded-full animate-bounce [animation-delay:150ms]" />
                        <span className="w-2 h-2 bg-emerald-500 rounded-full animate-bounce [animation-delay:300ms]" />
                      </div>
                      <span className="text-xs text-[#6B7280]">Analyse en cours...</span>
                    </div>
                  </div>
                </div>
              )}

              <div ref={messagesEndRef} />
            </div>
          )}
        </div>

        {/* ===== QUICK SUGGESTIONS BAR (only when there are messages) ===== */}
        {!isEmptyChat && (
          <div className="px-4 pb-2">
            <div className="flex gap-2 overflow-x-auto pb-1 scrollbar-hide">
              {raccourcis.map((r) => {
                const Icon = ICONES_RACCOURCI[r.icone];
                return (
                  <button
                    key={r.libelle}
                    onClick={() => lancerRaccourci(r)}
                    disabled={isTyping || isStreaming || quotaReached}
                    className="flex items-center gap-2 h-10 px-3.5 text-[13px] border border-[#E5E7EB] dark:border-[#262626] bg-white dark:bg-[#0A0A0A] hover:border-[#111111] dark:hover:border-white text-[#111111] dark:text-white rounded-full transition-colors whitespace-nowrap flex-shrink-0 disabled:opacity-50 disabled:cursor-not-allowed font-medium"
                  >
                    <Icon className={`w-4 h-4 ${r.icone === 'alerte' ? 'text-amber-600 dark:text-amber-400' : 'text-teal-600 dark:text-teal-400'}`} />
                    {r.libelle}
                  </button>
                );
              })}
            </div>
          </div>
        )}

        {/* ===== INPUT BAR ===== */}
        <div className="border-t border-mono-900 dark:border-mono-200 p-3">
          {/* Pending image preview */}
          {pendingImage && (
            <div className="flex items-center gap-3 mb-2 py-2 px-3 bg-mono-1000 dark:bg-mono-100 border border-mono-900 dark:border-mono-200 rounded-xl">
              <img src={pendingImage} alt="Apercu" className="w-12 h-12 object-cover rounded-lg border border-mono-900 dark:border-mono-200" loading="lazy" />
              <span className="text-sm text-[#6B7280] flex-1">Photo prete a envoyer</span>
              <button
                onClick={() => setPendingImage(null)}
                className="p-1 rounded-lg hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
              >
                <X className="w-4 h-4 text-[#6B7280]" />
              </button>
            </div>
          )}

          {/* Écoute en direct : le texte dicté s'affiche, l'envoi part après un silence. */}
          {isListening && (
            <div className="flex items-center gap-3 mb-2 py-2.5 px-3.5 bg-red-500/5 border border-red-500/25 rounded-xl" role="status">
              <span className="relative flex h-3 w-3 shrink-0">
                <span className="absolute inline-flex h-full w-full rounded-full bg-red-500 opacity-60 animate-ping" />
                <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
              </span>
              <span className="text-sm font-medium text-red-600 dark:text-red-400 shrink-0">J’écoute</span>
              <span className="text-xs text-[#737373] dark:text-[#A3A3A3] truncate">envoi automatique dès que vous vous arrêtez de parler</span>
            </div>
          )}

          {/* Lecture à voix haute en cours */}
          {isSpeaking && !isListening && (
            <div className="flex items-center gap-3 mb-2 py-2 px-3.5 bg-teal-500/5 border border-teal-500/25 rounded-xl" role="status">
              <Volume2 className="w-4 h-4 text-teal-600 dark:text-teal-400 shrink-0" />
              <span className="text-sm text-[#111111] dark:text-white flex-1">Lecture de la réponse…</span>
              <button
                onClick={stopSpeaking}
                className="h-9 px-3 text-sm font-medium rounded-lg border border-[#E5E7EB] dark:border-[#262626] hover:border-[#111111] dark:hover:border-white text-[#111111] dark:text-white transition-colors"
              >
                Arrêter
              </button>
            </div>
          )}

          {/* Mode mains libres : la réponse est lue puis le micro se rouvre. */}
          {speechSupported && ttsSupported && (
            <div className="flex items-center justify-between gap-3 mb-2 px-0.5">
              <button
                onClick={() => { setMainsLibres((v) => !v); if (mainsLibres) stopSpeaking(); }}
                role="switch"
                aria-checked={mainsLibres}
                className="flex items-center gap-2.5 min-h-[36px] text-sm text-[#111111] dark:text-white"
              >
                <span className={`relative inline-flex h-6 w-11 shrink-0 rounded-full transition-colors ${mainsLibres ? 'bg-teal-600' : 'bg-[#D4D4D4] dark:bg-[#333333]'}`}>
                  <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${mainsLibres ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
                </span>
                <Headphones className="w-4 h-4 text-[#737373] dark:text-[#A3A3A3]" />
                <span className="font-medium">Mains libres</span>
              </button>
              <span className="text-[11px] text-[#737373] dark:text-[#A3A3A3] text-right hidden sm:block">
                {mainsLibres ? 'Réponse lue à voix haute, puis micro rouvert' : 'Activez pour parler sans toucher l’écran'}
              </span>
            </div>
          )}

          <div className="flex items-end gap-2">
            <div className="flex-1 min-w-0 relative">
              <textarea
                ref={inputRef}
                value={input}
                onChange={(e) => {
                  setInput(e.target.value);
                  cancelAutoSend();
                }}
                onKeyDown={handleKeyDown}
                disabled={quotaReached}
                placeholder={quotaReached ? 'Quota IA mensuel atteint' : isListening ? 'J’écoute…' : 'Votre question…'}
                rows={1}
                className="w-full bg-mono-1000 dark:bg-mono-100 border border-mono-900 dark:border-mono-200 rounded-2xl px-4 py-3 text-sm text-black dark:text-white placeholder-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-black/10 dark:focus:ring-white/10 focus:border-black/30 dark:focus:border-white/30 resize-none transition-all"
                style={{ minHeight: '46px', maxHeight: '140px' }}
                onInput={(e) => {
                  const target = e.target as HTMLTextAreaElement;
                  target.style.height = 'auto';
                  target.style.height = Math.min(target.scrollHeight, 140) + 'px';
                }}
              />
            </div>

            {/* Photo */}
            <button
              onClick={handlePhotoCapture}
              disabled={quotaReached || isTyping || isStreaming}
              title="Photo d'ingredient"
              className="flex-shrink-0 p-3 bg-mono-1000 dark:bg-mono-100 border border-mono-900 dark:border-mono-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black disabled:opacity-40 disabled:cursor-not-allowed text-[#6B7280] rounded-2xl transition-all"
            >
              <Camera className="w-5 h-5" />
            </button>

            {/* Mic */}
            {speechSupported ? (
              <button
                onClick={toggleVoice}
                title={isListening ? 'Arreter la dictee' : 'Commande vocale'}
                className={`relative flex-shrink-0 p-3.5 rounded-2xl transition-all ${
                  isListening
                    ? 'bg-red-500 hover:bg-red-600 text-white shadow-lg shadow-red-500/20'
                    : 'bg-mono-1000 dark:bg-mono-100 border border-mono-900 dark:border-mono-200 hover:bg-black hover:text-white dark:hover:bg-white dark:hover:text-black text-[#6B7280]'
                }`}
              >
                {isListening && (
                  <span className="absolute inset-0 rounded-2xl bg-red-500 animate-ping opacity-20" />
                )}
                {isListening ? <MicOff className="w-5 h-5 relative z-10" /> : <Mic className="w-5 h-5" />}
              </button>
            ) : (
              <button
                disabled
                title="Non supporte par votre navigateur"
                className="flex-shrink-0 p-3 rounded-2xl bg-mono-1000 dark:bg-mono-100 text-mono-800 dark:text-[#333] cursor-not-allowed"
              >
                <MicOff className="w-5 h-5" />
              </button>
            )}

            {/* Send */}
            <button
              onClick={() => {
                cancelAutoSend();
                handleSend();
              }}
              disabled={(!input.trim() && !pendingImage) || isTyping || isStreaming || quotaReached}
              className="flex-shrink-0 p-3 bg-black dark:bg-white hover:bg-[#333] dark:hover:bg-[#E5E5E5] disabled:bg-mono-900 dark:disabled:bg-mono-200 disabled:text-[#9CA3AF] text-white dark:text-black rounded-2xl transition-all disabled:cursor-not-allowed"
            >
              <Send className="w-5 h-5" />
            </button>
          </div>

          <p className="hidden sm:block text-[10px] text-[#9CA3AF] mt-2 text-center">
            Mode {currentModeInfo.label} -- RestauMargin IA
          </p>
        </div>
      </div>

      {/* Sound wave animation CSS */}
      <style>{`
        @keyframes soundWave {
          0%, 100% { height: 4px; }
          50% { height: 16px; }
        }
        .scrollbar-hide::-webkit-scrollbar { display: none; }
        .scrollbar-hide { -ms-overflow-style: none; scrollbar-width: none; }
        .line-clamp-2 {
          display: -webkit-box;
          -webkit-line-clamp: 2;
          -webkit-box-orient: vertical;
          overflow: hidden;
        }
      `}</style>
    </div>
  );
}
