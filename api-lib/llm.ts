// ══════════════════════════════════════════════════════════════════════════
// Routeur LLM multi-fournisseurs — Claude d abord, IA gratuites en secours d urgence.
//
// Ordre d essai (18/12) : Claude (Anthropic) -> GROQ -> NVIDIA NIM, ces deux-la en secours.
// Groq et NVIDIA exposent tous les deux une API *compatible OpenAI*, donc un
// seul code les couvre : seuls l'URL de base, la cle et le nom du modele changent.
// Le premier fournisseur qui repond gagne ; si l'un tombe (quota, panne, cle
// absente), on passe automatiquement au suivant sans casser l'appelant.
//
// Cles attendues dans l'env (toutes optionnelles — un fournisseur sans cle est
// simplement saute) :
//   GROQ_API_KEY       -> https://console.groq.com  (gratuit)
//   NVIDIA_API_KEY     -> https://build.nvidia.com  (gratuit)
//   ANTHROPIC_API_KEY  -> fournisseur principal (deja configure sur ce projet)
// ══════════════════════════════════════════════════════════════════════════

import Anthropic from '@anthropic-ai/sdk';

export type LlmResult = { text: string; provider: string; model: string };

type OpenAiCompatProvider = {
  name: string;
  envKey: string;
  baseUrl: string;
  model: string;
};

// Les deux fournisseurs gratuits, dans l'ordre de preference.
const OPENAI_COMPATIBLE: OpenAiCompatProvider[] = [
  {
    name: 'groq',
    envKey: 'GROQ_API_KEY',
    baseUrl: 'https://api.groq.com/openai/v1/chat/completions',
    // Verifie en live le 2026-08-30 sur le compte : llama-3.3-70b-versatile a ete
    // retire du catalogue Groq (404 model_not_found). gpt-oss-120b repond en ~0,8 s.
    model: process.env.GROQ_MODEL || 'openai/gpt-oss-120b',
  },
  {
    name: 'nvidia',
    envKey: 'NVIDIA_API_KEY',
    baseUrl: 'https://integrate.api.nvidia.com/v1/chat/completions',
    model: process.env.NVIDIA_MODEL || 'meta/llama-3.3-70b-instruct',
  },
];

const DEFAULT_TIMEOUT_MS = 20000;

async function callOpenAiCompatible(
  p: OpenAiCompatProvider,
  system: string,
  user: string,
  maxTokens: number,
  timeoutMs: number,
): Promise<LlmResult | null> {
  const key = process.env[p.envKey];
  if (!key) return null; // pas de cle -> fournisseur saute silencieusement
  try {
    const r = await fetch(p.baseUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        model: p.model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content: user },
        ],
        max_tokens: maxTokens,
        temperature: 0.4,
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      console.warn(`[LLM] ${p.name} HTTP ${r.status}`);
      return null;
    }
    const data: any = await r.json();
    const text = data?.choices?.[0]?.message?.content;
    if (!text) return null;
    return { text, provider: p.name, model: p.model };
  } catch (e: any) {
    console.warn(`[LLM] ${p.name} erreur:`, e?.message || e);
    return null;
  }
}

/**
 * Les modeles Claude 5.5 REFLECHISSENT par defaut avant de repondre, et cette
 * reflexion est decomptee de max_tokens : avec nos petits budgets (200 a 500),
 * les reponses sortaient coupees au milieu d'un mot (mesure le 19/12/2026 :
 * 245 jetons de reflexion sur 500). Nos appels sont des reponses directes :
 * on coupe la reflexion, sauf si l'appelant la demande explicitement.
 *  - Sonnet 5.5 / Opus 5.5 : { type: 'between_tools' } ('disabled' est refuse)
 *  - Haiku 5.5 : { type: 'disabled' } ('between_tools' est refuse)
 */
export function sansReflexion(params: any): any {
  if (!params || params.thinking !== undefined) return params;
  const model = String(params.model || '');
  if (/^claude-haiku-5/.test(model)) return { ...params, thinking: { type: 'disabled' } };
  if (/^claude-(sonnet|opus)-5/.test(model)) return { ...params, thinking: { type: 'between_tools' } };
  return params;
}

