/**
 * AI Usage Logger — instrumentation coût Anthropic
 *
 * Logue chaque appel Claude avec tokens_in/out + cost USD/EUR dans ai_usage_logs.
 * Usage :
 *   import { logAiUsage, withAiLogging } from './utils/aiLogger';
 *
 *   // Manuel
 *   await logAiUsage({ userId, action: 'ai_chat', model, tokensIn, tokensOut });
 *
 *   // Wrapper automatique
 *   const response = await withAiLogging(
 *     { userId, action: 'recipe_suggestion' },
 *     () => anthropic.messages.create({ ... })
 *   );
 */

import { prisma } from '../middleware';

// Tarifs Anthropic (USD par million de tokens) — 5.5 relevés le 2026-12-18
// Source: https://platform.claude.com/docs/en/about-claude/pricing
// Haiku 5.5 : tarif des prompts de moins de 100 000 jetons (cas du site).
const PRICING_USD_PER_MTOK: Record<string, { input: number; output: number }> = {
  'claude-sonnet-5-5': { input: 2.0, output: 10.0 },
  'claude-haiku-5-5': { input: 0.1, output: 0.5 },
  'claude-opus-5-5': { input: 4.0, output: 20.0 },
  'claude-sonnet-4-6': { input: 3.0, output: 15.0 },
  'claude-opus-4-6': { input: 5.0, output: 25.0 },
  // Secours gratuits (api-lib/llm.ts) : le modèle est enregistré « groq:… » / « nvidia:… ».
  'groq:': { input: 0, output: 0 },
  'nvidia:': { input: 0, output: 0 },
  'claude-opus-4': { input: 15.0, output: 75.0 },
  'claude-sonnet-4-5': { input: 3.0, output: 15.0 },
  'claude-sonnet-4': { input: 3.0, output: 15.0 },
  'claude-haiku-4-5': { input: 0.8, output: 4.0 },
  'claude-haiku-4': { input: 0.8, output: 4.0 },
  // Legacy fallbacks
  'claude-3-5-sonnet': { input: 3.0, output: 15.0 },
  'claude-3-5-haiku': { input: 0.8, output: 4.0 },
};

// Taux USD → EUR (approx, à update trimestriellement ou via API live)
const USD_TO_EUR = 0.92;

type LogAiUsageParams = {
  userId?: number | null;
  action: string;
  model: string;
  tokensIn: number;
  tokensOut: number;
  durationMs?: number;
  metadata?: Record<string, unknown>;
};

function computeCost(model: string, tokensIn: number, tokensOut: number) {
  // Match le modèle sur prefix (claude-sonnet-4-5-20241022 → claude-sonnet-4-5)
  const key = Object.keys(PRICING_USD_PER_MTOK).find((k) =>
    model.toLowerCase().startsWith(k.toLowerCase())
  );
  const pricing = key ? PRICING_USD_PER_MTOK[key] : PRICING_USD_PER_MTOK['claude-sonnet-5-5'];
  const costUsd = (tokensIn / 1_000_000) * pricing.input + (tokensOut / 1_000_000) * pricing.output;
  const costEur = costUsd * USD_TO_EUR;
  return { costUsd, costEur };
}

export async function logAiUsage(params: LogAiUsageParams): Promise<void> {
  const { costUsd, costEur } = computeCost(params.model, params.tokensIn, params.tokensOut);

  try {
    await prisma.$executeRaw`
      INSERT INTO ai_usage_logs (user_id, action, model, tokens_in, tokens_out, cost_usd, cost_eur, duration_ms, metadata, created_at)
      VALUES (${params.userId ?? null}, ${params.action}, ${params.model}, ${params.tokensIn}, ${params.tokensOut}, ${costUsd}, ${costEur}, ${params.durationMs ?? null}, ${params.metadata ? JSON.stringify(params.metadata) : null}::jsonb, NOW())
    `;
  } catch (err) {
    // Ne jamais faire échouer un appel AI à cause d'un problème de logging
    console.warn('[aiLogger] Failed to log AI usage:', err);
  }
}

/**
 * Wrapper autour d'un appel Claude qui logge automatiquement l'usage.
 * Attends un `AnthropicResponse` avec `usage: { input_tokens, output_tokens }`.
 */
export async function withAiLogging<T extends { usage?: { input_tokens: number; output_tokens: number }; model?: string }>(
  context: { userId?: number | null; action: string; metadata?: Record<string, unknown> },
  fn: () => Promise<T>
): Promise<T> {
  const start = Date.now();
  const response = await fn();
  const duration = Date.now() - start;

  if (response?.usage) {
    await logAiUsage({
      userId: context.userId,
      action: context.action,
      model: response.model ?? 'unknown',
      tokensIn: response.usage.input_tokens,
      tokensOut: response.usage.output_tokens,
      durationMs: duration,
      metadata: context.metadata,
    });
  }

  return response;
}

/**
 * Récupère le coût cumulé par user pour un mois donné (pour admin finance dashboard).
 *
 * SECURITY: uses tagged-template $queryRaw (auto-parameterized) instead of $queryRawUnsafe
 * to prevent SQL injection via userId or month interpolation (CWE-89).
 */
export async function getMonthlyAiCost(userId: number | null, month: string): Promise<{ costUsd: number; costEur: number; calls: number }> {
  // Strict input validation (defense in depth, even though tagged template is already safe)
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) {
    throw new Error('Invalid month format (expected YYYY-MM)');
  }
  const [year, monthNum] = month.split('-').map(Number);
  const startDate = new Date(Date.UTC(year, monthNum - 1, 1));
  const endDate = new Date(Date.UTC(year, monthNum, 1)); // first day of next month (exclusive upper bound)

  const result = userId
    ? await prisma.$queryRaw<Array<{ cost_usd: number; cost_eur: number; calls: bigint }>>`
        SELECT COALESCE(SUM(cost_usd), 0) AS cost_usd,
               COALESCE(SUM(cost_eur), 0) AS cost_eur,
               COUNT(*) AS calls
        FROM ai_usage_logs
        WHERE created_at >= ${startDate} AND created_at < ${endDate}
          AND user_id = ${userId}
      `
    : await prisma.$queryRaw<Array<{ cost_usd: number; cost_eur: number; calls: bigint }>>`
        SELECT COALESCE(SUM(cost_usd), 0) AS cost_usd,
               COALESCE(SUM(cost_eur), 0) AS cost_eur,
               COUNT(*) AS calls
        FROM ai_usage_logs
        WHERE created_at >= ${startDate} AND created_at < ${endDate}
      `;

  const row = result[0];
  return {
    costUsd: Number(row?.cost_usd ?? 0),
    costEur: Number(row?.cost_eur ?? 0),
    calls: Number(row?.calls ?? 0),
  };
}
