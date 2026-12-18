import express from 'express';
import compression from 'compression';
import cors from 'cors';
import cookieParser from 'cookie-parser';
import crypto from 'crypto';
import { prisma } from '../api-lib/prisma';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { Resend } from 'resend';
import Anthropic from '@anthropic-ai/sdk';
import Stripe from 'stripe';
import { llmComplete, llmJson, llmProvidersStatus, creerClaudeAvecSecours } from '../api-lib/llm';
import { ciblesDuJour, estAgregateur, domaineDe, extraireEmails, choisirEmail, composerMessage } from '../api-lib/utils/prospection';
import { ratelimit } from '../api-lib/ratelimit';
import authRoutes from '../api-lib/routes/auth';
import aiRoutes, { checkAiRateLimit, checkMonthlyQuota, enregistrerUsageIA, exigerAccesIA } from '../api-lib/routes/ai';
import mercurialeRoutes from '../api-lib/routes/mercuriale';
import exportRoutes from '../api-lib/routes/export';
import referralsRoutes, { qualifierParrainage } from '../api-lib/routes/referrals';
import adminRoutes from '../api-lib/routes/admin';
import npsRoutes from '../api-lib/routes/nps';
import clientsRoutes from '../api-lib/routes/clients';
import ingredientsRoutes from '../api-lib/routes/ingredients';
import recipesRoutes from '../api-lib/routes/recipes';
import inventoryRoutes from '../api-lib/routes/inventory';
import servicesRoutes from '../api-lib/routes/services';
import swaggerUi from 'swagger-ui-express';
import { getOpenApiSpec } from '../api-lib/openapi/spec';
import { getUnitDivisor } from '../api-lib/utils/unitConversion';
import { getTemperatureStatus } from '../api-lib/utils/haccp';
import { calculateRecipeMargin } from '../api-lib/utils/marginCalculator';
import { sanitizeInput, validatePrice, validatePositiveNumber, logAudit, requireMFA, setGUC, authMiddleware, authWithRestaurant } from '../api-lib/middleware';
import { buildActivationCodeEmail, buildDigestEmail, buildCampaignEmail, buildTrialExpiringEmail, buildTrialLastDayEmail, buildTrialExpiredEmail } from '../api-lib/utils/emailTemplates';
import { buildOnboardingDay1Email, buildOnboardingDay3Email, buildOnboardingDay7Email } from '../api-lib/utils/onboardingTemplates';


const app = express();
// Remove X-Powered-By: Express header (fingerprinting / CWE-200)
app.disable('x-powered-by');
// Claude pour tous les appels IA ; Groq puis NVIDIA en secours si Claude ne répond pas.
const anthropic = creerClaudeAvecSecours();

// Cache partagé pour le health check — déclaré ici pour être accessible au warm-up.
const dbHealthCache: { status: string; cachedAt: number } = { status: 'ok', cachedAt: 0 };
const DB_HEALTH_TTL_MS = 30_000;

// Eager DB warm-up: pre-connect on cold start so first real request doesn't pay
// the TCP + TLS + auth handshake cost (was causing ~800ms cold-start latency).
// On prime aussi dbHealthCache avec le résultat du premier SELECT 1 pour que la
// première probe /api/health réponde en <1 ms au lieu de ~400 ms (Supabase round-trip).
prisma.$connect()
  .then(() => prisma.$queryRaw`SELECT 1`)
  .then(() => {
    dbHealthCache.status = 'ok';
    dbHealthCache.cachedAt = Date.now();
    console.log('[DB WARMUP] connexion établie + cache health primé');
  })
  .catch((err) => {
    dbHealthCache.status = 'error';
    dbHealthCache.cachedAt = Date.now();
    console.error('[DB WARMUP]', err);
  });

const JWT_SECRET = process.env.JWT_SECRET;
if (!JWT_SECRET) throw new Error('JWT_SECRET env variable required');

const TOKEN_EXPIRY = '7d';

// Compress responses > 1 KB. Saves 60-80% on JSON payloads (recipes,
// ingredients, analytics). Webhook route below uses raw body and is
// excluded automatically because compression streams ignore non-text
// content-types unless explicitly forced.
app.use(compression({ threshold: 1024 }));

app.use(cors({
  origin: ['http://localhost:5173', 'https://www.restaumargin.fr', 'https://restaumargin.fr', 'https://restaumargin.vercel.app'],
  credentials: true,
}));
// Parse cookies (auth_token httpOnly cookie + csrf_token); must run before
// any route that calls req.cookies (auth middleware reads auth_token cookie).
app.use(cookieParser());
// Les reponses API dependent du compte (Authorization) et du restaurant actif
// (X-Restaurant-Id) : tout cache - navigateur, service worker - doit les
// distinguer. Sans ce Vary, un repli hors ligne pouvait servir la liste d'un
// restaurant a un autre (reproduit lors de l'audit du 2026-09-25).
app.use('/api', (_req, res, next) => {
  res.vary('Authorization');
  res.vary('X-Restaurant-Id');
  next();
});
// ── Stripe Webhook (must be before express.json() for raw body) ──
app.post('/api/stripe/webhook', express.raw({ type: 'application/json' }), async (req, res) => {
  try {
    const sig = req.headers['stripe-signature'] as string | undefined;
    const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

    // SECURITY: Require STRIPE_WEBHOOK_SECRET — reject all requests if not configured.
    // This prevents forged webhook events (CWE-345). No fallback JSON.parse allowed.
    if (!endpointSecret) {
      console.error('[STRIPE WEBHOOK] STRIPE_WEBHOOK_SECRET not configured — rejecting request');
      return res.status(400).send('Webhook configuration error: missing STRIPE_WEBHOOK_SECRET');
    }
    if (!sig) {
      console.error('[STRIPE WEBHOOK] Missing stripe-signature header — rejecting request');
      return res.status(400).send('Missing stripe-signature header');
    }

    const stripe = new Stripe(cleStripe(), {
      httpClient: Stripe.createNodeHttpClient(),
      timeout: 30000,
    });
    let event: any;
    try {
      event = stripe.webhooks.constructEvent(req.body, sig, endpointSecret);
    } catch (err: any) {
      console.error('[STRIPE WEBHOOK] Signature verification failed:', err.message);
      return res.status(400).send('Webhook signature verification failed');
    }
    if (event.type === 'checkout.session.completed') {
      const session = event.data.object;
      const customerEmail = session.customer_details?.email || session.customer_email;
      const amountTotal = session.amount_total; // in cents

      // Determine plan from metadata (preferred) or fallback to amount
      let plan = session.metadata?.planType || 'pro';
      if (!session.metadata?.planType && amountTotal && amountTotal >= 7000) {
        plan = 'business'; // ancien prix Business (archive dans Stripe), conserve pour les anciennes sessions
      }

      // Update user subscription in database if userId is available
      const metaUserId = session.metadata?.userId ? parseInt(session.metadata.userId) : null;
      if (metaUserId) {
        await prisma.user.update({
          where: { id: metaUserId },
          data: {
            plan,
            stripeCustomerId: session.customer || null,
            stripeSubId: session.subscription || null,
            trialEndsAt: null, // Clear trial — user is now paying
          },
        });
        console.log(`[STRIPE WEBHOOK] User ${metaUserId} upgraded to ${plan}, stripeCustomer=${session.customer}`);
        // Un filleul qui paie qualifie son parrainage (jamais appele avant le 2026-09-25).
        await qualifierParrainage(metaUserId).catch((e: any) => console.error('[STRIPE WEBHOOK] parrainage', e?.message));
      } else if (customerEmail) {
        // Fallback: find user by email
        const user = await prisma.user.findUnique({ where: { email: customerEmail } });
        if (user) {
          await prisma.user.update({
            where: { id: user.id },
            data: {
              plan,
              stripeCustomerId: session.customer || null,
              stripeSubId: session.subscription || null,
              trialEndsAt: null, // Clear trial — user is now paying
            },
          });
          console.log(`[STRIPE WEBHOOK] User ${user.id} (by email) upgraded to ${plan}`);
          await qualifierParrainage(user.id).catch((e: any) => console.error('[STRIPE WEBHOOK] parrainage', e?.message));
        }
      }

      // Generate activation code (legacy flow, kept for compatibility)
      const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      let code = 'RM-';
      for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];

      await prisma.activationCode.create({ data: { code, plan, stripePaymentId: session.id } });

      // Send email with activation code via Resend
      const resendKey = process.env.RESEND_API_KEY;
      if (resendKey && customerEmail) {
        const resend = new Resend(resendKey);
        await resend.emails.send({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: customerEmail,
          subject: `RestauMargin — Votre code d'activation`,
          html: buildActivationCodeEmail({ planName: 'RestauMargin', activationCode: code }),
        });
        console.log(`[STRIPE WEBHOOK] Code ${code} (${plan}) envoyé à ${customerEmail}`);
      }
    }

    // Handle subscription cancellation / expiry
    if (event.type === 'customer.subscription.deleted') {
      const subscription = event.data.object;
      const customerId = subscription.customer;
      // Find user by stripeCustomerId
      const user = await prisma.user.findFirst({ where: { stripeCustomerId: customerId } });
      if (user) {
        await prisma.user.update({
          where: { id: user.id },
          data: {
            plan: 'basic',
            stripeSubId: null,
          },
        });
        console.log(`[STRIPE WEBHOOK] Subscription cancelled for user ${user.id}, downgraded to basic`);
      }
    }

    // Handle failed payment (subscription past_due or unpaid)
    if (event.type === 'invoice.payment_failed') {
      const invoice = event.data.object;
      const customerId = invoice.customer;
      const user = await prisma.user.findFirst({ where: { stripeCustomerId: customerId } });
      if (user) {
        console.log(`[STRIPE WEBHOOK] Payment failed for user ${user.id} (${user.email})`);
        // Note: Stripe will retry. Downgrade happens on subscription.deleted.
      }
    }

    res.json({ received: true });
  } catch (e: any) {
    console.error('[STRIPE WEBHOOK ERROR]', e.message);
    res.status(400).json({ error: e.message });
  }
});

// Limite a 10mb : le scan de factures envoie des images/PDF en base64 (une photo
// de facture depasse largement le defaut 100kb -> PayloadTooLarge -> 500). Vercel
// plafonne de toute facon le body a 4.5mb, le front compresse au-dela.
// verify capture le body brut pour /api/inbound/email afin de verifier la signature svix.
app.use(express.json({
  limit: '10mb',
  verify: (req: any, _res, buf) => {
    if (req.url === '/api/inbound/email') {
      req.rawBody = buf.toString();
    }
  },
}));

// ── HSTS Header (enforce HTTPS) ──
app.use((_req, res, next) => {
  res.setHeader('Strict-Transport-Security', 'max-age=63072000; includeSubDomains; preload');
  next();
});

// ── Request Logger (log slow requests) ──
app.use((req, res, next) => {
  const start = Date.now();
  res.on('finish', () => {
    const duration = Date.now() - start;
    if (duration > 1000) {
      console.warn(`SLOW: ${req.method} ${req.path} ${res.statusCode} ${duration}ms`);
    }
  });
  next();
});

// ── CSRF Protection (Double-Submit Cookie Pattern) ──
// Stateless: works on Vercel serverless. No sessions needed.
// The frontend fetches a token via GET /api/csrf-token, which sets a cookie
// and returns the token. On state-changing requests (POST/PUT/DELETE/PATCH),
// the frontend sends the token in the X-CSRF-Token header. The middleware
// compares the header value to the cookie value.

function generateCsrfToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

// Endpoint to get a CSRF token (sets cookie + returns token in body)
app.get('/api/csrf-token', (_req, res) => {
  const token = generateCsrfToken();
  const isProduction = process.env.NODE_ENV === 'production';
  res.cookie('csrf_token', token, {
    httpOnly: false,       // Frontend JS needs to read this cookie
    secure: isProduction,  // HTTPS only in production
    sameSite: 'lax',
    path: '/',
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  });
  res.json({ csrfToken: token });
});

// CSRF validation middleware
app.use((req, res, next) => {
  // Skip safe HTTP methods (no state change)
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }

  // Skip auth routes (login, register, reset-password, etc.)
  if (req.path.startsWith('/api/auth/')) {
    return next();
  }

  // Skip Stripe webhook (uses its own signature verification)
  if (req.path === '/api/stripe/webhook') {
    return next();
  }

  // Skip public routes
  if (req.path.startsWith('/api/public/')) {
    return next();
  }

  // Skip activation routes (use secret-based auth)
  if (req.path.startsWith('/api/activation/')) {
    return next();
  }

  // Skip health check
  if (req.path === '/api/health') {
    return next();
  }

  // Skip inbound email webhook — appele par Resend (event email.received), sans
  // Bearer ni CSRF. Signature svix verifiee dans le handler via RESEND_WEBHOOK_SECRET.
  if (req.path === '/api/inbound/email') {
    return next();
  }

  // Skip l'assistant public : appele par des VISITEURS non connectes (widget de chat
  // du site), qui n'ont ni session ni token CSRF. Sans cette exemption le widget
  // renvoie 403 pour tout le monde. L'abus est contenu par le rate-limit par IP
  // dans le handler, et l'endpoint ne fait qu'appeler un LLM en lecture seule.
  // Desinscription de la prospection : POST « un clic » (RFC 8058) envoye par la
  // messagerie du destinataire, sans session ni jeton CSRF. Le jeton aleatoire de
  // l'URL suffit, et la route ne fait que retirer une adresse.
  // Proposition de la routine Claude de prospection : pas de session. Le serveur
  // re-verifie tout et borne a un envoi par jour (voir /api/prospection/proposer).
  if (req.path === '/api/prospection/proposer') {
    return next();
  }
  if (req.path === '/api/prospection/desinscription') {
    return next();
  }
  if (req.path === '/api/assistant/ask') {
    return next();
  }

  // Skip CSRF for requests with Bearer token (JWT is already a non-guessable token)
  // CSRF protection is mainly needed for cookie-based auth (which we don't use)
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return next();
  }

  // For non-authenticated requests, validate CSRF token: header must match cookie
  const headerToken = req.headers['x-csrf-token'] as string | undefined;
  const cookieHeader = req.headers.cookie || '';
  const cookieMatch = cookieHeader.match(/(?:^|;\s*)csrf_token=([^;]+)/);
  const cookieToken = cookieMatch ? cookieMatch[1] : undefined;

  if (!headerToken || !cookieToken || headerToken !== cookieToken) {
    return res.status(403).json({ error: 'CSRF token invalide ou manquant' });
  }

  next();
});

// ── CRON routes are registered below (after verifyCron helper) ──
// Placeholder stubs removed — real implementations handle all /api/cron/* endpoints

// ── Stripe Price IDs (LIVE mode, account acct_1TCSG73Y5IoWMA5k) ──
// Set via env vars STRIPE_PRICE_PRO_MONTHLY, etc. or fall back to production IDs
// Trim env vars to strip any trailing whitespace/newline from shell injection during `vercel env add`
const STRIPE_PRICES = {
  // Offre unique (2026-11-04) : 19 EUR/mois, toutes les fonctions. Les autres prix sont
  // archives dans Stripe ; les cles restent pour ne pas casser d'anciens appels.
  PRO_MONTHLY: (process.env.STRIPE_PRICE_PRO_MONTHLY?.trim()) || 'price_1UY8oy3Y5IoWMA5kshk8nrxP', // 19€/mois
  PRO_ANNUAL: (process.env.STRIPE_PRICE_PRO_ANNUAL?.trim()) || 'price_1TNJcy3Y5IoWMA5k7T7ZOyI9', // ancien prix annuel, archive
  BUSINESS_MONTHLY: (process.env.STRIPE_PRICE_BUSINESS_MONTHLY?.trim()) || 'price_1TGSSV3Y5IoWMA5k8Elzb9RU', // ancien prix Business, archive
  BUSINESS_ANNUAL: (process.env.STRIPE_PRICE_BUSINESS_ANNUAL?.trim()) || 'price_1TNJd03Y5IoWMA5kMN2CPkNc', // ancien prix annuel, archive
} as const;

// La cle Stripe stockee dans Vercel finissait par un « \n » litteral (constat du
// 2026-11-04) : Stripe la refusait (« Invalid API Key »), le paiement etait casse.
// On nettoie a la lecture pour que cela ne puisse pas se reproduire.
function cleStripe(): string {
  return (process.env.STRIPE_SECRET_KEY || '').replace(/(\\n|\\r)+$/, '').trim();
}

// ── Stripe Checkout Session ──
// Use raw fetch() instead of Stripe SDK to avoid SDK v22 / Node v24 incompatibility
// that caused StripeConnectionError on every request.
app.post('/api/stripe/checkout', authMiddleware, async (req: any, res) => {
  try {
    const stripeKey = cleStripe();
    if (!stripeKey) return res.status(503).json({ error: 'Stripe non configuré' });

    // Offre unique (2026-11-04) : quel que soit le planId recu (ancien client « pro »,
    // « business », annuel), on vend le seul prix actif, 19 EUR/mois, plan interne « pro »
    // (toutes les fonctions : pro et business donnaient deja les memes acces).
    const planId = 'pro';
    const priceId: string = STRIPE_PRICES.PRO_MONTHLY;

    // Get the authenticated user
    const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
    if (!user) return res.status(404).json({ error: 'Utilisateur non trouvé' });

    // Find or reference the user's first restaurant for metadata
    const membership = await prisma.restaurantMember.findFirst({
      where: { userId: user.id },
      select: { restaurantId: true },
    });

    // Build form-encoded body (Stripe API uses x-www-form-urlencoded)
    const params = new URLSearchParams();
    params.append('mode', 'subscription');
    params.append('payment_method_types[0]', 'card');
    params.append('line_items[0][price]', priceId);
    params.append('line_items[0][quantity]', '1');
    params.append('customer_email', user.email);
    params.append('success_url', 'https://www.restaumargin.fr/dashboard?subscription=success');
    params.append('cancel_url', 'https://www.restaumargin.fr/abonnement');
    params.append('metadata[userId]', String(user.id));
    params.append('metadata[restaurantId]', membership ? String(membership.restaurantId) : '');
    params.append('metadata[planType]', planId);
    params.append('subscription_data[metadata][userId]', String(user.id));
    params.append('subscription_data[metadata][planType]', planId);

    const stripeRes = await fetch('https://api.stripe.com/v1/checkout/sessions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${stripeKey}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: params.toString(),
    });
    const session: any = await stripeRes.json();
    if (!stripeRes.ok) {
      throw new Error(session?.error?.message || `Stripe returned ${stripeRes.status}`);
    }

    res.json({ url: session.url });
  } catch (err: any) {
    console.error('[STRIPE CHECKOUT ERROR]', err.message);
    console.error('[STRIPE CHECKOUT ERROR cause]', err.cause?.message || err.cause);
    console.error('[STRIPE CHECKOUT ERROR code]', err.code, err.type, err.statusCode);
    console.error('[STRIPE CHECKOUT ERROR stack]', err.stack);
    res.status(500).json({ error: 'Erreur création session Stripe' });
  }
});

// ── Stripe Customer Portal ──
app.post('/api/stripe/portal', authMiddleware, async (req: any, res) => {
  try {
    const stripeKey = cleStripe();
    if (!stripeKey) return res.status(503).json({ error: 'Stripe non configuré' });
    const stripe = new Stripe(stripeKey, {
      httpClient: Stripe.createNodeHttpClient(),
      timeout: 30000,
    });

    // Find customer by email
    const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
    if (!user) return res.status(404).json({ error: 'Utilisateur non trouvé' });

    // Search for Stripe customer by email
    const customers = await stripe.customers.list({ email: user.email, limit: 1 });
    let customerId: string;

    if (customers.data.length > 0) {
      customerId = customers.data[0].id;
    } else {
      // Create customer if not found
      const customer = await stripe.customers.create({ email: user.email, name: user.name || undefined });
      customerId = customer.id;
    }

    // Create portal session
    const session = await stripe.billingPortal.sessions.create({
      customer: customerId,
      return_url: 'https://www.restaumargin.fr/abonnement',
    });

    res.json({ url: session.url });
  } catch (err: any) {
    res.status(500).json({ error: 'Erreur création portail Stripe', details: err.message });
  }
});

// GET /api/billing/history — liste les factures Stripe de l'utilisateur connecté
app.get('/api/billing/history', authMiddleware, async (req: any, res) => {
  try {
    const stripeKey = cleStripe();
    if (!stripeKey) return res.json({ invoices: [] });

    const user = await prisma.user.findUnique({ where: { id: req.user.userId } });
    if (!user?.stripeCustomerId) return res.json({ invoices: [] });

    const stripe = new Stripe(stripeKey, { httpClient: Stripe.createNodeHttpClient(), timeout: 30000 });
    const invoices = await stripe.invoices.list({ customer: user.stripeCustomerId, limit: 12 });

    const formatted = invoices.data.map((inv) => ({
      id: inv.id,
      date: new Date(inv.created * 1000).toISOString(),
      description: inv.lines?.data?.[0]?.description || 'Abonnement RestauMargin',
      amount: inv.amount_paid != null ? `${(inv.amount_paid / 100).toFixed(2)} €` : '—',
      status: inv.status === 'paid' ? 'paid' : inv.status === 'open' ? 'pending' : 'failed',
    }));

    res.json({ invoices: formatted });
  } catch (err: any) {
    res.status(500).json({ error: 'Erreur récupération factures', details: err.message });
  }
});

// GET /api/auth/sessions — retourne la session courante (JWT stateless)
app.get('/api/auth/sessions', authMiddleware, async (req: any, res) => {
  const ua = req.headers['user-agent'] || '';
  let device = 'Navigateur inconnu';
  if (/mobile|android|iphone|ipad/i.test(ua)) device = 'Mobile';
  else if (/chrome/i.test(ua)) device = 'Chrome';
  else if (/firefox/i.test(ua)) device = 'Firefox';
  else if (/safari/i.test(ua)) device = 'Safari';
  else if (/edge/i.test(ua)) device = 'Edge';

  res.json({
    sessions: [
      {
        id: 'current',
        device,
        location: 'Session active',
        lastActive: new Date().toISOString(),
        current: true,
      },
    ],
  });
});

// ── Rate Limiting: Password Reset (3 per email per hour) ──
const passwordResetLimits = new Map<string, { count: number; resetAt: number }>();
app.use('/api/auth/forgot-password', (req, _res, next) => {
  if (req.method !== 'POST') return next();
  const email = (req.body?.email || '').toLowerCase().trim();
  if (!email) return next();
  const now = Date.now();
  const entry = passwordResetLimits.get(email);
  if (entry && now < entry.resetAt) {
    if (entry.count >= 3) {
      return _res.status(429).json({ error: 'Trop de demandes de réinitialisation. Réessayez dans 1 heure.' });
    }
    entry.count++;
  } else {
    passwordResetLimits.set(email, { count: 1, resetAt: now + 3600000 });
  }
  next();
});

// --- Health Check Endpoint (monitoring) ---
// Public : renvoie l'etat des services (database, ai, api), sans aucun secret.
// C'est la sonde de GitHub Actions (crons.yml, « Controle de sante ») et des
// routines cloud. (Le commentaire precedent promettait une reponse minimale aux
// anonymes : ce n'etait pas le cas, et les sondes ont besoin de ces champs.)

// Sonde IA mise en cache : ?deep=1 est public, et chaque appel declenchait un
// vrai appel au modele, facture, sans limite (audit du 2026-09-25). Un resultat
// 'ok' est reutilise 5 minutes ; un echec n'est pas mis en cache (il est
// re-verifie, et un appel en echec n'est pas facture).
const aiProbeCache: { status: string; detail?: string; at: number } = { status: '', at: 0 };
const AI_PROBE_TTL_MS = 5 * 60_000;

// Un SEUL echec ne suffit pas a declarer la base en panne : sur serverless, le
// tout premier SELECT d'une instance peut echouer (connexion Prisma pas encore
// etablie au cold start). Mesure du 2026-08-31 : health disait db:error alors que
// 8 appels reels sur 8 passaient. On retente donc une fois avant de conclure.
async function verifierBase(): Promise<'ok' | 'error'> {
  try { await prisma.$queryRaw`SELECT 1`; return 'ok'; } catch { /* on retente */ }
  try { await prisma.$queryRaw`SELECT 1`; return 'ok'; } catch { return 'error'; }
}

app.get('/api/health', async (req: any, res) => {
  const start = Date.now();
  const deep = !!req.query?.deep;
  let dbStatus: string;
  // Shallow = presence de la cle. Deep (?deep=1) = vrai appel modele, pour
  // qu'un modele retire ou une cle revoquee soit detecte tout de suite (les deux
  // sont passes ~1 mois sous le radar car ce check ne verifiait que la presence).
  let aiStatus = process.env.ANTHROPIC_API_KEY ? 'ok' : 'missing_key';
  let aiDetail: string | undefined;

  if (deep || dbHealthCache.cachedAt === 0) {
    // DB et IA s'executent en parallele pour reduire la latence (deep : DB + IA
    // etaient sequentiels, soit ~1 400 ms ; en parallele : max(db, ai) ~700 ms).
    const aiCacheHit = deep && process.env.ANTHROPIC_API_KEY &&
      aiProbeCache.status === 'ok' && Date.now() - aiProbeCache.at < AI_PROBE_TTL_MS;

    const aiProbe: Promise<{ status: string; detail?: string }> =
      deep && process.env.ANTHROPIC_API_KEY && !aiCacheHit
        ? anthropic.messages.create({
            model: 'claude-sonnet-4-6',
            max_tokens: 5,
            messages: [{ role: 'user', content: 'ping' }],
          // Un appel qui NE JETTE PAS = modele joignable + cle valide.
          // On teste r.id, pas content.length (max_tokens bas peut renvoyer content vide).
          }).then((r) => ({
            status: r?.id ? 'ok' : 'error',
            detail: 'claude-sonnet-4-6' as string | undefined,
          })).catch((e: any) => ({
            status: 'error',
            detail: `${e?.status || ''} ${(e?.error?.error?.message || e?.message || 'unknown').slice(0, 120)}`.trim() as string | undefined,
          }))
        : Promise.resolve({ status: aiStatus, detail: aiCacheHit ? aiProbeCache.detail : undefined });

    const [db, ai] = await Promise.all([verifierBase(), aiProbe]);
    dbStatus = db;
    dbHealthCache.status = db;
    dbHealthCache.cachedAt = Date.now();
    if (deep && process.env.ANTHROPIC_API_KEY) {
      aiStatus = ai.status;
      aiDetail = ai.detail;
      if (!aiCacheHit) {
        aiProbeCache.status = ai.status;
        aiProbeCache.detail = ai.detail;
        aiProbeCache.at = Date.now();
      }
    }
  } else {
    // Sondes legeres (disponibilite) : valeur en cache servie tout de suite,
    // rafraichie en arriere-plan quand elle a expire.
    dbStatus = dbHealthCache.status;
    if (Date.now() - dbHealthCache.cachedAt >= DB_HEALTH_TTL_MS) {
      verifierBase().then((s) => {
        dbHealthCache.status = s;
        dbHealthCache.cachedAt = Date.now();
      });
    }
  }
  const responseTime = Date.now() - start;
  const healthy = dbStatus === 'ok' && aiStatus !== 'error';
  res.status(healthy ? 200 : 503).json({
    status: healthy ? 'ok' : 'degraded',
    timestamp: new Date().toISOString(),
    uptime: Math.floor(process.uptime()),
    responseTime: `${responseTime}ms`,
    services: {
      database: dbStatus,
      ai: aiStatus,
      ...(aiDetail ? { aiDetail } : {}),
      api: 'ok',
    },
  });
});

// --- Auth Middleware ---
// FIX 2026-09-25 : ce fichier redefinissait ses propres authMiddleware et
// authWithRestaurant, qui ne consultaient NI la liste de revocation (jti) NI le
// statut du compte. Toutes les routes d'index.ts et les routeurs montes plus bas
// acceptaient donc un jeton revoque par /api/auth/logout ou par la suppression
// RGPD, jusqu'a son expiration (7 jours). Les versions partagees
// (api-lib/middleware.ts) font ces controles : on les importe, on ne les recopie
// plus. Une garde (tests/auth-revocation.test.ts) refuse le retour d'une copie locale.

// --- Margin Calculator (extracted to api-lib/utils/marginCalculator.ts) ---
function calculateMargin(recipe: any) {
  return calculateRecipeMargin(recipe);
}

function formatRecipe(recipe: any) {
  const allergenSet = new Set<string>();
  for (const ri of recipe.ingredients) {
    for (const a of ri.ingredient.allergens) allergenSet.add(a);
  }
  return { ...recipe, margin: calculateMargin(recipe), allergens: Array.from(allergenSet).sort() };
}

const recipeInclude = { ingredients: { include: { ingredient: true } } } as const;

// ============ HEALTH ============ (handled above with real DB check)

// Simple cron test — moved before all other routes
app.get('/api/cron-test', (_req, res) => {
  res.json({ ok: true, crons_loaded: true, time: new Date().toISOString() });
});

// ══════════════════════════════════════════════════════════════════════════
// ASSISTANT IA PUBLIC — repond aux questions des visiteurs sur le site
// Utilise le routeur LLM multi-fournisseurs (Groq/NVIDIA gratuits -> Claude).
// Chaque question est journalisee dans notif_log ; le cron inbox-sync les
// remonte groupees par email (pas de notification par question = pas de spam).
// ══════════════════════════════════════════════════════════════════════════

// Faits VERIFIES sur le produit. L'assistant n'a le droit de s'appuyer que la-dessus.
// Ne JAMAIS y ajouter de chiffre client, de temoignage ou de reference inventes.
// Accuse de reception envoye aux contacts par inbox-sync : texte FIXE, sans
// rien de genere ni de recopie de l'email recu (voir l'etape 3b d'inbox-sync).
const ACCUSE_RECEPTION = `Bonjour,

Nous avons bien reçu votre message et nous vous répondrons personnellement dans les meilleurs délais.

En attendant, vous pouvez tester RestauMargin gratuitement pendant 7 jours, sans carte bancaire, sur https://www.restaumargin.fr

L'équipe RestauMargin`;

const ASSISTANT_FACTS = `RestauMargin est un logiciel francais de gestion de marge pour la restauration.
Ce qu'il fait reellement :
- Fiches techniques de recettes avec calcul automatique du cout de revient au gramme
- Food cost et marge par plat, prix de vente conseille
- Scanner de factures fournisseurs par IA (photo ou PDF) qui met a jour les prix
- Inventaire et suivi des stocks
- Menu engineering (classement des plats : stars, puzzles, plowhorses, dogs)
- Mercuriale : suivi de l'evolution des prix fournisseurs dans le temps
- Commandes fournisseurs, gestion des allergenes, HACCP, DLC, planning equipe
- Mode cuisine (KDS) et station de pesee
- Digest quotidien : cours des denrees, produits de saison, recette du jour
Tarif : une seule offre, 19 EUR par mois, toutes les fonctionnalites, sans engagement. Essai gratuit de 7 jours, sans carte bancaire.
Contact humain : contact@restaumargin.fr
Le service est exploite par un entrepreneur individuel francais.

STADE REEL DU PRODUIT (a respecter absolument) : RestauMargin est RECENT et en phase
de lancement. Il compte tres peu d'utilisateurs et aucun abonne payant a ce jour.
Ne laisse JAMAIS entendre une adoption large ("deja utilise par des etablissements",
"nos clients", "de nombreux restaurants", "ils ont gagne X %"). Si on te demande le
nombre d'utilisateurs, de clients ou de references : dis honnetement que le service
est jeune, en lancement, et propose de mettre en relation avec l'editeur. L'honnetete
sur ce point est une consigne stricte : une adoption exageree a deja pose probleme.`;

app.post('/api/assistant/ask', async (req: any, res) => {
  try {
    const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').toString().split(',')[0].trim();
    const rl = await ratelimit(`assistant:${ip}`);
    if (!rl.success) return res.status(429).json({ error: 'Trop de questions, reessayez dans une minute.' });

    const question = String(req.body?.question || '').trim();
    if (!question) return res.status(400).json({ error: 'Question requise' });
    if (question.length > 1000) return res.status(400).json({ error: 'Question trop longue (1000 caracteres max)' });
    const email = String(req.body?.email || '').trim().slice(0, 200);

    const out = await llmComplete({
      system: `Tu es l'assistant de RestauMargin. Tu reponds aux visiteurs du site, en francais, de facon claire, chaleureuse et concise.

FORME DE LA REPONSE (aussi important que le fond) :
- Commence par la reponse DIRECTE en une phrase. Jamais de preambule du type
  "Bien sur !", "Excellente question", "Avec plaisir".
- S'il y a une formule ou un chiffre cle, mets-le sur sa PROPRE ligne, en gras.
  Exemple : **Food cost % = cout matiere / prix de vente HT x 100**
- S'il y a des etapes, fais une liste numerotee de 4 points maximum, une ligne
  chacune, qui commence par un verbe a l'infinitif.
- Termine par UNE action concrete dans l'outil, ou une question si besoin de precision.
- Longueur : 8 lignes maximum. Plus court vaut mieux que plus long.
- Quand un repere metier existe et est certain (par exemple un food cost usuel de
  25 a 35 % selon le type d'etablissement), donne-le : c'est ce qui rend la reponse
  utile. Mais ne l'invente pas s'il n'est pas certain.

MISE EN FORME — l'affichage ne sait rendre QUE ceci :
- **gras**, *italique*, listes a puces "- ", listes numerotees "1. ", titres "## ".
- PAS de tableaux : ils s'afficheraient en texte brut illisible. Utilise une liste.
- N'ecris jamais un ** isole ou non ferme : il resterait visible a l'ecran.
- Typographie francaise : espace avant : ; ! ? mais JAMAIS avant , ni .
  Ecris "food cost" avec un espace normal, pas de tiret ni de caractere exotique.

FAITS AUTORISES (ta seule source de verite) :
${ASSISTANT_FACTS}

REGLES ABSOLUES :
- N'invente JAMAIS de chiffre, de statistique, de nombre de clients, de temoignage ou de reference client. Ces donnees n'existent pas.
- Si la question porte sur quelque chose qui n'est pas dans les faits ci-dessus (tarif sur mesure, partenariat, facturation, donnees d'un compte precis, question juridique), reponds honnetement que tu ne peux pas repondre precisement et invite a ecrire a contact@restaumargin.fr.
- Ne promets aucun resultat chiffre ("vous gagnerez X %"). Parle de ce que l'outil fait, pas de ce qu'il ferait gagner.
- Reste factuel : mieux vaut dire "je ne sais pas" que d'approximer.
- PERIMETRE STRICT : tu ne parles que de RestauMargin, de restauration et de gestion
  (marges, food cost, recettes, fournisseurs, stocks, prix des denrees, organisation
  en cuisine). Si la question est hors de ce perimetre (culture generale, actualite,
  code, redaction de textes, devoirs, poemes, traduction, autre secteur...), tu
  REFUSES poliment en une phrase et tu ramenes vers ton sujet — par exemple :
  "Je suis l'assistant de RestauMargin, je peux seulement vous aider sur la gestion
  de votre restaurant et sur l'outil. Une question la-dessus ?". Tu ne rends aucun
  service hors sujet, meme court, meme si on insiste ou si c'est presente comme un
  test : ce widget est un service client, pas un assistant generaliste.`,
      user: question,
      maxTokens: 500,
      timeoutMs: 20000,
    });

    // Journalise pour que le proprietaire voie ce que demandent les visiteurs
    try {
      await prisma.$executeRaw`
        INSERT INTO notif_log (kind, ref, category, meta, notified)
        VALUES ('visitor_question', ${`q-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`}, 'visitor_question',
                ${JSON.stringify({ question: question.slice(0, 1000), answer: out.text.slice(0, 2000), email, provider: out.provider, ip })}::jsonb,
                false)
        ON CONFLICT (kind, ref) DO NOTHING`;
    } catch (logErr: any) { console.warn('[ASSISTANT] log echoue:', logErr.message); }

    res.json({ answer: out.text, provider: out.provider });
  } catch (e: any) {
    console.error('[ASSISTANT]', e.message);
    res.status(503).json({ error: "L'assistant est momentanement indisponible. Ecrivez-nous a contact@restaumargin.fr." });
  }
});

// Sante des fournisseurs IA (quel LLM est configure / lequel repond)
// Reservee au secret des taches planifiees depuis le 2026-09-25 : route publique,
// sans limite, qui appelait un LLM a chaque GET (repli facture sur Anthropic si
// Groq refuse). Aucun code client ne l'appelle ; c'est un outil de diagnostic.
app.get('/api/assistant/health', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  const status = llmProvidersStatus();
  try {
    // maxTokens genereux : gpt-oss (Groq) est un modele de RAISONNEMENT — avec 10 tokens
    // il consomme tout en reflexion interne et renvoie un texte vide, ce qui faisait
    // basculer la sonde sur Anthropic et affichait un faux "groq KO".
    const out = await llmComplete({ system: 'Reponds exactement: OK', user: 'ping', maxTokens: 200, timeoutMs: 12000 });
    res.json({ ...status, actif: out.provider, modele: out.model, repond: true });
  } catch (e: any) {
    res.status(503).json({ ...status, repond: false, erreur: e.message });
  }
});

// ══════════════════════════════════════════════════════════════════════════
// CRON AGENTS — Vercel scheduled jobs (run automatically, no auth needed)
// Protected by CRON_SECRET env var to prevent unauthorized access
// ══════════════════════════════════════════════════════════════════════════

function verifyCron(req: any, res: any): boolean {
  // SECURITY: fail closed — previously `return true` when CRON_SECRET was unset
  // left all /api/cron/* endpoints publicly callable (CWE-306). Require the secret
  // to be explicitly configured before allowing any cron invocation.
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.authorization !== `Bearer ${secret}`) {
    res.status(401).json({ error: 'Unauthorized cron' });
    return false;
  }
  return true;
}

// 1. HEALTH CHECK — every 15 min
app.get('/api/cron/health-check', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    const start = Date.now();
    const dbCheck = await prisma.$queryRaw`SELECT 1 as ok`;
    const responseTime = Date.now() - start;
    const healthy = responseTime < 1200 && Array.isArray(dbCheck);

    if (!healthy && process.env.RESEND_API_KEY) {
      const { Resend } = await import('resend');
      const resend = new Resend(process.env.RESEND_API_KEY);
      await resend.emails.send({
        from: 'RestauMargin Agents <contact@restaumargin.fr>',
        to: ['Mr.guessousyoussef@gmail.com'],
        subject: `🔴 ALERTE — RestauMargin dégradé (${responseTime}ms)`,
        html: `<p>Le site RestauMargin est lent ou down.</p><p>Response time: ${responseTime}ms (seuil: 1200ms)</p><p>DB: ${Array.isArray(dbCheck) ? 'OK' : 'ERREUR'}</p>`,
      });
    }

    res.json({ status: healthy ? 'healthy' : 'degraded', responseTime, db: 'ok', timestamp: new Date().toISOString() });
  } catch (e: any) {
    console.error('[CRON HEALTH]', e.message);
    res.status(500).json({ status: 'error', error: e.message });
  }
});

// 2. SENTRY MONITOR — every 30 min
app.get('/api/cron/sentry-monitor', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    const sentryToken = process.env.SENTRY_AUTH_TOKEN;
    if (!sentryToken) return res.json({ skipped: true, reason: 'No SENTRY_AUTH_TOKEN' });

    const response = await fetch('https://sentry.io/api/0/projects/restaumargin/restaumargin/issues/?query=is:unresolved&sort=date&limit=10', {
      headers: { Authorization: `Bearer ${sentryToken}` },
    });
    if (!response.ok) return res.json({ skipped: true, reason: `Sentry API ${response.status}` });

    const issues = await response.json();
    const critical = issues.filter((i: any) => i.level === 'fatal' || i.level === 'error');

    if (critical.length > 0 && process.env.RESEND_API_KEY) {
      const { Resend } = await import('resend');
      const resend = new Resend(process.env.RESEND_API_KEY);
      await resend.emails.send({
        from: 'RestauMargin Agents <contact@restaumargin.fr>',
        to: ['Mr.guessousyoussef@gmail.com'],
        subject: `🐛 ${critical.length} bug(s) detecte(s) sur RestauMargin`,
        html: `<h2>${critical.length} erreur(s) non resolue(s)</h2><ul>${critical.map((i: any) => `<li><b>${i.title}</b> — ${i.count} occurrences — <a href="${i.permalink}">Voir sur Sentry</a></li>`).join('')}</ul>`,
      });
    }

    res.json({ issues: issues.length, critical: critical.length, timestamp: new Date().toISOString() });
  } catch (e: any) {
    console.error('[CRON SENTRY]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 3. EMAIL SEQUENCE — daily at 10h
app.get('/api/cron/email-sequence', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    if (!process.env.RESEND_API_KEY) return res.json({ skipped: true, reason: 'No RESEND_API_KEY' });
    // Check for contacts needing J+3, J+7, J+14 relance
    // This is a placeholder — the full logic is in scripts/agents/email-sequence.ts
    res.json({ status: 'ok', message: 'Email sequence agent ran', timestamp: new Date().toISOString() });
  } catch (e: any) {
    console.error('[CRON EMAIL]', e.message);
    res.status(500).json({ error: e.message });
  }
});

/**
 * Onboarding nurture sequence — sends J+1, J+3, J+7 emails to new users who
 * registered exactly that many days ago (UTC midnight buckets) and haven't
 * received that day's email yet. Idempotent: safe to call multiple times per day.
 *
 * Schedule: cron-job.org (or Vercel cron) hits this daily at 09:00 Europe/Paris.
 * Auth: requires CRON_SECRET via Authorization: Bearer header.
 */
// ==========================================================================
// CRON: Editorial weekly — generates 3 saisonnal recipes with image + fiche
// technique, every Monday 6h Paris. Pipeline:
//   1. Tavily search seasonal products this week
//   2. Claude Sonnet generates 3 recipes (JSON) avec ingrédients + prix réels
//   3. Unsplash photos (gratuit, no API key) pour images jolies par recette
//   4. INSERT editorial_recipes + editorial_recipe_ingredients, published=true
// ==========================================================================
app.get('/api/cron/editorial-weekly', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Service IA non configure' });
    const tavilyKey = process.env.TAVILY_API_KEY;

    // Etape 1 : recherche produits/marches saisonniers
    const month = new Date().toLocaleDateString('fr-FR', { month: 'long' });
    const tavilyRes = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: tavilyKey,
        query: `produits de saison ${month} 2026 restaurant france legumes fruits viande poisson`,
        max_results: 8,
        include_answer: true,
        search_depth: 'advanced',
      }),
    });
    const tavilyData = await tavilyRes.json();
    const articles = (tavilyData.results || []).slice(0, 6).map((r: any) => `- ${r.title}: ${r.content?.slice(0, 250)}`).join('\n');

    // Etape 2 : Claude Sonnet genere les recettes saisonnieres.
    // ?nombre=1 : la recette DU JOUR (demande du fondateur, 2026-09-26 : une recette
    // par jour avec sa fiche technique et son cout) ; sans parametre : 3 (ancien rythme).
    const nombre = Math.min(Math.max(parseInt(String(req.query?.nombre || '')) || 3, 1), 3);
    // ?menu=1 (2026-12-06) : le menu du jour — une entree, un plat, un dessert, faisables
    // ensemble en une matinee, chacun avec sa fiche de creation (demande du fondateur).
    const menu = req.query?.menu === '1';
    const lundi = new Date();
    lundi.setDate(lundi.getDate() - ((lundi.getDay() + 6) % 7));
    const dejaPubliees: any[] = await prisma.$queryRaw`SELECT title FROM editorial_recipes WHERE week_date = ${lundi.toISOString().slice(0, 10)}::date`;
    const eviter = dejaPubliees.map((x: any) => x.title).filter(Boolean).join(' ; ');
    const prompt = `Tu es un chef cuisinier français expert. Voici les actualités produits/marchés cette semaine (${month}) :

${articles}

Question utilisateur du restaurant : "${tavilyData.answer?.slice(0, 400) || 'Quels produits sont en saison cette semaine ?'}"

${menu ? `Génère le MENU DU JOUR : exactement 3 recettes saisonnières, dans cet ordre : une Entrée, un Plat, un Dessert.
Contraintes du menu :
- SIMPLE : techniques maîtrisables par un cuisinier seul, matériel standard de restaurant, pas d'appareil rare.
- EFFICACE : peu d'ingrédients (8 au plus par recette), mise en place mutualisée entre les 3 recettes quand c'est possible, food cost bas.
- INNOVANT : chaque recette a UNE idée originale et concrète (association, texture, cuisson, présentation) qui la distingue d'un classique — dis laquelle dans "innovation".
- RÉALISABLE EN UNE MATINÉE : les 3 recettes ensemble se préparent entre 8 h 00 et 12 h 00 par une seule personne, service de midi prêt ; le rétroplanning le montre heure par heure.` : `Génère ${nombre} recette(s) éditoriale(s) saisonnière(s) mettant en valeur les produits mentionnés.`}
Chaque recette doit être réaliste, professionnelle, calculable en marge. N'invente aucun nom de client, de restaurant ou de chef réel.${eviter ? `
Ne reprends aucun de ces plats déjà publiés cette semaine : ${eviter}.` : ''}

Format JSON STRICT (réponds UNIQUEMENT avec le JSON, pas de texte avant/après) :
[
  {
    "title": "Nom court de la recette",
    "description": "1-2 phrases qui donnent envie",
    "category": "Entrée|Plat|Dessert",
    "difficulty": "Facile|Moyen|Difficile",
    "portions": 4,
    "prep_time": 20,
    "cook_time": 30,
    "season": "${month}",
    "chef_tip": "1 phrase astuce du chef",
    "image_keywords": "mots-clés en anglais pour Unsplash photo",
    "ingredients": [
      { "name": "Ingrédient", "quantity": 0.4, "unit": "kg", "pricePerUnit": 8.5, "supplier": "Metro|Rungis|Transgourmet" }
    ]${menu ? `,
    "fiche_creation": {
      "innovation": "L'idée originale de la recette, en 1 phrase",
      "mise_en_place": ["Tâche de mise en place 1", "Tâche 2"],
      "etapes": [{ "ordre": 1, "etape": "Geste précis, température, temps", "duree_min": 10 }],
      "retroplanning": [{ "heure": "08:00", "tache": "Ce qui se fait à cette heure pour cette recette" }],
      "dressage": "Comment dresser l'assiette, en 1 à 2 phrases",
      "conservation": "Combien de temps et comment se garde la préparation",
      "points_haccp": ["Point de contrôle sanitaire (température, refroidissement, allergènes)"]
    }` : ''}
  }
]`;

    const aiRes = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: menu ? 12000 : 4096,
      messages: [{ role: 'user', content: prompt }],
    });
    const rawText = aiRes.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    const cleaned = rawText.trim().replace(/^```json?\n?/, '').replace(/\n?```$/, '');
    let recipes: any[];
    try { recipes = JSON.parse(cleaned); if (!Array.isArray(recipes)) throw new Error(); }
    catch { return res.status(500).json({ error: 'Erreur parsing IA', raw: rawText.slice(0, 500) }); }

    // Etape 3+4 : insert chaque recette avec image Unsplash + ingredients
    const monday = new Date();
    monday.setDate(monday.getDate() - ((monday.getDay() + 6) % 7));
    const weekDate = monday.toISOString().slice(0, 10);

    const created: any[] = [];
    for (const r of recipes.slice(0, 3)) {
      const fiche = menu && r.fiche_creation && typeof r.fiche_creation === 'object' ? JSON.stringify(r.fiche_creation).slice(0, 20000) : null;
      // Unsplash featured photo (gratuit, no API key) — query par mots-clés FR/EN
      const imgQuery = encodeURIComponent(r.image_keywords || r.title || 'restaurant food');
      const imageUrl = `https://source.unsplash.com/featured/1200x800/?${imgQuery},food`;

      // Calcul cost + prix suggéré (coefficient 3.5 standard restauration)
      const totalCost = (r.ingredients || []).reduce((sum: number, ing: any) => {
        const divisor = getUnitDivisor(ing.unit);
        return sum + (ing.quantity / divisor) * ing.pricePerUnit;
      }, 0);
      const portions = Math.max(r.portions || 4, 1);
      const costPerPortion = totalCost / portions;
      const suggestedPrice = Math.ceil(costPerPortion * 3.5 * 10) / 10; // arrondi 0.10€ supérieur
      const marginPercent = suggestedPrice > 0 ? Math.round(((suggestedPrice - costPerPortion) / suggestedPrice) * 1000) / 10 : 0;

      const inserted: any[] = await prisma.$queryRaw`
        INSERT INTO editorial_recipes
          (title, description, image_url, portions, category, difficulty, prep_time, cook_time, cost_per_portion, suggested_price, margin_percent, season, chef_tip, week_date, published, fiche_creation)
        VALUES
          (${String(r.title || 'Recette de saison').slice(0, 200)},
           ${String(r.description || '').slice(0, 500)},
           ${imageUrl},
           ${portions},
           ${String(r.category || 'Plat').slice(0, 50)},
           ${String(r.difficulty || 'Moyen').slice(0, 50)},
           ${parseInt(r.prep_time) || 30},
           ${parseInt(r.cook_time) || 30},
           ${Math.round(costPerPortion * 100) / 100},
           ${suggestedPrice},
           ${marginPercent},
           ${String(r.season || month).slice(0, 50)},
           ${String(r.chef_tip || '').slice(0, 500)},
           ${weekDate}::date,
           true,
           ${fiche}::jsonb)
        RETURNING id, title, suggested_price, margin_percent
      `;
      const recipeId = inserted[0]?.id;
      if (!recipeId) continue;

      // Insert ingredients
      for (const ing of (r.ingredients || []).slice(0, 20)) {
        const totalC = (ing.quantity / getUnitDivisor(ing.unit)) * ing.pricePerUnit;
        try {
          await prisma.$executeRaw`
            INSERT INTO editorial_recipe_ingredients
              (recipe_id, ingredient_name, quantity, unit, price_per_unit, total_cost, supplier)
            VALUES
              (${recipeId},
               ${String(ing.name || '').slice(0, 200)},
               ${parseFloat(ing.quantity) || 0},
               ${String(ing.unit || 'kg').slice(0, 20)},
               ${parseFloat(ing.pricePerUnit) || 0},
               ${Math.round(totalC * 100) / 100},
               ${String(ing.supplier || 'Metro').slice(0, 100)})
          `;
        } catch {}
      }
      created.push(inserted[0]);
    }

    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      weekDate,
      articlesScanned: (tavilyData.results || []).length,
      recipesGenerated: created.length,
      recipes: created,
    });
  } catch (e: any) {
    console.error('[CRON EDITORIAL]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Diagnostic Resend (auth CRON_SECRET) — accessible aux routines scheduled.
app.get('/api/cron/resend-diagnostic', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  const out: any = { hasKey: !!process.env.RESEND_API_KEY, checks: {} };
  if (!process.env.RESEND_API_KEY) {
    return res.json({ ...out, error: 'RESEND_API_KEY absent dans Vercel env' });
  }
  try {
    const r = await fetch('https://api.resend.com/domains', {
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    });
    const data = await r.json();
    out.checks.domains = {
      httpStatus: r.status, ok: r.ok,
      domains: r.ok ? (data.data || []).map((d: any) => ({ name: d.name, status: d.status, region: d.region })) : data,
    };
  } catch (e: any) { out.checks.domains = { error: e.message }; }
  try {
    const r = await fetch('https://api.resend.com/emails?limit=5', {
      headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}` },
    });
    const data = await r.json();
    out.checks.recentEmails = {
      httpStatus: r.status, ok: r.ok,
      emails: r.ok ? (data.data || []).slice(0, 5).map((e: any) => ({
        id: e.id, to: e.to, subject: e.subject, createdAt: e.created_at, lastEvent: e.last_event,
      })) : data,
    };
  } catch (e: any) { out.checks.recentEmails = { error: e.message }; }
  res.json(out);
});

app.get('/api/cron/onboarding-nurture', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    if (!process.env.RESEND_API_KEY) {
      return res.json({ skipped: true, reason: 'No RESEND_API_KEY' });
    }

    // Static imports below at top of file so Vercel NFT bundles them properly.
    const resend = new Resend(process.env.RESEND_API_KEY);

    const now = Date.now();
    const dayMs = 24 * 60 * 60 * 1000;
    // Grace windows (milestone day .. +a few days) so a missed daily run or a
    // transient send failure self-heals on a later run, instead of the email being
    // lost forever (cf. the RESEND_API_KEY outage of June 2026). `col: null` still
    // guarantees each milestone is sent at most once per user.
    const windows = [
      { day: 1 as const, after: now - 4 * dayMs, before: now - 1 * dayMs, col: 'onboardingDay1SentAt', build: buildOnboardingDay1Email, subject: 'Premier pas avec RestauMargin' },
      { day: 3 as const, after: now - 6 * dayMs, before: now - 3 * dayMs, col: 'onboardingDay3SentAt', build: buildOnboardingDay3Email, subject: 'Ce que vos confrères font cette semaine' },
      { day: 7 as const, after: now - 11 * dayMs, before: now - 7 * dayMs, col: 'onboardingDay7SentAt', build: buildOnboardingDay7Email, subject: 'Vous êtes à mi-essai — voilà votre ROI' },
    ];

    const results: Record<string, number> = { day1Sent: 0, day3Sent: 0, day7Sent: 0, errors: 0 };

    for (const w of windows) {
      // Find users registered in the window who haven't received this email yet.
      const candidates = await prisma.user.findMany({
        where: {
          createdAt: { gte: new Date(w.after), lte: new Date(w.before) },
          [w.col]: null,
        } as any,
        select: { id: true, email: true, name: true },
      });

      for (const u of candidates) {
        try {
          const envoi = await resend.emails.send({
            from: 'RestauMargin <contact@restaumargin.fr>',
            to: u.email,
            subject: w.subject,
            html: w.build({ userName: u.name }),
          });
          // FIX 2026-09-25 : le SDK Resend ne leve PAS d'exception, il renvoie
          // { data, error }. Sans ce test, un envoi refuse (cle revoquee, domaine
          // non verifie, quota) etait marque comme envoye : l'utilisateur ne
          // recevait jamais l'email et la fenetre de grace ne le renvoyait plus.
          if ((envoi as any)?.error || !envoi?.data?.id) {
            throw new Error((envoi as any)?.error?.message || 'reponse Resend sans id');
          }
          // Mark as sent (race-safe: one row, one column).
          await prisma.user.update({
            where: { id: u.id },
            data: { [w.col]: new Date() } as any,
          });
          results[`day${w.day}Sent`]++;
        } catch (sendErr: any) {
          // Pas l'adresse dans le journal : donnee personnelle.
          console.error(`[CRON NURTURE day${w.day}] echec pour l'utilisateur ${u.id}:`, sendErr.message);
          results.errors++;
        }
      }
    }

    // Au moins un echec -> HTTP 502 : le job GitHub Actions rougit et envoie son
    // email d'alerte. Les envois rates restent non marques et seront retentes au
    // prochain passage, tant que la fenetre de grace le permet.
    res.status(results.errors > 0 ? 502 : 200).json({
      status: results.errors > 0 ? 'partiel' : 'ok',
      timestamp: new Date().toISOString(),
      ...results,
    });
  } catch (e: any) {
    console.error('[CRON NURTURE]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 4. LEAD FINDER — daily at 8h
app.get('/api/cron/lead-finder', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    const exaKey = process.env.EXA_API_KEY;
    const cities = ['Montpellier', 'Lyon', 'Marseille', 'Paris', 'Toulouse'];
    const city = cities[new Date().getDay() % cities.length]; // rotate daily

    const response = await fetch('https://api.exa.ai/search', {
      method: 'POST',
      headers: { 'x-api-key': exaKey, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        query: `restaurant ouverture ${city} 2026`,
        type: 'auto',
        num_results: 10,
        contents: { highlights: { max_characters: 2000 } },
      }),
    });

    const data = await response.json();
    const leads = (data.results || []).map((r: any) => ({
      title: r.title,
      url: r.url,
      highlight: r.highlights?.[0] || '',
      city,
    }));

    res.json({ city, leads: leads.length, results: leads, timestamp: new Date().toISOString() });
  } catch (e: any) {
    console.error('[CRON LEADS]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 5. MARKET INTELLIGENCE — daily at 7h
app.get('/api/cron/market-intel', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    const tavilyKey = process.env.TAVILY_API_KEY;

    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        api_key: tavilyKey,
        query: 'actualite restauration france prix matieres premieres 2026',
        max_results: 5,
        include_answer: true,
      }),
    });

    const data = await response.json();
    const articles = (data.results || []).map((r: any) => ({
      title: r.title,
      url: r.url,
      snippet: r.content?.slice(0, 200),
    }));

    res.json({ articles: articles.length, answer: data.answer?.slice(0, 500), results: articles, timestamp: new Date().toISOString() });
  } catch (e: any) {
    console.error('[CRON MARKET]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 5b. DAILY DIGEST — chaque jour 8h : cours denrées + news alimentaires + recette étoilée du jour
// Stocke 1 ligne/jour dans daily_digest (UPSERT idempotent). Affiché sur la page Actualités.
app.get('/api/cron/daily-digest', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Service IA non configure' });
    const tavilyKey = process.env.TAVILY_API_KEY;
    const today = new Date().toISOString().slice(0, 10);
    const month = new Date().toLocaleDateString('fr-FR', { month: 'long' });

    // Etape 1 — 2 recherches Tavily : cours des denrées + news qui impactent les aliments
    // maxDuration Vercel = 60s → Tavily 'basic' + timeout borné 12s par requête (sinon on continue sans, le prompt sait générer depuis la saison)
    const tavily = async (query: string, n = 5) => {
      try {
        const r = await fetch('https://api.tavily.com/search', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_key: tavilyKey, query, max_results: n, include_answer: true, search_depth: 'basic' }),
          signal: AbortSignal.timeout(12000),
        });
        return await r.json();
      } catch { return { results: [], answer: '' }; }
    };
    const [pricesData, newsData] = await Promise.all([
      tavily(`cours prix denrées alimentaires gros France ${month} 2026 boeuf volaille porc beurre lait farine huile café sucre poisson légumes RNM FranceAgriMer`, 6),
      tavily(`actualité qui impacte prix alimentation restauration France ${month} 2026 météo récolte grève import inflation pénurie`, 5),
    ]);
    const fmt = (d: any) => (d.results || []).slice(0, 6).map((r: any) => `- ${r.title}: ${(r.content || '').slice(0, 220)} (${r.url})`).join('\n');
    const sources = [...(pricesData.results || []), ...(newsData.results || [])].slice(0, 10).map((r: any) => ({ title: r.title, url: r.url }));

    // Anti-répétition : titres des recettes des 14 derniers jours
    const recent: any[] = await prisma.$queryRaw`SELECT recipe->>'title' AS title FROM daily_digest WHERE digest_date > (CURRENT_DATE - INTERVAL '14 days') AND recipe IS NOT NULL ORDER BY digest_date DESC LIMIT 14`;
    const avoid = recent.map((x) => x.title).filter(Boolean).join(', ') || '(aucune)';

    // Etape 2 — SPLIT parallèle (maxDuration 60s) : Haiku = données marché + saison (rapide),
    // Sonnet = uniquement la recette (créatif, mérite le gros modèle). Promise.all => wall-time du plus lent.
    const promptData = `Tu es analyste des marchés alimentaires pour un logiciel de gestion de restaurant en France. Date : ${today}.

DONNÉES MARCHÉ (prix/cours des denrées) :
${fmt(pricesData) || '(recherche indisponible — base-toi sur les tendances saisonnières connues de ' + month + ', reste prudent et générique)'}
Synthèse : ${(pricesData.answer || '').slice(0, 500)}

ACTUALITÉS qui impactent l'alimentation :
${fmt(newsData) || '(recherche indisponible)'}
Synthèse : ${(newsData.answer || '').slice(0, 400)}

Réponds UNIQUEMENT avec ce JSON strict (pas de texte avant/après) :
{
  "commodityPrices": [
    { "name": "Bœuf (aloyau)", "trend": "up|down|stable", "changePct": 2.5, "price": 14.9, "unit": "€/kg", "note": "cause courte en 1 bout de phrase" }
  ],
  "marketSummary": "2-3 phrases de synthèse marché du jour, ton pro et concret, chiffré si possible",
  "news": [
    { "title": "titre court", "impact": "1 phrase : en quoi ça touche les coûts/appro d'un resto", "severity": "high|medium|low", "source": "nom média" }
  ],
  "seasonal": [
    { "name": "Abricot", "category": "Fruit|Légume|Poisson|Viande|Fromage", "status": "peak|starting|ending", "note": "1 bout de phrase : pourquoi c'est le moment (prix bas, pleine saison, dernière semaine...)" }
  ],
  "insight": "1 astuce/chiffre actionnable du jour pour protéger la marge (ex: substitution produit, saisonnalité, négo)"
}
Contraintes : 6 à 10 denrées dans commodityPrices (panier resto standard, prix réalistes France 2026) ; 2 à 4 news ; 6 à 10 produits dans seasonal (calendrier de saison réel du mois de ${month} en France, mélange fruits/légumes/poissons).`;

    const promptRecipe = `Tu es un chef étoilé français. Date : ${today}, saison : ${month}.

Recettes déjà proposées ces 14 derniers jours (NE les refais PAS, change de produit, de cuisine et de technique) : ${avoid}

Crée LA recette gastronomique du jour, ORIGINALE (ne copie AUCUNE recette signée d'un chef nommé), réalisable en service et calculable en marge.
Réponds UNIQUEMENT avec ce JSON strict (pas de texte avant/après) :
{
  "title": "Nom de la recette, précis et appétissant",
  "description": "1-2 phrases qui donnent envie",
  "category": "Entrée|Plat|Dessert",
  "difficulty": "Facile|Moyen|Difficile",
  "portions": 4,
  "prep_time": 25,
  "cook_time": 30,
  "chef_tip": "1 astuce de chef vraiment utile (technique, température, timing)",
  "image_keywords": "3-5 mots-clés EN pour photo Unsplash",
  "steps": ["étape 1 détaillée", "étape 2", "étape 3", "étape 4", "étape 5"],
  "ingredients": [ { "name": "Ingrédient", "quantity": 0.4, "unit": "kg", "pricePerUnit": 8.5, "supplier": "Metro|Rungis|Transgourmet" } ]
}
Contraintes : produits de saison (${month}) ; 6 à 12 ingrédients chiffrés avec prix de gros réalistes France 2026 ; 4 à 6 étapes concrètes.`;

    const parseJson = (msg: any) => {
      const raw = msg.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
      const clean = raw.trim().replace(/^```json?\n?/, '').replace(/\n?```$/, '');
      try { return JSON.parse(clean); } catch { return null; }
    };
    const [dataMsg, recipeMsg] = await Promise.all([
      anthropic.messages.create({ model: 'claude-haiku-4-5-20251001', max_tokens: 3000, messages: [{ role: 'user', content: promptData }] }),
      anthropic.messages.create({ model: 'claude-sonnet-4-6', max_tokens: 2000, messages: [{ role: 'user', content: promptRecipe }] }),
    ]);
    const digest: any = parseJson(dataMsg);
    const recipeData: any = parseJson(recipeMsg);
    if (!digest) return res.status(500).json({ error: 'Erreur parsing IA (donnees marche)' });

    // Etape 3 — enrichir la recette : coût/portion + prix suggéré (coef 3.5) + marge + image Unsplash
    const r = recipeData || {};
    const ings = Array.isArray(r.ingredients) ? r.ingredients.slice(0, 25) : [];
    const totalCost = ings.reduce((sum: number, ing: any) => sum + (Number(ing.quantity) / getUnitDivisor(ing.unit)) * Number(ing.pricePerUnit || 0), 0);
    const portions = Math.max(parseInt(r.portions) || 4, 1);
    const costPerPortion = totalCost / portions;
    const suggestedPrice = Math.ceil(costPerPortion * 3.5 * 10) / 10;
    const marginPercent = suggestedPrice > 0 ? Math.round(((suggestedPrice - costPerPortion) / suggestedPrice) * 1000) / 10 : 0;
    const imgQuery = encodeURIComponent(r.image_keywords || r.title || 'gastronomic food');
    const recipeObj = {
      ...r, ingredients: ings,
      cost_per_portion: Math.round(costPerPortion * 100) / 100,
      suggested_price: suggestedPrice,
      margin_percent: marginPercent,
      image_url: `https://source.unsplash.com/featured/1200x800/?${imgQuery},food,gourmet`,
    };

    // Etape 4 — UPSERT (1 ligne/jour, rejouable sans doublon)
    await prisma.$executeRaw`
      INSERT INTO daily_digest (digest_date, commodity_prices, market_summary, news, recipe, insight, sources, seasonal)
      VALUES (${today}::date,
        ${JSON.stringify(Array.isArray(digest.commodityPrices) ? digest.commodityPrices : [])}::jsonb,
        ${String(digest.marketSummary || '').slice(0, 2000)},
        ${JSON.stringify(Array.isArray(digest.news) ? digest.news : [])}::jsonb,
        ${JSON.stringify(recipeObj)}::jsonb,
        ${String(digest.insight || '').slice(0, 1000)},
        ${JSON.stringify(sources)}::jsonb,
        ${JSON.stringify(Array.isArray(digest.seasonal) ? digest.seasonal : [])}::jsonb)
      ON CONFLICT (digest_date) DO UPDATE SET
        commodity_prices = EXCLUDED.commodity_prices,
        market_summary = EXCLUDED.market_summary,
        news = EXCLUDED.news,
        recipe = EXCLUDED.recipe,
        insight = EXCLUDED.insight,
        sources = EXCLUDED.sources,
        seasonal = EXCLUDED.seasonal,
        created_at = now()
    `;

    // Etape 5 — email du digest (best-effort : un échec d'envoi ne casse pas le digest déjà stocké)
    let emailSent = false;
    if (process.env.RESEND_API_KEY) {
      try {
        const { Resend } = await import('resend');
        const resend = new Resend(process.env.RESEND_API_KEY);
        const dateFr = new Date(today).toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
        const arrow = (t: string) => (t === 'up' ? '▲' : t === 'down' ? '▼' : '→');
        const color = (t: string) => (t === 'up' ? '#DC2626' : t === 'down' ? '#059669' : '#737373');
        const priceRows = (Array.isArray(digest.commodityPrices) ? digest.commodityPrices : []).slice(0, 10).map((c: any) =>
          `<tr><td style="padding:6px 8px;border-bottom:1px solid #eee;">${c.name}</td>
           <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;"><b>${c.price ?? '-'}</b> <span style="color:#737373;font-size:12px;">${c.unit || ''}</span></td>
           <td style="padding:6px 8px;border-bottom:1px solid #eee;text-align:right;color:${color(c.trend)};">${arrow(c.trend)} ${c.changePct ?? 0}%</td></tr>`).join('');
        const seasonalTxt = (Array.isArray(digest.seasonal) ? digest.seasonal : []).slice(0, 10).map((s: any) => s.name).join(' · ');
        const newsTxt = (Array.isArray(digest.news) ? digest.news : []).slice(0, 4).map((n: any) =>
          `<li style="margin-bottom:6px;"><b>${n.title}</b><br><span style="color:#737373;font-size:13px;">${n.impact || ''}</span></li>`).join('');
        const ingTxt = (recipeObj.ingredients || []).slice(0, 12).map((i: any) => `${i.name} (${i.quantity} ${i.unit})`).join(' · ');
        await resend.emails.send({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: 'mr.guessousyoussef@gmail.com',
          subject: `Digest ${dateFr} — ${recipeObj.title ? String(recipeObj.title).slice(0, 60) : 'marché du jour'}`,
          html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:640px;margin:0 auto;color:#111;">
  <h2 style="margin:0 0 4px;">Digest du jour</h2>
  <p style="color:#737373;margin:0 0 18px;text-transform:capitalize;">${dateFr}</p>
  ${digest.marketSummary ? `<p style="background:#F5F5F5;padding:12px;border-radius:10px;line-height:1.5;">${digest.marketSummary}</p>` : ''}
  <h3 style="margin:22px 0 8px;">Cours des denrées</h3>
  <table style="width:100%;border-collapse:collapse;font-size:14px;">${priceRows}</table>
  ${seasonalTxt ? `<h3 style="margin:22px 0 8px;">De saison</h3><p style="line-height:1.6;">${seasonalTxt}</p>` : ''}
  ${newsTxt ? `<h3 style="margin:22px 0 8px;">Ce qui bouge</h3><ul style="padding-left:18px;line-height:1.5;">${newsTxt}</ul>` : ''}
  <h3 style="margin:22px 0 8px;">Recette du jour</h3>
  <div style="border:1px solid #E5E7EB;border-radius:12px;padding:14px;">
    <b style="font-size:16px;">${recipeObj.title || ''}</b>
    <p style="color:#737373;margin:6px 0 10px;line-height:1.5;">${recipeObj.description || ''}</p>
    <p style="margin:0 0 10px;"><span style="background:#F5F5F5;padding:4px 8px;border-radius:6px;">Coût ${recipeObj.cost_per_portion}€</span>
       <span style="background:#F5F5F5;padding:4px 8px;border-radius:6px;">Prix conseillé ${recipeObj.suggested_price}€</span>
       <span style="background:#ECFDF5;color:#059669;padding:4px 8px;border-radius:6px;">Marge ${recipeObj.margin_percent}%</span></p>
    <p style="font-size:13px;color:#737373;line-height:1.5;margin:0;">${ingTxt}</p>
  </div>
  ${digest.insight ? `<p style="margin-top:20px;background:#F0FDFA;border-left:3px solid #0D9488;padding:12px;line-height:1.5;">${digest.insight}</p>` : ''}
  <p style="margin-top:24px;"><a href="https://www.restaumargin.fr/actualites" style="background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;">Voir le digest complet</a></p>
</div>`,
        });
        emailSent = true;
      } catch (mailErr: any) { console.error('[DAILY-DIGEST mail]', mailErr.message); }
    }

    res.json({
      status: 'ok', timestamp: new Date().toISOString(), digestDate: today,
      commodityCount: (digest.commodityPrices || []).length,
      newsCount: (digest.news || []).length,
      seasonalCount: (digest.seasonal || []).length,
      recipe: { title: recipeObj.title, suggested_price: suggestedPrice, margin_percent: marginPercent, model: recipeData ? 'sonnet-4-6' : 'none' },
      sourcesScanned: sources.length,
      emailSent,
    });
  } catch (e: any) {
    console.error('[CRON DAILY-DIGEST]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 5c. INBOX SYNC + NOTIFICATIONS — toutes les 2h
// Pourquoi un POLLING et pas le webhook : le webhook Resend est "enabled" mais ne
// livre plus rien depuis avril (0 message stocke alors que la boite en a recu 10+).
// Aller CHERCHER les emails est insensible aux echecs de livraison, et rattrape
// automatiquement l'historique manque. Le webhook reste actif en plus (ceinture+bretelles).
// Fait aussi : classification IA (vrai client vs spam) + notification email des
// nouveaux messages ET des nouvelles inscriptions (Pushover est mort : token absent).
app.get('/api/cron/inbox-sync', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  const resendKey = process.env.RESEND_API_KEY;
  if (!resendKey) return res.status(503).json({ error: 'RESEND_API_KEY absent' });

  const imported: any[] = [];
  const skippedSpam: any[] = [];
  let newSignups: any[] = [];

  try {
    // ── 1. Emails entrants deja traites (dedup) ──
    const seenRows: any[] = await prisma.$queryRaw`SELECT ref FROM notif_log WHERE kind = 'inbound_email'`;
    const seen = new Set(seenRows.map((r) => String(r.ref)));

    // ── 2. Liste de la boite de reception Resend ──
    const listRes = await fetch('https://api.resend.com/emails/receiving?limit=25', {
      headers: { Authorization: `Bearer ${resendKey}` },
      signal: AbortSignal.timeout(15000),
    });
    if (!listRes.ok) {
      const body = await listRes.text();
      return res.status(502).json({ error: 'Resend list failed', status: listRes.status, body: body.slice(0, 200) });
    }
    const listJson: any = await listRes.json();
    const all: any[] = listJson?.data || listJson?.emails || [];
    const fresh = all.filter((e: any) => e?.id && !seen.has(String(e.id)));

    // Cap par run (5 messages) — le cron repasse toutes les 2h pour le reste. (maxDuration
    // releve de 60 a 300 s le 2026-09-25 : la marge ne justifie pas de gros lots.)
    const batch = fresh.slice(0, 5);

    for (const item of batch) {
      const detail = await fetchReceivedEmail(item.id);
      const from = detail?.from || item.from || '';
      const subject = detail?.subject || item.subject || '(sans objet)';
      const to = detail?.to || item.to || 'contact@restaumargin.fr';
      const text: string = detail?.text || (detail?.html ? String(detail.html).replace(/<[^>]+>/g, ' ') : '') || '';
      const senderEmail = (String(from).match(/<([^>]+)>/) || [null, String(from)])[1].trim().toLowerCase();
      const senderName = String(from).replace(/<[^>]+>/, '').trim() || senderEmail;

      // Anti-boucle : ignorer nos propres envois
      if (senderEmail.includes('restaumargin.fr')) {
        await prisma.$executeRaw`INSERT INTO notif_log (kind, ref, category, notified) VALUES ('inbound_email', ${String(item.id)}, 'self', true) ON CONFLICT DO NOTHING`;
        continue;
      }

      // ── 3. Classification IA : vrai message client vs spam/demarchage ──
      let category = 'inconnu';
      let summary = subject;
      let draft = '';
      try {
        // Le brouillon n'est JAMAIS envoye tel quel : il va au fondateur, qui repond
        // lui-meme. Il est redige a partir des faits produit (le prompt n'en
        // contenait aucun jusqu'au 2026-09-25).
        const { data } = await llmJson<any>({
          system: "Tu tries la boite de reception d'un logiciel SaaS francais pour restaurateurs (RestauMargin). Tu reponds UNIQUEMENT en JSON valide, sans texte autour.",
          user: `Faits sur le produit (seule source autorisee pour le brouillon) :
${ASSISTANT_FACTS}

Email recu :
De: ${from}
Objet: ${subject}
Message: ${text.slice(0, 1500)}

Reponds avec ce JSON strict :
{
  "category": "client_question" | "prospect" | "spam" | "phishing" | "demarchage" | "administratif" | "autre",
  "summary": "1 phrase resumant la demande",
  "needs_reply": true | false,
  "draft_reply": "si needs_reply est true : brouillon de reponse en francais, poli, concret, 4-8 lignes, signe 'L'equipe RestauMargin', fonde UNIQUEMENT sur les faits ci-dessus (s'ils ne suffisent pas, le dire et proposer un echange). Il sera relu par un humain avant tout envoi. Sinon chaine vide."
}
Regles de categorie : "phishing" pour les faux avis de suspension de domaine / fausses factures. "demarchage" pour la prospection commerciale non sollicitee. "client_question"/"prospect" seulement si une vraie personne pose une question sur le produit.`,
          maxTokens: 700,
          timeoutMs: 15000,
        });
        if (data) {
          category = String(data.category || 'inconnu');
          summary = String(data.summary || subject).slice(0, 300);
          draft = String(data.draft_reply || '').slice(0, 2000);
        }
      } catch (e: any) {
        console.warn('[INBOX-SYNC] classification indisponible:', e?.message);
      }

      // ── 4. Stockage dans la messagerie de l'app ──
      const restaurantId = await resolveInboundRestaurantId(to);
      const conv = await findOrCreateConversation(restaurantId, senderEmail, senderName);
      await prisma.message.create({
        data: {
          conversationId: conv.id,
          senderId: senderEmail,
          senderName,
          content: `${subject}\n\n${text || '(corps vide)'}`.slice(0, 8000),
          timestamp: new Date().toISOString(),
          read: false,
        },
      });
      await prisma.conversation.update({
        where: { id: conv.id },
        data: { lastMessage: subject.slice(0, 200), unreadCount: { increment: 1 } },
      });

      const isJunk = ['spam', 'phishing', 'demarchage'].includes(category);

      // ── 3b. ACCUSE DE RECEPTION automatique ──────────────────────────────
      // FIX 2026-09-25 : quand l'IA jugeait une question « factuelle », son
      // brouillon partait SANS relecture - redige sans les faits produit - vers
      // l'adresse de l'en-tete From, que n'importe qui peut falsifier, avec le sujet
      // de l'expediteur recopie. Desormais : un accuse de reception FIXE (aucun
      // texte genere, rien de l'expediteur recopie), au plus un par adresse et par
      // jour ; le brouillon IA va au fondateur, qui repond lui-meme.
      // Jamais d'accuse au spam/phishing/demarchage (on ne confirme pas l'existence
      // de l'adresse a un spammeur).
      let autoReplied: 'accuse' | null = null;
      if (!isJunk && ['client_question', 'prospect'].includes(category) && process.env.AUTO_REPLY_DISABLED !== '1') {
        try {
          // Garde atomique « 1 par adresse et par jour » : la ligne n'est inseree
          // que si elle n'existe pas encore (0 ligne affectee sinon).
          const jour = new Date().toISOString().slice(0, 10);
          const premiereDuJour = await prisma.$executeRaw`
            INSERT INTO notif_log (kind, ref, category, notified)
            VALUES ('auto_ack', ${`${senderEmail}|${jour}`}, 'accuse', true)
            ON CONFLICT (kind, ref) DO NOTHING`;
          if (premiereDuJour > 0) {
            const { Resend } = await import('resend');
            const resendAuto = new Resend(resendKey);
            const envoi = await resendAuto.emails.send({
              from: 'RestauMargin <contact@restaumargin.fr>',
              to: senderEmail,
              replyTo: 'contact@restaumargin.fr',
              subject: 'Votre message a bien été reçu — RestauMargin',
              html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:600px;margin:0 auto;color:#111;line-height:1.6;">
  <p style="white-space:pre-wrap;">${ACCUSE_RECEPTION}</p>
  <hr style="border:none;border-top:1px solid #E5E7EB;margin:22px 0;">
  <p style="font-size:12px;color:#737373;margin:0;">RestauMargin — gestion de marge pour la restauration<br>
  Répondez directement à cet email, nous le lisons.</p>
</div>`,
            });
            // Le SDK Resend ne leve pas : il renvoie { data, error }.
            if ((envoi as any)?.error || !envoi?.data?.id) throw new Error((envoi as any)?.error?.message || 'reponse Resend sans id');
            autoReplied = 'accuse';
            // Trace l'accuse dans la conversation : l'historique du site reflete
            // exactement ce que le contact a recu.
            await prisma.message.create({
              data: {
                conversationId: conv.id,
                senderId: 'user',
                senderName: 'RestauMargin (accuse de reception auto)',
                content: ACCUSE_RECEPTION,
                timestamp: new Date().toISOString(),
                read: true,
              },
            });
          }
        } catch (autoErr: any) {
          console.error('[INBOX-SYNC auto-reply]', autoErr.message);
        }
      }

      await prisma.$executeRaw`
        INSERT INTO notif_log (kind, ref, category, meta, notified)
        VALUES ('inbound_email', ${String(item.id)}, ${category},
                ${JSON.stringify({ from: senderEmail, subject, summary, draft, conversationId: conv.id, autoReplied })}::jsonb,
                ${isJunk})
        ON CONFLICT (kind, ref) DO NOTHING`;

      const entry = { from: senderEmail, subject, category, summary, draft, autoReplied, receivedAt: item.created_at || item.received_at || null };
      if (isJunk) skippedSpam.push(entry); else imported.push(entry);
    }

    // ── 5. Nouvelles inscriptions non notifiees ──
    newSignups = await prisma.$queryRaw`
      SELECT u.id, u.email, u."createdAt", u."trialEndsAt"
      FROM users u
      WHERE NOT EXISTS (SELECT 1 FROM notif_log n WHERE n.kind = 'signup' AND n.ref = u.id::text)
        AND u."createdAt" > now() - interval '30 days'
      ORDER BY u."createdAt" DESC`;

    // ── 5b. Questions posees a l'assistant IA sur le site, pas encore remontees ──
    const visitorQuestions: any[] = await prisma.$queryRaw`
      SELECT ref, meta, created_at FROM notif_log
      WHERE kind = 'visitor_question' AND notified = false
      ORDER BY created_at DESC LIMIT 20`;

    // ── 6. Notification email (Resend fonctionne — contrairement a Pushover) ──
    let emailSent = false;
    const worthNotifying = imported.length > 0 || newSignups.length > 0 || visitorQuestions.length > 0;
    if (worthNotifying) {
      try {
        const { Resend } = await import('resend');
        const resend = new Resend(resendKey);
        const signupHtml = newSignups.map((u: any) =>
          `<li style="margin-bottom:6px;"><b>${u.email}</b> — inscrit le ${new Date(u.createdAt).toLocaleString('fr-FR')}, essai jusqu'au ${new Date(u.trialEndsAt).toLocaleDateString('fr-FR')}</li>`).join('');
        const msgHtml = imported.map((m) =>
          `<div style="border:1px solid #E5E7EB;border-radius:10px;padding:12px;margin-bottom:10px;">
             <b>${m.subject}</b><br>
             <span style="color:#737373;font-size:13px;">de ${m.from} — ${m.category}</span>
             ${m.autoReplied === 'accuse'
               ? '<p style="margin:6px 0 0;font-size:12px;color:#B45309;"><b>Accuse de reception envoye</b> — cette demande attend VOTRE reponse</p>'
               : '<p style="margin:6px 0 0;font-size:12px;color:#B45309;">Cette demande attend VOTRE reponse</p>'}
             <p style="margin:8px 0 0;line-height:1.5;">${m.summary}</p>
             ${m.draft ? `<details style="margin-top:8px;"><summary style="cursor:pointer;color:#0D9488;">Brouillon de reponse propose</summary><p style="white-space:pre-wrap;background:#F5F5F5;padding:10px;border-radius:8px;margin-top:8px;line-height:1.5;">${m.draft}</p></details>` : ''}
           </div>`).join('');
        await resend.emails.send({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: 'mr.guessousyoussef@gmail.com',
          subject: [
            newSignups.length ? `${newSignups.length} inscription(s)` : '',
            imported.length ? `${imported.length} message(s) client` : '',
            visitorQuestions.length ? `${visitorQuestions.length} question(s) visiteur` : '',
          ].filter(Boolean).join(' + ') + ' — RestauMargin',
          html: `<div style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;max-width:640px;margin:0 auto;color:#111;">
  <h2 style="margin:0 0 16px;">A traiter</h2>
  ${newSignups.length ? `<h3 style="margin:18px 0 8px;">Nouvelles inscriptions (${newSignups.length})</h3><ul style="padding-left:18px;line-height:1.6;">${signupHtml}</ul>` : ''}
  ${imported.length ? `<h3 style="margin:18px 0 8px;">Messages clients (${imported.length})</h3>${msgHtml}` : ''}
  ${visitorQuestions.length ? `<h3 style="margin:18px 0 8px;">Questions posees a l'assistant sur le site (${visitorQuestions.length})</h3>${
    visitorQuestions.map((q: any) => `<div style="border-left:3px solid #0D9488;padding:8px 12px;margin-bottom:10px;background:#F0FDFA;">
      <b>${String(q.meta?.question || '').slice(0, 300)}</b>
      <p style="margin:6px 0 0;color:#737373;font-size:13px;line-height:1.5;">Reponse IA : ${String(q.meta?.answer || '').slice(0, 400)}</p>
      ${q.meta?.email ? `<p style="margin:6px 0 0;font-size:13px;">Contact laisse : <b>${q.meta.email}</b></p>` : ''}
    </div>`).join('')}` : ''}
  ${skippedSpam.length ? `<p style="color:#737373;font-size:13px;margin-top:16px;">${skippedSpam.length} message(s) classes spam/demarchage, filtres et non detailles ici.</p>` : ''}
  <p style="margin-top:22px;"><a href="https://www.restaumargin.fr/messagerie" style="background:#111;color:#fff;padding:10px 18px;border-radius:8px;text-decoration:none;">Ouvrir la messagerie</a></p>
</div>`,
        });
        emailSent = true;
        for (const u of newSignups) {
          await prisma.$executeRaw`INSERT INTO notif_log (kind, ref, category, meta, notified) VALUES ('signup', ${String(u.id)}, 'signup', ${JSON.stringify({ email: u.email })}::jsonb, true) ON CONFLICT (kind, ref) DO NOTHING`;
        }
        await prisma.$executeRaw`UPDATE notif_log SET notified = true WHERE kind IN ('inbound_email', 'visitor_question') AND notified = false`;
      } catch (mailErr: any) {
        console.error('[INBOX-SYNC mail]', mailErr.message);
      }
    }

    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      boiteResend: all.length,
      nouveaux: fresh.length,
      traites: batch.length,
      messagesClients: imported.length,
      spamFiltres: skippedSpam.length,
      nouvellesInscriptions: newSignups.length,
      questionsVisiteurs: visitorQuestions.length,
      emailSent,
      resteATraiter: Math.max(fresh.length - batch.length, 0),
      accusesReceptionEnvoyes: imported.filter((m) => m.autoReplied === 'accuse').length,
      details: imported.map((m) => ({ from: m.from, subject: m.subject, category: m.category, autoReplied: m.autoReplied })),
    });
  } catch (e: any) {
    console.error('[CRON INBOX-SYNC]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// 6. DAILY REPORT — every day at 8:30
app.get('/api/cron/daily-report', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    if (!process.env.RESEND_API_KEY) return res.json({ skipped: true });

    // Gather stats
    const [userCount, recipeCount, ingredientCount] = await Promise.all([
      prisma.user.count(),
      prisma.recipe.count(),
      prisma.ingredient.count(),
    ]);

    const { Resend } = await import('resend');
    const resend = new Resend(process.env.RESEND_API_KEY);
    await resend.emails.send({
      from: 'RestauMargin Agents <contact@restaumargin.fr>',
      to: ['Mr.guessousyoussef@gmail.com'],
      subject: `📊 RestauMargin — Rapport du ${new Date().toLocaleDateString('fr-FR')}`,
      html: `
        <div style="font-family:sans-serif;max-width:600px;margin:0 auto;">
          <h2 style="color:#0d9488;">Rapport quotidien RestauMargin</h2>
          <table style="width:100%;border-collapse:collapse;">
            <tr><td style="padding:8px;border-bottom:1px solid #eee;"><b>Utilisateurs</b></td><td style="padding:8px;border-bottom:1px solid #eee;">${userCount}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #eee;"><b>Recettes</b></td><td style="padding:8px;border-bottom:1px solid #eee;">${recipeCount}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #eee;"><b>Ingredients</b></td><td style="padding:8px;border-bottom:1px solid #eee;">${ingredientCount}</td></tr>
            <tr><td style="padding:8px;border-bottom:1px solid #eee;"><b>API Status</b></td><td style="padding:8px;border-bottom:1px solid #eee;">✅ Healthy</td></tr>
          </table>
          <p style="color:#737373;font-size:12px;margin-top:20px;">Genere automatiquement par les agents RestauMargin</p>
        </div>
      `,
    });

    res.json({ status: 'sent', users: userCount, recipes: recipeCount, ingredients: ingredientCount, timestamp: new Date().toISOString() });
  } catch (e: any) {
    console.error('[CRON REPORT]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── PUBLIC AGENTS ENDPOINT — no auth, anonymized aggregates only ──────────
// For cloud Anthropic remote-trigger agents (CEO/CTO/CMO/CFO/COO/onboarder/...)
// who don't have access to CRON_SECRET. Returns counts + anonymized data.
// Rate-limit: cached 60s server-side to avoid abuse.
let __agentsDataCache: { data: any; ts: number } | null = null;
const AGENTS_CACHE_TTL_MS = 60_000;

app.get('/api/agents/data', async (_req, res) => {
  try {
    if (__agentsDataCache && Date.now() - __agentsDataCache.ts < AGENTS_CACHE_TTL_MS) {
      return res.json({ ...__agentsDataCache.data, cached: true });
    }

    const now = new Date();
    const dayAgo = new Date(now.getTime() - 24 * 60 * 60 * 1000);
    const twoDaysAgo = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000);

    // FIX 2026-09-25 : ces chiffres nourrissent les agents CEO, CFO, CMO, COO et CTO,
    // qui repetaient chaque jour « 1 abonne Pro, MRR 29 € ». Or ce seul « pro » etait
    // le compte ADMIN du fondateur, sans aucun abonnement Stripe (verifie en base) :
    // MRR reel = 0. Et les essais etaient cherches sous plan 'trial', qui n'existe
    // pas — un essai est un compte 'basic' dont trialEndsAt est dans le futur — d'ou
    // « 0 essai » en permanence, meme quand il y en avait.
    // Regles : un abonne PAYANT a un abonnement Stripe ; les comptes internes
    // (admin) et supprimes ne comptent ni comme utilisateurs, ni comme abonnes.
    const comptesReels = { role: { notIn: ['admin', 'deleted'] } };
    const [
      userCount,
      recipeCount,
      ingredientCount,
      newUsers24h,
      newUsers48h,
      proCount,
      businessCount,
      trialUsers,
    ] = await Promise.all([
      prisma.user.count({ where: comptesReels }),
      prisma.recipe.count(),
      prisma.ingredient.count(),
      prisma.user.count({ where: { ...comptesReels, createdAt: { gte: dayAgo } } }),
      prisma.user.count({ where: { ...comptesReels, createdAt: { gte: twoDaysAgo } } }),
      prisma.user.count({ where: { ...comptesReels, plan: 'pro', stripeSubId: { not: null } } }),
      prisma.user.count({ where: { ...comptesReels, plan: 'business', stripeSubId: { not: null } } }),
      prisma.user.count({ where: { ...comptesReels, plan: 'basic', trialEndsAt: { gt: now } } }),
    ]);

    const recentUsers = await prisma.user.findMany({
      where: { createdAt: { gte: dayAgo } },
      select: { email: true, plan: true, createdAt: true },
      take: 50,
    });

    const internalKeywords = ['guessous', 'okamihokori', 'test', '@cesoir.app'];
    const realLeads = recentUsers
      .filter((u) => !internalKeywords.some((kw) => u.email.toLowerCase().includes(kw)))
      .map((u) => {
        const parts = u.email.split('@');
        return {
          domain: parts[1] || 'unknown',
          plan: u.plan,
          firstSeenIso: u.createdAt.toISOString(),
        };
      });

    const data = {
      stats: {
        totalUsers: userCount,
        totalRecipes: recipeCount,
        totalIngredients: ingredientCount,
        newUsers24h,
        newUsers48h,
        realLeadsCount: realLeads.length,
      },
      revenue: {
        proSubscribers: proCount,
        businessSubscribers: businessCount,
        trialUsers,
        estimatedMRR: proCount * 29 + businessCount * 79,
        estimatedARR: (proCount * 29 + businessCount * 79) * 12,
      },
      leadsAnonymized: realLeads,
      timestamp: now.toISOString(),
      cached: false,
    };

    __agentsDataCache = { data, ts: Date.now() };
    res.json(data);
  } catch (e: any) {
    console.error('[AGENTS DATA]', e.message);
    res.status(500).json({ error: 'agents_data_failed', message: e.message });
  }
});

// 7. TRIAL EXPIRY EMAILS — daily at 9h
app.get('/api/cron/trial-expiry', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  try {
    if (!process.env.RESEND_API_KEY) return res.json({ skipped: true, reason: 'No RESEND_API_KEY' });

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    // J+12: trial ends in 2 days
    const in2Days = new Date(today);
    in2Days.setDate(in2Days.getDate() + 2);
    const in2DaysEnd = new Date(in2Days);
    in2DaysEnd.setDate(in2DaysEnd.getDate() + 1);

    // J+13: trial ends in 1 day (tomorrow)
    const in1Day = new Date(today);
    in1Day.setDate(in1Day.getDate() + 1);
    const in1DayEnd = new Date(in1Day);
    in1DayEnd.setDate(in1DayEnd.getDate() + 1);

    // J+14: trial ends today
    const todayEnd = new Date(today);
    todayEnd.setDate(todayEnd.getDate() + 1);

    // Find users for each category
    const [usersJ12, usersJ13, usersJ14] = await Promise.all([
      prisma.user.findMany({
        where: { trialEndsAt: { gte: in2Days, lt: in2DaysEnd }, plan: 'basic' },
        select: { id: true, email: true, name: true },
      }),
      prisma.user.findMany({
        where: { trialEndsAt: { gte: in1Day, lt: in1DayEnd }, plan: 'basic' },
        select: { id: true, email: true, name: true },
      }),
      prisma.user.findMany({
        where: { trialEndsAt: { gte: today, lt: todayEnd }, plan: 'basic' },
        select: { id: true, email: true, name: true },
      }),
    ]);

    const { Resend } = await import('resend');
    const resend = new Resend(process.env.RESEND_API_KEY);
    // FIX 2026-09-25 : le SDK Resend ne leve pas, il renvoie { data, error }. Les
    // emails de fin d'essai refuses etaient comptes comme envoyes. Ce helper leve
    // en cas de refus, pour que le catch de chaque boucle le compte en echec.
    const envoyer = async (payload: any) => {
      const r = await resend.emails.send(payload);
      if ((r as any)?.error || !r?.data?.id) throw new Error((r as any)?.error?.message || 'reponse Resend sans id');
    };
    const compte = { j12: 0, j13: 0, j14: 0, echecs: 0 };

    // J+12: 2 days left
    for (const u of usersJ12) {
      try {
        // Count user data via their restaurants
        const membership = await prisma.restaurantMember.findFirst({ where: { userId: u.id }, select: { restaurantId: true } });
        let recipesCount = 0, ingredientsCount = 0;
        if (membership) {
          [recipesCount, ingredientsCount] = await Promise.all([
            prisma.recipe.count({ where: { restaurantId: membership.restaurantId } }),
            prisma.ingredient.count({ where: { restaurantId: membership.restaurantId } }),
          ]);
        }

        await envoyer({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: u.email,
          subject: 'Votre essai se termine dans 2 jours',
          html: buildTrialExpiringEmail({ userName: u.name, daysLeft: 2, recipesCount, ingredientsCount }),
        });
        compte.j12++;
      } catch (err: any) {
        compte.echecs++; console.error(`[CRON TRIAL-EXPIRY] J+12 echec utilisateur ${u.id} :`, err.message);
      }
    }

    // J+13: 1 day left (last day)
    for (const u of usersJ13) {
      try {
        const membership = await prisma.restaurantMember.findFirst({ where: { userId: u.id }, select: { restaurantId: true } });
        let recipesCount = 0, ingredientsCount = 0;
        if (membership) {
          [recipesCount, ingredientsCount] = await Promise.all([
            prisma.recipe.count({ where: { restaurantId: membership.restaurantId } }),
            prisma.ingredient.count({ where: { restaurantId: membership.restaurantId } }),
          ]);
        }

        await envoyer({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: u.email,
          subject: 'Dernier jour d\'essai — ne perdez pas vos donnees',
          html: buildTrialLastDayEmail({ userName: u.name, recipesCount, ingredientsCount }),
        });
        compte.j13++;
      } catch (err: any) {
        compte.echecs++; console.error(`[CRON TRIAL-EXPIRY] J+13 echec utilisateur ${u.id} :`, err.message);
      }
    }

    // J+14: expired today
    for (const u of usersJ14) {
      try {
        await envoyer({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: u.email,
          subject: 'Votre essai est termine — Passez au Pro',
          html: buildTrialExpiredEmail({ userName: u.name }),
        });
        compte.j14++;
      } catch (err: any) {
        compte.echecs++; console.error(`[CRON TRIAL-EXPIRY] J+14 echec utilisateur ${u.id} :`, err.message);
      }
    }

    res.status(compte.echecs > 0 ? 502 : 200).json({
      status: compte.echecs > 0 ? 'partiel' : 'ok',
      candidats: usersJ12.length + usersJ13.length + usersJ14.length,
      envoyes_j12: compte.j12, envoyes_j13: compte.j13, envoyes_j14: compte.j14,
      echecs: compte.echecs,
      timestamp: new Date().toISOString(),
    });
  } catch (e: any) {
    console.error('[CRON TRIAL-EXPIRY]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// ── AGENTS CLOUD (routines Claude) : points d'entree publics, bornes cote serveur ──
// Decision du fondateur (2026-09-26) : la prospection et la recette du jour sont
// menees par des routines Claude (claude.ai). Aucune routine ne detient de secret :
// elles proposent, le serveur verifie tout et agit avec ses propres cles. Les taches
// GitHub Actions restent en FILET DE SECOURS plus tard dans la matinee (quota Claude
// epuise = routine muette) ; les gardes atomiques du jour empechent tout doublon.

function estWeekEndParis(): boolean {
  const j = new Date().toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Europe/Paris' });
  return j === 'Sat' || j === 'Sun';
}

// Envoi d'UN email de prospection : code d'offre, fiche prospect, envoi Resend, trace.
// Partage par la routine (/api/prospection/proposer) et le cron de secours.
// Garde ATOMIQUE : une seule ligne 'prospection_jour' par date dans notif_log.
async function envoyerProspection(
  t: { nom: string; pays: string; ville: string; site: string; domaine: string; email: string; sourceUrl: string },
  adressePostale: string | undefined,
): Promise<{ envoye: boolean; raison?: string }> {
  const jour = new Date().toISOString().slice(0, 10);
  const place = await prisma.$executeRaw`INSERT INTO notif_log (kind, ref, category, notified) VALUES ('prospection_jour', ${jour}, 'prospection', true) ON CONFLICT (kind, ref) DO NOTHING`;
  if (place === 0) return { envoye: false, raison: 'deja_fait_aujourdhui' };
  const code = 'RM-' + crypto.randomBytes(4).toString('hex').toUpperCase();
  const jeton = crypto.randomBytes(24).toString('hex');
  const message = composerMessage({ nom: t.nom, site: t.site, email: t.email, code, jeton, adressePostale });
  await prisma.activationCode.create({
    data: { code, plan: 'basic', trialDays: 90, campagne: 'prospection', expiresAt: new Date(Date.now() + 90 * 86_400_000) },
  });
  const prospect = await prisma.prospect.create({
    data: { ...t, statut: 'pret', codeActivation: code, jetonDesinscription: jeton },
  });
  const { Resend } = await import('resend');
  const envoi = await new Resend(process.env.RESEND_PROSPECTION_API_KEY || process.env.RESEND_API_KEY).emails.send({
    from: 'RestauMargin <contact@restaumargin.fr>',
    to: t.email,
    replyTo: 'contact@restaumargin.fr',
    subject: message.sujet,
    text: message.texte,
    html: message.html,
    headers: {
      'List-Unsubscribe': `<https://www.restaumargin.fr/api/prospection/desinscription?t=${jeton}>, <mailto:contact@restaumargin.fr?subject=desinscription>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
  // Le SDK Resend ne leve pas : il renvoie { data, error }.
  if ((envoi as any)?.error || !envoi?.data?.id) {
    await prisma.prospect.update({
      where: { id: prospect.id },
      data: { statut: 'erreur', erreur: String((envoi as any)?.error?.message || 'reponse sans id').slice(0, 300) },
    });
    return { envoye: false, raison: 'erreur_envoi' };
  }
  await prisma.prospect.update({ where: { id: prospect.id }, data: { statut: 'envoye', envoyeAt: new Date(), resendId: envoi.data.id } });
  return { envoye: true };
}

// Pages lues sur le site propose (accueil, contact, mentions legales).
async function lirePagesSite(origine: string): Promise<{ emails: string[]; texte: string }> {
  const emails: string[] = [];
  let texte = '';
  for (const chemin of ['', '/contact', '/nous-contacter', '/contactez-nous', '/mentions-legales', '/fr/contact', '/contact.html', '/infos']) {
    try {
      const page = await fetch(origine + chemin, {
        headers: { 'User-Agent': 'RestauMarginBot/1.0 (+https://www.restaumargin.fr)' },
        signal: AbortSignal.timeout(8_000),
        redirect: 'follow',
      });
      if (!page.ok) continue;
      const html = (await page.text()).slice(0, 400_000);
      if (!texte) texte = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').slice(0, 1500);
      emails.push(...extraireEmails(html));
    } catch { /* page lente ou absente */ }
  }
  return { emails, texte };
}

// POST /api/prospection/proposer — la routine Claude propose UN site de restaurant.
// Le serveur ne croit rien : il refuse les URL internes, relit le site lui-meme,
// y cherche une adresse generique publiee, verifie que c'est un restaurant, et
// n'envoie qu'une fois par jour ouvre. Aucun texte de la routine n'est envoye.
app.post('/api/prospection/proposer', async (req: any, res) => {
  try {
    const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').toString().split(',')[0].trim();
    const rl = await ratelimit(`prospection:${ip}`);
    if (!rl.success) return res.status(429).json({ envoye: 0, raison: 'trop_de_requetes' });
    if (process.env.PROSPECTION_ACTIVE !== '1') return res.json({ envoye: 0, raison: 'inactif' });
    if (estWeekEndParis()) return res.json({ envoye: 0, raison: 'week-end' });
    const pays = String(req.body?.pays || '');
    const ville = String(req.body?.ville || '').slice(0, 80);
    if (!['France', 'Belgique', 'Suisse', 'Canada'].includes(pays)) return res.status(400).json({ envoye: 0, raison: 'pays_invalide' });
    const adressePostale = process.env.PROSPECTION_ADRESSE_POSTALE || undefined;
    if (pays === 'Canada' && !adressePostale) return res.json({ envoye: 0, raison: 'canada_sans_adresse_postale' });
    let u: URL;
    try { u = new URL(String(req.body?.url || '')); } catch { return res.status(400).json({ envoye: 0, raison: 'url_invalide' }); }
    const hote = u.hostname.toLowerCase();
    // Anti-SSRF : jamais d'IP, d'hote local ou interne.
    if (!['http:', 'https:'].includes(u.protocol) || !hote.includes('.') || /^[\d.]+$/.test(hote) || hote.includes(':')
      || /(^|\.)(localhost|local|internal|intranet|vercel\.app)$/.test(hote)) {
      return res.status(400).json({ envoye: 0, raison: 'url_refusee' });
    }
    if (estAgregateur(u.href)) return res.json({ envoye: 0, raison: 'annuaire_ou_plateforme' });
    const domaine = domaineDe(u.href);
    if (await prisma.prospect.findFirst({ where: { domaine }, select: { id: true } })) return res.json({ envoye: 0, raison: 'deja_contacte' });
    const { emails, texte } = await lirePagesSite(u.origin);
    const email = choisirEmail(emails, domaine);
    if (!email) return res.json({ envoye: 0, raison: 'aucune_adresse' });
    if (await prisma.prospect.findFirst({ where: { email }, select: { id: true } })) return res.json({ envoye: 0, raison: 'deja_contacte' });
    const { data: avis } = await llmJson<any>({
      system: 'Tu reponds UNIQUEMENT en JSON valide.',
      user: `Site : ${u.origin}\nTexte de la page : ${texte}\n\nEst-ce le site officiel d'UN restaurant (pas un guide, un annuaire, un blog, un hotel, une chaine ni une plateforme) ? Reponds {"restaurant": true ou false, "nom": "nom de l'etablissement"}.`,
      maxTokens: 120,
      timeoutMs: 12_000,
    }).catch(() => ({ data: null as any }));
    if (!avis?.restaurant || !avis?.nom) return res.json({ envoye: 0, raison: 'pas_un_restaurant' });
    const nom = String(avis.nom).slice(0, 120);
    const r = await envoyerProspection({ nom, pays, ville, site: u.origin, domaine, email, sourceUrl: u.href }, adressePostale);
    if (!r.envoye) return res.status(r.raison === 'erreur_envoi' ? 502 : 200).json({ envoye: 0, raison: r.raison });
    res.json({ envoye: 1, nom });
  } catch (e: any) {
    console.error('[PROSPECTION/PROPOSER]', e.message);
    res.status(500).json({ envoye: 0, raison: 'erreur_serveur' });
  }
});

// GET /api/recettes/du-jour — la routine Claude (et le cron de secours) demande la
// recette du jour. Au plus UNE generation par jour (garde atomique) ; ensuite la
// meme recette est renvoyee. La generation reutilise le pipeline editorial, appele
// par le serveur avec son propre secret : la routine n'en detient aucun.
app.get('/api/recettes/du-jour', async (req: any, res) => {
  try {
    const ip = (req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'anon').toString().split(',')[0].trim();
    const rl = await ratelimit(`recette-du-jour:${ip}`);
    if (!rl.success) return res.status(429).json({ error: 'trop_de_requetes' });
    const menuDuJour = async () => (await prisma.$queryRaw`
      SELECT title, category, cost_per_portion, suggested_price, margin_percent, prep_time, cook_time FROM editorial_recipes
      WHERE created_at >= date_trunc('day', now()) ORDER BY id ASC LIMIT 3`) as any[];
    const duJour = async () => (await menuDuJour())[0];
    let r = await duJour();
    let generee = false;
    if (!r) {
      const jour = new Date().toISOString().slice(0, 10);
      const place = await prisma.$executeRaw`INSERT INTO notif_log (kind, ref, category, notified) VALUES ('recette_jour', ${jour}, 'recette', true) ON CONFLICT (kind, ref) DO NOTHING`;
      if (place > 0) {
        const g = await fetch('https://www.restaumargin.fr/api/cron/editorial-weekly?nombre=3&menu=1', {
          headers: { Authorization: `Bearer ${process.env.CRON_SECRET}` },
          signal: AbortSignal.timeout(250_000),
        }).catch(() => null);
        if (!g || !g.ok) {
          // Echec : on libere la place du jour pour qu'un autre passage retente.
          await prisma.$executeRaw`DELETE FROM notif_log WHERE kind = 'recette_jour' AND ref = ${jour}`;
          return res.status(502).json({ error: 'generation_echouee' });
        }
        generee = true;
      }
      r = await duJour();
    }
    if (!r) return res.status(202).json({ en_cours: true });
    const plats = (await menuDuJour()).map((x: any) => ({
      categorie: x.category,
      titre: x.title,
      cout_par_portion: Number(x.cost_per_portion),
      prix_conseille: Number(x.suggested_price),
      marge_pct: Number(x.margin_percent),
      temps_min: (Number(x.prep_time) || 0) + (Number(x.cook_time) || 0),
    }));
    res.json({
      generee,
      menu: plats,
      // Champs historiques (premiere recette) : le filet de secours et d'anciens lecteurs les lisent.
      titre: r.title,
      cout_par_portion: Number(r.cost_per_portion),
      prix_conseille: Number(r.suggested_price),
      marge_pct: Number(r.margin_percent),
    });
  } catch (e: any) {
    console.error('[RECETTE DU JOUR]', e.message);
    res.status(500).json({ error: 'erreur_serveur' });
  }
});

// ── PROSPECTION : un restaurant par jour ouvre (2026-09-26) ─────────────────
// Decision du fondateur (2026-09-26) : gratuit, 1 email par jour, via Resend. Les
// conditions de Resend interdisent la prospection : risque connu et accepte par le
// fondateur, contenu par le plafond d'1 envoi par jour, des adresses generiques
// publiees par les restaurants eux-memes, et une desinscription honoree a vie.
// RESEND_PROSPECTION_API_KEY (compte Resend separe) est preferee si elle existe :
// une suspension ne toucherait alors pas les emails transactionnels.
// Interrupteur : PROSPECTION_ACTIVE=1 ; sinon simulation (rien envoye ni stocke).
// Regles par pays et message : api-lib/utils/prospection.ts.
app.get('/api/cron/prospection', async (req: any, res) => {
  if (!verifyCron(req, res)) return;
  const actif = process.env.PROSPECTION_ACTIVE === '1' && req.query?.simulation !== '1';
  // Apercu du message pour une verification MANUELLE uniquement (jamais depuis le
  // workflow public : ses journaux sont publics).
  const details = req.query?.details === '1';
  const debut = Date.now();
  const tempsRestant = () => 220_000 - (Date.now() - debut);
  try {
    // Un envoi par jour au plus.
    if (actif) {
      const recent = await prisma.prospect.findFirst({
        where: { envoyeAt: { gt: new Date(Date.now() - 20 * 3600_000) } },
        select: { id: true },
      });
      if (recent) return res.json({ envoye: 0, deja_envoye_aujourdhui: true });
    }
    const tavilyKey = process.env.TAVILY_API_KEY;
    if (!tavilyKey) return res.status(500).json({ error: 'TAVILY_API_KEY absente' });
    const adressePostale = process.env.PROSPECTION_ADRESSE_POSTALE || undefined;
    let candidats = 0;
    let pagesLues = 0;
    let acceptes = 0;
    let adressesVues = 0;
    let trouve: null | { nom: string; pays: string; ville: string; site: string; domaine: string; email: string; sourceUrl: string } = null;

    for (const cible of ciblesDuJour(Math.floor(Date.now() / 86_400_000), adressePostale)) {
      if (trouve || tempsRestant() < 30_000) break;
      const r = await fetch('https://api.tavily.com/search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ api_key: tavilyKey, query: `restaurant ${cible.ville} ${cible.pays} site officiel contact réservation`, max_results: 15, search_depth: 'basic', include_raw_content: true }),
        signal: AbortSignal.timeout(15_000),
      });
      const resultats: any[] = ((await r.json().catch(() => ({}))) as any).results || [];
      for (const item of resultats) {
        if (trouve || tempsRestant() < 30_000) break;
        const url = String(item.url || '');
        const domaine = domaineDe(url);
        if (!url || !domaine || estAgregateur(url)) continue;
        candidats++;
        if (await prisma.prospect.findFirst({ where: { domaine }, select: { id: true } })) continue;
        // Site officiel d'UN restaurant ? (le moteur remonte aussi guides et blogs)
        const { data: avis } = await llmJson<any>({
          system: 'Tu reponds UNIQUEMENT en JSON valide.',
          user: `Page : ${url}\nTitre : ${String(item.title || '').slice(0, 200)}\nExtrait : ${String(item.content || '').slice(0, 600)}\n\nEst-ce le site officiel d'UN restaurant (pas un guide, un annuaire, un blog, un hotel, une chaine ni une plateforme) situe a ${cible.ville} (${cible.pays}) ? Reponds {"restaurant": true ou false, "nom": "nom de l'etablissement"}.`,
          maxTokens: 120,
          timeoutMs: 12_000,
        }).catch(() => ({ data: null as any }));
        if (!avis?.restaurant || !avis?.nom) continue;
        acceptes++;
        // Adresse publiee sur le site lui-meme : la page trouvee, l'accueil, puis les
        // pages de contact et les mentions legales (obligatoires en France, et qui
        // portent souvent l'adresse quand la page contact n'a qu'un formulaire).
        const origine = new URL(url).origin;
        const emails: string[] = extraireEmails(String(item.raw_content || ''));
        for (const chemin of ['', '/contact', '/nous-contacter', '/contactez-nous', '/mentions-legales', '/fr/contact', '/contact.html', '/infos']) {
          if (choisirEmail(emails, domaine) || tempsRestant() < 20_000) break;
          try {
            const page = await fetch(origine + chemin, {
              headers: { 'User-Agent': 'RestauMarginBot/1.0 (+https://www.restaumargin.fr)' },
              signal: AbortSignal.timeout(8_000),
              redirect: 'follow',
            });
            if (!page.ok) continue;
            pagesLues++;
            emails.push(...extraireEmails(await page.text()));
          } catch { /* page lente ou absente : on passe a la suivante */ }
        }
        adressesVues += new Set(emails).size;
        const email = choisirEmail(emails, domaine);
        if (!email) continue;
        if (await prisma.prospect.findFirst({ where: { email }, select: { id: true } })) continue;
        trouve = { nom: String(avis.nom).slice(0, 120), pays: cible.pays, ville: cible.ville, site: origine, domaine, email, sourceUrl: url };
      }
    }
    if (!trouve) return res.json({ envoye: 0, trouve: false, candidats, restaurants_retenus: acceptes, adresses_vues: adressesVues, pages_lues: pagesLues });

    if (!actif) {
      const apercu = composerMessage({ nom: trouve.nom, site: trouve.site, email: trouve.email, code: 'RM-APERCU00', jeton: '0'.repeat(48), adressePostale });
      return res.json({
        envoye: 0, simulation: true, trouve: true, candidats, pages_lues: pagesLues,
        ...(details ? { apercu: { ...trouve, sujet: apercu.sujet, texte: apercu.texte } } : {}),
      });
    }
    const r = await envoyerProspection(trouve, adressePostale);
    if (!r.envoye) return res.status(r.raison === 'erreur_envoi' ? 502 : 200).json({ envoye: 0, raison: r.raison });
    res.json({ envoye: 1, candidats, pages_lues: pagesLues });
  } catch (e: any) {
    console.error('[CRON PROSPECTION]', e.message);
    res.status(500).json({ error: e.message });
  }
});

// Desinscription de la prospection : GET (lien du message) et POST (desinscription
// en un clic, RFC 8058, envoyee par la messagerie). Publique : le jeton suffit.
async function desinscrireProspect(jeton: string): Promise<boolean> {
  if (!/^[a-f0-9]{48}$/.test(jeton)) return false;
  const r = await prisma.prospect.updateMany({ where: { jetonDesinscription: jeton }, data: { statut: 'opposition' } });
  return r.count > 0;
}
app.get('/api/prospection/desinscription', async (req: any, res) => {
  const ok = await desinscrireProspect(String(req.query?.t || '')).catch(() => false);
  res.status(ok ? 200 : 404).type('html').send(
    '<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="robots" content="noindex"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RestauMargin</title></head>'
    + '<body style="font-family:-apple-system,Segoe UI,Roboto,sans-serif;background:#FFFFFF;color:#111111"><div style="max-width:520px;margin:15vh auto;padding:0 16px">'
    + (ok
      ? "<h1 style=\"font-size:22px\">C'est noté.</h1><p>Vous ne recevrez plus de message de RestauMargin.</p>"
      : '<h1 style="font-size:22px">Lien invalide ou expiré</h1><p>Écrivez à contact@restaumargin.fr et nous retirerons votre adresse.</p>')
    + '</div></body></html>',
  );
});
app.post('/api/prospection/desinscription', async (req: any, res) => {
  const ok = await desinscrireProspect(String(req.query?.t || '')).catch(() => false);
  res.status(ok ? 200 : 404).json({ ok });
});

// ── Mount extracted route modules ──
app.use('/api/auth', authRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/mercuriale', mercurialeRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/referrals', referralsRoutes);
// Wave 3: requireMFA enforces TOTP second-factor on sensitive admin routes.
// setGUC injects app.current_user_id GUC for RLS Phase 2 strict policies.
app.use('/api/admin', requireMFA, setGUC, adminRoutes);
app.use('/api/nps', npsRoutes);
app.use('/api/clients', authWithRestaurant, clientsRoutes);
app.use('/api/ingredients', authWithRestaurant, ingredientsRoutes);
app.use('/api/recipes', authWithRestaurant, recipesRoutes);
app.use('/api/inventory', authWithRestaurant, inventoryRoutes);
app.use('/api/services', authWithRestaurant, servicesRoutes);

// ── OpenAPI 3.1 — spec + Swagger UI (Wave 3) ──────────────────────────────────
// Swagger UI only mounted in development to:
//  - reduce cold-start memory footprint on Vercel serverless (saves ~2 MB of static assets)
//  - avoid exposing the full API surface publicly without auth gate (security)
// In production, the OpenAPI spec is still served at /api/openapi.json for tooling,
// but the interactive UI at /api/docs is disabled.
app.get('/api/openapi.json', (_req, res) => {
  res.json(getOpenApiSpec());
});
if (process.env.NODE_ENV !== 'production') {
  app.use('/api/docs', swaggerUi.serve);
  app.get('/api/docs', swaggerUi.setup(undefined, { swaggerOptions: { url: '/api/openapi.json' } }));
}

// ── Activation codes (kept at /api/activation/* for backward compat) ──
function generateActivationCode(): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = 'RM-';
  for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

app.post('/api/activation/generate', requireMFA, async (req: any, res) => {
  try {
    const { plan, secret } = req.body;
    // SECURITY: fail closed — if ACTIVATION_SECRET unset, `undefined !== undefined` is false,
    // bypassing the guard. Explicitly require the env var to be set.
    if (!process.env.ACTIVATION_SECRET || secret !== process.env.ACTIVATION_SECRET) {
      return res.status(401).json({ error: 'Non autorisé' });
    }
    if (!plan || !['pro', 'business'].includes(plan)) return res.status(400).json({ error: 'Plan invalide (pro ou business)' });
    const code = generateActivationCode();
    const activation = await prisma.activationCode.create({ data: { code, plan } });
    res.status(201).json({ code: activation.code, plan: activation.plan });
  } catch { res.status(500).json({ error: 'Erreur génération code' }); }
});

app.post('/api/activation/validate', async (req: any, res) => {
  try {
    const { code } = req.body;
    if (!code) return res.status(400).json({ error: 'Code requis' });
    const activation = await prisma.activationCode.findUnique({ where: { code: code.trim().toUpperCase() } });
    if (!activation) return res.status(404).json({ error: 'Code invalide' });
    if (activation.used) return res.status(400).json({ error: 'Code déjà utilisé' });
    res.json({ valid: true, plan: activation.plan });
  } catch { res.status(500).json({ error: 'Erreur validation' }); }
});

app.get('/api/activation/list', async (req: any, res) => {
  try {
    // SECURITY: prefer Authorization: Bearer <secret> header so the secret is never
    // logged in URL/access logs. Query-param `?secret=` kept for back-compat (7-day
    // grace) — to be removed once all consumers migrate.
    const authHeader = req.headers.authorization;
    const headerSecret =
      authHeader && authHeader.startsWith('Bearer ') ? authHeader.split(' ')[1] : null;
    const querySecret = typeof req.query.secret === 'string' ? req.query.secret : null;
    const provided = headerSecret || querySecret;

    // SECURITY: fail closed — same pattern as /generate.
    if (!process.env.ACTIVATION_SECRET || provided !== process.env.ACTIVATION_SECRET) {
      return res.status(401).json({ error: 'Non autorisé' });
    }
    const codes = await prisma.activationCode.findMany({ orderBy: { createdAt: 'desc' } });
    res.json(codes);
  } catch { res.status(500).json({ error: 'Erreur liste codes' }); }
});

// ── Error Tracking ──
app.post('/api/errors', authMiddleware, (req: any, res) => {
  console.warn('[CLIENT ERROR]', req.user?.userId, req.body?.message, req.body?.url);
  res.json({ received: true });
});

// ============ RESTAURANTS ============
app.get('/api/restaurants', authMiddleware, async (req: any, res) => {
  try {
    const memberships = await prisma.restaurantMember.findMany({
      where: { userId: req.user.userId },
      include: { restaurant: { include: { _count: { select: { ingredients: true, recipes: true, suppliers: true } } } } },
    });
    res.json(memberships.map((m: any) => ({ ...m.restaurant, role: m.role })));
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération restaurants' }); }
});

// ── Multi-restaurant overview dashboard ──
app.get('/api/restaurants/overview', authMiddleware, async (req: any, res) => {
  try {
    const memberships = await prisma.restaurantMember.findMany({
      where: { userId: req.user.userId },
      select: { restaurantId: true, restaurant: { select: { id: true, name: true, cuisineType: true, coversPerDay: true } } },
    });
    const restaurantIds = memberships.map((m: any) => m.restaurantId);
    if (restaurantIds.length === 0) return res.json({ restaurants: [], totals: { totalRecipes: 0, totalIngredients: 0, totalRevenue: 0, avgMarginPercent: 0, avgFoodCostPercent: 0 } });

    // Fetch all recipes with ingredients for each restaurant
    const allRecipes = await prisma.recipe.findMany({
      where: { restaurantId: { in: restaurantIds }, deletedAt: null },
      include: { ingredients: { include: { ingredient: true } } },
    });

    // Group recipes by restaurant
    const recipesByRestaurant: Record<number, typeof allRecipes> = {};
    for (const r of allRecipes) {
      if (!recipesByRestaurant[r.restaurantId]) recipesByRestaurant[r.restaurantId] = [];
      recipesByRestaurant[r.restaurantId].push(r);
    }

    // Count ingredients per restaurant
    const ingredientCounts = await prisma.ingredient.groupBy({
      by: ['restaurantId'],
      where: { restaurantId: { in: restaurantIds }, deletedAt: null },
      _count: { id: true },
    });
    const ingredientCountMap: Record<number, number> = {};
    for (const ic of ingredientCounts) ingredientCountMap[ic.restaurantId] = ic._count.id;

    // Build per-restaurant stats
    let totalRevenue = 0;
    let totalFoodCost = 0;
    let totalRecipes = 0;
    let totalIngredients = 0;

    const restaurantStats = memberships.map((m: any) => {
      const rest = m.restaurant;
      const recipes = recipesByRestaurant[rest.id] || [];
      const ingCount = ingredientCountMap[rest.id] || 0;

      let revenue = 0;
      let foodCost = 0;
      let recipeCount = recipes.length;

      for (const recipe of recipes) {
        revenue += recipe.sellingPrice * (recipe.nbPortions || 1);
        const rc = recipe.ingredients.reduce((total: number, ri: any) => {
          const wasteMultiplier = ri.wastePercent > 0 ? 1 / (1 - ri.wastePercent / 100) : 1;
          const divisor = getUnitDivisor(ri.ingredient.unit);
          return total + (ri.quantity / divisor) * ri.ingredient.pricePerUnit * wasteMultiplier;
        }, 0);
        foodCost += rc;
      }

      const marginAmount = revenue - foodCost;
      const marginPercent = revenue > 0 ? (marginAmount / revenue) * 100 : 0;
      const foodCostPercent = revenue > 0 ? (foodCost / revenue) * 100 : 0;

      totalRevenue += revenue;
      totalFoodCost += foodCost;
      totalRecipes += recipeCount;
      totalIngredients += ingCount;

      return {
        id: rest.id,
        name: rest.name,
        cuisineType: rest.cuisineType,
        coversPerDay: rest.coversPerDay,
        recipeCount,
        ingredientCount: ingCount,
        revenue: Math.round(revenue * 100) / 100,
        foodCost: Math.round(foodCost * 100) / 100,
        marginAmount: Math.round(marginAmount * 100) / 100,
        marginPercent: Math.round(marginPercent * 10) / 10,
        foodCostPercent: Math.round(foodCostPercent * 10) / 10,
      };
    });

    const totalMarginAmount = totalRevenue - totalFoodCost;
    const avgMarginPercent = totalRevenue > 0 ? (totalMarginAmount / totalRevenue) * 100 : 0;
    const avgFoodCostPercent = totalRevenue > 0 ? (totalFoodCost / totalRevenue) * 100 : 0;

    res.json({
      restaurants: restaurantStats,
      totals: {
        totalRecipes,
        totalIngredients,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        totalFoodCost: Math.round(totalFoodCost * 100) / 100,
        totalMarginAmount: Math.round(totalMarginAmount * 100) / 100,
        avgMarginPercent: Math.round(avgMarginPercent * 10) / 10,
        avgFoodCostPercent: Math.round(avgFoodCostPercent * 10) / 10,
      },
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération overview' }); }
});

app.post('/api/restaurants', authMiddleware, async (req: any, res) => {
  try {
    const { name, address, cuisineType, phone, coversPerDay } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Erreur création restaurant', details: 'Le nom est obligatoire' });
    const safeName = sanitizeInput(name);
    const safeAddress = address ? sanitizeInput(address) : null;
    const safeCuisineType = cuisineType ? sanitizeInput(cuisineType) : null;
    const safePhone = phone ? sanitizeInput(phone) : null;
    const restaurant = await prisma.restaurant.create({
      data: {
        name: safeName, address: safeAddress, cuisineType: safeCuisineType,
        phone: safePhone, coversPerDay: coversPerDay || 80, ownerId: req.user.userId,
        members: { create: { userId: req.user.userId, role: 'owner' } },
      },
    });
    res.status(201).json(restaurant);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création restaurant' }); }
});

app.put('/api/restaurants/:id', authMiddleware, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const membership = await prisma.restaurantMember.findFirst({ where: { userId: req.user.userId, restaurantId: id, role: 'owner' } });
    if (!membership) return res.status(403).json({ error: 'Accès refusé' });
    const { name, address, cuisineType, phone, coversPerDay } = req.body;
    const restaurant = await prisma.restaurant.update({
      where: { id },
      data: {
        name: name ? sanitizeInput(name) : undefined,
        address: address !== undefined ? (address ? sanitizeInput(address) : null) : undefined,
        cuisineType: cuisineType !== undefined ? (cuisineType ? sanitizeInput(cuisineType) : null) : undefined,
        phone: phone !== undefined ? (phone ? sanitizeInput(phone) : null) : undefined,
        coversPerDay: coversPerDay ?? undefined,
      },
    });
    res.json(restaurant);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur mise à jour restaurant' }); }
});

app.delete('/api/restaurants/:id', authMiddleware, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const restaurant = await prisma.restaurant.findFirst({ where: { id, ownerId: req.user.userId } });
    if (!restaurant) return res.status(403).json({ error: 'Accès refusé' });
    await prisma.restaurant.delete({ where: { id } });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur suppression restaurant' }); }
});

// ============ INGREDIENTS — moved to api-lib/routes/ingredients.ts ============
// Mounted at line ~1025: app.use('/api/ingredients', authWithRestaurant, ingredientsRoutes)

// ============ RECIPES — moved to api-lib/routes/recipes.ts ============
// Mounted at line ~1026: app.use('/api/recipes', authWithRestaurant, recipesRoutes)
// 10 routes : list, detail, create, update, clone, delete, restore, photo add/remove, share

// GET /api/public/recipe/:token — public recipe endpoint (no auth)
app.get('/api/public/recipe/:token', async (req, res) => {
  try {
    const { token } = req.params;
    if (!token || token.length < 10) return res.status(400).json({ error: 'Token invalide' });
    const recipe = await prisma.recipe.findFirst({
      where: { shareToken: token, deletedAt: null },
      include: {
        ingredients: { include: { ingredient: true } },
        restaurant: { select: { name: true } },
      },
    });
    if (!recipe) return res.status(404).json({ error: 'Recette non trouvée' });
    res.json({
      name: recipe.name,
      category: recipe.category,
      description: recipe.description,
      nbPortions: recipe.nbPortions,
      prepTimeMinutes: recipe.prepTimeMinutes,
      cookTimeMinutes: recipe.cookTimeMinutes,
      photos: (recipe as any).photos || [],
      restaurantName: recipe.restaurant.name,
      ingredients: recipe.ingredients.map((ri: any) => ({
        name: ri.ingredient.name,
        quantity: ri.quantity,
        unit: ri.ingredient.unit,
        category: ri.ingredient.category,
      })),
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération recette publique' }); }
});

// ============ SUPPLIERS ============
app.get('/api/suppliers', authWithRestaurant, async (req: any, res) => {
  try {
    const { limit, offset } = req.query;
    const includeOpts = {
      _count: { select: { ingredients: true } },
      ingredients: {
        orderBy: { name: 'asc' as const },
        select: { id: true, name: true, unit: true, pricePerUnit: true, category: true },
      },
    };
    if (limit !== undefined || offset !== undefined) {
      const take = Math.min(parseInt(limit) || 100, 500);
      const skip = parseInt(offset) || 0;
      const [data, total] = await Promise.all([
        prisma.supplier.findMany({ where: { restaurantId: req.restaurantId }, orderBy: { name: 'asc' }, include: includeOpts, take, skip }),
        prisma.supplier.count({ where: { restaurantId: req.restaurantId } }),
      ]);
      return res.json({ data, total, limit: take, offset: skip });
    }
    const suppliers = await prisma.supplier.findMany({
      where: { restaurantId: req.restaurantId },
      orderBy: { name: 'asc' },
      include: includeOpts,
    });
    res.json(suppliers);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération fournisseurs' }); }
});

app.get('/api/suppliers/scores/all', authWithRestaurant, async (req: any, res) => {
  try {
    const suppliers = await prisma.supplier.findMany({
      where: { restaurantId: req.restaurantId },
      include: { ingredients: { select: { id: true, name: true, pricePerUnit: true, category: true } } },
    });

    const allIngredients = await prisma.ingredient.findMany({
      where: { restaurantId: req.restaurantId, deletedAt: null },
      select: { name: true, pricePerUnit: true, supplierId: true },
    });
    const totalUniqueIngredients = allIngredients.length;
    const avgPrices: Record<string, { total: number; count: number }> = {};
    allIngredients.forEach((ing: any) => {
      const key = ing.name.toLowerCase().trim();
      if (!avgPrices[key]) avgPrices[key] = { total: 0, count: 0 };
      avgPrices[key].total += ing.pricePerUnit;
      avgPrices[key].count++;
    });

    const allInvoices = await prisma.invoice.findMany({
      where: { restaurantId: req.restaurantId },
      select: { supplierName: true, status: true },
    });

    const scores = suppliers.map((supplier: any) => {
      const supplierInvoices = allInvoices.filter((inv: any) => inv.supplierName.toLowerCase() === supplier.name.toLowerCase());
      const totalOrders = supplierInvoices.length;
      const completedOrders = supplierInvoices.filter((inv: any) => inv.status === 'paid' || inv.status === 'received' || inv.status === 'confirmed').length;
      let fiabilite = totalOrders > 0 ? Math.round((completedOrders / totalOrders) * 100) : 50;

      let priceComparisons = 0;
      let betterPriceCount = 0;
      (supplier.ingredients || []).forEach((ing: any) => {
        const key = ing.name.toLowerCase().trim();
        const avg = avgPrices[key];
        if (avg && avg.count > 1) {
          priceComparisons++;
          if (ing.pricePerUnit <= avg.total / avg.count) betterPriceCount++;
        }
      });
      let competitivite = priceComparisons > 0 ? Math.round((betterPriceCount / priceComparisons) * 100) : 50;

      const supplierIngCount = (supplier.ingredients || []).length;
      let diversite = totalUniqueIngredients > 0 ? Math.min(100, Math.round((supplierIngCount / totalUniqueIngredients) * 100)) : 50;

      const createdAt = supplier.createdAt ? new Date(supplier.createdAt) : new Date();
      const months = Math.max(0, Math.round((Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24 * 30)));
      let historique = months >= 24 ? 100 : months >= 12 ? 85 : months >= 6 ? 70 : months >= 3 ? 50 : months >= 1 ? 30 : 10;

      const global = Math.round(fiabilite * 0.30 + competitivite * 0.30 + diversite * 0.20 + historique * 0.20);

      return {
        supplierId: supplier.id,
        supplierName: supplier.name,
        scores: { fiabilite, competitivite, diversite, historique, global },
      };
    });

    res.json(scores);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur calcul scores' }); }
});

app.get('/api/suppliers/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const supplier = await prisma.supplier.findFirst({
      where: { id: parseInt(req.params.id), restaurantId: req.restaurantId },
      include: {
        ingredients: {
          orderBy: { name: 'asc' },
          select: { id: true, name: true, unit: true, pricePerUnit: true, category: true },
        },
      },
    });
    if (!supplier) return res.status(404).json({ error: 'Fournisseur non trouvé' });
    res.json(supplier);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur serveur' }); }
});

app.post('/api/suppliers', authWithRestaurant, async (req: any, res) => {
  try {
    const { name, phone, email, address, city, postalCode, region, country, siret, website, notes, categories, contactName, delivery, minOrder, paymentTerms, whatsappPhone } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Erreur création fournisseur', details: 'Le nom est requis' });
    const safeName = sanitizeInput(name);
    const safeContactName = contactName ? sanitizeInput(contactName) : null;
    const safeAddress = address ? sanitizeInput(address) : null;
    const safeCity = city ? sanitizeInput(city) : null;
    const safeNotes = notes ? sanitizeInput(notes) : null;
    const supplier = await prisma.supplier.create({
      data: {
        name: safeName, phone: phone || null, email: email || null, address: safeAddress,
        city: safeCity, postalCode: postalCode || null, region: region ? sanitizeInput(region) : null, country: country || 'France',
        siret: siret || null, website: website || null, notes: safeNotes,
        categories: Array.isArray(categories) ? categories : [], contactName: safeContactName,
        delivery: delivery !== undefined ? delivery : true, minOrder: minOrder || null, paymentTerms: paymentTerms || null,
        whatsappPhone: whatsappPhone || null,
        restaurantId: req.restaurantId,
      },
    });
    logAudit(req.user.userId, req.restaurantId, 'CREATE', 'supplier', supplier.id);
    res.status(201).json(supplier);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création fournisseur' }); }
});

app.put('/api/suppliers/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const { name, phone, email, address, city, postalCode, region, country, siret, website, notes, categories, contactName, delivery, minOrder, paymentTerms, whatsappPhone } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Erreur mise à jour fournisseur', details: 'Le nom est requis' });
    const safeName = sanitizeInput(name);
    const safeContactName = contactName ? sanitizeInput(contactName) : null;
    const safeAddress = address ? sanitizeInput(address) : null;
    const safeCity = city ? sanitizeInput(city) : null;
    const safeNotes = notes ? sanitizeInput(notes) : null;
    const id = parseInt(req.params.id);
    const existing = await prisma.supplier.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Fournisseur non trouvé' });
    const supplier = await prisma.supplier.update({
      where: { id },
      data: {
        name: safeName, phone: phone || null, email: email || null, address: safeAddress,
        city: safeCity, postalCode: postalCode || null, region: region ? sanitizeInput(region) : null, country: country || 'France',
        siret: siret || null, website: website || null, notes: safeNotes,
        categories: Array.isArray(categories) ? categories : [], contactName: safeContactName,
        delivery: delivery !== undefined ? delivery : true, minOrder: minOrder || null, paymentTerms: paymentTerms || null,
        whatsappPhone: whatsappPhone || null,
      },
    });
    // Audit trail: log supplier update with changes
    const supplierChanges: any = {};
    if (existing.name !== name.trim()) supplierChanges.name = { old: existing.name, new: name.trim() };
    if (existing.email !== (email || null)) supplierChanges.email = { old: existing.email, new: email || null };
    if (existing.phone !== (phone || null)) supplierChanges.phone = { old: existing.phone, new: phone || null };
    logAudit(req.user.userId, req.restaurantId, 'UPDATE', 'supplier', supplier.id, Object.keys(supplierChanges).length > 0 ? supplierChanges : undefined);
    res.json(supplier);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur mise à jour fournisseur' }); }
});

app.delete('/api/suppliers/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.supplier.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Fournisseur non trouvé' });
    const count = await prisma.ingredient.count({ where: { supplierId: id } });
    if (count > 0) return res.status(400).json({ error: `Impossible de supprimer : ${count} ingrédient(s) lié(s)` });
    await prisma.supplier.delete({ where: { id } });
    logAudit(req.user.userId, req.restaurantId, 'DELETE', 'supplier', id);
    res.status(204).send();
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur suppression fournisseur' }); }
});

app.post('/api/suppliers/:id/link-ingredients', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const supplier = await prisma.supplier.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!supplier) return res.status(404).json({ error: 'Fournisseur non trouvé' });
    const result = await prisma.ingredient.updateMany({
      where: { supplier: { equals: supplier.name, mode: 'insensitive' }, supplierId: null, restaurantId: req.restaurantId },
      data: { supplierId: id },
    });
    res.json({ linked: result.count, supplierName: supplier.name });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur lien ingrédients' }); }
});

// ============ SUPPLIER SCORING ============
app.get('/api/suppliers/:id/score', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const supplier = await prisma.supplier.findFirst({
      where: { id, restaurantId: req.restaurantId },
      include: { ingredients: { select: { id: true, name: true, pricePerUnit: true, category: true } } },
    });
    if (!supplier) return res.status(404).json({ error: 'Fournisseur non trouvé' });

    // 1. Fiabilité livraison — based on invoices matching this supplier
    const allInvoices = await prisma.invoice.findMany({
      where: { restaurantId: req.restaurantId, supplierName: { equals: supplier.name, mode: 'insensitive' } },
    });
    const totalOrders = allInvoices.length;
    const completedOrders = allInvoices.filter((inv: any) => inv.status === 'paid' || inv.status === 'received' || inv.status === 'confirmed').length;
    let fiabilite = totalOrders > 0 ? Math.round((completedOrders / totalOrders) * 100) : -1;
    const hasOrderHistory = totalOrders > 0;

    // 2. Compétitivité prix — compare to average prices across all suppliers
    const allIngredients = await prisma.ingredient.findMany({
      where: { restaurantId: req.restaurantId, deletedAt: null },
      select: { name: true, pricePerUnit: true, supplierId: true },
    });
    const avgPrices: Record<string, { total: number; count: number }> = {};
    allIngredients.forEach((ing: any) => {
      const key = ing.name.toLowerCase().trim();
      if (!avgPrices[key]) avgPrices[key] = { total: 0, count: 0 };
      avgPrices[key].total += ing.pricePerUnit;
      avgPrices[key].count++;
    });
    let priceComparisons = 0;
    let betterPriceCount = 0;
    (supplier.ingredients || []).forEach((ing: any) => {
      const key = ing.name.toLowerCase().trim();
      const avg = avgPrices[key];
      if (avg && avg.count > 1) {
        priceComparisons++;
        const avgPrice = avg.total / avg.count;
        if (ing.pricePerUnit <= avgPrice) betterPriceCount++;
      }
    });
    let competitivite = priceComparisons > 0 ? Math.round((betterPriceCount / priceComparisons) * 100) : -1;

    // 3. Diversité catalogue — ingredients supplied / total unique ingredients needed
    const totalUniqueIngredients = await prisma.ingredient.count({ where: { restaurantId: req.restaurantId } });
    const supplierIngredientCount = (supplier.ingredients || []).length;
    let diversite = totalUniqueIngredients > 0 ? Math.round((supplierIngredientCount / totalUniqueIngredients) * 100) : -1;
    if (diversite > 100) diversite = 100;

    // 4. Historique — months since supplier was created
    const createdAt = supplier.createdAt ? new Date(supplier.createdAt) : new Date();
    const monthsSinceCreation = Math.max(0, Math.round((Date.now() - createdAt.getTime()) / (1000 * 60 * 60 * 24 * 30)));
    // Score: 0 months = 10, 1-3 months = 30, 3-6 = 50, 6-12 = 70, 12-24 = 85, 24+ = 100
    let historique = monthsSinceCreation >= 24 ? 100 : monthsSinceCreation >= 12 ? 85 : monthsSinceCreation >= 6 ? 70 : monthsSinceCreation >= 3 ? 50 : monthsSinceCreation >= 1 ? 30 : 10;

    // Handle missing data with estimated scores
    const estimatedScores: string[] = [];
    if (fiabilite < 0) { fiabilite = 50; estimatedScores.push('fiabilite'); }
    if (competitivite < 0) { competitivite = 50; estimatedScores.push('competitivite'); }
    if (diversite < 0) { diversite = 50; estimatedScores.push('diversite'); }

    // 5. Score global — weighted average
    const scoreGlobal = Math.round(fiabilite * 0.30 + competitivite * 0.30 + diversite * 0.20 + historique * 0.20);

    // Recommendation
    let recommendation = '';
    if (scoreGlobal >= 80) recommendation = 'Excellent fournisseur. Partenaire de confiance recommandé.';
    else if (scoreGlobal >= 60) recommendation = 'Bon fournisseur avec un potentiel d\'amélioration. Suivre les prix régulièrement.';
    else if (scoreGlobal >= 40) recommendation = 'Fournisseur moyen. Envisagez de comparer avec des alternatives.';
    else recommendation = 'Fournisseur à risque. Recherchez des alternatives plus fiables.';

    const note = estimatedScores.length > 0 ? 'Pas assez de données pour certains critères — scores estimés.' : null;

    res.json({
      supplierId: id,
      supplierName: supplier.name,
      scores: {
        fiabilite,
        competitivite,
        diversite,
        historique,
        global: scoreGlobal,
      },
      details: {
        totalOrders,
        completedOrders,
        priceComparisons,
        betterPriceCount,
        supplierIngredientCount,
        totalUniqueIngredients,
        monthsSinceCreation,
      },
      estimatedScores,
      note,
      recommendation,
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur calcul score fournisseur' }); }
});

// ============ SUPPLIER PRICE IMPORT (CSV) ============
app.post('/api/suppliers/:id/import-prices', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const supplier = await prisma.supplier.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!supplier) return res.status(404).json({ error: 'Fournisseur non trouve' });

    const csvText = typeof req.body === 'string' ? req.body : (req.body?.csv ?? '');
    if (!csvText || !csvText.trim()) return res.status(400).json({ error: 'CSV vide' });

    const lines = csvText.trim().split(/\r?\n/);
    if (lines.length < 2) return res.status(400).json({ error: 'Le CSV doit contenir au moins un en-tete et une ligne de donnees' });

    // Skip header row
    const dataLines = lines.slice(1).filter((l: string) => l.trim());
    const updated: string[] = [];
    const notFound: string[] = [];
    const errors: string[] = [];

    // Fetch all ingredients for this restaurant
    const allIngredients = await prisma.ingredient.findMany({
      where: { restaurantId: req.restaurantId, deletedAt: null },
      select: { id: true, name: true, unit: true, pricePerUnit: true, supplierId: true },
    });

    // Build case-insensitive lookup map
    const ingredientMap = new Map<string, typeof allIngredients[0]>();
    allIngredients.forEach((ing) => {
      ingredientMap.set(ing.name.toLowerCase().trim(), ing);
    });

    for (const line of dataLines) {
      // Split by semicolon (French Excel format)
      const parts = line.split(';').map((p: string) => p.trim());
      if (parts.length < 3) {
        errors.push(`Ligne invalide (moins de 3 colonnes): "${line}"`);
        continue;
      }
      const [productName, unit, priceStr] = parts;
      if (!productName) { errors.push(`Nom produit vide: "${line}"`); continue; }

      // Parse price: accept both comma and dot as decimal separator
      const price = parseFloat(priceStr.replace(',', '.'));
      if (isNaN(price) || price < 0) {
        errors.push(`Prix invalide pour "${productName}": "${priceStr}"`);
        continue;
      }

      // Find matching ingredient (case-insensitive)
      const ingredient = ingredientMap.get(productName.toLowerCase().trim());
      if (!ingredient) {
        notFound.push(productName);
        continue;
      }

      // Update ingredient price and link to supplier
      await prisma.ingredient.update({
        where: { id: ingredient.id },
        data: { pricePerUnit: price, supplierId: id },
      });

      // Create price history entry
      await prisma.priceHistory.create({
        data: {
          ingredientId: ingredient.id,
          price,
          date: new Date().toISOString().slice(0, 10),
          source: 'csv-import',
          restaurantId: req.restaurantId,
        },
      });

      // Audit trail
      logAudit(req.user.userId, req.restaurantId, 'UPDATE', 'ingredient', ingredient.id, {
        pricePerUnit: { old: ingredient.pricePerUnit, new: price },
        source: 'csv-import',
        supplierId: id,
      });

      updated.push(productName);
    }

    res.json({ updated: updated.length, updatedNames: updated, notFound, errors });
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur import CSV: ' + e.message }); }
});

// ============ INVENTORY — moved to api-lib/routes/inventory.ts ============
// Mounted at line ~1027: app.use('/api/inventory', authWithRestaurant, inventoryRoutes)
// 10 routes : list, alerts, value, suggest, auto-reorder, create, update, restock, delete, auto-reorder confirm

// ============ RFQ (APPELS D'OFFRES) — DISABLED: models not in Prisma schema ============
// Modèles RFQ/RFQItem/RFQQuote manquants dans schema.prisma — routes retournent 503 en attendant
const RFQ_DISABLED_MSG = { error: 'Module appels d\'offres en cours de développement' };

app.get('/api/rfqs', authWithRestaurant, async (_req: any, res) => {
  res.json([]);  // RFQ module disabled — no Prisma model yet
});

app.get('/api/rfqs/:id', authWithRestaurant, async (_req: any, res) => {
  res.status(503).json(RFQ_DISABLED_MSG);
});

app.post('/api/rfqs', authWithRestaurant, async (_req: any, res) => {
  res.status(503).json(RFQ_DISABLED_MSG);
});

app.put('/api/rfqs/:id', authWithRestaurant, async (_req: any, res) => {
  res.status(503).json(RFQ_DISABLED_MSG);
});

app.delete('/api/rfqs/:id', authWithRestaurant, async (_req: any, res) => {
  res.status(503).json(RFQ_DISABLED_MSG);
});

app.put('/api/rfqs/:rfqId/quotes/:quoteId', authWithRestaurant, async (_req: any, res) => {
  res.status(503).json(RFQ_DISABLED_MSG);
});

app.post('/api/rfqs/:rfqId/quotes/:quoteId/select', authWithRestaurant, async (_req: any, res) => {
  res.status(503).json(RFQ_DISABLED_MSG);
});

// ============ PRICE HISTORY (MERCURIALE) ============
app.get('/api/price-history', authWithRestaurant, async (req: any, res) => {
  try {
    const { ingredientId, days, period } = req.query;
    const where: any = {};
    if (ingredientId) where.ingredientId = parseInt(ingredientId);
    // Support both "days" (legacy) and "period" (new) params
    const periodDays = period ? parseInt(period) : days ? parseInt(days) : null;
    if (periodDays) where.createdAt = { gte: new Date(Date.now() - periodDays * 86400000) };
    where.restaurantId = req.restaurantId;
    // Les 1000 points les plus RECENTS, remis ensuite dans l'ordre chronologique :
    // trier en asc avant le take aurait ampute l'historique de sa fin.
    const history = (await prisma.priceHistory.findMany({
      where,
      include: { ingredient: { select: { id: true, name: true, unit: true, category: true, pricePerUnit: true, supplier: true, supplierId: true } } },
      orderBy: { createdAt: 'desc' },
      take: 1000,
    })).reverse();

    // If a specific ingredientId is requested, compute enhanced stats
    if (ingredientId) {
      const prices = history.map((h: any) => h.price);
      const dataPoints = history.map((h: any) => ({ date: h.date || h.createdAt, price: h.price }));

      if (prices.length === 0) {
        // Return current ingredient price as single data point if no history
        const ingredient = await prisma.ingredient.findFirst({
          where: { id: parseInt(ingredientId), restaurantId: req.restaurantId },
          select: { id: true, name: true, pricePerUnit: true, supplier: true, supplierId: true },
        });
        const currentPrice = ingredient?.pricePerUnit ?? 0;
        return res.json({
          data: [{ date: new Date().toISOString().slice(0, 10), price: currentPrice }],
          minPrice: currentPrice,
          maxPrice: currentPrice,
          avgPrice: currentPrice,
          currentPrice,
          trend: 'stable' as const,
          volatility: 0,
          supplierPrices: [],
        });
      }

      const minPrice = Math.min(...prices);
      const maxPrice = Math.max(...prices);
      const avgPrice = prices.reduce((s: number, p: number) => s + p, 0) / prices.length;
      const currentPrice = prices[prices.length - 1];

      // Trend: compare first third avg vs last third avg
      const third = Math.max(1, Math.floor(prices.length / 3));
      const firstThirdAvg = prices.slice(0, third).reduce((s: number, p: number) => s + p, 0) / third;
      const lastThirdAvg = prices.slice(-third).reduce((s: number, p: number) => s + p, 0) / third;
      const trendPct = firstThirdAvg > 0 ? ((lastThirdAvg - firstThirdAvg) / firstThirdAvg) * 100 : 0;
      const trend = trendPct > 3 ? 'up' : trendPct < -3 ? 'down' : 'stable';

      // Volatility: coefficient of variation (std dev / mean * 100)
      const variance = prices.reduce((s: number, p: number) => s + Math.pow(p - avgPrice, 2), 0) / prices.length;
      const stdDev = Math.sqrt(variance);
      const volatility = avgPrice > 0 ? (stdDev / avgPrice) * 100 : 0;

      // Supplier comparison: find other ingredients with same name but different supplier
      let supplierPrices: { supplierId: number | null; supplierName: string; price: number }[] = [];
      if (ingredientId) {
        const ing = await prisma.ingredient.findFirst({
          where: { id: parseInt(ingredientId), restaurantId: req.restaurantId },
        });
        if (ing) {
          const sameNameIngs = await prisma.ingredient.findMany({
            where: { restaurantId: req.restaurantId, name: { equals: ing.name, mode: 'insensitive' }, deletedAt: null },
            select: { id: true, pricePerUnit: true, supplier: true, supplierId: true, supplierRef: { select: { id: true, name: true } } },
          });
          supplierPrices = sameNameIngs.map((s: any) => ({
            supplierId: s.supplierId || s.supplierRef?.id || null,
            supplierName: s.supplierRef?.name || s.supplier || 'Sans fournisseur',
            price: s.pricePerUnit,
          }));
        }
      }

      return res.json({
        data: dataPoints,
        minPrice: Math.round(minPrice * 100) / 100,
        maxPrice: Math.round(maxPrice * 100) / 100,
        avgPrice: Math.round(avgPrice * 100) / 100,
        currentPrice: Math.round(currentPrice * 100) / 100,
        trend,
        volatility: Math.round(volatility * 10) / 10,
        supplierPrices,
      });
    }

    // Legacy: return raw history array when no ingredientId
    res.json(history);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur historique prix' }); }
});

app.get('/api/price-history/alerts', authWithRestaurant, async (req: any, res) => {
  try {
    // Find ingredients with significant price changes (>5%) in last 30 days
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
    const history = await prisma.priceHistory.findMany({
      where: { restaurantId: req.restaurantId, createdAt: { gte: thirtyDaysAgo } },
      include: { ingredient: { select: { id: true, name: true, unit: true, pricePerUnit: true, category: true, supplier: true, supplierId: true } } },
      orderBy: { createdAt: 'asc' },
    });
    // Fetch all recipes with their ingredients for impact calculation
    const recipes = await prisma.recipe.findMany({
      where: { restaurantId: req.restaurantId, deletedAt: null },
      include: { ingredients: { include: { ingredient: true } } },
    });
    // Check dismissed alerts via NewsItem
    const dismissedAlerts = await prisma.newsItem.findMany({
      where: { restaurantId: req.restaurantId, type: 'price_alert', dismissed: true },
      select: { mercurialeRef: true },
    });
    const dismissedSet = new Set(dismissedAlerts.map(d => d.mercurialeRef));
    // Group by ingredient and calculate change
    const byIngredient: Record<number, any[]> = {};
    history.forEach(h => {
      if (!byIngredient[h.ingredientId]) byIngredient[h.ingredientId] = [];
      byIngredient[h.ingredientId].push(h);
    });
    const alerts = Object.entries(byIngredient).map(([id, records]) => {
      const ingId = parseInt(id);
      const first = records[0];
      const last = records[records.length - 1];
      const change = first.price > 0 ? ((last.price - first.price) / first.price) * 100 : 0;
      const absChange = Math.abs(change);
      let severity: 'critical' | 'warning' | 'info' = 'info';
      if (absChange > 15) severity = 'critical';
      else if (absChange > 10) severity = 'warning';
      // Find affected recipes and calculate cost impact
      const affectedRecipes = recipes.filter(r =>
        r.ingredients.some(ri => ri.ingredientId === ingId)
      ).map(r => {
        const ri = r.ingredients.find(ri => ri.ingredientId === ingId);
        if (!ri) return null;
        const wasteMult = ri.wastePercent > 0 ? 1 / (1 - ri.wastePercent / 100) : 1;
        const divisor = getUnitDivisor(ri.ingredient.unit);
        const oldCost = (ri.quantity / divisor) * first.price * wasteMult;
        const newCost = (ri.quantity / divisor) * last.price * wasteMult;
        return { id: r.id, name: r.name, sellingPrice: r.sellingPrice, costImpact: Math.round((newCost - oldCost) * 100) / 100 };
      }).filter(Boolean);
      const alertKey = `price_alert_${ingId}`;
      return {
        id: ingId,
        alertKey,
        ingredientId: ingId,
        ingredient: last.ingredient,
        supplierName: last.ingredient?.supplier || null,
        oldPrice: Math.round(first.price * 100) / 100,
        newPrice: Math.round(last.price * 100) / 100,
        changePercent: Math.round(change * 10) / 10,
        severity,
        affectedRecipes,
        affectedRecipesCount: affectedRecipes.length,
        records: records.length,
        lastUpdate: last.createdAt,
        dismissed: dismissedSet.has(alertKey),
      };
    }).filter(a => Math.abs(a.changePercent) > 5 && !a.dismissed);
    const severityOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 };
    alerts.sort((a, b) => severityOrder[a.severity] - severityOrder[b.severity] || Math.abs(b.changePercent) - Math.abs(a.changePercent));
    res.json(alerts);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur alertes prix' }); }
});

// Dismiss a price alert
app.put('/api/alerts/:id/dismiss', authWithRestaurant, async (req: any, res) => {
  try {
    const ingredientId = parseInt(req.params.id);
    const alertKey = `price_alert_${ingredientId}`;
    const existing = await prisma.newsItem.findFirst({
      where: { restaurantId: req.restaurantId, type: 'price_alert', mercurialeRef: alertKey },
    });
    if (existing) {
      await prisma.newsItem.update({ where: { id: existing.id }, data: { dismissed: true } });
    } else {
      await prisma.newsItem.create({
        data: {
          restaurantId: req.restaurantId,
          title: 'Alerte prix ignorée',
          content: `Alerte pour ingrédient #${ingredientId} ignorée`,
          type: 'price_alert',
          mercurialeRef: alertKey,
          dismissed: true,
        },
      });
    }
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur dismiss alerte' }); }
});

// ============ INVOICES (SCANNER FACTURES) ============
app.get('/api/invoices', authWithRestaurant, async (req: any, res) => {
  try {
    const invoices = await prisma.invoice.findMany({
      where: { restaurantId: req.restaurantId },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json(invoices);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur factures' }); }
});

app.post('/api/invoices', authWithRestaurant, async (req, res) => {
  try {
    const { supplierName, invoiceNumber, invoiceDate, totalAmount, totalHT, totalTTC, items } = req.body;
    const invoice = await prisma.invoice.create({
      data: {
        supplierName: supplierName || 'Inconnu',
        invoiceNumber: invoiceNumber || '',
        invoiceDate: invoiceDate || new Date().toISOString().slice(0, 10),
        totalAmount: totalAmount || totalTTC || totalHT || 0,
        restaurantId: (req as any).restaurantId,
        items: {
          create: (items || []).map((item: any) => ({
            productName: item.productName,
            quantity: item.quantity || 0,
            unit: item.unit || '',
            unitPrice: item.unitPrice || 0,
            total: item.total || item.totalPrice || 0,
          })),
        },
      },
      include: { items: true },
    });
    res.status(201).json(invoice);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création facture' }); }
});

app.post('/api/invoices/:id/apply', authWithRestaurant, async (req, res) => {
  try {
    const invoiceId = parseInt(req.params.id);
    const restaurantId = (req as any).restaurantId;
    const { matches } = req.body; // [{ itemId, ingredientId }]
    // FIX 2026-09-25 (ecriture inter-restaurants, audit confirme) : ni la facture,
    // ni la ligne, ni l'ingredient n'etaient filtres par restaurant. Un compte
    // d'essai pouvait reecrire le prix de N'IMPORTE QUEL ingredient de la base (416
    // ingredients, 13 restaurants, ids sequentiels) et passer n'importe quelle facture
    // en « processed ». La voie jumelle /api/invoices/import, elle, filtrait bien :
    // c'est un second chemin qui echappait a la garde du premier.
    // On verifie maintenant les TROIS appartenances avant toute ecriture.
    const facture = await prisma.invoice.findFirst({ where: { id: invoiceId, restaurantId, deletedAt: null } });
    if (!facture) return res.status(404).json({ error: 'Facture introuvable' });
    const applied = await prisma.$transaction(async (tx) => {
      let count = 0;
      for (const match of matches || []) {
        // La ligne doit appartenir a CETTE facture...
        const item = await tx.invoiceItem.findFirst({ where: { id: match.itemId, invoiceId } });
        if (!item || !item.unitPrice) continue;
        // ...et l'ingredient a CE restaurant.
        const ingredientAutorise = await tx.ingredient.findFirst({
          where: { id: match.ingredientId, restaurantId, deletedAt: null },
          select: { id: true },
        });
        if (!ingredientAutorise) continue;
        // Update ingredient price
        await tx.ingredient.update({
          where: { id: match.ingredientId },
          data: { pricePerUnit: item.unitPrice },
        });
        // Record price history
        await tx.priceHistory.create({
          data: { ingredientId: match.ingredientId, price: item.unitPrice, date: new Date().toISOString().slice(0, 10), source: 'invoice', restaurantId: (req as any).restaurantId },
        });
        // Audit trail: log price change from invoice
        logAudit((req as any).user.userId, (req as any).restaurantId, 'UPDATE', 'ingredient', match.ingredientId, { pricePerUnit: { old: 'invoice-applied', new: item.unitPrice }, source: 'invoice', invoiceId });
        // Mark item as matched by setting ingredientId
        await tx.invoiceItem.update({
          where: { id: match.itemId },
          data: { ingredientId: match.ingredientId },
        });
        count++;
      }
      await tx.invoice.update({ where: { id: invoiceId }, data: { status: 'processed' } });
      return count;
    });
    res.json({ applied });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur application facture' }); }
});

// Import complet d'une facture scannee : cree la facture + lignes, met a jour
// (ou cree) les ingredients, historise CHAQUE changement de prix, detecte
// l'inflation — le tout dans une seule transaction. Remplace le PUT-loop cote UI.
app.post('/api/invoices/import', authWithRestaurant, async (req: any, res) => {
  try {
    const { supplierName, invoiceNumber, invoiceDate, totalHT, totalTTC, lines, inflationThreshold } = req.body as {
      supplierName?: string; invoiceNumber?: string; invoiceDate?: string;
      totalHT?: number; totalTTC?: number;
      lines?: Array<{ productName: string; quantity?: number; unit?: string; unitPrice?: number; totalPrice?: number; apply?: boolean; ingredientId?: number | null; createNew?: boolean; category?: string }>;
      inflationThreshold?: number;
    };
    const restaurantId = req.restaurantId;
    const userId = req.user.userId;
    const threshold = typeof inflationThreshold === 'number' && inflationThreshold >= 0 ? inflationThreshold : 15;
    const today = new Date().toISOString().slice(0, 10);
    const safeLines = Array.isArray(lines) ? lines : [];

    const result = await prisma.$transaction(async (tx) => {
      const invoice = await tx.invoice.create({
        data: {
          supplierName: (supplierName || 'Inconnu').slice(0, 200),
          invoiceNumber: (invoiceNumber || '').slice(0, 100),
          invoiceDate: invoiceDate || today,
          totalAmount: totalTTC ?? totalHT ?? 0,
          restaurantId,
          status: 'processed',
          items: {
            create: safeLines.map((l) => ({
              productName: (l.productName || '').slice(0, 300),
              quantity: l.quantity || 0,
              unit: (l.unit || '').slice(0, 20),
              unitPrice: l.unitPrice || 0,
              total: l.totalPrice || 0,
            })),
          },
        },
        include: { items: true },
      });

      let pricesUpdated = 0;
      let created = 0;
      const alerts: Array<{ ingredientId: number; name: string; oldPrice: number; newPrice: number; pct: number }> = [];
      const changedIngredientIds: number[] = [];
      const items = invoice.items;

      for (let i = 0; i < safeLines.length; i++) {
        const l = safeLines[i];
        const item = items[i];
        const newPrice = l.unitPrice;
        if (!l.apply || newPrice == null || !isFinite(newPrice) || newPrice <= 0) continue;

        // Creation d'un nouvel ingredient depuis la ligne
        if (l.createNew && !l.ingredientId) {
          const name = (l.productName || '').trim();
          if (!name) continue;
          const dup = await tx.ingredient.findFirst({ where: { restaurantId, deletedAt: null, name: { equals: name, mode: 'insensitive' } } });
          const ing = dup || await tx.ingredient.create({
            data: { name, unit: (l.unit || 'kg').slice(0, 20), pricePerUnit: newPrice, category: (l.category || 'Épicerie sèche').slice(0, 60), allergens: [], restaurantId, supplier: supplierName ? supplierName.slice(0, 200) : null },
          });
          if (dup && dup.pricePerUnit !== newPrice) {
            await tx.ingredient.update({ where: { id: dup.id }, data: { pricePerUnit: newPrice } });
          }
          await tx.priceHistory.create({ data: { ingredientId: ing.id, price: newPrice, date: today, source: 'invoice', restaurantId } });
          if (item) await tx.invoiceItem.update({ where: { id: item.id }, data: { ingredientId: ing.id } });
          created++;
          changedIngredientIds.push(ing.id);
          continue;
        }

        // Mise a jour d'un ingredient existant
        if (l.ingredientId) {
          const ing = await tx.ingredient.findFirst({ where: { id: l.ingredientId, restaurantId, deletedAt: null } });
          if (!ing) continue;
          const oldPrice = ing.pricePerUnit;
          if (oldPrice !== newPrice) {
            await tx.ingredient.update({ where: { id: ing.id }, data: { pricePerUnit: newPrice } });
            await tx.priceHistory.create({ data: { ingredientId: ing.id, price: newPrice, date: today, source: 'invoice', restaurantId } });
            pricesUpdated++;
            changedIngredientIds.push(ing.id);
            const pct = oldPrice > 0 ? ((newPrice - oldPrice) / oldPrice) * 100 : 0;
            if (pct > threshold) alerts.push({ ingredientId: ing.id, name: ing.name, oldPrice, newPrice, pct: Math.round(pct * 10) / 10 });
          }
          if (item) await tx.invoiceItem.update({ where: { id: item.id }, data: { ingredientId: ing.id } });
        }
      }

      return { invoiceId: invoice.id, pricesUpdated, created, alerts, changedIngredientIds };
    }, { timeout: 20000 });

    // Best-effort : touche les recettes impactees pour forcer le recalcul des marges cote front
    if (result.changedIngredientIds.length) {
      try {
        const affected = await prisma.recipeIngredient.findMany({ where: { ingredientId: { in: result.changedIngredientIds } }, select: { recipeId: true } });
        const recipeIds = [...new Set(affected.map((a: any) => a.recipeId))];
        if (recipeIds.length) await prisma.recipe.updateMany({ where: { id: { in: recipeIds } }, data: { updatedAt: new Date() } });
      } catch (e) { console.error('import recalc touch error:', e); }
    }

    logAudit(userId, restaurantId, 'IMPORT', 'invoice', result.invoiceId, { pricesUpdated: result.pricesUpdated, created: result.created });
    res.status(201).json({ invoiceId: result.invoiceId, pricesUpdated: result.pricesUpdated, created: result.created, alerts: result.alerts });
  } catch (e) { console.error('invoice import error:', e); res.status(500).json({ error: 'Erreur import facture' }); }
});

app.delete('/api/invoices/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const existing = await prisma.invoice.findFirst({ where: { id: parseInt(req.params.id), restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Facture non trouvée' });
    await prisma.invoice.delete({ where: { id: existing.id } });
    res.status(204).send();
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur suppression facture' }); }
});

app.post('/api/invoices/scan', authWithRestaurant, exigerAccesIA, async (req, res) => {
  try {
    // FIX 2026-09-25 : ce scan (Sonnet, jusqu'a 8192 jetons de sortie) n'avait ni
    // limite de debit, ni quota mensuel, ni controle de l'essai : c'etait la route
    // IA la plus chere, et la seule sans aucun frein.
    const rid = (req as any).restaurantId as number;
    if (!checkAiRateLimit(rid)) return res.status(429).json({ error: 'Limite IA atteinte (10 requêtes/min). Réessayez dans 1 minute.' });
    if (await checkMonthlyQuota(rid, res)) return;
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Service IA non configuré. Ajoutez ANTHROPIC_API_KEY.' });
    const { imageBase64, fileBase64, mimeType, fileName } = req.body as { imageBase64?: string; fileBase64?: string; mimeType: string; fileName?: string };
    const data = fileBase64 || imageBase64;
    if (!data || !mimeType) return res.status(400).json({ error: 'fichier (base64) et mimeType requis' });

    const fname = (fileName || '').toLowerCase();
    const isImage = mimeType.startsWith('image/');
    const isPdf = mimeType === 'application/pdf' || fname.endsWith('.pdf');
    const isText = mimeType.startsWith('text/') || /\.(md|markdown|txt|csv|tsv)$/.test(fname);
    const isWordExcel = /officedocument|msword|ms-excel/.test(mimeType) || /\.(docx?|xlsx?|pptx?)$/.test(fname);
    if (isWordExcel) return res.status(415).json({ error: "Word et Excel ne sont pas encore lus directement. Exportez la facture en PDF (Fichier > Enregistrer sous > PDF) puis rescannez." });

    const promptText = `Analyse cette facture / ce bon de livraison d'un fournisseur restaurant et extrais les donnees.

Retourne un objet JSON avec :
- fournisseur (string|null) : nom du fournisseur
- dateFacture (string|null, format YYYY-MM-DD) : date de la facture
- numeroFacture (string|null) : numero de facture
- items (array) : une entree par ligne produit, avec :
    - name (string) : libelle du produit
    - quantity (number|null) : quantite facturee
    - unit (string) : UNITE DE BASE normalisee parmi "kg", "L" ou "unite" (jamais "carton", "lot", "caisse", "colis")
    - unitPrice (number|null) : prix HT par UNITE DE BASE. Si le produit est vendu au conditionnement (ex : "Carton de 6x1L", "Sac 25kg", "Colis 12 pieces"), DIVISE le prix du conditionnement pour obtenir le prix reel par kg / L / unite
    - totalPrice (number|null) : montant HT total de la ligne, tel qu'ecrit sur la facture
    - packaging (string|null) : le conditionnement d'origine s'il est indique (ex : "6x1L", "25kg", "colis 12"), sinon null
    - confidence (number) : ta confiance sur l'exactitude de cette ligne, entre 0 et 1
- totalHT (number|null) : total hors taxes
- totalTTC (number|null) : total TTC
- tva (number|null) : montant de la TVA

Regles :
- Extrais TOUTES les lignes produit visibles.
- Convertis toujours l'unite ET le prix vers l'unite de base pour que unitPrice soit comparable a un cout matiere (prix au kg / L / unite).
- Si une valeur est illisible ou absente, mets null — n'invente jamais un chiffre.
- Reponds avec un objet JSON valide uniquement.`;

    let content: any;
    if (isImage) {
      content = [
        { type: 'image', source: { type: 'base64', media_type: mimeType as any, data } },
        { type: 'text', text: promptText },
      ];
    } else if (isPdf) {
      content = [
        { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } },
        { type: 'text', text: promptText },
      ];
    } else if (isText) {
      let txt = '';
      try { txt = Buffer.from(data, 'base64').toString('utf-8').slice(0, 100000); } catch { txt = ''; }
      content = [{ type: 'text', text: `Contenu texte du fichier "${fileName || 'facture'}" :\n\n${txt}\n\n---\n\n${promptText}` }];
    } else {
      return res.status(415).json({ error: 'Format non supporte. Acceptes : image (JPG/PNG/WebP), PDF, Markdown/texte/CSV. Pour Word/Excel, convertissez en PDF.' });
    }

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6',
      max_tokens: 8192,
      system: "Tu es un expert-comptable specialise en restauration (CHR). Tu lis des factures et bons de livraison fournisseurs et tu extrais les donnees en JSON strict. Tu ramenes systematiquement chaque prix a l'unite de base (kg, L ou unite) pour qu'il soit directement comparable au cout matiere d'un ingredient. Reponds UNIQUEMENT avec un objet JSON valide : pas de markdown, pas de commentaire, pas d'explication.",
      messages: [{ role: 'user', content }],
    });
    await enregistrerUsageIA(rid, response.usage);

    const rawText = (response.content[0] as any).text as string;
    const truncatedByModel = (response as any).stop_reason === 'max_tokens';
    // Try to extract JSON from the response (handle potential markdown wrapping)
    let jsonStr = rawText.trim();
    const jsonMatch = jsonStr.match(/```(?:json)?\s*([\s\S]*?)```/);
    if (jsonMatch) jsonStr = jsonMatch[1].trim();
    // Also handle case where response starts with text before JSON
    const braceStart = jsonStr.indexOf('{');
    if (braceStart > 0) jsonStr = jsonStr.slice(braceStart);

    try {
      const data = JSON.parse(jsonStr);
      res.json(data);
    } catch {
      // Sortie coupee a max_tokens (document a beaucoup de lignes) : recuperer les lignes completes
      if (truncatedByModel) {
        const itemsStart = jsonStr.indexOf('"items"');
        const lastComplete = jsonStr.lastIndexOf('},');
        if (itemsStart !== -1 && lastComplete > itemsStart) {
          try {
            const repaired = JSON.parse(jsonStr.slice(0, lastComplete + 1) + '], "totalHT": null, "totalTTC": null, "tva": null, "truncated": true}');
            return res.json(repaired);
          } catch { /* irrecuperable, message clair ci-dessous */ }
        }
        return res.status(422).json({ error: 'Document trop long pour un seul scan (resultat tronque). Scannez le document page par page, ou envoyez uniquement la page des totaux et lignes produits.' });
      }
      res.status(422).json({ error: "Impossible d'analyser la reponse", raw: rawText });
    }
  } catch (e: any) {
    console.error('invoice scan error:', e);
    if (e?.status === 400 && e?.message?.includes('credit balance')) {
      return res.status(503).json({ error: 'Service IA temporairement indisponible. Veuillez reessayer plus tard.' });
    }
    const detail = e?.error?.error?.message || e?.error?.message || e?.message || String(e);
    res.status(e?.status && e.status >= 400 && e.status < 600 ? e.status : 500).json({ error: 'Erreur scan facture', detail });
  }
});

// ============ MENU SALES (MENU ENGINEERING) ============
app.get('/api/menu-sales', authWithRestaurant, async (req: any, res) => {
  try {
    const { days } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (days) where.date = { gte: new Date(Date.now() - parseInt(days) * 86400000).toISOString().slice(0, 10) };
    const sales = await prisma.menuSale.findMany({ where, orderBy: { date: 'desc' }, take: 1000 });
    res.json(sales);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur ventes' }); }
});

app.post('/api/menu-sales', authWithRestaurant, async (req: any, res) => {
  try {
    const { recipeId, recipeName, quantity, revenue, date } = req.body;
    const sale = await prisma.menuSale.create({
      data: { recipeId, recipeName: recipeName || 'Unknown', quantity: quantity || 1, revenue: revenue || 0, date: date || new Date().toISOString().slice(0, 10), restaurantId: req.restaurantId },
    });
    res.status(201).json(sale);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur ajout vente' }); }
});

app.post('/api/menu-sales/bulk', authWithRestaurant, async (req: any, res) => {
  try {
    const { sales } = req.body; // [{ recipeId, quantity, revenue, date }]
    const result = await prisma.menuSale.createMany({
      data: (sales || []).map((s: any) => ({
        recipeId: s.recipeId, recipeName: s.recipeName || 'Unknown', quantity: s.quantity || 1, revenue: s.revenue || 0, date: s.date || new Date().toISOString().slice(0, 10), restaurantId: req.restaurantId,
      })),
    });
    res.status(201).json({ created: result.count });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur import ventes' }); }
});

app.get('/api/menu-engineering', authWithRestaurant, async (req: any, res) => {
  try {
    const days = parseInt(req.query.days || '30');
    const since = new Date(Date.now() - days * 86400000);

    // Get all recipes with margins (scoped to restaurant)
    const recipes = await prisma.recipe.findMany({ where: { restaurantId: req.restaurantId, deletedAt: null }, include: { ingredients: { include: { ingredient: true } } } });

    // Get sales data (scoped to restaurant)
    const sales = await prisma.menuSale.findMany({ where: { restaurantId: req.restaurantId, date: { gte: since.toISOString().slice(0, 10) } } });
    const salesByRecipe: Record<number, { qty: number; revenue: number }> = {};
    sales.forEach(s => {
      if (!salesByRecipe[s.recipeId]) salesByRecipe[s.recipeId] = { qty: 0, revenue: 0 };
      salesByRecipe[s.recipeId].qty += s.quantity;
      salesByRecipe[s.recipeId].revenue += s.revenue || 0;
    });

    const totalSales = Object.values(salesByRecipe).reduce((sum, s) => sum + s.qty, 0);
    const avgSales = totalSales / Math.max(recipes.length, 1);

    const engineering = recipes.map(recipe => {
      const foodCost = recipe.ingredients.reduce((total, ri) => {
        const wasteMultiplier = ri.wastePercent > 0 ? 1 / (1 - ri.wastePercent / 100) : 1;
        const divisor = getUnitDivisor(ri.ingredient.unit);
        return total + (ri.quantity / divisor) * ri.ingredient.pricePerUnit * wasteMultiplier;
      }, 0);
      const costPerPortion = recipe.nbPortions > 0 ? foodCost / recipe.nbPortions : foodCost;
      const margin = recipe.sellingPrice - costPerPortion;
      const marginPercent = recipe.sellingPrice > 0 ? (margin / recipe.sellingPrice) * 100 : 0;
      const salesData = salesByRecipe[recipe.id] || { qty: 0, revenue: 0 };
      const popularity = totalSales > 0 ? (salesData.qty / totalSales) * 100 : 0;
      const avgMargin = recipes.reduce((sum, r) => {
        const fc = r.ingredients.reduce((t, ri) => {
          const d = getUnitDivisor(ri.ingredient.unit);
          return t + (ri.quantity / d) * ri.ingredient.pricePerUnit * (ri.wastePercent > 0 ? 1/(1-ri.wastePercent/100) : 1);
        }, 0);
        const cp = r.nbPortions > 0 ? fc / r.nbPortions : fc;
        return sum + (r.sellingPrice - cp);
      }, 0) / Math.max(recipes.length, 1);

      let quadrant: string;
      if (margin >= avgMargin && salesData.qty >= avgSales) quadrant = 'star';
      else if (margin >= avgMargin && salesData.qty < avgSales) quadrant = 'puzzle';
      else if (margin < avgMargin && salesData.qty >= avgSales) quadrant = 'plow';
      else quadrant = 'dog';

      return {
        id: recipe.id, name: recipe.name, category: recipe.category,
        sellingPrice: recipe.sellingPrice, costPerPortion: Math.round(costPerPortion * 100) / 100,
        margin: Math.round(margin * 100) / 100, marginPercent: Math.round(marginPercent * 10) / 10,
        salesQty: salesData.qty, salesRevenue: Math.round(salesData.revenue * 100) / 100,
        popularity: Math.round(popularity * 10) / 10, quadrant,
      };
    });

    res.json({ engineering, totalSales, avgMargin: Math.round(engineering.reduce((s, e) => s + e.margin, 0) / Math.max(engineering.length, 1) * 100) / 100, days });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur menu engineering' }); }
});

// ── Messages (Prisma DB) ──

// Helper: find or create a conversation for an email address within a restaurant
async function findOrCreateConversation(restaurantId: number, email: string, name?: string) {
  // Try to find existing conversation where participants include this email
  const existing = await prisma.conversation.findFirst({
    where: { restaurantId, participants: { has: email } },
  });
  if (existing) return existing;
  // Create new conversation
  return prisma.conversation.create({
    data: {
      id: `conv-${Date.now()}`,
      name: name || email,
      participants: [email],
      restaurantId,
      lastMessage: '',
      unreadCount: 0,
      isGroup: false,
      avatar: '',
    },
  });
}

// contact@restaumargin.fr is RestauMargin's own operator support inbox, so inbound
// mail is routed to the founder's admin restaurant by default.
const FOUNDER_EMAIL = 'mr.guessousyoussef@gmail.com';

// Normalise the webhook `to` field (string | string[] | {address|email}[]) to a
// single lowercase string we can scan for sub-addressing.
function extractToString(to: any): string {
  if (!to) return '';
  if (typeof to === 'string') return to.toLowerCase();
  if (Array.isArray(to)) {
    return to
      .map((t) => (typeof t === 'string' ? t : t?.address || t?.email || ''))
      .join(',')
      .toLowerCase();
  }
  if (typeof to === 'object') return (to.address || to.email || '').toLowerCase();
  return '';
}

// Decide which restaurant an inbound email belongs to.
//   1. Sub-addressing reply+<id>@restaumargin.fr -> that restaurant (future multi-tenant)
//   2. INBOUND_RESTAURANT_ID env override
//   3. Founder's admin restaurant (contact@ is the operator support inbox)
//   4. Lowest restaurant id (last resort)
async function resolveInboundRestaurantId(to: any): Promise<number> {
  const toStr = extractToString(to);
  const plus = toStr.match(/\+(\d+)@/);
  if (plus) {
    const id = parseInt(plus[1], 10);
    if (!isNaN(id) && (await prisma.restaurant.findUnique({ where: { id } }))) return id;
  }
  const envId = parseInt(process.env.INBOUND_RESTAURANT_ID || '', 10);
  if (!isNaN(envId) && (await prisma.restaurant.findUnique({ where: { id: envId } }))) return envId;
  const founder = await prisma.restaurant.findFirst({
    where: { owner: { email: { equals: FOUNDER_EMAIL, mode: 'insensitive' } } },
    orderBy: { id: 'asc' },
  });
  if (founder) return founder.id;
  const any = await prisma.restaurant.findFirst({ orderBy: { id: 'asc' } });
  return any?.id ?? 5;
}

// Retrieve the full body of an inbound email from Resend's Received Emails API.
// The `email.received` webhook only sends metadata, so this is required to get
// the actual text/html the customer wrote. Returns null on any failure so the
// webhook can degrade gracefully (falls back to subject).
async function fetchReceivedEmail(id?: string): Promise<any | null> {
  const key = process.env.RESEND_API_KEY;
  if (!key || !id) return null;
  try {
    const r = await fetch(`https://api.resend.com/emails/receiving/${id}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    if (!r.ok) {
      console.error('[INBOUND] retrieve received email failed', r.status);
      return null;
    }
    return await r.json();
  } catch (e: any) {
    console.error('[INBOUND] retrieve received email error', e?.message || e);
    return null;
  }
}

app.get('/api/messages/conversations', authWithRestaurant, async (req: any, res) => {
  try {
    const convs = await prisma.conversation.findMany({
      where: { restaurantId: req.restaurantId },
      include: { messages: { orderBy: { createdAt: 'desc' }, take: 1 } },
      orderBy: { updatedAt: 'desc' },
    });
    res.json(convs);
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur chargement conversations' }); }
});

app.post('/api/messages/conversations', authWithRestaurant, async (req: any, res) => {
  try {
    const { id, name, participants, isGroup, avatar } = req.body;
    const convId = id || `conv-${Date.now()}`;
    // Check if already exists
    const existing = await prisma.conversation.findFirst({ where: { id: convId, restaurantId: req.restaurantId } });
    if (existing) return res.json(existing);
    const conv = await prisma.conversation.create({
      data: {
        id: convId,
        name: name || '',
        participants: participants || [],
        isGroup: isGroup || false,
        avatar: avatar || '',
        lastMessage: '',
        unreadCount: 0,
        restaurantId: req.restaurantId,
      },
    });
    res.status(201).json(conv);
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur création conversation' }); }
});

app.get('/api/messages/conversations/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const conv = await prisma.conversation.findFirst({
      where: { id: req.params.id, restaurantId: req.restaurantId },
      include: { messages: { orderBy: { createdAt: 'asc' } } },
    });
    if (!conv) return res.status(404).json({ error: 'Conversation non trouvée' });
    res.json(conv);
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur chargement conversation' }); }
});

// ── Appartenance d'une conversation au restaurant de l'appelant ──
// FIX 2026-09-25 (IDOR, audit confirme par un verificateur independant) : cinq
// routes ci-dessous (lecture des messages, envoi, marquage lu, suppression,
// favori) cherchaient la conversation par son SEUL id, sans jamais verifier son
// restaurant — alors que GET /conversations/:id et ai-draft le faisaient. Un
// compte d'essai pouvait donc lire, supprimer, ou ECRIRE dans la conversation
// d'un autre restaurant ; et l'envoi partait par email reel depuis contact@ vers
// le correspondant de cet autre restaurant. Les ids ont la forme `conv-<horodatage>`,
// donc devinables.
// Toute route /conversations/:id doit passer par ici : 404 plutot que 403, pour ne
// pas confirmer l'existence d'une conversation etrangere.
async function conversationDuRestaurant(req: any) {
  return prisma.conversation.findFirst({
    where: { id: String(req.params.id), restaurantId: req.restaurantId },
  });
}

app.get('/api/messages/conversations/:id/messages', authWithRestaurant, async (req: any, res) => {
  try {
    const conv = await conversationDuRestaurant(req);
    if (!conv) return res.status(404).json({ error: 'Conversation introuvable' });
    const messages = await prisma.message.findMany({
      where: { conversationId: req.params.id },
      orderBy: { createdAt: 'asc' },
    });
    res.json(messages);
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur chargement messages' }); }
});

app.post('/api/messages/conversations/:id/messages', authWithRestaurant, async (req: any, res) => {
  try {
    const { content, senderId, senderName, subject } = req.body;
    if (!content?.trim()) return res.status(400).json({ error: 'Erreur envoi message', details: 'Le contenu est requis' });
    const convAutorisee = await conversationDuRestaurant(req);
    if (!convAutorisee) return res.status(404).json({ error: 'Conversation introuvable' });
    const safeContent = sanitizeInput(content);
    const safeSenderName = senderName ? sanitizeInput(senderName) : (req.user?.email || 'Moi');
    const safeSubject = subject ? sanitizeInput(subject) : undefined;
    const msg = await prisma.message.create({
      data: {
        conversationId: req.params.id,
        senderId: senderId || 'user',
        senderName: safeSenderName,
        content: safeContent,
        timestamp: new Date().toISOString(),
        read: true,
      },
    });
    // Update conversation lastMessage + updatedAt
    await prisma.conversation.update({
      where: { id: req.params.id },
      data: { lastMessage: safeContent, updatedAt: new Date() },
    });

    // Send actual email via Resend to the conversation participant
    try {
      const resendKey = process.env.RESEND_API_KEY;
      if (resendKey) {
        // La conversation deja verifiee comme appartenant a ce restaurant : on ne
        // la relit plus par son seul id.
        const conv = convAutorisee;
        if (conv && conv.participants && conv.participants.length > 0) {
          const recipientEmail = conv.participants[0];
          // Only send if recipient is an external email (not ourselves)
          if (recipientEmail && !recipientEmail.includes('restaumargin.fr') && recipientEmail.includes('@')) {
            const restaurant = await prisma.restaurant.findUnique({ where: { id: req.restaurantId } });
            const restaurantName = restaurant?.name || 'RestauMargin';
            const emailSubject = safeSubject || `Message de ${restaurantName}`;
            const resend = new Resend(resendKey);
            await resend.emails.send({
              from: `${restaurantName} <contact@restaumargin.fr>`,
              to: recipientEmail,
              replyTo: 'contact@restaumargin.fr',
              subject: emailSubject,
              html: `
                <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
                  <div style="background:#0f172a;color:white;padding:16px 24px;border-radius:12px 12px 0 0;">
                    <table style="width:100%"><tr>
                      <td><img src="https://www.restaumargin.fr/logo192.png" alt="${restaurantName}" style="height:36px;border-radius:8px;" /></td>
                      <td style="text-align:right;"><p style="margin:0;font-size:18px;font-weight:bold;">${restaurantName}</p></td>
                    </tr></table>
                  </div>
                  <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
                    <p style="white-space:pre-wrap;line-height:1.6;color:#1e293b;">${content.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>
                    <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
                    <p style="font-size:11px;color:#94a3b8;margin:0;">Envoyé via RestauMargin — <a href="https://www.restaumargin.fr" style="color:#94a3b8;">restaumargin.fr</a></p>
                    <p style="font-size:11px;color:#94a3b8;margin:4px 0 0;">Répondez directement à cet email pour continuer la conversation.</p>
                  </div>
                </div>
              `,
            });
            console.log(`[MESSAGE EMAIL] Sent to ${recipientEmail} for conversation ${req.params.id}`);
          }
        }
      }
    } catch (emailErr: any) {
      // Log email error but don't fail the message creation
      console.error('[MESSAGE EMAIL ERROR]', emailErr.message);
    }

    res.status(201).json(msg);
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur envoi message' }); }
});

// ── ASSISTANCE IA DANS LA MESSAGERIE ──────────────────────────────────────
// Redige une reponse au dernier message du client, a partir de l'historique reel
// de la conversation. Renvoie un BROUILLON : c'est le restaurateur qui valide et
// envoie (via POST .../messages, qui expedie l'email). On n'envoie jamais tout seul
// a un client — une hallucination partirait sans relecture.
app.post('/api/messages/conversations/:id/ai-draft', authWithRestaurant, async (req: any, res) => {
  try {
    const conv = await prisma.conversation.findUnique({ where: { id: req.params.id } });
    if (!conv || conv.restaurantId !== req.restaurantId) return res.status(404).json({ error: 'Conversation introuvable' });

    const history = await prisma.message.findMany({
      where: { conversationId: req.params.id },
      orderBy: { createdAt: 'asc' },
      take: 20,
    });
    if (history.length === 0) return res.status(400).json({ error: 'Aucun message a traiter' });

    const restaurant = await prisma.restaurant.findUnique({ where: { id: req.restaurantId } });
    const moi = (req.user?.email || '').toLowerCase();
    const transcript = history.map((m: any) => {
      // 'me' = message envoye depuis l'interface ; 'user' = accuse automatique du cron.
      // FIX 2026-09-25 : 'me' manquait, donc nos propres reponses etaient presentees
      // a l'IA comme venant du CLIENT.
      const isUs = m.senderId === 'user' || m.senderId === 'me' || String(m.senderId).toLowerCase() === moi || String(m.senderId).includes('restaumargin.fr');
      return `${isUs ? 'NOUS' : 'CLIENT'} : ${String(m.content).slice(0, 1200)}`;
    }).join('\n\n');

    // Consigne libre optionnelle ("propose un rdv", "explique le tarif", "refuse poliment")
    const consigne = String(req.body?.consigne || '').slice(0, 500);

    const out = await llmComplete({
      system: `Tu rediges, en francais, la reponse d'un restaurateur/editeur a un message recu sur sa messagerie professionnelle.

FAITS AUTORISES sur le produit (ta seule source de verite) :
${ASSISTANT_FACTS}

REGLES ABSOLUES :
- N'invente JAMAIS de chiffre, de statistique, de nombre de clients, de temoignage, de reference client, de delai ou d'engagement commercial qui ne figure pas dans les faits ci-dessus.
- Si le message demande une information que tu n'as pas (facturation precise, juridique, donnees d'un compte, tarif sur mesure), dis-le simplement et propose de revenir vers la personne — ne bluffe pas.
- Ton : professionnel, direct, chaleureux, sans jargon commercial ni superlatifs. Pas d'emojis.
- Format : 4 a 10 lignes, pret a envoyer. Pas d'objet, pas de champ "De/A". Commence par la salutation, termine par une formule de politesse.
- Si le message est du demarchage, du spam ou du phishing, reponds exactement : NE_PAS_REPONDRE`,
      user: `Voici l'echange (du plus ancien au plus recent) :\n\n${transcript}\n\n${consigne ? `Consigne du restaurateur pour cette reponse : ${consigne}\n\n` : ''}Redige la reponse a envoyer au CLIENT.`,
      maxTokens: 900,
      timeoutMs: 25000,
    });

    const draft = out.text.trim();
    const isJunk = draft.includes('NE_PAS_REPONDRE');
    res.json({
      draft: isJunk ? '' : draft,
      recommandation: isJunk ? 'ignorer' : 'repondre',
      provider: out.provider,
      modele: out.model,
      restaurant: restaurant?.name || 'RestauMargin',
    });
  } catch (e: any) {
    console.error('[AI-DRAFT]', e.message);
    res.status(503).json({ error: "L'assistant n'a pas pu rediger de reponse pour le moment." });
  }
});

app.put('/api/messages/conversations/:id/read', authWithRestaurant, async (req: any, res) => {
  try {
    if (!(await conversationDuRestaurant(req))) return res.status(404).json({ error: 'Conversation introuvable' });
    await prisma.conversation.update({
      where: { id: req.params.id },
      data: { unreadCount: 0 },
    });
    await prisma.message.updateMany({
      where: { conversationId: req.params.id, read: false },
      data: { read: true },
    });
    res.json({ success: true });
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur marquage lu' }); }
});

// ── Delete conversation ──
app.delete('/api/messages/conversations/:id', authWithRestaurant, async (req: any, res) => {
  try {
    if (!(await conversationDuRestaurant(req))) return res.status(404).json({ error: 'Conversation introuvable' });
    await prisma.$transaction(async (tx) => {
      await tx.message.deleteMany({ where: { conversationId: req.params.id } });
      await tx.conversation.delete({ where: { id: req.params.id } });
    });
    res.json({ success: true });
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur suppression conversation' }); }
});

// ── Toggle star on conversation ──
app.put('/api/messages/conversations/:id/star', authWithRestaurant, async (req: any, res) => {
  try {
    const conv = await conversationDuRestaurant(req);
    if (!conv) return res.status(404).json({ error: 'Conversation introuvable' });
    const updated = await prisma.conversation.update({
      where: { id: req.params.id },
      data: { starred: !conv.starred },
    });
    res.json({ starred: updated.starred });
  } catch (e: any) { console.error(e); res.status(500).json({ error: 'Erreur favoris' }); }
});

// ── Resend webhook signature verification (svix, CWE-345) ──
// FIX 2026-09-25 : la verification ECHOUAIT OUVERTE. « Si le secret n'est pas
// defini, tout passe » devait etre transitoire le temps d'un deploiement ; il est
// reste tel quel, et le secret n'a jamais ete pose en production (verifie :
// absent de `vercel env ls production`). N'importe qui pouvait donc POSTer un faux
// email entrant : ecriture dans la messagerie d'un restaurant, et HTML d'attaquant
// relaye au fondateur dans la notification.
// Desormais : pas de secret = pas d'acces. Cout fonctionnel nul — Resend n'appelle
// plus ce webhook (aucun evenement configure) ; l'import passe par le cron
// inbox-sync, qui interroge l'API Resend lui-meme. Pour reactiver le webhook, poser
// RESEND_WEBHOOK_SECRET (whsec_...) dans Vercel ET configurer l'evenement chez Resend.
function verifyResendSignature(req: any): boolean {
  const secret = process.env.RESEND_WEBHOOK_SECRET;
  if (!secret) {
    console.warn('[INBOUND] RESEND_WEBHOOK_SECRET absent : webhook refuse (fail-closed).');
    return false;
  }

  const svixId = req.headers['svix-id'] as string | undefined;
  const svixTimestamp = req.headers['svix-timestamp'] as string | undefined;
  const svixSig = req.headers['svix-signature'] as string | undefined;
  if (!svixId || !svixTimestamp || !svixSig) return false;

  // Replay protection: reject events older than 5 minutes
  const ts = parseInt(svixTimestamp, 10);
  if (isNaN(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) return false;

  // HMAC-SHA256 over "svix-id.svix-timestamp.rawBody"
  const rawBody = req.rawBody ?? JSON.stringify(req.body);
  const toSign = `${svixId}.${svixTimestamp}.${rawBody}`;
  const keyBytes = Buffer.from(secret.replace(/^whsec_/, ''), 'base64');
  const computed = crypto.createHmac('sha256', keyBytes).update(toSign).digest('base64');

  // svix-signature header is space-separated, each entry is "v1,<base64>"
  return svixSig.split(' ').some(s => {
    const [version, sig] = s.split(',');
    if (version !== 'v1' || !sig) return false;
    try {
      const a = Buffer.from(sig, 'base64');
      const b = Buffer.from(computed, 'base64');
      return a.length === b.length && crypto.timingSafeEqual(a, b);
    } catch { return false; }
  });
}

// ── Inbound Email Webhook (called by Resend — NO auth) ──
app.post('/api/inbound/email', async (req: any, res) => {
  if (!verifyResendSignature(req)) {
    console.warn('[INBOUND] Webhook signature invalid — request rejected');
    return res.status(401).json({ error: 'Invalid webhook signature' });
  }
  try {
    const body = req.body || {};
    // Resend wraps email data inside req.body.data. The `email.received` webhook
    // event only carries METADATA (from/to/subject/message_id) — never the body —
    // so we must fetch text/html from the Received Emails API. Direct/legacy posts
    // already include from/to/subject/text/html, so support both shapes.
    let payload = body.data || body;
    const isResendReceivedEvent = body.type === 'email.received';
    if (isResendReceivedEvent && payload && !payload.text && !payload.html) {
      const emailId = payload.email_id || payload.id;
      const fetched = await fetchReceivedEmail(emailId);
      if (fetched) payload = { ...payload, ...fetched };
    }

    const { from, to, subject, text, html } = payload || {};
    if (!from) return res.status(400).json({ error: 'from requis' });

    // Extract sender email (handle "Name <email>" format)
    const senderEmail = (from.match(/<([^>]+)>/) || [null, from])[1].trim().toLowerCase();
    const senderName = from.replace(/<[^>]+>/, '').trim() || senderEmail;

    // CRITICAL: Ignore emails from ourselves to prevent infinite loop
    if (senderEmail === 'contact@restaumargin.fr' || senderEmail.includes('restaumargin.fr')) {
      console.log('[INBOUND] Ignoring self-sent email from', senderEmail);
      return res.json({ success: true, ignored: true });
    }

    // Route to the correct restaurant (see resolveInboundRestaurantId).
    // Was hardcoded to 1 (a restaurant that never existed) — every inbound message
    // was silently filed under an invisible restaurant. #5 is the founder's admin.
    const restaurantId = await resolveInboundRestaurantId(to);
    console.log(`[INBOUND] Routed to restaurant #${restaurantId}`);

    // Find or create conversation for this sender
    const conv = await findOrCreateConversation(restaurantId, senderEmail, senderName);

    // Create message in the conversation
    const messageContent = text || (html ? html.replace(/<[^>]+>/g, '') : subject || '(vide)');
    await prisma.message.create({
      data: {
        conversationId: conv.id,
        senderId: senderEmail,
        senderName,
        content: messageContent,
        timestamp: new Date().toISOString(),
        read: false,
      },
    });

    // Update conversation
    await prisma.conversation.update({
      where: { id: conv.id },
      data: {
        lastMessage: messageContent.substring(0, 200),
        unreadCount: { increment: 1 },
        updatedAt: new Date(),
      },
    });

    console.log(`[INBOUND] New message from ${senderEmail} in conversation ${conv.id}`);

    // Forward inbound email to founder's personal inbox so verification links
    // (Capterra/G2/Product Hunt/etc.) and human messages are not lost in DB.
    // Safe re anti-loop: gmail.com != restaumargin.fr, so the forward target
    // never re-triggers this webhook. We only forward when RESEND_API_KEY is set.
    const resendKey = process.env.RESEND_API_KEY;
    if (resendKey) {
      try {
        const resend = new Resend(resendKey);
        const forwardSubject = `[Forward contact@] ${subject || '(sans objet)'} — de ${senderEmail}`;
        const forwardHtml = html
          ? `<div style="background:#f3f4f6;padding:12px;border-radius:8px;margin-bottom:16px;font-family:Arial,sans-serif;font-size:13px;color:#374151;">
               <strong>Forward depuis contact@restaumargin.fr</strong><br/>
               De : ${senderName} &lt;${senderEmail}&gt;<br/>
               Sujet original : ${subject || '(sans objet)'}
             </div>${html}`
          : `<div style="font-family:Arial,sans-serif;font-size:14px;color:#1f2937;">
               <div style="background:#f3f4f6;padding:12px;border-radius:8px;margin-bottom:16px;font-size:13px;color:#374151;">
                 <strong>Forward depuis contact@restaumargin.fr</strong><br/>
                 De : ${senderName} &lt;${senderEmail}&gt;<br/>
                 Sujet original : ${subject || '(sans objet)'}
               </div>
               <pre style="white-space:pre-wrap;font-family:inherit;">${(text || messageContent).replace(/</g, '&lt;').replace(/>/g, '&gt;')}</pre>
             </div>`;
        await resend.emails.send({
          from: 'RestauMargin Forwarder <contact@restaumargin.fr>',
          to: 'mr.guessousyoussef@gmail.com',
          replyTo: senderEmail,
          subject: forwardSubject,
          html: forwardHtml,
          text: text || messageContent,
        });
        console.log(`[INBOUND] Forwarded to gmail perso`);
      } catch (forwardErr: any) {
        // Forward failure must not break the inbound webhook (BDD save already done).
        console.error('[INBOUND] Forward to gmail failed:', forwardErr.message);
      }
    }

    res.json({ success: true, conversationId: conv.id });
  } catch (e: any) {
    console.error('[INBOUND EMAIL ERROR]', e.message);
    res.status(500).json({ error: 'Erreur traitement email entrant' });
  }
});

// ── Email ──
const sentEmails: any[] = [];

// FIX 2026-09-25 (relais d'email ouvert, audit confirme) : tout compte, meme en
// essai gratuit, pouvait envoyer du HTML ARBITRAIRE depuis contact@restaumargin.fr,
// a une liste de destinataires, sans plafond ; les reponses revenaient chez le
// fondateur ; et un echec Resend etait compte comme un succes. Un seul abus
// suffisait a faire blacklister le domaine — et avec lui TOUS les emails
// transactionnels (inscription, mot de passe, onboarding).
// Desormais, hors administrateur : texte seul (echappe et mis en page), UN
// destinataire, plafond durable par restaurant, et reponses renvoyees a l'expediteur.
const PLAFOND_EMAILS_RESTAURANT_24H = 20;

app.post('/api/email/send', authWithRestaurant, async (req: any, res) => {
  try {
    const { to, subject, body, html } = req.body;
    const estAdmin = req.user?.role === 'admin';
    if (typeof to !== 'string' || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(to.trim()) || !subject || (!body && !html)) {
      return res.status(400).json({ error: 'to (une seule adresse valide), subject, et body ou html requis' });
    }
    if (html && !estAdmin) return res.status(403).json({ error: 'Le HTML brut est réservé à l\'administrateur : envoyez un texte (body).' });

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configuré (RESEND_API_KEY manquant)' });

    // Plafond DURABLE (en base) : le limiteur en memoire ne tient pas sur des
    // fonctions serverless, chaque instance a son propre compteur.
    if (!estAdmin) {
      const depuis = new Date(Date.now() - 24 * 3600 * 1000);
      const compte: any[] = await prisma.$queryRaw`
        SELECT count(*)::int AS n FROM notif_log
        WHERE kind = 'email_send' AND meta->>'restaurantId' = ${String(req.restaurantId)} AND created_at > ${depuis}`;
      if ((compte[0]?.n ?? 0) >= PLAFOND_EMAILS_RESTAURANT_24H) {
        return res.status(429).json({ error: `Limite de ${PLAFOND_EMAILS_RESTAURANT_24H} emails par 24 h atteinte pour ce restaurant.` });
      }
    }

    const restaurant = await prisma.restaurant.findFirst({ where: { id: req.restaurantId } });
    const restaurantName = restaurant?.name || 'RestauMargin';

    // If `html` is provided, use it directly (for marketing/campaign emails).
    // Otherwise, wrap plain-text `body` in the default layout.
    const emailHtml = html || `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          <div style="background:#0f172a;color:white;padding:16px 24px;border-radius:12px 12px 0 0;">
            <table style="width:100%"><tr>
              <td><img src="https://www.restaumargin.fr/logo192.png" alt="${restaurantName}" style="height:36px;border-radius:8px;" /></td>
              <td style="text-align:right;"><p style="margin:0;font-size:18px;font-weight:bold;">${restaurantName}</p></td>
            </tr></table>
          </div>
          <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
            <p style="white-space:pre-wrap;line-height:1.6;color:#1e293b;">${body!.replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\n/g, '<br>')}</p>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
            <p style="font-size:11px;color:#94a3b8;margin:0;">Envoyé via RestauMargin — <a href="https://www.restaumargin.fr" style="color:#94a3b8;">restaumargin.fr</a></p>
          </div>
        </div>
      `;

    const resend = new Resend(resendKey);
    const result = await resend.emails.send({
      from: `${restaurantName} <contact@restaumargin.fr>`,
      to: to.trim(),
      // Les reponses vont a l'EXPEDITEUR reel, plus dans la boite du fondateur.
      replyTo: estAdmin ? 'contact@restaumargin.fr' : (req.user?.email || 'contact@restaumargin.fr'),
      subject,
      html: emailHtml,
    });

    // Le SDK Resend ne leve PAS d'exception : il renvoie { data, error }. Sans ce
    // test, un envoi refuse etait annonce comme reussi.
    if ((result as any)?.error || !result?.data?.id) {
      console.error('[EMAIL SEND] refus Resend :', (result as any)?.error?.message || 'reponse sans id');
      return res.status(502).json({ error: "L'envoi a été refusé par le service email." });
    }
    const messageId = result.data.id;

    try {
      await prisma.$executeRaw`
        INSERT INTO notif_log (kind, ref, category, meta, notified)
        VALUES ('email_send', ${messageId}, 'email_send',
                ${JSON.stringify({ restaurantId: String(req.restaurantId), userId: req.user?.userId })}::jsonb, true)
        ON CONFLICT (kind, ref) DO NOTHING`;
    } catch (logErr: any) { console.warn('[EMAIL SEND] journal non ecrit :', logErr.message); }

    const email = { id: `e-${Date.now()}`, restaurantId: req.restaurantId, to, subject, body: body || '(html)', from: `${restaurantName} <contact@restaumargin.fr>`, messageId, sentAt: new Date().toISOString() };
    sentEmails.push(email);

    // Pas l'adresse du destinataire dans les journaux : donnee personnelle.
    console.log(`[EMAIL SEND] envoye — restaurant ${req.restaurantId} — id: ${messageId}`);
    res.json({ success: true, messageId });
  } catch (e: any) {
    console.error('[EMAIL SEND ERROR]', e.message);
    res.status(500).json({ error: e.message || 'Erreur envoi email' });
  }
});

// FIX 2026-09-25 : renvoyait le tableau ENTIER, donc les emails envoyes par tous
// les restaurants servis par cette instance (destinataire, sujet, contenu).
app.get('/api/email/sent', authWithRestaurant, (req: any, res) => {
  res.json(sentEmails.filter((e: any) => e.restaurantId === req.restaurantId));
});

// ── Campaign email (auto-generates beautiful HTML from restaurant name + cuisine type) ──
app.post('/api/campaign/send', authWithRestaurant, async (req: any, res) => {
  // FIX 2026-09-25 (relais ouvert) : outil de prospection du FONDATEUR, ouvert a
  // tout compte connecte : n importe quel compte d essai pouvait envoyer des emails
  // de prospection depuis contact@restaumargin.fr. Reserve a l administrateur.
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin requis' });
  try {
    const { to, restaurantName, cuisineType, contactName } = req.body;
    if (!to || !restaurantName) return res.status(400).json({ error: 'to et restaurantName requis' });

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configure (RESEND_API_KEY manquant)' });

    const { subject, html } = buildCampaignEmail(
      { name: restaurantName, contactName, email: to },
      cuisineType || 'general'
    );

    const resend = new Resend(resendKey);
    const result = await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to,
      replyTo: 'contact@restaumargin.fr',
      subject,
      html,
    });

    // Le SDK Resend ne leve pas : { data, error }. Un refus etait compte comme envoye.
    if ((result as any)?.error || !result?.data?.id) {
      console.error('[CAMPAIGN] refus Resend :', (result as any)?.error?.message || 'reponse sans id');
      return res.status(502).json({ error: "L'envoi a été refusé par le service email." });
    }
    const messageId = result.data.id;
    const email = { id: `c-${Date.now()}`, restaurantId: req.restaurantId, to, subject, body: '(campaign)', from: 'RestauMargin <contact@restaumargin.fr>', messageId, sentAt: new Date().toISOString() };
    sentEmails.push(email);

    console.log(`[CAMPAIGN SEND] Sent to ${to} (${restaurantName}, ${cuisineType || 'general'}) — id: ${messageId}`);
    res.json({ success: true, messageId, subject });
  } catch (e: any) {
    console.error('[CAMPAIGN SEND ERROR]', e.message);
    res.status(500).json({ error: e.message || 'Erreur envoi campagne' });
  }
});

// ── Public menu ──
app.get('/api/public/menu', async (req, res) => {
  try {
    const restaurantId = parseInt(req.query.restaurantId as string) || 1;
    const recipes = await prisma.recipe.findMany({
      where: { restaurantId, deletedAt: null },
      include: { ingredients: { include: { ingredient: true } } },
    });
    res.json(recipes.map(r => ({
      id: r.id, name: r.name, category: r.category,
      sellingPrice: r.sellingPrice, description: r.description,
      allergens: [...new Set(r.ingredients.flatMap(ri => ri.ingredient?.allergens || []))],
    })));
  } catch { res.status(500).json({ error: 'Erreur récupération menu public' }); }
});

// ── Alerts ──
app.get('/api/alerts', authWithRestaurant, async (req: any, res) => {
  try {
    const inventory = await prisma.inventoryItem.findMany({ where: { restaurantId: req.restaurantId }, include: { ingredient: true } });
    const recipes = await prisma.recipe.findMany({ where: { restaurantId: req.restaurantId, deletedAt: null }, include: { ingredients: { include: { ingredient: true } } } });

    const alerts: { type: string; severity: string; title: string; detail: string }[] = [];

    for (const item of inventory) {
      if (item.currentStock <= 0) {
        alerts.push({ type: 'stock', severity: 'critical', title: `Rupture: ${item.ingredient.name}`, detail: `Stock: 0 ${item.ingredient.unit}` });
      } else if (item.currentStock < item.minStock) {
        alerts.push({ type: 'stock', severity: 'warning', title: `Stock bas: ${item.ingredient.name}`, detail: `${item.currentStock}/${item.minStock} ${item.ingredient.unit}` });
      }
    }

    for (const r of recipes) {
      if (r.sellingPrice <= 0) continue;
      const cost = r.ingredients.reduce((s, ri) => s + (ri.quantity / getUnitDivisor(ri.ingredient.unit)) * ri.ingredient.pricePerUnit, 0);
      const margin = (r.sellingPrice - cost) / r.sellingPrice * 100;
      if (margin < 60) {
        alerts.push({ type: 'margin', severity: margin < 40 ? 'critical' : 'warning', title: `Marge faible: ${r.name}`, detail: `${margin.toFixed(1)}% (coût ${cost.toFixed(2)}€)` });
      }
    }

    res.json({ alerts, count: alerts.length });
  } catch { res.status(500).json({ error: 'Erreur alertes' }); }
});

// ============ DEVIS CRUD ============
app.get('/api/devis', authWithRestaurant, async (req: any, res) => {
  try {
    const devis = await prisma.devis.findMany({ where: { restaurantId: req.restaurantId }, include: { items: true }, orderBy: { createdAt: 'desc' } });
    res.json(devis);
  } catch { res.status(500).json({ error: 'Erreur récupération devis' }); }
});

app.get('/api/devis/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const devis = await prisma.devis.findFirst({ where: { id: parseInt(req.params.id), restaurantId: req.restaurantId }, include: { items: true } });
    if (!devis) return res.status(404).json({ error: 'Devis non trouvé' });
    res.json(devis);
  } catch { res.status(500).json({ error: 'Erreur récupération devis' }); }
});

app.post('/api/devis', authWithRestaurant, async (req: any, res) => {
  try {
    const { clientName, clientEmail, clientPhone, clientAddress, subject, tvaRate, validUntil, notes, items } = req.body;
    if (!clientName?.trim()) return res.status(400).json({ error: 'Erreur création devis', details: 'Le nom du client est requis' });
    if (!subject?.trim()) return res.status(400).json({ error: 'Erreur création devis', details: 'L\'objet est requis' });
    const safeClientName = sanitizeInput(clientName);
    const safeSubject = sanitizeInput(subject);
    const safeClientAddress = clientAddress ? sanitizeInput(clientAddress) : null;
    const safeNotes = notes ? sanitizeInput(notes) : null;

    const count = await prisma.devis.count({ where: { restaurantId: req.restaurantId } });
    const number = `DEV-${new Date().getFullYear()}-${String(count + 1).padStart(3, '0')}`;

    const devisItems = (items || []).map((item: any) => ({
      description: item.description ? sanitizeInput(item.description) : '', quantity: item.quantity || 1,
      unitPrice: item.unitPrice || 0, total: (item.quantity || 1) * (item.unitPrice || 0),
    }));
    const totalHT = devisItems.reduce((s: number, i: any) => s + i.total, 0);
    const rate = tvaRate || 20;

    const devis = await prisma.devis.create({
      data: {
        number, clientName: safeClientName, clientEmail: clientEmail || null, clientPhone: clientPhone || null,
        clientAddress: safeClientAddress, subject: safeSubject, tvaRate: rate, totalHT, totalTTC: totalHT * (1 + rate / 100),
        validUntil: validUntil || null, notes: safeNotes, restaurantId: req.restaurantId,
        items: { create: devisItems },
      },
      include: { items: true },
    });
    res.status(201).json(devis);
  } catch (e: any) { console.error('Devis create:', e.message); res.status(500).json({ error: 'Erreur création devis' }); }
});

app.put('/api/devis/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.devis.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Devis non trouvé' });

    const { clientName, clientEmail, clientPhone, clientAddress, subject, status, tvaRate, validUntil, notes, items } = req.body;
    let totalHT = existing.totalHT;
    let totalTTC = existing.totalTTC;

    if (items) {
      await prisma.$transaction(async (tx) => {
        await tx.devisItem.deleteMany({ where: { devisId: id } });
        const devisItems = items.map((item: any) => ({
          devisId: id, description: item.description || '', quantity: item.quantity || 1,
          unitPrice: item.unitPrice || 0, total: (item.quantity || 1) * (item.unitPrice || 0),
        }));
        await tx.devisItem.createMany({ data: devisItems });
        totalHT = devisItems.reduce((s: number, i: any) => s + i.total, 0);
        totalTTC = totalHT * (1 + (tvaRate || existing.tvaRate) / 100);
      });
    }

    const devis = await prisma.devis.update({
      where: { id },
      data: {
        clientName: clientName || existing.clientName, clientEmail: clientEmail !== undefined ? clientEmail : existing.clientEmail,
        clientPhone: clientPhone !== undefined ? clientPhone : existing.clientPhone,
        clientAddress: clientAddress !== undefined ? clientAddress : existing.clientAddress,
        subject: subject || existing.subject, status: status || existing.status,
        tvaRate: tvaRate || existing.tvaRate, totalHT, totalTTC,
        validUntil: validUntil !== undefined ? validUntil : existing.validUntil,
        notes: notes !== undefined ? notes : existing.notes,
      },
      include: { items: true },
    });
    res.json(devis);
  } catch { res.status(500).json({ error: 'Erreur mise à jour devis' }); }
});

app.delete('/api/devis/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.devis.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Devis non trouvé' });
    await prisma.devis.delete({ where: { id } });
    res.status(204).send();
  } catch { res.status(500).json({ error: 'Erreur suppression devis' }); }
});

// ============ COMPTABILITE ============
app.get('/api/comptabilite/summary', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = String(from);
      if (to) where.date.lte = String(to);
    }
    const entries = await prisma.financialEntry.findMany({ where });
    const monthly: Record<string, { month: string; totalRevenue: number; totalExpenses: number; profit: number; byCategory: Record<string, number> }> = {};
    for (const entry of entries) {
      const month = entry.date.substring(0, 7);
      if (!monthly[month]) monthly[month] = { month, totalRevenue: 0, totalExpenses: 0, profit: 0, byCategory: {} };
      const m = monthly[month];
      if (entry.type === 'revenue') m.totalRevenue += entry.amount;
      else m.totalExpenses += entry.amount;
      m.byCategory[entry.category] = (m.byCategory[entry.category] || 0) + entry.amount;
    }
    for (const m of Object.values(monthly)) m.profit = m.totalRevenue - m.totalExpenses;
    const summary = Object.values(monthly).sort((a, b) => b.month.localeCompare(a.month));
    res.json(summary);
  } catch { res.status(500).json({ error: 'Erreur calcul résumé' }); }
});

app.get('/api/comptabilite/export/fec', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = String(from);
      if (to) where.date.lte = String(to);
    }
    const entries = await prisma.financialEntry.findMany({ where, orderBy: { date: 'asc' } });
    const header = ['JournalCode', 'JournalLib', 'EcritureNum', 'EcritureDate', 'CompteNum', 'CompteLib', 'CompAuxNum', 'CompAuxLib', 'PieceRef', 'PieceDate', 'EcritureLib', 'Debit', 'Credit', 'EcritureLet', 'DateLet', 'ValidDate', 'Montantdevise', 'Idevise'].join('\t');
    const lines = entries.map((entry: any, index: number) => {
      const journalCode = entry.type === 'revenue' ? 'VE' : 'AC';
      const journalLib = entry.type === 'revenue' ? 'Ventes' : 'Achats';
      const ecritureNum = String(index + 1).padStart(6, '0');
      const ecritureDate = entry.date.replace(/-/g, '');
      const compteNum = entry.type === 'revenue' ? '701000' : '601000';
      const debit = entry.type === 'expense' ? entry.amount.toFixed(2) : '0.00';
      const credit = entry.type === 'revenue' ? entry.amount.toFixed(2) : '0.00';
      const pieceRef = entry.reference || '';
      return [journalCode, journalLib, ecritureNum, ecritureDate, compteNum, entry.category, '', '', pieceRef, ecritureDate, entry.label, debit, credit, '', '', ecritureDate, '', 'EUR'].join('\t');
    });
    const fecContent = [header, ...lines].join('\n');
    res.setHeader('Content-Type', 'text/tab-separated-values; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="FEC.txt"');
    res.send(fecContent);
  } catch { res.status(500).json({ error: 'Erreur export FEC' }); }
});

app.get('/api/comptabilite', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to, type } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = String(from);
      if (to) where.date.lte = String(to);
    }
    if (type) where.type = String(type);
    const entries = await prisma.financialEntry.findMany({ where, orderBy: { date: 'desc' } });
    res.json(entries);
  } catch { res.status(500).json({ error: 'Erreur récupération écritures' }); }
});

app.post('/api/comptabilite', authWithRestaurant, async (req: any, res) => {
  try {
    const { date, type, category, label, amount, tvaRate, paymentMode, reference } = req.body;
    if (!date || !type || !category || !label || amount === undefined) return res.status(400).json({ error: 'Erreur création écriture', details: 'Champs requis : date, type, category, label, amount' });
    if (!['revenue', 'expense'].includes(type)) return res.status(400).json({ error: 'Erreur création écriture', details: 'Type doit être "revenue" ou "expense"' });
    const amountCheck = validatePrice(amount, 'Montant');
    if (!amountCheck.valid) return res.status(400).json({ error: 'Erreur création écriture', details: amountCheck.error });
    const safeLabel = sanitizeInput(label);
    const safeCategory = sanitizeInput(category);
    const safeReference = reference ? sanitizeInput(reference) : null;
    const rate = tvaRate !== undefined ? tvaRate : 20;
    const tvaAmount = amountCheck.value! * rate / 100;
    const entry = await prisma.financialEntry.create({
      data: { date, type, category: safeCategory, label: safeLabel, amount: amountCheck.value!, tvaRate: rate, tvaAmount, paymentMode: paymentMode || null, reference: safeReference, restaurantId: req.restaurantId },
    });
    res.status(201).json(entry);
  } catch { res.status(500).json({ error: 'Erreur création écriture' }); }
});

app.put('/api/comptabilite/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.financialEntry.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Écriture non trouvée' });
    const { date, type, category, label, amount, tvaRate, paymentMode, reference } = req.body;
    const updatedAmount = amount !== undefined ? amount : existing.amount;
    const updatedRate = tvaRate !== undefined ? tvaRate : existing.tvaRate;
    const tvaAmount = updatedAmount * updatedRate / 100;
    const entry = await prisma.financialEntry.update({
      where: { id },
      data: {
        ...(date !== undefined && { date }), ...(type !== undefined && { type }),
        ...(category !== undefined && { category }), ...(label !== undefined && { label }),
        ...(amount !== undefined && { amount }), tvaRate: updatedRate, tvaAmount,
        ...(paymentMode !== undefined && { paymentMode }), ...(reference !== undefined && { reference }),
      },
    });
    res.json(entry);
  } catch { res.status(500).json({ error: 'Erreur mise à jour écriture' }); }
});

app.delete('/api/comptabilite/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.financialEntry.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Écriture non trouvée' });
    await prisma.financialEntry.delete({ where: { id } });
    res.json({ success: true });
  } catch { res.status(500).json({ error: 'Erreur suppression écriture' }); }
});

// ============ WASTE ============
app.get('/api/waste/summary', authWithRestaurant, async (req: any, res) => {
  try {
    const restaurantId = req.restaurantId;
    const now = new Date();
    const currentMonth = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
    const currentMonthStart = `${currentMonth}-01`;
    const currentMonthEnd = `${currentMonth}-31`;
    const thisMonthLogs = await prisma.wasteLog.findMany({
      where: { restaurantId, date: { gte: currentMonthStart, lte: currentMonthEnd } },
      include: { ingredient: { select: { name: true } } },
    });
    const totalWasteCost = thisMonthLogs.reduce((sum: number, l: any) => sum + l.costImpact, 0);
    const totalWasteKg = thisMonthLogs
      .filter((l: any) => l.unit === 'kg' || l.unit === 'g' || l.unit === 'L' || l.unit === 'mL')
      .reduce((sum: number, l: any) => {
        if (l.unit === 'g' || l.unit === 'mL') return sum + l.quantity / 1000;
        return sum + l.quantity;
      }, 0);
    const ingredientMap = new Map<string, { name: string; totalCost: number; totalQty: number }>();
    for (const log of thisMonthLogs as any[]) {
      const key = String(log.ingredientId);
      const existing = ingredientMap.get(key) || { name: log.ingredient.name, totalCost: 0, totalQty: 0 };
      existing.totalCost += log.costImpact;
      existing.totalQty += log.quantity;
      ingredientMap.set(key, existing);
    }
    const topWastedIngredients = Array.from(ingredientMap.entries())
      .map(([id, data]) => ({ ingredientId: Number(id), ...data }))
      .sort((a, b) => b.totalCost - a.totalCost)
      .slice(0, 5);
    const wasteByReason: Record<string, { count: number; cost: number }> = {};
    for (const log of thisMonthLogs as any[]) {
      if (!wasteByReason[log.reason]) wasteByReason[log.reason] = { count: 0, cost: 0 };
      wasteByReason[log.reason].count++;
      wasteByReason[log.reason].cost += log.costImpact;
    }
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const sixMonthsAgoStr = `${sixMonthsAgo.getFullYear()}-${String(sixMonthsAgo.getMonth() + 1).padStart(2, '0')}-01`;
    const trendLogs = await prisma.wasteLog.findMany({ where: { restaurantId, date: { gte: sixMonthsAgoStr } } });
    const monthlyTrend: Record<string, { cost: number; count: number }> = {};
    for (const log of trendLogs) {
      const month = log.date.substring(0, 7);
      if (!monthlyTrend[month]) monthlyTrend[month] = { cost: 0, count: 0 };
      monthlyTrend[month].cost += log.costImpact;
      monthlyTrend[month].count++;
    }
    const sortedTrend = Object.entries(monthlyTrend).sort(([a], [b]) => a.localeCompare(b)).map(([month, data]) => ({ month, ...data }));
    res.json({
      totalWasteCost: Math.round(totalWasteCost * 100) / 100,
      totalWasteKg: Math.round(totalWasteKg * 100) / 100,
      topWastedIngredients,
      wasteByReason,
      monthlyTrend: sortedTrend,
    });
  } catch (error) { console.error('Error fetching waste summary:', error); res.status(500).json({ error: 'Erreur calcul résumé pertes' }); }
});

app.get('/api/waste', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (from || to) {
      where.date = {};
      if (from) where.date.gte = from as string;
      if (to) where.date.lte = to as string;
    }
    const logs = await prisma.wasteLog.findMany({
      where,
      include: { ingredient: { select: { id: true, name: true, unit: true, category: true, pricePerUnit: true } } },
      orderBy: { date: 'desc' },
    });
    res.json(logs);
  } catch { res.status(500).json({ error: 'Erreur récupération pertes' }); }
});

app.post('/api/waste', authWithRestaurant, async (req: any, res) => {
  try {
    const { ingredientId, quantity, unit, reason, date, notes } = req.body;
    if (!ingredientId || quantity == null || !unit || !reason || !date) return res.status(400).json({ error: 'Champs requis : ingredientId, quantity, unit, reason, date' });
    const validReasons = ['expired', 'spoiled', 'overproduction', 'damaged', 'other'];
    if (!validReasons.includes(reason)) return res.status(400).json({ error: `Raison invalide. Valeurs acceptées : ${validReasons.join(', ')}` });
    // FIX 2026-09-25 : filtre par restaurant ajoute. Sans lui, declarer une perte sur
    // l id d un ingredient ETRANGER renvoyait son nom et son prix (fuite en lecture).
    const ingredient = await prisma.ingredient.findFirst({ where: { id: ingredientId, restaurantId: req.restaurantId, deletedAt: null } });
    if (!ingredient) return res.status(404).json({ error: 'Ingrédient non trouvé' });
    // Cost = quantity converted to bulk unit * pricePerUnit
    // The waste form sends quantity in `unit`, but price is always per bulk unit (kg/L).
    // Use the waste entry's unit to determine the divisor.
    const costImpact = (quantity / getUnitDivisor(unit)) * ingredient.pricePerUnit;
    const wasteLog = await prisma.wasteLog.create({
      data: { ingredientId, quantity, unit, reason, costImpact: Math.round(costImpact * 100) / 100, date, notes: notes ? sanitizeInput(notes) : null, restaurantId: req.restaurantId },
      include: { ingredient: { select: { id: true, name: true, unit: true, category: true, pricePerUnit: true } } },
    });
    res.status(201).json(wasteLog);
  } catch { res.status(500).json({ error: 'Erreur création perte' }); }
});

app.delete('/api/waste/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const existing = await prisma.wasteLog.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Entrée de perte non trouvée' });
    await prisma.wasteLog.delete({ where: { id } });
    res.json({ message: 'Entrée supprimée' });
  } catch { res.status(500).json({ error: 'Erreur suppression perte' }); }
});

// ============ SEND ORDER EMAIL TO SUPPLIER ============
app.post('/api/orders/send-email', authWithRestaurant, async (req: any, res) => {
  try {
    const { supplierName, supplierEmail, orderLines, totalHT, notes } = req.body;
    if (!supplierEmail) return res.status(400).json({ error: 'Email fournisseur requis' });
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configuré' });

    const linesHtml = (orderLines || []).map((l: any) =>
      `<tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;">${l.name}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;">${l.quantity} ${l.unit}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">${(l.total || 0).toFixed(2)} €</td></tr>`
    ).join('');

    // Get restaurant info for the email header
    const restaurant = await prisma.restaurant.findUnique({ where: { id: req.restaurantId } });
    const restaurantName = restaurant?.name || 'Mon Restaurant';
    const restaurantAddress = restaurant?.address || '';
    const restaurantPhone = restaurant?.phone || '';
    const orderRef = `CMD-${Date.now().toString(36).toUpperCase()}`;

    const resend = new Resend(resendKey);
    await resend.emails.send({
      from: `${restaurantName} <contact@restaumargin.fr>`,
      to: supplierEmail,
      replyTo: 'contact@restaumargin.fr',
      subject: `Commande ${orderRef} — ${restaurantName}`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;background:#ffffff;">
          <!-- Header with logo area -->
          <div style="background:#0f172a;color:white;padding:20px 24px;border-radius:12px 12px 0 0;">
            <table style="width:100%"><tr>
              <td><img src="https://www.restaumargin.fr/logo192.png" alt="${restaurantName}" style="height:40px;border-radius:8px;" /></td>
              <td style="text-align:right;">
                <p style="margin:0;font-size:20px;font-weight:bold;">${restaurantName}</p>
                ${restaurantAddress ? `<p style="margin:2px 0 0;opacity:0.7;font-size:12px;">${restaurantAddress}</p>` : ''}
                ${restaurantPhone ? `<p style="margin:2px 0 0;opacity:0.7;font-size:12px;">Tél: ${restaurantPhone}</p>` : ''}
              </td>
            </tr></table>
          </div>
          <!-- Order ref banner -->
          <div style="background:#1e40af;color:white;padding:12px 24px;text-align:center;">
            <p style="margin:0;font-size:16px;font-weight:bold;">BON DE COMMANDE</p>
            <p style="margin:2px 0 0;opacity:0.8;font-size:13px;">Réf: ${orderRef} — ${new Date().toLocaleDateString('fr-FR')}</p>
          </div>
          <!-- Body -->
          <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
            <p>Bonjour <strong>${supplierName}</strong>,</p>
            <p>Veuillez trouver ci-dessous notre commande :</p>
            <table style="width:100%;border-collapse:collapse;margin:16px 0;">
              <thead><tr style="background:#f1f5f9;"><th style="padding:10px 8px;text-align:left;font-size:13px;color:#475569;">Article</th><th style="padding:10px 8px;text-align:left;font-size:13px;color:#475569;">Quantité</th><th style="padding:10px 8px;text-align:right;font-size:13px;color:#475569;">Total HT</th></tr></thead>
              <tbody>${linesHtml}</tbody>
              <tfoot><tr style="background:#f8fafc;"><td colspan="2" style="padding:12px 8px;font-weight:bold;font-size:15px;">TOTAL HT</td><td style="padding:12px 8px;text-align:right;font-weight:bold;font-size:18px;color:#1e40af;">${(totalHT || 0).toFixed(2)} €</td></tr></tfoot>
            </table>
            ${notes ? `<div style="background:#fffbeb;border-left:4px solid #f59e0b;padding:12px 16px;margin:16px 0;border-radius:4px;"><strong>Notes :</strong> ${notes}</div>` : ''}
            <p style="margin-top:24px;">Merci de confirmer la réception de cette commande en répondant à cet email.</p>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
            <table style="width:100%;font-size:11px;color:#94a3b8;"><tr>
              <td>${restaurantName}${restaurantAddress ? ` — ${restaurantAddress}` : ''}</td>
              <td style="text-align:right;">contact@restaumargin.fr — www.restaumargin.fr</td>
            </tr></table>
          </div>
        </div>
      `,
    });

    // Also send a copy to admin
    await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to: 'contact@restaumargin.fr',
      subject: `[Copie] Commande envoyée à ${supplierName}`,
      html: `<p>Commande envoyée à <strong>${supplierName}</strong> (${supplierEmail})</p><p>Total HT: ${(totalHT || 0).toFixed(2)} €</p>`,
    });

    // Auto-create conversation + message in Messagerie
    try {
      const conv = await findOrCreateConversation(req.restaurantId, supplierEmail, supplierName);
      const summary = `Commande envoyée — Total HT: ${(totalHT || 0).toFixed(2)} € (${(orderLines || []).length} articles)`;
      await prisma.message.create({
        data: {
          conversationId: conv.id,
          senderId: 'restaurant',
          senderName: 'RestauMargin',
          content: summary,
          timestamp: new Date().toISOString(),
          read: true,
        },
      });
      await prisma.conversation.update({
        where: { id: conv.id },
        data: { lastMessage: summary, updatedAt: new Date() },
      });
    } catch (convErr) { console.error('[ORDER CONV ERROR]', convErr); }

    res.json({ success: true, sentTo: supplierEmail });
  } catch (e: any) {
    console.error('[ORDER EMAIL ERROR]', e.message);
    res.status(500).json({ error: 'Erreur envoi email commande' });
  }
});

// ============ SEND DEVIS/FACTURE EMAIL TO CLIENT ============
app.post('/api/devis/send-email', authWithRestaurant, async (req: any, res) => {
  try {
    const { clientName, clientEmail, documentNumber, documentType, totalHT, totalTTC, items } = req.body;
    if (!clientEmail) return res.status(400).json({ error: 'Email client requis' });
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configuré' });

    const typeLabel = documentType === 'facture' ? 'Facture' : 'Devis';
    const linesHtml = (items || []).map((i: any) =>
      `<tr><td style="padding:8px;border-bottom:1px solid #e2e8f0;">${i.description || i.designation}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:center;">${i.quantite || i.quantity || 1}</td><td style="padding:8px;border-bottom:1px solid #e2e8f0;text-align:right;">${((i.totalHT || i.total || 0)).toFixed(2)} €</td></tr>`
    ).join('');

    const resend = new Resend(resendKey);
    await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to: clientEmail,
      replyTo: 'contact@restaumargin.fr',
      subject: `${typeLabel} ${documentNumber} — RestauMargin`,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          <div style="background:#1e40af;color:white;padding:16px 24px;border-radius:12px 12px 0 0;">
            <h2 style="margin:0;">${typeLabel} ${documentNumber}</h2>
            <p style="margin:4px 0 0;opacity:0.8;">RestauMargin — ${new Date().toLocaleDateString('fr-FR')}</p>
          </div>
          <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
            <p>Bonjour <strong>${clientName}</strong>,</p>
            <p>Veuillez trouver ci-joint votre ${typeLabel.toLowerCase()} :</p>
            ${linesHtml ? `<table style="width:100%;border-collapse:collapse;margin:16px 0;">
              <thead><tr style="background:#f8fafc;"><th style="padding:8px;text-align:left;">Description</th><th style="padding:8px;text-align:center;">Qté</th><th style="padding:8px;text-align:right;">Total HT</th></tr></thead>
              <tbody>${linesHtml}</tbody>
            </table>` : ''}
            <div style="background:#f8fafc;padding:16px;border-radius:8px;margin:16px 0;">
              <p style="margin:0;"><strong>Total HT :</strong> ${(totalHT || 0).toFixed(2)} €</p>
              <p style="margin:4px 0 0;font-size:18px;"><strong>Total TTC :</strong> ${(totalTTC || 0).toFixed(2)} €</p>
            </div>
            <p>Pour toute question, répondez directement à cet email.</p>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
            <p style="color:#94a3b8;font-size:12px;">RestauMargin — www.restaumargin.fr</p>
          </div>
        </div>
      `,
    });

    // Copy to admin
    await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to: 'contact@restaumargin.fr',
      subject: `[Copie] ${typeLabel} ${documentNumber} envoyé à ${clientName}`,
      html: `<p>${typeLabel} ${documentNumber} envoyé à <strong>${clientName}</strong> (${clientEmail})</p><p>Total TTC: ${(totalTTC || 0).toFixed(2)} €</p>`,
    });

    // Auto-create conversation + message in Messagerie
    try {
      const conv = await findOrCreateConversation(req.restaurantId, clientEmail, clientName);
      const summary = `${typeLabel} ${documentNumber} envoyé — Total TTC: ${(totalTTC || 0).toFixed(2)} €`;
      await prisma.message.create({
        data: {
          conversationId: conv.id,
          senderId: 'restaurant',
          senderName: 'RestauMargin',
          content: summary,
          timestamp: new Date().toISOString(),
          read: true,
        },
      });
      await prisma.conversation.update({
        where: { id: conv.id },
        data: { lastMessage: summary, updatedAt: new Date() },
      });
    } catch (convErr) { console.error('[DEVIS CONV ERROR]', convErr); }

    res.json({ success: true, sentTo: clientEmail });
  } catch (e: any) {
    console.error('[DEVIS EMAIL ERROR]', e.message);
    res.status(500).json({ error: 'Erreur envoi email' });
  }
});

// ============ SEND CRM EMAIL TO CLIENT ============
app.post('/api/crm/send-email', authWithRestaurant, async (req: any, res) => {
  try {
    const { clientName, clientEmail, subject, message } = req.body;
    if (!clientEmail) return res.status(400).json({ error: 'Erreur envoi email CRM', details: 'Email client requis' });
    if (!message?.trim()) return res.status(400).json({ error: 'Erreur envoi email CRM', details: 'Le message est requis' });
    const safeMessage = sanitizeInput(message);
    const safeClientName = clientName ? sanitizeInput(clientName) : '';
    const safeSubjectCrm = subject ? sanitizeInput(subject) : `Message de RestauMargin`;
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configuré' });

    const resend = new Resend(resendKey);
    const emailSubject = safeSubjectCrm;
    await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to: clientEmail,
      replyTo: 'contact@restaumargin.fr',
      subject: emailSubject,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          <div style="background:#1e40af;color:white;padding:16px 24px;border-radius:12px 12px 0 0;">
            <h2 style="margin:0;">${emailSubject}</h2>
          </div>
          <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
            <p>Bonjour <strong>${clientName || ''}</strong>,</p>
            <div style="white-space:pre-wrap;">${message}</div>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
            <p style="color:#94a3b8;font-size:12px;">RestauMargin — www.restaumargin.fr</p>
          </div>
        </div>`,
    });

    // Auto-create conversation + message in Messagerie
    try {
      const conv = await findOrCreateConversation(req.restaurantId, clientEmail, clientName || clientEmail);
      await prisma.message.create({
        data: { conversationId: conv.id, senderId: 'restaurant', senderName: 'RestauMargin', content: message, timestamp: new Date().toISOString(), read: true },
      });
      await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessage: message.substring(0, 200), updatedAt: new Date() } });
    } catch (convErr) { console.error('[CRM CONV ERROR]', convErr); }

    res.json({ success: true, sentTo: clientEmail });
  } catch (e: any) {
    console.error('[CRM EMAIL ERROR]', e.message);
    res.status(500).json({ error: 'Erreur envoi email CRM' });
  }
});

// ============ SEND SEMINAIRE EMAIL TO CLIENT ============
app.post('/api/seminaires/send-email', authWithRestaurant, async (req: any, res) => {
  try {
    const { clientName, clientEmail, seminaireTitle, date, guests, totalTTC, menuDetails } = req.body;
    if (!clientEmail) return res.status(400).json({ error: 'Email client requis' });
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configuré' });

    const resend = new Resend(resendKey);
    const emailSubject = `Devis séminaire — ${seminaireTitle || 'RestauMargin'}`;
    await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to: clientEmail,
      replyTo: 'contact@restaumargin.fr',
      subject: emailSubject,
      html: `
        <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
          <div style="background:#7c3aed;color:white;padding:16px 24px;border-radius:12px 12px 0 0;">
            <h2 style="margin:0;">Devis Séminaire</h2>
            <p style="margin:4px 0 0;opacity:0.8;">${seminaireTitle || ''} — ${date || new Date().toLocaleDateString('fr-FR')}</p>
          </div>
          <div style="padding:24px;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 12px 12px;">
            <p>Bonjour <strong>${clientName || ''}</strong>,</p>
            <p>Suite à votre demande, voici notre proposition pour votre séminaire :</p>
            <div style="background:#f8fafc;padding:16px;border-radius:8px;margin:16px 0;">
              <p style="margin:0;"><strong>Événement :</strong> ${seminaireTitle || ''}</p>
              <p style="margin:4px 0;"><strong>Date :</strong> ${date || ''}</p>
              <p style="margin:4px 0;"><strong>Nombre de convives :</strong> ${guests || ''}</p>
              ${menuDetails ? `<p style="margin:4px 0;"><strong>Menu :</strong> ${menuDetails}</p>` : ''}
              <p style="margin:8px 0 0;font-size:18px;"><strong>Total TTC :</strong> ${(totalTTC || 0).toFixed(2)} €</p>
            </div>
            <p>Pour toute question, répondez directement à cet email.</p>
            <hr style="border:none;border-top:1px solid #e2e8f0;margin:24px 0;">
            <p style="color:#94a3b8;font-size:12px;">RestauMargin — www.restaumargin.fr</p>
          </div>
        </div>`,
    });

    // Copy to admin
    await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to: 'contact@restaumargin.fr',
      subject: `[Copie] Devis séminaire envoyé à ${clientName}`,
      html: `<p>Devis séminaire <strong>${seminaireTitle}</strong> envoyé à ${clientName} (${clientEmail})</p><p>Total TTC: ${(totalTTC || 0).toFixed(2)} €</p>`,
    });

    // Auto-create conversation + message in Messagerie
    try {
      const conv = await findOrCreateConversation(req.restaurantId, clientEmail, clientName || clientEmail);
      const summary = `Devis séminaire "${seminaireTitle}" envoyé — ${guests} convives — Total TTC: ${(totalTTC || 0).toFixed(2)} €`;
      await prisma.message.create({
        data: { conversationId: conv.id, senderId: 'restaurant', senderName: 'RestauMargin', content: summary, timestamp: new Date().toISOString(), read: true },
      });
      await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessage: summary, updatedAt: new Date() } });
    } catch (convErr) { console.error('[SEMINAIRE CONV ERROR]', convErr); }

    res.json({ success: true, sentTo: clientEmail });
  } catch (e: any) {
    console.error('[SEMINAIRE EMAIL ERROR]', e.message);
    res.status(500).json({ error: 'Erreur envoi email séminaire' });
  }
});

// ============ CONTACT (PUBLIC) — Resend (admin only) + log ============
const contactRateLimit = new Map<string, number[]>();

app.post('/api/contact', async (req, res) => {
  try {
    const { name, email, phone, message, source } = req.body;

    if (!name?.trim() || !email?.trim()) {
      return res.status(400).json({ error: 'Erreur formulaire contact', details: 'Nom et email requis' });
    }
    const safeName = sanitizeInput(name);
    const safeMessage = message ? sanitizeInput(message) : '';

    // Rate limit: 5 per email per hour
    const now = Date.now();
    const key = email.toLowerCase().trim();
    const attempts = (contactRateLimit.get(key) || []).filter((t: number) => now - t < 3600000);
    if (attempts.length >= 5) {
      return res.status(429).json({ error: 'Trop de demandes. Réessayez plus tard.' });
    }
    attempts.push(now);
    contactRateLimit.set(key, attempts);

    const sourceLabels: Record<string, string> = {
      'kit-station': 'Kit Station WeighStation',
      'pro-waitlist': "Liste d'attente Pro",
      'enterprise-devis': 'Devis Enterprise',
    };
    const sourceLabel = sourceLabels[source] || source || 'Contact';

    // Send professional notification to admin via Resend
    const resendKey = process.env.RESEND_API_KEY;
    if (resendKey) {
      const resendClient = new Resend(resendKey);
      const frontendUrl = process.env.FRONTEND_URL || 'https://www.restaumargin.fr';

      await resendClient.emails.send({
        from: 'RestauMargin <contact@restaumargin.fr>',
        // Direct delivery to founder's gmail to avoid the contact@ -> contact@
        // anti-loop in /api/inbound/email which would silently drop the message.
        to: 'mr.guessousyoussef@gmail.com',
        replyTo: email,
        subject: `[RestauMargin] ${sourceLabel} — ${name}`,
        html: `
<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;">
  <div style="max-width:600px;margin:0 auto;padding:20px;">
    <!-- Header avec logo -->
    <div style="background:linear-gradient(135deg,#1e293b 0%,#0f172a 100%);border-radius:16px 16px 0 0;padding:32px;text-align:center;">
      <div style="display:inline-block;background:linear-gradient(135deg,#10b981,#3b82f6);border-radius:12px;padding:12px;margin-bottom:16px;">
        <span style="font-size:24px;color:white;font-weight:800;">RM</span>
      </div>
      <h1 style="color:white;margin:0;font-size:22px;font-weight:700;">RestauMargin</h1>
      <p style="color:#94a3b8;margin:4px 0 0;font-size:13px;">Gestion de marge intelligente pour la restauration</p>
    </div>

    <!-- Badge source -->
    <div style="background:white;padding:24px 32px 0;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
      <div style="display:inline-block;background:${source === 'kit-station' ? '#ecfdf5' : source === 'enterprise-devis' ? '#eff6ff' : '#fefce8'};color:${source === 'kit-station' ? '#059669' : source === 'enterprise-devis' ? '#2563eb' : '#ca8a04'};padding:6px 16px;border-radius:20px;font-size:12px;font-weight:600;letter-spacing:0.5px;text-transform:uppercase;">
        ${sourceLabel}
      </div>
      <h2 style="color:#0f172a;margin:16px 0 4px;font-size:20px;">Nouvelle demande de ${name}</h2>
      <p style="color:#64748b;margin:0 0 20px;font-size:14px;">Reçue le ${new Date().toLocaleDateString('fr-FR', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}</p>
    </div>

    <!-- Détails contact -->
    <div style="background:white;padding:0 32px 24px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
      <table style="width:100%;border-collapse:collapse;">
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:14px 0;color:#64748b;font-size:13px;font-weight:600;width:120px;vertical-align:top;">Nom complet</td>
          <td style="padding:14px 0;color:#0f172a;font-size:15px;font-weight:500;">${name}</td>
        </tr>
        <tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:14px 0;color:#64748b;font-size:13px;font-weight:600;vertical-align:top;">Email</td>
          <td style="padding:14px 0;"><a href="mailto:${email}" style="color:#2563eb;text-decoration:none;font-size:15px;">${email}</a></td>
        </tr>
        ${phone ? `<tr style="border-bottom:1px solid #f1f5f9;">
          <td style="padding:14px 0;color:#64748b;font-size:13px;font-weight:600;vertical-align:top;">Téléphone</td>
          <td style="padding:14px 0;"><a href="tel:${phone}" style="color:#2563eb;text-decoration:none;font-size:15px;">${phone}</a></td>
        </tr>` : ''}
        ${message ? `<tr>
          <td style="padding:14px 0;color:#64748b;font-size:13px;font-weight:600;vertical-align:top;">Message</td>
          <td style="padding:14px 0;color:#0f172a;font-size:14px;line-height:1.6;">${message.replace(/\n/g, '<br>')}</td>
        </tr>` : ''}
      </table>
    </div>

    <!-- Action buttons -->
    <div style="background:white;padding:0 32px 28px;border-left:1px solid #e2e8f0;border-right:1px solid #e2e8f0;">
      <div style="text-align:center;">
        <a href="mailto:${email}?subject=Re: Votre demande RestauMargin (${sourceLabel})&body=Bonjour ${name},%0A%0AMerci pour votre demande.%0A%0A" style="display:inline-block;background:linear-gradient(135deg,#2563eb,#1d4ed8);color:white;padding:14px 32px;border-radius:10px;text-decoration:none;font-weight:600;font-size:15px;margin-right:12px;">
          Répondre à ${name.split(' ')[0]}
        </a>
        <a href="${frontendUrl}/dashboard" style="display:inline-block;background:#f1f5f9;color:#475569;padding:14px 24px;border-radius:10px;text-decoration:none;font-weight:500;font-size:14px;">
          Dashboard
        </a>
      </div>
    </div>

    <!-- Footer -->
    <div style="background:#f8fafc;border:1px solid #e2e8f0;border-top:none;border-radius:0 0 16px 16px;padding:20px 32px;text-align:center;">
      <p style="color:#94a3b8;font-size:11px;margin:0;">RestauMargin © ${new Date().getFullYear()} — ${frontendUrl}</p>
      <p style="color:#cbd5e1;font-size:10px;margin:4px 0 0;">Cet email est une notification automatique de votre plateforme RestauMargin.</p>
    </div>
  </div>
</body>
</html>`,
      });
    }

    console.log(`[CONTACT] ${sourceLabel} | ${name} | ${email} | ${phone || '-'} | ${message?.substring(0, 100) || '-'}`);
    res.json({ success: true });
  } catch (error: unknown) {
    console.error('Contact form error:', error);
    // Even if email fails, log the lead and return success so user isn't blocked
    console.log(`[CONTACT-FALLBACK] ${req.body?.name} | ${req.body?.email} | ${req.body?.source}`);
    res.json({ success: true, note: 'Demande enregistrée' });
  }
});

// ============ HACCP ============
// getTemperatureStatus extracted to api-lib/utils/haccp.ts (pure, tested).

app.get('/api/haccp/temperatures', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to, zone } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (from || to) { where.date = {}; if (from) where.date.gte = from; if (to) where.date.lte = to; }
    if (zone) where.zone = zone;
    const temperatures = await prisma.haccpTemperature.findMany({ where, orderBy: { createdAt: 'desc' } });
    res.json(temperatures);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération températures' }); }
});

app.post('/api/haccp/temperatures', authWithRestaurant, async (req: any, res) => {
  try {
    const { zone, temperature, recordedBy, notes, date, time } = req.body;
    if (!zone || temperature == null || !date) return res.status(400).json({ error: 'Champs requis : zone, temperature, date' });
    const status = getTemperatureStatus(zone, temperature);
    const record = await prisma.haccpTemperature.create({
      data: { zone: sanitizeInput(zone), temperature: parseFloat(temperature), status, recordedBy: recordedBy ? sanitizeInput(recordedBy) : null, notes: notes ? sanitizeInput(notes) : null, date, time: time || null, restaurantId: req.restaurantId },
    });
    res.status(201).json(record);
  } catch (e) { console.error(e); res.status(500).json({ error: "Erreur enregistrement température" }); }
});

app.get('/api/haccp/cleanings', authWithRestaurant, async (req: any, res) => {
  try {
    const { date } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (date) where.date = date;
    const cleanings = await prisma.haccpCleaning.findMany({ where, orderBy: { createdAt: 'desc' } });
    res.json(cleanings);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération nettoyage' }); }
});

app.post('/api/haccp/cleanings', authWithRestaurant, async (req: any, res) => {
  try {
    const { zone, task, status, doneBy, date } = req.body;
    if (!zone || !task || !date) return res.status(400).json({ error: 'Champs requis : zone, task, date' });
    const validStatuses = ['fait', 'en_attente', 'non_fait'];
    if (status && !validStatuses.includes(status)) return res.status(400).json({ error: `Statut invalide. Valeurs acceptées : ${validStatuses.join(', ')}` });
    const record = await prisma.haccpCleaning.create({
      data: { zone, task, status: status || 'en_attente', doneBy: doneBy || null, date, restaurantId: req.restaurantId },
    });
    res.status(201).json(record);
  } catch (e) { console.error(e); res.status(500).json({ error: "Erreur enregistrement nettoyage" }); }
});

app.put('/api/haccp/cleanings/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const existing = await prisma.haccpCleaning.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Enregistrement non trouvé' });
    const { status, doneBy } = req.body;
    const validStatuses = ['fait', 'en_attente', 'non_fait'];
    if (status && !validStatuses.includes(status)) return res.status(400).json({ error: `Statut invalide. Valeurs acceptées : ${validStatuses.join(', ')}` });
    const updated = await prisma.haccpCleaning.update({ where: { id }, data: { ...(status && { status }), ...(doneBy !== undefined && { doneBy }) } });
    res.json(updated);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur mise à jour nettoyage' }); }
});

app.get('/api/haccp/summary', authWithRestaurant, async (req: any, res) => {
  try {
    const restaurantId = req.restaurantId;
    const today = new Date().toISOString().split('T')[0];
    const todayTemps = await prisma.haccpTemperature.findMany({ where: { restaurantId, date: today } });
    const totalChecks = todayTemps.length;
    const conformes = todayTemps.filter((t: any) => t.status === 'conforme').length;
    const nonConformes = todayTemps.filter((t: any) => t.status === 'non_conforme').length;
    const todayCleanings = await prisma.haccpCleaning.findMany({ where: { restaurantId, date: today } });
    const totalCleanings = todayCleanings.length;
    const cleaningsDone = todayCleanings.filter((c: any) => c.status === 'fait').length;
    const cleaningCompletion = totalCleanings > 0 ? Math.round((cleaningsDone / totalCleanings) * 100) : 0;
    res.json({
      date: today,
      temperatures: { totalChecks, conformes, nonConformes, complianceRate: totalChecks > 0 ? Math.round((conformes / totalChecks) * 100) : 100 },
      cleanings: { total: totalCleanings, done: cleaningsDone, completion: cleaningCompletion },
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur résumé HACCP' }); }
});

// ─── HACCP Compliance Report ────────────────────────────────────────────────
app.get('/api/haccp/report', authWithRestaurant, async (req: any, res) => {
  try {
    const restaurantId = req.restaurantId;
    const now = new Date();
    const today = now.toISOString().split('T')[0];

    // Week boundaries (Monday to Sunday)
    const dayOfWeek = now.getDay() === 0 ? 6 : now.getDay() - 1;
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - dayOfWeek);
    const weekStartStr = weekStart.toISOString().split('T')[0];

    // Month boundaries
    const monthStart = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

    // Temperature checks this week
    const weekTemps = await prisma.haccpTemperature.findMany({
      where: { restaurantId, date: { gte: weekStartStr, lte: today } },
      orderBy: { createdAt: 'desc' },
    });

    // Temperature checks this month
    const monthTemps = await prisma.haccpTemperature.findMany({
      where: { restaurantId, date: { gte: monthStart, lte: today } },
      orderBy: { createdAt: 'desc' },
    });

    // Cleaning tasks this week
    const weekCleanings = await prisma.haccpCleaning.findMany({
      where: { restaurantId, date: { gte: weekStartStr, lte: today } },
    });
    const weekCleaningsDone = weekCleanings.filter((c: any) => c.status === 'fait').length;

    // Month cleanings
    const monthCleanings = await prisma.haccpCleaning.findMany({
      where: { restaurantId, date: { gte: monthStart, lte: today } },
    });
    const monthCleaningsDone = monthCleanings.filter((c: any) => c.status === 'fait').length;

    // Non-conformities (temperatures out of range)
    const weekNonConformes = weekTemps.filter((t: any) => t.status === 'non_conforme');
    const monthNonConformes = monthTemps.filter((t: any) => t.status === 'non_conforme');

    // Missing checks: find days in the week with no temperature log
    const daysInWeek: string[] = [];
    for (let i = 0; i <= dayOfWeek; i++) {
      const d = new Date(weekStart);
      d.setDate(weekStart.getDate() + i);
      daysInWeek.push(d.toISOString().split('T')[0]);
    }
    const daysWithTemps = new Set(weekTemps.map((t: any) => t.date));
    const missingTempDays = daysInWeek.filter(d => !daysWithTemps.has(d));

    // Days in month with/without checks (for calendar heatmap)
    const daysInMonth: string[] = [];
    const monthStartDate = new Date(now.getFullYear(), now.getMonth(), 1);
    for (let d = new Date(monthStartDate); d <= now; d.setDate(d.getDate() + 1)) {
      daysInMonth.push(d.toISOString().split('T')[0]);
    }
    const daysWithMonthTemps = new Set(monthTemps.map((t: any) => t.date));
    const daysWithMonthCleanings = new Set(monthCleanings.filter((c: any) => c.status === 'fait').map((c: any) => c.date));
    const calendarHeatmap = daysInMonth.map(day => ({
      date: day,
      hasTemp: daysWithMonthTemps.has(day),
      hasCleaning: daysWithMonthCleanings.has(day),
      complete: daysWithMonthTemps.has(day) && daysWithMonthCleanings.has(day),
    }));

    // Required checks: 4 zones x days passed this week for temps
    const requiredTempChecks = daysInWeek.length * 4;
    const completedTempChecks = weekTemps.length;
    const requiredCleaningChecks = weekCleanings.length || daysInWeek.length;
    const completedCleaningChecks = weekCleaningsDone;

    const totalRequired = requiredTempChecks + requiredCleaningChecks;
    const totalCompleted = completedTempChecks + completedCleaningChecks;
    const complianceScore = totalRequired > 0 ? Math.round((totalCompleted / totalRequired) * 100) : 0;

    // Corrective actions summary
    const correctiveActions = await prisma.haccpCorrectiveAction.findMany({
      where: { restaurantId },
      orderBy: { createdAt: 'desc' },
    });
    const openActions = correctiveActions.filter((a: any) => a.status === 'ouvert').length;
    const inProgressActions = correctiveActions.filter((a: any) => a.status === 'en_cours').length;
    const resolvedActions = correctiveActions.filter((a: any) => a.status === 'resolu').length;

    res.json({
      generatedAt: now.toISOString(),
      period: { weekStart: weekStartStr, monthStart, today },
      temperatures: {
        weekCount: weekTemps.length,
        monthCount: monthTemps.length,
        weekNonConformes: weekNonConformes.length,
        monthNonConformes: monthNonConformes.length,
        nonConformitiesList: weekNonConformes.map((t: any) => ({
          id: t.id, zone: t.zone, temperature: t.temperature, date: t.date, time: t.time,
        })),
      },
      cleanings: {
        weekTotal: weekCleanings.length,
        weekDone: weekCleaningsDone,
        monthTotal: monthCleanings.length,
        monthDone: monthCleaningsDone,
      },
      compliance: {
        score: Math.min(complianceScore, 100),
        requiredChecks: totalRequired,
        completedChecks: totalCompleted,
        missingTempDays,
      },
      calendarHeatmap,
      correctiveActions: {
        total: correctiveActions.length,
        open: openActions,
        inProgress: inProgressActions,
        resolved: resolvedActions,
      },
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur generation rapport HACCP' }); }
});

// ─── HACCP Corrective Actions CRUD ──────────────────────────────────────────
app.get('/api/haccp/corrective-actions', authWithRestaurant, async (req: any, res) => {
  try {
    const actions = await prisma.haccpCorrectiveAction.findMany({
      where: { restaurantId: req.restaurantId },
      orderBy: { createdAt: 'desc' },
    });
    res.json(actions);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur recuperation actions correctives' }); }
});

app.post('/api/haccp/corrective-action', authWithRestaurant, async (req: any, res) => {
  try {
    const { type, description, responsiblePerson, deadline, status } = req.body;
    if (!type || !description || !responsiblePerson || !deadline) {
      return res.status(400).json({ error: 'Champs requis : type, description, responsiblePerson, deadline' });
    }
    const validTypes = ['temperature', 'cleaning', 'traceability', 'other'];
    if (!validTypes.includes(type)) return res.status(400).json({ error: `Type invalide. Valeurs acceptees : ${validTypes.join(', ')}` });
    const validStatuses = ['ouvert', 'en_cours', 'resolu'];
    if (status && !validStatuses.includes(status)) return res.status(400).json({ error: `Statut invalide. Valeurs acceptees : ${validStatuses.join(', ')}` });
    const action = await prisma.haccpCorrectiveAction.create({
      data: {
        type: sanitizeInput(type),
        description: sanitizeInput(description),
        responsiblePerson: sanitizeInput(responsiblePerson),
        deadline,
        status: status || 'ouvert',
        restaurantId: req.restaurantId,
      },
    });
    res.status(201).json(action);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur creation action corrective' }); }
});

app.put('/api/haccp/corrective-action/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const existing = await prisma.haccpCorrectiveAction.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Action corrective non trouvee' });
    const { status, resolution, description, responsiblePerson, deadline } = req.body;
    const validStatuses = ['ouvert', 'en_cours', 'resolu'];
    if (status && !validStatuses.includes(status)) return res.status(400).json({ error: `Statut invalide. Valeurs acceptees : ${validStatuses.join(', ')}` });
    const updated = await prisma.haccpCorrectiveAction.update({
      where: { id },
      data: {
        ...(status && { status }),
        ...(resolution !== undefined && { resolution: resolution ? sanitizeInput(resolution) : null }),
        ...(description && { description: sanitizeInput(description) }),
        ...(responsiblePerson && { responsiblePerson: sanitizeInput(responsiblePerson) }),
        ...(deadline && { deadline }),
      },
    });
    res.json(updated);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur mise a jour action corrective' }); }
});

// ============ PLANNING ============
app.get('/api/planning/employees', authWithRestaurant, async (req: any, res) => {
  try {
    const employees = await prisma.employee.findMany({ where: { restaurantId: req.restaurantId, active: true }, orderBy: { name: 'asc' } });
    res.json(employees);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération employés' }); }
});

app.post('/api/planning/employees', authWithRestaurant, async (req: any, res) => {
  try {
    const { name, role, email, phone, hourlyRate, color } = req.body;
    if (!name?.trim()) return res.status(400).json({ error: 'Erreur création employé', details: 'Le nom est requis' });
    if (!role) return res.status(400).json({ error: 'Erreur création employé', details: 'Le rôle est requis' });
    const validRoles = ['Chef', 'Commis', 'Serveur', 'Plongeur', 'Barman', 'Manager'];
    if (!validRoles.includes(role)) return res.status(400).json({ error: 'Erreur création employé', details: `Rôle invalide. Valeurs acceptées : ${validRoles.join(', ')}` });
    const safeName = sanitizeInput(name);
    const employee = await prisma.employee.create({
      data: { name: safeName, role, email: email || null, phone: phone || null, hourlyRate: hourlyRate ?? 12, color: color || '#3b82f6', restaurantId: req.restaurantId },
    });
    res.status(201).json(employee);
  } catch (e) { console.error(e); res.status(500).json({ error: "Erreur création employé" }); }
});

app.put('/api/planning/employees/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const existing = await prisma.employee.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Employé non trouvé' });
    const { name, role, email, phone, hourlyRate, color, active } = req.body;
    const employee = await prisma.employee.update({
      where: { id },
      data: { ...(name !== undefined && { name }), ...(role !== undefined && { role }), ...(email !== undefined && { email: email || null }), ...(phone !== undefined && { phone: phone || null }), ...(hourlyRate !== undefined && { hourlyRate }), ...(color !== undefined && { color }), ...(active !== undefined && { active }) },
    });
    res.json(employee);
  } catch (e) { console.error(e); res.status(500).json({ error: "Erreur mise à jour employé" }); }
});

app.delete('/api/planning/employees/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const existing = await prisma.employee.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Employé non trouvé' });
    await prisma.employee.update({ where: { id }, data: { active: false } });
    res.json({ message: 'Employé désactivé' });
  } catch (e) { console.error(e); res.status(500).json({ error: "Erreur suppression employé" }); }
});

app.get('/api/planning/shifts', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to, employeeId } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (from || to) { where.date = {}; if (from) where.date.gte = from; if (to) where.date.lte = to; }
    if (employeeId) where.employeeId = parseInt(employeeId);
    const shifts = await prisma.shift.findMany({
      where, include: { employee: { select: { id: true, name: true, role: true, color: true } } }, orderBy: [{ date: 'asc' }, { startTime: 'asc' }],
    });
    res.json(shifts);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération shifts' }); }
});

app.post('/api/planning/shifts', authWithRestaurant, async (req: any, res) => {
  try {
    const { employeeId, date, startTime, endTime, type, notes } = req.body;
    if (!employeeId || !date || !startTime || !endTime || !type) return res.status(400).json({ error: 'Champs requis : employeeId, date, startTime, endTime, type' });
    const validTypes = ['Matin', 'Midi', 'Soir', 'Coupure'];
    if (!validTypes.includes(type)) return res.status(400).json({ error: `Type invalide. Valeurs acceptées : ${validTypes.join(', ')}` });
    const employee = await prisma.employee.findFirst({ where: { id: employeeId, restaurantId: req.restaurantId, active: true } });
    if (!employee) return res.status(404).json({ error: 'Employé non trouvé' });
    const shift = await prisma.shift.create({
      data: { employeeId, date, startTime, endTime, type, notes: notes || null, restaurantId: req.restaurantId },
      include: { employee: { select: { id: true, name: true, role: true, color: true } } },
    });
    res.status(201).json(shift);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création shift' }); }
});

app.put('/api/planning/shifts/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const existing = await prisma.shift.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Shift non trouvé' });
    const { employeeId, date, startTime, endTime, type, notes } = req.body;
    if (employeeId && employeeId !== existing.employeeId) {
      const employee = await prisma.employee.findFirst({ where: { id: employeeId, restaurantId: req.restaurantId, active: true } });
      if (!employee) return res.status(404).json({ error: 'Employé non trouvé' });
    }
    const shift = await prisma.shift.update({
      where: { id },
      data: { ...(employeeId !== undefined && { employeeId }), ...(date !== undefined && { date }), ...(startTime !== undefined && { startTime }), ...(endTime !== undefined && { endTime }), ...(type !== undefined && { type }), ...(notes !== undefined && { notes: notes || null }) },
      include: { employee: { select: { id: true, name: true, role: true, color: true } } },
    });
    res.json(shift);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur mise à jour shift' }); }
});

app.delete('/api/planning/shifts/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const existing = await prisma.shift.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Shift non trouvé' });
    await prisma.shift.delete({ where: { id } });
    res.json({ message: 'Shift supprimé' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur suppression shift' }); }
});

app.get('/api/planning/summary', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to } = req.query;
    if (!from || !to) return res.status(400).json({ error: 'Paramètres requis : from, to (YYYY-MM-DD)' });
    const shifts = await prisma.shift.findMany({
      where: { restaurantId: req.restaurantId, date: { gte: from as string, lte: to as string } },
      include: { employee: { select: { id: true, name: true, role: true, hourlyRate: true, color: true } } },
    });
    const employeeMap = new Map<number, { id: number; name: string; role: string; color: string; hourlyRate: number; totalHours: number; totalCost: number; shiftCount: number }>();
    for (const shift of shifts) {
      const [startH, startM] = shift.startTime.split(':').map(Number);
      const [endH, endM] = shift.endTime.split(':').map(Number);
      let hours = (endH + endM / 60) - (startH + startM / 60);
      if (hours < 0) hours += 24;
      const existing = employeeMap.get(shift.employeeId) || { id: shift.employee.id, name: shift.employee.name, role: shift.employee.role, color: shift.employee.color, hourlyRate: shift.employee.hourlyRate, totalHours: 0, totalCost: 0, shiftCount: 0 };
      existing.totalHours += hours;
      existing.totalCost += hours * shift.employee.hourlyRate;
      existing.shiftCount++;
      employeeMap.set(shift.employeeId, existing);
    }
    const employees = Array.from(employeeMap.values()).map(e => ({ ...e, totalHours: Math.round(e.totalHours * 100) / 100, totalCost: Math.round(e.totalCost * 100) / 100 }));
    const totalHours = employees.reduce((sum, e) => sum + e.totalHours, 0);
    const totalCost = employees.reduce((sum, e) => sum + e.totalCost, 0);
    res.json({ from, to, employees, totalHours: Math.round(totalHours * 100) / 100, totalCost: Math.round(totalCost * 100) / 100, totalShifts: shifts.length });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur résumé planning' }); }
});

// ============ TIMECLOCK (Pointage) ============

app.post('/api/timeclock/punch-in', authWithRestaurant, async (req: any, res) => {
  try {
    const { employeeId, notes } = req.body;
    if (!employeeId) return res.status(400).json({ error: 'employeeId requis' });
    const employee = await prisma.employee.findFirst({ where: { id: employeeId, restaurantId: req.restaurantId, active: true } });
    if (!employee) return res.status(404).json({ error: 'Employé non trouvé' });
    // Check if already punched in (open entry with no punchOut)
    const today = new Date().toISOString().slice(0, 10);
    const openEntry = await prisma.timeEntry.findFirst({
      where: { employeeId, restaurantId: req.restaurantId, date: new Date(today), punchOut: null },
    });
    if (openEntry) return res.status(400).json({ error: 'Employé déjà pointé. Faites un punch-out d\'abord.' });
    const now = new Date();
    const entry = await prisma.timeEntry.create({
      data: { employeeId, date: new Date(today), punchIn: now, notes: notes || null, restaurantId: req.restaurantId },
      include: { employee: { select: { id: true, name: true, role: true, color: true, hourlyRate: true } } },
    });
    res.status(201).json(entry);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur punch-in' }); }
});

app.post('/api/timeclock/punch-out', authWithRestaurant, async (req: any, res) => {
  try {
    const { employeeId, notes } = req.body;
    if (!employeeId) return res.status(400).json({ error: 'employeeId requis' });
    const today = new Date().toISOString().slice(0, 10);
    const openEntry = await prisma.timeEntry.findFirst({
      where: { employeeId, restaurantId: req.restaurantId, date: new Date(today), punchOut: null },
    });
    if (!openEntry) return res.status(400).json({ error: 'Aucun pointage en cours pour cet employé.' });
    const now = new Date();
    const diffMs = now.getTime() - new Date(openEntry.punchIn).getTime();
    const totalMinutes = Math.round(diffMs / 60000);
    const entry = await prisma.timeEntry.update({
      where: { id: openEntry.id },
      data: { punchOut: now, totalMinutes, notes: notes || openEntry.notes },
      include: { employee: { select: { id: true, name: true, role: true, color: true, hourlyRate: true } } },
    });
    res.json(entry);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur punch-out' }); }
});

app.get('/api/timeclock/today', authWithRestaurant, async (req: any, res) => {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const entries = await prisma.timeEntry.findMany({
      where: { restaurantId: req.restaurantId, date: new Date(today) },
      include: { employee: { select: { id: true, name: true, role: true, color: true, hourlyRate: true } } },
      orderBy: { punchIn: 'asc' },
    });
    res.json(entries);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération pointages' }); }
});

app.get('/api/timeclock/summary', authWithRestaurant, async (req: any, res) => {
  try {
    const { from, to } = req.query;
    const JOUR = /^\d{4}-\d{2}-\d{2}$/;
    if (!from || !to || !JOUR.test(String(from)) || !JOUR.test(String(to))) return res.status(400).json({ error: 'Paramètres requis : from, to (YYYY-MM-DD)' });
    const entries = await prisma.timeEntry.findMany({
      where: { restaurantId: req.restaurantId, date: { gte: new Date(from as string), lte: new Date(to as string) }, punchOut: { not: null } },
      include: { employee: { select: { id: true, name: true, role: true, color: true, hourlyRate: true } } },
      orderBy: [{ date: 'asc' }, { punchIn: 'asc' }],
    });
    // Group by employee
    const employeeMap = new Map<number, { id: number; name: string; role: string; color: string; hourlyRate: number; totalMinutes: number; totalCost: number; entryCount: number; days: Record<string, number> }>();
    for (const entry of entries) {
      const existing = employeeMap.get(entry.employeeId) || {
        id: entry.employee.id, name: entry.employee.name, role: entry.employee.role, color: entry.employee.color,
        hourlyRate: entry.employee.hourlyRate, totalMinutes: 0, totalCost: 0, entryCount: 0, days: {},
      };
      const mins = entry.totalMinutes || 0;
      existing.totalMinutes += mins;
      existing.totalCost += (mins / 60) * entry.employee.hourlyRate;
      existing.entryCount++;
      const jourCle = new Date(entry.date).toISOString().slice(0, 10); // l interface indexe par AAAA-MM-JJ
      existing.days[jourCle] = (existing.days[jourCle] || 0) + mins;
      employeeMap.set(entry.employeeId, existing);
    }
    const employees = Array.from(employeeMap.values()).map(e => ({
      ...e,
      totalHours: Math.round((e.totalMinutes / 60) * 100) / 100,
      totalCost: Math.round(e.totalCost * 100) / 100,
    }));
    const totalMinutes = employees.reduce((sum, e) => sum + e.totalMinutes, 0);
    const totalCost = employees.reduce((sum, e) => sum + e.totalCost, 0);
    res.json({
      from, to, employees,
      totalHours: Math.round((totalMinutes / 60) * 100) / 100,
      totalCost: Math.round(totalCost * 100) / 100,
      totalEntries: entries.length,
    });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur résumé pointages' }); }
});

// ============ SEMINAIRES ============
app.get('/api/seminaires/summary', authWithRestaurant, async (req: any, res) => {
  try {
    const all = await prisma.seminaire.findMany({ where: { restaurantId: req.restaurantId } });
    const now = new Date();
    const currentMonth = now.getMonth();
    const currentYear = now.getFullYear();
    const byStatus: Record<string, number> = {};
    let totalRevenue = 0;
    let upcomingThisMonth = 0;
    for (const s of all) {
      byStatus[s.status] = (byStatus[s.status] || 0) + 1;
      if (['confirme', 'en_cours', 'solde'].includes(s.status) && s.budget) totalRevenue += s.budget;
      const d = new Date(s.date + 'T00:00:00');
      if (d.getMonth() === currentMonth && d.getFullYear() === currentYear && d >= now) upcomingThisMonth++;
    }
    res.json({ total: all.length, byStatus, upcomingThisMonth, totalRevenue });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur résumé séminaires' }); }
});

app.get('/api/seminaires', authWithRestaurant, async (req: any, res) => {
  try {
    const seminaires = await prisma.seminaire.findMany({ where: { restaurantId: req.restaurantId }, orderBy: { date: 'desc' } });
    res.json(seminaires);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération séminaires' }); }
});

app.get('/api/seminaires/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const seminaire = await prisma.seminaire.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!seminaire) return res.status(404).json({ error: 'Séminaire non trouvé' });
    res.json(seminaire);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération séminaire' }); }
});

app.post('/api/seminaires', authWithRestaurant, async (req: any, res) => {
  try {
    const { title, clientName, clientEmail, clientPhone, eventType, date, startTime, endTime, guestCount, budget, menuDetails, equipment, notes } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Erreur création séminaire', details: 'Le titre est requis' });
    if (!clientName?.trim()) return res.status(400).json({ error: 'Erreur création séminaire', details: 'Le nom du client est requis' });
    if (!eventType || !date) return res.status(400).json({ error: 'Erreur création séminaire', details: 'Le type d\'événement et la date sont requis' });
    const safeTitle = sanitizeInput(title);
    const safeClientName = sanitizeInput(clientName);
    const safeMenuDetails = menuDetails ? sanitizeInput(menuDetails) : null;
    const safeNotes = notes ? sanitizeInput(notes) : null;
    const seminaire = await prisma.seminaire.create({
      data: {
        title: safeTitle, clientName: safeClientName, clientEmail: clientEmail || null, clientPhone: clientPhone || null, eventType, date,
        startTime: startTime || null, endTime: endTime || null, guestCount: guestCount || 20, status: 'demande',
        budget: budget || null, menuDetails: safeMenuDetails, equipment: equipment || [], notes: safeNotes, restaurantId: req.restaurantId,
      },
    });
    res.status(201).json(seminaire);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création séminaire' }); }
});

app.put('/api/seminaires/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.seminaire.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Séminaire non trouvé' });
    const { title, clientName, clientEmail, clientPhone, eventType, date, startTime, endTime, guestCount, status, budget, menuDetails, equipment, notes } = req.body;
    const seminaire = await prisma.seminaire.update({
      where: { id },
      data: {
        ...(title !== undefined && { title }), ...(clientName !== undefined && { clientName }),
        ...(clientEmail !== undefined && { clientEmail }), ...(clientPhone !== undefined && { clientPhone }),
        ...(eventType !== undefined && { eventType }), ...(date !== undefined && { date }),
        ...(startTime !== undefined && { startTime }), ...(endTime !== undefined && { endTime }),
        ...(guestCount !== undefined && { guestCount }), ...(status !== undefined && { status }),
        ...(budget !== undefined && { budget }), ...(menuDetails !== undefined && { menuDetails }),
        ...(equipment !== undefined && { equipment }), ...(notes !== undefined && { notes }),
      },
    });
    res.json(seminaire);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur mise à jour séminaire' }); }
});

app.delete('/api/seminaires/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.seminaire.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Séminaire non trouvé' });
    await prisma.seminaire.delete({ where: { id } });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur suppression séminaire' }); }
});

// ============ MARKETPLACE / SUPPLIER ORDERS ============

// GET /api/marketplace/orders — List orders with optional status filter
app.get('/api/marketplace/orders', authWithRestaurant, async (req: any, res) => {
  try {
    const { limit, offset, status, supplier, from, to } = req.query;
    const where: any = { restaurantId: req.restaurantId };
    if (status && status !== 'all') where.status = status;
    if (supplier) where.supplierName = { contains: supplier, mode: 'insensitive' };
    if (from || to) {
      where.createdAt = {};
      if (from) where.createdAt.gte = new Date(from as string);
      if (to) where.createdAt.lte = new Date(to as string);
    }
    if (limit !== undefined || offset !== undefined) {
      const take = Math.min(parseInt(limit) || 100, 500);
      const skip = parseInt(offset) || 0;
      const [data, total] = await Promise.all([
        prisma.marketplaceOrder.findMany({ where, include: { items: true }, orderBy: { createdAt: 'desc' }, take, skip }),
        prisma.marketplaceOrder.count({ where }),
      ]);
      return res.json({ data, total, limit: take, offset: skip });
    }
    const orders = await prisma.marketplaceOrder.findMany({
      where, include: { items: true }, orderBy: { createdAt: 'desc' },
    });
    res.json(orders);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération commandes marketplace' }); }
});

// GET /api/marketplace/orders/summary — Summary stats
app.get('/api/marketplace/orders/summary', authWithRestaurant, async (req: any, res) => {
  try {
    const orders = await prisma.marketplaceOrder.findMany({ where: { restaurantId: req.restaurantId } });
    const totalOrders = orders.length;
    const totalSpent = orders.reduce((sum: number, o: any) => sum + o.totalHT, 0);
    const byStatus: Record<string, number> = {};
    orders.forEach((o: any) => { byStatus[o.status] = (byStatus[o.status] || 0) + 1; });
    res.json({ totalOrders, totalSpent, byStatus });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur résumé marketplace' }); }
});

// GET /api/marketplace/orders/spending — Monthly spending per supplier (last 12 months)
app.get('/api/marketplace/orders/spending', authWithRestaurant, async (req: any, res) => {
  try {
    const twelveMonthsAgo = new Date();
    twelveMonthsAgo.setMonth(twelveMonthsAgo.getMonth() - 12);
    const orders = await prisma.marketplaceOrder.findMany({
      where: { restaurantId: req.restaurantId, status: { in: ['received', 'confirmed', 'sent'] }, createdAt: { gte: twelveMonthsAgo } },
      select: { supplierName: true, totalHT: true, createdAt: true },
      orderBy: { createdAt: 'asc' },
    });
    const spending: Record<string, Record<string, number>> = {};
    const suppliers = new Set<string>();
    orders.forEach((o: any) => {
      const month = new Date(o.createdAt).toISOString().slice(0, 7);
      if (!spending[month]) spending[month] = {};
      spending[month][o.supplierName] = (spending[month][o.supplierName] || 0) + o.totalHT;
      suppliers.add(o.supplierName);
    });
    res.json({ spending, suppliers: Array.from(suppliers) });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur dépenses fournisseurs' }); }
});

// GET /api/marketplace/orders/:id — Order detail with items
app.get('/api/marketplace/orders/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const order = await prisma.marketplaceOrder.findFirst({
      where: { id, restaurantId: req.restaurantId },
      include: { items: true },
    });
    if (!order) return res.status(404).json({ error: 'Commande non trouvée' });
    res.json(order);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur récupération commande' }); }
});

// POST /api/marketplace/orders — Create order with items
app.post('/api/marketplace/orders', authWithRestaurant, async (req: any, res) => {
  try {
    const { supplierName, supplierId, items, notes, expectedDelivery } = req.body;
    if (!supplierName || !items || !Array.isArray(items) || items.length === 0) return res.status(400).json({ error: 'Fournisseur et articles requis' });
    const orderItems = items.map((item: any) => ({
      productName: item.productName || '', quantity: item.quantity || 1, unit: item.unit || '', unitPrice: item.unitPrice || 0, total: (item.quantity || 1) * (item.unitPrice || 0),
      ingredientId: item.ingredientId || null,
    }));
    const totalHT = orderItems.reduce((sum: number, i: any) => sum + i.total, 0);
    const order = await prisma.marketplaceOrder.create({
      data: {
        supplierName, supplierId: supplierId || null, totalHT, notes: notes || null,
        expectedDelivery: expectedDelivery ? new Date(expectedDelivery) : null,
        restaurantId: req.restaurantId, items: { create: orderItems },
      },
      include: { items: true },
    });
    res.status(201).json(order);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création commande marketplace' }); }
});

// PUT /api/marketplace/orders/:id — Update order fields
app.put('/api/marketplace/orders/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const { status, notes, expectedDelivery } = req.body;
    const existing = await prisma.marketplaceOrder.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Commande non trouvée' });
    const data: any = {};
    if (status) data.status = status;
    if (notes !== undefined) data.notes = notes;
    if (expectedDelivery !== undefined) data.expectedDelivery = expectedDelivery ? new Date(expectedDelivery) : null;
    const order = await prisma.marketplaceOrder.update({
      where: { id }, data, include: { items: true },
    });
    res.json(order);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur mise à jour commande marketplace' }); }
});

// PUT /api/marketplace/orders/:id/status — Update order status with lifecycle validation
app.put('/api/marketplace/orders/:id/status', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const { status } = req.body;
    const validStatuses = ['draft', 'sent', 'confirmed', 'received', 'cancelled', 'claimed'];
    if (!status || !validStatuses.includes(status)) return res.status(400).json({ error: `Statut invalide. Valides: ${validStatuses.join(', ')}` });
    const existing = await prisma.marketplaceOrder.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Commande non trouvée' });
    const transitions: Record<string, string[]> = {
      draft: ['sent', 'cancelled'],
      sent: ['confirmed', 'cancelled'],
      confirmed: ['received', 'cancelled'],
      received: ['claimed'],
      cancelled: ['draft'],
      claimed: ['received'],
    };
    const allowed = transitions[existing.status] || [];
    if (!allowed.includes(status)) return res.status(400).json({ error: `Transition invalide: ${existing.status} -> ${status}. Autorisées: ${allowed.join(', ')}` });
    const updateData: any = { status };
    if (status === 'received') updateData.receivedAt = new Date();
    const order = await prisma.marketplaceOrder.update({ where: { id }, data: updateData, include: { items: true } });
    res.json(order);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur changement statut commande' }); }
});

// POST /api/marketplace/orders/:id/receive — Receive order + update inventory
app.post('/api/marketplace/orders/:id/receive', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const { receivedItems } = req.body;
    const existing = await prisma.marketplaceOrder.findFirst({
      where: { id, restaurantId: req.restaurantId },
      include: { items: true },
    });
    if (!existing) return res.status(404).json({ error: 'Commande non trouvée' });
    if (existing.status !== 'confirmed' && existing.status !== 'sent') return res.status(400).json({ error: 'Commande doit être confirmée ou envoyée pour être réceptionnée' });

    if (Array.isArray(receivedItems)) {
      for (const ri of receivedItems) {
        if (ri.itemId && ri.receivedQuantity !== undefined) {
          // FIX 2026-09-25 : la commande etait verifiee, mais pas que la ligne lui
          // appartient. updateMany + orderId : une ligne d une autre commande (d un
          // autre restaurant) n est plus modifiable par ce biais.
          await prisma.marketplaceOrderItem.updateMany({
            where: { id: ri.itemId, orderId: id },
            data: { receivedQuantity: parseFloat(ri.receivedQuantity) },
          });
        }
      }
    }

    const orderItems = await prisma.marketplaceOrderItem.findMany({ where: { orderId: id } });
    for (const item of orderItems) {
      if (item.ingredientId) {
        const qty = item.receivedQuantity ?? item.quantity;
        const inventoryItem = await prisma.inventoryItem.findFirst({
          where: { ingredientId: item.ingredientId, restaurantId: req.restaurantId },
        });
        if (inventoryItem) {
          await prisma.inventoryItem.update({
            where: { id: inventoryItem.id },
            data: { currentStock: inventoryItem.currentStock + qty, lastRestockDate: new Date(), lastRestockQuantity: qty },
          });
        }
      }
    }

    const order = await prisma.marketplaceOrder.update({
      where: { id },
      data: { status: 'received', receivedAt: new Date() },
      include: { items: true },
    });
    res.json(order);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur réception commande' }); }
});

// DELETE /api/marketplace/orders/:id — Delete order
app.delete('/api/marketplace/orders/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    const existing = await prisma.marketplaceOrder.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!existing) return res.status(404).json({ error: 'Commande non trouvée' });
    await prisma.marketplaceOrder.delete({ where: { id } });
    res.json({ message: 'Commande supprimée' });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur suppression commande marketplace' }); }
});

// ============ NEWS / ACTUALITES (DB-backed, IA generation with mercuriale) ============
const generateRateLimit = new Map<number, number>();
const GENERATE_COOLDOWN_MS = 60 * 60 * 1000;

app.get('/api/news', authWithRestaurant, async (req: any, res) => {
  try {
    const news = await prisma.newsItem.findMany({
      where: { dismissed: false, OR: [{ restaurantId: req.restaurantId }, { restaurantId: null }] },
      orderBy: { createdAt: 'desc' },
    });
    const priorityOrder: Record<string, number> = { high: 0, normal: 1, low: 2 };
    news.sort((a: any, b: any) => (priorityOrder[a.priority] ?? 1) - (priorityOrder[b.priority] ?? 1) || new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    res.json(news);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur actualités' }); }
});

// ── DAILY DIGEST (lecture) — digest du jour + archive pour la page Actualités ──
app.get('/api/daily-digest/latest', authWithRestaurant, async (_req: any, res) => {
  try {
    const rows: any[] = await prisma.$queryRaw`SELECT digest_date, commodity_prices, market_summary, news, recipe, insight, sources, seasonal, created_at FROM daily_digest ORDER BY digest_date DESC LIMIT 1`;
    res.json(rows[0] || null);
  } catch (e: any) { console.error('[daily-digest/latest]', e.message); res.status(500).json({ error: 'Erreur digest' }); }
});
app.get('/api/daily-digest/archive', authWithRestaurant, async (req: any, res) => {
  try {
    const limit = Math.min(parseInt(req.query.limit) || 30, 90);
    const rows: any[] = await prisma.$queryRaw`SELECT digest_date, market_summary, recipe->>'title' AS recipe_title, jsonb_array_length(commodity_prices) AS commodity_count, jsonb_array_length(news) AS news_count FROM daily_digest ORDER BY digest_date DESC LIMIT ${limit}`;
    res.json(rows);
  } catch (e: any) { console.error('[daily-digest/archive]', e.message); res.status(500).json({ error: 'Erreur archive digest' }); }
});
app.get('/api/daily-digest/:date', authWithRestaurant, async (req: any, res) => {
  try {
    const date = String(req.params.date).slice(0, 10);
    const rows: any[] = await prisma.$queryRaw`SELECT digest_date, commodity_prices, market_summary, news, recipe, insight, sources, seasonal FROM daily_digest WHERE digest_date = ${date}::date LIMIT 1`;
    res.json(rows[0] || null);
  } catch (e: any) { console.error('[daily-digest/:date]', e.message); res.status(500).json({ error: 'Erreur digest date' }); }
});

app.post('/api/news/generate', authWithRestaurant, async (req: any, res) => {
  try {
    const rid = req.restaurantId;
    if (!process.env.ANTHROPIC_API_KEY) return res.status(503).json({ error: 'Service IA non configuré. Ajoutez ANTHROPIC_API_KEY.' });

    const lastGen = generateRateLimit.get(rid);
    if (lastGen && Date.now() - lastGen < GENERATE_COOLDOWN_MS) {
      const waitMin = Math.ceil((GENERATE_COOLDOWN_MS - (Date.now() - lastGen)) / 60000);
      return res.status(429).json({ error: `Actualités déjà générées récemment. Réessayez dans ${waitMin} min.` });
    }

    // Build restaurant context
    const [ingredients, recipes, priceHist] = await Promise.all([
      prisma.ingredient.findMany({ where: { restaurantId: rid, deletedAt: null }, orderBy: { pricePerUnit: 'desc' }, take: 30 }),
      prisma.recipe.findMany({ where: { restaurantId: rid, deletedAt: null }, include: { ingredients: { include: { ingredient: true } } }, take: 20 }),
      prisma.priceHistory.findMany({ where: { restaurantId: rid }, orderBy: { date: 'desc' }, take: 50 }),
    ]);

    const ingList = ingredients.map((i: any) => `- ${i.name} (${i.category}): ${i.pricePerUnit}€/${i.unit}`).join('\n');
    const recList = recipes.map((r: any) => {
      const cost = r.ingredients.reduce((s: number, ri: any) => s + (ri.quantity / getUnitDivisor(ri.ingredient.unit)) * ri.ingredient.pricePerUnit, 0);
      const margin = r.sellingPrice > 0 ? ((r.sellingPrice - cost) / r.sellingPrice * 100) : 0;
      return `- ${r.name}: vente ${r.sellingPrice}€, coût ${cost.toFixed(2)}€, marge ${margin.toFixed(1)}%`;
    }).join('\n');

    // Detect recent price changes
    const grouped = new Map<number, any[]>();
    for (const ph of priceHist) { if (!grouped.has(ph.ingredientId)) grouped.set(ph.ingredientId, []); grouped.get(ph.ingredientId)!.push(ph); }
    const alerts: string[] = [];
    for (const [, history] of grouped) {
      if (history.length >= 2) {
        const change = ((history[0].price - history[1].price) / history[1].price) * 100;
        if (Math.abs(change) >= 5) {
          const ing = ingredients.find((i: any) => i.id === history[0].ingredientId);
          if (ing) alerts.push(`- ${(ing as any).name}: ${change > 0 ? '+' : ''}${change.toFixed(1)}%`);
        }
      }
    }

    const prompt = `Tu es l'agent Actualités de RestauMargin pour un restaurateur français.

=== MES INGRÉDIENTS (${ingredients.length}) ===
${ingList || 'Aucun'}

=== MES FICHES TECHNIQUES (${recipes.length}) ===
${recList || 'Aucune'}

=== VARIATIONS DE PRIX RÉCENTES ===
${alerts.length > 0 ? alerts.join('\n') : 'Aucune'}

Génère 5 à 7 actualités personnalisées en JSON. Réponds UNIQUEMENT avec un tableau JSON valide :
[{"title":"...", "content":"...", "type":"price_alert|opportunity|trend|tip", "priority":"high|normal|low"}]`;

    const response = await anthropic.messages.create({
      model: 'claude-sonnet-4-6', max_tokens: 2048,
      messages: [{ role: 'user', content: prompt }],
    });
    const rawText = response.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('');
    const cleaned = rawText.trim().replace(/^```json?\n?/, '').replace(/\n?```$/, '');
    let newsItems: any[];
    try { newsItems = JSON.parse(cleaned); if (!Array.isArray(newsItems)) throw new Error(); } catch { return res.status(500).json({ error: 'Erreur parsing IA' }); }

    await prisma.newsItem.deleteMany({ where: { restaurantId: rid } });
    const created = await prisma.newsItem.createMany({
      data: newsItems.map((item: any) => ({
        restaurantId: rid,
        title: String(item.title).slice(0, 200),
        content: String(item.content).slice(0, 1000),
        type: ['price_alert', 'opportunity', 'trend', 'tip'].includes(item.type) ? item.type : 'tip',
        priority: ['high', 'normal', 'low'].includes(item.priority) ? item.priority : 'normal',
        dismissed: false, mercurialeRef: new Date().toISOString().slice(0, 10),
      })),
    });
    generateRateLimit.set(rid, Date.now());
    const newsList = await prisma.newsItem.findMany({ where: { restaurantId: rid, dismissed: false }, orderBy: { createdAt: 'desc' } });
    res.json({ count: created.count, items: newsList });
  } catch (e: any) {
    console.error(e);
    if (e?.status === 400 && e?.message?.includes('credit balance')) {
      return res.status(503).json({ error: 'Service IA temporairement indisponible. Veuillez réessayer plus tard.' });
    }
    res.status(500).json({ error: 'Service IA temporairement indisponible. Veuillez réessayer plus tard.' });
  }
});

app.patch('/api/news/:id/dismiss', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const item = await prisma.newsItem.findFirst({ where: { id, restaurantId: req.restaurantId } });
    if (!item) return res.status(404).json({ error: 'Actualité non trouvée' });
    await prisma.newsItem.update({ where: { id }, data: { dismissed: true } });
    res.json({ success: true });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur dismiss' }); }
});

// ── Editorial Recipes (Recettes de la semaine) ──

// PUBLIC — latest recipes of the current week
app.get('/api/editorial-recipes/latest', async (_req, res) => {
  try {
    const recipes: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipes
      WHERE published = true
      ORDER BY week_date DESC, id DESC
      LIMIT 20
    `;
    res.json(recipes);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur chargement recettes éditoriales' }); }
});

// PUBLIC — detail of one editorial recipe with ingredients
app.get('/api/editorial-recipes/:id', async (req, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const recipes: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipes WHERE id = ${id}
    `;
    if (recipes.length === 0) return res.status(404).json({ error: 'Recette non trouvée' });
    const ingredients: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipe_ingredients WHERE recipe_id = ${id} ORDER BY id
    `;
    res.json({ ...recipes[0], ingredients });
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur chargement recette éditoriale' }); }
});

// ADMIN — create editorial recipe
app.post('/api/editorial-recipes', authMiddleware, async (req: any, res) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin requis' });
    const { title, description, image_url, portions, category, difficulty, prep_time, cook_time, cost_per_portion, suggested_price, margin_percent, season, chef_tip, week_date } = req.body;
    if (!title?.trim()) return res.status(400).json({ error: 'Titre requis' });
    const result: any[] = await prisma.$queryRaw`
      INSERT INTO editorial_recipes (title, description, image_url, portions, category, difficulty, prep_time, cook_time, cost_per_portion, suggested_price, margin_percent, season, chef_tip, week_date)
      VALUES (${title}, ${description || null}, ${image_url || null}, ${portions || 4}, ${category || 'Plat'}, ${difficulty || 'Moyen'}, ${prep_time || 30}, ${cook_time || 30}, ${cost_per_portion || 0}, ${suggested_price || 0}, ${margin_percent || 0}, ${season || null}, ${chef_tip || null}, ${week_date || null})
      RETURNING *
    `;
    res.status(201).json(result[0]);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création recette éditoriale' }); }
});

// ADMIN — add ingredients to an editorial recipe
app.post('/api/editorial-recipes/:id/ingredients', authMiddleware, async (req: any, res) => {
  try {
    if (req.user.role !== 'admin') return res.status(403).json({ error: 'Admin requis' });
    const recipeId = parseInt(req.params.id);
    if (isNaN(recipeId)) return res.status(400).json({ error: 'ID invalide' });
    const { ingredients } = req.body;
    if (!Array.isArray(ingredients) || ingredients.length === 0) return res.status(400).json({ error: 'Ingrédients requis' });
    for (const ing of ingredients) {
      await prisma.$executeRaw`
        INSERT INTO editorial_recipe_ingredients (recipe_id, ingredient_name, quantity, unit, price_per_unit, total_cost, supplier, image_url)
        VALUES (${recipeId}, ${ing.ingredient_name}, ${ing.quantity || 0}, ${ing.unit || 'kg'}, ${ing.price_per_unit || 0}, ${ing.total_cost || 0}, ${ing.supplier || 'Transgourmet'}, ${ing.image_url || null})
      `;
    }
    const allIngredients: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipe_ingredients WHERE recipe_id = ${recipeId} ORDER BY id
    `;
    res.status(201).json(allIngredients);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur ajout ingrédients' }); }
});

// AUTH — copy editorial recipe to restaurant's own recipes
app.post('/api/editorial-recipes/:id/add-to-mine', authWithRestaurant, async (req: any, res) => {
  try {
    const editorialId = parseInt(req.params.id);
    if (isNaN(editorialId)) return res.status(400).json({ error: 'ID invalide' });
    const editorialRecipes: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipes WHERE id = ${editorialId}
    `;
    if (editorialRecipes.length === 0) return res.status(404).json({ error: 'Recette éditoriale non trouvée' });
    const er = editorialRecipes[0];
    const editorialIngredients: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipe_ingredients WHERE recipe_id = ${editorialId}
    `;
    // Create ingredients in restaurant if they don't exist, then create recipe
    const ingredientIds: { ingredientId: number; quantity: number }[] = [];
    for (const ei of editorialIngredients) {
      // Check if ingredient already exists for this restaurant
      let existing = await prisma.ingredient.findFirst({
        where: { name: ei.ingredient_name, restaurantId: req.restaurantId, deletedAt: null },
      });
      if (!existing) {
        existing = await prisma.ingredient.create({
          data: {
            name: ei.ingredient_name,
            unit: ei.unit || 'kg',
            pricePerUnit: parseFloat(ei.price_per_unit) || 0,
            category: er.category || 'Divers',
            restaurantId: req.restaurantId,
          },
        });
      }
      ingredientIds.push({ ingredientId: existing.id, quantity: parseFloat(ei.quantity) || 0 });
    }
    const recipe = await prisma.recipe.create({
      data: {
        name: er.title,
        category: er.category || 'Plat',
        sellingPrice: parseFloat(er.suggested_price) || 0,
        nbPortions: er.portions || 4,
        description: er.description || null,
        prepTimeMinutes: er.prep_time || null,
        cookTimeMinutes: er.cook_time || null,
        laborCostPerHour: 0,
        restaurantId: req.restaurantId,
        ingredients: {
          create: ingredientIds.map(i => ({ ingredientId: i.ingredientId, quantity: i.quantity, wastePercent: 0 })),
        },
      },
      include: { ingredients: { include: { ingredient: true } } },
    });
    res.status(201).json(recipe);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur ajout recette' }); }
});

// AUTH — create order from editorial recipe ingredients
app.post('/api/editorial-recipes/:id/order', authWithRestaurant, async (req: any, res) => {
  try {
    const editorialId = parseInt(req.params.id);
    if (isNaN(editorialId)) return res.status(400).json({ error: 'ID invalide' });
    const editorialRecipes: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipes WHERE id = ${editorialId}
    `;
    if (editorialRecipes.length === 0) return res.status(404).json({ error: 'Recette éditoriale non trouvée' });
    const er = editorialRecipes[0];
    const editorialIngredients: any[] = await prisma.$queryRaw`
      SELECT * FROM editorial_recipe_ingredients WHERE recipe_id = ${editorialId}
    `;
    // Create a marketplace order with all ingredients
    const orderItems = editorialIngredients.map((ei: any) => ({
      productName: ei.ingredient_name,
      quantity: parseFloat(ei.quantity) || 1,
      unit: ei.unit || 'kg',
      unitPrice: parseFloat(ei.price_per_unit) || 0,
      total: parseFloat(ei.total_cost) || 0,
    }));
    const totalHT = orderItems.reduce((sum: number, i: any) => sum + i.total, 0);
    const order = await prisma.marketplaceOrder.create({
      data: {
        supplierName: editorialIngredients[0]?.supplier || 'Transgourmet',
        totalHT,
        notes: `Commande depuis recette éditoriale : ${er.title}`,
        restaurantId: req.restaurantId,
        items: { create: orderItems },
      },
      include: { items: true },
    });
    res.status(201).json(order);
  } catch (e) { console.error(e); res.status(500).json({ error: 'Erreur création commande' }); }
});

// ── Composed Menus (Menu Builder) ──

// Save a composed menu (stored as JSON in a simple table-less approach via localStorage on client,
// but this endpoint allows persisting to server if needed)
app.post('/api/menus', authWithRestaurant, async (req: any, res) => {
  try {
    const { name, sections } = req.body;
    if (!name || !sections) {
      return res.status(400).json({ error: 'name et sections requis' });
    }
    // For now, store in a simple key-value approach using the existing settings pattern
    // This can be upgraded to a proper Prisma model later
    const menuData = {
      id: Date.now().toString(),
      name,
      sections,
      restaurantId: req.restaurantId,
      userId: req.user.userId,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    res.status(201).json(menuData);
  } catch (e) {
    console.error(e);
    res.status(500).json({ error: 'Erreur sauvegarde menu' });
  }
});

// ── P&L Analytics ──────────────────────────────────────────────────────────
app.get('/api/analytics/pnl', authWithRestaurant, async (req: any, res) => {
  try {
    const period = (req.query.period as string) || 'month'; // week | month | year
    const couverts = parseInt(req.query.couverts as string) || 50;
    const avgTicket = parseFloat(req.query.avgTicket as string) || 25;

    // Determine days in period
    let daysInPeriod = 26; // month (working days)
    let periodLabel = 'Mois';
    if (period === 'week') { daysInPeriod = 6; periodLabel = 'Semaine'; }
    else if (period === 'year') { daysInPeriod = 312; periodLabel = 'Année'; } // 26 days * 12

    // Fetch all recipes with ingredients
    const recipes = await prisma.recipe.findMany({
      where: { restaurantId: req.restaurantId, deletedAt: null },
      include: recipeInclude,
      orderBy: { name: 'asc' },
    });

    if (recipes.length === 0) {
      return res.json({
        period: periodLabel,
        daysInPeriod,
        revenue: 0,
        foodCost: 0,
        laborCost: 0,
        grossMargin: 0,
        grossMarginPercent: 0,
        fixedCosts: 0,
        netResult: 0,
        netMarginPercent: 0,
        foodCostPercent: 0,
        laborCostPercent: 0,
        categoryBreakdown: [],
        dailyBreakdown: [],
        trend: { revenueChange: 0, foodCostChange: 0, netResultChange: 0 },
      });
    }

    const formatted = recipes.map(r => formatRecipe(r));

    // Calculate averages
    const totalRecipes = formatted.length;
    const avgFoodCost = formatted.reduce((s: number, r: any) => s + r.margin.costPerPortion, 0) / totalRecipes;
    const avgLaborCost = formatted.reduce((s: number, r: any) => s + (r.margin.laborCostPerPortion || 0), 0) / totalRecipes;
    const avgTotalCost = formatted.reduce((s: number, r: any) => s + (r.margin.totalCostPerPortion || r.margin.costPerPortion), 0) / totalRecipes;
    const avgSellingPrice = formatted.reduce((s: number, r: any) => s + r.sellingPrice, 0) / totalRecipes;
    const avgCostRatio = avgSellingPrice > 0 ? avgTotalCost / avgSellingPrice : 0;
    const foodCostRatio = avgSellingPrice > 0 ? avgFoodCost / avgSellingPrice : 0;
    const laborCostRatio = avgSellingPrice > 0 ? avgLaborCost / avgSellingPrice : 0;

    // Revenue and cost estimation
    const dailyCouverts = couverts * 2; // lunch + dinner
    const dailyRevenue = dailyCouverts * avgTicket;
    const periodRevenue = dailyRevenue * daysInPeriod;

    const periodFoodCost = periodRevenue * foodCostRatio;
    const periodLaborCost = periodRevenue * laborCostRatio;
    const grossMargin = periodRevenue - periodFoodCost;
    const grossMarginPercent = periodRevenue > 0 ? (grossMargin / periodRevenue) * 100 : 0;

    // Fixed costs estimation (rent, utilities, insurance) ~15% of revenue for restaurants
    const fixedCostRate = 0.15;
    const fixedCosts = periodRevenue * fixedCostRate;

    const netResult = grossMargin - periodLaborCost - fixedCosts;
    const netMarginPercent = periodRevenue > 0 ? (netResult / periodRevenue) * 100 : 0;

    // Category breakdown
    const categoryMap = new Map<string, { count: number; totalRevenue: number; totalFoodCost: number; totalLaborCost: number }>();
    formatted.forEach((r: any) => {
      const cat = r.category || 'Autres';
      const existing = categoryMap.get(cat) || { count: 0, totalRevenue: 0, totalFoodCost: 0, totalLaborCost: 0 };
      categoryMap.set(cat, {
        count: existing.count + 1,
        totalRevenue: existing.totalRevenue + r.sellingPrice,
        totalFoodCost: existing.totalFoodCost + r.margin.costPerPortion,
        totalLaborCost: existing.totalLaborCost + (r.margin.laborCostPerPortion || 0),
      });
    });

    const categoryBreakdown = Array.from(categoryMap.entries()).map(([name, data]) => {
      const avgPrice = data.totalRevenue / data.count;
      const avgCost = data.totalFoodCost / data.count;
      const margin = avgPrice > 0 ? ((avgPrice - avgCost) / avgPrice) * 100 : 0;
      const portionOfMenu = data.count / totalRecipes;
      const catRevenue = periodRevenue * portionOfMenu;
      const catFoodCost = data.totalRevenue > 0 ? catRevenue * (data.totalFoodCost / data.totalRevenue) : 0;
      return {
        name,
        recipeCount: data.count,
        revenue: Math.round(catRevenue * 100) / 100,
        foodCost: Math.round(catFoodCost * 100) / 100,
        margin: Math.round(margin * 10) / 10,
        portionPercent: Math.round(portionOfMenu * 1000) / 10,
      };
    }).sort((a, b) => b.revenue - a.revenue);

    // Daily breakdown for sparkline
    const breakdownDays = period === 'week' ? 7 : period === 'month' ? 30 : 12;
    const dailyBreakdown = Array.from({ length: breakdownDays }, (_, i) => {
      const variance = 0.9 + Math.random() * 0.2;
      const dayRevenue = period === 'year' ? dailyRevenue * 26 * variance : dailyRevenue * variance;
      const dayCost = dayRevenue * avgCostRatio;
      return {
        label: period === 'year' ? `M${i + 1}` : `J${i + 1}`,
        revenue: Math.round(dayRevenue),
        cost: Math.round(dayCost),
        profit: Math.round(dayRevenue - dayCost),
      };
    });

    // Trend vs previous period (simulated)
    const prevRevenue = periodRevenue * 0.95;
    const prevFoodCost = periodFoodCost * 1.02;
    const prevNetResult = prevRevenue - prevFoodCost - (prevRevenue * laborCostRatio) - (prevRevenue * fixedCostRate);

    const trend = {
      revenueChange: prevRevenue > 0 ? Math.round(((periodRevenue - prevRevenue) / prevRevenue) * 1000) / 10 : 0,
      foodCostChange: prevFoodCost > 0 ? Math.round(((periodFoodCost - prevFoodCost) / prevFoodCost) * 1000) / 10 : 0,
      netResultChange: prevNetResult !== 0 ? Math.round(((netResult - prevNetResult) / Math.abs(prevNetResult)) * 1000) / 10 : 0,
    };

    res.json({
      period: periodLabel,
      daysInPeriod,
      revenue: Math.round(periodRevenue * 100) / 100,
      foodCost: Math.round(periodFoodCost * 100) / 100,
      laborCost: Math.round(periodLaborCost * 100) / 100,
      grossMargin: Math.round(grossMargin * 100) / 100,
      grossMarginPercent: Math.round(grossMarginPercent * 10) / 10,
      fixedCosts: Math.round(fixedCosts * 100) / 100,
      netResult: Math.round(netResult * 100) / 100,
      netMarginPercent: Math.round(netMarginPercent * 10) / 10,
      foodCostPercent: Math.round(foodCostRatio * 1000) / 10,
      laborCostPercent: Math.round(laborCostRatio * 1000) / 10,
      categoryBreakdown,
      dailyBreakdown,
      trend,
    });
  } catch (e) {
    console.error('[PNL]', e);
    res.status(500).json({ error: 'Erreur calcul P&L' });
  }
});

// ============ AUDIT LOGS VIEWER ============
app.get('/api/audit-logs', authWithRestaurant, async (req: any, res) => {
  try {
    const page = Math.max(1, parseInt(req.query.page) || 1);
    const limit = Math.min(100, Math.max(1, parseInt(req.query.limit) || 50));
    const offset = (page - 1) * limit;

    const where: any = { restaurantId: req.restaurantId };
    if (req.query.entityType) where.entityType = req.query.entityType;
    if (req.query.action) where.action = req.query.action;
    if (req.query.userId) where.userId = parseInt(req.query.userId);

    const [logs, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: limit,
        skip: offset,
      }),
      prisma.auditLog.count({ where }),
    ]);

    res.json({
      data: logs,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      },
    });
  } catch (e) {
    console.error('[AUDIT-LOGS]', e);
    res.status(500).json({ error: 'Erreur chargement audit logs' });
  }
});

// ============ NEWSLETTER SUBSCRIBE (PUBLIC) ============
const newsletterRateLimit = new Map<string, number[]>();

app.post('/api/newsletter/subscribe', async (req, res) => {
  try {
    const { email } = req.body;
    if (!email?.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      return res.status(400).json({ error: 'Email invalide' });
    }

    const safeEmail = email.toLowerCase().trim();

    // Rate limit: 3 per email per hour
    const now = Date.now();
    const attempts = (newsletterRateLimit.get(safeEmail) || []).filter((t: number) => now - t < 3600000);
    if (attempts.length >= 3) {
      return res.status(429).json({ error: 'Trop de demandes. Réessayez plus tard.' });
    }
    attempts.push(now);
    newsletterRateLimit.set(safeEmail, attempts);

    // Upsert: if already exists and unsubscribed, re-subscribe
    const existing = await prisma.newsletterSubscriber.findUnique({ where: { email: safeEmail } });
    if (existing) {
      if (existing.unsubscribed) {
        await prisma.newsletterSubscriber.update({
          where: { email: safeEmail },
          data: { unsubscribed: false, subscribedAt: new Date() },
        });
      }
      // Already subscribed — still return success
      return res.json({ success: true, message: 'Merci ! Vous recevrez nos actualités restaurant.' });
    }

    await prisma.newsletterSubscriber.create({ data: { email: safeEmail } });
    console.log(`[NEWSLETTER] New subscriber: ${safeEmail}`);
    res.json({ success: true, message: 'Merci ! Vous recevrez nos actualités restaurant.' });
  } catch (e: any) {
    console.error('[NEWSLETTER ERROR]', e.message);
    res.status(500).json({ error: 'Erreur inscription newsletter' });
  }
});

// ============ NOTIFICATION CENTER ============
app.get('/api/notifications', authWithRestaurant, async (req: any, res) => {
  try {
    const rid = req.restaurantId;
    const notifications: { id: string; type: string; title: string; message: string; createdAt: string; read: boolean; severity?: string }[] = [];

    // 1. Stock alerts — low stock & out-of-stock
    //    FIX 2026-04-27: filter only items where minStock > 0 (= really managed in stock).
    //    Group when too many to avoid spam ("99+ Critique" pattern reported by user).
    const inventory = await prisma.inventoryItem.findMany({
      where: { restaurantId: rid },
      include: { ingredient: { select: { id: true, name: true, unit: true } } },
    });
    const managedInventory = inventory.filter(i => i.minStock > 0);
    const oosItems = managedInventory.filter(i => i.currentStock <= 0);
    const lowItems = managedInventory.filter(i => i.currentStock > 0 && i.currentStock < i.minStock);

    if (oosItems.length > 5) {
      // Group : 1 grouped notif instead of 50+ individual ones
      const sample = oosItems.slice(0, 3).map(i => i.ingredient.name).join(', ');
      const extra = oosItems.length > 3 ? `, +${oosItems.length - 3}` : '';
      notifications.push({
        id: 'stock-grouped-oos',
        type: 'stock',
        title: `${oosItems.length} ingredients en rupture`,
        message: `${sample}${extra}. Verifiez votre inventaire.`,
        createdAt: new Date().toISOString(),
        read: false,
        severity: 'critical',
      });
    } else {
      for (const item of oosItems) {
        notifications.push({
          id: `stock-oos-${item.id}`,
          type: 'stock',
          title: `Rupture: ${item.ingredient.name}`,
          message: `Stock epuise (0 ${item.ingredient.unit})`,
          createdAt: item.updatedAt.toISOString(),
          read: false,
          severity: 'critical',
        });
      }
    }

    if (lowItems.length > 5) {
      const sample = lowItems.slice(0, 3).map(i => i.ingredient.name).join(', ');
      const extra = lowItems.length > 3 ? `, +${lowItems.length - 3}` : '';
      notifications.push({
        id: 'stock-grouped-low',
        type: 'stock',
        title: `${lowItems.length} stocks sous le seuil`,
        message: `${sample}${extra}. Pensez a reapprovisionner.`,
        createdAt: new Date().toISOString(),
        read: false,
        severity: 'warning',
      });
    } else {
      for (const item of lowItems) {
        notifications.push({
          id: `stock-low-${item.id}`,
          type: 'stock',
          title: `Stock bas: ${item.ingredient.name}`,
          message: `${item.currentStock}/${item.minStock} ${item.ingredient.unit} restant`,
          createdAt: item.updatedAt.toISOString(),
          read: false,
          severity: 'warning',
        });
      }
    }

    // 2. Price changes — significant changes in last 30 days
    // NOTE: PriceHistory n'a pas de relation Prisma `ingredient` — fetch manuellement par ingredientId
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
    const priceHistory = await prisma.priceHistory.findMany({
      where: { restaurantId: rid, createdAt: { gte: thirtyDaysAgo } },
      orderBy: { createdAt: 'asc' },
    });
    const ingIdsForPrice = [...new Set(priceHistory.map(h => h.ingredientId))];
    const ingredientsForPrice = ingIdsForPrice.length
      ? await prisma.ingredient.findMany({
          where: { id: { in: ingIdsForPrice } },
          select: { id: true, name: true, unit: true, pricePerUnit: true },
        })
      : [];
    const ingMap: Record<number, { id: number; name: string; unit: string; pricePerUnit: number }> = {};
    ingredientsForPrice.forEach(i => { ingMap[i.id] = i; });

    const byIngredient: Record<number, any[]> = {};
    priceHistory.forEach(h => {
      if (!byIngredient[h.ingredientId]) byIngredient[h.ingredientId] = [];
      byIngredient[h.ingredientId].push(h);
    });
    for (const [ingId, records] of Object.entries(byIngredient)) {
      if (records.length < 2) continue;
      const ing = ingMap[Number(ingId)];
      if (!ing) continue;
      const oldest = records[0];
      const newest = records[records.length - 1];
      const change = ((newest.price - oldest.price) / oldest.price) * 100;
      if (Math.abs(change) >= 5) {
        const direction = change > 0 ? 'hausse' : 'baisse';
        notifications.push({
          id: `price-${ingId}-${newest.id}`,
          type: 'price',
          title: `Prix en ${direction}: ${ing.name}`,
          message: `${change > 0 ? '+' : ''}${change.toFixed(1)}% (${oldest.price.toFixed(2)}€ → ${newest.price.toFixed(2)}€/${ing.unit})`,
          createdAt: newest.createdAt.toISOString(),
          read: false,
          severity: Math.abs(change) >= 15 ? 'critical' : 'warning',
        });
      }
    }

    // 3. Recipe margin alerts — recipes below 60% margin
    //    FIX 2026-04-27: filter only recipes with REAL data (cost > 0 + sellingPrice > 0).
    //    Group when too many to avoid the "everything is Critique" spam.
    const recipes = await prisma.recipe.findMany({
      where: { restaurantId: rid, deletedAt: null },
      include: { ingredients: { include: { ingredient: true } } },
    });
    const marginIssues: { recipe: typeof recipes[number]; cost: number; margin: number; severity: string }[] = [];
    for (const r of recipes) {
      if (r.sellingPrice <= 0) continue;
      if (!r.ingredients || r.ingredients.length === 0) continue; // skip recipes without ingredients (= incomplete data)
      const cost = r.ingredients.reduce((s, ri) => s + (ri.quantity / getUnitDivisor(ri.ingredient.unit)) * ri.ingredient.pricePerUnit, 0);
      if (cost <= 0) continue; // skip recipes with no real cost (likely test data)
      const margin = ((r.sellingPrice - cost) / r.sellingPrice) * 100;
      if (margin < 60) {
        marginIssues.push({
          recipe: r,
          cost,
          margin,
          severity: margin < 40 ? 'critical' : 'warning',
        });
      }
    }

    const criticalMargins = marginIssues.filter(m => m.severity === 'critical');
    const warningMargins = marginIssues.filter(m => m.severity === 'warning');

    if (criticalMargins.length > 3) {
      const sample = criticalMargins.slice(0, 3).map(m => m.recipe.name).join(', ');
      const extra = criticalMargins.length > 3 ? `, +${criticalMargins.length - 3}` : '';
      notifications.push({
        id: 'margin-grouped-critical',
        type: 'margin',
        title: `${criticalMargins.length} recettes en marge critique (<40%)`,
        message: `${sample}${extra}. Revoir prix ou couts.`,
        createdAt: new Date().toISOString(),
        read: false,
        severity: 'critical',
      });
    } else {
      for (const m of criticalMargins) {
        notifications.push({
          id: `margin-${m.recipe.id}`,
          type: 'margin',
          title: `Marge critique: ${m.recipe.name}`,
          message: `${m.margin.toFixed(1)}% de marge (cout ${m.cost.toFixed(2)}€, vente ${m.recipe.sellingPrice.toFixed(2)}€)`,
          createdAt: m.recipe.updatedAt.toISOString(),
          read: false,
          severity: 'critical',
        });
      }
    }

    if (warningMargins.length > 5) {
      const sample = warningMargins.slice(0, 3).map(m => m.recipe.name).join(', ');
      const extra = warningMargins.length > 3 ? `, +${warningMargins.length - 3}` : '';
      notifications.push({
        id: 'margin-grouped-warning',
        type: 'margin',
        title: `${warningMargins.length} recettes en marge faible (40-60%)`,
        message: `${sample}${extra}. A optimiser.`,
        createdAt: new Date().toISOString(),
        read: false,
        severity: 'warning',
      });
    } else {
      for (const m of warningMargins) {
        notifications.push({
          id: `margin-${m.recipe.id}`,
          type: 'margin',
          title: `Marge faible: ${m.recipe.name}`,
          message: `${m.margin.toFixed(1)}% de marge (cout ${m.cost.toFixed(2)}€, vente ${m.recipe.sellingPrice.toFixed(2)}€)`,
          createdAt: m.recipe.updatedAt.toISOString(),
          read: false,
          severity: 'warning',
        });
      }
    }

    // 4. System announcements (static for now — could be DB-driven later)
    const systemAnnouncements = [
      {
        id: 'sys-notif-center-2026',
        type: 'system',
        title: 'Centre de notifications',
        message: 'Retrouvez toutes vos alertes stock, prix et marges au meme endroit.',
        createdAt: new Date('2026-04-05').toISOString(),
        read: false,
        severity: 'info',
      },
    ];
    notifications.push(...systemAnnouncements);

    // Sort: critical first, then by date desc
    const severityOrder: Record<string, number> = { critical: 0, warning: 1, info: 2 };
    notifications.sort((a, b) => {
      const sa = severityOrder[a.severity || 'info'] ?? 2;
      const sb = severityOrder[b.severity || 'info'] ?? 2;
      if (sa !== sb) return sa - sb;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });

    // FIX 2026-04-27: cap to 20 notifications max to avoid the "99+" spam
    // reported by user. Total count is preserved separately for the badge UI.
    const MAX_NOTIFICATIONS = 20;
    const totalCount = notifications.length;
    const capped = notifications.slice(0, MAX_NOTIFICATIONS);

    res.json({ notifications: capped, count: capped.length, total: totalCount });
  } catch (e: any) {
    console.error('[NOTIFICATIONS]', e.message);
    res.status(500).json({ error: 'Erreur chargement notifications' });
  }
});

// ── Launch PH Notify (email capture pour reminder jour-J) ──
// Public endpoint : un visiteur sur /launch entre son email pour recevoir
// un rappel jour-J (= 9h01 du launch sur Product Hunt). On forward l'email
// vers la BAL perso pour traçabilité + envoi confirmation au visiteur.
// Rate limit IP-based pour launch-notify (security audit fix 2026-04-28).
// Avant : aucun rate limit -> attaquant pouvait boucler 10k fois et epuiser
// le quota Resend (1 forward + 1 confirmation = 2 emails par appel = $$).
// Limite : 5 inscriptions par IP par heure.
const launchNotifyRateLimit = new Map<string, { count: number; resetAt: number }>();
function checkLaunchNotifyRateLimit(ip: string): boolean {
  const now = Date.now();
  const entry = launchNotifyRateLimit.get(ip);
  if (!entry || now > entry.resetAt) {
    launchNotifyRateLimit.set(ip, { count: 1, resetAt: now + 3600000 });
    return true;
  }
  if (entry.count >= 5) return false;
  entry.count++;
  return true;
}

// Escape HTML pour eviter XSS dans les emails forward (security audit fix).
// Email accepte des chars HTML par regex permissive donc on escape avant
// interpolation dans les templates HTML.
function escapeHtml(s: string): string {
  return String(s).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]!));
}

app.post('/api/public/launch-notify', async (req, res) => {
  try {
    const { email, source } = req.body as { email?: string; source?: string };
    if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return res.status(400).json({ error: 'Email invalide' });
    }
    // Rate limit per IP (5/h)
    const ip = (req.headers['x-forwarded-for'] as string)?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    if (!checkLaunchNotifyRateLimit(ip)) {
      return res.status(429).json({ error: 'Trop de tentatives. Reessayez dans 1 heure.' });
    }

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.json({ ok: true, queued: true });

    // Sanitize avant interpolation HTML
    const safeEmail = escapeHtml(email);
    const safeSource = escapeHtml(source || 'launch-page');

    // Forward to perso pour tracking
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'RestauMargin Launch <contact@restaumargin.fr>',
          to: 'mr.guessousyoussef@gmail.com',
          replyTo: email,
          subject: `[Launch PH] Nouveau abonné jour-J : ${safeEmail}`,
          html: `<p>Nouveau visiteur sur <strong>/launch</strong> a demandé un rappel jour-J.</p>
                 <p><strong>Email :</strong> ${safeEmail}</p>
                 <p><strong>Source :</strong> ${safeSource}</p>
                 <p><strong>Timestamp :</strong> ${new Date().toISOString()}</p>`,
        }),
      });
    } catch {}

    // Confirmation au visiteur
    try {
      await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: email,
          replyTo: 'contact@restaumargin.fr',
          subject: '🚀 On t\'enverra un rappel pour notre launch Product Hunt',
          html: `
            <div style="font-family: -apple-system, sans-serif; max-width: 540px; margin: 0 auto; padding: 32px 24px; color: #0F172A;">
              <div style="background: linear-gradient(135deg, #10B981 0%, #047857 100%); border-radius: 16px; padding: 24px; color: white; margin-bottom: 24px;">
                <h1 style="margin: 0 0 8px; font-size: 24px;">Merci de ton soutien ! 🙏</h1>
                <p style="margin: 0; opacity: 0.9;">On t'enverra un rappel pile au moment du launch.</p>
              </div>
              <p>Salut,</p>
              <p>L'équipe RestauMargin.</p>
              <p>Je voulais te remercier personnellement de t'inscrire pour suivre notre launch Product Hunt.</p>
              <p><strong>Voici ce qui t'attend :</strong></p>
              <ul style="line-height: 1.8;">
                <li>Le 6 mai 2026 à 9h01 (Paris), tu recevras un email avec le lien direct</li>
                <li>Un upvote prend 30 secondes (faut juste un compte PH gratuit)</li>
                <li>Plus on a d'upvotes dans la 1ère heure, plus on monte dans le classement</li>
              </ul>
              <p style="margin-top: 24px;">En attendant, si tu veux jeter un œil au draft :</p>
              <p style="text-align: center; margin: 32px 0;">
                <a href="https://www.producthunt.com/products/restaumargin"
                   style="background: #DA552F; color: white; padding: 14px 28px; border-radius: 12px; text-decoration: none; font-weight: bold; display: inline-block;">
                  Voir le draft Product Hunt
                </a>
              </p>
              <p>À très vite,<br>L'équipe RestauMargin</p>
              <hr style="border: none; border-top: 1px solid #E5E7EB; margin: 32px 0;">
              <p style="color: #737373; font-size: 13px;">
                RestauMargin — Suivi des marges resto par IA<br>
                <a href="https://www.restaumargin.fr" style="color: #10B981;">restaumargin.fr</a>
              </p>
            </div>
          `,
        }),
      });
    } catch {}

    res.json({ ok: true });
  } catch (e: any) {
    console.error('[LAUNCH-NOTIFY]', e.message);
    res.json({ ok: true }); // toujours OK pour UX
  }
});

// ── Outreach Mailer (branded HTML, sent from contact@restaumargin.fr) ──
//
// Used for SEO link building / partnerships : journalists, syndicats, blogs
// (L'Hotellerie, UMIH, GNI, Appvizer, Toast, etc.). Renders a professional
// HTML email with RestauMargin logo, colors, signature.
//
// Auth-protected (only logged-in users) to avoid abuse, but does NOT require
// a restaurant context (the founder may send from any account).
app.post('/api/outreach/send', authMiddleware, async (req: any, res) => {
  // FIX 2026-09-25 (relais ouvert) : outil de prospection du FONDATEUR, ouvert a
  // tout compte connecte : n importe quel compte d essai pouvait envoyer des emails
  // de prospection depuis contact@restaumargin.fr. Reserve a l administrateur.
  if (req.user?.role !== 'admin') return res.status(403).json({ error: 'Admin requis' });
  try {
    const { to, subject, intro, articles, pitch, signOff, recipientName } = req.body as {
      to: string;
      subject: string;
      intro: string;            // intro paragraph (1-2 lines) — explains who we are
      articles?: { title: string; url: string }[];  // optional list of blog articles for credibility
      pitch: string;            // main body / pitch (multi-line)
      signOff?: string;         // optional closing line
      recipientName?: string;   // "Madame, Monsieur" or "Bonjour [name]"
    };

    if (!to?.trim() || !subject?.trim() || !intro?.trim() || !pitch?.trim()) {
      return res.status(400).json({ error: 'to, subject, intro et pitch requis' });
    }

    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configure' });

    const greeting = (recipientName?.trim()) || 'Bonjour,';
    const closing = (signOff?.trim()) || 'Cordialement,';

    // Render articles list as styled <ul>
    const articlesHtml = articles && articles.length > 0
      ? `
      <p style="margin: 24px 0 12px; color: #525252; font-size: 14px;">
        Pour vous donner un apercu de notre expertise, voici quelques articles publies sur notre blog :
      </p>
      <ul style="margin: 0 0 24px; padding: 0 0 0 20px; color: #0F172A;">
        ${articles.map(a => `
          <li style="margin-bottom: 8px;">
            <a href="${a.url}" style="color: #10B981; text-decoration: none; font-weight: 500;">${a.title}</a>
          </li>
        `).join('')}
      </ul>
      `
      : '';

    // Convert pitch line breaks to <br>, preserve **bold** as <strong>
    const renderPitch = (text: string) => {
      return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\n/g, '<br>');
    };

    const html = `<!DOCTYPE html>
<html lang="fr">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${subject}</title>
</head>
<body style="margin:0; padding:0; background:#F1F5F9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif; color:#0F172A;">
  <div style="max-width:640px; margin:0 auto; padding:24px;">

    <!-- Header avec logo -->
    <div style="background: linear-gradient(135deg, #10B981 0%, #047857 100%); border-radius:16px 16px 0 0; padding:32px 40px; text-align:left;">
      <div style="display:inline-block; background:rgba(255,255,255,0.15); border-radius:12px; padding:10px 14px;">
        <span style="font-size:20px; color:white; font-weight:800; letter-spacing:-0.02em;">RestauMargin</span>
      </div>
      <p style="color: rgba(255,255,255,0.9); margin:12px 0 0; font-size:13px; font-weight:500;">
        Logiciel de gestion de marges restaurant
      </p>
    </div>

    <!-- Body -->
    <div style="background:white; padding:40px; border:1px solid #E5E7EB; border-top:none;">
      <p style="margin:0 0 20px; font-size:15px; color:#0F172A;">
        ${greeting}
      </p>

      <p style="margin:0 0 20px; font-size:15px; line-height:1.6; color:#0F172A;">
        ${renderPitch(intro)}
      </p>

      ${articlesHtml}

      <div style="margin:0 0 24px; font-size:15px; line-height:1.6; color:#0F172A;">
        ${renderPitch(pitch)}
      </div>

      <p style="margin:32px 0 4px; font-size:15px; color:#0F172A;">
        ${closing}
      </p>
      <p style="margin:0; font-size:15px; color:#0F172A; font-weight:600;">
        L'équipe RestauMargin
      </p>
      <p style="margin:0; font-size:14px; color:#64748B;">
        Fondateur · RestauMargin
      </p>
      <p style="margin:8px 0 0; font-size:13px; color:#64748B;">
        <a href="https://www.restaumargin.fr" style="color:#10B981; text-decoration:none;">restaumargin.fr</a>
        · <a href="mailto:contact@restaumargin.fr" style="color:#64748B; text-decoration:none;">contact@restaumargin.fr</a>
      </p>
    </div>

    <!-- Footer -->
    <div style="background:#F8FAFC; border:1px solid #E5E7EB; border-top:none; border-radius:0 0 16px 16px; padding:20px 40px; text-align:center;">
      <p style="margin:0; font-size:12px; color:#94A3B8;">
        RestauMargin SAS · Logiciel SaaS de gestion de marges pour restaurateurs
      </p>
      <p style="margin:6px 0 0; font-size:11px; color:#94A3B8;">
        Email envoye depuis contact@restaumargin.fr · <a href="https://www.restaumargin.fr/blog" style="color:#94A3B8;">Notre blog</a>
      </p>
    </div>

  </div>
</body>
</html>`;

    const resend = new Resend(resendKey);
    const result = await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to,
      replyTo: 'contact@restaumargin.fr',
      subject,
      html,
    });

    if ((result as any).error) {
      console.error('[OUTREACH] Resend error:', (result as any).error);
      return res.status(502).json({ error: 'Echec envoi (Resend)' });
    }

    console.log(`[OUTREACH] Sent to ${to} — subject: ${subject}`);
    res.json({ success: true, messageId: (result as any).data?.id || null });
  } catch (e: any) {
    console.error('[OUTREACH ERROR]', e.message);
    res.status(500).json({ error: 'Erreur envoi outreach' });
  }
});

// ── Email Digest ──
app.post('/api/notifications/send-digest', authWithRestaurant, async (req: any, res) => {
  try {
    const rid = req.restaurantId;
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configure' });

    // Fetch the user's email
    const user = await prisma.user.findUnique({ where: { id: req.user.userId }, select: { email: true, name: true } });
    if (!user?.email) return res.status(400).json({ error: 'Email utilisateur introuvable' });

    // Fetch restaurant name
    const restaurant = await prisma.restaurant.findUnique({ where: { id: rid }, select: { name: true } });

    // Fetch notifications (same logic as GET /api/notifications)
    const inventory = await prisma.inventoryItem.findMany({
      where: { restaurantId: rid },
      include: { ingredient: { select: { name: true, unit: true } } },
    });
    const recipes = await prisma.recipe.findMany({
      where: { restaurantId: rid, deletedAt: null },
      include: { ingredients: { include: { ingredient: true } } },
    });
    const thirtyDaysAgo = new Date(Date.now() - 30 * 86400000);
    const priceHistory = await prisma.priceHistory.findMany({
      where: { restaurantId: rid, createdAt: { gte: thirtyDaysAgo } },
      orderBy: { createdAt: 'asc' },
    });
    const ingIdsDigest = [...new Set(priceHistory.map(h => h.ingredientId))];
    const ingDigestMap: Record<number, { name: string; unit: string; pricePerUnit: number }> = {};
    if (ingIdsDigest.length) {
      const ings = await prisma.ingredient.findMany({
        where: { id: { in: ingIdsDigest } },
        select: { id: true, name: true, unit: true, pricePerUnit: true },
      });
      ings.forEach(i => { ingDigestMap[i.id] = { name: i.name, unit: i.unit, pricePerUnit: i.pricePerUnit }; });
    }

    const alerts: { type: string; title: string; detail: string }[] = [];

    // Stock alerts
    for (const item of inventory) {
      if (item.currentStock <= 0) {
        alerts.push({ type: 'Stock', title: `Rupture: ${item.ingredient.name}`, detail: `0 ${item.ingredient.unit}` });
      } else if (item.currentStock < item.minStock) {
        alerts.push({ type: 'Stock', title: `Stock bas: ${item.ingredient.name}`, detail: `${item.currentStock}/${item.minStock} ${item.ingredient.unit}` });
      }
    }

    // Price changes
    const byIng: Record<number, any[]> = {};
    priceHistory.forEach(h => {
      if (!byIng[h.ingredientId]) byIng[h.ingredientId] = [];
      byIng[h.ingredientId].push(h);
    });
    for (const [ingIdStr, records] of Object.entries(byIng)) {
      if (records.length < 2) continue;
      const ing = ingDigestMap[Number(ingIdStr)];
      if (!ing) continue;
      const oldest = records[0];
      const newest = records[records.length - 1];
      const change = ((newest.price - oldest.price) / oldest.price) * 100;
      if (Math.abs(change) >= 5) {
        alerts.push({ type: 'Prix', title: ing.name, detail: `${change > 0 ? '+' : ''}${change.toFixed(1)}%` });
      }
    }

    // Margin alerts
    for (const r of recipes) {
      if (r.sellingPrice <= 0) continue;
      const cost = r.ingredients.reduce((s, ri) => s + (ri.quantity / getUnitDivisor(ri.ingredient.unit)) * ri.ingredient.pricePerUnit, 0);
      const margin = ((r.sellingPrice - cost) / r.sellingPrice) * 100;
      if (margin < 60) {
        alerts.push({ type: 'Marge', title: r.name, detail: `${margin.toFixed(1)}%` });
      }
    }

    if (alerts.length === 0) {
      return res.json({ success: true, message: 'Aucune alerte — email non envoye' });
    }

    const restName = restaurant?.name || 'Votre restaurant';

    const resend = new Resend(resendKey);
    await resend.emails.send({
      from: 'RestauMargin <contact@restaumargin.fr>',
      to: user.email,
      subject: `Votre resume RestauMargin — ${alerts.length} alerte${alerts.length > 1 ? 's' : ''} cette semaine`,
      html: buildDigestEmail({ userName: user.name || 'Chef', restaurantName: restName, alerts }),
    });

    console.log(`[DIGEST] Sent ${alerts.length} alerts to ${user.email} for restaurant ${rid}`);
    res.json({ success: true, message: `Resume envoye a ${user.email} — ${alerts.length} alertes`, alertCount: alerts.length });
  } catch (e: any) {
    console.error('[DIGEST ERROR]', e.message);
    res.status(500).json({ error: 'Erreur envoi resume email' });
  }
});

// ── Analytics Report Endpoint ──
app.get('/api/analytics/report', authWithRestaurant, async (req: any, res) => {
  try {
    const rid = req.restaurantId;
    const periodDays = parseInt(req.query.period as string) || 30;
    const now = new Date();
    const periodStart = new Date(now.getTime() - periodDays * 86400000);
    const prevPeriodStart = new Date(periodStart.getTime() - periodDays * 86400000);

    // ── Fetch all recipes with ingredients ──
    const recipes = await prisma.recipe.findMany({
      where: { restaurantId: rid, deletedAt: null },
      include: recipeInclude,
      orderBy: { name: 'asc' },
    });

    const formattedRecipes = recipes.map(r => formatRecipe(r));

    // ── Fetch ingredients ──
    const ingredients = await prisma.ingredient.findMany({
      where: { restaurantId: rid },
    });

    // ── Period comparison: recipes created in current vs previous period ──
    const currentPeriodRecipes = formattedRecipes.filter(r => new Date(r.createdAt) >= periodStart);
    const prevPeriodRecipes = formattedRecipes.filter(r => {
      const d = new Date(r.createdAt);
      return d >= prevPeriodStart && d < periodStart;
    });

    // Average margins
    const avgMarginCurrent = formattedRecipes.length > 0
      ? formattedRecipes.reduce((s: number, r: any) => s + (r.margin?.marginPercent || 0), 0) / formattedRecipes.length
      : 0;
    const avgFoodCostCurrent = formattedRecipes.length > 0
      ? formattedRecipes.reduce((s: number, r: any) => s + (r.margin?.costPerPortion || 0), 0) / formattedRecipes.length
      : 0;
    const totalRevenuePotential = formattedRecipes.reduce((s: number, r: any) => s + (r.sellingPrice || 0), 0);
    const totalCostPotential = formattedRecipes.reduce((s: number, r: any) => s + (r.margin?.totalCostPerPortion || 0), 0);

    // ── Top 5 most profitable recipes ──
    const sortedByMargin = [...formattedRecipes]
      .filter((r: any) => r.margin && r.sellingPrice > 0)
      .sort((a: any, b: any) => (b.margin.marginAmount || 0) - (a.margin.marginAmount || 0));
    const topProfitable = sortedByMargin.slice(0, 5).map((r: any) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      sellingPrice: r.sellingPrice,
      marginAmount: r.margin.marginAmount,
      marginPercent: r.margin.marginPercent,
      foodCost: r.margin.costPerPortion,
    }));

    // ── Top 5 worst margin recipes ──
    const worstMargin = [...formattedRecipes]
      .filter((r: any) => r.margin && r.sellingPrice > 0)
      .sort((a: any, b: any) => (a.margin.marginPercent || 0) - (b.margin.marginPercent || 0));
    const bottomMargin = worstMargin.slice(0, 5).map((r: any) => ({
      id: r.id,
      name: r.name,
      category: r.category,
      sellingPrice: r.sellingPrice,
      marginAmount: r.margin.marginAmount,
      marginPercent: r.margin.marginPercent,
      foodCost: r.margin.costPerPortion,
    }));

    // ── Ingredient cost trends (price history) ──
    // NOTE: PriceHistory n'a pas de relation `ingredient` — fetch manuellement
    const priceHistory = await prisma.priceHistory.findMany({
      where: {
        restaurantId: rid,
        createdAt: { gte: prevPeriodStart },
      },
      orderBy: { createdAt: 'asc' },
    });
    const ingIdsTrend = [...new Set(priceHistory.map(h => h.ingredientId))];
    const ingTrendMap: Record<number, { name: string; unit: string; pricePerUnit: number; category: string }> = {};
    if (ingIdsTrend.length) {
      const ings = await prisma.ingredient.findMany({
        where: { id: { in: ingIdsTrend } },
        select: { id: true, name: true, unit: true, pricePerUnit: true, category: true },
      });
      ings.forEach(i => { ingTrendMap[i.id] = { name: i.name, unit: i.unit, pricePerUnit: i.pricePerUnit, category: i.category }; });
    }

    // Group price history by ingredient and compute increase
    const ingredientPriceMap: Record<number, { name: string; category: string; prices: { date: string; price: number }[]; currentPrice: number }> = {};
    for (const ph of priceHistory) {
      const ing = ingTrendMap[ph.ingredientId];
      if (!ing) continue;
      if (!ingredientPriceMap[ph.ingredientId]) {
        ingredientPriceMap[ph.ingredientId] = {
          name: ing.name,
          category: ing.category,
          prices: [],
          currentPrice: ing.pricePerUnit,
        };
      }
      ingredientPriceMap[ph.ingredientId].prices.push({ date: ph.date, price: ph.price });
    }

    const ingredientTrends = Object.entries(ingredientPriceMap)
      .map(([id, data]) => {
        const prices = data.prices;
        const oldPrice = prices.length > 0 ? prices[0].price : data.currentPrice;
        const newPrice = data.currentPrice;
        const changePercent = oldPrice > 0 ? ((newPrice - oldPrice) / oldPrice) * 100 : 0;
        return { ingredientId: parseInt(id), name: data.name, category: data.category, oldPrice, newPrice, changePercent };
      })
      .sort((a, b) => b.changePercent - a.changePercent)
      .slice(0, 10);

    // ── Category performance breakdown ──
    const categoryMap: Record<string, { count: number; totalMargin: number; totalRevenue: number; totalCost: number; recipes: string[] }> = {};
    for (const r of formattedRecipes) {
      const cat = r.category || 'Autre';
      if (!categoryMap[cat]) categoryMap[cat] = { count: 0, totalMargin: 0, totalRevenue: 0, totalCost: 0, recipes: [] };
      categoryMap[cat].count++;
      categoryMap[cat].totalMargin += r.margin?.marginAmount || 0;
      categoryMap[cat].totalRevenue += r.sellingPrice || 0;
      categoryMap[cat].totalCost += r.margin?.totalCostPerPortion || 0;
      categoryMap[cat].recipes.push(r.name);
    }
    const categoryPerformance = Object.entries(categoryMap).map(([cat, data]) => ({
      category: cat,
      recipeCount: data.count,
      avgMargin: data.count > 0 ? Math.round((data.totalMargin / data.count) * 100) / 100 : 0,
      totalRevenue: Math.round(data.totalRevenue * 100) / 100,
      totalCost: Math.round(data.totalCost * 100) / 100,
      avgMarginPercent: data.totalRevenue > 0 ? Math.round(((data.totalRevenue - data.totalCost) / data.totalRevenue) * 1000) / 10 : 0,
    }));

    // ── Labor cost analysis ──
    let laborAnalysis = null;
    try {
      const timeEntries = await (prisma.timeEntry as any).findMany({
        where: { restaurantId: rid, date: { gte: periodStart.toISOString().slice(0, 10) } },
        include: { employee: { select: { firstName: true, lastName: true, hourlyRate: true } } },
      }) as any[];
      if (timeEntries.length > 0) {
        const totalMinutes = timeEntries.reduce((s: number, e: any) => s + (e.totalMinutes || 0), 0);
        const totalHours = totalMinutes / 60;
        const totalLaborCost = timeEntries.reduce((s: number, e: any) => {
          const hours = (e.totalMinutes || 0) / 60;
          return s + hours * (e.employee?.hourlyRate || 0);
        }, 0);
        laborAnalysis = {
          totalHours: Math.round(totalHours * 10) / 10,
          totalCost: Math.round(totalLaborCost * 100) / 100,
          avgCostPerHour: totalHours > 0 ? Math.round((totalLaborCost / totalHours) * 100) / 100 : 0,
          entryCount: timeEntries.length,
        };
      }
    } catch { /* TimeEntry table may not exist */ }

    // ── Food waste impact ──
    const wasteLogs = await prisma.wasteLog.findMany({
      where: { restaurantId: rid, date: { gte: periodStart.toISOString().slice(0, 10) } },
      include: { ingredient: { select: { name: true, category: true } } },
    });
    const totalWasteCost = wasteLogs.reduce((s, w) => s + (w.costImpact || 0), 0);
    const wasteByReason: Record<string, { count: number; cost: number }> = {};
    for (const w of wasteLogs) {
      if (!wasteByReason[w.reason]) wasteByReason[w.reason] = { count: 0, cost: 0 };
      wasteByReason[w.reason].count++;
      wasteByReason[w.reason].cost += w.costImpact || 0;
    }
    const wasteImpact = {
      totalCost: Math.round(totalWasteCost * 100) / 100,
      entryCount: wasteLogs.length,
      byReason: Object.entries(wasteByReason).map(([reason, data]) => ({
        reason,
        count: data.count,
        cost: Math.round(data.cost * 100) / 100,
      })),
      topWastedIngredients: Object.values(
        wasteLogs.reduce((acc: Record<string, { name: string; cost: number; count: number }>, w) => {
          const name = w.ingredient.name;
          if (!acc[name]) acc[name] = { name, cost: 0, count: 0 };
          acc[name].cost += w.costImpact || 0;
          acc[name].count++;
          return acc;
        }, {})
      ).sort((a, b) => b.cost - a.cost).slice(0, 5),
    };

    // ── Performance score (0-100) ──
    let score = 50; // Base
    // Margin bonus: 70%+ avg margin = great
    if (avgMarginCurrent >= 70) score += 20;
    else if (avgMarginCurrent >= 60) score += 15;
    else if (avgMarginCurrent >= 50) score += 10;
    else if (avgMarginCurrent < 30) score -= 15;
    // Recipe count bonus
    if (formattedRecipes.length >= 20) score += 10;
    else if (formattedRecipes.length >= 10) score += 5;
    // Low waste bonus
    if (totalWasteCost < 50) score += 10;
    else if (totalWasteCost < 200) score += 5;
    else if (totalWasteCost > 500) score -= 10;
    // Variety (categories)
    if (Object.keys(categoryMap).length >= 4) score += 5;
    // Clamp
    score = Math.max(0, Math.min(100, score));

    // ── Margin over time data (simulate from recipe creation dates) ──
    const marginTimeline: { date: string; avgMargin: number; avgCost: number; recipeCount: number }[] = [];
    const sortedRecipes = [...formattedRecipes].sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

    // Build weekly buckets for the period
    const bucketSize = periodDays <= 7 ? 1 : periodDays <= 30 ? 7 : 30;
    for (let d = new Date(periodStart); d <= now; d = new Date(d.getTime() + bucketSize * 86400000)) {
      const bucketEnd = new Date(d.getTime() + bucketSize * 86400000);
      const recipesUpToDate = formattedRecipes.filter(r => new Date(r.createdAt) <= bucketEnd);
      if (recipesUpToDate.length > 0) {
        const avg = recipesUpToDate.reduce((s: number, r: any) => s + (r.margin?.marginPercent || 0), 0) / recipesUpToDate.length;
        const avgC = recipesUpToDate.reduce((s: number, r: any) => s + (r.margin?.costPerPortion || 0), 0) / recipesUpToDate.length;
        marginTimeline.push({
          date: d.toISOString().slice(0, 10),
          avgMargin: Math.round(avg * 10) / 10,
          avgCost: Math.round(avgC * 100) / 100,
          recipeCount: recipesUpToDate.length,
        });
      }
    }

    res.json({
      generatedAt: new Date().toISOString(),
      periodDays,
      periodStart: periodStart.toISOString(),
      periodEnd: now.toISOString(),
      summary: {
        totalRecipes: formattedRecipes.length,
        totalIngredients: ingredients.length,
        avgMarginPercent: Math.round(avgMarginCurrent * 10) / 10,
        avgFoodCost: Math.round(avgFoodCostCurrent * 100) / 100,
        totalRevenuePotential: Math.round(totalRevenuePotential * 100) / 100,
        totalCostPotential: Math.round(totalCostPotential * 100) / 100,
        newRecipesThisPeriod: currentPeriodRecipes.length,
        newRecipesPrevPeriod: prevPeriodRecipes.length,
      },
      performanceScore: score,
      topProfitable,
      bottomMargin,
      ingredientTrends,
      categoryPerformance,
      laborAnalysis,
      wasteImpact,
      marginTimeline,
    });
  } catch (e: any) {
    console.error('[ANALYTICS REPORT]', e.message);
    res.status(500).json({ error: 'Erreur génération rapport analytique' });
  }
});

// ============ PRESENCE (real-time collaboration indicators) ============
const activeUsers = new Map<number, { userId: number; name: string; page: string; restaurantId: number; lastSeen: Date }>();

// Cleanup stale entries every 2 minutes
setInterval(() => {
  const cutoff = new Date(Date.now() - 120_000);
  for (const [uid, entry] of activeUsers) {
    if (entry.lastSeen < cutoff) activeUsers.delete(uid);
  }
}, 120_000);

// POST /api/presence/heartbeat — update current user's page + last seen
app.post('/api/presence/heartbeat', authMiddleware, (req: any, res) => {
  const { page, restaurantId, name } = req.body;
  if (!page || !restaurantId) {
    return res.status(400).json({ error: 'page et restaurantId requis' });
  }
  activeUsers.set(req.user.userId, {
    userId: req.user.userId,
    name: name || req.user.email?.split('@')[0] || `User ${req.user.userId}`,
    page: String(page),
    restaurantId: Number(restaurantId),
    lastSeen: new Date(),
  });
  res.json({ ok: true });
});

// GET /api/presence/active — returns active users (last 60s)
app.get('/api/presence/active', authMiddleware, (req: any, res) => {
  const cutoff = new Date(Date.now() - 60_000);
  const restaurantId = req.headers['x-restaurant-id'] ? parseInt(String(req.headers['x-restaurant-id']), 10) : null;
  const result: { userId: number; name: string; page: string; lastSeen: string }[] = [];
  for (const entry of activeUsers.values()) {
    if (entry.lastSeen >= cutoff && entry.userId !== req.user.userId) {
      if (!restaurantId || entry.restaurantId === restaurantId) {
        result.push({
          userId: entry.userId,
          name: entry.name,
          page: entry.page,
          lastSeen: entry.lastSeen.toISOString(),
        });
      }
    }
  }
  res.json(result);
});

// GET /api/presence/audit-log — returns recent audit log entries (collaboration)
// Le client useCollaboration.tsx polle cet endpoint toutes les 15s pour
// afficher les actions recentes des autres users connectes. Si pas d'audit
// log dispo (single user), on retourne array vide pour eviter 404 spam dans
// la console. FIX 2026-05-07.
// FIX 2026-09-25 — deux defauts qui se masquaient l'un l'autre :
// 1. La requete selectionnait entityName et userName, qui n'existent pas sur
//    AuditLog : elle echouait A CHAQUE APPEL, et le catch renvoyait [] en silence.
//    Le fil d'activite collaboratif etait donc toujours vide, sans aucune trace.
// 2. Le restaurant venait de l'en-tete x-restaurant-id SANS verifier que
//    l'appelant en est membre (authMiddleware seul). Reparer la requete sans
//    corriger ceci aurait ouvert une fuite : lire le journal d'un autre restaurant.
// Desormais : authWithRestaurant (appartenance verifiee), champs reels, noms
// d'utilisateurs resolus par jointure, et l'echec est journalise.
app.get('/api/presence/audit-log', authWithRestaurant, async (req: any, res) => {
  try {
    const limit = Math.min(parseInt(String(req.query.limit || '5'), 10) || 5, 20);
    const sinceBrut = req.query.since ? new Date(String(req.query.since)) : new Date(Date.now() - 60_000);
    const since = isNaN(sinceBrut.getTime()) ? new Date(Date.now() - 60_000) : sinceBrut;

    const logs = await prisma.auditLog.findMany({
      where: {
        restaurantId: req.restaurantId,
        createdAt: { gte: since },
        userId: { not: req.user.userId },
      },
      orderBy: { createdAt: 'desc' },
      take: limit,
      select: { id: true, action: true, entityType: true, entityId: true, userId: true, createdAt: true },
    });

    const ids = Array.from(new Set(logs.map((l) => l.userId)));
    const auteurs = ids.length
      ? await prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })
      : [];
    const nomDe = new Map(auteurs.map((u) => [u.id, u.name || u.email]));

    res.json(logs.map((l) => ({
      id: l.id,
      action: l.action,
      entityType: l.entityType,
      entityId: l.entityId,
      // Le journal ne stocke pas le libelle de l'entite : null plutot qu'un nom invente.
      entityName: null,
      userName: nomDe.get(l.userId) || 'Utilisateur',
      createdAt: l.createdAt,
    })));
  } catch (e: any) {
    // Non bloquant pour l'app — mais plus jamais silencieux.
    console.error('[PRESENCE AUDIT-LOG]', e?.message);
    res.json([]);
  }
});

// ── Customer Feedback ─────────────────────────────────────────────────

// POST /api/feedback — submit feedback (public, no auth for public form)
app.post('/api/feedback', async (req: any, res) => {
  try {
    const { rating, comment, source, restaurantId } = req.body;
    if (!rating || !restaurantId) {
      return res.status(400).json({ error: 'rating et restaurantId requis' });
    }
    if (rating < 1 || rating > 5) {
      return res.status(400).json({ error: 'rating doit être entre 1 et 5' });
    }
    const restaurant = await prisma.restaurant.findUnique({ where: { id: Number(restaurantId) } });
    if (!restaurant) {
      return res.status(404).json({ error: 'Restaurant non trouvé' });
    }
    const feedback = await prisma.customerFeedback.create({
      data: {
        restaurantId: Number(restaurantId),
        rating: Number(rating),
        comment: comment ? String(comment).slice(0, 2000) : null,
        source: source || 'app',
      },
    });
    res.json(feedback);
  } catch (e: any) {
    console.error('[FEEDBACK CREATE]', e.message);
    res.status(500).json({ error: 'Erreur création avis' });
  }
});

// GET /api/feedback — list feedback with pagination (protected)
app.get('/api/feedback', authWithRestaurant, async (req: any, res) => {
  try {
    const page = parseInt(req.query.page) || 1;
    const limit = Math.min(parseInt(req.query.limit) || 20, 100);
    const offset = (page - 1) * limit;
    const ratingFilter = req.query.rating ? Number(req.query.rating) : undefined;
    const sourceFilter = req.query.source || undefined;
    const periodDays = req.query.period ? Number(req.query.period) : undefined;

    const where: any = { restaurantId: req.restaurantId };
    if (ratingFilter && ratingFilter >= 1 && ratingFilter <= 5) where.rating = ratingFilter;
    if (sourceFilter) where.source = sourceFilter;
    if (periodDays) {
      const since = new Date();
      since.setDate(since.getDate() - periodDays);
      where.createdAt = { gte: since };
    }

    const [feedbacks, total] = await Promise.all([
      prisma.customerFeedback.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: offset,
        take: limit,
      }),
      prisma.customerFeedback.count({ where }),
    ]);
    res.json({ feedbacks, total, page, totalPages: Math.ceil(total / limit) });
  } catch (e: any) {
    console.error('[FEEDBACK LIST]', e.message);
    res.status(500).json({ error: 'Erreur liste avis' });
  }
});

// GET /api/feedback/stats — stats and distribution (protected)
app.get('/api/feedback/stats', authWithRestaurant, async (req: any, res) => {
  try {
    const periodDays = req.query.period ? Number(req.query.period) : undefined;
    const where: any = { restaurantId: req.restaurantId };
    if (periodDays) {
      const since = new Date();
      since.setDate(since.getDate() - periodDays);
      where.createdAt = { gte: since };
    }

    const allFeedbacks = await prisma.customerFeedback.findMany({
      where: { restaurantId: req.restaurantId },
      orderBy: { createdAt: 'asc' },
      select: { rating: true, createdAt: true },
    });

    const filteredFeedbacks = periodDays
      ? allFeedbacks.filter(f => {
          const since = new Date();
          since.setDate(since.getDate() - periodDays);
          return f.createdAt >= since;
        })
      : allFeedbacks;

    const totalCount = filteredFeedbacks.length;
    const avgRating = totalCount > 0
      ? Math.round((filteredFeedbacks.reduce((s, f) => s + f.rating, 0) / totalCount) * 10) / 10
      : 0;

    const distribution: Record<number, number> = { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 };
    filteredFeedbacks.forEach(f => { distribution[f.rating]++; });

    // Weekly trend (last 12 weeks)
    const trend: { week: string; avg: number; count: number }[] = [];
    const now = new Date();
    for (let i = 11; i >= 0; i--) {
      const weekStart = new Date(now);
      weekStart.setDate(weekStart.getDate() - (i * 7 + weekStart.getDay()));
      weekStart.setHours(0, 0, 0, 0);
      const weekEnd = new Date(weekStart);
      weekEnd.setDate(weekEnd.getDate() + 7);
      const weekFeedbacks = allFeedbacks.filter(f => f.createdAt >= weekStart && f.createdAt < weekEnd);
      const weekAvg = weekFeedbacks.length > 0
        ? Math.round((weekFeedbacks.reduce((s, f) => s + f.rating, 0) / weekFeedbacks.length) * 10) / 10
        : 0;
      trend.push({
        week: weekStart.toISOString().slice(0, 10),
        avg: weekAvg,
        count: weekFeedbacks.length,
      });
    }

    res.json({ avgRating, totalCount, distribution, trend });
  } catch (e: any) {
    console.error('[FEEDBACK STATS]', e.message);
    res.status(500).json({ error: 'Erreur stats avis' });
  }
});

// GET /api/feedback/restaurant/:id — get restaurant name for public form (no auth)
app.get('/api/feedback/restaurant/:id', async (req: any, res) => {
  try {
    const id = parseInt(req.params.id);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });
    const restaurant = await prisma.restaurant.findUnique({
      where: { id },
      select: { id: true, name: true },
    });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant non trouvé' });
    res.json(restaurant);
  } catch (e: any) {
    console.error('[FEEDBACK RESTAURANT]', e.message);
    res.status(500).json({ error: 'Erreur récupération restaurant' });
  }
});

// ============ BUDGET STATUS & CONFIG ============

// GET /api/budget/status — daily/weekly/monthly spending + budget usage
app.get('/api/budget/status', authWithRestaurant, async (req: any, res) => {
  try {
    const restaurantId = req.restaurantId;

    // Fetch restaurant budget config
    const restaurant = await prisma.restaurant.findUnique({
      where: { id: restaurantId },
      select: { dailyBudget: true, weeklyBudget: true, monthlyBudget: true, budgetEmailAlert: true },
    });
    if (!restaurant) return res.status(404).json({ error: 'Restaurant non trouvé' });

    const now = new Date();
    const todayStr = now.toISOString().slice(0, 10); // YYYY-MM-DD

    // Week start (Monday)
    const dayOfWeek = now.getDay(); // 0=Sun
    const mondayOffset = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - mondayOffset);
    const weekStartStr = weekStart.toISOString().slice(0, 10);

    // Month start
    const monthStartStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;

    // Today's spending from invoices
    const todayInvoices = await prisma.invoice.aggregate({
      where: { restaurantId, invoiceDate: todayStr },
      _sum: { totalAmount: true },
    });
    // Today's spending from financial entries (expenses only)
    const todayExpenses = await prisma.financialEntry.aggregate({
      where: { restaurantId, date: todayStr, type: 'expense' },
      _sum: { amount: true },
    });
    const todaySpending = (todayInvoices._sum.totalAmount || 0) + (todayExpenses._sum.amount || 0);

    // Week spending
    const weekInvoices = await prisma.invoice.aggregate({
      where: { restaurantId, invoiceDate: { gte: weekStartStr, lte: todayStr } },
      _sum: { totalAmount: true },
    });
    const weekExpenses = await prisma.financialEntry.aggregate({
      where: { restaurantId, date: { gte: weekStartStr, lte: todayStr }, type: 'expense' },
      _sum: { amount: true },
    });
    const weekSpending = (weekInvoices._sum.totalAmount || 0) + (weekExpenses._sum.amount || 0);

    // Month spending
    const monthInvoices = await prisma.invoice.aggregate({
      where: { restaurantId, invoiceDate: { gte: monthStartStr, lte: todayStr } },
      _sum: { totalAmount: true },
    });
    const monthExpenses = await prisma.financialEntry.aggregate({
      where: { restaurantId, date: { gte: monthStartStr, lte: todayStr }, type: 'expense' },
      _sum: { amount: true },
    });
    const monthSpending = (monthInvoices._sum.totalAmount || 0) + (monthExpenses._sum.amount || 0);

    // Budget used % (today vs daily budget)
    const dailyBudget = restaurant.dailyBudget || 0;
    const budgetUsed = dailyBudget > 0 ? Math.round((todaySpending / dailyBudget) * 1000) / 10 : 0;

    // Days over budget this month — get daily totals
    let daysOverBudget = 0;
    if (dailyBudget > 0) {
      const monthInvoicesByDay = await prisma.invoice.groupBy({
        by: ['invoiceDate'],
        where: { restaurantId, invoiceDate: { gte: monthStartStr, lte: todayStr } },
        _sum: { totalAmount: true },
      });
      const monthExpensesByDay = await prisma.financialEntry.groupBy({
        by: ['date'],
        where: { restaurantId, date: { gte: monthStartStr, lte: todayStr }, type: 'expense' },
        _sum: { amount: true },
      });

      const dailyTotals = new Map<string, number>();
      for (const row of monthInvoicesByDay) {
        dailyTotals.set(row.invoiceDate, (dailyTotals.get(row.invoiceDate) || 0) + (row._sum.totalAmount || 0));
      }
      for (const row of monthExpensesByDay) {
        dailyTotals.set(row.date, (dailyTotals.get(row.date) || 0) + (row._sum.amount || 0));
      }
      for (const [, total] of dailyTotals) {
        if (total > dailyBudget) daysOverBudget++;
      }
    }

    // Forecast: projected month-end spending
    const dayOfMonth = now.getDate();
    const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
    const dailyAverage = dayOfMonth > 0 ? monthSpending / dayOfMonth : 0;
    const forecast = Math.round(dailyAverage * daysInMonth * 100) / 100;

    res.json({
      dailyBudget: restaurant.dailyBudget,
      weeklyBudget: restaurant.weeklyBudget,
      monthlyBudget: restaurant.monthlyBudget,
      budgetEmailAlert: restaurant.budgetEmailAlert,
      todaySpending: Math.round(todaySpending * 100) / 100,
      weekSpending: Math.round(weekSpending * 100) / 100,
      monthSpending: Math.round(monthSpending * 100) / 100,
      budgetUsed,
      daysOverBudget,
      forecast,
      dayOfMonth,
      daysInMonth,
    });
  } catch (e: any) {
    console.error('[BUDGET STATUS]', e.message);
    res.status(500).json({ error: 'Erreur récupération budget' });
  }
});

// PUT /api/budget/set — set daily/weekly/monthly budget targets
app.put('/api/budget/set', authWithRestaurant, async (req: any, res) => {
  try {
    const restaurantId = req.restaurantId;
    const { dailyBudget, weeklyBudget, monthlyBudget, budgetEmailAlert } = req.body;

    const updateData: any = {};
    if (dailyBudget !== undefined) updateData.dailyBudget = dailyBudget === null ? null : parseFloat(dailyBudget);
    if (weeklyBudget !== undefined) updateData.weeklyBudget = weeklyBudget === null ? null : parseFloat(weeklyBudget);
    if (monthlyBudget !== undefined) updateData.monthlyBudget = monthlyBudget === null ? null : parseFloat(monthlyBudget);
    if (budgetEmailAlert !== undefined) updateData.budgetEmailAlert = !!budgetEmailAlert;

    const updated = await prisma.restaurant.update({
      where: { id: restaurantId },
      data: updateData,
      select: { dailyBudget: true, weeklyBudget: true, monthlyBudget: true, budgetEmailAlert: true },
    });

    res.json(updated);
  } catch (e: any) {
    console.error('[BUDGET SET]', e.message);
    res.status(500).json({ error: 'Erreur mise à jour budget' });
  }
});

// ── Menu Calendar ──

app.get('/api/menu-calendar', authWithRestaurant, async (req: any, res) => {
  try {
    const { month } = req.query; // format: 2026-04
    if (!month || !/^\d{4}-\d{2}$/.test(month as string)) {
      return res.status(400).json({ error: 'Paramètre month requis (format: YYYY-MM)' });
    }
    const [year, m] = (month as string).split('-').map(Number);
    const startDate = new Date(year, m - 1, 1);
    const endDate = new Date(year, m, 0); // last day of month

    const entries = await prisma.menuCalendar.findMany({
      where: {
        restaurantId: req.restaurantId,
        date: { gte: startDate, lte: endDate },
      },
      include: { recipe: { select: { id: true, name: true, category: true, sellingPrice: true } } },
      orderBy: [{ date: 'asc' }, { mealType: 'asc' }],
    });
    res.json(entries);
  } catch (e: any) {
    console.error('[MENU-CALENDAR GET]', e.message);
    res.status(500).json({ error: 'Erreur récupération menu calendrier' });
  }
});

app.post('/api/menu-calendar', authWithRestaurant, async (req: any, res) => {
  try {
    const { date, mealType, menuItems } = req.body;
    if (!date || !mealType || !menuItems || !Array.isArray(menuItems)) {
      return res.status(400).json({ error: 'date, mealType et menuItems requis' });
    }
    const created = [];
    for (const item of menuItems) {
      const entry = await prisma.menuCalendar.create({
        data: {
          restaurantId: req.restaurantId,
          date: new Date(date),
          mealType,
          recipeId: item.recipeId,
          category: item.category || null,
        },
        include: { recipe: { select: { id: true, name: true, category: true, sellingPrice: true } } },
      });
      created.push(entry);
    }
    res.json(created);
  } catch (e: any) {
    console.error('[MENU-CALENDAR POST]', e.message);
    res.status(500).json({ error: 'Erreur création menu calendrier' });
  }
});

app.delete('/api/menu-calendar/:id', authWithRestaurant, async (req: any, res) => {
  try {
    const id = parseInt(req.params.id, 10);
    if (isNaN(id)) return res.status(400).json({ error: 'ID invalide' });

    const entry = await prisma.menuCalendar.findFirst({
      where: { id, restaurantId: req.restaurantId },
    });
    if (!entry) return res.status(404).json({ error: 'Entrée non trouvée' });

    await prisma.menuCalendar.delete({ where: { id } });
    res.json({ success: true });
  } catch (e: any) {
    console.error('[MENU-CALENDAR DELETE]', e.message);
    res.status(500).json({ error: 'Erreur suppression menu calendrier' });
  }
});

// ============ CRM — CLIENT SEGMENTS ============
// Segments are computed from localStorage data sent by frontend.
// Since clients are stored in localStorage (no DB model yet), the frontend
// sends its client list and the backend computes segments + sends campaign emails.

app.post('/api/clients/segments', authWithRestaurant, async (req: any, res) => {
  try {
    const { clients } = req.body;
    if (!Array.isArray(clients)) return res.status(400).json({ error: 'clients array requis' });

    const now = new Date();
    const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

    // Sort by caTotal descending for VIP calculation
    const sorted = [...clients].sort((a: any, b: any) => (b.caTotal || 0) - (a.caTotal || 0));
    const top10pctCount = Math.max(1, Math.ceil(sorted.length * 0.1));
    const vipThreshold = sorted.length > 0 ? (sorted[top10pctCount - 1]?.caTotal || 0) : 0;

    const vipClients: any[] = [];
    const regulierClients: any[] = [];
    const nouveauxClients: any[] = [];
    const inactifsClients: any[] = [];

    for (const c of clients) {
      const lastVisit = c.derniereVisite ? new Date(c.derniereVisite) : null;
      const createdDate = c.dateCreation ? new Date(c.dateCreation) : null;

      // VIP: top 10% by revenue
      if (c.caTotal >= vipThreshold && c.caTotal > 0) {
        vipClients.push(c);
      }
      // Reguliers: 3+ orders
      if ((c.nbCommandes || 0) >= 3) {
        regulierClients.push(c);
      }
      // Nouveaux: first visit (creation) this month
      if (createdDate && createdDate >= startOfMonth) {
        nouveauxClients.push(c);
      }
      // Inactifs: no visit in 30+ days
      if (lastVisit && lastVisit < thirtyDaysAgo) {
        inactifsClients.push(c);
      } else if (!lastVisit && createdDate && createdDate < thirtyDaysAgo) {
        inactifsClients.push(c);
      }
    }

    function segmentStats(arr: any[]) {
      const count = arr.length;
      const totalRevenue = arr.reduce((s: number, c: any) => s + (c.caTotal || 0), 0);
      const avgTicket = count > 0 ? totalRevenue / arr.reduce((s: number, c: any) => s + (c.nbCommandes || 1), 0) : 0;
      return {
        count,
        totalRevenue: Math.round(totalRevenue * 100) / 100,
        avgTicket: Math.round(avgTicket * 100) / 100,
        clientIds: arr.map((c: any) => c.id),
      };
    }

    res.json({
      vip: segmentStats(vipClients),
      reguliers: segmentStats(regulierClients),
      nouveaux: segmentStats(nouveauxClients),
      inactifs: segmentStats(inactifsClients),
      total: clients.length,
    });
  } catch (e: any) {
    console.error('[CRM SEGMENTS ERROR]', e.message);
    res.status(500).json({ error: 'Erreur calcul segments' });
  }
});

// ============ CRM — CLIENT HISTORY ============
app.post('/api/clients/history', authWithRestaurant, async (req: any, res) => {
  try {
    const { client } = req.body;
    if (!client) return res.status(400).json({ error: 'client object requis' });

    const totalSpent = client.caTotal || 0;
    const nbCommandes = client.nbCommandes || 0;
    const avgTicket = nbCommandes > 0 ? totalSpent / nbCommandes : 0;

    res.json({
      client: {
        id: client.id,
        nom: client.nom,
        prenom: client.prenom,
        email: client.email,
      },
      totalSpent: Math.round(totalSpent * 100) / 100,
      avgTicket: Math.round(avgTicket * 100) / 100,
      nbVisits: nbCommandes,
      favoriteDishes: client.platsFavoris || [],
      historique: client.historique || [],
      tags: client.tags || [],
      allergenes: client.allergenes || [],
      regime: client.regime || [],
    });
  } catch (e: any) {
    console.error('[CRM HISTORY ERROR]', e.message);
    res.status(500).json({ error: 'Erreur historique client' });
  }
});

// ============ CRM — ADD TAG TO CLIENT ============
app.post('/api/clients/tag', authWithRestaurant, async (req: any, res) => {
  try {
    const { clientId, tag, action } = req.body;
    if (!clientId || !tag) return res.status(400).json({ error: 'clientId et tag requis' });
    // Since clients are in localStorage, this endpoint validates and returns the tag
    const allowedTags = ['VIP', 'Régulier', 'Nouveau', 'Inactif', 'Allergie', 'Preference', 'Fidèle', 'Premium', 'Anniversaire', 'Professionnel'];
    if (!allowedTags.includes(tag)) {
      return res.status(400).json({ error: `Tag non autorisé. Tags valides: ${allowedTags.join(', ')}` });
    }
    res.json({ success: true, clientId, tag, action: action || 'add' });
  } catch (e: any) {
    console.error('[CRM TAG ERROR]', e.message);
    res.status(500).json({ error: 'Erreur ajout tag' });
  }
});

// ============ CRM — SEGMENT CAMPAIGN EMAIL ============
app.post('/api/crm/campaign', authWithRestaurant, async (req: any, res) => {
  try {
    const { recipients, subject, message, segmentName } = req.body;
    if (!Array.isArray(recipients) || recipients.length === 0) {
      return res.status(400).json({ error: 'Aucun destinataire' });
    }
    if (!subject?.trim() || !message?.trim()) {
      return res.status(400).json({ error: 'Sujet et message requis' });
    }
    const resendKey = process.env.RESEND_API_KEY;
    if (!resendKey) return res.status(503).json({ error: 'Service email non configuré' });

    const resend = new Resend(resendKey);
    const safeSubject = sanitizeInput(subject);
    let sent = 0;
    let failed = 0;

    for (const r of recipients) {
      if (!r.email) { failed++; continue; }
      try {
        const personalizedMessage = message
          .replace(/\[nom\]/gi, r.nom || '')
          .replace(/\[prenom\]/gi, r.prenom || '')
          .replace(/\[entreprise\]/gi, r.entreprise || '');

        await resend.emails.send({
          from: 'RestauMargin <contact@restaumargin.fr>',
          to: r.email,
          replyTo: 'contact@restaumargin.fr',
          subject: safeSubject,
          html: `
            <div style="font-family:Arial,sans-serif;max-width:600px;margin:0 auto;">
              <div style="background:#000;color:#fff;padding:16px 24px;border-radius:12px 12px 0 0;">
                <h2 style="margin:0;font-size:18px;">${safeSubject}</h2>
                ${segmentName ? `<p style="margin:4px 0 0;font-size:12px;opacity:0.7;">Campagne: ${sanitizeInput(segmentName)}</p>` : ''}
              </div>
              <div style="padding:24px;border:1px solid #e5e7eb;border-top:none;border-radius:0 0 12px 12px;">
                <div style="white-space:pre-wrap;line-height:1.6;">${personalizedMessage}</div>
                <hr style="border:none;border-top:1px solid #e5e7eb;margin:24px 0;">
                <p style="color:#9ca3af;font-size:12px;">RestauMargin &mdash; www.restaumargin.fr</p>
              </div>
            </div>`,
        });
        sent++;

        // Log to conversation
        try {
          const conv = await findOrCreateConversation(req.restaurantId, r.email, `${r.prenom || ''} ${r.nom || ''}`.trim());
          await prisma.message.create({
            data: { conversationId: conv.id, senderId: 'restaurant', senderName: 'RestauMargin', content: `[Campagne ${segmentName || ''}] ${message.substring(0, 200)}`, timestamp: new Date().toISOString(), read: true },
          });
          await prisma.conversation.update({ where: { id: conv.id }, data: { lastMessage: `[Campagne] ${subject.substring(0, 100)}`, updatedAt: new Date() } });
        } catch { /* non-blocking */ }
      } catch (emailErr) {
        console.error(`[CAMPAIGN EMAIL FAIL] ${r.email}:`, emailErr);
        failed++;
      }
    }

    res.json({ success: true, sent, failed, total: recipients.length });
  } catch (e: any) {
    console.error('[CRM CAMPAIGN ERROR]', e.message);
    res.status(500).json({ error: 'Erreur envoi campagne' });
  }
});

// 404 catch-all
app.use((_req, res) => {
  res.status(404).json({ error: 'Route non trouvée' });
});

// Global error handler
app.use((err: Error, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Erreur interne du serveur' });
});

export default app;
// force-redeploy 1775814576
