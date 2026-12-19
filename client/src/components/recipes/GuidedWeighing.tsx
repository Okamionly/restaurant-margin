/**
 * Pesée guidée d'une recette existante, façon robot de cuisine : un ingrédient après l'autre,
 * poids cible mis à l'échelle, anneau qui se colore (vert ±3 %, orange en dessous, rouge au-dessus),
 * tare automatique entre deux ingrédients, passage automatique quand le poids est stable,
 * voix fr-FR (annonce + « suivant », « tare », « répète », « passe »), récapitulatif final.
 *
 * Sans balance Bluetooth : saisie au pavé numérique, même flux.
 * Ce fichier exporte aussi les briques partagées avec WeighToCreate (poids en direct, voix,
 * pavé numérique, anneau, pastille balance) — la logique de calcul vit dans utils/weighingSession.ts.
 */
import { useState, useEffect, useRef, useCallback, useMemo, type ReactNode } from 'react';
import { X, Scale, Bluetooth, BluetoothOff, Mic, MicOff, Volume2, ChevronLeft, ChevronRight, SkipForward, RotateCcw, Delete, Check, Minus, Plus, Loader2, Play } from 'lucide-react';
import { useScale } from '../../hooks/useScale';
import type { Recipe } from '../../types';
import { formatCurrency } from '../../utils/currency';
import {
  buildGuidedSteps, summarizeGuided, toleranceStatus, fillRatio, deviationPct, lineCost, amountToQuantity,
  isWeightStable, pruneSamples, parseDecimalFr, formatAmount, spokenAmount, matchVoiceCommand,
  type WeightSample, type ToleranceStatus, type WeighKind,
} from '../../utils/weighingSession';

// ─── Constantes ───────────────────────────────────────────────────────────

export const TOLERANCE_PCT = 3;
const SAMPLE_EVERY_MS = 250;
const AUTO_ADVANCE_DELAY_MS = 700;

export type ScaleApi = ReturnType<typeof useScale>;

export const STATUS_COLOR: Record<ToleranceStatus, string> = {
  empty: '#A3A3A3',
  under: '#F59E0B',
  ok: '#10B981',
  over: '#EF4444',
};

export const STATUS_LABEL: Record<ToleranceStatus, string> = {
  empty: 'En attente',
  under: 'Encore un peu',
  ok: 'Parfait',
  over: 'Trop',
};

function fr(n: number, d = 1): string {
  return n.toLocaleString('fr-FR', { minimumFractionDigits: 0, maximumFractionDigits: d });
}

// ─── Poids en direct (balance ou saisie) ──────────────────────────────────

export function useLiveWeight(scale: ScaleApi) {
  const connected = scale.status === 'connected';
  const grossG = connected && scale.reading ? scale.reading.weight * 1000 : 0;
  const [tareG, setTareG] = useState(0);
  const [manualStr, setManualStr] = useState('');
  const manualVal = parseDecimalFr(manualStr);
  const manualValue = Number.isFinite(manualVal) ? manualVal : 0;
  const net = connected ? Math.round((grossG - tareG) * 10) / 10 : manualValue;

  const netRef = useRef(net);
  netRef.current = net;
  const samplesRef = useRef<WeightSample[]>([]);
  const [stable, setStable] = useState(false);

  useEffect(() => {
    samplesRef.current = [];
    setStable(false);
    if (!connected) return;
    const id = setInterval(() => {
      const now = performance.now();
      samplesRef.current = pruneSamples([...samplesRef.current, { t: now, grams: netRef.current }], now, 3000);
      setStable(isWeightStable(samplesRef.current, now));
    }, SAMPLE_EVERY_MS);
    return () => clearInterval(id);
  }, [connected]);

  const grossRef = useRef(grossG);
  grossRef.current = grossG;

  /** Tare logicielle : le poids actuel devient le zéro (la balance BLE ne se tare pas à distance). */
  const tare = useCallback(() => {
    if (connected) setTareG(grossRef.current);
    setManualStr('');
    samplesRef.current = [];
    setStable(false);
  }, [connected]);

  return { connected, net, manualValue, stable, tare, manualStr, setManualStr };
}

// ─── Voix ─────────────────────────────────────────────────────────────────

