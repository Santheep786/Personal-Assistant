import React, { useEffect, useState } from 'react';
import { Bot, Check, Play, Plus, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import type { StockDataRow } from '../../types/ledger';
import { formatINR, uid } from '../../lib/ledgerMath';
import { ConfirmModal, EmptyState, Panel, SectionHeading } from '../ui';
import { apiFetch } from '../../lib/apiClient';

interface StrategyItem {
  name: string;
  slug: string;
  version: number;
  kind: 'equity' | 'options';
  screen_mode?: string;
  criteria_description?: string;
  universe?: { screen?: string };
  setups?: string[];
  position_sizing?: { risk_per_trade_pct?: number; max_position_pct?: number };
  risk_limits?: { max_open_positions?: number; max_total_open_risk_pct?: number; max_drawdown_pct?: number };
  time_stop?: { sessions?: number };
  options_config?: {
    underlying: string;
    strategy_type: string;
    max_expiry_days: number;
    target_regime: string;
    min_reward_risk: number;
    max_loss_inr: number;
    min_oi: number;
  };
}

interface ConditionDef {
  name: string;
  description: string;
  condition: Record<string, unknown>;
}

interface SwingSignal {
  symbol: string;
  setup: string;
  score: number;
  trigger: number;
  stop: number;
  target1: number;
  target2: number;
  latest_close: number;
  reason?: string;
}

interface TradeConfirmItem {
  id: string;
  symbol: string;
  setup: string;
  trigger: number;
  stop: number;
  target1: number;
  queuedAt: string;
  status: 'pending' | 'reviewed' | 'dismissed';
}

interface CachedDebate {
  signature: string;
  symbol: string;
  buyArgument: string;
  sellArgument: string;
  judgeVerdict: string;
  createdAt: string;
}

export function StrategiesExecutionTab({
  stockData,
}: {
  stockData: StockDataRow[];
}) {
  const [subTab, setSubTab] = useState<'strategies' | 'conditions' | 'daily_confirm' | 'backtest' | 'aibot'>('strategies');

  // 1. Strategy Builder state
  const [strategies, setStrategies] = useState<StrategyItem[]>([]);
  const [selectedSlug, setSelectedSlug] = useState('');
  const [sName, setSName] = useState('Custom Momentum Pullback');
  const [sKind, setSKind] = useState<'equity' | 'options'>('equity');
  const [sUniverse, setSUniverse] = useState('nifty_500');
  const [sRiskTrade, setSRiskTrade] = useState('1.0');
  const [sMaxOpenRisk, setSMaxOpenRisk] = useState('5.0');
  const [sTimeStop, setSTimeStop] = useState('15');
  const [sCriteria, setSCriteria] = useState('');
  const [draftPrompt, setDraftPrompt] = useState('');
  const [strategyMsg, setStrategyMsg] = useState('');
  const [screenSignals, setScreenSignals] = useState<SwingSignal[]>([]);
  const [deleteStrategyTarget, setDeleteStrategyTarget] = useState<StrategyItem | null>(null);
  const [deleteConditionTarget, setDeleteConditionTarget] = useState<ConditionDef | null>(null);

  // 2. Condition Builder state
  const [conditions, setConditions] = useState<ConditionDef[]>([]);
  const [cName, setCName] = useState('Price Above EMA50');
  const [cDesc, setCDesc] = useState('Close strictly greater than 50-bar EMA');
  const [cJson, setCJson] = useState(
    JSON.stringify(
      { op: '>', left: { indicator: 'close' }, right: { indicator: 'ema', period: 50 } },
      null,
      2
    )
  );
  const [cClosesInput, setCClosesInput] = useState('');
  const [cMsg, setCMsg] = useState('');

  // 3. Daily Market Analysis & Confirmation Queue
  const [dailyRegime, setDailyRegime] = useState<'BULL' | 'NEUTRAL' | 'BEAR'>('NEUTRAL');
  const [dailySignals, setDailySignals] = useState<SwingSignal[]>([]);
  const [dailyNote, setDailyNote] = useState('');
  const [confirmQueue, setConfirmQueue] = useState<TradeConfirmItem[]>(() => {
    try {
      const raw = localStorage.getItem('market.tradeConfirmQueue.v1');
      return raw ? JSON.parse(raw) : [];
    } catch {
      return [];
    }
  });
  const [checkStates, setCheckStates] = useState<Record<string, [boolean, boolean, boolean]>>({});

  // 4. Signal Backtest state (requires user-supplied real OHLC bars)
  const [btCapital, setBtCapital] = useState('');
  const [btRiskPct, setBtRiskPct] = useState('');
  const [btHoldSessions, setBtHoldSessions] = useState('');
  const [btSymbol, setBtSymbol] = useState(stockData[0]?.symbol || '');
  const [btTrigger, setBtTrigger] = useState('');
  const [btStop, setBtStop] = useState('');
  const [btTarget1, setBtTarget1] = useState('');
  const [btBarsJson, setBtBarsJson] = useState('');
  const [btResult, setBtResult] = useState<Record<string, unknown> | null>(null);
  const [btError, setBtError] = useState('');

  // 5. Three-AI Bot with Cache & Top-5 Batch
  const [debateSymbol, setDebateSymbol] = useState(() => localStorage.getItem('ledger.market.lastSymbol') || stockData[0]?.symbol || '');
  const [debateLoading, setDebateLoading] = useState(false);
  const [debateError, setDebateError] = useState('');
  const [debateResult, setDebateResult] = useState<CachedDebate | null>(null);
  const [batchResults, setBatchResults] = useState<Array<{ symbol: string; summary: string }>>([]);
  const [batchLoading, setBatchLoading] = useState(false);

  const persistQueue = (next: TradeConfirmItem[]) => {
    setConfirmQueue(next);
    localStorage.setItem('market.tradeConfirmQueue.v1', JSON.stringify(next));
  };

  const loadStrategies = async () => {
    try {
      const r = await apiFetch('/api/strategies');
      if (r.ok) {
        const d = (await r.json()) as { strategies?: StrategyItem[] };
        const list = Array.isArray(d.strategies) ? d.strategies : [];
        setStrategies(list);
        if (list.length > 0 && !selectedSlug) {
          selectStrategy(list[0]);
        }
      }
    } catch {
      // ignore
    }
  };

  const loadConditions = async () => {
    try {
      const r = await apiFetch('/api/conditions');
      if (r.ok) {
        const d = (await r.json()) as { conditions?: ConditionDef[] };
        setConditions(Array.isArray(d.conditions) ? d.conditions : []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadStrategies();
    loadConditions();
  }, []);

  const selectStrategy = (s: StrategyItem) => {
    setSelectedSlug(`${s.slug}:${s.version}`);
    setSName(s.name);
    setSKind(s.kind);
    setSUniverse(s.universe?.screen || 'nifty_500');
    setSRiskTrade(String(s.position_sizing?.risk_per_trade_pct ?? 1.0));
    setSMaxOpenRisk(String(s.risk_limits?.max_total_open_risk_pct ?? 5.0));
    setSTimeStop(String(s.time_stop?.sessions ?? 15));
    setSCriteria(s.criteria_description || '');
  };

  const buildStrategyPayload = () => ({
    name: sName.trim(),
    kind: sKind,
    universe: { screen: sUniverse },
    criteria_description: sCriteria.trim(),
    position_sizing: { risk_per_trade_pct: Number(sRiskTrade) || 1, max_position_pct: 10 },
    risk_limits: { max_open_positions: 8, max_total_open_risk_pct: Number(sMaxOpenRisk) || 5, max_drawdown_pct: 10 },
    time_stop: { sessions: Number(sTimeStop) || 15 },
    setups: [sKind === 'options' ? 'defined_risk_butterfly' : 'trend_pullback'],
  });

  const runThreeAIDebate = async (symInput: string, forceFresh = false) => {
    const sym = symInput.trim().toUpperCase();
    if (!sym) return;
    localStorage.setItem('ledger.market.lastSymbol', sym);
    const stockRow = stockData.find((r) => r.symbol.toUpperCase() === sym) || null;
    const research = JSON.stringify({ symbol: sym, stock_data_row: stockRow });
    const sig = `${sym}:${stockRow?.updatedAt || 'none'}:${stockRow?.price || 0}`;

    if (!forceFresh) {
      try {
        const cacheRaw = localStorage.getItem('market.debateCache.v1');
        const cache: CachedDebate[] = cacheRaw ? JSON.parse(cacheRaw) : [];
        const hit = cache.find((c) => c.signature === sig);
        if (hit) {
          setDebateResult(hit);
          return;
        }
      } catch {
        // ignore bad cache
      }
    }

    setDebateLoading(true);
    setDebateError('');
    try {
      const callRole = async (system: string, prompt: string) => {
        const res = await apiFetch('/api/ai', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ system, prompt }),
        });
        const data = (await res.json()) as { text?: string; error?: string };
        if (!res.ok) throw new Error(data.error || `AI error (${res.status})`);
        return data.text || '';
      };

      const [buyArgument, sellArgument] = await Promise.all([
        callRole('You are a disciplined BUY-side equity research advocate. Never invent prices or advise automatic orders.', `Research snapshot:\n${research}\n\nProvide 3-5 numbered BUY points citing only supplied evidence.`),
        callRole('You are a disciplined SELL-side risk advocate. Never invent prices or advise automatic orders.', `Research snapshot:\n${research}\n\nProvide 3-5 numbered SELL / risk points citing only supplied evidence.`),
      ]);
      const judgeVerdict = await callRole(
        'You are a neutral equity research judge. Start line 1 with VERDICT: BUY, VERDICT: SELL, or VERDICT: HOLD. Evaluate points strictly from supplied evidence.',
        `Snapshot:\n${research}\n\nBUY:\n${buyArgument}\n\nSELL:\n${sellArgument}`
      );
      const fresh: CachedDebate = {
        signature: sig,
        symbol: sym,
        buyArgument,
        sellArgument,
        judgeVerdict,
        createdAt: new Date().toLocaleTimeString('en-IN'),
      };
      setDebateResult(fresh);

      try {
        const cacheRaw = localStorage.getItem('market.debateCache.v1');
        const prev: CachedDebate[] = cacheRaw ? JSON.parse(cacheRaw) : [];
        const nextCache = [fresh, ...prev.filter((c) => c.signature !== sig)].slice(0, 10);
        localStorage.setItem('market.debateCache.v1', JSON.stringify(nextCache));
      } catch {
        // ignore storage quota
      }
    } catch (err) {
      setDebateError(err instanceof Error ? err.message : 'Debate failed');
    } finally {
      setDebateLoading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1 w-fit">
        {(
          [
            ['strategies', 'Strategy Builder'],
            ['conditions', 'Condition Builder'],
            ['daily_confirm', 'Daily & Confirm Queue'],
            ['backtest', 'Signal Backtest'],
            ['aibot', 'Enhanced 3-AI Bot'],
          ] as const
        ).map(([k, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setSubTab(k)}
            className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
              subTab === k
                ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                : 'text-[#535E70] dark:text-[#A6B3C6]'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* 1. STRATEGY BUILDER */}
      {subTab === 'strategies' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Panel>
            <SectionHeading title={`Saved Strategies (${strategies.length})`} subtitle="Versioned immutable rulesets" />
            <div className="space-y-2 max-h-96 overflow-y-auto">
              {strategies.map((s) => {
                const key = `${s.slug}:${s.version}`;
                return (
                  <div
                    key={key}
                    className={`p-3 rounded-lg border flex items-start justify-between gap-2 ${
                      selectedSlug === key
                        ? 'border-[#2F6647] bg-[#E9F3ED] dark:bg-[#173223]'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]'
                    }`}
                  >
                    <button type="button" onClick={() => selectStrategy(s)} className="text-left flex-1 min-w-0">
                      <div className="text-sm font-semibold truncate">{s.name}</div>
                      <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                        v{s.version} · {s.kind} · {s.universe?.screen || 'nifty_500'}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteStrategyTarget(s)}
                      className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                      aria-label={`Delete ${s.name}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          </Panel>

          <Panel className="lg:col-span-2 space-y-4">
            <SectionHeading title="Strategy Builder & Live Screener" subtitle="Draft from plain English, validate rules, save new immutable versions, and run live screen" />

            <div className="p-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] flex flex-wrap gap-2">
              <input
                value={draftPrompt}
                onChange={(e) => setDraftPrompt(e.target.value)}
                placeholder="Prompt-to-Draft (e.g. Nifty 500 stage 2 breakout with 1% ATR risk and 18-day time stop)"
                className="flex-1 min-w-[240px] px-3 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await apiFetch('/api/strategies/draft', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ strategy_name: sName || 'Draft Strategy', request: draftPrompt || 'Stage 2 pullback' }),
                  });
                  const d = (await res.json()) as { strategy?: StrategyItem; error?: string };
                  if (d.strategy) {
                    selectStrategy(d.strategy);
                    setStrategyMsg('Draft populated from prompt. Review and click Save Next Version.');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold"
              >
                <Sparkles className="w-3.5 h-3.5" /> Generate Draft
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
              <label>
                <span className="font-semibold block mb-1">Strategy Name</span>
                <input value={sName} onChange={(e) => setSName(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
              </label>
              <label>
                <span className="font-semibold block mb-1">Kind</span>
                <select value={sKind} onChange={(e) => setSKind(e.target.value as 'equity' | 'options')} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                  <option value="equity">Equity Swing</option>
                  <option value="options">Nifty 50 Options</option>
                </select>
              </label>
              <label>
                <span className="font-semibold block mb-1">Universe</span>
                <select value={sUniverse} onChange={(e) => setSUniverse(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                  <option value="nifty_500">Nifty 500</option>
                  <option value="nifty_50">Nifty 50</option>
                  <option value="nifty_50_options">Nifty 50 Options</option>
                </select>
              </label>
              <label>
                <span className="font-semibold block mb-1">Risk / Trade (%)</span>
                <input type="number" step="0.1" value={sRiskTrade} onChange={(e) => setSRiskTrade(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
              </label>
              <label>
                <span className="font-semibold block mb-1">Max Open Risk (%)</span>
                <input type="number" step="0.5" value={sMaxOpenRisk} onChange={(e) => setSMaxOpenRisk(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
              </label>
              <label>
                <span className="font-semibold block mb-1">Time Stop (sessions)</span>
                <input type="number" min="1" value={sTimeStop} onChange={(e) => setSTimeStop(e.target.value)} className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
              </label>
            </div>

            <div className="p-3 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs text-[#535E70] dark:text-[#A6B3C6]">
              <strong className="text-[#192231] dark:text-[#EEF2F7]">Plain-English Summary: </strong>
              Scans <strong>{sUniverse}</strong> ({sKind}) risking <strong>{sRiskTrade}%</strong> per trade up to <strong>{sMaxOpenRisk}%</strong> total open portfolio heat, exiting stalled setups after <strong>{sTimeStop} sessions</strong>. Research only — zero auto orders.
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await apiFetch('/api/strategies/validate', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ strategy: buildStrategyPayload() }),
                  });
                  const d = (await res.json()) as { valid: boolean; errors: string[] };
                  setStrategyMsg(d.valid ? 'Validation passed cleanly.' : `Validation error: ${d.errors.join(' ')}`);
                }}
                className="px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold"
              >
                Validate Rules
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await apiFetch('/api/strategies/version', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ strategy: buildStrategyPayload() }),
                  });
                  const d = (await res.json()) as StrategyItem & { error?: string };
                  if (!res.ok) {
                    setStrategyMsg(d.error || 'Could not save strategy');
                  } else {
                    setStrategyMsg(`Saved "${d.name}" v${d.version}.`);
                    await loadStrategies();
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold"
              >
                Save Next Version
              </button>
              <button
                type="button"
                onClick={async () => {
                  const res = await apiFetch('/api/swing/live-screen', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ strategy_name: sName, strategy_version: 1, stockData }),
                  });
                  const d = (await res.json()) as { signals?: SwingSignal[] };
                  setScreenSignals(Array.isArray(d.signals) ? d.signals : []);
                  setStrategyMsg(`Live screener matched ${d.signals?.length || 0} stocks from StockData.`);
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" /> Run Live Screen
              </button>
            </div>

            {strategyMsg && <p className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D]">{strategyMsg}</p>}

            {screenSignals.length > 0 && (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs pt-2">
                {screenSignals.map((sig) => (
                  <div key={sig.symbol} className="py-2 flex items-center justify-between gap-2">
                    <div>
                      <strong>{sig.symbol}</strong> · Score {sig.score} · Entry {formatINR(sig.trigger)} / Stop {formatINR(sig.stop)}
                    </div>
                    <span className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">T1 {formatINR(sig.target1)}</span>
                  </div>
                ))}
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* 2. CONDITION BUILDER */}
      {subTab === 'conditions' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Panel>
            <SectionHeading title={`Saved Conditions (${conditions.length})`} />
            <div className="space-y-2">
              {conditions.map((c) => (
                <div key={c.name} className="p-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] flex items-start justify-between gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() => {
                      setCName(c.name);
                      setCDesc(c.description);
                      setCJson(JSON.stringify(c.condition, null, 2));
                    }}
                    className="text-left flex-1"
                  >
                    <div className="font-semibold">{c.name}</div>
                    <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">{c.description}</div>
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleteConditionTarget(c)}
                    className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                    aria-label={`Delete ${c.name}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          </Panel>

          <Panel className="lg:col-span-2 space-y-4">
            <SectionHeading title="Safe AST Condition Editor & Series Evaluator" subtitle="Zero eval(); uses bounded recursive indicator AST on /api/conditions/evaluate" />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <input value={cName} onChange={(e) => setCName(e.target.value)} placeholder="Condition Name" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
              <input value={cDesc} onChange={(e) => setCDesc(e.target.value)} placeholder="Description" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]" />
            </div>
            <textarea
              rows={5}
              value={cJson}
              onChange={(e) => setCJson(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
            />
            <div>
              <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">Closes Series (comma-separated real prices)</span>
              <input
                value={cClosesInput}
                onChange={(e) => setCClosesInput(e.target.value)}
                placeholder="Paste comma-separated closing prices (at least 2 values)"
                className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const parsed = JSON.parse(cJson);
                    const res = await apiFetch('/api/conditions/validate', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ condition: parsed }),
                    });
                    const d = (await res.json()) as { valid: boolean; errors: string[] };
                    setCMsg(d.valid ? 'AST Valid.' : `Invalid AST: ${d.errors.join(' ')}`);
                  } catch {
                    setCMsg('Invalid JSON syntax in condition expression.');
                  }
                }}
                className="px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold"
              >
                Validate AST
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const parsed = JSON.parse(cJson);
                    const res = await apiFetch('/api/conditions', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ name: cName, description: cDesc, condition: parsed }),
                    });
                    const d = (await res.json()) as { error?: string };
                    if (!res.ok) setCMsg(d.error || 'Save failed');
                    else {
                      setCMsg(`Saved condition "${cName}".`);
                      await loadConditions();
                    }
                  } catch {
                    setCMsg('Invalid JSON syntax.');
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold"
              >
                Save Condition
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const parsed = JSON.parse(cJson);
                    const closes = cClosesInput
                      .split(',')
                      .map((s) => Number(s.trim()))
                      .filter((n) => Number.isFinite(n) && n > 0);
                    if (closes.length < 2) {
                      setCMsg('Enter at least 2 real closing prices to evaluate.');
                      return;
                    }
                    const res = await apiFetch('/api/conditions/evaluate', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ condition: parsed, series: { closes } }),
                    });
                    const d = (await res.json()) as { passed?: boolean; explanation?: string; error?: string };
                    setCMsg(res.ok ? `${d.passed ? 'PASSED' : 'FAILED'}: ${d.explanation || ''}` : d.error || 'Eval failed');
                  } catch {
                    setCMsg('Invalid JSON syntax.');
                  }
                }}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold"
              >
                <Play className="w-3.5 h-3.5" /> Test Evaluate Series
              </button>
            </div>
            {cMsg && <p className="text-xs font-semibold text-[#2F6647] dark:text-[#57B67D]">{cMsg}</p>}
          </Panel>
        </div>
      )}

      {/* 3. DAILY MARKET ANALYSIS & TRADE CONFIRMATIONS QUEUE */}
      {subTab === 'daily_confirm' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Panel>
            <SectionHeading
              title="Daily Swing Analysis (/api/swing/daily)"
              subtitle="Screens supplied StockData under selected regime; queue signals for manual risk checklist"
            />
            <div className="flex flex-wrap gap-2 mb-4 text-xs">
              <select value={dailyRegime} onChange={(e) => setDailyRegime(e.target.value as typeof dailyRegime)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                <option value="BULL">BULL Regime</option>
                <option value="NEUTRAL">NEUTRAL Regime</option>
                <option value="BEAR">BEAR Regime (Blocks Longs)</option>
              </select>
              <button
                type="button"
                onClick={async () => {
                  const stocks: Record<string, Record<string, unknown>> = {};
                  for (const row of stockData) {
                    stocks[row.symbol] = { price: row.price, rsi: row.rsi, score: row.rs };
                  }
                  const res = await apiFetch('/api/swing/daily', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      strategy_name: sName,
                      payload: { regime: dailyRegime, stocks },
                    }),
                  });
                  const d = (await res.json()) as { signals?: SwingSignal[]; metrics?: { blocked_reason?: string; qualified_count?: number } };
                  setDailySignals(Array.isArray(d.signals) ? d.signals : []);
                  setDailyNote(d.metrics?.blocked_reason || `Qualified ${d.metrics?.qualified_count || 0} setups under ${dailyRegime}.`);
                }}
                className="px-4 py-2 rounded-lg bg-[#2F6647] text-white font-semibold"
              >
                Run Daily Scan
              </button>
            </div>
            {dailyNote && <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6] mb-3">{dailyNote}</p>}
            {dailySignals.length === 0 ? (
              <EmptyState title="No daily signals yet" description="Run Daily Scan above to evaluate StockData candidates." />
            ) : (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
                {dailySignals.map((sig) => (
                  <div key={sig.symbol} className="py-2.5 flex items-center justify-between gap-2">
                    <div>
                      <div className="font-semibold text-sm">{sig.symbol} · Score {sig.score}</div>
                      <div className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                        Trigger {formatINR(sig.trigger)} · Stop {formatINR(sig.stop)} · T1 {formatINR(sig.target1)}
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        persistQueue([
                          {
                            id: uid(),
                            symbol: sig.symbol,
                            setup: sig.setup,
                            trigger: sig.trigger,
                            stop: sig.stop,
                            target1: sig.target1,
                            queuedAt: new Date().toLocaleTimeString('en-IN'),
                            status: 'pending',
                          },
                          ...confirmQueue,
                        ]);
                      }}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold shrink-0"
                    >
                      <Plus className="w-3 h-3" /> Queue Check
                    </button>
                  </div>
                ))}
              </div>
            )}
          </Panel>

          <Panel>
            <SectionHeading
              title={`Trade Confirmations Queue (${confirmQueue.filter((q) => q.status === 'pending').length})`}
              subtitle="Requires 3 manual risk acknowledgements before logging. Never executes broker orders."
              action={<ShieldCheck className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
            />
            {confirmQueue.length === 0 ? (
              <EmptyState title="Queue is empty" description="Queue any daily signal from the left panel to complete the 3-step manual risk review." />
            ) : (
              <div className="space-y-3 max-h-[420px] overflow-y-auto">
                {confirmQueue.map((item) => {
                  const checks = checkStates[item.id] || [false, false, false];
                  const allChecked = checks[0] && checks[1] && checks[2];
                  return (
                    <div key={item.id} className="p-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs space-y-2">
                      <div className="flex justify-between items-center">
                        <strong>{item.symbol} ({item.setup})</strong>
                        <span className="font-mono-num text-[11px] uppercase font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          {item.status} · {item.queuedAt}
                        </span>
                      </div>
                      <div className="font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                        Trigger {formatINR(item.trigger)} · Stop {formatINR(item.stop)} · Target {formatINR(item.target1)}
                      </div>
                      {item.status === 'pending' && (
                        <>
                          {[
                            'Position size verified within max risk %',
                            'Stop loss & 2R+ reward-to-risk checked on chart',
                            'Acknowledge manual execution only (zero auto-orders)',
                          ].map((label, ci) => (
                            <label key={ci} className="flex items-center gap-2 text-[11px]">
                              <input
                                type="checkbox"
                                checked={checks[ci]}
                                onChange={(e) => {
                                  const next: [boolean, boolean, boolean] = [...checks] as [boolean, boolean, boolean];
                                  next[ci] = e.target.checked;
                                  setCheckStates({ ...checkStates, [item.id]: next });
                                }}
                              />
                              {label}
                            </label>
                          ))}
                          <div className="flex gap-2 pt-1">
                            <button
                              type="button"
                              disabled={!allChecked}
                              onClick={() => persistQueue(confirmQueue.map((q) => (q.id === item.id ? { ...q, status: 'reviewed' } : q)))}
                              className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#2F6647] text-white font-semibold disabled:opacity-40"
                            >
                              <Check className="w-3 h-3" /> Confirm Review
                            </button>
                            <button
                              type="button"
                              onClick={() => persistQueue(confirmQueue.map((q) => (q.id === item.id ? { ...q, status: 'dismissed' } : q)))}
                              className="px-3 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] font-semibold"
                            >
                              Dismiss
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Panel>
        </div>
      )}

      {/* 4. SIGNAL BACKTEST */}
      {subTab === 'backtest' && (
        <Panel>
          <SectionHeading
            title="Deterministic Signal Backtest Engine (/api/swing/backtest)"
            subtitle="Simulates bar-by-bar entry trigger, stop-loss, R-target exit, and time-stop using real OHLC bars you provide"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs mb-3">
            <label>
              <span className="font-semibold block mb-1">Initial Capital (INR)</span>
              <input type="number" step="50000" value={btCapital} onChange={(e) => setBtCapital(e.target.value)} placeholder="e.g. 1000000" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold block mb-1">Risk / Trade (%)</span>
              <input type="number" step="0.25" value={btRiskPct} onChange={(e) => setBtRiskPct(e.target.value)} placeholder="e.g. 1.0" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold block mb-1">Max Hold Sessions</span>
              <input type="number" min="3" max="60" value={btHoldSessions} onChange={(e) => setBtHoldSessions(e.target.value)} placeholder="e.g. 20" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
            </label>
            <label>
              <span className="font-semibold block mb-1">Symbol</span>
              <input type="text" value={btSymbol} onChange={(e) => setBtSymbol(e.target.value.toUpperCase())} placeholder="Enter symbol" className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num uppercase" />
            </label>
            <label>
              <span className="font-semibold block mb-1">Trigger / Stop / Target1</span>
              <div className="grid grid-cols-3 gap-1.5">
                <input type="number" step="0.05" value={btTrigger} onChange={(e) => setBtTrigger(e.target.value)} placeholder="Entry" className="w-full px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
                <input type="number" step="0.05" value={btStop} onChange={(e) => setBtStop(e.target.value)} placeholder="Stop" className="w-full px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
                <input type="number" step="0.05" value={btTarget1} onChange={(e) => setBtTarget1(e.target.value)} placeholder="Target" className="w-full px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num" />
              </div>
            </label>
            <div className="flex items-end">
              <button
                type="button"
                onClick={async () => {
                  setBtError('');
                  setBtResult(null);
                  const sym = btSymbol.trim().toUpperCase();
                  const capital = Number(btCapital);
                  const riskPct = Number(btRiskPct);
                  const holdSessions = Number(btHoldSessions);
                  const trigger = Number(btTrigger);
                  const stop = Number(btStop);
                  const target1 = Number(btTarget1) || 0;
                  if (!sym) {
                    setBtError('Enter a stock symbol.');
                    return;
                  }
                  if (!(capital > 0) || !(riskPct > 0) || !(holdSessions >= 1)) {
                    setBtError('Enter positive capital, risk %, and max hold sessions.');
                    return;
                  }
                  if (!(trigger > 0) || !(stop > 0) || trigger <= stop) {
                    setBtError('Enter valid positive Trigger and Stop prices (Trigger > Stop).');
                    return;
                  }
                  let bars: Array<{ date: string; open: number; high: number; low: number; close: number; volume?: number }> = [];
                  try {
                    const parsed = JSON.parse(btBarsJson || '[]');
                    if (!Array.isArray(parsed)) throw new Error('OHLC bars must be a JSON array.');
                    bars = parsed;
                  } catch {
                    setBtError('Paste a valid JSON array of real daily OHLC bars ({date, open, high, low, close}).');
                    return;
                  }
                  if (bars.length < 2) {
                    setBtError('At least 2 real daily OHLC bars are required to run a deterministic backtest.');
                    return;
                  }
                  try {
                    const res = await apiFetch('/api/swing/backtest', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({
                        initial_capital: capital,
                        risk_per_trade_pct: riskPct,
                        max_holding_sessions: holdSessions,
                        signals: [
                          {
                            symbol: sym,
                            date: String(bars[0]?.date || ''),
                            trigger,
                            stop,
                            target1: target1 > trigger ? target1 : undefined,
                          },
                        ],
                        bars_by_symbol: { [sym]: bars },
                      }),
                    });
                    const d = (await res.json()) as Record<string, unknown> & { error?: string };
                    if (!res.ok) throw new Error(d.error || 'Backtest error');
                    setBtResult(d);
                  } catch (err) {
                    setBtError(err instanceof Error ? err.message : 'Backtest failed');
                  }
                }}
                className="w-full py-2 rounded-lg bg-[#2F6647] text-white font-semibold"
              >
                Run Backtest
              </button>
            </div>
          </div>
          <label className="block text-xs mb-4">
            <span className="font-semibold block mb-1">Real Daily OHLC Bars (JSON Array)</span>
            <textarea
              rows={4}
              value={btBarsJson}
              onChange={(e) => setBtBarsJson(e.target.value)}
              placeholder='[{"date":"YYYY-MM-DD","open":100,"high":103,"low":99,"close":102}]'
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num"
            />
          </label>

          {btError && <p className="text-xs text-[#B83B3B] dark:text-[#EA7373]">{btError}</p>}
          {btResult && (
            <div className="p-4 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs font-mono-num space-y-2">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div><span className="font-sans text-[#535E70] dark:text-[#A6B3C6] block">Ending Capital</span><strong>{formatINR(Number((btResult.metrics as Record<string, unknown>)?.final_equity ?? (btResult.summary as Record<string, unknown>)?.ending_capital ?? 0))}</strong></div>
                <div><span className="font-sans text-[#535E70] dark:text-[#A6B3C6] block">Total Return</span><strong>{Number((btResult.metrics as Record<string, unknown>)?.total_return_pct ?? (btResult.summary as Record<string, unknown>)?.total_return_pct ?? 0).toFixed(2)}%</strong></div>
                <div><span className="font-sans text-[#535E70] dark:text-[#A6B3C6] block">Win Rate</span><strong>{Number((btResult.metrics as Record<string, unknown>)?.win_rate_pct ?? (btResult.summary as Record<string, unknown>)?.win_rate_pct ?? 0).toFixed(1)}%</strong></div>
                <div><span className="font-sans text-[#535E70] dark:text-[#A6B3C6] block">Profit Factor</span><strong>{String((btResult.metrics as Record<string, unknown>)?.profit_factor ?? (btResult.summary as Record<string, unknown>)?.profit_factor ?? '—')}</strong></div>
              </div>
              <pre className="text-[11px] overflow-x-auto pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">{JSON.stringify(btResult.trades || btResult, null, 2)}</pre>
            </div>
          )}
        </Panel>
      )}

      {/* 5. ENHANCED THREE-AI BOT */}
      {subTab === 'aibot' && (
        <Panel>
          <SectionHeading
            title="Enhanced Three-AI Research Bot (Buy / Sell / Judge + Top-5 Batch)"
            subtitle="Uses localStorage signature cache (up to 10 runs) to avoid redundant AI calls. Informational only."
            action={<Bot className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
          />
          <div className="flex flex-wrap gap-2.5 mb-5">
            <input
              type="text"
              maxLength={25}
              value={debateSymbol}
              onChange={(e) => setDebateSymbol(e.target.value)}
              placeholder="Enter symbol"
              className="w-56 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm font-mono-num uppercase"
            />
            <button
              type="button"
              onClick={() => runThreeAIDebate(debateSymbol, false)}
              disabled={debateLoading || !debateSymbol.trim()}
              className="px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60"
            >
              {debateLoading ? 'Running 3-AI Debate...' : 'Run Research Debate'}
            </button>
            <button
              type="button"
              onClick={() => runThreeAIDebate(debateSymbol, true)}
              disabled={debateLoading || !debateSymbol.trim()}
              className="px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold disabled:opacity-60"
            >
              Force Fresh
            </button>
            <button
              type="button"
              disabled={batchLoading || stockData.length === 0}
              onClick={async () => {
                setBatchLoading(true);
                const top5 = [...stockData].sort((a, b) => (b.rs || 0) - (a.rs || 0)).slice(0, 5);
                try {
                  const res = await apiFetch('/api/ai', {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                      system: 'You are a portfolio judge summarizing Top-5 equity screener leaders in one concise verdict line per symbol based strictly on the supplied metrics.',
                      prompt: `StockData leaders:\n${JSON.stringify(top5)}`,
                    }),
                  });
                  const d = (await res.json()) as { text?: string; error?: string };
                  setBatchResults([{ symbol: top5.map((x) => x.symbol).join(', '), summary: d.text || d.error || '' }]);
                } finally {
                  setBatchLoading(false);
                }
              }}
              className="px-4 py-2 rounded-lg border border-[#2F6647] text-[#2F6647] dark:text-[#57B67D] text-xs font-semibold disabled:opacity-50"
            >
              {batchLoading ? 'Screening Top-5...' : 'Top-5 Batch Verdict'}
            </button>
          </div>

          {debateError && <p className="text-xs font-medium text-[#B83B3B] dark:text-[#EA7373] mb-4">{debateError}</p>}

          {batchResults.length > 0 && (
            <div className="mb-4 p-3.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] text-xs space-y-1">
              <div className="font-semibold text-[#2F6647] dark:text-[#57B67D]">Top-5 Batch Judge Readout ({batchResults[0].symbol})</div>
              <div className="whitespace-pre-wrap leading-relaxed">{batchResults[0].summary}</div>
            </div>
          )}

          {debateResult ? (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div className="p-4 rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#2F6647] dark:text-[#57B67D] mb-2">BUY Advocate</h3>
                <div className="text-xs whitespace-pre-wrap leading-relaxed">{debateResult.buyArgument}</div>
              </div>
              <div className="p-4 rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#B83B3B] dark:text-[#EA7373] mb-2">SELL Advocate</h3>
                <div className="text-xs whitespace-pre-wrap leading-relaxed">{debateResult.sellArgument}</div>
              </div>
              <div className="p-4 rounded-xl border border-[#192231]/20 dark:border-[#27354A] bg-white dark:bg-[#131C2B]">
                <h3 className="text-xs font-semibold uppercase tracking-wider mb-2">
                  Neutral Judge · {debateResult.symbol} ({debateResult.createdAt})
                </h3>
                <div className="text-xs whitespace-pre-wrap leading-relaxed">{debateResult.judgeVerdict}</div>
              </div>
            </div>
          ) : (
            <EmptyState title="Enter a symbol to start a debate" description="Click Run Research Debate to compare BUY and SELL arguments against your StockData snapshot." />
          )}
        </Panel>
      )}

      <ConfirmModal
        open={Boolean(deleteStrategyTarget)}
        title="Delete Strategy Version?"
        message={
          deleteStrategyTarget
            ? `Please confirm: delete "${deleteStrategyTarget.name}" (v${deleteStrategyTarget.version}) from saved strategies?`
            : ''
        }
        confirmLabel="Delete Strategy"
        destructive
        onConfirm={async () => {
          if (deleteStrategyTarget) {
            await apiFetch(
              `/api/strategies/${encodeURIComponent(deleteStrategyTarget.slug)}?version=${deleteStrategyTarget.version}`,
              { method: 'DELETE' }
            );
            await loadStrategies();
          }
          setDeleteStrategyTarget(null);
        }}
        onCancel={() => setDeleteStrategyTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteConditionTarget)}
        title="Delete Condition?"
        message={
          deleteConditionTarget
            ? `Please confirm: delete saved condition "${deleteConditionTarget.name}"?`
            : ''
        }
        confirmLabel="Delete Condition"
        destructive
        onConfirm={async () => {
          if (deleteConditionTarget) {
            await apiFetch(`/api/conditions/${encodeURIComponent(deleteConditionTarget.name)}`, {
              method: 'DELETE',
            });
            await loadConditions();
          }
          setDeleteConditionTarget(null);
        }}
        onCancel={() => setDeleteConditionTarget(null)}
      />
    </div>
  );
}