async function callAnthropic(
  system: string,
  user: string,
  maxTokens: number,
  timeoutMs: number,
): Promise<LlmResult | null> {
  const key = process.env.ANTHROPIC_API_KEY;
  if (!key) return null;
  const model = process.env.ANTHROPIC_FALLBACK_MODEL || 'claude-sonnet-5-5';
  try {
    const r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': key,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(sansReflexion({
        model,
        max_tokens: maxTokens,
        system,
        messages: [{ role: 'user', content: user }],
      })),
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!r.ok) {
      console.warn(`[LLM] anthropic HTTP ${r.status}`);
      return null;
    }
    const data: any = await r.json();
    const text = (data?.content || [])
      .filter((b: any) => b.type === 'text')
      .map((b: any) => b.text)
      .join('');
    if (!text) return null;
    return { text, provider: 'anthropic', model };
  } catch (e: any) {
    console.warn('[LLM] anthropic erreur:', e?.message || e);
    return null;
  }
}

/**
 * Appelle le premier LLM disponible (gratuit d'abord) et renvoie sa reponse texte.
 * Leve une erreur seulement si AUCUN fournisseur n'a repondu.
 */
export async function llmComplete(opts: {
  system: string;
  user: string;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<LlmResult> {
  const maxTokens = opts.maxTokens ?? 1024;
  const timeoutMs = opts.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  // Claude d'abord (decision du fondateur, 18/12) ; Groq puis NVIDIA seulement en secours.
  const claude = await callAnthropic(opts.system, opts.user, maxTokens, timeoutMs);
  if (claude) return claude;
  for (const p of OPENAI_COMPATIBLE) {
    const out = await callOpenAiCompatible(p, opts.system, opts.user, maxTokens, timeoutMs);
    if (out) {
      console.warn(`[LLM] Claude indisponible : reponse de secours par ${p.name}`);
      return out;
    }
  }

  throw new Error('Aucun fournisseur LLM disponible (verifier ANTHROPIC_API_KEY / GROQ_API_KEY / NVIDIA_API_KEY)');
}

/**
 * Idem mais attend du JSON en retour. Tolere les blocs ```json et le texte autour.
 * Renvoie null si le modele n'a pas produit de JSON exploitable.
 */
export async function llmJson<T = any>(opts: {
  system: string;
  user: string;
  maxTokens?: number;
  timeoutMs?: number;
}): Promise<{ data: T | null; provider: string; model: string }> {
  const out = await llmComplete(opts);
  let clean = out.text.trim().replace(/^```json?\s*/i, '').replace(/\s*```$/, '');
  // Certains modeles ouverts bavardent autour du JSON : on isole le 1er objet complet.
  if (!clean.startsWith('{') && !clean.startsWith('[')) {
    const first = clean.search(/[[{]/);
    const lastObj = clean.lastIndexOf('}');
    const lastArr = clean.lastIndexOf(']');
    const last = Math.max(lastObj, lastArr);
    if (first !== -1 && last > first) clean = clean.slice(first, last + 1);
  }
  try {
    return { data: JSON.parse(clean) as T, provider: out.provider, model: out.model };
  } catch {
    console.warn('[LLM] JSON non parsable de', out.provider, '-', out.text.slice(0, 160));
    return { data: null, provider: out.provider, model: out.model };
  }
}

/** Quels fournisseurs sont configures (pour la page de sante). */
export function llmProvidersStatus() {
  return {
    groq: !!process.env.GROQ_API_KEY,
    nvidia: !!process.env.NVIDIA_API_KEY,
    anthropic: !!process.env.ANTHROPIC_API_KEY,
    ordre: ['anthropic', 'groq', 'nvidia'],
  };
}

// ══════════════════════════════════════════════════════════════════════════
// Client Claude « resilient » : meme interface que `new Anthropic(...)`, donc
// les routes l'utilisent sans changer une ligne d'appel. Chaque
// `messages.create` part chez Claude ; si Claude echoue (panne, surcharge 529,
// quota 429, credit epuise, cle absente ou reseau), la meme demande est rejouee
// chez Groq puis NVIDIA et la reponse est remise au format Anthropic.
//
// Pas de secours pour : les outils (`tools`) et les PDF, que ces modeles ne
// savent pas traiter de la meme facon. Les images passent par le modele de
// vision de Groq (GROQ_VISION_MODEL). Si aucun secours ne repond, l'erreur
// Claude d'origine remonte telle quelle.
// ══════════════════════════════════════════════════════════════════════════

const GROQ_VISION_MODEL = process.env.GROQ_VISION_MODEL || 'meta-llama/llama-4-scout-17b-16e-instruct';

function texteDesBlocs(contenu: any): string {
  if (typeof contenu === 'string') return contenu;
  if (!Array.isArray(contenu)) return '';
  return contenu.filter((b: any) => b?.type === 'text').map((b: any) => b.text).join('\n');
}

// Messages Anthropic -> messages OpenAI ; null si la demande n'a pas d'equivalent.
function versOpenAi(params: any): { messages: any[]; vision: boolean } | null {
  if (params?.tools?.length) return null;
  let vision = false;
  const messages: any[] = [];
  const systeme = texteDesBlocs(params?.system);
  if (systeme) messages.push({ role: 'system', content: systeme });
  for (const m of params?.messages || []) {
    if (typeof m.content === 'string') { messages.push({ role: m.role, content: m.content }); continue; }
    const parties: any[] = [];
    let image = false;
    for (const b of m.content || []) {
      if (b?.type === 'text') parties.push({ type: 'text', text: b.text });
      else if (b?.type === 'image' && b.source?.type === 'base64') {
        image = true;
        parties.push({ type: 'image_url', image_url: { url: `data:${b.source.media_type};base64,${b.source.data}` } });
      } else if (b?.type === 'image' && b.source?.type === 'url') {
        image = true;
        parties.push({ type: 'image_url', image_url: { url: b.source.url } });
      } else return null; // document PDF, tool_result... : pas de secours fiable
    }
    if (image) vision = true;
    // Les modeles texte veulent une chaine ; un message avec image garde ses parties.
    messages.push({ role: m.role, content: image ? parties : parties.map((p) => p.text).join('\n') });
  }
  return { messages, vision };
}

async function secoursOpenAi(params: any): Promise<any | null> {
  const demande = versOpenAi(params);
  if (!demande) return null;
  const fournisseurs = demande.vision
    ? OPENAI_COMPATIBLE.filter((p) => p.name === 'groq').map((p) => ({ ...p, model: GROQ_VISION_MODEL }))
    : OPENAI_COMPATIBLE;
  for (const p of fournisseurs) {
    const cle = process.env[p.envKey];
    if (!cle) continue;
    try {
      const r = await fetch(p.baseUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cle}` },
        body: JSON.stringify({
          model: p.model,
          messages: demande.messages,
          max_tokens: Math.min(params?.max_tokens ?? 1024, 8192),
          temperature: params?.temperature ?? 0.4,
        }),
        signal: AbortSignal.timeout(45000),
      });
      if (!r.ok) { console.warn(`[LLM secours] ${p.name} HTTP ${r.status}`); continue; }
      const data: any = await r.json();
      const texte = data?.choices?.[0]?.message?.content;
      if (!texte) continue;
      console.warn(`[LLM secours] Claude indisponible : reponse fournie par ${p.name} (${p.model})`);
      return {
        id: `secours_${p.name}_${Date.now()}`,
        type: 'message',
        role: 'assistant',
        model: `${p.name}:${p.model}`,
        content: [{ type: 'text', text: texte }],
        stop_reason: data?.choices?.[0]?.finish_reason === 'length' ? 'max_tokens' : 'end_turn',
        stop_sequence: null,
        usage: {
          input_tokens: data?.usage?.prompt_tokens ?? 0,
          output_tokens: data?.usage?.completion_tokens ?? 0,
        },
      };
    } catch (e: any) {
      console.warn(`[LLM secours] ${p.name} erreur:`, e?.message || e);
    }
  }
  return null;
}

/**
 * Remplace `new Anthropic({ apiKey })` : Claude d'abord, secours automatique ensuite.
 * `messages.stream` reste chez Claude (les routes qui l'utilisent retombent deja
 * sur `messages.create` en cas d'echec, donc sur le secours).
 */
export function creerClaudeAvecSecours(): Anthropic {
  // Voir sansReflexion() : appliquee a create ET a stream.
  const brut = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY || 'cle-absente' });
  const create = async (params: any, options?: any) => {
    try {
      if (!process.env.ANTHROPIC_API_KEY) throw new Error('ANTHROPIC_API_KEY absente');
      return await brut.messages.create(sansReflexion(params), options);
    } catch (erreurClaude: any) {
      if (params?.stream) throw erreurClaude;
      console.warn('[LLM] Claude a echoue :', erreurClaude?.status || '', erreurClaude?.message || erreurClaude);
      const secours = await secoursOpenAi(params);
      if (secours) return secours;
      throw erreurClaude;
    }
  };
  return new Proxy(brut, {
    get(cible, prop, recepteur) {
      if (prop !== 'messages') return Reflect.get(cible, prop, recepteur);
      const messages: any = cible.messages;
      return new Proxy(messages, {
        get(m, p, r) {
          if (p === 'create') return create;
          if (p === 'stream') return (params: any, options?: any) => m.stream(sansReflexion(params), options);
          const v = Reflect.get(m, p, r);
          return typeof v === 'function' ? v.bind(m) : v;
        },
      });
    },
  }) as Anthropic;
}
