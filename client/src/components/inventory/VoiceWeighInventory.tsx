/**
 * Inventaire à la balance, piloté à la voix (19/12/2026).
 *
 * Le cuisinier pose un produit sur la balance Bluetooth et dit le produit et
 * l'action (« carottes », « ajoute 3 kilos de carottes », « remplace », « annule »,
 * « suivant », « répète », « tare »…). L'application reconnaît, applique et
 * confirme à voix haute (fr-FR) et à l'écran. Tout reste faisable sans voix
 * (recherche + gros boutons) et sans balance (pavé numérique).
 *
 * Écritures : uniquement les routes existantes de api-lib/routes/inventory.ts
 *   PUT  /api/inventory/:id          (retirer, remplacer, annuler)
 *   POST /api/inventory/:id/restock  (ajouter)
 *   POST /api/inventory              (produit pas encore suivi en stock)
 * Chaque opération est appliquée tout de suite (rien ne se perd si la tablette
 * s'éteint) ; la session (historique) est gardée dans localStorage jusqu'à
 * « Valider l'inventaire ».
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  X, Mic, MicOff, Bluetooth, BluetoothOff, Loader2, Scale, Check, Undo2, SkipForward,
  Volume2, Search, Plus, Minus, Equal, Delete, ClipboardCheck, HelpCircle, ChevronDown, ChevronUp,
} from 'lucide-react';
import { useScale } from '../../hooks/useScale';
import {
  fetchIngredients, addToInventory, updateInventoryItem, restockInventoryItem,
} from '../../services/api';
import type { InventoryItem, Ingredient } from '../../types';
import { formatCurrency } from '../../utils/currency';
import {
  parseVoiceInventoryCommand, matchProducts, resolveMatch, convertQuantity, convertScaleWeight,
  applyOperation, stockValue, formatNumberFr, formatQuantity, spokenQuantity, confirmationSentence,
  unitKind, round3, OPERATION_LABELS,
  type StockOperation, type SpokenQuantity, type VoiceInventoryIntent, type ProductLike,
} from '../../utils/voiceInventoryParser';

// ─── Types ───────────────────────────────────────────────────────────────

interface Produit extends ProductLike {
  key: string;
  name: string;
  item: InventoryItem | null;
  ingredient: Ingredient;
  unit: string;
  stock: number;
}

interface QuantiteForcee {
  value: number; // dans l'unité de l'article
  source: 'voix' | 'pavé';
  approx: boolean;
}

interface Courant {
  produit: Produit;
  op: StockOperation;
  quantite: QuantiteForcee | null;
}

interface Operation {
  id: string;
  at: string;
  itemId: number;
  ingredientId: number;
  name: string;
  unit: string;
  op: StockOperation;
  quantity: number;
  before: number;
  after: number;
  valueDelta: number;
  pending: boolean; // enregistrée hors ligne, envoi au retour du réseau
  undone: boolean;
}

interface Session {
  startedAt: string;
  operations: Operation[];
}

interface Props {
  items: InventoryItem[];
  onClose: () => void;
  onItemChanged?: (item: InventoryItem) => void;
  /** Balance déjà connectée par la page hôte (Station Balance) : évite une 2e connexion Bluetooth. */
  scale?: ReturnType<typeof useScale>;
}

const SESSION_KEY = 'rm_inventaire_balance_session';
const SpeechRecognitionAPI =
  typeof window !== 'undefined'
    ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition
    : null;

function chargerSession(): Session {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (raw) {
      const s = JSON.parse(raw) as Session;
      if (s && Array.isArray(s.operations)) return s;
    }
  } catch { /* session illisible : on repart à zéro */ }
  return { startedAt: new Date().toISOString(), operations: [] };
}

function estHorsLigne(err: unknown): boolean {
  return err instanceof Error && /^Hors ligne/i.test(err.message);
}

function messageErreur(err: unknown): string {
  return err instanceof Error ? err.message : 'Erreur inconnue';
}

const btnBase = 'min-h-[56px] rounded-xl font-semibold transition-colors disabled:opacity-40 disabled:cursor-not-allowed flex items-center justify-center gap-2 select-none';
const btnSecondaire = `${btnBase} bg-[#F5F5F5] dark:bg-[#171717] text-[#111111] dark:text-white border border-[#E5E7EB] dark:border-[#262626] hover:bg-[#E5E7EB] dark:hover:bg-[#262626]`;
const carte = 'bg-white dark:bg-[#0A0A0A] border border-[#E5E7EB] dark:border-[#1A1A1A] rounded-2xl';

// ─── Composant ───────────────────────────────────────────────────────────

