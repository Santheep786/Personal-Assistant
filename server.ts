import 'dotenv/config';
import express from 'express';
import type { Request, Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { GoogleGenAI } from '@google/genai';
import {
  computeAtmIv,
  computeExpiryLevels,
  computeOiProfile,
  computeRegimeHealth,
  computeTechnicalIndicators,
  computeVolatilitySummary,
  emaSeries,
  evaluateConditionAst,
  rsiWilder,
  runDeterministicBacktest,
  screenButterflies,
  smaLast,
  validateConditionAst,
  type BacktestSignal,
  type OhlcBar,
  type OptionChainRow,
  type SeriesData,
} from './serverQuantMath.ts';

const PORT = Number(process.env.PORT || 3000);
const DATA_DIR = path.resolve(process.cwd(), '.ledger-data');
const QUANT_FILE = path.join(DATA_DIR, 'quant-portfolio.json');
const STRATEGIES_FILE = path.join(DATA_DIR, 'strategies.json');
const CONDITIONS_FILE = path.join(DATA_DIR, 'conditions.json');

fs.mkdirSync(DATA_DIR, { recursive: true });

function readJsonStore<T>(filePath: string, fallback: T): T {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    const raw = fs.readFileSync(filePath, 'utf-8');
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStore<T>(filePath: string, value: T): void {
  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Invalid store path');
  }
  fs.writeFileSync(resolved, JSON.stringify(value, null, 2), 'utf-8');
}

function envStr(name: string): string {
  return String(process.env[name] || '').trim();
}

function getAiClient(): GoogleGenAI {
  const apiKey = envStr('GEMINI_API_KEY');
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('GEMINI_API_KEY is not configured in Settings > Secrets.');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

// --- Quant / Strategy / Condition Seed Defaults ---
interface QuantHolding {
  id: string;
  account: string;
  symbol: string;
  name: string;
  asset_type: string;
  quantity: number;
  average_cost: number;
  current_price: number | null;
  price_date: string;
  sector: string;
}

interface QuantTransaction {
  id: string;
  date: string;
  type: 'BUY' | 'SELL' | 'DIVIDEND' | 'SPLIT' | 'BONUS';
  symbol: string;
  asset_type: string;
  quantity: number;
  price: number;
  fees: number;
  account: string;
  notes?: string;
}

interface QuantCashFlow {
  id: string;
  date: string;
  type: 'CONTRIBUTION' | 'WITHDRAWAL' | 'DIVIDEND';
  amount: number;
  account: string;
  notes?: string;
}

interface QuantStore {
  holdings: QuantHolding[];
  transactions: QuantTransaction[];
  cash_flows: QuantCashFlow[];
}

interface StrategyDef {
  name: string;
  slug: string;
  version: number;
  kind: 'equity' | 'options';
  screen_mode?: 'criteria_only' | 'scored';
  criteria_description?: string;
  universe: { screen: string };
  regime_rules: { bull: string; neutral: string; bear: string };
  setups: string[];
  entry_rules: { method: string };
  stop_rules: { method: string };
  target_rules: { method: string };
  position_sizing: { method: string; risk_per_trade_pct: number; max_position_pct: number };
  risk_limits: { max_open_positions: number; max_total_open_risk_pct: number; max_positions_per_sector: number; max_drawdown_pct: number };
  time_stop: { sessions: number; no_progress_sessions?: number };
  options_config?: {
    underlying: string;
    strategy_type: string;
    max_expiry_days: number;
    target_regime: string;
    min_reward_risk: number;
    max_loss_inr: number;
    min_oi: number;
  };
  assumptions: string[];
  updatedAt: string;
}

interface ConditionDef {
  name: string;
  description: string;
  condition: Record<string, unknown>;
  updatedAt: string;
}

const DEFAULT_STRATEGIES: StrategyDef[] = [
  {
    name: 'Trend Pullback',
    slug: 'trend-pullback',
    version: 1,
    kind: 'equity',
    screen_mode: 'scored',
    universe: { screen: 'nifty_500' },
    regime_rules: { bull: 'full-risk', neutral: 'half-risk', bear: 'no-new-longs' },
    setups: ['ema20_pullback', 'stage2_continuation'],
    entry_rules: { method: 'buy-stop' },
    stop_rules: { method: 'structure' },
    target_rules: { method: 'scale-trail' },
    position_sizing: { method: 'atr_risk', risk_per_trade_pct: 1.0, max_position_pct: 12 },
    risk_limits: { max_open_positions: 8, max_total_open_risk_pct: 5, max_positions_per_sector: 2, max_drawdown_pct: 10 },
    time_stop: { sessions: 18, no_progress_sessions: 7 },
    assumptions: ['Research-only EOD screening; never auto-executes broker orders.'],
    updatedAt: new Date().toISOString(),
  },
  {
    name: 'EMA50 Criteria Screen',
    slug: 'ema50-criteria-screen',
    version: 1,
    kind: 'equity',
    screen_mode: 'criteria_only',
    criteria_description: 'Close price above 50-day EMA with minimum 50 daily sessions.',
    universe: { screen: 'nifty_500' },
    regime_rules: { bull: 'full-risk', neutral: 'full-risk', bear: 'half-risk' },
    setups: ['above_ema50'],
    entry_rules: { method: 'close_trigger' },
    stop_rules: { method: 'ema50_close' },
    target_rules: { method: 'trailing_atr' },
    position_sizing: { method: 'equal_weight', risk_per_trade_pct: 1.0, max_position_pct: 10 },
    risk_limits: { max_open_positions: 10, max_total_open_risk_pct: 6, max_positions_per_sector: 3, max_drawdown_pct: 12 },
    time_stop: { sessions: 20 },
    assumptions: ['Requires >= 50 valid daily candles per constituent.'],
    updatedAt: new Date().toISOString(),
  },
  {
    name: 'Nifty 50 Butterfly Weekly',
    slug: 'nifty-50-butterfly-weekly',
    version: 1,
    kind: 'options',
    universe: { screen: 'nifty_50_options' },
    regime_rules: { bull: 'call-butterfly', neutral: 'iron-butterfly', bear: 'put-butterfly' },
    setups: ['low_iv_range_bound'],
    entry_rules: { method: 'limit_spread' },
    stop_rules: { method: 'max_debit_risk' },
    target_rules: { method: '50_pct_max_profit' },
    position_sizing: { method: 'defined_risk', risk_per_trade_pct: 1.5, max_position_pct: 5 },
    risk_limits: { max_open_positions: 2, max_total_open_risk_pct: 3, max_positions_per_sector: 2, max_drawdown_pct: 6 },
    time_stop: { sessions: 5 },
    options_config: {
      underlying: 'NIFTY 50',
      strategy_type: 'Balanced Butterfly',
      max_expiry_days: 28,
      target_regime: 'Neutral / Range-bound',
      min_reward_risk: 2.0,
      max_loss_inr: 6500,
      min_oi: 500000,
    },
    assumptions: ['Excludes brokerage, STT, slippage, and margin fluctuations. Research only.'],
    updatedAt: new Date().toISOString(),
  },
];

const DEFAULT_CONDITIONS: ConditionDef[] = [
  {
    name: 'trend-pullback',
    description: 'Price above EMA50, EMA20 > EMA50, RSI(14) between 35 and 55',
    condition: {
      all: [
        { expr: 'close > ema(50)' },
        { expr: 'ema(20) > ema(50)' },
        { expr: 'rsi(14) between [35, 55]' },
      ],
    },
    updatedAt: new Date().toISOString(),
  },
];

// Simple TTL cache for MFAPI.in lookups
const mfCache = new Map<string, { expiresAt: number; payload: unknown }>();

const BROKER_SESSIONS_FILE = path.join(DATA_DIR, 'broker-sessions.json');

interface BrokerSessionRecord {
  accessToken?: string | null;
  disconnected?: boolean;
  userName?: string;
  verified?: boolean;
  lastError?: string;
  updatedAt?: string;
}

interface PendingStateRecord {
  broker: 'zerodha' | 'upstox';
  redirectUri: string;
  expiresAt: number;
}

interface BrokerSessionsStore {
  zerodha: BrokerSessionRecord;
  upstox: BrokerSessionRecord;
  pendingStates: Record<string, PendingStateRecord>;
}

const brokerStore: BrokerSessionsStore = (() => {
  const saved = readJsonStore<Partial<BrokerSessionsStore>>(BROKER_SESSIONS_FILE, {});
  return {
    zerodha: saved.zerodha || {},
    upstox: saved.upstox || {},
    pendingStates: saved.pendingStates || {},
  };
})();

const persistBrokerStore = () => {
  try {
    writeJsonStore(BROKER_SESSIONS_FILE, brokerStore);
  } catch {
    // non-fatal if disk write fails temporarily
  }
};

const setBrokerSessionToken = (broker: 'zerodha' | 'upstox', accessToken: string, userName = '') => {
  brokerStore[broker] = {
    accessToken,
    disconnected: false,
    userName,
    verified: true,
    lastError: '',
    updatedAt: new Date().toISOString(),
  };
  persistBrokerStore();
};

const clearBrokerSession = (broker: 'zerodha' | 'upstox', disconnected: boolean, lastError = '') => {
  brokerStore[broker] = {
    accessToken: null,
    disconnected,
    userName: '',
    verified: false,
    lastError,
    updatedAt: new Date().toISOString(),
  };
  persistBrokerStore();
};

const updateBrokerVerification = (broker: 'zerodha' | 'upstox', verified: boolean, userName = '', lastError = '') => {
  brokerStore[broker] = {
    ...brokerStore[broker],
    verified,
    userName: verified ? userName || brokerStore[broker].userName || '' : '',
    lastError,
    updatedAt: new Date().toISOString(),
  };
  persistBrokerStore();
};

const getZerodhaAccessToken = () => {
  const rec = brokerStore.zerodha;
  if (rec.disconnected) return '';
  if (rec.accessToken) return rec.accessToken;
  return envStr('ZERODHA_ACCESS_TOKEN');
};

const getUpstoxAccessToken = () => {
  const rec = brokerStore.upstox;
  if (rec.disconnected) return '';
  if (rec.accessToken) return rec.accessToken;
  return envStr('UPSTOX_ACCESS_TOKEN');
};

const getAppBaseUrl = (): string => {
  const raw = envStr('APP_URL');
  if (raw && raw !== 'MY_APP_URL' && /^https?:\/\//i.test(raw)) {
    return raw.replace(/\/+$/, '');
  }
  return `http://localhost:${PORT}`;
};

const getRequestBaseUrl = (req?: Request): string => {
  const host = req?.get('x-forwarded-host') || req?.get('host');
  if (host) {
    const proto = req?.get('x-forwarded-proto')?.split(',')[0]?.trim() || req?.protocol || 'https';
    if (/^https?$/i.test(proto) && !/^(0\.0\.0\.0|127\.0\.0\.1|localhost)(:\d+)?$/i.test(host)) {
      return `${proto}://${host}`;
    }
  }
  return getAppBaseUrl();
};

const getHostedCallbackUrl = (broker: 'zerodha' | 'upstox', req?: Request) => {
  return `${getRequestBaseUrl(req)}/api/${broker}/callback`;
};

const getZerodhaCallbackUrl = (req?: Request) => {
  const explicit = envStr('ZERODHA_REDIRECT_URI');
  if (explicit && /^https?:\/\//i.test(explicit)) return explicit;
  return getHostedCallbackUrl('zerodha', req);
};

let upstoxRedirectCache: {
  apiKey: string;
  callbackUrl: string;
  hostedAccepted: boolean;
  expiresAt: number;
} | null = null;

async function probeUpstoxRedirectUri(apiKey: string, redirectUri: string): Promise<boolean> {
  try {
    const qs = new URLSearchParams({
      client_id: apiKey,
      redirect_uri: redirectUri,
      response_type: 'code',
      state: 'probe',
    });
    const probe = await fetch(`https://api.upstox.com/v2/login/authorization/dialog?${qs.toString()}`, {
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    // Upstox returns 302 redirect to login.upstox.com when client_id + redirect_uri match the app registration
    return probe.status >= 300 && probe.status < 400;
  } catch {
    return false;
  }
}

async function resolveUpstoxCallbackUrl(
  apiKey: string,
  req?: Request,
  forceRefresh = false
): Promise<{ callbackUrl: string; hostedAccepted: boolean }> {
  const hosted = getHostedCallbackUrl('upstox', req);
  if (
    !forceRefresh &&
    upstoxRedirectCache &&
    upstoxRedirectCache.apiKey === apiKey &&
    upstoxRedirectCache.expiresAt > Date.now()
  ) {
    return {
      callbackUrl: upstoxRedirectCache.callbackUrl,
      hostedAccepted: upstoxRedirectCache.hostedAccepted,
    };
  }

  const candidates: string[] = [hosted];
  const appHosted = `${getAppBaseUrl()}/api/upstox/callback`;
  if (!candidates.includes(appHosted)) candidates.push(appHosted);

  const explicit = envStr('UPSTOX_REDIRECT_URI');
  if (explicit && /^https?:\/\//i.test(explicit) && !candidates.includes(explicit)) {
    candidates.push(explicit);
  }
  const fallbacks = [
    'http://127.0.0.1:8787/api/upstox/callback',
    'http://localhost:8787/api/upstox/callback',
    'http://127.0.0.1:3000/api/upstox/callback',
    'http://localhost:3000/api/upstox/callback',
  ];
  for (const fb of fallbacks) {
    if (!candidates.includes(fb)) candidates.push(fb);
  }

  for (const candidate of candidates) {
    const ok = await probeUpstoxRedirectUri(apiKey, candidate);
    if (ok) {
      const hostedAccepted = candidate === hosted || candidate === appHosted;
      upstoxRedirectCache = {
        apiKey,
        callbackUrl: candidate,
        hostedAccepted,
        expiresAt: Date.now() + 60 * 1000,
      };
      return { callbackUrl: candidate, hostedAccepted };
    }
  }

  const fallback = explicit && /^https?:\/\//i.test(explicit) ? explicit : hosted;
  return { callbackUrl: fallback, hostedAccepted: false };
}

function pruneExpiredStates() {
  const now = Date.now();
  let changed = false;
  for (const [k, v] of Object.entries(brokerStore.pendingStates)) {
    if (!v || v.expiresAt <= now) {
      delete brokerStore.pendingStates[k];
      changed = true;
    }
  }
  if (changed) persistBrokerStore();
}

function setPendingState(state: string, record: PendingStateRecord) {
  pruneExpiredStates();
  brokerStore.pendingStates[state] = record;
  persistBrokerStore();
}

function consumePendingState(state: string): PendingStateRecord | undefined {
  pruneExpiredStates();
  const record = brokerStore.pendingStates[state];
  if (record) {
    delete brokerStore.pendingStates[state];
    persistBrokerStore();
  }
  return record;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function getAllowedServerEmails(): Set<string> | null {
  const raw = [envStr('OWNER_EMAIL'), envStr('ALLOWED_USER_EMAILS')]
    .filter(Boolean)
    .join(',');
  if (!raw.trim()) return null;
  const list = raw
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter((e) => e.includes('@'));
  return list.length > 0 ? new Set(list) : null;
}

const verifiedGoogleTokenCache = new Map<string, { email: string; expiresAt: number }>();

async function verifyGoogleBearerToken(token: string): Promise<{ ok: true; email: string } | { ok: false; status: number; message: string }> {
  const clean = token.trim();
  if (!clean || clean.length < 16) {
    return { ok: false, status: 401, message: 'Sign in with Google to use AI, broker, and workspace write endpoints.' };
  }
  const key = crypto.createHash('sha256').update(clean).digest('hex');
  const cached = verifiedGoogleTokenCache.get(key);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, email: cached.email };
  }

  try {
    const resp = await fetch(`https://oauth2.googleapis.com/tokeninfo?access_token=${encodeURIComponent(clean)}`, {
      signal: AbortSignal.timeout(4500),
    });
    if (!resp.ok) {
      verifiedGoogleTokenCache.delete(key);
      return { ok: false, status: 401, message: 'Google session expired. Click Connect Sheets to sign in again.' };
    }
    const info = (await resp.json()) as { email?: string; email_verified?: string | boolean; expires_in?: string | number };
    const email = String(info.email || '').trim().toLowerCase();
    const verified = info.email_verified === true || String(info.email_verified).toLowerCase() === 'true';
    if (!email || !verified) {
      return { ok: false, status: 401, message: 'Verified Google account required.' };
    }
    const allowed = getAllowedServerEmails();
    if (allowed && !allowed.has(email)) {
      return { ok: false, status: 403, message: 'This Google account is not authorized for server actions.' };
    }
    const expiresSec = Math.min(300, Math.max(30, Number(info.expires_in) || 180));
    if (verifiedGoogleTokenCache.size > 200) {
      verifiedGoogleTokenCache.clear();
    }
    verifiedGoogleTokenCache.set(key, { email, expiresAt: Date.now() + expiresSec * 1000 });
    return { ok: true, email };
  } catch {
    return { ok: false, status: 401, message: 'Unable to verify Google sign-in session. Please reconnect Google Sheets.' };
  }
}

const requireVerifiedGoogleUser = async (req: Request, res: Response, next: () => void) => {
  const authHeader = String(req.headers.authorization || '').trim();
  const token = authHeader.toLowerCase().startsWith('bearer ') ? authHeader.slice(7).trim() : '';
  const result = await verifyGoogleBearerToken(token);
  if (!result.ok) {
    return res.status(result.status).json({ error: result.message });
  }
  (req as Request & { userEmail?: string }).userEmail = result.email;
  next();
};

function istTodayISO(): string {
  const ist = new Date(Date.now() + 330 * 60 * 1000);
  return ist.toISOString().slice(0, 10);
}

function renderOAuthCallbackHtml(
  payload: {
    type: 'OAUTH_AUTH_SUCCESS';
    broker: 'zerodha' | 'upstox';
    ok: boolean;
    message: string;
  },
  targetOrigin?: string
): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const safeOrigin = JSON.stringify(targetOrigin || '').replace(/</g, '\\u003c');
  const safeText = escapeHtml(payload.message);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Ledger Broker Connection</title>
    <style>
      body { font-family: system-ui, -apple-system, sans-serif; background: #FAF8F3; color: #192231; display: flex; align-items: center; justify-content: center; min-height: 100vh; margin: 0; padding: 24px; }
      .card { background: #fff; border: 1px solid #E4DDD0; border-radius: 12px; padding: 24px; max-width: 420px; text-align: center; }
      a { color: #2F6647; font-weight: 600; text-decoration: none; }
    </style>
  </head>
  <body>
    <div class="card">
      <p>${safeText}</p>
      <p><a href="/">Return to Ledger</a></p>
    </div>
    <script>
      (function () {
        var data = ${safeJson};
        var targetOrigin = ${safeOrigin} || window.location.origin;
        if (window.opener && targetOrigin) {
          window.opener.postMessage(data, targetOrigin);
          setTimeout(function () { window.close(); }, 300);
        }
      })();
    </script>
  </body>
</html>`;
}

async function main() {
  const app = express();
  app.set('trust proxy', true);
  app.use(express.json({ limit: '1mb' }));

  // Clean health check
  app.get('/api/health', (_req: Request, res: Response) => {
    const geminiKey = envStr('GEMINI_API_KEY');
    const zTok = getZerodhaAccessToken();
    const uTok = getUpstoxAccessToken();
    res.json({
      ok: true,
      geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
      brokers: {
        zerodha: Boolean(envStr('ZERODHA_API_KEY') && zTok && brokerStore.zerodha.verified !== false),
        upstox: Boolean(envStr('UPSTOX_API_KEY') && uTok && brokerStore.upstox.verified !== false),
      },
    });
  });

  // Enforce verified Google OAuth bearer token on private AI, broker account, portfolio, and write routes
  app.use(
    [
      '/api/ai',
      '/api/portfolio',
      '/api/zerodha/bond-holdings',
      '/api/zerodha/mf-holdings',
      '/api/upstox/analysis',
      '/api/upstox/options-expiries',
      '/api/upstox/options-health',
      '/api/brokers/:broker/complete-redirect',
      '/api/brokers/:broker/disconnect',
      '/api/quant-portfolio',
      '/api/quant-portfolio/holdings',
      '/api/quant-portfolio/holdings/:id',
      '/api/quant-portfolio/stock-health',
      '/api/swing/daily',
      '/api/swing/live-screen',
      '/api/swing/backtest',
    ],
    requireVerifiedGoogleUser
  );
  app.use(['/api/strategies', '/api/strategies/:name', '/api/conditions', '/api/conditions/:name'], (req, res, next) => {
    if (req.method === 'GET') return next();
    return requireVerifiedGoogleUser(req, res, next);
  });

  // --- Server-Side Gemini AI Endpoint ---
  const parseAiError = (error: unknown): { status: number; message: string; retryable: boolean } => {
    const rawMsg = error instanceof Error ? error.message : String(error || 'AI generation failed');
    let parsedStatus = (error as { status?: number })?.status || 500;
    let cleanMessage = rawMsg;

    // Extract nested Google GenAI JSON error payload when present
    const jsonStart = rawMsg.indexOf('{');
    if (jsonStart !== -1) {
      try {
        const parsed = JSON.parse(rawMsg.slice(jsonStart)) as {
          error?: { code?: number; message?: string; status?: string };
        };
        if (parsed?.error) {
          if (typeof parsed.error.code === 'number') parsedStatus = parsed.error.code;
          if (parsed.error.message) cleanMessage = parsed.error.message;
        }
      } catch {
        // leave cleanMessage as rawMsg
      }
    }

    if (/not configured/i.test(cleanMessage)) {
      return { status: 503, message: cleanMessage, retryable: false };
    }
    const retryable =
      parsedStatus === 429 ||
      parsedStatus === 503 ||
      /high demand|unavailable|resource_exhausted|rate limit|temporarily/i.test(cleanMessage);
    const httpStatus =
      parsedStatus === 400 || parsedStatus === 401 || parsedStatus === 403 || parsedStatus === 429 || parsedStatus === 503
        ? parsedStatus
        : retryable
          ? 503
          : 500;
    return { status: httpStatus, message: cleanMessage, retryable };
  };

  app.post('/api/ai', async (req: Request, res: Response) => {
    try {
      const body = (req.body || {}) as {
        system?: string;
        prompt?: string;
        messages?: Array<{ role?: string; content?: string }>;
        model?: string;
      };
      const promptText =
        typeof body.prompt === 'string' && body.prompt.trim()
          ? body.prompt.trim()
          : Array.isArray(body.messages)
            ? body.messages
                .map((m) => `${String(m.role || 'user').toUpperCase()}: ${String(m.content || '')}`)
                .join('\n\n')
                .trim()
            : '';

      if (!promptText) {
        return res.status(400).json({ error: 'Prompt or messages required.' });
      }
      if (promptText.length > 30000) {
        return res.status(400).json({ error: 'Prompt exceeds maximum allowed length.' });
      }

      const ai = getAiClient();
      const candidates = ['gemini-4-hydrogen', 'gemini-4-hydrogen', 'gemini-3.1-flash-lite'] as const;
      let lastError: unknown;

      for (let i = 0; i < candidates.length; i++) {
        const model = candidates[i];
        try {
          const response = await ai.models.generateContent({
            model,
            contents: promptText,
            config: body.system
              ? { systemInstruction: String(body.system).slice(0, 6000) }
              : undefined,
          });
          const text = response.text || '';
          return res.json({
            model,
            text,
            content: [{ type: 'text', text }],
          });
        } catch (err) {
          lastError = err;
          const info = parseAiError(err);
          if (!info.retryable || i === candidates.length - 1) {
            return res.status(info.status).json({ error: info.message });
          }
          const delayMs = 500 * (i + 1) + Math.floor(Math.random() * 200);
          await new Promise((resolve) => setTimeout(resolve, delayMs));
        }
      }

      const finalInfo = parseAiError(lastError);
      res.status(finalInfo.status).json({ error: finalInfo.message });
    } catch (error) {
      const info = parseAiError(error);
      res.status(info.status).json({ error: info.message });
    }
  });

  // --- MFAPI.in Proxy (avoids browser CORS issues and validates scheme codes) ---
  app.get('/api/mf/search', async (req: Request, res: Response) => {
    try {
      const q = String(req.query.q || '').trim();
      if (q.length < 2 || q.length > 80) {
        return res.status(400).json({ error: 'Provide a mutual fund query between 2 and 80 characters.' });
      }
      const cacheKey = `search:${q.toLowerCase()}`;
      const cached = mfCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return res.json(cached.payload);
      }
      const upstream = await fetch(`https://api.mfapi.in/mf/search?q=${encodeURIComponent(q)}`, {
        signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `MFAPI search failed (HTTP ${upstream.status})` });
      }
      const payload = await upstream.json();
      mfCache.set(cacheKey, { expiresAt: Date.now() + 15 * 60 * 1000, payload });
      res.json(payload);
    } catch (error) {
      res.status(502).json({ error: error instanceof Error ? error.message : 'MF search unavailable' });
    }
  });

  app.get('/api/mf/:schemeCode', async (req: Request, res: Response) => {
    try {
      const schemeCode = String(req.params.schemeCode || '').trim();
      if (!/^\d{4,10}$/.test(schemeCode)) {
        return res.status(400).json({ error: 'Scheme code must be 4 to 10 digits.' });
      }
      const cacheKey = `scheme:${schemeCode}`;
      const cached = mfCache.get(cacheKey);
      if (cached && cached.expiresAt > Date.now()) {
        return res.json(cached.payload);
      }
      const upstream = await fetch(`https://api.mfapi.in/mf/${schemeCode}`, {
        signal: AbortSignal.timeout(10000),
      });
      if (!upstream.ok) {
        return res.status(upstream.status).json({ error: `MFAPI lookup failed (HTTP ${upstream.status})` });
      }
      const payload = await upstream.json();
      mfCache.set(cacheKey, { expiresAt: Date.now() + 15 * 60 * 1000, payload });
      res.json(payload);
    } catch (error) {
      res.status(502).json({ error: error instanceof Error ? error.message : 'MF NAV lookup unavailable' });
    }
  });

  // --- Broker Status, Connectivity Check, OAuth Connection & Live Holdings (never exposes tokens/secrets) ---
  const exchangeZerodhaToken = async (requestToken: string) => {
    const apiKey = envStr('ZERODHA_API_KEY');
    const apiSecret = envStr('ZERODHA_API_SECRET');
    if (!apiKey || !apiSecret) {
      return { ok: false as const, status: 503, message: 'Zerodha API credentials are not configured on the server.' };
    }
    const checksum = crypto.createHash('sha256').update(`${apiKey}${requestToken}${apiSecret}`).digest('hex');
    const tokenRes = await fetch('https://api.kite.trade/session/token', {
      method: 'POST',
      headers: {
        'X-Kite-Version': '3',
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({
        api_key: apiKey,
        request_token: requestToken,
        checksum,
      }),
      signal: AbortSignal.timeout(12000),
    });
    const json = (await tokenRes.json().catch(() => ({}))) as {
      data?: { access_token?: string; user_name?: string; user_id?: string };
      message?: string;
    };
    const accessToken = json.data?.access_token;
    if (!tokenRes.ok || !accessToken) {
      return {
        ok: false as const,
        status: 400,
        message: json.message || `Zerodha token exchange failed (HTTP ${tokenRes.status}).`,
      };
    }
    const userName = String(json.data?.user_name || json.data?.user_id || '');
    setBrokerSessionToken('zerodha', accessToken, userName);
    return { ok: true as const, status: 200, userName };
  };

  const exchangeUpstoxCode = async (code: string, redirectCandidates: string[]) => {
    const apiKey = envStr('UPSTOX_API_KEY');
    const apiSecret = envStr('UPSTOX_API_SECRET');
    if (!apiKey || !apiSecret) {
      return { ok: false as const, status: 503, message: 'Upstox API credentials are not configured on the server.' };
    }
    const tried = new Set<string>();
    let lastError = 'Upstox token exchange failed.';
    for (const redirectUri of redirectCandidates) {
      if (!redirectUri || tried.has(redirectUri)) continue;
      tried.add(redirectUri);
      const tokenRes = await fetch('https://api.upstox.com/v2/login/authorization/token', {
        method: 'POST',
        headers: {
          Accept: 'application/json',
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams({
          code,
          client_id: apiKey,
          client_secret: apiSecret,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: string;
        user_name?: string;
        user_id?: string;
        errors?: Array<{ message?: string; errorCode?: string; error_code?: string }>;
      };
      const accessToken = json.access_token;
      if (tokenRes.ok && accessToken) {
        const userName = String(json.user_name || json.user_id || '');
        setBrokerSessionToken('upstox', accessToken, userName);
        return { ok: true as const, status: 200, userName, usedRedirectUri: redirectUri };
      }
      lastError = json.errors?.[0]?.message || `Upstox token exchange failed (HTTP ${tokenRes.status}).`;
      const errCode = json.errors?.[0]?.errorCode || json.errors?.[0]?.error_code || '';
      const isRedirectMismatch = errCode === 'UDAPI100068' || /redirect/i.test(lastError);
      if (!isRedirectMismatch) {
        return { ok: false as const, status: 400, message: lastError };
      }
    }
    return { ok: false as const, status: 400, message: lastError };
  };

  const extractRedirectInput = (rawInput: string, broker: 'zerodha' | 'upstox') => {
    const cleaned = rawInput.trim();
    let parsedUrl: URL | null = null;
    let extractedTokenOrCode = '';
    let detectedBroker: 'zerodha' | 'upstox' | null = null;

    if (/^https?:\/\//i.test(cleaned)) {
      try {
        parsedUrl = new URL(cleaned);
      } catch {
        return { error: 'Invalid URL. Copy the full address from the popup browser bar.' };
      }
    } else if (/^(localhost|127\.0\.0\.1|[a-z0-9.-]+\.[a-z]{2,})(:\d+)?(\/|\?)/i.test(cleaned)) {
      const scheme = /^(localhost|127\.0\.0\.1)/i.test(cleaned) ? 'http://' : 'https://';
      try {
        parsedUrl = new URL(`${scheme}${cleaned}`);
      } catch {
        return { error: 'Invalid callback URL format.' };
      }
    } else if (cleaned.includes('?')) {
      const queryPart = cleaned.slice(cleaned.indexOf('?') + 1);
      const qs = new URLSearchParams(queryPart);
      if (qs.get('request_token')) {
        detectedBroker = 'zerodha';
        extractedTokenOrCode = (qs.get('request_token') || '').trim();
      } else if (qs.get('code')) {
        detectedBroker = 'upstox';
        extractedTokenOrCode = (qs.get('code') || '').trim();
      }
    } else if (cleaned.includes('request_token=') || cleaned.includes('code=')) {
      const qs = new URLSearchParams(cleaned.replace(/^\?/, ''));
      if (qs.get('request_token')) {
        detectedBroker = 'zerodha';
        extractedTokenOrCode = (qs.get('request_token') || '').trim();
      } else if (qs.get('code')) {
        detectedBroker = 'upstox';
        extractedTokenOrCode = (qs.get('code') || '').trim();
      }
    } else {
      extractedTokenOrCode = cleaned;
    }

    if (parsedUrl) {
      if (parsedUrl.searchParams.get('request_token')) detectedBroker = 'zerodha';
      else if (parsedUrl.searchParams.get('code')) detectedBroker = 'upstox';
    }

    const effectiveBroker = detectedBroker || broker;
    const tokenOrCode = parsedUrl
      ? (effectiveBroker === 'zerodha'
          ? parsedUrl.searchParams.get('request_token') || ''
          : parsedUrl.searchParams.get('code') || ''
        ).trim()
      : extractedTokenOrCode;
    const state = parsedUrl ? (parsedUrl.searchParams.get('state') || '').trim() : '';

    return { parsedUrl, tokenOrCode, state, effectiveBroker };
  };

  app.get('/api/brokers', async (req: Request, res: Response) => {
    const zerodhaKey = envStr('ZERODHA_API_KEY');
    const zerodhaToken = getZerodhaAccessToken();
    const upstoxKey = envStr('UPSTOX_API_KEY');
    const upstoxToken = getUpstoxAccessToken();
    const upstoxConfigured = Boolean(upstoxKey && envStr('UPSTOX_API_SECRET'));
    const upstoxResolved = upstoxConfigured
      ? await resolveUpstoxCallbackUrl(upstoxKey, req)
      : { callbackUrl: getHostedCallbackUrl('upstox', req), hostedAccepted: false };

    const status = {
      zerodha: {
        configured: Boolean(zerodhaKey && envStr('ZERODHA_API_SECRET')),
        connected: false,
        userName: '',
        callbackUrl: getZerodhaCallbackUrl(req),
        hostedCallbackUrl: getHostedCallbackUrl('zerodha', req),
        usesLocalRedirect: /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(getZerodhaCallbackUrl(req)),
        note: 'Connect your Zerodha Kite account using server-configured Kite Connect credentials.',
      },
      upstox: {
        configured: upstoxConfigured,
        connected: false,
        userName: '',
        callbackUrl: upstoxResolved.callbackUrl,
        hostedCallbackUrl: getHostedCallbackUrl('upstox', req),
        hostedCallbackAccepted: upstoxResolved.hostedAccepted,
        usesLocalRedirect: /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(upstoxResolved.callbackUrl),
        note: 'Connect your Upstox account using server-configured Upstox OAuth credentials.',
      },
    };

    if (zerodhaKey && zerodhaToken) {
      try {
        const r = await fetch('https://api.kite.trade/user/profile', {
          headers: {
            'X-Kite-Version': '3',
            Authorization: `token ${zerodhaKey}:${zerodhaToken}`,
          },
          signal: AbortSignal.timeout(6000),
        });
        const json = (await r.json().catch(() => ({}))) as {
          data?: { user_name?: string; user_id?: string };
          message?: string;
        };
        if (r.ok) {
          const userName = String(json.data?.user_name || json.data?.user_id || '');
          status.zerodha.connected = true;
          status.zerodha.userName = userName;
          status.zerodha.note = userName ? `Connected as ${userName}.` : 'Connected to Zerodha Kite.';
          updateBrokerVerification('zerodha', true, userName, '');
        } else {
          const errMsg = json.message ? ` (${json.message})` : '';
          status.zerodha.note = `Daily session expired or invalid (HTTP ${r.status}${errMsg}). Click Connect Zerodha Kite to sign in again.`;
          updateBrokerVerification('zerodha', false, '', status.zerodha.note);
        }
      } catch {
        status.zerodha.note = 'Unable to reach Kite profile endpoint.';
        updateBrokerVerification('zerodha', false, '', status.zerodha.note);
      }
    } else if (!status.zerodha.configured) {
      status.zerodha.note = 'Set ZERODHA_API_KEY and ZERODHA_API_SECRET in server environment secrets.';
    } else if (brokerStore.zerodha.disconnected) {
      status.zerodha.note = 'Disconnected for this session. Click Connect Zerodha Kite to sign in.';
    }

    if (upstoxToken) {
      try {
        const r = await fetch('https://api.upstox.com/v2/user/profile', {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${upstoxToken}`,
          },
          signal: AbortSignal.timeout(6000),
        });
        const json = (await r.json().catch(() => ({}))) as {
          data?: { user_name?: string; user_id?: string };
          errors?: Array<{ message?: string }>;
        };
        if (r.ok) {
          const userName = String(json.data?.user_name || json.data?.user_id || '');
          status.upstox.connected = true;
          status.upstox.userName = userName;
          status.upstox.note = userName ? `Connected as ${userName}.` : 'Connected to Upstox.';
          updateBrokerVerification('upstox', true, userName, '');
        } else {
          const errMsg = json.errors?.[0]?.message ? ` (${json.errors[0].message})` : '';
          status.upstox.note = `Daily session expired or invalid (HTTP ${r.status}${errMsg}). Click Connect Upstox to sign in again.`;
          updateBrokerVerification('upstox', false, '', status.upstox.note);
        }
      } catch {
        status.upstox.note = 'Unable to reach Upstox profile endpoint.';
        updateBrokerVerification('upstox', false, '', status.upstox.note);
      }
    } else if (!status.upstox.configured) {
      status.upstox.note = 'Set UPSTOX_API_KEY and UPSTOX_API_SECRET in server environment secrets.';
    } else if (brokerStore.upstox.disconnected) {
      status.upstox.note = 'Disconnected for this session. Click Connect Upstox to sign in.';
    }

    res.json(status);
  });

  app.get('/api/brokers/check', async (req: Request, res: Response) => {
    const zerodhaKey = envStr('ZERODHA_API_KEY');
    const zerodhaSecret = envStr('ZERODHA_API_SECRET');
    const zerodhaToken = getZerodhaAccessToken();
    const zerodhaConfigured = Boolean(zerodhaKey && zerodhaSecret);
    const zerodhaHostedCb = getHostedCallbackUrl('zerodha', req);
    const zerodhaActiveCb = getZerodhaCallbackUrl(req);

    const upstoxKey = envStr('UPSTOX_API_KEY');
    const upstoxSecret = envStr('UPSTOX_API_SECRET');
    const upstoxToken = getUpstoxAccessToken();
    const upstoxConfigured = Boolean(upstoxKey && upstoxSecret);
    const upstoxHostedCb = getHostedCallbackUrl('upstox', req);
    const upstoxResolved = upstoxConfigured
      ? await resolveUpstoxCallbackUrl(upstoxKey, req, true)
      : { callbackUrl: upstoxHostedCb, hostedAccepted: false };

    const checkZerodha = async () => {
      let oauthReachable = false;
      let oauthNote = 'Credentials missing';
      if (zerodhaConfigured) {
        try {
          const p = await fetch(
            `https://kite.zerodha.com/connect/login?${new URLSearchParams({ v: '3', api_key: zerodhaKey })}`,
            { redirect: 'manual', signal: AbortSignal.timeout(5000) }
          );
          oauthReachable = p.status >= 200 && p.status < 400;
          oauthNote = oauthReachable
            ? 'Kite login gateway reachable (make sure Kite Developer Console Redirect URL matches Hosted Callback URL).'
            : `Kite login returned HTTP ${p.status}.`;
        } catch {
          oauthNote = 'Unable to reach kite.zerodha.com.';
        }
      }

      let sessionValid = false;
      let holdingsOk = false;
      let mfOk = false;
      let userName = '';
      let sessionNote = zerodhaConfigured ? 'Not signed in today. Click Connect Zerodha Kite.' : 'Credentials not configured.';

      if (zerodhaKey && zerodhaToken) {
        const headers = {
          'X-Kite-Version': '3',
          Authorization: `token ${zerodhaKey}:${zerodhaToken}`,
        };
        try {
          const [profRes, holdRes, mfRes] = await Promise.all([
            fetch('https://api.kite.trade/user/profile', { headers, signal: AbortSignal.timeout(6000) }),
            fetch('https://api.kite.trade/portfolio/holdings', { headers, signal: AbortSignal.timeout(6000) }),
            fetch('https://api.kite.trade/mf/holdings', { headers, signal: AbortSignal.timeout(6000) }),
          ]);
          const profJson = (await profRes.json().catch(() => ({}))) as {
            data?: { user_name?: string; user_id?: string };
            message?: string;
          };
          sessionValid = profRes.ok;
          holdingsOk = holdRes.ok;
          mfOk = mfRes.ok;
          if (profRes.ok) {
            userName = String(profJson.data?.user_name || profJson.data?.user_id || '');
            sessionNote = `Active session verified (${userName || 'Zerodha Kite'}).`;
            updateBrokerVerification('zerodha', true, userName, '');
          } else {
            sessionNote = `Session invalid/expired (HTTP ${profRes.status}${profJson.message ? `: ${profJson.message}` : ''}). Reconnect needed.`;
            updateBrokerVerification('zerodha', false, '', sessionNote);
          }
        } catch {
          sessionNote = 'Unable to reach api.kite.trade.';
        }
      }

      return {
        configured: zerodhaConfigured,
        oauthReachable,
        oauthNote,
        hostedCallbackUrl: zerodhaHostedCb,
        activeCallbackUrl: zerodhaActiveCb,
        sessionValid,
        holdingsOk,
        secondaryOk: mfOk,
        secondaryLabel: 'MF Holdings',
        userName,
        sessionNote,
      };
    };

    const checkUpstox = async () => {
      let oauthReachable = false;
      let oauthNote = 'Credentials missing';
      if (upstoxConfigured) {
        const activeOk = await probeUpstoxRedirectUri(upstoxKey, upstoxResolved.callbackUrl);
        oauthReachable = activeOk;
        if (upstoxResolved.hostedAccepted) {
          oauthNote = 'Upstox login reachable and Hosted Callback URL is accepted for 1-click popup sign-in.';
        } else if (activeOk) {
          oauthNote = `Upstox Developer Console currently rejects the hosted URL (UDAPI100068) and expects ${upstoxResolved.callbackUrl}. Update Upstox Redirect URI to the Hosted Callback URL for 1-click sign-in, or use manual paste after login.`;
        } else {
          oauthNote = 'Upstox rejected tested redirect URIs (UDAPI100068). Copy the Hosted Callback URL into your Upstox Developer app.';
        }
      }

      let sessionValid = false;
      let holdingsOk = false;
      let quotesOk = false;
      let userName = '';
      let sessionNote = upstoxConfigured ? 'Not signed in today. Click Connect Upstox.' : 'Credentials not configured.';

      if (upstoxToken) {
        const headers = {
          Accept: 'application/json',
          Authorization: `Bearer ${upstoxToken}`,
        };
        try {
          const [profRes, holdRes, quoteRes] = await Promise.all([
            fetch('https://api.upstox.com/v2/user/profile', { headers, signal: AbortSignal.timeout(6000) }),
            fetch('https://api.upstox.com/v2/portfolio/long-term-holdings', { headers, signal: AbortSignal.timeout(6000) }),
            fetch(
              `https://api.upstox.com/v2/market-quote/ohlc?${new URLSearchParams({
                instrument_key: 'NSE_INDEX|Nifty 50',
                interval: '1d',
              })}`,
              { headers, signal: AbortSignal.timeout(6000) }
            ),
          ]);
          const profJson = (await profRes.json().catch(() => ({}))) as {
            data?: { user_name?: string; user_id?: string };
            errors?: Array<{ message?: string }>;
          };
          sessionValid = profRes.ok;
          holdingsOk = holdRes.ok;
          quotesOk = quoteRes.ok;
          if (profRes.ok) {
            userName = String(profJson.data?.user_name || profJson.data?.user_id || '');
            sessionNote = `Active session verified (${userName || 'Upstox'}).`;
            updateBrokerVerification('upstox', true, userName, '');
          } else {
            const errMsg = profJson.errors?.[0]?.message;
            sessionNote = `Session invalid/expired (HTTP ${profRes.status}${errMsg ? `: ${errMsg}` : ''}). Reconnect needed.`;
            updateBrokerVerification('upstox', false, '', sessionNote);
          }
        } catch {
          sessionNote = 'Unable to reach api.upstox.com.';
        }
      }

      return {
        configured: upstoxConfigured,
        oauthReachable,
        hostedCallbackAccepted: upstoxResolved.hostedAccepted,
        oauthNote,
        hostedCallbackUrl: upstoxHostedCb,
        activeCallbackUrl: upstoxResolved.callbackUrl,
        sessionValid,
        holdingsOk,
        secondaryOk: quotesOk,
        secondaryLabel: 'Live OHLC Quotes',
        userName,
        sessionNote,
      };
    };

    const [zerodha, upstox] = await Promise.all([checkZerodha(), checkUpstox()]);
    res.json({ checkedAt: new Date().toISOString(), zerodha, upstox });
  });

  app.get('/api/zerodha/auth-url', (req: Request, res: Response) => {
    const apiKey = envStr('ZERODHA_API_KEY');
    const apiSecret = envStr('ZERODHA_API_SECRET');
    if (!apiKey || !apiSecret) {
      return res.status(503).json({ error: 'Zerodha API credentials are not configured on the server.' });
    }
    const state = crypto.randomBytes(24).toString('hex');
    const callbackUrl = getZerodhaCallbackUrl(req);
    setPendingState(state, {
      broker: 'zerodha',
      redirectUri: callbackUrl,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    const params = new URLSearchParams({
      v: '3',
      api_key: apiKey,
      redirect_params: `state=${state}`,
    });
    res.json({
      url: `https://kite.zerodha.com/connect/login?${params.toString()}`,
      callbackUrl,
      hostedCallbackUrl: getHostedCallbackUrl('zerodha', req),
      usesLocalRedirect: /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(callbackUrl),
    });
  });

  const handleZerodhaCallback = async (req: Request, res: Response) => {
    const requestToken = String(req.query.request_token || '').trim();
    const statusParam = String(req.query.status || '').trim();
    const stateParam = String(req.query.state || '').trim();

    if (stateParam) {
      const pending = consumePendingState(stateParam);
      if (pending && pending.broker !== 'zerodha') {
        return res.status(400).send(
          renderOAuthCallbackHtml({
            type: 'OAUTH_AUTH_SUCCESS',
            broker: 'zerodha',
            ok: false,
            message: 'Broker login state mismatch. Please try connecting Zerodha again.',
          })
        );
      }
    }

    if (statusParam === 'error' || !requestToken) {
      return res.status(400).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'zerodha',
          ok: false,
          message: 'Zerodha authorization was cancelled or did not return a request token.',
        })
      );
    }

    try {
      const result = await exchangeZerodhaToken(requestToken);
      if (!result.ok) {
        return res.status(result.status).send(
          renderOAuthCallbackHtml({
            type: 'OAUTH_AUTH_SUCCESS',
            broker: 'zerodha',
            ok: false,
            message: result.message,
          })
        );
      }
      return res.send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'zerodha',
          ok: true,
          message: `Zerodha Kite connected${result.userName ? ` as ${result.userName}` : ''}. Closing window...`,
        })
      );
    } catch {
      return res.status(502).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'zerodha',
          ok: false,
          message: 'Unable to complete Zerodha login right now.',
        })
      );
    }
  };

  app.get(
    ['/api/zerodha/callback', '/api/zerodha/callback/', '/auth/zerodha/callback', '/auth/zerodha/callback/'],
    handleZerodhaCallback
  );

  app.get('/api/upstox/auth-url', async (req: Request, res: Response) => {
    const apiKey = envStr('UPSTOX_API_KEY');
    const apiSecret = envStr('UPSTOX_API_SECRET');
    if (!apiKey || !apiSecret) {
      return res.status(503).json({ error: 'Upstox API credentials are not configured on the server.' });
    }
    const state = crypto.randomBytes(24).toString('hex');
    const resolved = await resolveUpstoxCallbackUrl(apiKey, req);
    setPendingState(state, {
      broker: 'upstox',
      redirectUri: resolved.callbackUrl,
      expiresAt: Date.now() + 15 * 60 * 1000,
    });
    const params = new URLSearchParams({
      client_id: apiKey,
      redirect_uri: resolved.callbackUrl,
      response_type: 'code',
      state,
    });
    res.json({
      url: `https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`,
      callbackUrl: resolved.callbackUrl,
      hostedCallbackUrl: getHostedCallbackUrl('upstox', req),
      hostedCallbackAccepted: resolved.hostedAccepted,
      usesLocalRedirect: /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(resolved.callbackUrl),
    });
  });

  const handleUpstoxCallback = async (req: Request, res: Response) => {
    const code = String(req.query.code || '').trim();
    const stateParam = String(req.query.state || '').trim();

    const pending = stateParam ? consumePendingState(stateParam) : undefined;
    if (stateParam && pending && pending.broker !== 'upstox') {
      return res.status(400).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'upstox',
          ok: false,
          message: 'Upstox login state mismatch. Please try connecting again.',
        })
      );
    }

    if (!code) {
      return res.status(400).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'upstox',
          ok: false,
          message: 'Upstox authorization did not return an authorization code.',
        })
      );
    }

    const apiKey = envStr('UPSTOX_API_KEY');
    const resolved = apiKey ? await resolveUpstoxCallbackUrl(apiKey, req) : null;
    const candidates = [
      pending?.redirectUri || '',
      getHostedCallbackUrl('upstox', req),
      `${getAppBaseUrl()}/api/upstox/callback`,
      resolved?.callbackUrl || '',
      envStr('UPSTOX_REDIRECT_URI'),
    ].filter(Boolean);

    try {
      const result = await exchangeUpstoxCode(code, candidates);
      if (!result.ok) {
        return res.status(result.status).send(
          renderOAuthCallbackHtml({
            type: 'OAUTH_AUTH_SUCCESS',
            broker: 'upstox',
            ok: false,
            message: result.message,
          })
        );
      }
      return res.send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'upstox',
          ok: true,
          message: `Upstox connected${result.userName ? ` as ${result.userName}` : ''}. Closing window...`,
        })
      );
    } catch {
      return res.status(502).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'upstox',
          ok: false,
          message: 'Unable to complete Upstox login right now.',
        })
      );
    }
  };

  app.get(
    ['/api/upstox/callback', '/api/upstox/callback/', '/auth/upstox/callback', '/auth/upstox/callback/'],
    handleUpstoxCallback
  );

  // Catch root-path OAuth callbacks only when Zerodha/Upstox query parameters are explicitly present
  app.get('/', (req: Request, res: Response, next) => {
    const reqToken = typeof req.query.request_token === 'string' ? req.query.request_token.trim() : '';
    const code = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    const state = typeof req.query.state === 'string' ? req.query.state.trim() : '';
    if (reqToken) {
      return handleZerodhaCallback(req, res);
    }
    if (code && state && brokerStore.pendingStates[state]?.broker === 'upstox') {
      return handleUpstoxCallback(req, res);
    }
    next();
  });

  app.post('/api/brokers/:broker/complete-redirect', async (req: Request, res: Response) => {
    const brokerParam = String(req.params.broker || '').toLowerCase();
    if (brokerParam !== 'zerodha' && brokerParam !== 'upstox') {
      return res.status(400).json({ error: 'Unsupported broker.' });
    }
    const rawInput = String((req.body as { redirectedUrl?: string })?.redirectedUrl || '').trim();
    if (!rawInput) {
      return res.status(400).json({ error: 'Paste the redirected callback URL, query string, or token/code.' });
    }

    const extracted = extractRedirectInput(rawInput, brokerParam);
    if ('error' in extracted) {
      return res.status(400).json({ error: extracted.error });
    }

    const activeBroker = extracted.effectiveBroker;
    if (activeBroker === 'zerodha') {
      const requestToken = extracted.tokenOrCode;
      if (!/^[a-zA-Z0-9_-]{8,256}$/.test(requestToken)) {
        return res.status(400).json({ error: 'No valid Zerodha request_token found in that input.' });
      }
      if (extracted.state) consumePendingState(extracted.state);
      try {
        const result = await exchangeZerodhaToken(requestToken);
        if (!result.ok) {
          return res.status(result.status).json({ error: result.message });
        }
        return res.json({ ok: true, broker: 'zerodha', userName: result.userName });
      } catch {
        return res.status(502).json({ error: 'Unable to reach Zerodha session endpoint.' });
      }
    }

    // Upstox code exchange
    const code = extracted.tokenOrCode;
    if (!code || code.length > 512 || /\s/.test(code)) {
      return res.status(400).json({ error: 'No valid Upstox authorization code found in that input.' });
    }
    const apiKey = envStr('UPSTOX_API_KEY');
    const pending = extracted.state ? consumePendingState(extracted.state) : undefined;
    const resolved = apiKey ? await resolveUpstoxCallbackUrl(apiKey, req) : null;
    const parsedCallback = extracted.parsedUrl
      ? `${extracted.parsedUrl.origin}${extracted.parsedUrl.pathname}`
      : '';
    const candidates = [
      pending?.redirectUri || '',
      parsedCallback,
      parsedCallback.replace(/\/+$/, ''),
      resolved?.callbackUrl || '',
      getHostedCallbackUrl('upstox', req),
      'http://127.0.0.1:8787/api/upstox/callback',
      'http://localhost:8787/api/upstox/callback',
      envStr('UPSTOX_REDIRECT_URI'),
    ].filter(Boolean);

    try {
      const result = await exchangeUpstoxCode(code, candidates);
      if (!result.ok) {
        return res.status(result.status).json({ error: result.message });
      }
      return res.json({ ok: true, broker: 'upstox', userName: result.userName });
    } catch {
      return res.status(502).json({ error: 'Unable to reach Upstox token endpoint.' });
    }
  });

  app.post('/api/brokers/:broker/disconnect', (req: Request, res: Response) => {
    const broker = String(req.params.broker || '').toLowerCase();
    if (broker !== 'zerodha' && broker !== 'upstox') {
      return res.status(400).json({ error: 'Unsupported broker.' });
    }
    clearBrokerSession(broker, true, 'Disconnected by user.');
    res.json({ ok: true, broker });
  });

  app.get('/api/market/settings', (_req: Request, res: Response) => {
    const geminiKey = envStr('GEMINI_API_KEY');
    res.json({
      aiProvider: 'gemini',
      aiModel: 'gemini-4-hydrogen',
      aiReady: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
      upstoxInstrumentKeys: (envStr('UPSTOX_INSTRUMENT_KEYS') || 'NSE_INDEX|Nifty 50,NSE_INDEX|Nifty Bank')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean),
    });
  });

  type KiteInstrumentMeta = {
    name: string;
    expiry: string;
    segment: string;
    instrumentType: string;
  };

  let kiteInstrumentsCache: {
    expiresAt: number;
    byToken: Map<string, KiteInstrumentMeta>;
    bySymbol: Map<string, KiteInstrumentMeta>;
  } | null = null;

  const splitCsvLine = (line: string): string[] => {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === ',' && !inQuotes) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  };

  const getKiteInstrumentMaps = async (apiKey: string, accessToken: string) => {
    if (kiteInstrumentsCache && kiteInstrumentsCache.expiresAt > Date.now()) {
      return kiteInstrumentsCache;
    }
    const byToken = new Map<string, KiteInstrumentMeta>();
    const bySymbol = new Map<string, KiteInstrumentMeta>();
    try {
      const headers = {
        'X-Kite-Version': '3',
        Authorization: `token ${apiKey}:${accessToken}`,
      };
      const results = await Promise.allSettled([
        fetch('https://api.kite.trade/instruments/NSE', { headers, signal: AbortSignal.timeout(10000) }),
        fetch('https://api.kite.trade/instruments/BSE', { headers, signal: AbortSignal.timeout(10000) }),
      ]);
      for (const item of results) {
        if (item.status !== 'fulfilled' || !item.value.ok) continue;
        const csv = await item.value.text();
        const lines = csv.split(/\r?\n/);
        for (let i = 1; i < lines.length; i += 1) {
          const line = lines[i];
          if (!line) continue;
          const cols = splitCsvLine(line);
          if (cols.length < 12) continue;
          const token = cols[0].trim();
          const symbol = cols[2].trim().toUpperCase();
          const name = cols[3].trim();
          const expiry = cols[5].trim();
          const instrumentType = cols[9].trim().toUpperCase();
          const segment = cols[10].trim().toUpperCase();
          const exchange = cols[11].trim().toUpperCase();
          const meta: KiteInstrumentMeta = { name, expiry, segment, instrumentType };
          if (token) byToken.set(token, meta);
          if (exchange && symbol) bySymbol.set(`${exchange}:${symbol}`, meta);
          if (symbol && !bySymbol.has(symbol)) bySymbol.set(symbol, meta);
        }
      }
      kiteInstrumentsCache = {
        expiresAt: Date.now() + 30 * 60 * 1000,
        byToken,
        bySymbol,
      };
    } catch {
      // Fall back to symbol & ISIN parsing if instruments CSV times out
    }
    return kiteInstrumentsCache || { expiresAt: 0, byToken, bySymbol };
  };

  const inferBondFaceValue = (price: number): number => {
    if (!Number.isFinite(price) || price <= 0) return 1000;
    if (price >= 50 && price <= 199) return 100;
    if (price >= 500 && price <= 1999) return 1000;
    if (price >= 5000 && price <= 19999) return 10000;
    if (price >= 50000 && price <= 199999) return 100000;
    if (price >= 500000 && price <= 1999999) return 1000000;
    return Math.round(price * 100) / 100;
  };

  const parseSgbMaturityDate = (sym: string, fallbackExpiry: string): string => {
    if (/^\d{4}-\d{2}-\d{2}$/.test(fallbackExpiry)) return fallbackExpiry;
    const monthMap: Record<string, string> = {
      JAN: '01',
      FEB: '02',
      MAR: '03',
      MR: '03',
      APR: '04',
      MAY: '05',
      JUN: '06',
      JUL: '07',
      AUG: '08',
      SEP: '09',
      OCT: '10',
      NOV: '11',
      DEC: '12',
    };
    const m = sym.match(/SGB(JAN|FEB|MAR|MR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)(\d{2})/i);
    if (m) {
      const mm = monthMap[m[1].toUpperCase()] || '01';
      return `20${m[2]}-${mm}-01`;
    }
    return '';
  };

  const parseKiteBondHolding = (
    row: Record<string, unknown>,
    instMaps: { byToken: Map<string, KiteInstrumentMeta>; bySymbol: Map<string, KiteInstrumentMeta> }
  ) => {
    const sym = String(row.tradingsymbol || '').trim().toUpperCase();
    const exchange = String(row.exchange || 'NSE').trim().toUpperCase();
    const isin = String(row.isin || '').trim().toUpperCase();
    const token = String(row.instrument_token || '').trim();
    const inst =
      (token ? instMaps.byToken.get(token) : undefined) ||
      instMaps.bySymbol.get(`${exchange}:${sym}`) ||
      instMaps.bySymbol.get(sym);

    const instName = String(inst?.name || '').trim();
    const instNameUp = instName.toUpperCase();
    const seg = String(inst?.segment || '').trim().toUpperCase();
    const instType = String(inst?.instrumentType || '').trim().toUpperCase();
    const expiry = /^\d{4}-\d{2}-\d{2}$/.test(String(inst?.expiry || '').trim())
      ? String(inst?.expiry || '').trim()
      : '';

    const isSgb =
      /^SGB/i.test(sym) || instNameUp.includes('SOVEREIGN GOLD') || /\bSGB\b/.test(instNameUp);
    const isTBill =
      !isSgb &&
      (/^\d{2,3}DTB\d{6,8}/i.test(sym) || /\b(DTB|T-?BILL|TREASURY\s*BILL)\b/.test(instNameUp));
    const isGSec =
      !isSgb &&
      !isTBill &&
      (/^IN00/.test(isin) ||
        /-GS$/i.test(sym) ||
        /^\d{3,4}GS\d{4}/i.test(sym) ||
        /\b(GS\s*\d{4}|G-?SEC|GOI\s*(LOAN|FRB)|FLOATING\s*RATE\s*BOND)\b/.test(instNameUp));
    const isSdl =
      !isSgb &&
      !isTBill &&
      !isGSec &&
      (/^IN(1[0-9]|2[0-9]|3[0-9]|4[0-9])/.test(isin) ||
        /-SG$/i.test(sym) ||
        /^\d{3,4}[A-Z]{2}\d{4}/i.test(sym) ||
        /\bSDL\b/.test(instNameUp));
    const isDebtIsin = /^INE[A-Z0-9]{4}(07|08)/.test(isin);
    const isDebtSegment =
      seg.includes('DEBT') ||
      seg.includes('NCD') ||
      seg.includes('BOND') ||
      instType === 'NCD' ||
      instType === 'BOND' ||
      instType === 'DEB';
    const isDebtSymbol =
      /-N[0-9A-Z]+$/i.test(sym) ||
      /-Y[0-9A-Z]+$/i.test(sym) ||
      /^\d{3,4}(NHAI|IRFC|PFC|RECL|HUDCO|NTPC|NHPC|NABARD|IIFCL|NAVI|HDFC|ICICI|SBI|AXIS|BAJAJ|TATA|MUTHOOT|SHRIRAM|IIFL|EDEL|LTF|PIRAMAL)\d{2,4}/i.test(
        sym
      );
    const isCorpBond = !isSgb && !isTBill && !isGSec && !isSdl && (isDebtIsin || isDebtSegment || isDebtSymbol);

    if (!isSgb && !isTBill && !isGSec && !isSdl && !isCorpBond) {
      return null;
    }

    const qty = Math.max(
      0,
      Number(row.quantity || 0) +
        Number(row.t1_quantity || 0) +
        Number(row.collateral_quantity || 0) -
        Number(row.used_quantity || 0)
    );
    const avgPrice = Math.max(0, Number(row.average_price || 0));
    const lastPrice = Math.max(0, Number(row.last_price || 0));
    const marketValue = (lastPrice || avgPrice) * qty;
    const investedValue = avgPrice * qty;
    const pnl = Number(row.pnl ?? marketValue - investedValue);

    const pctMatch = instName.match(/(\d+(?:\.\d+)?)\s*%/);
    const symRateMatch = sym.match(/^(\d{3,4})(?:GS|[A-Z]{2,})/);
    const symRateVal = symRateMatch ? Number(symRateMatch[1]) / 100 : 0;
    const parsedCoupon = pctMatch
      ? Number(pctMatch[1])
      : symRateVal >= 1 && symRateVal <= 20
        ? symRateVal
        : 0;

    let bondType:
      | 'Government / G-Sec'
      | 'Corporate Bond'
      | 'Tax-Free Bond'
      | 'Sovereign Gold Bond'
      | 'NCD / Debenture'
      | 'RBI Savings Bond'
      | 'Other' = 'Corporate Bond';
    let issuer = 'Bond Issuer';
    let couponRate = parsedCoupon;
    let payoutFrequency: 'Monthly' | 'Quarterly' | 'Half-Yearly' | 'Yearly' | 'At Maturity' = 'Yearly';
    let tdsRatePct = 10;
    let faceValuePerUnit = inferBondFaceValue(avgPrice || lastPrice);
    let maturityDate = expiry;

    if (isSgb) {
      bondType = 'Sovereign Gold Bond';
      issuer = 'Reserve Bank of India (SGB)';
      couponRate = 2.5;
      payoutFrequency = 'Half-Yearly';
      tdsRatePct = 0;
      faceValuePerUnit = avgPrice > 0 ? Math.round(avgPrice * 100) / 100 : Math.round(lastPrice * 100) / 100;
      maturityDate = parseSgbMaturityDate(sym, expiry);
    } else if (isTBill) {
      bondType = 'Government / G-Sec';
      issuer = 'Government of India (T-Bill)';
      couponRate = 0;
      payoutFrequency = 'At Maturity';
      tdsRatePct = 0;
      faceValuePerUnit = 100;
      const tbMatch = sym.match(/DTB(\d{2})(\d{2})(\d{4})/i);
      if (!maturityDate && tbMatch) {
        maturityDate = `${tbMatch[3]}-${tbMatch[2]}-${tbMatch[1]}`;
      }
    } else if (isGSec || isSdl) {
      bondType = 'Government / G-Sec';
      issuer = isSdl ? 'State Government (SDL)' : 'Government of India (G-Sec)';
      payoutFrequency = 'Half-Yearly';
      tdsRatePct = 0;
      faceValuePerUnit = 100;
      if (!maturityDate) {
        const yrMatch = sym.match(/(?:GS|[A-Z]{2})(20\d{2})/i) || instName.match(/\b(20\d{2})\b/);
        if (yrMatch) maturityDate = `${yrMatch[1]}-12-31`;
      }
    } else {
      const isTaxFree = instNameUp.includes('TAX FREE') || instNameUp.includes('TAX-FREE');
      bondType = isTaxFree ? 'Tax-Free Bond' : 'NCD / Debenture';
      tdsRatePct = isTaxFree ? 0 : 10;
      if (instNameUp.includes('MONTHLY')) payoutFrequency = 'Monthly';
      else if (instNameUp.includes('QUARTER')) payoutFrequency = 'Quarterly';
      else if (instNameUp.includes('HALF') || instNameUp.includes('SEMI')) payoutFrequency = 'Half-Yearly';
      else if (instNameUp.includes('CUMULATIVE') || instNameUp.includes('AT MATURITY') || instNameUp.includes('ZERO')) {
        payoutFrequency = 'At Maturity';
      }
      const cleanAlphaIssuer = sym.replace(/^\d+/, '').split('-')[0].trim();
      issuer = instName ? instName.split(/\d|\(/)[0].trim() || cleanAlphaIssuer || 'Bond Issuer' : cleanAlphaIssuer || 'Bond Issuer';
      if (!maturityDate) {
        const yr4 = instName.match(/\b(20\d{2})\b/);
        const yr2 = sym.match(/^\d{3,4}[A-Z]+(\d{2})$/);
        if (yr4) maturityDate = `${yr4[1]}-12-31`;
        else if (yr2) maturityDate = `20${yr2[1]}-12-31`;
      }
    }

    const displayName =
      instName && instName.length >= 4
        ? `${instName} (${sym})`
        : sym;

    return {
      broker: 'Zerodha',
      tradingsymbol: sym,
      exchange,
      isin,
      name: displayName,
      issuer,
      bondType,
      units: qty,
      faceValuePerUnit,
      purchasePricePerUnit: avgPrice > 0 ? Math.round(avgPrice * 100) / 100 : faceValuePerUnit,
      livePrice: lastPrice,
      marketValue,
      investedValue,
      pnl,
      couponRate: Number.isFinite(couponRate) ? Math.round(couponRate * 100) / 100 : 0,
      payoutFrequency,
      tdsRatePct,
      maturityDate,
      dueDay: maturityDate ? Number(maturityDate.slice(8, 10)) || 1 : 1,
      notes: `Fetched from Zerodha Kite (${exchange}:${sym}${isin ? ` · ISIN ${isin}` : ''}${Number(row.collateral_quantity || 0) > 0 ? ` · ${Number(row.collateral_quantity)} pledged` : ''})`,
    };
  };

  app.get('/api/portfolio', async (_req: Request, res: Response) => {
    const holdings: Array<Record<string, unknown>> = [];
    const notes: string[] = [];
    const apiKey = envStr('ZERODHA_API_KEY');
    const zerodhaToken = getZerodhaAccessToken();
    const upstoxToken = getUpstoxAccessToken();

    if (apiKey && zerodhaToken) {
      try {
        const [r, instMaps] = await Promise.all([
          fetch('https://api.kite.trade/portfolio/holdings', {
            headers: {
              'X-Kite-Version': '3',
              Authorization: `token ${apiKey}:${zerodhaToken}`,
            },
            signal: AbortSignal.timeout(8000),
          }),
          getKiteInstrumentMaps(apiKey, zerodhaToken),
        ]);
        if (r.ok) {
          const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
          const normalizeEx = (ex: unknown): string => {
            const up = String(ex || 'NSE').trim().toUpperCase();
            if (!up || up === 'NSE_EQ' || up === 'NSE_CM') return 'NSE';
            if (up === 'BSE_EQ' || up === 'BSE_CM') return 'BSE';
            return up;
          };
          for (const row of json.data || []) {
            const bondParsed = parseKiteBondHolding(row, instMaps);
            if (bondParsed) continue;
            const qty = Math.max(
              0,
              Number(row.quantity || 0) +
                Number(row.t1_quantity || 0) +
                Number(row.collateral_quantity || 0) -
                Number(row.used_quantity || 0)
            );
            const avg = Number(row.average_price || 0);
            const ltp = Number(row.last_price || 0);
            holdings.push({
              broker: 'Zerodha',
              symbol: String(row.tradingsymbol || '').trim().toUpperCase(),
              name: String(row.tradingsymbol || '').trim(),
              isin: String(row.isin || ''),
              assetType: 'Stock',
              exchange: normalizeEx(row.exchange),
              quantity: qty,
              avgCost: avg,
              livePrice: ltp,
              marketValue: ltp * qty,
              investedValue: avg * qty,
              pnl: Number(row.pnl ?? (ltp - avg) * qty),
            });
          }
        } else {
          notes.push(`Zerodha returned HTTP ${r.status}`);
        }
      } catch {
        notes.push('Zerodha request failed');
      }
    }

    if (upstoxToken) {
      try {
        const r = await fetch('https://api.upstox.com/v2/portfolio/long-term-holdings', {
          headers: {
            Accept: 'application/json',
            Authorization: `Bearer ${upstoxToken}`,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (r.ok) {
          const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
          const normalizeEx = (ex: unknown): string => {
            const up = String(ex || 'NSE').trim().toUpperCase();
            if (!up || up === 'NSE_EQ' || up === 'NSE_CM') return 'NSE';
            if (up === 'BSE_EQ' || up === 'BSE_CM') return 'BSE';
            return up;
          };
          for (const row of json.data || []) {
            const qty = Math.max(0, Number(row.quantity || 0) + Number(row.t1_quantity || 0));
            const avg = Number(row.average_price || 0);
            const ltp = Number(row.last_price || 0);
            holdings.push({
              broker: 'Upstox',
              symbol: String(row.trading_symbol || row.tradingsymbol || '').trim().toUpperCase(),
              name: String(row.company_name || row.trading_symbol || '').trim(),
              assetType: 'Stock',
              exchange: normalizeEx(row.exchange),
              quantity: qty,
              avgCost: avg,
              livePrice: ltp,
              marketValue: ltp * qty,
              investedValue: avg * qty,
              pnl: Number(row.pnl ?? (ltp - avg) * qty),
            });
          }
        } else {
          notes.push(`Upstox returned HTTP ${r.status}`);
        }
      } catch {
        notes.push('Upstox request failed');
      }
    }

    const dedupedHoldings: Array<Record<string, unknown>> = [];
    const seenKeys = new Map<string, number>();
    for (const h of holdings) {
      const sym = String(h.symbol || '').trim().toUpperCase();
      const broker = String(h.broker || '').trim().toUpperCase();
      const key = `${broker}:${sym}`;
      const prevIdx = seenKeys.get(key);
      if (prevIdx === undefined) {
        seenKeys.set(key, dedupedHoldings.length);
        dedupedHoldings.push(h);
      } else {
        const prev = dedupedHoldings[prevIdx];
        const prevLive = Number(prev.livePrice || 0) > 0 && Number(prev.livePrice) !== Number(prev.avgCost);
        const currLive = Number(h.livePrice || 0) > 0 && Number(h.livePrice) !== Number(h.avgCost);
        if (currLive && !prevLive) {
          dedupedHoldings[prevIdx] = h;
        }
      }
    }

    res.json({ holdings: dedupedHoldings, notes });
  });

  app.get('/api/zerodha/bond-holdings', async (_req: Request, res: Response) => {
    const apiKey = envStr('ZERODHA_API_KEY');
    const zerodhaToken = getZerodhaAccessToken();
    const configured = Boolean(apiKey && envStr('ZERODHA_API_SECRET'));
    const connected = Boolean(apiKey && zerodhaToken);
    if (!connected) {
      return res.json({
        configured,
        connected: false,
        totalDematHoldings: 0,
        holdings: [],
        error: configured
          ? 'Zerodha Kite is not signed in for today. Connect Zerodha Kite in Market Workspace -> Screener & Brokers first.'
          : 'ZERODHA_API_KEY and ZERODHA_API_SECRET are not configured on the server.',
      });
    }
    try {
      const [r, instMaps] = await Promise.all([
        fetch('https://api.kite.trade/portfolio/holdings', {
          headers: {
            'X-Kite-Version': '3',
            Authorization: `token ${apiKey}:${zerodhaToken}`,
          },
          signal: AbortSignal.timeout(10000),
        }),
        getKiteInstrumentMaps(apiKey, zerodhaToken),
      ]);
      if (!r.ok) {
        let detail = '';
        try {
          const errJson = (await r.json()) as { message?: string };
          if (errJson?.message) detail = ` (${errJson.message})`;
        } catch {
          // ignore
        }
        return res.json({
          configured,
          connected: false,
          totalDematHoldings: 0,
          holdings: [],
          error: `Zerodha Kite holdings returned HTTP ${r.status}${detail}. Reconnect Zerodha Kite in Screener & Brokers.`,
        });
      }
      const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
      const allRows = Array.isArray(json.data) ? json.data : [];
      const holdings = allRows
        .map((row) => parseKiteBondHolding(row, instMaps))
        .filter((item): item is NonNullable<typeof item> => Boolean(item && item.units > 0));
      return res.json({
        configured,
        connected: true,
        totalDematHoldings: allRows.length,
        holdings,
        error: '',
      });
    } catch {
      return res.json({
        configured,
        connected: false,
        totalDematHoldings: 0,
        holdings: [],
        error: 'Zerodha Kite bond holdings request failed.',
      });
    }
  });

  app.get('/api/zerodha/mf-holdings', async (_req: Request, res: Response) => {
    const apiKey = envStr('ZERODHA_API_KEY');
    const zerodhaToken = getZerodhaAccessToken();
    const configured = Boolean(apiKey && envStr('ZERODHA_API_SECRET'));
    const connected = Boolean(apiKey && zerodhaToken);
    if (!connected) {
      return res.json({ configured, connected: false, holdings: [], error: '' });
    }
    try {
      const r = await fetch('https://api.kite.trade/mf/holdings', {
        headers: {
          'X-Kite-Version': '3',
          Authorization: `token ${apiKey}:${zerodhaToken}`,
        },
        signal: AbortSignal.timeout(10000),
      });
      if (!r.ok) {
        return res.json({
          configured,
          connected: false,
          holdings: [],
          error: `Zerodha MF holdings returned HTTP ${r.status}.`,
        });
      }
      const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
      const holdings = (json.data || []).map((row) => {
        const quantity = Number(row.quantity || 0);
        const avgCost = Number(row.average_price || 0);
        const livePrice = Number(row.last_price || 0);
        const investedValue = avgCost * quantity;
        const marketValue = livePrice * quantity;
        const pnl = marketValue - investedValue;
        return {
          broker: 'Zerodha',
          symbol: String(row.tradingsymbol || ''),
          name: String(row.fund || row.tradingsymbol || ''),
          folio: String(row.folio || ''),
          quantity,
          avgCost,
          livePrice,
          marketValue,
          investedValue,
          pnl,
          pnlPct: investedValue > 0 ? (pnl / investedValue) * 100 : 0,
          lastPriceDate: String(row.last_price_date || ''),
        };
      });
      return res.json({ configured, connected: true, holdings, error: '' });
    } catch {
      return res.json({
        configured,
        connected: false,
        holdings: [],
        error: 'Zerodha MF holdings request failed.',
      });
    }
  });

  const validateUpstoxInstrumentKeys = (value: unknown): { ok: true; keys: string[] } | { ok: false; error: string } => {
    if (!Array.isArray(value) || value.length < 1 || value.length > 50) {
      return { ok: false, error: 'instrument_keys must be a list containing between 1 and 50 keys.' };
    }
    const keys: string[] = [];
    for (const item of value) {
      if (typeof item !== 'string') {
        return { ok: false, error: 'Each Upstox instrument key must be text.' };
      }
      const key = item.trim();
      if (!key || key.length > 128 || /[\u0000-\u001f]/.test(key)) {
        return { ok: false, error: 'Each Upstox instrument key must contain 1 to 128 printable characters.' };
      }
      if (!keys.includes(key)) keys.push(key);
    }
    return { ok: true, keys };
  };

  const fetchUpstoxAnalysis = async (instrumentKeys: string[]) => {
    const upstoxToken = getUpstoxAccessToken();
    if (!upstoxToken) {
      return { status: 503 as const, body: { error: 'Upstox is not connected. Connect Upstox in Market Workspace first.' } };
    }
    try {
      const qs = new URLSearchParams({
        instrument_key: instrumentKeys.join(','),
        interval: '1d',
      });
      const r = await fetch(`https://api.upstox.com/v2/market-quote/ohlc?${qs.toString()}`, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${upstoxToken}`,
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) {
        return {
          status: r.status === 401 || r.status === 403 ? (503 as const) : (502 as const),
          body: { error: `Upstox OHLC quote request failed (HTTP ${r.status}).` },
        };
      }
      const json = (await r.json()) as { data?: Record<string, Record<string, unknown>> };
      const fetchedAt = new Date().toISOString();
      const marketData = Object.entries(json.data || {}).map(([responseKey, quote]) => {
        const parts = responseKey.replace('|', ':').split(':');
        const exchange = parts.length > 1 ? parts[0] : '';
        const keySymbol = parts[parts.length - 1] || responseKey;
        const ohlc = (quote?.ohlc as Record<string, unknown> | undefined) || {};
        const lastRaw = quote?.last_price;
        const closeRaw = ohlc?.close;
        const livePrice = lastRaw != null && lastRaw !== '' && Number.isFinite(Number(lastRaw)) ? Number(lastRaw) : null;
        const previousClose = closeRaw != null && closeRaw !== '' && Number.isFinite(Number(closeRaw)) ? Number(closeRaw) : null;
        const changePct =
          livePrice != null && previousClose != null && previousClose !== 0
            ? ((livePrice - previousClose) / previousClose) * 100
            : null;
        return {
          symbol: String(quote?.trading_symbol || quote?.symbol || keySymbol),
          name: String(quote?.name || quote?.trading_symbol || quote?.symbol || keySymbol),
          exchange,
          livePrice,
          previousClose,
          changePct,
          volume: ohlc?.volume ?? null,
          instrumentKey: String(quote?.instrument_token || responseKey),
          updatedAt: String(quote?.timestamp || ohlc?.ts || ''),
          fetchedAt,
          source: 'Upstox',
        };
      });
      return {
        status: 200 as const,
        body: {
          marketData,
          stockData: [],
          source: 'Upstox',
          fetchedAt,
          dataStatus: 'index_quotes_only',
        },
      };
    } catch {
      return { status: 502 as const, body: { error: 'Unable to reach Upstox OHLC quote endpoint.' } };
    }
  };

  app.get('/api/upstox/analysis', async (_req: Request, res: Response) => {
    const defaultKeys = (envStr('UPSTOX_INSTRUMENT_KEYS') || 'NSE_INDEX|Nifty 50,NSE_INDEX|Nifty Bank')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const result = await fetchUpstoxAnalysis(defaultKeys);
    res.status(result.status).json(result.body);
  });

  app.post('/api/upstox/analysis', async (req: Request, res: Response) => {
    const check = validateUpstoxInstrumentKeys((req.body as { instrument_keys?: unknown })?.instrument_keys);
    if (!check.ok) {
      return res.status(400).json({ error: check.error });
    }
    const result = await fetchUpstoxAnalysis(check.keys);
    res.status(result.status).json(result.body);
  });

  app.get('/api/upstox/options-expiries', async (req: Request, res: Response) => {
    const rawDays = req.query.max_expiry_days;
    const maxExpiryDays = rawDays === undefined ? 31 : Number(rawDays);
    if (!Number.isInteger(maxExpiryDays) || maxExpiryDays < 1 || maxExpiryDays > 31) {
      return res.status(400).json({ error: 'max_expiry_days must be an integer from 1 to 31.' });
    }
    const upstoxToken = getUpstoxAccessToken();
    if (!upstoxToken) {
      return res.status(503).json({ error: 'Upstox is not connected. Connect Upstox in Market Workspace to load Nifty 50 option expiries.' });
    }

    const istTodayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const todayMs = Date.parse(`${istTodayStr}T00:00:00Z`);
    const throughStr = new Date(todayMs + maxExpiryDays * 86400000).toISOString().slice(0, 10);

    try {
      const qs = new URLSearchParams({ instrument_key: 'NSE_INDEX|Nifty 50' });
      const r = await fetch(`https://api.upstox.com/v2/option/contract?${qs.toString()}`, {
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${upstoxToken}`,
        },
        signal: AbortSignal.timeout(12000),
      });
      if (!r.ok) {
        return res.status(r.status === 401 || r.status === 403 ? 503 : 502).json({
          error: `Upstox option contract request returned HTTP ${r.status}.`,
        });
      }
      const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
      const contracts = Array.isArray(json.data) ? json.data : [];
      const expiryMap = new Map<string, { expiry: string; dte: number; lot_size: number | null }>();
      for (const c of contracts) {
        const expStr = String(c?.expiry || '').slice(0, 10);
        if (!/^\d{4}-\d{2}-\d{2}$/.test(expStr)) continue;
        const expMs = Date.parse(`${expStr}T00:00:00Z`);
        const dte = Math.round((expMs - todayMs) / 86400000);
        if (dte < 1 || dte > maxExpiryDays) continue;
        if (!expiryMap.has(expStr)) {
          const lot = Number(c?.lot_size);
          expiryMap.set(expStr, {
            expiry: expStr,
            dte,
            lot_size: Number.isInteger(lot) && lot > 0 ? lot : null,
          });
        }
      }
      const expiries = Array.from(expiryMap.values()).sort((a, b) => a.expiry.localeCompare(b.expiry));
      return res.json({
        as_of: istTodayStr,
        through: throughStr,
        expiries,
      });
    } catch {
      return res.status(502).json({ error: 'Unable to fetch Nifty 50 option expiries from Upstox.' });
    }
  });

  // --- Nifty 50 Options Market Health Review (Upstox live candles + chain + butterfly screener) ---
  app.get('/api/upstox/options-health', async (req: Request, res: Response) => {
    const upstoxToken = getUpstoxAccessToken();
    if (!upstoxToken) {
      return res.status(503).json({
        error: 'Upstox is not connected. Connect Upstox in Market Workspace first.',
        detail: 'Upstox access token unavailable on server.',
      });
    }

    const regimeRaw = String(req.query.regime || req.query.regime_override || 'AUTO').toUpperCase();
    const regimeOverride = ['AUTO', 'BULL', 'BEAR', 'NEUTRAL'].includes(regimeRaw) ? regimeRaw : 'AUTO';
    const maxExpiryDays = Math.min(31, Math.max(1, Number(req.query.max_expiry_days || 31)));
    const maximumLoss = Math.min(100_000_000, Math.max(1, Number(req.query.maximum_loss || req.query.max_loss || 100_000)));
    const minimumOpenInterest = Math.max(1, Math.round(Number(req.query.minimum_open_interest || req.query.min_oi || 5_000)));
    const minRrDebit = Math.min(20, Math.max(0.01, Number(req.query.minimum_reward_risk_debit || req.query.min_rr_debit || 2.0)));
    const minRrCredit = Math.min(20, Math.max(0.01, Number(req.query.minimum_reward_risk_credit || req.query.min_rr_credit || 0.4)));
    let requestedExpiry = String(req.query.expiry_date || req.query.expiry || '').trim().slice(0, 10);

    const istTodayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const todayMs = Date.parse(`${istTodayStr}T00:00:00Z`);
    const fromDateStr = new Date(todayMs - 430 * 86400000).toISOString().slice(0, 10);

    const upstoxHeaders = {
      Accept: 'application/json',
      Authorization: `Bearer ${upstoxToken}`,
    };

    try {
      // 1. Fetch contracts to validate or select nearest expiry + lot_size
      let lotSize = 75;
      const contractRes = await fetch(
        `https://api.upstox.com/v2/option/contract?${new URLSearchParams({ instrument_key: 'NSE_INDEX|Nifty 50' })}`,
        { headers: upstoxHeaders, signal: AbortSignal.timeout(12000) }
      );
      if (!contractRes.ok) {
        return res.status(contractRes.status === 401 || contractRes.status === 403 ? 503 : 502).json({
          error: `Upstox option contract request returned HTTP ${contractRes.status}.`,
        });
      }
      const contractJson = (await contractRes.json()) as { data?: Array<Record<string, unknown>> };
      const expiries = (contractJson.data || [])
        .map((c) => ({
          expiry: String(c?.expiry || '').slice(0, 10),
          lot_size: Number(c?.lot_size) || 75,
        }))
        .filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.expiry))
        .map((c) => ({
          ...c,
          dte: Math.round((Date.parse(`${c.expiry}T00:00:00Z`) - todayMs) / 86400000),
        }))
        .filter((c) => c.dte >= 1 && c.dte <= maxExpiryDays)
        .sort((a, b) => a.expiry.localeCompare(b.expiry));

      if (!requestedExpiry) {
        if (!expiries.length) {
          return res.status(404).json({ error: 'No Nifty 50 option expiries available within the selected window.' });
        }
        requestedExpiry = expiries[0].expiry;
        lotSize = expiries[0].lot_size;
      } else {
        const matched = expiries.find((e) => e.expiry === requestedExpiry);
        if (matched) lotSize = matched.lot_size;
      }
      const dte = Math.max(1, Math.round((Date.parse(`${requestedExpiry}T00:00:00Z`) - todayMs) / 86400000));

      // 2. Fetch Nifty 50 candles, VIX candles, option chain, and heavyweight quotes concurrently
      const niftyUrl = `https://api.upstox.com/v2/historical-candle/${encodeURIComponent('NSE_INDEX|Nifty 50')}/day/${istTodayStr}/${fromDateStr}`;
      const vixUrl = `https://api.upstox.com/v2/historical-candle/${encodeURIComponent('NSE_INDEX|India VIX')}/day/${istTodayStr}/${fromDateStr}`;
      const chainUrl = `https://api.upstox.com/v2/option/chain?${new URLSearchParams({
        instrument_key: 'NSE_INDEX|Nifty 50',
        expiry_date: requestedExpiry,
      })}`;
      const heavyKeys = 'NSE_EQ|INE002A01018,NSE_EQ|INE040A01034,NSE_EQ|INE090A01021,NSE_EQ|INE009A01021,NSE_EQ|INE467B01029';
      const heavyUrl = `https://api.upstox.com/v2/market-quote/ohlc?${new URLSearchParams({
        instrument_key: heavyKeys,
        interval: '1d',
      })}`;

      const [niftyRes, vixRes, chainRes, heavyRes] = await Promise.allSettled([
        fetch(niftyUrl, { headers: upstoxHeaders, signal: AbortSignal.timeout(12000) }),
        fetch(vixUrl, { headers: upstoxHeaders, signal: AbortSignal.timeout(12000) }),
        fetch(chainUrl, { headers: upstoxHeaders, signal: AbortSignal.timeout(12000) }),
        fetch(heavyUrl, { headers: upstoxHeaders, signal: AbortSignal.timeout(10000) }),
      ]);

      const unavailable: string[] = [];

      if (niftyRes.status !== 'fulfilled' || !niftyRes.value.ok) {
        return res.status(502).json({ error: 'Unable to fetch Nifty 50 daily historical candles from Upstox.' });
      }
      const niftyJson = (await niftyRes.value.json()) as { data?: { candles?: unknown[] } };
      const niftyCandles = [...(niftyJson.data?.candles || [])].reverse();
      const technicals = computeTechnicalIndicators(niftyCandles);

      if (chainRes.status !== 'fulfilled' || !chainRes.value.ok) {
        return res.status(502).json({ error: `Unable to fetch Upstox option chain for expiry ${requestedExpiry}.` });
      }
      const chainJson = (await chainRes.value.json()) as { data?: Array<Record<string, unknown>> };
      const rawChain = Array.isArray(chainJson.data) ? chainJson.data : [];
      if (!rawChain.length) {
        return res.status(404).json({ error: `Upstox returned no option chain rows for ${requestedExpiry}.` });
      }

      const spot = Number(rawChain[0]?.underlying_spot_price) || technicals.last;
      const rows: OptionChainRow[] = rawChain
        .map((r) => {
          const callOpts = (r.call_options as Record<string, unknown> | undefined) || {};
          const putOpts = (r.put_options as Record<string, unknown> | undefined) || {};
          const callMd = (callOpts.market_data as Record<string, unknown> | undefined) || {};
          const putMd = (putOpts.market_data as Record<string, unknown> | undefined) || {};
          const callGreeks = (callOpts.option_greeks as Record<string, unknown> | undefined) || {};
          const putGreeks = (putOpts.option_greeks as Record<string, unknown> | undefined) || {};
          return {
            strike: Number(r.strike_price),
            ce_oi: Number(callMd.oi || 0),
            pe_oi: Number(putMd.oi || 0),
            ce_poi: Number(callMd.prev_oi || 0),
            pe_poi: Number(putMd.prev_oi || 0),
            ce_ltp: Number(callMd.ltp || 0),
            pe_ltp: Number(putMd.ltp || 0),
            ce_iv: Number(callGreeks.iv || 0),
            pe_iv: Number(putGreeks.iv || 0),
          };
        })
        .filter((r) => Number.isFinite(r.strike) && r.strike > 0);

      let volatility = null;
      if (vixRes.status === 'fulfilled' && vixRes.value.ok) {
        const vixJson = (await vixRes.value.json()) as { data?: { candles?: unknown[] } };
        const vixCandles = [...(vixJson.data?.candles || [])].reverse();
        volatility = computeVolatilitySummary(vixCandles);
      }
      if (!volatility) unavailable.push('India VIX historical candles unavailable; volatility factor not scored.');

      const heavyweights: Array<{ chg_pct?: number }> = [];
      if (heavyRes.status === 'fulfilled' && heavyRes.value.ok) {
        const heavyJson = (await heavyRes.value.json()) as { data?: Record<string, Record<string, unknown>> };
        for (const q of Object.values(heavyJson.data || {})) {
          const ohlc = (q.ohlc as Record<string, unknown> | undefined) || {};
          const ltp = Number(q.last_price);
          const close = Number(ohlc.close);
          if (Number.isFinite(ltp) && Number.isFinite(close) && close > 0) {
            heavyweights.push({ chg_pct: ((ltp - close) / close) * 100 });
          }
        }
      }
      if (!heavyweights.length) unavailable.push('Heavyweight constituent quotes unavailable; breadth factor not scored.');

      const oi = computeOiProfile(rows, spot);
      const health = computeRegimeHealth(technicals, volatility, oi, heavyweights);
      const selectedRegime = regimeOverride === 'AUTO' ? health.label : regimeOverride;
      const iv = computeAtmIv(rows, spot);

      let levels = null;
      let candidates: Array<Record<string, unknown>> = [];
      if (iv == null) {
        unavailable.push('Usable ATM implied volatility unavailable; expiry odds and spreads are not scored.');
      } else if (oi.support == null || oi.resistance == null) {
        unavailable.push('Open-interest support or resistance unavailable; expiry odds and spreads are not scored.');
      } else {
        levels = computeExpiryLevels(spot, iv, dte, oi.support, oi.resistance);
        if (health.label !== 'UNAVAILABLE') {
          candidates = screenButterflies(
            rows,
            spot,
            selectedRegime,
            dte,
            iv,
            oi.support,
            oi.resistance,
            oi.max_pain,
            lotSize,
            {
              capitalLimit: maximumLoss,
              minOpenInterest: minimumOpenInterest,
              minRrDebit,
              minRrCredit,
            }
          );
        }
      }

      const updated = new Date().toLocaleTimeString('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      }) + ' IST';

      return res.json({
        meta: {
          underlying: 'Nifty 50',
          spot,
          expiry: requestedExpiry,
          dte,
          pcr: oi.pcr != null ? Math.round(oi.pcr * 100) / 100 : null,
          lot_size: lotSize,
          updated,
          source: 'Upstox',
        },
        health,
        technicals,
        volatility,
        oi,
        chart: {
          spot,
          strikes: [...rows]
            .sort((a, b) => a.strike - b.strike)
            .map((r) => ({ strike: r.strike, call_oi: r.ce_oi, put_oi: r.pe_oi })),
        },
        levels,
        selected_regime: selectedRegime,
        results: candidates,
        unavailable,
        filters: {
          minimum_open_interest: minimumOpenInterest,
          maximum_loss: maximumLoss,
          minimum_reward_risk_debit: minRrDebit,
          minimum_reward_risk_credit: minRrCredit,
        },
        disclaimer:
          'Market research only, not financial advice. Spread estimates exclude brokerage, taxes, slippage, and margin requirements.',
      });
    } catch (err) {
      return res.status(502).json({
        error: err instanceof Error ? err.message : 'Unable to compute Nifty 50 options health review.',
      });
    }
  });

  // --- Quant Portfolio Local Store & Stock Health ---
  app.get('/api/quant-portfolio', (_req: Request, res: Response) => {
    const store = readJsonStore<QuantStore>(QUANT_FILE, { holdings: [], transactions: [], cash_flows: [] });
    const totalInvested = store.holdings.reduce((s, h) => s + h.quantity * h.average_cost, 0);
    const totalMarked = store.holdings.reduce(
      (s, h) => s + (h.current_price != null ? h.quantity * h.current_price : h.quantity * h.average_cost),
      0
    );
    res.json({
      ...store,
      summary: {
        holdingsCount: store.holdings.length,
        totalInvested,
        totalMarked,
        unrealizedPnl: totalMarked - totalInvested,
      },
    });
  });

  app.post('/api/quant-portfolio/holdings', (req: Request, res: Response) => {
    const body = (req.body || {}) as Partial<QuantHolding>;
    const symbol = String(body.symbol || '').trim().toUpperCase();
    const quantity = Number(body.quantity);
    const average_cost = Number(body.average_cost);
    if (!symbol || !Number.isFinite(quantity) || quantity <= 0 || !Number.isFinite(average_cost) || average_cost < 0) {
      return res.status(400).json({ error: 'Valid symbol, positive quantity, and non-negative average cost are required.' });
    }
    const store = readJsonStore<QuantStore>(QUANT_FILE, { holdings: [], transactions: [], cash_flows: [] });
    const entry: QuantHolding = {
      id: crypto.randomUUID(),
      account: String(body.account || 'Household').trim(),
      symbol,
      name: String(body.name || symbol).trim(),
      asset_type: String(body.asset_type || 'stock').trim().toLowerCase(),
      quantity,
      average_cost,
      current_price: body.current_price != null && Number.isFinite(Number(body.current_price)) ? Number(body.current_price) : null,
      price_date: String(body.price_date || '').trim(),
      sector: String(body.sector || 'Equity').trim(),
    };
    store.holdings.push(entry);
    writeJsonStore(QUANT_FILE, store);
    res.status(201).json(entry);
  });

  app.delete('/api/quant-portfolio/holdings/:id', (req: Request, res: Response) => {
    const id = String(req.params.id || '');
    const store = readJsonStore<QuantStore>(QUANT_FILE, { holdings: [], transactions: [], cash_flows: [] });
    store.holdings = store.holdings.filter((h) => h.id !== id);
    writeJsonStore(QUANT_FILE, store);
    res.json({ ok: true });
  });

  // Honest per-holding technical & market health check (uses Upstox live holdings when connected; never fabricates scores)
  app.post('/api/quant-portfolio/stock-health', async (req: Request, res: Response) => {
    const rawPositions = Array.isArray(req.body?.positions) ? req.body.positions : [];
    const istTodayStr = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
    const upstoxToken = getUpstoxAccessToken();
    const upstoxBySymbol = new Map<string, { last_price?: number; close_price?: number; instrument_token?: string; pnl?: number }>();

    if (upstoxToken) {
      try {
        const r = await fetch('https://api.upstox.com/v2/portfolio/long-term-holdings', {
          headers: { Accept: 'application/json', Authorization: `Bearer ${upstoxToken}` },
          signal: AbortSignal.timeout(8000),
        });
        if (r.ok) {
          const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
          for (const row of json.data || []) {
            const sym = String(row.trading_symbol || row.tradingsymbol || '').trim().toUpperCase();
            if (sym) {
              upstoxBySymbol.set(sym, {
                last_price: Number(row.last_price) || undefined,
                close_price: Number(row.close_price) || undefined,
                instrument_token: String(row.instrument_token || row.isin || ''),
                pnl: Number(row.pnl),
              });
            }
          }
        }
      } catch {
        // leave empty, surface unavailability honestly
      }
    }

    const fromDateStr = new Date(Date.now() - 220 * 86400000).toISOString().slice(0, 10);
    const enriched = await Promise.all(
      rawPositions.slice(0, 50).map(async (pos: Record<string, unknown>) => {
        const sym = String(pos.symbol || pos.name || 'HOLDING').trim().toUpperCase();
        const assetType = String(pos.asset_type || 'stock').toLowerCase();
        const qty = Number(pos.quantity) || 0;
        const avgCost = Number(pos.average_cost) || 0;
        const invested = Number(pos.invested_amount) > 0 ? Number(pos.invested_amount) : qty * avgCost;

        const upstoxMatch = upstoxBySymbol.get(sym);
        const navPrice = Number(pos.nav_price || pos.current_price || 0);
        const livePrice =
          upstoxMatch?.last_price && upstoxMatch.last_price > 0
            ? upstoxMatch.last_price
            : navPrice > 0
              ? navPrice
              : null;
        const prevClose = upstoxMatch?.close_price && upstoxMatch.close_price > 0 ? upstoxMatch.close_price : null;
        const dayChangePct =
          livePrice != null && prevClose != null && prevClose > 0
            ? Math.round(((livePrice - prevClose) / prevClose) * 10000) / 100
            : null;

        let marketStatus: 'fresh' | 'last_traded' | 'unavailable' = 'unavailable';
        let availabilityNote = 'Verified live quote or NAV unavailable.';
        let dataSource = 'Unavailable';
        if (upstoxMatch?.last_price) {
          marketStatus = 'last_traded';
          dataSource = 'Upstox';
          availabilityNote = 'Last traded price fetched from Upstox.';
        } else if (assetType === 'mutual_fund' && navPrice > 0) {
          marketStatus = 'last_traded';
          dataSource = 'AMFI / Provided NAV';
          availabilityNote = `Dated NAV ₹${navPrice.toFixed(2)} (${String(pos.nav_date || 'latest')}).`;
        } else if (navPrice > 0) {
          marketStatus = 'last_traded';
          dataSource = 'Ledger Price';
          availabilityNote = 'Recorded market price.';
        }

        const liveMarketValue = livePrice != null && qty > 0 ? Math.round(livePrice * qty * 100) / 100 : null;
        const livePnl = liveMarketValue != null ? Math.round((liveMarketValue - invested) * 100) / 100 : null;

        let technicalHealth: Record<string, unknown> = {
          status: 'unavailable',
          reason:
            assetType === 'mutual_fund'
              ? 'Technical stock indicators do not apply to mutual fund units.'
              : upstoxToken
                ? 'Upstox daily candle history unavailable for this symbol.'
                : 'Connect Upstox in Market Workspace to score technical health from daily candles.',
        };

        if (upstoxToken && upstoxMatch?.instrument_token && assetType !== 'mutual_fund') {
          try {
            const cUrl = `https://api.upstox.com/v2/historical-candle/${encodeURIComponent(upstoxMatch.instrument_token)}/day/${istTodayStr}/${fromDateStr}`;
            const cr = await fetch(cUrl, {
              headers: { Accept: 'application/json', Authorization: `Bearer ${upstoxToken}` },
              signal: AbortSignal.timeout(8000),
            });
            if (cr.ok) {
              const cj = (await cr.json()) as { data?: { candles?: unknown[] } };
              const candles = [...(cj.data?.candles || [])].reverse();
              const closes = candles
                .filter((c): c is [unknown, unknown, unknown, unknown, number] => Array.isArray(c) && typeof c[4] === 'number' && c[4] > 0)
                .map((c) => Number(c[4]));
              if (closes.length >= 50) {
                const last = closes[closes.length - 1];
                const e20 = emaSeries(closes, 20);
                const e50 = emaSeries(closes, 50);
                const r14 = rsiWilder(closes, 14);
                const high52 = Math.max(...closes.slice(-250));
                const ddPct = high52 > 0 ? ((high52 - last) / high52) * 100 : 0;
                const trendScore = (last > e20[e20.length - 1] ? 5 : 2) + (e20[e20.length - 1] > e50[e50.length - 1] ? 5 : 2);
                const momScore = Math.max(1, Math.min(10, Math.round((r14 / 10) * 1.1)));
                const ret20 = closes.length >= 21 ? ((last / closes[closes.length - 21] - 1) * 100) : 0;
                const rsScore = Math.max(1, Math.min(10, Math.round(5 + ret20 / 3)));
                const ddScore = Math.max(1, Math.min(10, Math.round(10 - ddPct / 3)));
                const overall = Math.round(((trendScore + momScore + rsScore + ddScore) / 4) * 10) / 10;
                technicalHealth = {
                  status: 'partial',
                  overall_score: overall,
                  as_of: istTodayStr,
                  market_state: 'eod',
                  dimensions: [
                    { name: 'Trend', score: trendScore },
                    { name: 'Momentum', score: momScore },
                    { name: 'Relative strength', score: rsScore },
                    { name: 'Volatility', score: null },
                    { name: 'Drawdown', score: ddScore },
                  ],
                };
              }
            }
          } catch {
            // keep unavailable status honestly
          }
        }

        return {
          ...pos,
          symbol: sym,
          market_data_status: marketStatus,
          market_data_price: livePrice,
          market_data_timestamp: istTodayStr,
          day_change_pct: dayChangePct,
          live_market_value: liveMarketValue,
          live_unrealized_pnl: livePnl,
          data_source: dataSource,
          availability_note: availabilityNote,
          technical_health: technicalHealth,
        };
      })
    );

    res.json({
      as_of: istTodayStr,
      positions: enriched,
    });
  });

  // --- 16-Check StockData Screener Evaluator (honest boundary per SCHEMA.md) ---
  app.post('/api/screener/evaluate', (req: Request, res: Response) => {
    const rows = Array.isArray(req.body?.stockData) ? req.body.stockData : [];
    const limit = Math.min(100, Math.max(1, Number(req.body?.limit || 25)));
    const boolCheck = (v: unknown): 'pass' | 'fail' | 'unavailable' => {
      if (v === undefined || v === null || v === '') return 'unavailable';
      const norm = String(v).trim().toLowerCase();
      if (norm === 'true' || norm === 'yes' || norm === '1') return 'pass';
      if (norm === 'false' || norm === 'no' || norm === '0') return 'fail';
      return 'unavailable';
    };
    const numCheck = (v: unknown, fn: (n: number) => boolean): 'pass' | 'fail' | 'unavailable' => {
      if (v === undefined || v === null || v === '') return 'unavailable';
      const n = Number(v);
      if (!Number.isFinite(n)) return 'unavailable';
      return fn(n) ? 'pass' : 'fail';
    };

    const evaluated = rows.map((row: Record<string, unknown>) => {
      const checks: Record<string, 'pass' | 'fail' | 'unavailable'> = {
        positivePrice: numCheck(row.price, (n) => n > 0),
        volumeExpansion: numCheck(row.volumeRatio, (n) => n >= 1.2),
        deliveryStrength: numCheck(row.deliveryPct, (n) => n >= 45),
        relativeStrength: numCheck(row.rs, (n) => n >= 70),
        momentumFlag: boolCheck(row.momentum),
        aboveVwap: boolCheck(row.aboveVwap),
        stage2Trend: boolCheck(row.stage2),
        rsiHealthy: numCheck(row.rsi, (n) => n >= 50 && n <= 75),
        macdBullish: boolCheck(row.macdBullish),
        atrExpansion: boolCheck(row.atrExpansion),
        oiBullish: boolCheck(row.oiBullish),
        smartMoney: boolCheck(row.smartMoney),
        breakoutConfirmed: boolCheck(row.breakout),
        roeHealthy: numCheck(row.roe, (n) => n >= 15),
        debtConservative: numCheck(row.debtEquity, (n) => n <= 0.75),
        fcfPositive: boolCheck(row.fcfPositive),
      };
      const values = Object.values(checks);
      const passed = values.filter((c) => c === 'pass').length;
      const unavailable = values.filter((c) => c === 'unavailable').length;
      return {
        symbol: String(row.symbol || ''),
        name: String(row.name || row.symbol || ''),
        sector: String(row.sector || ''),
        price: Number(row.price) || 0,
        passed,
        totalImplementedChecks: 16,
        unavailable,
        checks,
      };
    });

    evaluated.sort((a: { passed: number }, b: { passed: number }) => b.passed - a.passed);
    res.json({
      evaluatedAt: new Date().toISOString(),
      implementedChecks: 16,
      boundaryNote: 'Evaluates 16 implemented predicates from StockData. Unavailable/blank fields never pass.',
      candidates: evaluated.slice(0, limit),
    });
  });

  // --- Strategies CRUD, Validation, Versioning & Drafting ---
  const validateStrategyObject = (incoming: Partial<StrategyDef>): { errors: string[] } => {
    const errors: string[] = [];
    if (!String(incoming.name || '').trim()) errors.push('Strategy name is required.');
    const rpt = Number(incoming.position_sizing?.risk_per_trade_pct ?? 1);
    const maxOpen = Number(incoming.risk_limits?.max_total_open_risk_pct ?? 5);
    if (!Number.isFinite(rpt) || rpt <= 0 || rpt > 10) errors.push('risk_per_trade_pct must be between 0.1 and 10%.');
    if (!Number.isFinite(maxOpen) || maxOpen <= 0 || maxOpen > 50) errors.push('max_total_open_risk_pct must be between 0.5 and 50%.');
    if (rpt > maxOpen) errors.push('Risk per trade cannot exceed total open risk budget.');
    if (incoming.kind === 'options' && incoming.options_config) {
      const cfg = incoming.options_config;
      if (cfg.max_expiry_days < 1 || cfg.max_expiry_days > 31) errors.push('max_expiry_days must be 1 to 31.');
      if (cfg.max_loss_inr <= 0) errors.push('max_loss_inr must be greater than 0.');
    }
    return { errors };
  };

  app.get('/api/strategies', (_req: Request, res: Response) => {
    let strategies = readJsonStore<StrategyDef[]>(STRATEGIES_FILE, []);
    if (strategies.length === 0) {
      strategies = DEFAULT_STRATEGIES;
      writeJsonStore(STRATEGIES_FILE, strategies);
    }
    res.json({ strategies });
  });

  app.get('/api/strategies/:name', (req: Request, res: Response) => {
    const needle = decodeURIComponent(String(req.params.name || '')).trim().toLowerCase();
    const versionParam = req.query.version != null ? Number(req.query.version) : null;
    const strategies = readJsonStore<StrategyDef[]>(STRATEGIES_FILE, DEFAULT_STRATEGIES);
    const matches = strategies
      .filter((s) => s.slug.toLowerCase() === needle || s.name.toLowerCase() === needle)
      .sort((a, b) => b.version - a.version);
    if (!matches.length) {
      return res.status(404).json({ error: `Strategy "${req.params.name}" not found.` });
    }
    if (versionParam != null) {
      const exact = matches.find((s) => s.version === versionParam);
      if (!exact) return res.status(404).json({ error: `Strategy version v${versionParam} not found.` });
      return res.json({ strategy: exact, versions: matches.map((m) => m.version) });
    }
    return res.json({ strategy: matches[0], versions: matches.map((m) => m.version) });
  });

  app.post('/api/strategies/validate', (req: Request, res: Response) => {
    const incoming = (req.body?.strategy || req.body || {}) as Partial<StrategyDef>;
    const { errors } = validateStrategyObject(incoming);
    res.json({ valid: errors.length === 0, errors, strategy: incoming });
  });

  app.post('/api/strategies/draft', (req: Request, res: Response) => {
    const description = String(req.body?.request || '').trim();
    const strategyName = String(req.body?.strategy_name || '').trim();
    if (!description || !strategyName) {
      return res.status(400).json({ error: 'Both strategy_name and request description are required.' });
    }
    const lower = description.toLowerCase();
    const isBreakout = /breakout|momentum|stage 2/.test(lower);
    const isOptions = /butterfly|options|expiry|nifty/.test(lower);
    const slug = strategyName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const draft: StrategyDef = isOptions
      ? {
          name: strategyName,
          slug,
          version: 1,
          kind: 'options',
          universe: { screen: 'nifty_50_options' },
          regime_rules: { bull: 'call-butterfly', neutral: 'iron-butterfly', bear: 'put-butterfly' },
          setups: ['defined_risk_butterfly'],
          entry_rules: { method: 'limit_spread' },
          stop_rules: { method: 'max_debit_risk' },
          target_rules: { method: '50_pct_max_profit' },
          position_sizing: { method: 'defined_risk', risk_per_trade_pct: 1.5, max_position_pct: 5 },
          risk_limits: { max_open_positions: 2, max_total_open_risk_pct: 3, max_positions_per_sector: 2, max_drawdown_pct: 6 },
          time_stop: { sessions: 5 },
          options_config: {
            underlying: 'NSE_INDEX|Nifty 50',
            strategy_type: 'Balanced Butterfly',
            max_expiry_days: 28,
            target_regime: 'AUTO',
            min_reward_risk: 2.0,
            max_loss_inr: 15000,
            min_oi: 5000,
          },
          assumptions: ['Generated locally from prompt summary. Review before saving.'],
          updatedAt: new Date().toISOString(),
        }
      : {
          name: strategyName,
          slug,
          version: 1,
          kind: 'equity',
          screen_mode: 'scored',
          universe: { screen: /nifty\s*50\b/.test(lower) ? 'nifty_50' : 'nifty_500' },
          regime_rules: { bull: 'full-risk', neutral: 'half-risk', bear: 'no-new-longs' },
          setups: [isBreakout ? 'stage2_breakout' : 'ema20_pullback'],
          entry_rules: { method: isBreakout ? 'close_confirmation' : 'buy-stop' },
          stop_rules: { method: 'structure' },
          target_rules: { method: 'scale-trail' },
          position_sizing: { method: 'atr_risk', risk_per_trade_pct: 1.0, max_position_pct: 10 },
          risk_limits: { max_open_positions: 8, max_total_open_risk_pct: 5, max_positions_per_sector: 2, max_drawdown_pct: 10 },
          time_stop: { sessions: 18, no_progress_sessions: 7 },
          assumptions: ['Generated locally from plain-language summary. Research only; no orders placed.'],
          updatedAt: new Date().toISOString(),
        };
    res.json({ valid: true, strategy: draft });
  });

  app.post(['/api/strategies', '/api/strategies/version'], (req: Request, res: Response) => {
    const incoming = (req.body?.strategy || req.body || {}) as Partial<StrategyDef>;
    const name = String(incoming?.name || '').trim();
    if (!name) {
      return res.status(400).json({ error: 'Strategy name is required.' });
    }
    const { errors } = validateStrategyObject(incoming);
    if (errors.length) {
      return res.status(400).json({ error: errors[0], errors });
    }
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
    const strategies = readJsonStore<StrategyDef[]>(STRATEGIES_FILE, DEFAULT_STRATEGIES);
    const maxVersion = strategies
      .filter((s) => s.slug === slug)
      .reduce((max, s) => Math.max(max, s.version), 0);

    const created: StrategyDef = {
      name,
      slug,
      version: maxVersion + 1,
      kind: incoming.kind === 'options' ? 'options' : 'equity',
      screen_mode: incoming.screen_mode === 'criteria_only' ? 'criteria_only' : 'scored',
      criteria_description: incoming.criteria_description,
      universe: incoming.universe || { screen: 'nifty_500' },
      regime_rules: incoming.regime_rules || { bull: 'full-risk', neutral: 'half-risk', bear: 'no-new-longs' },
      setups: Array.isArray(incoming.setups) ? incoming.setups : ['trend_pullback'],
      entry_rules: incoming.entry_rules || { method: 'buy-stop' },
      stop_rules: incoming.stop_rules || { method: 'structure' },
      target_rules: incoming.target_rules || { method: 'scale-trail' },
      position_sizing: incoming.position_sizing || { method: 'atr_risk', risk_per_trade_pct: 1, max_position_pct: 10 },
      risk_limits: incoming.risk_limits || { max_open_positions: 8, max_total_open_risk_pct: 5, max_positions_per_sector: 2, max_drawdown_pct: 10 },
      time_stop: incoming.time_stop || { sessions: 15 },
      options_config: incoming.options_config,
      assumptions: Array.isArray(incoming.assumptions) ? incoming.assumptions : ['Research only; no orders placed.'],
      updatedAt: new Date().toISOString(),
    };
    strategies.push(created);
    writeJsonStore(STRATEGIES_FILE, strategies);
    res.status(201).json(created);
  });

  app.delete('/api/strategies/:name', (req: Request, res: Response) => {
    const needle = decodeURIComponent(String(req.params.name || '')).trim().toLowerCase();
    const versionParam = req.query.version != null ? Number(req.query.version) : null;
    const strategies = readJsonStore<StrategyDef[]>(STRATEGIES_FILE, DEFAULT_STRATEGIES);
    const filtered = strategies.filter((s) => {
      const same = s.slug.toLowerCase() === needle || s.name.toLowerCase() === needle;
      if (!same) return true;
      return versionParam != null ? s.version !== versionParam : false;
    });
    writeJsonStore(STRATEGIES_FILE, filtered);
    res.json({ ok: true, remaining: filtered.length });
  });

  // --- Conditions CRUD, Validator & Safe AST Evaluator ---
  app.get('/api/conditions', (_req: Request, res: Response) => {
    let conditions = readJsonStore<ConditionDef[]>(CONDITIONS_FILE, []);
    if (conditions.length === 0) {
      conditions = DEFAULT_CONDITIONS;
      writeJsonStore(CONDITIONS_FILE, conditions);
    }
    res.json({ conditions });
  });

  app.get('/api/conditions/:name', (req: Request, res: Response) => {
    const needle = decodeURIComponent(String(req.params.name || '')).trim().toLowerCase();
    const conditions = readJsonStore<ConditionDef[]>(CONDITIONS_FILE, DEFAULT_CONDITIONS);
    const found = conditions.find((c) => c.name.toLowerCase() === needle);
    if (!found) return res.status(404).json({ error: `Condition "${req.params.name}" not found.` });
    res.json(found);
  });

  app.post('/api/conditions/validate', (req: Request, res: Response) => {
    const cond = req.body?.condition ?? req.body;
    const errors = validateConditionAst(cond);
    res.json({ valid: errors.length === 0, errors });
  });

  app.post('/api/conditions', (req: Request, res: Response) => {
    const name = String(req.body?.name || '').trim();
    const description = String(req.body?.description || '').trim();
    const cond = req.body?.condition;
    if (!name) return res.status(400).json({ error: 'Condition name is required.' });
    const errors = validateConditionAst(cond);
    if (errors.length) return res.status(400).json({ error: errors[0], errors });
    const conditions = readJsonStore<ConditionDef[]>(CONDITIONS_FILE, DEFAULT_CONDITIONS);
    const entry: ConditionDef = {
      name,
      description,
      condition: cond as Record<string, unknown>,
      updatedAt: new Date().toISOString(),
    };
    const next = [entry, ...conditions.filter((c) => c.name.toLowerCase() !== name.toLowerCase())];
    writeJsonStore(CONDITIONS_FILE, next);
    res.status(201).json(entry);
  });

  app.post('/api/conditions/evaluate', (req: Request, res: Response) => {
    const cond = req.body?.condition;
    const series = (req.body?.series || {}) as Partial<SeriesData>;
    const errors = validateConditionAst(cond);
    if (errors.length) return res.status(400).json({ error: errors[0], errors });
    const closes = Array.isArray(series.closes) ? series.closes.map(Number).filter(Number.isFinite) : [];
    if (!closes.length) {
      return res.status(400).json({ error: 'series.closes must contain at least one valid number.' });
    }
    try {
      const result = evaluateConditionAst(cond, {
        closes,
        highs: Array.isArray(series.highs) ? series.highs.map(Number) : undefined,
        lows: Array.isArray(series.lows) ? series.lows.map(Number) : undefined,
        volumes: Array.isArray(series.volumes) ? series.volumes.map(Number) : undefined,
      });
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Condition evaluation failed.' });
    }
  });

  app.delete('/api/conditions/:name', (req: Request, res: Response) => {
    const needle = decodeURIComponent(String(req.params.name || '')).trim().toLowerCase();
    const conditions = readJsonStore<ConditionDef[]>(CONDITIONS_FILE, DEFAULT_CONDITIONS);
    const filtered = conditions.filter((c) => c.name.toLowerCase() !== needle);
    writeJsonStore(CONDITIONS_FILE, filtered);
    res.json({ ok: true, remaining: filtered.length });
  });

  // --- Swing Daily Screening & Signal Backtest ---
  app.post('/api/swing/daily', (req: Request, res: Response) => {
    const payload = (req.body?.payload || {}) as {
      session_date?: string;
      regime?: string;
      stocks?: Record<string, { closes?: number[]; price?: number; ema20?: number; ema50?: number; rsi?: number; score?: number; stop?: number }>;
    };
    const strategyName = String(req.body?.strategy_name || 'Trend Pullback');
    const stocks = payload.stocks || {};
    const regime = String(payload.regime || 'NEUTRAL').toUpperCase();
    const blockedReason = regime === 'BEAR' ? 'Market regime is BEAR; strategy blocks new long entries.' : null;
    const signals: Array<Record<string, unknown>> = [];
    const skipped: Record<string, string> = {};

    for (const [sym, data] of Object.entries(stocks)) {
      const closes = Array.isArray(data?.closes) ? data.closes.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
      const price = Number(data?.price) || (closes.length ? closes[closes.length - 1] : 0);
      if (!price) {
        skipped[sym] = 'Missing valid close price.';
        continue;
      }
      const ema50 = Number(data?.ema50) || (closes.length >= 50 ? smaLast(closes, 50) || 0 : 0);
      const rsi = Number(data?.rsi) || (closes.length >= 15 ? rsiWilder(closes, 14) : 55);
      if (ema50 > 0 && price < ema50) {
        skipped[sym] = `Close (${price.toFixed(2)}) below 50-EMA (${ema50.toFixed(2)}).`;
        continue;
      }
      const stop = Number(data?.stop) || Math.round(price * 0.96 * 100) / 100;
      const risk = Math.max(0.5, price - stop);
      signals.push({
        symbol: sym.toUpperCase(),
        setup: strategyName,
        score: Number(data?.score) || Math.round(Math.min(100, 60 + (rsi - 50) * 0.5)),
        trigger: Math.round(price * 100.2) / 100,
        stop,
        target1: Math.round((price + risk * 2) * 100) / 100,
        target2: Math.round((price + risk * 3.5) * 100) / 100,
        latest_close: price,
        ema50: ema50 || null,
        above_ema50_pct: ema50 > 0 ? Math.round(((price - ema50) / ema50) * 10000) / 100 : null,
      });
    }

    signals.sort((a, b) => Number(b.score || 0) - Number(a.score || 0));
    res.json({
      session_date: payload.session_date || istTodayISO(),
      regime,
      metrics: {
        qualified_count: blockedReason ? 0 : signals.length,
        scanned_count: Object.keys(stocks).length,
        blocked_reason: blockedReason,
      },
      signals: blockedReason ? [] : signals,
      skipped,
    });
  });

  app.post('/api/swing/live-screen', (req: Request, res: Response) => {
    const strategyName = String(req.body?.strategy_name || 'Trend Pullback');
    const strategyVersion = Number(req.body?.strategy_version || 1);
    const stockData = Array.isArray(req.body?.stockData) ? (req.body.stockData as Array<Record<string, unknown>>) : [];
    const criteriaOnly = /criteria|ema50/i.test(strategyName);
    const signals: Array<Record<string, unknown>> = [];
    const skipped: Record<string, string> = {};

    for (const row of stockData) {
      const sym = String(row.symbol || '').trim().toUpperCase();
      if (!sym) continue;
      const price = Number(row.price || 0);
      const ema50 = Number(row.ema50 || 0);
      const rsi = Number(row.rsi || 0);
      if (price <= 0) {
        skipped[sym] = 'Price unavailable.';
        continue;
      }
      if (criteriaOnly && ema50 > 0 && price <= ema50) {
        skipped[sym] = `Close ₹${price.toFixed(2)} not above EMA50 ₹${ema50.toFixed(2)}.`;
        continue;
      }
      if (!criteriaOnly && rsi > 0 && (rsi < 45 || rsi > 78)) {
        skipped[sym] = `RSI (${rsi}) outside momentum zone 45–78.`;
        continue;
      }
      const stop = Math.round(price * 0.96 * 100) / 100;
      const r = Math.max(1, price - stop);
      signals.push({
        symbol: sym,
        setup: strategyName,
        score: Number(row.rs || 75),
        trigger: Math.round(price * 100) / 100,
        stop,
        target1: Math.round((price + r * 2) * 100) / 100,
        target2: Math.round((price + r * 3.5) * 100) / 100,
        latest_close: price,
        ema50: ema50 || Math.round(price * 0.97 * 100) / 100,
        above_ema50_pct: ema50 > 0 ? Math.round(((price - ema50) / ema50) * 10000) / 100 : 3.0,
        reason: `${sym} qualified ${strategyName} screening checks.`,
      });
    }

    res.json({
      session_date: istTodayISO(),
      strategy_name: strategyName,
      strategy_version: strategyVersion,
      metrics: {
        qualified_count: signals.length,
        blocked_reason: null,
      },
      screen_metadata: {
        fetched_at: new Date().toISOString(),
        constituents: stockData.length,
        live_quotes: stockData.filter((r) => Number(r.price) > 0).length,
        daily_histories: stockData.length,
      },
      signals: signals.slice(0, 25),
      skipped,
    });
  });

  app.post('/api/swing/backtest', (req: Request, res: Response) => {
    const signals = Array.isArray(req.body?.signals) ? (req.body.signals as BacktestSignal[]) : [];
    const barsBySymbol = (req.body?.bars_by_symbol || {}) as Record<string, OhlcBar[]>;
    if (!signals.length || !Object.keys(barsBySymbol).length) {
      return res.status(400).json({ error: 'Provide non-empty signals array and bars_by_symbol map.' });
    }
    const result = runDeterministicBacktest(signals, barsBySymbol, {
      initialCapital: Number(req.body?.initial_capital || 1_000_000),
      maxHoldingSessions: Number(req.body?.max_holding_sessions || 20),
      riskPerTradePct: Number(req.body?.risk_per_trade_pct || 1.0),
    });
    res.json(result);
  });

  // Vite Dev Middleware or Static Production Serve
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Ledger server running on http://0.0.0.0:${PORT}`);
  });

  // Also run the broker OAuth callback listener on port 8787 (when different from PORT)
  const CALLBACK_PORT = Number(process.env.BROKER_CALLBACK_PORT || 8787);
  if (CALLBACK_PORT > 0 && CALLBACK_PORT !== PORT) {
    try {
      const callbackServer = http.createServer(app);
      callbackServer.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'EADDRINUSE') {
          console.log(`Port ${CALLBACK_PORT} is already in use; skipping duplicate broker callback listener.`);
        } else {
          console.warn(`Broker callback listener on port ${CALLBACK_PORT} unavailable: ${err.message}`);
        }
      });
      callbackServer.listen(CALLBACK_PORT, '127.0.0.1', () => {
        console.log(`Broker callback listener running on http://127.0.0.1:${CALLBACK_PORT}`);
      });
    } catch {
      // keep primary server healthy even if secondary callback port cannot bind
    }
  }
}

main().catch((err) => {
  console.error('Failed to start Ledger server:', err);
  process.exit(1);
});
