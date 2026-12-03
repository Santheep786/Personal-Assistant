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

// Runtime broker OAuth access tokens (held strictly in memory; overrides expired .env tokens on reconnect)
const brokerRuntimeTokens: { zerodha?: string | null; upstox?: string | null } = {};
const pendingBrokerStates = new Map<
  string,
  { broker: 'zerodha' | 'upstox'; redirectUri: string; expiresAt: number }
>();

const getZerodhaAccessToken = () =>
  brokerRuntimeTokens.zerodha === null ? '' : brokerRuntimeTokens.zerodha || envStr('ZERODHA_ACCESS_TOKEN');

const getUpstoxAccessToken = () =>
  brokerRuntimeTokens.upstox === null ? '' : brokerRuntimeTokens.upstox || envStr('UPSTOX_ACCESS_TOKEN');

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
  if (explicit && /^https:\/\//i.test(explicit)) return explicit;
  return getHostedCallbackUrl('zerodha', req);
};

let upstoxRedirectCache: { apiKey: string; callbackUrl: string; expiresAt: number } | null = null;

async function resolveUpstoxCallbackUrl(apiKey: string, req?: Request): Promise<string> {
  const hosted = getHostedCallbackUrl('upstox', req);
  if (upstoxRedirectCache && upstoxRedirectCache.apiKey === apiKey && upstoxRedirectCache.expiresAt > Date.now()) {
    return upstoxRedirectCache.callbackUrl;
  }

  const candidates: string[] = [hosted];
  const appHosted = `${getAppBaseUrl()}/api/upstox/callback`;
  if (!candidates.includes(appHosted)) candidates.push(appHosted);

  const explicit = envStr('UPSTOX_REDIRECT_URI');
  if (explicit && /^https?:\/\//i.test(explicit) && !candidates.includes(explicit)) {
    candidates.push(explicit);
  }
  const localFallback = 'http://127.0.0.1:8787/api/upstox/callback';
  if (!candidates.includes(localFallback)) {
    candidates.push(localFallback);
  }

  for (const candidate of candidates) {
    try {
      const qs = new URLSearchParams({
        client_id: apiKey,
        redirect_uri: candidate,
        response_type: 'code',
        state: 'probe',
      });
      const probe = await fetch(`https://api.upstox.com/v2/login/authorization/dialog?${qs.toString()}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(3500),
      });
      // Upstox returns 302 redirect to login.upstox.com when client_id + redirect_uri match the app registration
      if (probe.status >= 300 && probe.status < 400) {
        upstoxRedirectCache = {
          apiKey,
          callbackUrl: candidate,
          expiresAt: Date.now() + 60 * 1000,
        };
        return candidate;
      }
    } catch {
      // ignore transient timeout and try next candidate
    }
  }

  return explicit && /^https?:\/\//i.test(explicit) ? explicit : hosted;
}

function pruneExpiredStates() {
  const now = Date.now();
  for (const [k, v] of pendingBrokerStates.entries()) {
    if (v.expiresAt <= now) pendingBrokerStates.delete(k);
  }
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderOAuthCallbackHtml(payload: {
  type: 'OAUTH_AUTH_SUCCESS';
  broker: 'zerodha' | 'upstox';
  ok: boolean;
  message: string;
}): string {
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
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
        if (window.opener) {
          window.opener.postMessage(data, '*');
          setTimeout(function () { window.close(); }, 300);
        }
      })();
    </script>
  </body>
</html>`;
}

async function main() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  // Clean health check
  app.get('/api/health', (_req: Request, res: Response) => {
    const geminiKey = envStr('GEMINI_API_KEY');
    res.json({
      ok: true,
      geminiConfigured: Boolean(geminiKey && geminiKey !== 'MY_GEMINI_API_KEY'),
      brokers: {
        zerodha: Boolean(envStr('ZERODHA_API_KEY') && getZerodhaAccessToken()),
        upstox: Boolean(envStr('UPSTOX_API_KEY') && getUpstoxAccessToken()),
      },
    });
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

  // --- Broker Status, OAuth Connection & Live Holdings (never exposes tokens/secrets) ---
  app.get('/api/brokers', async (req: Request, res: Response) => {
    const zerodhaToken = getZerodhaAccessToken();
    const upstoxToken = getUpstoxAccessToken();
    const upstoxKey = envStr('UPSTOX_API_KEY');
    const upstoxConfigured = Boolean(upstoxKey && envStr('UPSTOX_API_SECRET'));
    const upstoxActiveCallback = upstoxConfigured
      ? await resolveUpstoxCallbackUrl(upstoxKey, req)
      : getHostedCallbackUrl('upstox', req);

    const status = {
      zerodha: {
        configured: Boolean(envStr('ZERODHA_API_KEY') && envStr('ZERODHA_API_SECRET')),
        connected: false,
        userName: '',
        callbackUrl: getZerodhaCallbackUrl(req),
        hostedCallbackUrl: getHostedCallbackUrl('zerodha', req),
        note: 'Connect your Zerodha Kite account using server-configured Kite Connect credentials.',
      },
      upstox: {
        configured: upstoxConfigured,
        connected: false,
        userName: '',
        callbackUrl: upstoxActiveCallback,
        hostedCallbackUrl: getHostedCallbackUrl('upstox', req),
        note: 'Connect your Upstox account using server-configured Upstox OAuth credentials.',
      },
    };

    if (envStr('ZERODHA_API_KEY') && zerodhaToken) {
      try {
        const r = await fetch('https://api.kite.trade/user/profile', {
          headers: {
            'X-Kite-Version': '3',
            Authorization: `token ${envStr('ZERODHA_API_KEY')}:${zerodhaToken}`,
          },
          signal: AbortSignal.timeout(6000),
        });
        if (r.ok) {
          const json = (await r.json()) as { data?: { user_name?: string; user_id?: string } };
          status.zerodha.connected = true;
          status.zerodha.userName = String(json.data?.user_name || json.data?.user_id || '');
          status.zerodha.note = status.zerodha.userName
            ? `Connected as ${status.zerodha.userName}.`
            : 'Connected to Zerodha Kite.';
        } else {
          status.zerodha.note = `Session returned HTTP ${r.status}. Click Connect Zerodha to refresh.`;
        }
      } catch {
        status.zerodha.note = 'Unable to reach Kite profile endpoint.';
      }
    } else if (!status.zerodha.configured) {
      status.zerodha.note = 'Set ZERODHA_API_KEY and ZERODHA_API_SECRET in server environment secrets.';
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
        if (r.ok) {
          const json = (await r.json()) as { data?: { user_name?: string; user_id?: string } };
          status.upstox.connected = true;
          status.upstox.userName = String(json.data?.user_name || json.data?.user_id || '');
          status.upstox.note = status.upstox.userName
            ? `Connected as ${status.upstox.userName}.`
            : 'Connected to Upstox.';
        } else {
          status.upstox.note = `Session returned HTTP ${r.status}. Click Connect Upstox to refresh.`;
        }
      } catch {
        status.upstox.note = 'Unable to reach Upstox profile endpoint.';
      }
    } else if (!status.upstox.configured) {
      status.upstox.note = 'Set UPSTOX_API_KEY and UPSTOX_API_SECRET in server environment secrets.';
    }

    res.json(status);
  });

  app.get('/api/zerodha/auth-url', (req: Request, res: Response) => {
    const apiKey = envStr('ZERODHA_API_KEY');
    const apiSecret = envStr('ZERODHA_API_SECRET');
    if (!apiKey || !apiSecret) {
      return res.status(503).json({ error: 'Zerodha API credentials are not configured on the server.' });
    }
    pruneExpiredStates();
    const state = crypto.randomBytes(24).toString('hex');
    const callbackUrl = getZerodhaCallbackUrl(req);
    pendingBrokerStates.set(state, {
      broker: 'zerodha',
      redirectUri: callbackUrl,
      expiresAt: Date.now() + 10 * 60 * 1000,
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

  app.get(['/api/zerodha/callback', '/api/zerodha/callback/'], async (req: Request, res: Response) => {
    const requestToken = String(req.query.request_token || '').trim();
    const statusParam = String(req.query.status || '').trim();
    const stateParam = String(req.query.state || '').trim();

    if (stateParam) {
      pruneExpiredStates();
      const pending = pendingBrokerStates.get(stateParam);
      if (!pending || pending.broker !== 'zerodha') {
        return res.status(400).send(
          renderOAuthCallbackHtml({
            type: 'OAUTH_AUTH_SUCCESS',
            broker: 'zerodha',
            ok: false,
            message: 'Zerodha login session expired. Please try connecting again.',
          })
        );
      }
      pendingBrokerStates.delete(stateParam);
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

    const apiKey = envStr('ZERODHA_API_KEY');
    const apiSecret = envStr('ZERODHA_API_SECRET');
    if (!apiKey || !apiSecret) {
      return res.status(503).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'zerodha',
          ok: false,
          message: 'Zerodha API credentials are not configured on the server.',
        })
      );
    }

    try {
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
        data?: { access_token?: string };
        message?: string;
      };
      const accessToken = json.data?.access_token;
      if (!tokenRes.ok || !accessToken) {
        return res.status(400).send(
          renderOAuthCallbackHtml({
            type: 'OAUTH_AUTH_SUCCESS',
            broker: 'zerodha',
            ok: false,
            message: json.message || `Zerodha token exchange failed (HTTP ${tokenRes.status}).`,
          })
        );
      }
      brokerRuntimeTokens.zerodha = accessToken;
      return res.send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'zerodha',
          ok: true,
          message: 'Zerodha Kite connected successfully. Closing window...',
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
  });

  app.get('/api/upstox/auth-url', async (req: Request, res: Response) => {
    const apiKey = envStr('UPSTOX_API_KEY');
    const apiSecret = envStr('UPSTOX_API_SECRET');
    if (!apiKey || !apiSecret) {
      return res.status(503).json({ error: 'Upstox API credentials are not configured on the server.' });
    }
    pruneExpiredStates();
    const state = crypto.randomBytes(24).toString('hex');
    const callbackUrl = await resolveUpstoxCallbackUrl(apiKey, req);
    pendingBrokerStates.set(state, {
      broker: 'upstox',
      redirectUri: callbackUrl,
      expiresAt: Date.now() + 10 * 60 * 1000,
    });
    const params = new URLSearchParams({
      client_id: apiKey,
      redirect_uri: callbackUrl,
      response_type: 'code',
      state,
    });
    res.json({
      url: `https://api.upstox.com/v2/login/authorization/dialog?${params.toString()}`,
      callbackUrl,
      hostedCallbackUrl: getHostedCallbackUrl('upstox', req),
      usesLocalRedirect: /^https?:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/i.test(callbackUrl),
    });
  });

  app.get(['/api/upstox/callback', '/api/upstox/callback/'], async (req: Request, res: Response) => {
    const code = String(req.query.code || '').trim();
    const stateParam = String(req.query.state || '').trim();

    pruneExpiredStates();
    const pending = stateParam ? pendingBrokerStates.get(stateParam) : undefined;
    if (!pending || pending.broker !== 'upstox') {
      return res.status(400).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'upstox',
          ok: false,
          message: 'Upstox login state is invalid or expired. Please try connecting again.',
        })
      );
    }
    pendingBrokerStates.delete(stateParam);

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
    const apiSecret = envStr('UPSTOX_API_SECRET');
    if (!apiKey || !apiSecret) {
      return res.status(503).send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'upstox',
          ok: false,
          message: 'Upstox API credentials are not configured on the server.',
        })
      );
    }

    try {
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
          redirect_uri: pending.redirectUri,
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: string;
        errors?: Array<{ message?: string }>;
      };
      const accessToken = json.access_token;
      if (!tokenRes.ok || !accessToken) {
        return res.status(400).send(
          renderOAuthCallbackHtml({
            type: 'OAUTH_AUTH_SUCCESS',
            broker: 'upstox',
            ok: false,
            message: json.errors?.[0]?.message || `Upstox token exchange failed (HTTP ${tokenRes.status}).`,
          })
        );
      }
      brokerRuntimeTokens.upstox = accessToken;
      return res.send(
        renderOAuthCallbackHtml({
          type: 'OAUTH_AUTH_SUCCESS',
          broker: 'upstox',
          ok: true,
          message: 'Upstox connected successfully. Closing window...',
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
  });

  app.post('/api/brokers/:broker/complete-redirect', async (req: Request, res: Response) => {
    const broker = String(req.params.broker || '').toLowerCase();
    if (broker !== 'zerodha' && broker !== 'upstox') {
      return res.status(400).json({ error: 'Unsupported broker.' });
    }
    const rawInput = String((req.body as { redirectedUrl?: string })?.redirectedUrl || '').trim();
    if (!rawInput) {
      return res.status(400).json({ error: 'Paste the redirected callback URL, query string, or token/code.' });
    }

    let parsedUrl: URL | null = null;
    let extractedTokenOrCode = '';
    if (/^https?:\/\//i.test(rawInput)) {
      try {
        parsedUrl = new URL(rawInput);
      } catch {
        return res.status(400).json({ error: 'Invalid URL. Copy the full address from the popup browser bar.' });
      }
    } else if (rawInput.includes('request_token=') || rawInput.includes('code=')) {
      const qs = new URLSearchParams(rawInput.replace(/^\?/, ''));
      extractedTokenOrCode = (
        broker === 'zerodha' ? qs.get('request_token') || '' : qs.get('code') || ''
      ).trim();
    } else {
      extractedTokenOrCode = rawInput;
    }

    if (broker === 'zerodha') {
      const requestToken = (parsedUrl ? parsedUrl.searchParams.get('request_token') || '' : extractedTokenOrCode).trim();
      if (!/^[a-zA-Z0-9_-]{8,256}$/.test(requestToken)) {
        return res.status(400).json({ error: 'No valid Zerodha request_token found in that input.' });
      }
      const apiKey = envStr('ZERODHA_API_KEY');
      const apiSecret = envStr('ZERODHA_API_SECRET');
      if (!apiKey || !apiSecret) {
        return res.status(503).json({ error: 'Zerodha API credentials are not configured on the server.' });
      }
      try {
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
          data?: { access_token?: string };
          message?: string;
        };
        const accessToken = json.data?.access_token;
        if (!tokenRes.ok || !accessToken) {
          return res.status(400).json({
            error: json.message || `Zerodha token exchange failed (HTTP ${tokenRes.status}).`,
          });
        }
        brokerRuntimeTokens.zerodha = accessToken;
        return res.json({ ok: true, broker: 'zerodha' });
      } catch {
        return res.status(502).json({ error: 'Unable to reach Zerodha session endpoint.' });
      }
    }

    // Upstox code exchange
    const code = (parsedUrl ? parsedUrl.searchParams.get('code') || '' : extractedTokenOrCode).trim();
    if (!code || code.length > 512 || /\s/.test(code)) {
      return res.status(400).json({ error: 'No valid Upstox authorization code found in that input.' });
    }
    const apiKey = envStr('UPSTOX_API_KEY');
    const apiSecret = envStr('UPSTOX_API_SECRET');
    if (!apiKey || !apiSecret) {
      return res.status(503).json({ error: 'Upstox API credentials are not configured on the server.' });
    }
    const usedRedirectUri = parsedUrl
      ? `${parsedUrl.origin}${parsedUrl.pathname}`
      : await resolveUpstoxCallbackUrl(apiKey, req);
    try {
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
          redirect_uri: usedRedirectUri,
          grant_type: 'authorization_code',
        }),
        signal: AbortSignal.timeout(12000),
      });
      const json = (await tokenRes.json().catch(() => ({}))) as {
        access_token?: string;
        errors?: Array<{ message?: string }>;
      };
      const accessToken = json.access_token;
      if (!tokenRes.ok || !accessToken) {
        return res.status(400).json({
          error: json.errors?.[0]?.message || `Upstox token exchange failed (HTTP ${tokenRes.status}).`,
        });
      }
      brokerRuntimeTokens.upstox = accessToken;
      return res.json({ ok: true, broker: 'upstox' });
    } catch {
      return res.status(502).json({ error: 'Unable to reach Upstox token endpoint.' });
    }
  });

  app.post('/api/brokers/:broker/disconnect', (req: Request, res: Response) => {
    const broker = String(req.params.broker || '').toLowerCase();
    if (broker !== 'zerodha' && broker !== 'upstox') {
      return res.status(400).json({ error: 'Unsupported broker.' });
    }
    brokerRuntimeTokens[broker] = null;
    res.json({ ok: true, broker });
  });

  app.get('/api/itos/settings', (_req: Request, res: Response) => {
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

  app.get('/api/portfolio', async (_req: Request, res: Response) => {
    const holdings: Array<Record<string, unknown>> = [];
    const notes: string[] = [];
    const zerodhaToken = getZerodhaAccessToken();
    const upstoxToken = getUpstoxAccessToken();

    if (envStr('ZERODHA_API_KEY') && zerodhaToken) {
      try {
        const r = await fetch('https://api.kite.trade/portfolio/holdings', {
          headers: {
            'X-Kite-Version': '3',
            Authorization: `token ${envStr('ZERODHA_API_KEY')}:${zerodhaToken}`,
          },
          signal: AbortSignal.timeout(8000),
        });
        if (r.ok) {
          const json = (await r.json()) as { data?: Array<Record<string, unknown>> };
          for (const row of json.data || []) {
            const qty = Math.max(
              0,
              Number(row.quantity || 0) + Number(row.t1_quantity || 0) - Number(row.used_quantity || 0)
            );
            const avg = Number(row.average_price || 0);
            const ltp = Number(row.last_price || 0);
            holdings.push({
              broker: 'Zerodha',
              symbol: String(row.tradingsymbol || ''),
              name: String(row.tradingsymbol || ''),
              assetType: 'Stock',
              exchange: String(row.exchange || 'NSE'),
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
          for (const row of json.data || []) {
            const qty = Number(row.quantity || 0);
            const avg = Number(row.average_price || 0);
            const ltp = Number(row.last_price || 0);
            holdings.push({
              broker: 'Upstox',
              symbol: String(row.trading_symbol || row.tradingsymbol || ''),
              name: String(row.company_name || row.trading_symbol || ''),
              assetType: 'Stock',
              exchange: String(row.exchange || 'NSE'),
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

    res.json({ holdings, notes });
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
      return { status: 503 as const, body: { error: 'Upstox is not connected. Connect Upstox in ITOS first.' } };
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
      return res.status(503).json({ error: 'Upstox is not connected. Connect Upstox in ITOS to load Nifty 50 option expiries.' });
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
        error: 'Upstox is not connected. Connect Upstox in ITOS first.',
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
                : 'Connect Upstox in ITOS to score technical health from daily candles.',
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
      session_date: payload.session_date || new Date().toISOString().slice(0, 10),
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
      session_date: new Date().toISOString().slice(0, 10),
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