const SpeechRecognitionAPI: any =
  typeof window !== 'undefined' ? (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition : null;

export function useSpeech() {
  const ttsSupported = typeof window !== 'undefined' && 'speechSynthesis' in window;
  const sttSupported = !!SpeechRecognitionAPI;
  const [voiceOn, setVoiceOn] = useState(true);
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState('');
  const [micError, setMicError] = useState<string | null>(null);
  const recRef = useRef<any>(null);
  const wantRef = useRef(false);
  const handlerRef = useRef<(t: string) => void>(() => {});

  const speak = useCallback((text: string) => {
    if (!ttsSupported || !voiceOn) return;
    try {
      window.speechSynthesis.cancel();
      const u = new SpeechSynthesisUtterance(text);
      u.lang = 'fr-FR';
      const v = window.speechSynthesis.getVoices().find((x) => x.lang?.toLowerCase().startsWith('fr'));
      if (v) u.voice = v;
      u.rate = 1;
      window.speechSynthesis.speak(u);
    } catch { /* synthèse indisponible : silencieux, l'écran reste la référence */ }
  }, [ttsSupported, voiceOn]);

  const stopListening = useCallback(() => {
    wantRef.current = false;
    setListening(false);
    try { recRef.current?.stop(); } catch { /* déjà arrêtée */ }
    recRef.current = null;
  }, []);

  const startListening = useCallback(() => {
    if (!sttSupported) {
      setMicError('Reconnaissance vocale non disponible sur ce navigateur (Chrome recommandé).');
      return;
    }
    setMicError(null);
    wantRef.current = true;
    const rec = new SpeechRecognitionAPI();
    rec.lang = 'fr-FR';
    rec.continuous = true;
    rec.interimResults = false;
    rec.maxAlternatives = 1;
    rec.onresult = (e: any) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        if (e.results[i].isFinal) {
          const t = String(e.results[i][0].transcript || '').trim();
          if (t) {
            setHeard(t);
            handlerRef.current(t);
          }
        }
      }
    };
    rec.onerror = (e: any) => {
      if (e?.error === 'not-allowed' || e?.error === 'service-not-allowed') {
        setMicError('Micro refusé : autorisez le micro dans le navigateur.');
        wantRef.current = false;
        setListening(false);
      }
    };
    rec.onend = () => {
      // Chrome coupe l'écoute continue après un silence : on relance tant que le micro est voulu.
      if (wantRef.current) {
        try { rec.start(); } catch { setListening(false); }
      } else {
        setListening(false);
      }
    };
    try {
      rec.start();
      recRef.current = rec;
      setListening(true);
    } catch {
      setListening(false);
    }
  }, [sttSupported]);

  useEffect(() => () => {
    wantRef.current = false;
    try { recRef.current?.stop(); } catch { /* rien */ }
    if (ttsSupported) try { window.speechSynthesis.cancel(); } catch { /* rien */ }
  }, [ttsSupported]);

  /** Le composant appelant fournit son interprète (toujours le plus récent, via ref). */
  const setHandler = useCallback((fn: (t: string) => void) => { handlerRef.current = fn; }, []);

  return { ttsSupported, sttSupported, voiceOn, setVoiceOn, listening, heard, micError, speak, startListening, stopListening, setHandler };
}

/** Garde l'écran allumé pendant la pesée (tablette posée sur le plan de travail). */
export function useWakeLock() {
  useEffect(() => {
    let lock: any = null;
    let cancelled = false;
    const req = async () => {
      try {
        const wl = (navigator as any).wakeLock;
        if (wl && document.visibilityState === 'visible') {
          lock = await wl.request('screen');
          if (cancelled) lock?.release?.();
        }
      } catch { /* refusé : sans conséquence */ }
    };
    req();
    const onVis = () => { if (document.visibilityState === 'visible') req(); };
    document.addEventListener('visibilitychange', onVis);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', onVis);
      try { lock?.release?.(); } catch { /* rien */ }
    };
  }, []);
}

/** Bloque le défilement de la page derrière l'écran plein et ferme sur Échap. */
export function useFullscreenOverlay(onEscape: () => void) {
  const escRef = useRef(onEscape);
  escRef.current = onEscape;
  useEffect(() => {
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') escRef.current(); };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = prev;
      window.removeEventListener('keydown', onKey);
    };
  }, []);
}

// ─── Briques visuelles ────────────────────────────────────────────────────

