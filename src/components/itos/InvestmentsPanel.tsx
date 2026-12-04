import React, { useState } from 'react';
import {
  CheckCircle2,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type { ETFItem, LedgerState, MFItem, PortfolioItem } from '../../types/ledger';
import { etfValuation, formatINR, formatINRShort, mfValuation, stockValuation, todayISO, uid } from '../../lib/ledgerMath';
import { ConfirmModal, EmptyState, MetricTile, Panel, SectionHeading } from '../ui';

interface ContributionEntry {
  id: string;
  date: string;
  amount: number;
  units?: number;
  nav?: number;
  note?: string;
}

interface AmfiSearchHit {
  schemeCode: number;
  schemeName: string;
}

function parseContributions(raw?: string): ContributionEntry[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}

function monthsBetween(startMonth: string, endMonth = todayISO().slice(0, 7)): number {
  const [sy, sm] = startMonth.split('-').map(Number);
  const [ey, em] = endMonth.split('-').map(Number);
  if (!Number.isFinite(sy) || !Number.isFinite(sm) || !Number.isFinite(ey) || !Number.isFinite(em)) {
    return 0;
  }
  const diff = (ey - sy) * 12 + (em - sm) + 1;
  return diff > 0 ? diff : 0;
}

export function InvestmentsPanel({
  state,
  onUpdatePortfolio,
  onUpdateMF,
  onUpdateETF,
  onOpenMarketWorkspace,
}: {
  state: LedgerState;
  onUpdatePortfolio: (next: PortfolioItem[]) => Promise<void> | void;
  onUpdateMF: (next: MFItem[]) => Promise<void> | void;
  onUpdateETF: (next: ETFItem[]) => Promise<void> | void;
  onOpenMarketWorkspace: () => void;
}) {
  const [tab, setTab] = useState<'stocks' | 'mf' | 'etf'>('stocks');
  const [investError, setInvestError] = useState('');
  const [saving, setSaving] = useState(false);

  // Stock add / edit
  const [editingStockId, setEditingStockId] = useState('');
  const [sym, setSym] = useState('');
  const [stockName, setStockName] = useState('');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [exchange, setExchange] = useState('NSE');

  // Mutual Fund add / edit
  const [editingMfId, setEditingMfId] = useState('');
  const [mfScheme, setMfScheme] = useState('');
  const [mfName, setMfName] = useState('');
  const [mfCategory, setMfCategory] = useState('Flexi Cap');
  const [mfType, setMfType] = useState<'SIP' | 'Lumpsum' | 'SWP'>('SIP');
  const [mfMonthlyAmt, setMfMonthlyAmt] = useState('');
  const [mfStartDate, setMfStartDate] = useState(todayISO());
  const [mfRemindDays, setMfRemindDays] = useState('');
  const [mfUnits, setMfUnits] = useState('');
  const [mfAvgNav, setMfAvgNav] = useState('');
  const [mfRefreshing, setMfRefreshing] = useState(false);
  const [mfStatus, setMfStatus] = useState('');
  const [amfiQuery, setAmfiQuery] = useState('');
  const [amfiHits, setAmfiHits] = useState<AmfiSearchHit[]>([]);
  const [amfiSearching, setAmfiSearching] = useState(false);

  // Actual override inline state for MF
  const [actualTargetId, setActualTargetId] = useState('');
  const [actualUnitsInput, setActualUnitsInput] = useState('');
  const [actualInvestedInput, setActualInvestedInput] = useState('');

  // Lumpsum contribution drawer
  const [contribTarget, setContribTarget] = useState<{ kind: 'mf' | 'etf'; id: string; label: string } | null>(null);
  const [contribDate, setContribDate] = useState(todayISO());
  const [contribAmount, setContribAmount] = useState('');
  const [contribUnits, setContribUnits] = useState('');
  const [contribNote, setContribNote] = useState('');

  // ETF add / edit
  const [editingEtfId, setEditingEtfId] = useState('');
  const [etfSym, setEtfSym] = useState('');
  const [etfName, setEtfName] = useState('');
  const [etfType, setEtfType] = useState<'SIP' | 'Lumpsum' | 'SWP'>('Lumpsum');
  const [etfMonthlyAmt, setEtfMonthlyAmt] = useState('');
  const [etfStartDate, setEtfStartDate] = useState(todayISO());
  const [etfRemindDays, setEtfRemindDays] = useState('');
  const [etfQty, setEtfQty] = useState('');
  const [etfCost, setEtfCost] = useState('');

  // Delete confirmation modal
  const [deleteConfirm, setDeleteConfirm] = useState<{ kind: 'stock' | 'mf' | 'etf'; id: string; label: string } | null>(null);

  const stockTotal = state.portfolio.reduce((s, p) => s + stockValuation(p).marketValue, 0);
  const mfTotal = state.mfPortfolio.reduce((s, m) => s + mfValuation(m).marketValue, 0);
  const etfTotal = state.etfPortfolio.reduce((s, e) => s + etfValuation(e).marketValue, 0);

  const sipStartSummary = [...state.mfPortfolio, ...state.etfPortfolio].reduce(
    (acc, item) => {
      const contribs = parseContributions(item.contributions);
      acc.contributionCount += contribs.length;
      const contribTotal = contribs.reduce((s, c) => s + (Number(c.amount) || 0), 0);
      if (item.investmentType === 'SIP') {
        const months = monthsBetween(item.startMonth || (item.startDate || todayISO()).slice(0, 7));
        const monthly = Number(item.monthlyAmount) || 0;
        acc.sipScheduled += months * monthly + contribTotal;
      } else {
        acc.sipScheduled += ('invested' in item ? item.invested : item.quantity * item.avgCost) + contribTotal;
      }
      return acc;
    },
    { sipScheduled: 0, contributionCount: 0 }
  );

  const searchAmfiSchemes = async () => {
    if (!amfiQuery.trim()) return;
    setAmfiSearching(true);
    try {
      const res = await fetch(`/api/mf/search?q=${encodeURIComponent(amfiQuery.trim())}`);
      if (res.ok) {
        const rows = (await res.json()) as AmfiSearchHit[];
        setAmfiHits(Array.isArray(rows) ? rows.slice(0, 8) : []);
      }
    } catch {
      setAmfiHits([]);
    } finally {
      setAmfiSearching(false);
    }
  };

  const refreshMfNavs = async () => {
    setMfRefreshing(true);
    setMfStatus('');
    setInvestError('');
    try {
      const updated = await Promise.all(
        state.mfPortfolio.map(async (item) => {
          if (!/^\d{4,10}$/.test(String(item.schemeCode || '').trim())) return item;
          const res = await fetch(`/api/mf/${item.schemeCode}`);
          if (!res.ok) return item;
          const json = (await res.json()) as { data?: Array<{ date: string; nav: string }> };
          const latest = json.data?.[0];
          const nav = Number(latest?.nav);
          if (!Number.isFinite(nav) || nav <= 0) return item;
          const mv = item.units * nav;
          const pnl = mv - item.invested;
          return {
            ...item,
            livePrice: nav,
            marketValue: mv,
            pnl,
            pnlPct: item.invested > 0 ? (pnl / item.invested) * 100 : 0,
            valuationDate: latest?.date || todayISO(),
            updatedAt: todayISO(),
          };
        })
      );
      await onUpdateMF(updated);
      setMfStatus('Refreshed latest Mutual Fund NAVs from AMFI/MFAPI and saved to Google Sheets.');
    } catch (err) {
      setInvestError(err instanceof Error ? err.message : 'Could not refresh and save MF NAVs right now.');
    } finally {
      setMfRefreshing(false);
    }
  };

  const resetStockForm = () => {
    setEditingStockId('');
    setSym('');
    setStockName('');
    setQty('');
    setCost('');
    setExchange('NSE');
  };

  const resetMfForm = () => {
    setEditingMfId('');
    setMfName('');
    setMfScheme('');
    setMfCategory('Flexi Cap');
    setMfType('SIP');
    setMfMonthlyAmt('');
    setMfStartDate(todayISO());
    setMfRemindDays('');
    setMfUnits('');
    setMfAvgNav('');
  };

  const resetEtfForm = () => {
    setEditingEtfId('');
    setEtfSym('');
    setEtfName('');
    setEtfType('Lumpsum');
    setEtfMonthlyAmt('');
    setEtfStartDate(todayISO());
    setEtfRemindDays('');
    setEtfQty('');
    setEtfCost('');
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">Equity, Mutual Funds (SIP/SWP/Lumpsum) & ETFs</p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Investments</h1>
        </div>
        <button
          type="button"
          onClick={onOpenMarketWorkspace}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347]"
        >
          <TrendingUp className="w-3.5 h-3.5" />
          Open Market Workspace (ITOS)
        </button>
      </header>

      <div className="grid grid-cols-1 sm:grid-cols-5 gap-4">
        <MetricTile label="Total Portfolio" value={formatINRShort(stockTotal + mfTotal + etfTotal)} />
        <MetricTile label="Stocks" value={formatINRShort(stockTotal)} meta={`${state.portfolio.length} holdings`} />
        <MetricTile label="Mutual Funds" value={formatINRShort(mfTotal)} meta={`${state.mfPortfolio.length} funds`} />
        <MetricTile label="ETFs" value={formatINRShort(etfTotal)} meta={`${state.etfPortfolio.length} ETFs`} />
        <MetricTile
          label="Est. Invested From Start"
          value={formatINRShort(sipStartSummary.sipScheduled)}
          meta={`${sipStartSummary.contributionCount} extra contributions`}
        />
      </div>

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1">
          {[
            ['stocks', 'Stocks'],
            ['mf', 'Mutual Funds'],
            ['etf', 'ETFs'],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k as typeof tab)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                tab === k
                  ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                  : 'text-[#535E70] dark:text-[#A6B3C6]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === 'mf' && (
          <button
            type="button"
            onClick={refreshMfNavs}
            disabled={mfRefreshing}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${mfRefreshing ? 'animate-spin' : ''}`} />
            Refresh Live NAVs
          </button>
        )}
      </div>

      {mfStatus && <p className="text-xs font-medium text-[#2F6647] dark:text-[#57B67D]">{mfStatus}</p>}
      {investError && (
        <div className="px-3.5 py-2.5 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B]">
          {investError}
        </div>
      )}

      {/* Contribution Drawer */}
      {contribTarget && (
        <Panel>
          <SectionHeading
            title={`Add Lumpsum Contribution · ${contribTarget.label}`}
            subtitle="Appends contribution record and updates invested balance & units"
          />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const amt = Number(contribAmount);
              const u = Number(contribUnits) || 0;
              if (!Number.isFinite(amt) || amt <= 0) return;
              setInvestError('');
              setSaving(true);
              const entry: ContributionEntry = {
                id: uid(),
                date: contribDate,
                amount: amt,
                units: u > 0 ? u : undefined,
                note: contribNote.trim() || undefined,
              };
              try {
                if (contribTarget.kind === 'mf') {
                  await onUpdateMF(
                    state.mfPortfolio.map((m) => {
                      if (m.id !== contribTarget.id) return m;
                      const list = [...parseContributions(m.contributions), entry];
                      const nextUnits = m.units + (u > 0 ? u : m.livePrice > 0 ? amt / m.livePrice : 0);
                      const nextInvested = m.invested + amt;
                      const nextMv = nextUnits * (m.livePrice || m.avgCost);
                      return {
                        ...m,
                        units: nextUnits,
                        invested: nextInvested,
                        avgCost: nextUnits > 0 ? nextInvested / nextUnits : m.avgCost,
                        marketValue: nextMv,
                        pnl: nextMv - nextInvested,
                        pnlPct: nextInvested > 0 ? ((nextMv - nextInvested) / nextInvested) * 100 : 0,
                        contributions: JSON.stringify(list),
                        updatedAt: todayISO(),
                      };
                    })
                  );
                } else {
                  await onUpdateETF(
                    state.etfPortfolio.map((et) => {
                      if (et.id !== contribTarget.id) return et;
                      const list = [...parseContributions(et.contributions), entry];
                      const nextQty = et.quantity + (u > 0 ? u : et.livePrice > 0 ? amt / et.livePrice : 0);
                      const prevInv = et.quantity * et.avgCost;
                      const nextInv = prevInv + amt;
                      const nextAvg = nextQty > 0 ? nextInv / nextQty : et.avgCost;
                      const nextMv = nextQty * (et.livePrice || nextAvg);
                      return {
                        ...et,
                        quantity: nextQty,
                        avgCost: nextAvg,
                        marketValue: nextMv,
                        pnl: nextMv - nextInv,
                        pnlPct: nextInv > 0 ? ((nextMv - nextInv) / nextInv) * 100 : 0,
                        contributions: JSON.stringify(list),
                        updatedAt: todayISO(),
                      };
                    })
                  );
                }
                setContribTarget(null);
                setContribAmount('');
                setContribUnits('');
                setContribNote('');
              } catch (err) {
                setInvestError(err instanceof Error ? err.message : 'Failed to save contribution to Google Sheets.');
              } finally {
                setSaving(false);
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-5 gap-3"
          >
            <input type="date" value={contribDate} onChange={(e) => setContribDate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input type="number" required min="1" step="0.01" value={contribAmount} onChange={(e) => setContribAmount(e.target.value)} placeholder="Amount (INR)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input type="number" min="0" step="0.001" value={contribUnits} onChange={(e) => setContribUnits(e.target.value)} placeholder="Units (optional)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input value={contribNote} onChange={(e) => setContribNote(e.target.value)} placeholder="Note (e.g. Dip top-up)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="flex-1 px-3 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60">Add</button>
              <button type="button" onClick={() => setContribTarget(null)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">Cancel</button>
            </div>
          </form>
        </Panel>
      )}

      {tab === 'stocks' && (
        <Panel>
          <SectionHeading title={editingStockId ? 'Edit Equity Holding' : 'Direct Equity Holdings'} />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const q = Number(qty);
              const c = Number(cost);
              if (!sym.trim() || !Number.isFinite(q) || q <= 0 || !Number.isFinite(c) || c <= 0) return;
              setInvestError('');
              setSaving(true);
              const upper = sym.trim().toUpperCase();
              const existing = editingStockId ? state.portfolio.find((p) => p.id === editingStockId) : undefined;
              const ltp = existing?.livePrice || c;
              const mv = q * ltp;
              const inv = q * c;
              const nextItem: PortfolioItem = {
                id: existing?.id || uid(),
                symbol: upper,
                name: stockName.trim() || upper,
                assetType: 'Stock',
                quantity: q,
                avgCost: c,
                exchange: exchange || 'NSE',
                livePrice: ltp,
                marketValue: mv,
                pnl: mv - inv,
                pnlPct: inv > 0 ? ((mv - inv) / inv) * 100 : 0,
                targetWeight: existing?.targetWeight ?? 0,
                notes: existing?.notes || '',
                updatedAt: todayISO(),
              };
              try {
                if (editingStockId) {
                  await onUpdatePortfolio(state.portfolio.map((p) => (p.id === editingStockId ? nextItem : p)));
                } else {
                  await onUpdatePortfolio([...state.portfolio, nextItem]);
                }
                resetStockForm();
              } catch (err) {
                setInvestError(err instanceof Error ? err.message : 'Failed to save equity holding to Google Sheets.');
              } finally {
                setSaving(false);
              }
            }}
            className="flex flex-wrap gap-2.5 mb-5"
          >
            <input required value={sym} onChange={(e) => setSym(e.target.value)} placeholder="Symbol (e.g. TCS)" className="w-36 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs uppercase" />
            <input value={stockName} onChange={(e) => setStockName(e.target.value)} placeholder="Company name (optional)" className="flex-1 min-w-[140px] px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <select value={exchange} onChange={(e) => setExchange(e.target.value)} className="px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs">
              <option value="NSE">NSE</option>
              <option value="BSE">BSE</option>
            </select>
            <input required type="number" min="0.01" step="0.01" value={qty} onChange={(e) => setQty(e.target.value)} placeholder="Quantity" className="w-28 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input required type="number" min="0.01" step="0.01" value={cost} onChange={(e) => setCost(e.target.value)} placeholder="Avg Cost (INR)" className="w-36 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <button type="submit" disabled={saving} className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60">
              {editingStockId ? 'Save Changes' : 'Add Holding'}
            </button>
            {editingStockId && (
              <button type="button" onClick={resetStockForm} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
                Cancel
              </button>
            )}
          </form>

          {state.portfolio.length === 0 ? (
            <EmptyState title="No stock holdings" description="Add your equity holdings above or sync from a connected broker in ITOS." />
          ) : (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
              {state.portfolio.map((p) => {
                const val = stockValuation(p);
                return (
                <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{p.symbol} <span className="text-xs font-normal text-[#535E70] dark:text-[#A6B3C6]">· {p.name}</span></div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                      {p.quantity} shares · {p.exchange} · Avg {formatINR(p.avgCost)} · LTP {formatINR(val.livePrice)}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <div className="text-right font-mono-num">
                      <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{formatINR(val.marketValue)}</div>
                      <div className={`text-xs ${val.pnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                        {val.pnl >= 0 ? '+' : ''}{formatINR(val.pnl)} ({val.pnlPct.toFixed(1)}%)
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingStockId(p.id);
                        setSym(p.symbol);
                        setStockName(p.name);
                        setExchange(p.exchange || 'NSE');
                        setQty(String(p.quantity));
                        setCost(String(p.avgCost));
                      }}
                      className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                      aria-label={`Edit ${p.symbol}`}
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setDeleteConfirm({ kind: 'stock', id: p.id, label: p.symbol })}
                      className="p-1.5 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                      aria-label={`Delete ${p.symbol}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      {tab === 'mf' && (
        <Panel>
          <SectionHeading title={editingMfId ? 'Edit Mutual Fund' : 'Mutual Fund Holdings'} subtitle="Search AMFI schemes or configure SIP / SWP / Lumpsum plans" />

          {/* AMFI Scheme Lookup */}
          <div className="mb-4 p-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2">
            <div className="flex flex-wrap gap-2">
              <input
                value={amfiQuery}
                onChange={(e) => setAmfiQuery(e.target.value)}
                placeholder="Search AMFI fund directory (e.g. Parag Parikh, Nifty 50 Index, HDFC Mid Cap)"
                className="flex-1 min-w-[220px] px-3 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              />
              <button
                type="button"
                onClick={searchAmfiSchemes}
                disabled={amfiSearching}
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-md bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold"
              >
                <Search className="w-3.5 h-3.5" />
                {amfiSearching ? 'Searching...' : 'Find AMFI Code'}
              </button>
            </div>
            {amfiHits.length > 0 && (
              <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] max-h-40 overflow-y-auto text-xs">
                {amfiHits.map((hit) => (
                  <button
                    key={hit.schemeCode}
                    type="button"
                    onClick={() => {
                      setMfName(hit.schemeName);
                      setMfScheme(String(hit.schemeCode));
                      setAmfiHits([]);
                    }}
                    className="w-full py-1.5 text-left flex items-center justify-between gap-2 hover:bg-white/70 dark:hover:bg-[#131C2B] px-1 rounded"
                  >
                    <span className="truncate font-medium text-[#192231] dark:text-[#EEF2F7]">{hit.schemeName}</span>
                    <span className="font-mono-num text-[#2F6647] dark:text-[#57B67D] font-semibold shrink-0">{hit.schemeCode}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const u = Number(mfUnits);
              const nav = Number(mfAvgNav);
              if (!mfName.trim() || !Number.isFinite(u) || u <= 0) return;
              const existing = editingMfId ? state.mfPortfolio.find((m) => m.id === editingMfId) : undefined;
              const avg = Number.isFinite(nav) && nav > 0 ? nav : existing?.avgCost || 0;
              if (avg <= 0) {
                setInvestError('Enter a valid Avg NAV greater than 0.');
                return;
              }
              setInvestError('');
              setSaving(true);
              const invested = u * avg;
              const live = existing?.livePrice || avg;
              const mv = u * live;
              const nextMf: MFItem = {
                id: existing?.id || uid(),
                name: mfName.trim(),
                category: mfCategory || 'Equity Mutual Fund',
                units: u,
                avgCost: avg,
                livePrice: live,
                invested,
                marketValue: mv,
                pnl: mv - invested,
                pnlPct: invested > 0 ? ((mv - invested) / invested) * 100 : 0,
                notes: existing?.notes || '',
                updatedAt: todayISO(),
                investmentType: mfType,
                startMonth: (mfStartDate || todayISO()).slice(0, 7),
                startDate: mfStartDate || todayISO(),
                remindDaysBefore: Number(mfRemindDays) || 0,
                monthlyAmount: mfType === 'Lumpsum' ? 0 : Number(mfMonthlyAmt) || 0,
                schemeCode: mfScheme.trim(),
                contributions: existing?.contributions,
                valuationMode: existing?.valuationMode || 'live',
                valuationDate: existing?.valuationDate || todayISO(),
              };
              try {
                if (editingMfId) {
                  await onUpdateMF(state.mfPortfolio.map((m) => (m.id === editingMfId ? nextMf : m)));
                } else {
                  await onUpdateMF([...state.mfPortfolio, nextMf]);
                }
                resetMfForm();
              } catch (err) {
                setInvestError(err instanceof Error ? err.message : 'Failed to save mutual fund to Google Sheets.');
              } finally {
                setSaving(false);
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 mb-5"
          >
            <input required value={mfName} onChange={(e) => setMfName(e.target.value)} placeholder="Fund Name" className="sm:col-span-2 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <input value={mfScheme} onChange={(e) => setMfScheme(e.target.value)} placeholder="AMFI Code" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input value={mfCategory} onChange={(e) => setMfCategory(e.target.value)} placeholder="Category" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <select value={mfType} onChange={(e) => setMfType(e.target.value as 'SIP' | 'Lumpsum' | 'SWP')} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs">
              <option value="SIP">SIP</option>
              <option value="SWP">SWP</option>
              <option value="Lumpsum">Lumpsum</option>
            </select>
            <input type="number" step="100" value={mfMonthlyAmt} onChange={(e) => setMfMonthlyAmt(e.target.value)} placeholder="Monthly SIP/SWP (INR)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input type="date" value={mfStartDate} onChange={(e) => setMfStartDate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input type="number" min="0" value={mfRemindDays} onChange={(e) => setMfRemindDays(e.target.value)} placeholder="Remind days before" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input required type="number" step="0.001" value={mfUnits} onChange={(e) => setMfUnits(e.target.value)} placeholder="Units" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input required={!editingMfId} type="number" step="0.01" min="0.01" value={mfAvgNav} onChange={(e) => setMfAvgNav(e.target.value)} placeholder="Avg NAV" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <div className="sm:col-span-2 flex gap-2">
              <button type="submit" disabled={saving} className="flex-1 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60">
                {editingMfId ? 'Save MF Changes' : 'Add Mutual Fund'}
              </button>
              {editingMfId && (
                <button type="button" onClick={resetMfForm} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {state.mfPortfolio.map((m) => {
              const contribs = parseContributions(m.contributions);
              const val = mfValuation(m);
              return (
                <div key={m.id} className="py-3.5 space-y-2">
                  <div className="flex flex-wrap items-start justify-between gap-3 text-sm">
                    <div>
                      <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {m.name}{' '}
                        <span className="text-xs font-normal text-[#535E70] dark:text-[#A6B3C6]">
                          · {m.investmentType}{m.monthlyAmount ? ` (${formatINR(m.monthlyAmount)}/mo)` : ''}
                        </span>
                      </div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                        {m.units.toFixed(3)} units · Invested {formatINR(val.invested)} · NAV {formatINR(val.livePrice)}
                        {m.valuationMode === 'actual' ? ' [Actual override]' : ''}
                        {m.valuationDate ? ` (${m.valuationDate})` : ''}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-right font-mono-num mr-1">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{formatINR(val.marketValue)}</div>
                        <div className={`text-xs ${val.pnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                          {val.pnl >= 0 ? '+' : ''}{formatINR(val.pnl)} ({val.pnlPct.toFixed(1)}%)
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setContribTarget({ kind: 'mf', id: m.id, label: m.name })}
                        className="px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D]"
                      >
                        + Lumpsum
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setActualTargetId(m.id === actualTargetId ? '' : m.id);
                          setActualUnitsInput(String(m.units));
                          setActualInvestedInput(String(Math.round(m.invested)));
                        }}
                        className="px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7]"
                      >
                        Set Actual
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingMfId(m.id);
                          setMfName(m.name);
                          setMfScheme(m.schemeCode);
                          setMfCategory(m.category);
                          setMfType(m.investmentType);
                          setMfMonthlyAmt(String(m.monthlyAmount || 0));
                          setMfStartDate(m.startDate || todayISO());
                          setMfRemindDays(String(m.remindDaysBefore ?? 3));
                          setMfUnits(String(m.units));
                          setMfAvgNav(String(m.avgCost));
                        }}
                        className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                        aria-label={`Edit ${m.name}`}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirm({ kind: 'mf', id: m.id, label: m.name })}
                        className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                        aria-label={`Delete ${m.name}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {actualTargetId === m.id && (
                    <div className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] flex flex-wrap items-center gap-2 text-xs">
                      <span className="font-semibold">Actual Folio Override:</span>
                      <input type="number" step="0.001" value={actualUnitsInput} onChange={(e) => setActualUnitsInput(e.target.value)} placeholder="Actual Units" className="w-28 px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num" />
                      <input type="number" step="1" value={actualInvestedInput} onChange={(e) => setActualInvestedInput(e.target.value)} placeholder="Actual Invested" className="w-32 px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num" />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={async () => {
                          const u = Number(actualUnitsInput);
                          const inv = Number(actualInvestedInput);
                          if (!Number.isFinite(u) || u <= 0 || !Number.isFinite(inv) || inv <= 0) return;
                          setInvestError('');
                          setSaving(true);
                          try {
                            await onUpdateMF(
                              state.mfPortfolio.map((row) => {
                                if (row.id !== m.id) return row;
                                const mv = u * row.livePrice;
                                return {
                                  ...row,
                                  units: u,
                                  invested: inv,
                                  avgCost: inv / u,
                                  marketValue: mv,
                                  pnl: mv - inv,
                                  pnlPct: (mv - inv) / inv * 100,
                                  valuationMode: 'actual',
                                  updatedAt: todayISO(),
                                };
                              })
                            );
                            setActualTargetId('');
                          } catch (err) {
                            setInvestError(err instanceof Error ? err.message : 'Failed to update folio override in Google Sheets.');
                          } finally {
                            setSaving(false);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-3 py-1 rounded bg-[#2F6647] text-white font-semibold disabled:opacity-60"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" /> Apply Actual
                      </button>
                    </div>
                  )}

                  {contribs.length > 0 && (
                    <div className="pl-3 border-l-2 border-[#E4DDD0] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6] space-y-0.5">
                      {contribs.map((c) => (
                        <div key={c.id} className="font-mono-num">
                          +{formatINR(c.amount)} on {c.date}{c.units ? ` (${c.units} u)` : ''}{c.note ? ` · ${c.note}` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      {tab === 'etf' && (
        <Panel>
          <SectionHeading title={editingEtfId ? 'Edit ETF Holding' : 'ETF Holdings'} />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const q = Number(etfQty);
              const c = Number(etfCost);
              if (!etfSym.trim() || !Number.isFinite(q) || q <= 0 || !Number.isFinite(c) || c <= 0) return;
              setInvestError('');
              setSaving(true);
              const upper = etfSym.trim().toUpperCase();
              const existing = editingEtfId ? state.etfPortfolio.find((x) => x.id === editingEtfId) : undefined;
              const live = existing?.livePrice || c;
              const mv = q * live;
              const inv = q * c;
              const entry: ETFItem = {
                id: existing?.id || uid(),
                symbol: upper,
                name: etfName.trim() || upper,
                category: existing?.category || 'ETF',
                quantity: q,
                avgCost: c,
                exchange: 'NSE',
                livePrice: live,
                marketValue: mv,
                pnl: mv - inv,
                pnlPct: inv > 0 ? ((mv - inv) / inv) * 100 : 0,
                notes: existing?.notes || '',
                updatedAt: todayISO(),
                investmentType: etfType,
                startMonth: (etfStartDate || todayISO()).slice(0, 7),
                startDate: etfStartDate || todayISO(),
                remindDaysBefore: Number(etfRemindDays) || 0,
                monthlyAmount: etfType === 'Lumpsum' ? 0 : Number(etfMonthlyAmt) || 0,
                contributions: existing?.contributions,
              };
              try {
                if (editingEtfId) {
                  await onUpdateETF(state.etfPortfolio.map((x) => (x.id === editingEtfId ? entry : x)));
                } else {
                  await onUpdateETF([...state.etfPortfolio, entry]);
                }
                resetEtfForm();
              } catch (err) {
                setInvestError(err instanceof Error ? err.message : 'Failed to save ETF holding to Google Sheets.');
              } finally {
                setSaving(false);
              }
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 mb-5"
          >
            <input required value={etfSym} onChange={(e) => setEtfSym(e.target.value)} placeholder="ETF Symbol (e.g. NIFTYBEES)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs uppercase" />
            <input value={etfName} onChange={(e) => setEtfName(e.target.value)} placeholder="ETF Name" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
            <select value={etfType} onChange={(e) => setEtfType(e.target.value as 'SIP' | 'Lumpsum' | 'SWP')} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs">
              <option value="Lumpsum">Lumpsum</option>
              <option value="SIP">SIP</option>
              <option value="SWP">SWP</option>
            </select>
            <input type="number" step="100" value={etfMonthlyAmt} onChange={(e) => setEtfMonthlyAmt(e.target.value)} placeholder="Monthly SIP/SWP (INR)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input type="date" value={etfStartDate} onChange={(e) => setEtfStartDate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input required type="number" step="0.01" value={etfQty} onChange={(e) => setEtfQty(e.target.value)} placeholder="Units" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <input required type="number" step="0.01" value={etfCost} onChange={(e) => setEtfCost(e.target.value)} placeholder="Avg Cost" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
            <div className="flex gap-2">
              <button type="submit" disabled={saving} className="flex-1 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60">
                {editingEtfId ? 'Save Changes' : 'Add ETF'}
              </button>
              {editingEtfId && (
                <button type="button" onClick={resetEtfForm} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">
                  Cancel
                </button>
              )}
            </div>
          </form>

          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
            {state.etfPortfolio.map((e) => {
              const contribs = parseContributions(e.contributions);
              const val = etfValuation(e);
              return (
                <div key={e.id} className="py-3 space-y-1.5">
                  <div className="flex items-center justify-between gap-3 text-sm">
                    <div>
                      <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                        {e.symbol} <span className="text-xs font-normal text-[#535E70] dark:text-[#A6B3C6]">· {e.name} · {e.investmentType}</span>
                      </div>
                      <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                        {e.quantity} units · Avg {formatINR(e.avgCost)} · LTP {formatINR(val.livePrice)} · Start {e.startDate || e.startMonth}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <div className="text-right font-mono-num mr-1">
                        <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{formatINR(val.marketValue)}</div>
                        <div className={`text-xs ${val.pnl >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                          {val.pnl >= 0 ? '+' : ''}{formatINR(val.pnl)} ({val.pnlPct.toFixed(1)}%)
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setContribTarget({ kind: 'etf', id: e.id, label: e.symbol })}
                        className="px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D]"
                      >
                        + Lumpsum
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingEtfId(e.id);
                          setEtfSym(e.symbol);
                          setEtfName(e.name);
                          setEtfType(e.investmentType);
                          setEtfMonthlyAmt(String(e.monthlyAmount || 0));
                          setEtfStartDate(e.startDate || todayISO());
                          setEtfRemindDays(String(e.remindDaysBefore ?? 5));
                          setEtfQty(String(e.quantity));
                          setEtfCost(String(e.avgCost));
                        }}
                        className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                        aria-label={`Edit ${e.symbol}`}
                      >
                        <Edit3 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleteConfirm({ kind: 'etf', id: e.id, label: e.symbol })}
                        className="p-1 text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373]"
                        aria-label={`Delete ${e.symbol}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                  {contribs.length > 0 && (
                    <div className="pl-3 border-l-2 border-[#E4DDD0] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      {contribs.map((c) => (
                        <div key={c.id} className="font-mono-num">
                          +{formatINR(c.amount)} on {c.date}{c.note ? ` · ${c.note}` : ''}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </Panel>
      )}

      <ConfirmModal
        open={Boolean(deleteConfirm)}
        title="Delete Investment Holding?"
        message={deleteConfirm ? `Remove "${deleteConfirm.label}" from your investments ledger?` : ''}
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          setInvestError('');
          try {
            if (deleteConfirm?.kind === 'stock') {
              await onUpdatePortfolio(state.portfolio.filter((x) => x.id !== deleteConfirm.id));
            } else if (deleteConfirm?.kind === 'mf') {
              await onUpdateMF(state.mfPortfolio.filter((x) => x.id !== deleteConfirm.id));
            } else if (deleteConfirm?.kind === 'etf') {
              await onUpdateETF(state.etfPortfolio.filter((x) => x.id !== deleteConfirm.id));
            }
          } catch (err) {
            setInvestError(err instanceof Error ? err.message : 'Failed to delete holding in Google Sheets.');
          } finally {
            setDeleteConfirm(null);
          }
        }}
        onCancel={() => setDeleteConfirm(null)}
      />
    </div>
  );
}