export default function VoiceWeighInventory({ items: itemsInitiaux, onClose, onItemChanged, scale: scaleHote }: Props) {
  const scalePropre = useScale();
  const scale = scaleHote ?? scalePropre;
  const [items, setItems] = useState<InventoryItem[]>(itemsInitiaux);
  const [ingredients, setIngredients] = useState<Ingredient[]>([]);
  const [session, setSession] = useState<Session>(() => chargerSession());
  const [courant, setCourant] = useState<Courant | null>(null);
  const [choix, setChoix] = useState<Produit[]>([]);
  const choixAttenteRef = useRef<{ op: StockOperation | null; quantity: SpokenQuantity | null }>({ op: null, quantity: null });
  const [message, setMessage] = useState<{ text: string; tone: 'ok' | 'err' | 'info' }>({
    text: 'Posez un produit sur la balance et dites son nom, ou cherchez-le ci-dessous.',
    tone: 'info',
  });
  const [transcript, setTranscript] = useState('');
  const [mainsLibres, setMainsLibres] = useState(false);
  const [ecoute, setEcoute] = useState(false);
  const [parle, setParle] = useState(false);
  const [tare, setTare] = useState(0);
  const [pave, setPave] = useState('');
  const [recherche, setRecherche] = useState('');
  const [occupe, setOccupe] = useState(false);
  const [recap, setRecap] = useState(false);
  const [aide, setAide] = useState(false);
  const [voixActive, setVoixActive] = useState(true);

  const recRef = useRef<any>(null);
  const mainsLibresRef = useRef(false);
  const pauseTtsRef = useRef(false);
  const dernierePhraseRef = useRef('');
  const dernierProduitRef = useRef<string | null>(null);
  const intentRef = useRef<(i: VoiceInventoryIntent, brut: string) => void>(() => {});
  const ttsTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const ttsOk = typeof window !== 'undefined' && 'speechSynthesis' in window;

  // Session persistée à chaque changement.
  useEffect(() => {
    try { localStorage.setItem(SESSION_KEY, JSON.stringify(session)); } catch { /* quota */ }
  }, [session]);

  // Ingrédients pas encore suivis en stock : proposables aussi.
  useEffect(() => {
    let vivant = true;
    fetchIngredients().then((l) => { if (vivant) setIngredients(l); }).catch(() => { /* les articles d'inventaire suffisent */ });
    return () => { vivant = false; };
  }, []);

  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = prev; };
  }, []);

  const produits: Produit[] = useMemo(() => {
    const liste: Produit[] = items.map((it) => ({
      key: `i:${it.id}`,
      name: it.ingredient.name,
      item: it,
      ingredient: it.ingredient,
      unit: it.unit || it.ingredient.unit,
      stock: it.currentStock,
    }));
    const suivis = new Set(items.map((it) => it.ingredientId));
    for (const ing of ingredients) {
      if (suivis.has(ing.id)) continue;
      liste.push({ key: `g:${ing.id}`, name: ing.name, item: null, ingredient: ing, unit: ing.unit, stock: 0 });
    }
    return liste.sort((a, b) => a.name.localeCompare(b.name, 'fr'));
  }, [items, ingredients]);

  // Courant toujours relu sur la liste à jour (stock après une opération).
  const courantFrais = useMemo(() => {
    if (!courant) return null;
    const p = produits.find((x) => x.key === courant.produit.key || (x.ingredient.id === courant.produit.ingredient.id));
    return p ? { ...courant, produit: p } : courant;
  }, [courant, produits]);

  const connecte = scale.status === 'connected';
  const poidsNet = connecte && scale.reading ? round3(Math.max(0, scale.reading.weight - tare)) : null;
  const stable = !!scale.reading?.stable;

  // ─── Voix (synthèse) ───
  const demarrerEcouteRef = useRef<() => void>(() => {});

  const dire = useCallback((texte: string) => {
    dernierePhraseRef.current = texte;
    if (!ttsOk || !voixActive || !texte) return;
    const synth = window.speechSynthesis;
    try { synth.cancel(); } catch { /* rien */ }
    // On coupe le micro pendant que l'appli parle, sinon elle s'entend elle-même.
    if (recRef.current) {
      pauseTtsRef.current = true;
      try { recRef.current.abort(); } catch { /* rien */ }
    }
    const reprendre = () => {
      if (ttsTimerRef.current) { clearTimeout(ttsTimerRef.current); ttsTimerRef.current = null; }
      setParle(false);
      if (pauseTtsRef.current) {
        pauseTtsRef.current = false;
        if (mainsLibresRef.current) setTimeout(() => demarrerEcouteRef.current(), 250);
      }
    };
    const u = new SpeechSynthesisUtterance(texte);
    u.lang = 'fr-FR';
    const voix = synth.getVoices().filter((v) => v.lang?.toLowerCase().startsWith('fr'));
    const preferee = voix.find((v) => /google|natural|neural|amelie|thomas|audrey/i.test(v.name)) || voix[0];
    if (preferee) u.voice = preferee;
    u.rate = 1.1;
    u.onend = reprendre;
    u.onerror = reprendre;
    setParle(true);
    // Filet : sur certaines tablettes Android, onend ne vient jamais.
    ttsTimerRef.current = setTimeout(reprendre, 2000 + texte.length * 80);
    synth.speak(u);
  }, [ttsOk, voixActive]);

  const informer = useCallback((texte: string, tone: 'ok' | 'err' | 'info' = 'info', parole?: string) => {
    setMessage({ text: texte, tone });
    dire(parole ?? texte);
  }, [dire]);

  // ─── Quantité de l'opération ───
  function quantitePour(c: Courant): { value: number; source: string; approx: boolean } | { erreur: string } {
    if (c.quantite) return { value: c.quantite.value, source: c.quantite.source, approx: c.quantite.approx };
    if (pave.trim() !== '') {
      const v = parseFloat(pave.replace(',', '.'));
      if (!isFinite(v) || v < 0) return { erreur: 'Quantité du pavé invalide.' };
      return { value: round3(v), source: 'pavé', approx: false };
    }
    if (poidsNet !== null && poidsNet > 0) {
      const conv = convertScaleWeight(poidsNet, c.produit.unit);
      if (!conv) return { erreur: `${c.produit.name} se compte en ${c.produit.unit} : dites ou tapez la quantité.` };
      return { value: conv.value, source: 'balance', approx: conv.approx };
    }
    return { erreur: connecte ? 'Balance à zéro : posez le produit, ou dites la quantité.' : 'Pas de poids : dites la quantité ou utilisez le pavé.' };
  }

  function majItem(item: InventoryItem) {
    setItems((prev) => {
      const i = prev.findIndex((x) => x.id === item.id);
      if (i === -1) return [...prev, item];
      const copie = prev.slice();
      copie[i] = item;
      return copie;
    });
    onItemChanged?.(item);
  }

  function majStockLocal(itemId: number, stock: number) {
    setItems((prev) => prev.map((x) => (x.id === itemId ? { ...x, currentStock: stock } : x)));
  }

  // ─── Appliquer ───
  async function appliquer(c: Courant) {
    if (occupe) return;
    const q = quantitePour(c);
    if ('erreur' in q) { informer(q.erreur, 'err'); return; }
    if (c.op === 'add' && q.value <= 0) { informer('Quantité nulle : rien à ajouter.', 'err'); return; }
    if (q.source === 'balance' && !stable) {
      informer('Poids pas encore stable, attendez une seconde puis redites « oui ».', 'err');
      return;
    }
    const p = c.produit;
    const before = p.stock;
    let after = applyOperation(c.op, before, q.value);
    let itemId = p.item?.id ?? 0;
    let pending = false;
    setOccupe(true);
    try {
      let res: InventoryItem;
      if (!p.item) {
        res = await addToInventory({ ingredientId: p.ingredient.id, currentStock: after });
      } else if (c.op === 'add') {
        res = await restockInventoryItem(p.item.id, q.value);
      } else {
        res = await updateInventoryItem(p.item.id, { currentStock: after });
      }
      itemId = res.id;
      after = res.currentStock;
      majItem(res);
    } catch (err) {
      if (estHorsLigne(err) && p.item) {
        pending = true;
        majStockLocal(p.item.id, after);
      } else {
        setOccupe(false);
        informer(`Échec : ${messageErreur(err)}`, 'err', 'Échec de l’enregistrement.');
        return;
      }
    }
    setOccupe(false);

    const op: Operation = {
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      at: new Date().toISOString(),
      itemId,
      ingredientId: p.ingredient.id,
      name: p.name,
      unit: p.unit,
      op: c.op,
      quantity: q.value,
      before,
      after,
      valueDelta: stockValue(after - before, p.ingredient.unit, p.ingredient.pricePerUnit),
      pending,
      undone: false,
    };
    setSession((s) => ({ ...s, operations: [op, ...s.operations] }));
    dernierProduitRef.current = p.key;
    setCourant(null);
    setPave('');
    const phrase = confirmationSentence(p.name, c.op, q.value, before, after, p.unit);
    informer(
      `${phrase}${q.approx ? ' (poids converti, densité 1)' : ''}${pending ? ' Hors ligne : envoi au retour du réseau.' : ''}`,
      'ok',
      phrase,
    );
  }

  async function annulerDerniere() {
    const derniere = session.operations.find((o) => !o.undone);
    if (!derniere) { informer('Rien à annuler.', 'info'); return; }
    if (!derniere.itemId) { informer('Opération hors ligne : impossible à annuler avant le retour du réseau.', 'err'); return; }
    setOccupe(true);
    let pending = false;
    try {
      const res = await updateInventoryItem(derniere.itemId, { currentStock: derniere.before });
      majItem(res);
    } catch (err) {
      if (estHorsLigne(err)) { pending = true; majStockLocal(derniere.itemId, derniere.before); }
      else { setOccupe(false); informer(`Annulation impossible : ${messageErreur(err)}`, 'err'); return; }
    }
    setOccupe(false);
    setSession((s) => ({ ...s, operations: s.operations.map((o) => (o.id === derniere.id ? { ...o, undone: true } : o)) }));
    informer(
      `Annulé : ${derniere.name} revient à ${formatQuantity(derniere.before, derniere.unit)}.${pending ? ' (hors ligne)' : ''}`,
      'ok',
      `Annulé. ${derniere.name} revient à ${spokenQuantity(derniere.before, derniere.unit)}.`,
    );
  }

  // ─── Sélection d'un produit ───
  function proposer(produit: Produit, op: StockOperation | null, quantity: SpokenQuantity | null, auto: boolean) {
    setChoix([]);
    setRecherche('');
    let quantite: QuantiteForcee | null = null;
    if (quantity) {
      if (quantity.unit === null) {
        quantite = { value: quantity.value, source: 'voix', approx: false };
      } else {
        const conv = convertQuantity(quantity.value, quantity.unit, produit.unit);
        if (!conv) {
          setCourant({ produit, op: op ?? 'set', quantite: null });
          informer(`${produit.name} se compte en ${produit.unit} : quantité « ${formatNumberFr(quantity.value)} ${quantity.unit === 'piece' ? 'pièce(s)' : quantity.unit} » incompatible.`, 'err');
          return;
        }
        quantite = { value: conv.value, source: 'voix', approx: conv.approx };
      }
    }
    const c: Courant = { produit, op: op ?? 'set', quantite };
    setCourant(c);
    if (auto && op) { void appliquer(c); return; }
    const q = quantitePour(c);
    const stockTxt = `stock ${spokenQuantity(produit.stock, produit.unit)}`;
    if ('erreur' in q) {
      informer(
        `${produit.name} (${formatQuantity(produit.stock, produit.unit)}). ${unitKind(produit.unit) === 'count' ? 'Dites le nombre de ' + produit.unit + '.' : 'Posez-le sur la balance ou dites la quantité.'}`,
        'info',
        `${produit.name}, ${stockTxt}. ${unitKind(produit.unit) === 'count' ? 'Combien ?' : 'Posez-le sur la balance ou dites la quantité.'}`,
      );
    } else {
      const verbe = c.op === 'add' ? 'ajouter' : c.op === 'remove' ? 'retirer' : 'compté';
      informer(
        `${produit.name} : ${verbe} ${formatQuantity(q.value, produit.unit)} ? Dites « oui » ou touchez Valider.`,
        'info',
        `${produit.name}, ${stockTxt}. ${c.op === 'set' ? 'Compté' : verbe} ${spokenQuantity(q.value, produit.unit)}. Je valide ?`,
      );
    }
  }

  function suivant() {
    const faits = new Set(session.operations.filter((o) => !o.undone).map((o) => o.ingredientId));
    const enStock = produits.filter((p) => p.item);
    if (!enStock.length) { informer('Aucun produit dans l’inventaire.', 'info'); return; }
    const depart = dernierProduitRef.current ? enStock.findIndex((p) => p.key === dernierProduitRef.current) : -1;
    for (let k = 1; k <= enStock.length; k++) {
      const p = enStock[(depart + k + enStock.length) % enStock.length];
      if (!faits.has(p.ingredient.id)) {
        dernierProduitRef.current = p.key;
        proposer(p, 'set', null, false);
        return;
      }
    }
    informer('Tous les produits de l’inventaire ont été comptés. Dites « valide l’inventaire » pour terminer.', 'ok');
  }

  function faireTare() {
    if (!connecte || !scale.reading) { informer('Balance non connectée : pas de tare possible.', 'err'); return; }
    setTare(scale.reading.weight);
    informer(`Tare faite (${formatNumberFr(scale.reading.weight)} kg retirés).`, 'ok', 'Tare faite.');
  }

  // ─── Intentions vocales ───
  function traiter(intent: VoiceInventoryIntent, brut: string) {
    switch (intent.type) {
      case 'confirm':
        if (courantFrais) void appliquer(courantFrais);
        else informer('Rien à valider : dites d’abord un produit.', 'info');
        return;
      case 'reject':
        setCourant(null);
        setChoix([]);
        informer('D’accord, proposition abandonnée.', 'info');
        return;
      case 'undo': void annulerDerniere(); return;
      case 'next': suivant(); return;
      case 'repeat':
        if (dernierePhraseRef.current) dire(dernierePhraseRef.current);
        return;
      case 'tare': faireTare(); return;
      case 'finish':
        setRecap(true);
        dire(resumeParle());
        return;
      case 'choose': {
        const p = choix[intent.index];
        if (!p) { informer('Ce choix n’existe pas.', 'err'); return; }
        const att = choixAttenteRef.current;
        proposer(p, att.op, att.quantity, !!att.op);
        return;
      }
      case 'stock': {
        if (intent.product) {
          const r = resolveMatch(matchProducts(intent.product, produits));
          if (r.kind === 'none') {
            informer(`Je ne trouve pas « ${intent.product} ». Cherchez-le ci-dessous.`, 'err', `Je ne trouve pas ${intent.product}.`);
            setRecherche(intent.product);
            return;
          }
          if (r.kind === 'ambiguous') {
            const l = r.choices.map((c) => c.product);
            setChoix(l);
            choixAttenteRef.current = { op: intent.op, quantity: intent.quantity };
            informer(
              `Plusieurs produits possibles : ${l.map((p) => p.name).join(', ')}. Touchez le bon ou dites « le premier », « le deuxième »…`,
              'info',
              `Lequel ? ${l.map((p, i) => `${i + 1} : ${p.name}`).join('. ')}.`,
            );
            return;
          }
          proposer(r.product, intent.op, intent.quantity, !!intent.op);
          return;
        }
        // Pas de produit dit : on agit sur le produit en cours.
        if (courantFrais) {
          let quantite = courantFrais.quantite;
          if (intent.quantity) {
            const conv = intent.quantity.unit === null
              ? { value: intent.quantity.value, approx: false }
              : convertQuantity(intent.quantity.value, intent.quantity.unit, courantFrais.produit.unit);
            if (!conv) { informer(`Unité incompatible avec ${courantFrais.produit.unit}.`, 'err'); return; }
            quantite = { value: conv.value, source: 'voix', approx: conv.approx };
          }
          const c: Courant = { ...courantFrais, op: intent.op ?? courantFrais.op, quantite };
          setCourant(c);
          if (intent.op) void appliquer(c);
          else proposer(c.produit, c.op, intent.quantity, false);
          return;
        }
        informer('Quel produit ?', 'info');
        return;
      }
      default:
        informer(`Pas compris : « ${brut} ». Dites par exemple « ajoute 2 kilos de carottes ».`, 'err', 'Pas compris.');
    }
  }
  intentRef.current = traiter;

  // ─── Dictée (écoute continue relancée) ───
  const demarrerEcoute = useCallback(() => {
    if (!SpeechRecognitionAPI || recRef.current || pauseTtsRef.current) return;
    const rec = new SpeechRecognitionAPI();
    rec.lang = 'fr-FR';
    rec.continuous = true;
    rec.interimResults = true;
    rec.maxAlternatives = 1;
    rec.onresult = (event: any) => {
      let provisoire = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const r = event.results[i];
        const texte = String(r[0]?.transcript || '').trim();
        if (r.isFinal) {
          if (texte) {
            setTranscript(texte);
            intentRef.current(parseVoiceInventoryCommand(texte), texte);
          }
        } else {
          provisoire += texte + ' ';
        }
      }
      if (provisoire.trim()) setTranscript(provisoire.trim() + '…');
    };
    rec.onerror = (event: any) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        mainsLibresRef.current = false;
        setMainsLibres(false);
        setMessage({ text: 'Micro refusé : autorisez le micro dans le navigateur, ou utilisez les boutons.', tone: 'err' });
      }
    };
    rec.onend = () => {
      recRef.current = null;
      setEcoute(false);
      // Le navigateur coupe régulièrement (silence, mobile) : on relance.
      if (mainsLibresRef.current && !pauseTtsRef.current) {
        setTimeout(() => { if (mainsLibresRef.current) demarrerEcouteRef.current(); }, 300);
      }
    };
    recRef.current = rec;
    try {
      rec.start();
      setEcoute(true);
    } catch {
      recRef.current = null;
    }
  }, []);
  demarrerEcouteRef.current = demarrerEcoute;

  function basculerMainsLibres() {
    if (!SpeechRecognitionAPI) {
      setMessage({ text: 'Reconnaissance vocale indisponible sur ce navigateur (utilisez Chrome). Les boutons restent utilisables.', tone: 'err' });
      return;
    }
    if (mainsLibres) {
      mainsLibresRef.current = false;
      setMainsLibres(false);
      try { recRef.current?.abort(); } catch { /* rien */ }
      recRef.current = null;
      setEcoute(false);
      setTranscript('');
    } else {
      mainsLibresRef.current = true;
      setMainsLibres(true);
      demarrerEcoute();
    }
  }

  useEffect(() => () => {
    mainsLibresRef.current = false;
    try { recRef.current?.abort(); } catch { /* rien */ }
    try { window.speechSynthesis?.cancel(); } catch { /* rien */ }
    if (ttsTimerRef.current) clearTimeout(ttsTimerRef.current);
  }, []);

  // ─── Récapitulatif ───
  const actives = session.operations.filter((o) => !o.undone);
  const ecartTotal = actives.reduce((s, o) => s + o.valueDelta, 0);
  const produitsTouches = new Set(actives.map((o) => o.ingredientId)).size;
  const enAttente = actives.filter((o) => o.pending).length;

  function resumeParle() {
    if (!actives.length) return 'Aucune opération dans cette session.';
    const e = Math.round(ecartTotal * 100) / 100;
    return `${produitsTouches} produit${produitsTouches > 1 ? 's' : ''}, ${actives.length} opération${actives.length > 1 ? 's' : ''}. Écart total ${e >= 0 ? 'plus' : 'moins'} ${formatNumberFr(Math.abs(e), 2)} euros. Touchez Terminer pour clôturer.`;
  }

  function terminer() {
    try { localStorage.removeItem(SESSION_KEY); } catch { /* rien */ }
    onClose();
  }

  // ─── Pavé ───
  function touche(k: string) {
    setPave((p) => {
      if (k === '⌫') return p.slice(0, -1);
      if (k === ',') return p.includes(',') ? p : (p || '0') + ',';
      if (p.length >= 8) return p;
      return p === '0' ? k : p + k;
    });
  }

  const resultatsRecherche = useMemo(
    () => (recherche.trim() ? matchProducts(recherche, produits, 8).map((s) => s.product) : []),
    [recherche, produits],
  );

  const qCourante = courantFrais ? quantitePour(courantFrais) : null;
  const apres = courantFrais && qCourante && !('erreur' in qCourante)
    ? applyOperation(courantFrais.op, courantFrais.produit.stock, qCourante.value)
    : null;

  // ─── Rendu ───
  return (
    <div className="fixed inset-0 z-[120] bg-white dark:bg-black text-[#111111] dark:text-white overflow-y-auto font-general-sans" role="dialog" aria-modal="true" aria-label="Inventaire à la balance">
      {/* En-tête */}
      <div className="sticky top-0 z-10 bg-white/95 dark:bg-black/95 backdrop-blur border-b border-[#E5E7EB] dark:border-[#1A1A1A] px-3 sm:px-5 py-2 flex items-center gap-2">
        <Scale className="w-6 h-6 text-teal-600 shrink-0" />
        <h2 className="font-satoshi font-bold text-lg sm:text-xl flex-1 truncate">Inventaire à la balance</h2>
        <button
          onClick={basculerMainsLibres}
          className={`${btnBase} px-4 ${mainsLibres ? 'bg-teal-600 hover:bg-teal-500 text-white' : 'bg-[#111111] dark:bg-white text-white dark:text-[#111111]'}`}
          aria-pressed={mainsLibres}
        >
          {mainsLibres ? <Mic className={`w-5 h-5 ${ecoute ? 'animate-pulse' : ''}`} /> : <MicOff className="w-5 h-5" />}
          <span className="hidden sm:inline">{mainsLibres ? (parle ? 'Je parle…' : ecoute ? 'J’écoute' : 'Mains libres') : 'Mains libres'}</span>
        </button>
        <button
          onClick={() => { setVoixActive((v) => !v); try { window.speechSynthesis?.cancel(); } catch { /* rien */ } }}
          className={`${btnSecondaire} w-14 ${voixActive ? '' : 'opacity-60'}`}
          aria-label={voixActive ? 'Couper la voix de l’application' : 'Activer la voix de l’application'}
          title={voixActive ? 'Voix activée' : 'Voix coupée'}
        >
          <Volume2 className="w-5 h-5" />
        </button>
        <button onClick={() => setRecap(true)} className={`${btnBase} px-4 bg-emerald-500 hover:bg-emerald-400 text-white`}>
          <ClipboardCheck className="w-5 h-5" /><span className="hidden md:inline">Valider l’inventaire</span>
        </button>
        <button onClick={onClose} className={`${btnSecondaire} w-14`} aria-label="Fermer (la session est gardée)">
          <X className="w-6 h-6" />
        </button>
      </div>

      <div className="p-3 sm:p-5 grid gap-4 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)] max-w-[1400px] mx-auto">
        {/* Colonne gauche */}
        <div className="space-y-4 min-w-0">
          {/* Message + transcription */}
          <div
            className={`rounded-2xl border px-4 py-3 ${
              message.tone === 'ok'
                ? 'border-emerald-500/40 bg-emerald-50 dark:bg-emerald-500/10'
                : message.tone === 'err'
                  ? 'border-red-500/40 bg-red-50 dark:bg-red-500/10'
                  : 'border-[#E5E7EB] dark:border-[#1A1A1A] bg-[#FAFAFA] dark:bg-[#0A0A0A]'
            }`}
            aria-live="polite"
          >
            <p className="text-lg sm:text-xl font-semibold leading-snug">{message.text}</p>
            {transcript && (
              <p className="mt-1 text-sm text-[#737373] dark:text-[#A3A3A3] truncate">
                <Mic className="inline w-3.5 h-3.5 mr-1" />« {transcript} »
              </p>
            )}
          </div>

          {/* Balance */}
          <div className={`${carte} p-4`}>
            <div className="flex items-center gap-3 flex-wrap">
              <div className="flex-1 min-w-[180px]">
                <p className="text-xs uppercase tracking-wide text-[#737373] dark:text-[#A3A3A3]">
                  Balance {scale.deviceName ? `· ${scale.deviceName}` : ''}
                </p>
                <p className="font-satoshi font-bold tabular-nums text-5xl sm:text-6xl leading-tight">
                  {poidsNet !== null ? formatNumberFr(poidsNet) : '—'}
                  <span className="text-2xl ml-2 text-[#737373] dark:text-[#A3A3A3]">kg</span>
                </p>
                <p className="text-sm text-[#737373] dark:text-[#A3A3A3] flex items-center gap-2">
                  {connecte ? (
                    <>
                      <span className={`inline-block w-2.5 h-2.5 rounded-full ${stable ? 'bg-emerald-500' : 'bg-amber-500 animate-pulse'}`} />
                      {stable ? 'Stable' : 'En cours de stabilisation'}
                      {tare > 0 && ` · tare ${formatNumberFr(tare)} kg`}
                    </>
                  ) : scale.status === 'connecting' || scale.status === 'reconnecting' ? 'Connexion…' : 'Non connectée : pavé ou quantité dite'}
                </p>
                {scale.error && <p className="text-sm text-red-600 dark:text-red-400 mt-1">{scale.error}</p>}
              </div>
              <div className="flex gap-2">
                {connecte ? (
                  <>
                    <button onClick={faireTare} className={`${btnSecondaire} px-5`}>Tare</button>
                    {tare > 0 && <button onClick={() => setTare(0)} className={`${btnSecondaire} px-4`}>Sans tare</button>}
                    <button onClick={() => void scale.disconnect()} className={`${btnSecondaire} w-14`} aria-label="Déconnecter la balance">
                      <BluetoothOff className="w-5 h-5" />
                    </button>
                  </>
                ) : (
                  <button
                    onClick={() => void scale.connect()}
                    disabled={scale.status === 'connecting' || !scale.isSupported}
                    className={`${btnBase} px-5 bg-teal-600 hover:bg-teal-500 text-white`}
                    title={scale.isSupported ? '' : 'Bluetooth indisponible sur ce navigateur'}
                  >
                    {scale.status === 'connecting' ? <Loader2 className="w-5 h-5 animate-spin" /> : <Bluetooth className="w-5 h-5" />}
                    Connecter
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Choix en cas d'ambiguïté */}
          {choix.length > 0 && (
            <div className={`${carte} p-4`}>
              <p className="font-semibold mb-2">Quel produit ?</p>
              <div className="grid gap-2 sm:grid-cols-3">
                {choix.map((p, i) => (
                  <button
                    key={p.key}
                    onClick={() => { const att = choixAttenteRef.current; proposer(p, att.op, att.quantity, !!att.op); }}
                    className={`${btnBase} px-3 py-3 text-left bg-[#111111] dark:bg-white text-white dark:text-[#111111] hover:opacity-90 flex-col items-start`}
                  >
                    <span className="text-xs opacity-70">{i + 1}</span>
                    <span className="text-base leading-tight">{p.name}</span>
                    <span className="text-xs opacity-70">{formatQuantity(p.stock, p.unit)}{p.item ? '' : ' · pas encore en stock'}</span>
                  </button>
                ))}
              </div>
              <button onClick={() => setChoix([])} className="mt-2 text-sm text-[#737373] dark:text-[#A3A3A3] underline min-h-[44px]">Aucun de ceux-là</button>
            </div>
          )}

          {/* Produit en cours */}
          <div className={`${carte} p-4`}>
            {courantFrais ? (
              <>
                <div className="flex items-start gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-xs uppercase tracking-wide text-[#737373] dark:text-[#A3A3A3]">Produit en cours</p>
                    <p className="font-satoshi font-bold text-2xl sm:text-3xl leading-tight break-words">{courantFrais.produit.name}</p>
                    <p className="text-[#737373] dark:text-[#A3A3A3]">
                      Stock actuel : <span className="font-semibold text-[#111111] dark:text-white tabular-nums">{formatQuantity(courantFrais.produit.stock, courantFrais.produit.unit)}</span>
                      {!courantFrais.produit.item && ' · sera ajouté à l’inventaire'}
                    </p>
                  </div>
                  <button onClick={() => setCourant(null)} className={`${btnSecondaire} w-14 shrink-0`} aria-label="Abandonner ce produit">
                    <X className="w-5 h-5" />
                  </button>
                </div>

                <div className="grid grid-cols-3 gap-2 mt-3">
                  {([
                    ['add', Plus], ['remove', Minus], ['set', Equal],
                  ] as const).map(([op, Icone]) => (
                    <button
                      key={op}
                      onClick={() => setCourant({ ...courantFrais, op })}
                      className={`${btnBase} px-2 text-sm sm:text-base ${
                        courantFrais.op === op
                          ? 'bg-teal-600 text-white hover:bg-teal-500'
                          : 'bg-[#F5F5F5] dark:bg-[#171717] border border-[#E5E7EB] dark:border-[#262626] hover:bg-[#E5E7EB] dark:hover:bg-[#262626]'
                      }`}
                      aria-pressed={courantFrais.op === op}
                    >
                      <Icone className="w-5 h-5 shrink-0" />{OPERATION_LABELS[op]}
                    </button>
                  ))}
                </div>

                <div className="mt-3 rounded-xl bg-[#FAFAFA] dark:bg-[#111111] border border-[#E5E7EB] dark:border-[#1A1A1A] p-3">
                  {qCourante && 'erreur' in qCourante ? (
                    <p className="text-amber-700 dark:text-amber-400 font-medium">{qCourante.erreur}</p>
                  ) : qCourante && apres !== null ? (
                    <div className="flex items-baseline flex-wrap gap-x-3 gap-y-1 tabular-nums">
                      <span className="text-sm text-[#737373] dark:text-[#A3A3A3]">Quantité ({qCourante.source})</span>
                      <span className="text-2xl font-bold">{formatQuantity(qCourante.value, courantFrais.produit.unit)}</span>
                      <span className="text-[#737373] dark:text-[#A3A3A3]">→ après :</span>
                      <span className="text-2xl font-bold text-teal-600 dark:text-teal-400">{formatQuantity(apres, courantFrais.produit.unit)}</span>
                      <span className="text-sm text-[#737373] dark:text-[#A3A3A3]">
                        écart {round3(apres - courantFrais.produit.stock) > 0 ? '+' : ''}{formatNumberFr(apres - courantFrais.produit.stock)} ·{' '}
                        {formatCurrency(stockValue(apres - courantFrais.produit.stock, courantFrais.produit.ingredient.unit, courantFrais.produit.ingredient.pricePerUnit))}
                      </span>
                      {qCourante.approx && <span className="text-xs text-amber-700 dark:text-amber-400">poids converti en volume (densité 1)</span>}
                    </div>
                  ) : null}
                  {courantFrais.quantite && (
                    <button onClick={() => setCourant({ ...courantFrais, quantite: null })} className="mt-1 text-sm underline text-[#737373] dark:text-[#A3A3A3] min-h-[44px]">
                      Oublier la quantité dite
                    </button>
                  )}
                </div>

                <button
                  onClick={() => void appliquer(courantFrais)}
                  disabled={occupe || !qCourante || 'erreur' in qCourante}
                  className={`${btnBase} w-full mt-3 min-h-[64px] text-lg bg-emerald-500 hover:bg-emerald-400 text-white`}
                >
                  {occupe ? <Loader2 className="w-6 h-6 animate-spin" /> : <Check className="w-6 h-6" />}
                  Valider ({OPERATION_LABELS[courantFrais.op].toLowerCase()})
                </button>
              </>
            ) : (
              <div className="text-center py-4">
                <p className="text-[#737373] dark:text-[#A3A3A3]">Aucun produit sélectionné.</p>
                <button onClick={suivant} className={`${btnBase} mx-auto mt-3 px-6 bg-[#111111] dark:bg-white text-white dark:text-[#111111]`}>
                  <SkipForward className="w-5 h-5" /> Produit suivant à compter
                </button>
              </div>
            )}
          </div>

          {/* Recherche + pavé */}
          <div className="grid gap-4 md:grid-cols-2">
            <div className={`${carte} p-4`}>
              <label className="block text-sm font-semibold mb-2" htmlFor="vwi-recherche">Chercher un produit</label>
              <div className="relative">
                <Search className="w-5 h-5 absolute left-3 top-1/2 -translate-y-1/2 text-[#737373]" />
                <input
                  id="vwi-recherche"
                  value={recherche}
                  onChange={(e) => setRecherche(e.target.value)}
                  placeholder="carottes, crème…"
                  className="w-full min-h-[56px] pl-10 pr-3 text-lg bg-[#F5F5F5] dark:bg-[#262626] border border-[#E5E7EB] dark:border-[#262626] rounded-lg outline-none focus:ring-2 focus:ring-teal-600"
                  autoComplete="off"
                />
              </div>
              <div className="mt-2 space-y-2 max-h-[320px] overflow-y-auto">
                {resultatsRecherche.map((p) => (
                  <button
                    key={p.key}
                    onClick={() => proposer(p, courantFrais?.op ?? 'set', null, false)}
                    className={`${btnSecondaire} w-full justify-between px-3 text-left`}
                  >
                    <span className="truncate">{p.name}</span>
                    <span className="text-sm text-[#737373] dark:text-[#A3A3A3] tabular-nums shrink-0">{formatQuantity(p.stock, p.unit)}</span>
                  </button>
                ))}
                {recherche.trim() && !resultatsRecherche.length && (
                  <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">Aucun produit trouvé.</p>
                )}
              </div>
            </div>

            <div className={`${carte} p-4`}>
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-sm font-semibold">Pavé (sans balance)</span>
                <span className="text-sm text-[#737373] dark:text-[#A3A3A3]">{courantFrais ? courantFrais.produit.unit : 'unité du produit'}</span>
              </div>
              <div className="min-h-[56px] mb-2 px-3 flex items-center justify-end rounded-lg bg-[#F5F5F5] dark:bg-[#262626] text-3xl font-bold tabular-nums">
                {pave || <span className="text-[#A3A3A3] text-xl font-normal">—</span>}
              </div>
              <div className="grid grid-cols-3 gap-2">
                {['7', '8', '9', '4', '5', '6', '1', '2', '3', ',', '0', '⌫'].map((k) => (
                  <button key={k} onClick={() => touche(k)} className={`${btnSecondaire} text-2xl`} aria-label={k === '⌫' ? 'Effacer' : k}>
                    {k === '⌫' ? <Delete className="w-6 h-6" /> : k}
                  </button>
                ))}
              </div>
              {pave && <button onClick={() => setPave('')} className="mt-2 text-sm underline text-[#737373] dark:text-[#A3A3A3] min-h-[44px]">Vider le pavé (revenir à la balance)</button>}
            </div>
          </div>

          {/* Aide */}
          <div className={`${carte}`}>
            <button onClick={() => setAide((a) => !a)} className="w-full min-h-[56px] px-4 flex items-center gap-2 font-semibold">
              <HelpCircle className="w-5 h-5 text-teal-600" /> Phrases reconnues
              {aide ? <ChevronUp className="w-5 h-5 ml-auto" /> : <ChevronDown className="w-5 h-5 ml-auto" />}
            </button>
            {aide && (
              <ul className="px-4 pb-4 text-sm space-y-1 text-[#737373] dark:text-[#A3A3A3]">
                <li><b className="text-[#111111] dark:text-white">« carottes »</b> : propose le produit (stock compté = poids), puis « oui » / « valide » / « ok »</li>
                <li><b className="text-[#111111] dark:text-white">« ajoute carottes »</b> : stock + poids · <b className="text-[#111111] dark:text-white">« retire » / « enlève » / « soustrais »</b> : stock − poids</li>
                <li><b className="text-[#111111] dark:text-white">« remplace » / « c’est le stock » / « inventaire »</b> : stock = poids compté</li>
                <li><b className="text-[#111111] dark:text-white">« ajoute 3 kilos de carottes »</b>, <b className="text-[#111111] dark:text-white">« 12 pièces d’œufs »</b> : quantité sans balance</li>
                <li><b className="text-[#111111] dark:text-white">« annule »</b> : défait la dernière opération · <b className="text-[#111111] dark:text-white">« non »</b> : abandonne la proposition</li>
                <li><b className="text-[#111111] dark:text-white">« suivant »</b>, <b className="text-[#111111] dark:text-white">« répète »</b>, <b className="text-[#111111] dark:text-white">« tare »</b>, <b className="text-[#111111] dark:text-white">« le deuxième »</b>, <b className="text-[#111111] dark:text-white">« valide l’inventaire »</b></li>
              </ul>
            )}
          </div>
        </div>

        {/* Colonne droite : historique */}
        <div className="space-y-4 min-w-0">
          <div className={`${carte} p-4`}>
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex-1 min-w-[160px]">
                <p className="font-satoshi font-bold text-lg">Session d’inventaire</p>
                <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">
                  {produitsTouches} produit{produitsTouches > 1 ? 's' : ''} · {actives.length} opération{actives.length > 1 ? 's' : ''}
                  {enAttente > 0 && ` · ${enAttente} en attente du réseau`}
                </p>
              </div>
              <div className="text-right">
                <p className="text-xs text-[#737373] dark:text-[#A3A3A3]">Écart de valeur</p>
                <p className={`font-bold text-xl tabular-nums ${ecartTotal < -0.004 ? 'text-red-600 dark:text-red-400' : ecartTotal > 0.004 ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                  {ecartTotal > 0.004 ? '+' : ''}{formatCurrency(ecartTotal)}
                </p>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2 mt-3">
              <button onClick={() => void annulerDerniere()} disabled={occupe || !actives.length} className={`${btnSecondaire} px-3`}>
                <Undo2 className="w-5 h-5" /> Annuler la dernière
              </button>
              <button onClick={() => { if (dernierePhraseRef.current) dire(dernierePhraseRef.current); }} className={`${btnSecondaire} px-3`}>
                <Volume2 className="w-5 h-5" /> Répéter
              </button>
            </div>
          </div>

          <div className={`${carte} divide-y divide-[#E5E7EB] dark:divide-[#1A1A1A]`}>
            {session.operations.length === 0 && (
              <p className="p-4 text-[#737373] dark:text-[#A3A3A3]">Les opérations de la session apparaîtront ici.</p>
            )}
            {session.operations.map((o) => {
              const ecart = round3(o.after - o.before);
              return (
                <div key={o.id} className={`p-3 flex items-center gap-3 ${o.undone ? 'opacity-40 line-through' : ''}`}>
                  <div className="flex-1 min-w-0">
                    <p className="font-semibold truncate">{o.name}</p>
                    <p className="text-sm text-[#737373] dark:text-[#A3A3A3] tabular-nums">
                      {OPERATION_LABELS[o.op]} · {formatQuantity(o.before, o.unit)} → <span className="text-[#111111] dark:text-white font-medium">{formatQuantity(o.after, o.unit)}</span>
                      {o.pending && ' · hors ligne'}
                    </p>
                  </div>
                  <div className="text-right tabular-nums shrink-0">
                    <p className={`font-semibold ${ecart < 0 ? 'text-red-600 dark:text-red-400' : ecart > 0 ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                      {ecart > 0 ? '+' : ''}{formatNumberFr(ecart)} {o.unit}
                    </p>
                    <p className="text-xs text-[#737373] dark:text-[#A3A3A3]">{o.valueDelta > 0.004 ? '+' : ''}{formatCurrency(o.valueDelta)}</p>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Récapitulatif / validation */}
      {recap && (
        <div className="fixed inset-0 z-[130] bg-black/60 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Valider l’inventaire">
          <div className={`${carte} w-full max-w-lg p-5 bg-white dark:bg-[#0A0A0A] max-h-[90vh] overflow-y-auto`}>
            <h3 className="font-satoshi font-bold text-xl mb-1">Valider l’inventaire</h3>
            <p className="text-sm text-[#737373] dark:text-[#A3A3A3] mb-4">
              Commencé le {new Date(session.startedAt).toLocaleString('fr-FR', { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.
              Chaque opération est déjà enregistrée dans le stock ; valider clôt la session.
            </p>
            <div className="grid grid-cols-3 gap-2 mb-4 text-center">
              <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#171717] p-3">
                <p className="text-2xl font-bold tabular-nums">{produitsTouches}</p>
                <p className="text-xs text-[#737373] dark:text-[#A3A3A3]">produits</p>
              </div>
              <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#171717] p-3">
                <p className="text-2xl font-bold tabular-nums">{actives.length}</p>
                <p className="text-xs text-[#737373] dark:text-[#A3A3A3]">opérations</p>
              </div>
              <div className="rounded-xl bg-[#F5F5F5] dark:bg-[#171717] p-3">
                <p className={`text-lg font-bold tabular-nums ${ecartTotal < -0.004 ? 'text-red-600 dark:text-red-400' : ecartTotal > 0.004 ? 'text-emerald-600 dark:text-emerald-400' : ''}`}>
                  {ecartTotal > 0.004 ? '+' : ''}{formatCurrency(ecartTotal)}
                </p>
                <p className="text-xs text-[#737373] dark:text-[#A3A3A3]">écart de valeur</p>
              </div>
            </div>
            {enAttente > 0 && (
              <p className="mb-3 text-sm text-amber-700 dark:text-amber-400">
                {enAttente} opération{enAttente > 1 ? 's' : ''} hors ligne : envoi automatique au retour du réseau.
              </p>
            )}
            <div className="grid grid-cols-2 gap-2">
              <button onClick={() => setRecap(false)} className={`${btnSecondaire} px-3`}>Continuer</button>
              <button onClick={terminer} className={`${btnBase} px-3 bg-emerald-500 hover:bg-emerald-400 text-white`}>
                <Check className="w-5 h-5" /> Terminer
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