export function NumPad({ value, onChange, allowDecimal = true }: { value: string; onChange: (v: string) => void; allowDecimal?: boolean }) {
  const press = (k: string) => {
    if (k === 'del') return onChange(value.slice(0, -1));
    if (k === ',') {
      if (!allowDecimal || value.includes(',')) return;
      return onChange(value === '' ? '0,' : value + ',');
    }
    if (value.length >= 7) return;
    if (value === '0') return onChange(k);
    onChange(value + k);
  };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', ',', '0', 'del'];
  return (
    <div className="grid grid-cols-3 gap-2" role="group" aria-label="Pavé numérique">
      {keys.map((k) => (
        <button
          key={k}
          type="button"
          onClick={() => press(k)}
          disabled={k === ',' && !allowDecimal}
          aria-label={k === 'del' ? 'Effacer' : k === ',' ? 'Virgule' : k}
          className="min-h-[64px] rounded-xl text-2xl font-semibold font-satoshi tabular-nums bg-[#F5F5F5] dark:bg-[#171717] text-[#111111] dark:text-white border border-[#E5E7EB] dark:border-[#262626] active:scale-95 hover:bg-[#E5E7EB] dark:hover:bg-[#262626] transition disabled:opacity-30"
        >
          {k === 'del' ? <Delete aria-hidden="true" className="w-6 h-6 mx-auto" /> : k}
        </button>
      ))}
    </div>
  );
}

export function WeightRing({ ratio, status, children }: { ratio: number; status: ToleranceStatus; children: ReactNode }) {
  const r = 120;
  const c = 2 * Math.PI * r;
  const shown = Math.min(ratio, 1);
  const color = STATUS_COLOR[status];
  return (
    <div className="relative w-[min(72vw,340px)] aspect-square mx-auto">
      <svg viewBox="0 0 280 280" className="w-full h-full -rotate-90" aria-hidden="true">
        <circle cx="140" cy="140" r={r} fill="none" strokeWidth="22" className="stroke-[#F0F0F0] dark:stroke-[#1A1A1A]" />
        <circle
          cx="140" cy="140" r={r} fill="none" strokeWidth="22" strokeLinecap="round"
          stroke={color}
          strokeDasharray={c}
          strokeDashoffset={c * (1 - shown)}
          style={{ transition: 'stroke-dashoffset 200ms linear, stroke 200ms linear' }}
        />
        {ratio > 1 && (
          <circle
            cx="140" cy="140" r={r - 22} fill="none" strokeWidth="8" strokeLinecap="round"
            stroke={STATUS_COLOR.over} opacity={0.7}
            strokeDasharray={2 * Math.PI * (r - 22)}
            strokeDashoffset={2 * Math.PI * (r - 22) * (1 - Math.min(ratio - 1, 0.5) * 2)}
          />
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center px-6">{children}</div>
    </div>
  );
}

export function ScaleChip({ scale }: { scale: ScaleApi }) {
  const connected = scale.status === 'connected';
  const busy = scale.status === 'connecting' || scale.status === 'reconnecting';
  return (
    <button
      type="button"
      onClick={() => (connected ? scale.disconnect() : scale.connect())}
      disabled={busy}
      title={scale.error || undefined}
      className={`min-h-[56px] px-4 rounded-xl flex items-center gap-2 text-sm font-medium border transition-colors ${connected
        ? 'border-emerald-500 text-emerald-700 dark:text-emerald-400 bg-emerald-50 dark:bg-emerald-950/30'
        : 'border-[#E5E7EB] dark:border-[#262626] text-[#111111] dark:text-white bg-white dark:bg-black hover:bg-[#F5F5F5] dark:hover:bg-[#171717]'}`}
    >
      {busy ? <Loader2 aria-hidden="true" className="w-5 h-5 animate-spin" /> : connected ? <Bluetooth aria-hidden="true" className="w-5 h-5" /> : <BluetoothOff aria-hidden="true" className="w-5 h-5" />}
      <span className="hidden sm:inline">{connected ? (scale.deviceName || 'Balance connectée') : busy ? 'Connexion…' : 'Connecter la balance'}</span>
    </button>
  );
}

export function MicButton({ speech }: { speech: ReturnType<typeof useSpeech> }) {
  if (!speech.sttSupported) return null;
  return (
    <button
      type="button"
      onClick={() => (speech.listening ? speech.stopListening() : speech.startListening())}
      aria-pressed={speech.listening}
      aria-label={speech.listening ? 'Couper le micro' : 'Commandes vocales'}
      className={`min-h-[56px] min-w-[56px] px-3 rounded-xl flex items-center justify-center gap-2 border transition-colors ${speech.listening
        ? 'border-teal-600 bg-teal-600 text-white'
        : 'border-[#E5E7EB] dark:border-[#262626] text-[#111111] dark:text-white bg-white dark:bg-black hover:bg-[#F5F5F5] dark:hover:bg-[#171717]'}`}
    >
      {speech.listening ? <Mic aria-hidden="true" className="w-5 h-5 animate-pulse" /> : <MicOff aria-hidden="true" className="w-5 h-5" />}
    </button>
  );
}

export function VoiceToggle({ speech }: { speech: ReturnType<typeof useSpeech> }) {
  if (!speech.ttsSupported) return null;
  return (
    <button
      type="button"
      onClick={() => speech.setVoiceOn(!speech.voiceOn)}
      aria-pressed={speech.voiceOn}
      aria-label={speech.voiceOn ? 'Couper l’annonce vocale' : 'Activer l’annonce vocale'}
      className={`min-h-[56px] min-w-[56px] rounded-xl flex items-center justify-center border transition-colors ${speech.voiceOn
        ? 'border-[#111111] dark:border-white text-[#111111] dark:text-white'
        : 'border-[#E5E7EB] dark:border-[#262626] text-[#A3A3A3]'} bg-white dark:bg-black`}
    >
      <Volume2 aria-hidden="true" className="w-5 h-5" />
    </button>
  );
}

const btnBase = 'min-h-[64px] rounded-2xl px-4 flex items-center justify-center gap-2 text-base font-semibold transition active:scale-[0.98] disabled:opacity-40';
export const BTN_GHOST = `${btnBase} border border-[#E5E7EB] dark:border-[#262626] bg-white dark:bg-black text-[#111111] dark:text-white hover:bg-[#F5F5F5] dark:hover:bg-[#171717]`;
export const BTN_CTA = `${btnBase} bg-[#111111] dark:bg-white text-white dark:text-[#111111] hover:opacity-90`;
export const BTN_SUCCESS = `${btnBase} bg-emerald-500 hover:bg-emerald-400 text-white`;

// ─── Composant principal ──────────────────────────────────────────────────

interface GuidedWeighingProps {
  recipe: Recipe;
  onClose: () => void;
  /** Balance déjà connectée par la page (évite une seconde connexion Bluetooth). */
  scale?: ScaleApi;
}

type Phase = 'setup' | 'weigh' | 'summary';

export default function GuidedWeighing({ recipe, onClose, scale: externalScale }: GuidedWeighingProps) {
  const ownScale = useScale();
  const scale = externalScale ?? ownScale;
  const live = useLiveWeight(scale);
  const speech = useSpeech();
  useWakeLock();
  useFullscreenOverlay(onClose);

  const basePortions = recipe.nbPortions > 0 ? recipe.nbPortions : 1;
  const [portions, setPortions] = useState(basePortions);
  const [phase, setPhase] = useState<Phase>('setup');
  const [autoAdvance, setAutoAdvance] = useState(true);
  const [index, setIndex] = useState(0);
  const [outcomes, setOutcomes] = useState<(number | null | undefined)[]>([]);

  const steps = useMemo(() => buildGuidedSteps(recipe.ingredients, basePortions, portions), [recipe.ingredients, basePortions, portions]);
  const step = steps[index];
  const kind: WeighKind = step?.kind ?? 'mass';
  const usesNumPad = kind === 'count' || !live.connected;
  const amount = kind === 'count' ? live.manualValue : live.net;
  const status = step ? toleranceStatus(amount, step.targetAmount, TOLERANCE_PCT, kind === 'count' ? 0 : 1) : 'empty';
  const ratio = step ? fillRatio(amount, step.targetAmount) : 0;

  const announce = useCallback((i: number) => {
    const s = steps[i];
    if (s) speech.speak(`${s.name}, ${spokenAmount(s.targetAmount, s.kind, s.unit)}`);
  }, [steps, speech]);

  const start = () => {
    setOutcomes(steps.map(() => undefined));
    setIndex(0);
    live.tare();
    setPhase('weigh');
  };

  // Annonce à chaque nouvelle étape.
  useEffect(() => {
    if (phase === 'weigh') announce(index);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, index]);

  const goTo = useCallback((next: number, record: number | null | undefined) => {
    setOutcomes((prev) => {
      const copy = [...prev];
      copy[index] = record;
      return copy;
    });
    live.tare(); // tare automatique : l'ingrédient suivant s'ajoute dans le même récipient
    if (next >= steps.length) {
      setPhase('summary');
      speech.speak('Pesée terminée.');
    } else {
      setIndex(Math.max(0, next));
    }
  }, [index, live, steps.length, speech]);

  const validate = useCallback(() => {
    goTo(index + 1, amount > 0 ? amount : null);
  }, [goTo, index, amount]);
  const skip = useCallback(() => goTo(index + 1, null), [goTo, index]);
  const back = useCallback(() => {
    if (index === 0) return;
    setOutcomes((prev) => {
      const copy = [...prev];
      copy[index - 1] = undefined;
      return copy;
    });
    live.tare();
    setIndex(index - 1);
  }, [index, live]);
  const finish = useCallback(() => {
    setOutcomes((prev) => prev.map((o, i) => (i === index ? (amount > 0 ? amount : null) : o)));
    setPhase('summary');
  }, [index, amount]);

  // Passage automatique : poids stable dans la tolérance (balance seulement).
  // validate passe par une ref : sinon chaque nouvelle lecture relancerait le délai.
  const validateRef = useRef(validate);
  validateRef.current = validate;
  useEffect(() => {
    if (phase !== 'weigh' || !autoAdvance || usesNumPad || !live.stable || status !== 'ok') return;
    const id = setTimeout(() => validateRef.current(), AUTO_ADVANCE_DELAY_MS);
    return () => clearTimeout(id);
  }, [phase, autoAdvance, usesNumPad, live.stable, status, index]);

  // Interprète vocal (toujours à jour).
  speech.setHandler((t: string) => {
    const cmd = matchVoiceCommand(t);
    if (phase !== 'weigh') {
      if (phase === 'setup' && cmd === 'next') start();
      return;
    }
    if (cmd === 'next') validate();
    else if (cmd === 'tare') live.tare();
    else if (cmd === 'repeat') announce(index);
    else if (cmd === 'skip') skip();
    else if (cmd === 'back') back();
    else if (cmd === 'finish') finish();
  });

  // Coût en direct : étapes validées + ligne en cours.
  const runningCost = useMemo(() => {
    let real = 0;
    let theo = 0;
    steps.forEach((s, i) => {
      const base = { unit: s.unit, pricePerUnit: s.pricePerUnit, wastePercent: s.wastePercent };
      if (i < index) {
        theo += lineCost({ ...base, quantity: s.targetQuantity });
        const o = outcomes[i];
        if (typeof o === 'number') real += lineCost({ ...base, quantity: amountToQuantity(o, s.unit) });
      } else if (i === index) {
        theo += lineCost({ ...base, quantity: s.targetQuantity });
        if (amount > 0) real += lineCost({ ...base, quantity: amountToQuantity(amount, s.unit) });
      }
    });
    return { real, theo };
  }, [steps, index, outcomes, amount]);

  const currentLineCost = step && amount > 0
    ? lineCost({ quantity: amountToQuantity(amount, step.unit), unit: step.unit, pricePerUnit: step.pricePerUnit, wastePercent: step.wastePercent })
    : 0;

  const summary = useMemo(
    () => (phase === 'summary' ? summarizeGuided(steps, steps.map((_, i) => ({ actualAmount: typeof outcomes[i] === 'number' ? (outcomes[i] as number) : null })), portions, TOLERANCE_PCT) : null),
    [phase, steps, outcomes, portions],
  );

  // ─── Rendu ───
  return (
    <div className="fixed inset-0 z-[120] bg-white dark:bg-black text-[#111111] dark:text-white flex flex-col font-general-sans" role="dialog" aria-modal="true" aria-label={`Pesée guidée : ${recipe.name}`}>
      {/* En-tête */}
      <header className="flex items-center gap-2 px-3 sm:px-5 py-2 border-b border-[#E5E7EB] dark:border-[#1A1A1A]">
        <button type="button" onClick={onClose} aria-label="Fermer la pesée" className="min-h-[56px] min-w-[56px] rounded-xl flex items-center justify-center hover:bg-[#F5F5F5] dark:hover:bg-[#171717]">
          <X aria-hidden="true" className="w-6 h-6" />
        </button>
        <div className="min-w-0 flex-1">
          <div className="text-xs text-[#737373] dark:text-[#A3A3A3] flex items-center gap-1"><Scale aria-hidden="true" className="w-3.5 h-3.5" /> Pesée guidée</div>
          <div className="font-satoshi font-bold truncate">{recipe.name}</div>
        </div>
        {phase === 'weigh' && <div className="text-sm tabular-nums text-[#737373] dark:text-[#A3A3A3] mr-1">{index + 1} / {steps.length}</div>}
        <VoiceToggle speech={speech} />
        <MicButton speech={speech} />
        <ScaleChip scale={scale} />
      </header>

      {/* Progression */}
      {phase === 'weigh' && (
        <div className="flex gap-1 px-3 sm:px-5 pt-2" aria-hidden="true">
          {steps.map((s, i) => {
            const o = outcomes[i];
            const st = typeof o === 'number' ? toleranceStatus(o, s.targetAmount, TOLERANCE_PCT, s.kind === 'count' ? 0 : 1) : null;
            return (
              <div
                key={i}
                className={`h-1.5 flex-1 rounded-full ${i === index ? 'bg-[#111111] dark:bg-white' : st ? '' : o === null ? 'bg-[#D4D4D4] dark:bg-[#404040]' : 'bg-[#F0F0F0] dark:bg-[#1A1A1A]'}`}
                style={i !== index && st ? { background: STATUS_COLOR[st] } : undefined}
              />
            );
          })}
        </div>
      )}

      {(speech.micError || scale.error || (speech.listening && speech.heard)) && (
        <div className="px-3 sm:px-5 pt-2 text-sm">
          {speech.micError && <p className="text-red-600 dark:text-red-400">{speech.micError}</p>}
          {scale.error && <p className="text-red-600 dark:text-red-400">{scale.error}</p>}
          {speech.listening && speech.heard && !speech.micError && <p className="text-[#737373] dark:text-[#A3A3A3]">Entendu : « {speech.heard} »</p>}
        </div>
      )}

      <main className="flex-1 overflow-y-auto">
        {phase === 'setup' && (
          <div className="max-w-xl mx-auto p-5 space-y-6">
            <div>
              <h2 className="font-satoshi text-2xl font-bold mb-1">Combien de portions ?</h2>
              <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">La fiche est prévue pour {basePortions} portion{basePortions > 1 ? 's' : ''}. Les poids sont recalculés.</p>
            </div>
            <div className="flex items-center justify-center gap-4">
              <button type="button" aria-label="Moins de portions" onClick={() => setPortions((p) => Math.max(1, p - 1))} className={`${BTN_GHOST} w-16`}><Minus aria-hidden="true" className="w-6 h-6" /></button>
              <div className="text-6xl font-satoshi font-bold tabular-nums w-28 text-center">{portions}</div>
              <button type="button" aria-label="Plus de portions" onClick={() => setPortions((p) => Math.min(999, p + 1))} className={`${BTN_GHOST} w-16`}><Plus aria-hidden="true" className="w-6 h-6" /></button>
            </div>
            <div className="flex flex-wrap justify-center gap-2">
              {[basePortions, basePortions * 2, basePortions * 4, 10, 20, 50].filter((v, i, a) => a.indexOf(v) === i).map((v) => (
                <button key={v} type="button" onClick={() => setPortions(v)} className={`min-h-[56px] px-4 rounded-xl border text-sm font-medium ${portions === v ? 'border-[#111111] dark:border-white bg-[#111111] dark:bg-white text-white dark:text-[#111111]' : 'border-[#E5E7EB] dark:border-[#262626]'}`}>
                  {v} portion{v > 1 ? 's' : ''}
                </button>
              ))}
            </div>

            <ul className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] divide-y divide-[#E5E7EB] dark:divide-[#1A1A1A]">
              {steps.map((s, i) => (
                <li key={i} className="flex items-center justify-between gap-3 px-4 py-3">
                  <span className="truncate">{s.name}</span>
                  <span className="tabular-nums font-semibold shrink-0">{formatAmount(s.targetAmount, s.kind, s.unit)}</span>
                </li>
              ))}
              {steps.length === 0 && <li className="px-4 py-6 text-center text-[#737373] dark:text-[#A3A3A3]">Cette recette n’a pas d’ingrédient à peser.</li>}
            </ul>

            <label className="flex items-center justify-between gap-3 min-h-[56px] px-4 rounded-xl border border-[#E5E7EB] dark:border-[#262626] cursor-pointer">
              <span>Passer à l’ingrédient suivant quand le poids est stable</span>
              <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} className="w-6 h-6 accent-teal-600" />
            </label>

            <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">
              {live.connected ? 'Balance connectée : posez le récipient, il sera taré au démarrage.' : 'Sans balance, vous saisirez chaque poids au pavé numérique.'}
              {speech.sttSupported && ' Commandes vocales : « suivant », « tare », « répète », « passe », « précédent ».'}
              {steps.some((s) => s.kind === 'volume') && ' Les volumes sont pesés à raison de 1 g par mL.'}
            </p>

            <button type="button" onClick={start} disabled={steps.length === 0} className={`${BTN_CTA} w-full text-lg`}>
              <Play aria-hidden="true" className="w-5 h-5" /> Commencer la pesée
            </button>
          </div>
        )}

        {phase === 'weigh' && step && (
          <div className="h-full grid lg:grid-cols-[1fr_400px] gap-4 p-3 sm:p-5">
            <section className="flex flex-col items-center justify-center gap-4 min-h-0">
              <div className="text-center">
                <h2 className="font-satoshi font-bold text-4xl sm:text-5xl lg:text-6xl leading-tight break-words">{step.name}</h2>
                <p className="mt-1 text-xl sm:text-2xl text-[#737373] dark:text-[#A3A3A3]">
                  Cible <span className="font-semibold text-[#111111] dark:text-white tabular-nums">{formatAmount(step.targetAmount, kind, step.unit)}</span>
                  {kind !== 'count' && <span className="text-base"> (±{TOLERANCE_PCT} %)</span>}
                </p>
              </div>
              <WeightRing ratio={ratio} status={status}>
                <div className="text-5xl sm:text-6xl font-satoshi font-bold tabular-nums" style={{ color: status === 'empty' ? undefined : STATUS_COLOR[status] }}>
                  {formatAmount(Math.max(amount, 0), kind, step.unit)}
                </div>
                <div className="mt-1 text-base font-semibold" style={{ color: STATUS_COLOR[status] }}>
                  {STATUS_LABEL[status]}
                  {status !== 'empty' && status !== 'ok' && ` (${deviationPct(amount, step.targetAmount) > 0 ? '+' : ''}${fr(deviationPct(amount, step.targetAmount))} %)`}
                </div>
                {status === 'under' && (
                  <div className="text-sm text-[#737373] dark:text-[#A3A3A3] tabular-nums">reste {formatAmount(step.targetAmount - amount, kind, step.unit)}</div>
                )}
                {live.connected && kind !== 'count' && (
                  <div className={`mt-1 text-xs ${live.stable ? 'text-emerald-600 dark:text-emerald-400' : 'text-[#A3A3A3]'}`}>{live.stable ? 'Stable' : 'Mesure…'}</div>
                )}
              </WeightRing>
              <div className="grid grid-cols-2 gap-3 w-full max-w-md text-center">
                <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-3">
                  <div className="text-xs text-[#737373] dark:text-[#A3A3A3]">Cette ligne</div>
                  <div className="text-xl font-bold tabular-nums">{formatCurrency(currentLineCost)}</div>
                </div>
                <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-3">
                  <div className="text-xs text-[#737373] dark:text-[#A3A3A3]">Coût pesé / prévu</div>
                  <div className="text-xl font-bold tabular-nums">{formatCurrency(runningCost.real)} <span className="text-sm font-normal text-[#737373] dark:text-[#A3A3A3]">/ {formatCurrency(runningCost.theo)}</span></div>
                </div>
              </div>
            </section>

            <section className="flex flex-col gap-3">
              {usesNumPad && (
                <div className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-3 space-y-3">
                  <div className="text-sm text-[#737373] dark:text-[#A3A3A3]">
                    {kind === 'count' ? `Nombre de ${step.unit}` : 'Poids pesé en grammes'}
                  </div>
                  <div className="min-h-[56px] rounded-xl bg-[#F5F5F5] dark:bg-[#171717] px-4 flex items-center justify-end text-3xl font-satoshi font-bold tabular-nums" aria-live="polite">
                    {live.manualStr || '0'} <span className="ml-2 text-lg text-[#737373]">{kind === 'count' ? step.unit : 'g'}</span>
                  </div>
                  <NumPad value={live.manualStr} onChange={live.setManualStr} />
                </div>
              )}
              {!usesNumPad && (
                <label className="flex items-center justify-between gap-3 min-h-[56px] px-4 rounded-xl border border-[#E5E7EB] dark:border-[#262626] cursor-pointer">
                  <span className="text-sm">Suivant automatique si stable</span>
                  <input type="checkbox" checked={autoAdvance} onChange={(e) => setAutoAdvance(e.target.checked)} className="w-6 h-6 accent-teal-600" />
                </label>
              )}
              <div className="grid grid-cols-2 gap-3 mt-auto">
                <button type="button" onClick={back} disabled={index === 0} className={BTN_GHOST}><ChevronLeft aria-hidden="true" className="w-5 h-5" /> Précédent</button>
                <button type="button" onClick={skip} className={BTN_GHOST}><SkipForward aria-hidden="true" className="w-5 h-5" /> Passer</button>
                <button type="button" onClick={live.tare} className={BTN_GHOST}><RotateCcw aria-hidden="true" className="w-5 h-5" /> {live.connected ? 'Tare' : 'Effacer'}</button>
                <button type="button" onClick={() => announce(index)} className={BTN_GHOST}><Volume2 aria-hidden="true" className="w-5 h-5" /> Répéter</button>
              </div>
              <button type="button" onClick={validate} className={`${status === 'ok' ? BTN_SUCCESS : BTN_CTA} w-full text-lg`}>
                {index === steps.length - 1 ? <><Check aria-hidden="true" className="w-6 h-6" /> Terminer</> : <>Suivant <ChevronRight aria-hidden="true" className="w-6 h-6" /></>}
              </button>
            </section>
          </div>
        )}

        {phase === 'summary' && summary && (
          <div className="max-w-3xl mx-auto p-5 space-y-5">
            <h2 className="font-satoshi text-3xl font-bold">Récapitulatif</h2>
            <p className="text-[#737373] dark:text-[#A3A3A3]">
              {portions} portion{portions > 1 ? 's' : ''} · {summary.okCount} dans la tolérance · {summary.underCount} en dessous · {summary.overCount} au-dessus · {summary.skippedCount} sauté{summary.skippedCount > 1 ? 's' : ''}
            </p>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {[
                { l: 'Coût prévu', v: formatCurrency(summary.theoreticalCost) },
                { l: 'Coût réel', v: formatCurrency(summary.actualCost) },
                { l: 'Écart', v: `${summary.deltaCost >= 0 ? '+' : ''}${formatCurrency(summary.deltaCost)} (${summary.deltaPct >= 0 ? '+' : ''}${fr(summary.deltaPct)} %)`, c: Math.abs(summary.deltaPct) <= TOLERANCE_PCT ? 'text-emerald-600 dark:text-emerald-400' : summary.deltaPct > 0 ? 'text-red-600 dark:text-red-400' : 'text-amber-600 dark:text-amber-400' },
                { l: 'Réel par portion', v: formatCurrency(summary.actualPerPortion) },
              ].map((k) => (
                <div key={k.l} className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] p-4">
                  <div className="text-xs text-[#737373] dark:text-[#A3A3A3]">{k.l}</div>
                  <div className={`text-lg font-bold tabular-nums ${k.c || ''}`}>{k.v}</div>
                </div>
              ))}
            </div>
            {recipe.sellingPrice > 0 && (
              <p className="text-sm text-[#737373] dark:text-[#A3A3A3]">
                Marge matière par portion au prix de vente de {formatCurrency(recipe.sellingPrice)} :{' '}
                <span className="font-semibold text-[#111111] dark:text-white">{fr(((recipe.sellingPrice - summary.theoreticalPerPortion) / recipe.sellingPrice) * 100)} %</span> prévue,{' '}
                <span className="font-semibold text-[#111111] dark:text-white">{fr(((recipe.sellingPrice - summary.actualPerPortion) / recipe.sellingPrice) * 100)} %</span> réelle.
              </p>
            )}
            <ul className="rounded-2xl border border-[#E5E7EB] dark:border-[#1A1A1A] divide-y divide-[#E5E7EB] dark:divide-[#1A1A1A]">
              {summary.lines.map((l, i) => (
                <li key={i} className="px-4 py-3 flex items-center gap-3">
                  <span className="w-3 h-3 rounded-full shrink-0" style={{ background: l.status === 'skipped' ? '#D4D4D4' : STATUS_COLOR[l.status] }} aria-hidden="true" />
                  <span className="flex-1 min-w-0 truncate">{l.name}</span>
                  <span className="text-sm tabular-nums text-[#737373] dark:text-[#A3A3A3] shrink-0">
                    {l.actualAmount === null ? 'sauté' : formatAmount(l.actualAmount, l.kind, l.unit)} / {formatAmount(l.targetAmount, l.kind, l.unit)}
                  </span>
                  <span className={`w-16 text-right text-sm tabular-nums shrink-0 ${l.status === 'ok' ? 'text-emerald-600 dark:text-emerald-400' : l.status === 'over' ? 'text-red-600 dark:text-red-400' : l.status === 'skipped' ? 'text-[#A3A3A3]' : 'text-amber-600 dark:text-amber-400'}`}>
                    {l.deviationPct === null ? '–' : `${l.deviationPct > 0 ? '+' : ''}${fr(l.deviationPct)} %`}
                  </span>
                  <span className="w-20 text-right text-sm tabular-nums shrink-0">{formatCurrency(l.actualCost)}</span>
                </li>
              ))}
            </ul>
            <div className="grid grid-cols-2 gap-3">
              <button type="button" onClick={() => setPhase('setup')} className={BTN_GHOST}><RotateCcw aria-hidden="true" className="w-5 h-5" /> Recommencer</button>
              <button type="button" onClick={onClose} className={BTN_CTA}><Check aria-hidden="true" className="w-5 h-5" /> Fermer</button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
