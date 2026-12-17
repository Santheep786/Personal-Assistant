import React, { useEffect, useState } from 'react';
import { Check, Copy, ExternalLink, LogOut, RefreshCw, ShieldCheck } from 'lucide-react';
import type { LedgerState, MFItem, PortfolioItem } from '../types/ledger';
import { formatINR, normalizeExchange, todayISO, uid } from '../lib/ledgerMath';
import { EmptyState, Panel, SectionHeading } from './ui';
import { RegimeMacroTab } from './market/RegimeMacroTab';
import { PortfolioHealthTab } from './market/PortfolioHealthTab';
import { PlanningResearchTab } from './market/PlanningResearchTab';
import { OptionsHealthTab } from './market/OptionsHealthTab';
import { StrategiesExecutionTab } from './market/StrategiesExecutionTab';
import { apiFetch } from '../lib/apiClient';

export { InvestmentsPanel as InvestmentsView } from './market/InvestmentsPanel';

interface ScreenerCandidate {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  passed: number;
  totalImplementedChecks: number;
  unavailable: number;
}

interface BrokerInfo {
  configured: boolean;
  connected: boolean;
  userName?: string;
  callbackUrl?: string;
  hostedCallbackUrl?: string;
  hostedCallbackAccepted?: boolean;
  usesLocalRedirect?: boolean;
  note: string;
}

interface BrokerConnectivityItem {
  configured: boolean;
  oauthReachable: boolean;
  hostedCallbackAccepted?: boolean;
  oauthNote: string;
  hostedCallbackUrl: string;
  activeCallbackUrl: string;
  sessionValid: boolean;
  holdingsOk: boolean;
  secondaryOk: boolean;
  secondaryLabel: string;
  userName: string;
  sessionNote: string;
}

interface BrokerConnectivityReport {
  checkedAt: string;
  zerodha: BrokerConnectivityItem;
  upstox: BrokerConnectivityItem;
}

interface LiveHoldingRow {
  broker: string;
  symbol: string;
  name: string;
  assetType: string;
  exchange: string;
  quantity: number;
  avgCost: number;
  livePrice: number;
  marketValue: number;
  investedValue: number;
  pnl: number;
}

interface LiveMfHoldingRow {
  broker: string;
  symbol: string;
  name: string;
  folio: string;
  quantity: number;
  avgCost: number;
  livePrice: number;
  marketValue: number;
  investedValue: number;
  pnl: number;
  pnlPct: number;
  lastPriceDate: string;
}

interface UpstoxMarketQuote {
  symbol: string;
  name: string;
  exchange: string;
  livePrice: number | null;
  previousClose: number | null;
  changePct: number | null;
}

interface UpstoxExpiryItem {
  expiry: string;
  dte: number;
  lot_size: number | null;
}

type MarketSection = 'overview' | 'health' | 'planning' | 'options' | 'strategies';

export function MarketWorkspaceView({
  state,
  onSyncBrokerHoldings,
  onSyncBrokerMFHoldings,
}: {
  state: LedgerState;
  onSyncBrokerHoldings?: (holdings: PortfolioItem[]) => Promise<void> | void;
  onSyncBrokerMFHoldings?: (mfHoldings: MFItem[]) => Promise<void> | void;
}) {
  const [section, setSection] = useState<MarketSection>('health');
  const [brokers, setBrokers] = useState<Record<string, BrokerInfo> | null>(null);
  const [brokersRefreshing, setBrokersRefreshing] = useState(false);
  const [connectingBroker, setConnectingBroker] = useState<'zerodha' | 'upstox' | null>(null);
  const [brokerMessage, setBrokerMessage] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const [copiedKey, setCopiedKey] = useState<string>('');
  const [manualBroker, setManualBroker] = useState<'zerodha' | 'upstox'>('zerodha');
  const [redirectUrlInput, setRedirectUrlInput] = useState('');
  const [showRedirectHelper, setShowRedirectHelper] = useState(false);
  const [completingRedirect, setCompletingRedirect] = useState(false);
  const [connectivityChecking, setConnectivityChecking] = useState(false);
  const [connectivityReport, setConnectivityReport] = useState<BrokerConnectivityReport | null>(null);
  const [liveHoldings, setLiveHoldings] = useState<LiveHoldingRow[]>([]);
  const [liveMfHoldings, setLiveMfHoldings] = useState<LiveMfHoldingRow[]>([]);
  const [upstoxQuotes, setUpstoxQuotes] = useState<UpstoxMarketQuote[]>([]);
  const [upstoxExpiries, setUpstoxExpiries] = useState<UpstoxExpiryItem[]>([]);
  const [selectedExpiry, setSelectedExpiry] = useState<string>('');
  const [liveLotSize, setLiveLotSize] = useState<number>(75);
  const [spot, setSpot] = useState<number>(0);
  const [holdingsSyncing, setHoldingsSyncing] = useState(false);

  // Screener state + filter/reset
  const [screenerResults, setScreenerResults] = useState<ScreenerCandidate[]>([]);
  const [screenerBoundary, setScreenerBoundary] = useState('');
  const [screenerSearch, setScreenerSearch] = useState('');
  const [screenerSector, setScreenerSector] = useState('All');

  const loadBrokerStatus = async () => {
    setBrokersRefreshing(true);
    try {
      const r = await apiFetch('/api/brokers');
      if (r.ok) {
        const data = (await r.json()) as Record<string, BrokerInfo>;
        setBrokers(data);
        if (
          (data.zerodha?.configured && !data.zerodha?.connected) ||
          (data.upstox?.configured && !data.upstox?.connected)
        ) {
          setShowRedirectHelper(true);
        } else {
          setShowRedirectHelper(false);
        }
        if (data.zerodha?.connected || data.upstox?.connected) {
          const [pr, mfr, uqr, uer] = await Promise.all([
            apiFetch('/api/portfolio').catch(() => null),
            data.zerodha?.connected ? apiFetch('/api/zerodha/mf-holdings').catch(() => null) : Promise.resolve(null),
            data.upstox?.connected ? apiFetch('/api/upstox/analysis').catch(() => null) : Promise.resolve(null),
            data.upstox?.connected
              ? apiFetch('/api/upstox/options-expiries?max_expiry_days=31').catch(() => null)
              : Promise.resolve(null),
          ]);
          if (pr?.ok) {
            const pJson = (await pr.json()) as { holdings?: LiveHoldingRow[] };
            setLiveHoldings(Array.isArray(pJson.holdings) ? pJson.holdings : []);
          }
          if (mfr?.ok) {
            const mfJson = (await mfr.json()) as { holdings?: LiveMfHoldingRow[] };
            setLiveMfHoldings(Array.isArray(mfJson.holdings) ? mfJson.holdings : []);
          } else {
            setLiveMfHoldings([]);
          }
          if (uqr?.ok) {
            const uJson = (await uqr.json()) as { marketData?: UpstoxMarketQuote[] };
            const rows = Array.isArray(uJson.marketData) ? uJson.marketData : [];
            setUpstoxQuotes(rows);
            const nifty = rows.find(
              (q) => q.symbol.toLowerCase().includes('nifty 50') || q.name.toLowerCase().includes('nifty 50')
            );
            if (nifty?.livePrice && Number.isFinite(nifty.livePrice)) {
              setSpot(Math.round(nifty.livePrice));
            }
          } else {
            setUpstoxQuotes([]);
            setSpot(0);
          }
          if (uer?.ok) {
            const expJson = (await uer.json()) as { expiries?: UpstoxExpiryItem[] };
            const expiries = Array.isArray(expJson.expiries) ? expJson.expiries : [];
            setUpstoxExpiries(expiries);
            if (expiries.length > 0) {
              setSelectedExpiry((prev) => prev || expiries[0].expiry);
              if (expiries[0].lot_size) {
                setLiveLotSize(expiries[0].lot_size);
              }
            }
          } else {
            setUpstoxExpiries([]);
          }
        } else {
          setLiveHoldings([]);
          setLiveMfHoldings([]);
          setUpstoxQuotes([]);
          setUpstoxExpiries([]);
          setSpot(0);
        }
      }
    } catch {
      // ignore transient network errors
    } finally {
      setBrokersRefreshing(false);
    }
  };

  const handleCheckConnectivity = async () => {
    setConnectivityChecking(true);
    setBrokerMessage(null);
    try {
      const r = await apiFetch('/api/brokers/check');
      const data = (await r.json().catch(() => null)) as BrokerConnectivityReport | null;
      if (!r.ok || !data) {
        throw new Error(`Connectivity check failed (${r.status})`);
      }
      setConnectivityReport(data);
      await loadBrokerStatus();
    } catch (err) {
      setBrokerMessage({
        text: err instanceof Error ? err.message : 'Unable to run broker connectivity check.',
        tone: 'err',
      });
    } finally {
      setConnectivityChecking(false);
    }
  };

  const handleConnectBroker = async (broker: 'zerodha' | 'upstox') => {
    setConnectingBroker(broker);
    setBrokerMessage(null);
    setManualBroker(broker);
    try {
      const res = await apiFetch(`/api/${broker}/auth-url`);
      const data = (await res.json().catch(() => ({}))) as {
        url?: string;
        error?: string;
        usesLocalRedirect?: boolean;
        callbackUrl?: string;
        hostedCallbackUrl?: string;
      };
      if (!res.ok || !data.url) {
        throw new Error(data.error || `Could not start ${broker} authorization.`);
      }
      const parsed = new URL(data.url);
      if (
        parsed.protocol !== 'https:' ||
        (parsed.hostname !== 'kite.zerodha.com' && parsed.hostname !== 'api.upstox.com')
      ) {
        throw new Error('Unexpected broker authorization host.');
      }
      const isHosted = !['localhost', '127.0.0.1'].includes(window.location.hostname);
      if (data.usesLocalRedirect || isHosted) {
        setShowRedirectHelper(true);
        if (data.usesLocalRedirect) {
          setBrokerMessage({
            text: `Your ${broker === 'upstox' ? 'Upstox' : 'Zerodha'} app currently redirects to ${data.callbackUrl}. After signing in inside the popup, copy the popup address bar URL (or code/token) and paste it below—or register the Hosted Callback URL for 1-click sign-in.`,
            tone: 'ok',
          });
        } else {
          setBrokerMessage({
            text: `Sign in inside the popup. If your ${broker === 'zerodha' ? 'Zerodha' : 'Upstox'} console redirects to 127.0.0.1:8787 instead of closing automatically, paste that popup URL or token below.`,
            tone: 'ok',
          });
        }
      }
      const popup = window.open(data.url, `${broker}_oauth`, 'width=600,height=720');
      if (!popup) {
        setBrokerMessage({
          text: 'Popup was blocked by your browser. Please allow popups for this site and click Connect again.',
          tone: 'err',
        });
      }
    } catch (err) {
      setBrokerMessage({
        text: err instanceof Error ? err.message : `Unable to connect ${broker}.`,
        tone: 'err',
      });
    } finally {
      setConnectingBroker(null);
    }
  };

  const handleDisconnectBroker = async (broker: 'zerodha' | 'upstox') => {
    setBrokerMessage(null);
    try {
      const res = await apiFetch(`/api/brokers/${broker}/disconnect`, { method: 'POST' });
      if (!res.ok) throw new Error(`Disconnect failed (${res.status})`);
      setBrokerMessage({
        text: `Disconnected ${broker === 'zerodha' ? 'Zerodha Kite' : 'Upstox'} for this session.`,
        tone: 'ok',
      });
      await loadBrokerStatus();
    } catch (err) {
      setBrokerMessage({
        text: err instanceof Error ? err.message : 'Disconnect failed.',
        tone: 'err',
      });
    }
  };

  const handleSyncHoldingsToLedger = async () => {
    setHoldingsSyncing(true);
    setBrokerMessage(null);
    try {
      const [res, mfRes] = await Promise.all([
        apiFetch('/api/portfolio'),
        brokers?.zerodha?.connected ? apiFetch('/api/zerodha/mf-holdings').catch(() => null) : Promise.resolve(null),
      ]);
      const data = (await res.json()) as { holdings?: LiveHoldingRow[]; notes?: string[] };
      const rows = Array.isArray(data.holdings) ? data.holdings : [];
      setLiveHoldings(rows);

      let mfRows: LiveMfHoldingRow[] = [];
      if (mfRes?.ok) {
        const mfData = (await mfRes.json()) as { holdings?: LiveMfHoldingRow[] };
        mfRows = Array.isArray(mfData.holdings) ? mfData.holdings : [];
        setLiveMfHoldings(mfRows);
      }

      if (rows.length === 0 && mfRows.length === 0) {
        setBrokerMessage({
          text: data.notes?.[0] || 'No equity or MF holdings returned from connected brokers.',
          tone: 'err',
        });
        return;
      }
      const equityRows = rows.filter(
        (h) => String(h.assetType || 'Stock').trim().toLowerCase() !== 'bond'
      );
      if (onSyncBrokerHoldings && equityRows.length > 0) {
        const mapped: PortfolioItem[] = equityRows.map((h) => ({
          id: uid(),
          symbol: String(h.symbol || '').trim().toUpperCase(),
          name: h.name || h.symbol,
          assetType: h.assetType || 'Stock',
          quantity: h.quantity,
          avgCost: h.avgCost,
          exchange: normalizeExchange(h.exchange),
          livePrice: h.livePrice,
          marketValue: h.marketValue,
          pnl: h.pnl,
          pnlPct: h.investedValue > 0 ? (h.pnl / h.investedValue) * 100 : 0,
          targetWeight: 0,
          notes: `Synced from ${h.broker}`,
          updatedAt: todayISO(),
        }));
        await onSyncBrokerHoldings(mapped);
      }
      if (onSyncBrokerMFHoldings && mfRows.length > 0) {
        const mappedMf: MFItem[] = mfRows.map((m) => ({
          id: uid(),
          name: m.name || m.symbol,
          category: 'Mutual Fund',
          units: m.quantity,
          avgCost: m.avgCost,
          livePrice: m.livePrice,
          invested: m.investedValue,
          marketValue: m.marketValue,
          pnl: m.pnl,
          pnlPct: m.pnlPct,
          notes: `Synced from Zerodha Coin (Folio ${m.folio || '—'})`,
          updatedAt: todayISO(),
          valuationDate: m.lastPriceDate || todayISO(),
          investmentType: 'Lumpsum',
          monthlyAmount: 0,
          startMonth: todayISO().slice(0, 7),
          startDate: todayISO(),
          remindDaysBefore: 3,
          schemeCode: m.symbol,
        }));
        await onSyncBrokerMFHoldings(mappedMf);
      }
      setBrokerMessage({
        text: `Synced ${rows.length} stock${rows.length === 1 ? '' : 's'}${mfRows.length > 0 ? ` and ${mfRows.length} Zerodha MF${mfRows.length === 1 ? '' : 's'}` : ''} into your Google Sheet.`,
        tone: 'ok',
      });
    } catch (err) {
      setBrokerMessage({
        text: err instanceof Error ? err.message : 'Failed to sync live holdings to Google Sheets.',
        tone: 'err',
      });
    } finally {
      setHoldingsSyncing(false);
    }
  };

  const handleCopyCallbackUrl = async (key: string, url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(''), 2000);
    } catch {
      setBrokerMessage({ text: `Copy this URL manually: ${url}`, tone: 'ok' });
    }
  };

  const submitRedirectUrl = async (rawInput: string) => {
    const raw = rawInput.trim();
    if (!raw) return;
    const targetBroker: 'zerodha' | 'upstox' = raw.includes('request_token=')
      ? 'zerodha'
      : raw.includes('code=')
        ? 'upstox'
        : manualBroker;
    if (targetBroker !== manualBroker) setManualBroker(targetBroker);

    setCompletingRedirect(true);
    setBrokerMessage(null);
    try {
      const res = await apiFetch(`/api/brokers/${targetBroker}/complete-redirect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ redirectedUrl: raw }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        broker?: 'zerodha' | 'upstox';
        userName?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || `Could not complete ${targetBroker} sign-in.`);
      }
      const doneBroker = data.broker || targetBroker;
      setRedirectUrlInput('');
      setBrokerMessage({
        text: `${doneBroker === 'zerodha' ? 'Zerodha Kite' : 'Upstox'} connected${data.userName ? ` as ${data.userName}` : ''}! Loading holdings...`,
        tone: 'ok',
      });
      await loadBrokerStatus();
    } catch (err) {
      setBrokerMessage({
        text: err instanceof Error ? err.message : 'Unable to finish login from that URL.',
        tone: 'err',
      });
    } finally {
      setCompletingRedirect(false);
    }
  };

  const handleCompleteRedirect = async (e: React.FormEvent) => {
    e.preventDefault();
    await submitRedirectUrl(redirectUrlInput);
  };

  const handlePasteAndConnect = async () => {
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setBrokerMessage({
          text: 'Clipboard is empty. Copy the 127.0.0.1:8787 address bar URL from the popup first.',
          tone: 'err',
        });
        return;
      }
      setRedirectUrlInput(text);
      await submitRedirectUrl(text);
    } catch {
      setBrokerMessage({
        text: 'Clipboard access blocked by browser—press Ctrl+V (or Paste) inside the URL input box below to connect.',
        tone: 'ok',
      });
    }
  };

  useEffect(() => {
    const handleOAuthMessage = (event: MessageEvent) => {
      const origin = event.origin || '';
      if (
        origin !== window.location.origin &&
        !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
      ) {
        return;
      }
      const msg = event.data as {
        type?: string;
        broker?: 'zerodha' | 'upstox';
        ok?: boolean;
        message?: string;
      } | null;
      if (msg?.type === 'OAUTH_AUTH_SUCCESS') {
        setBrokerMessage({
          text: msg.message || (msg.ok ? 'Broker connected.' : 'Broker authorization failed.'),
          tone: msg.ok ? 'ok' : 'err',
        });
        loadBrokerStatus();
      }
    };
    window.addEventListener('message', handleOAuthMessage);
    return () => window.removeEventListener('message', handleOAuthMessage);
  }, []);

  useEffect(() => {
    loadBrokerStatus();

    apiFetch('/api/screener/evaluate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ stockData: state.stockData, limit: 50 }),
    })
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => {
        if (d?.candidates) {
          setScreenerResults(d.candidates);
          setScreenerBoundary(d.boundaryNote || '');
        }
      })
      .catch(() => undefined);
  }, [state.stockData]);

  const screenerSectors = ['All', ...Array.from(new Set(screenerResults.map((r) => r.sector || 'General').filter(Boolean)))];
  const filteredScreener = screenerResults.filter((r) => {
    if (screenerSector !== 'All' && (r.sector || 'General') !== screenerSector) return false;
    if (screenerSearch.trim()) {
      const q = screenerSearch.trim().toLowerCase();
      return `${r.symbol} ${r.name} ${r.sector}`.toLowerCase().includes(q);
    }
    return true;
  });

  const tabs: Array<[MarketSection, string]> = [
    ['health', 'Portfolio & Health'],
    ['options', 'Options & Butterfly'],
    ['strategies', 'Strategies & Execution'],
    ['overview', 'Screener & Brokers'],
    ['planning', 'Planning & Research'],
  ];

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            Research-Only Quantitative Portfolio, Options, Strategy & Three-AI Workspace
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
            Market Workspace
          </h1>
        </div>
        <div className="flex flex-wrap p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1">
          {tabs.map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setSection(k)}
              className={`px-3 py-1.5 rounded-md text-xs font-semibold transition-colors ${
                section === k
                  ? 'bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] shadow-xs'
                  : 'text-[#535E70] dark:text-[#A6B3C6]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </header>

      {section === 'overview' && (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          <Panel className="lg:col-span-2">
            <SectionHeading
              title="16-Check StockData Screener"
              subtitle={screenerBoundary || 'Evaluates all 16 implemented predicates from StockData; missing data never passes.'}
            />
            <div className="flex flex-wrap items-center gap-2 mb-4">
              <input
                value={screenerSearch}
                onChange={(e) => setScreenerSearch(e.target.value)}
                placeholder="Filter by symbol, name, or sector"
                className="flex-1 min-w-[180px] px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
              />
              <select
                value={screenerSector}
                onChange={(e) => setScreenerSector(e.target.value)}
                className="px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
              >
                {screenerSectors.map((sec) => (
                  <option key={sec} value={sec}>
                    {sec}
                  </option>
                ))}
              </select>
              {(screenerSearch || screenerSector !== 'All') && (
                <button
                  type="button"
                  onClick={() => {
                    setScreenerSearch('');
                    setScreenerSector('All');
                  }}
                  className="px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373]"
                >
                  Reset Filters
                </button>
              )}
            </div>
            {filteredScreener.length === 0 ? (
              <EmptyState
                title="No screener rows match"
                description="Add stock snapshots to StockData in your Sheet or reset your screener filters."
              />
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                      <th className="py-2 pr-3">Symbol</th>
                      <th className="py-2 pr-3">Sector</th>
                      <th className="py-2 pr-3 text-right">Price</th>
                      <th className="py-2 text-right">Passed Checks</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-sm">
                    {filteredScreener.map((row) => (
                      <tr key={row.symbol}>
                        <td className="py-2.5 pr-3 font-semibold text-[#192231] dark:text-[#EEF2F7]">{row.symbol}</td>
                        <td className="py-2.5 pr-3 text-xs text-[#535E70] dark:text-[#A6B3C6]">{row.sector}</td>
                        <td className="py-2.5 pr-3 text-right font-mono-num">{formatINR(row.price)}</td>
                        <td className="py-2.5 text-right font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                          {row.passed} / {row.totalImplementedChecks}
                          {row.unavailable > 0 ? ` (${row.unavailable} N/A)` : ''}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Panel>

          <Panel className="h-fit">
            <SectionHeading
              title="Broker Connections"
              subtitle="Sign in directly with Zerodha Kite or Upstox"
              action={
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={handleCheckConnectivity}
                    disabled={connectivityChecking}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap disabled:opacity-60"
                  >
                    <ShieldCheck className={`w-3 h-3 ${connectivityChecking ? 'animate-pulse' : ''}`} />
                    {connectivityChecking ? 'Checking...' : 'Check Connectivity'}
                  </button>
                  <button
                    type="button"
                    onClick={loadBrokerStatus}
                    disabled={brokersRefreshing}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[11px] font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3 h-3 ${brokersRefreshing ? 'animate-spin' : ''}`} />
                    Refresh
                  </button>
                </div>
              }
            />

            {brokerMessage && (
              <div
                className={`mb-3 px-3 py-2 rounded-lg border text-xs font-medium ${
                  brokerMessage.tone === 'err'
                    ? 'bg-[#FCEAEA] dark:bg-[#2B171B] border-[#B83B3B]/30 text-[#B83B3B] dark:text-[#EA7373]'
                    : 'bg-[#E9F3ED] dark:bg-[#142A21] border-[#2F6647]/30 text-[#2F6647] dark:text-[#57B67D]'
                }`}
              >
                {brokerMessage.text}
              </div>
            )}

            {connectivityReport && (
              <div className="mb-3 p-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-2.5 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">Connectivity Diagnostics</span>
                  <button
                    type="button"
                    onClick={() => setConnectivityReport(null)}
                    className="text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:underline"
                  >
                    Dismiss
                  </button>
                </div>
                {(['zerodha', 'upstox'] as const).map((k) => {
                  const rep = connectivityReport[k];
                  const title = k === 'zerodha' ? 'Zerodha Kite' : 'Upstox';
                  return (
                    <div key={k} className="pt-2 border-t border-[#EFE9DC] dark:border-[#243247] space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{title}</span>
                        <span
                          className={`font-semibold ${
                            rep.sessionValid
                              ? 'text-[#2F6647] dark:text-[#57B67D]'
                              : rep.oauthReachable
                                ? 'text-[#B87914] dark:text-[#E7A83B]'
                                : 'text-[#B83B3B] dark:text-[#EA7373]'
                          }`}
                        >
                          {rep.sessionValid
                            ? 'Live Session OK'
                            : rep.oauthReachable
                              ? 'Gateway OK · Sign-in Needed'
                              : 'Redirect / Config Issue'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 gap-x-2 gap-y-0.5 text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                        <span>Secrets: {rep.configured ? 'Configured' : 'Missing'}</span>
                        <span>OAuth Gateway: {rep.oauthReachable ? 'Reachable' : 'Blocked'}</span>
                        <span>Session API: {rep.sessionValid ? 'Verified' : 'Expired / Signed Out'}</span>
                        <span>
                          Holdings / {rep.secondaryLabel}:{' '}
                          {rep.holdingsOk && rep.secondaryOk
                            ? 'OK'
                            : rep.sessionValid
                              ? 'Partial'
                              : 'Requires Sign-in'}
                        </span>
                      </div>
                      <p className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">{rep.oauthNote}</p>
                      <p className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">{rep.sessionNote}</p>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="space-y-4 text-xs">
              {brokers ? (
                (['zerodha', 'upstox'] as const).map((key) => {
                  const info = brokers[key];
                  if (!info) return null;
                  const label = key === 'zerodha' ? 'Zerodha Kite' : 'Upstox';
                  return (
                    <div key={key} className="pb-3.5 border-b border-[#EFE9DC] dark:border-[#27354A] last:border-b-0 last:pb-0 space-y-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-sm text-[#192231] dark:text-[#EEF2F7]">{label}</span>
                        <span className={`font-semibold ${info.connected ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#535E70] dark:text-[#A6B3C6]'}`}>
                          {info.connected ? 'Connected' : 'Not Connected'}
                        </span>
                      </div>
                      <p className="text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">{info.note}</p>
                      {!info.connected && info.usesLocalRedirect && (
                        <p className="text-[11px] text-[#B87914] dark:text-[#E7A83B] leading-relaxed">
                          Currently using local callback ({info.callbackUrl}). Update {label} Redirect URI to the Hosted Callback URL below for 1-click sign-in, or paste the redirected URL after login.
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() => handleConnectBroker(key)}
                          disabled={!info.configured || connectingBroker === key}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white font-semibold hover:opacity-90 whitespace-nowrap disabled:opacity-50"
                        >
                          <ExternalLink className="w-3 h-3" />
                          {connectingBroker === key
                            ? 'Opening...'
                            : info.connected
                              ? `Reconnect ${label}`
                              : `Connect ${label}`}
                        </button>
                        {info.connected && (
                          <button
                            type="button"
                            onClick={() => handleDisconnectBroker(key)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] font-semibold whitespace-nowrap"
                          >
                            <LogOut className="w-3 h-3" />
                            Disconnect
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })
              ) : (
                <p className="text-[#535E70] dark:text-[#A6B3C6]">Checking server broker status...</p>
              )}

              {(brokers?.zerodha?.connected || brokers?.upstox?.connected) && (
                <div className="pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                      Live Holdings ({liveHoldings.length} Equity · {liveMfHoldings.length} MF)
                    </span>
                    <button
                      type="button"
                      onClick={handleSyncHoldingsToLedger}
                      disabled={holdingsSyncing}
                      className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-[#2F6647] text-white font-semibold hover:bg-[#255239] disabled:opacity-60"
                    >
                      <RefreshCw className={`w-3 h-3 ${holdingsSyncing ? 'animate-spin' : ''}`} />
                      Sync to Investments
                    </button>
                  </div>
                  {liveHoldings.length > 0 && (
                    <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] max-h-36 overflow-y-auto">
                      {liveHoldings.slice(0, 6).map((h, idx) => (
                        <div key={`${h.broker}-${h.symbol}-${idx}`} className="py-1.5 flex items-center justify-between gap-2">
                          <span className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate">
                            {h.symbol} <span className="text-[#535E70] dark:text-[#A6B3C6]">· {h.broker} ({h.quantity})</span>
                          </span>
                          <span className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{formatINR(h.marketValue)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {liveMfHoldings.length > 0 && (
                    <div className="pt-1.5 border-t border-[#EFE9DC] dark:border-[#27354A] divide-y divide-[#EFE9DC] dark:divide-[#27354A] max-h-32 overflow-y-auto">
                      {liveMfHoldings.slice(0, 4).map((m, idx) => (
                        <div key={`${m.symbol}-${idx}`} className="py-1.5 flex items-center justify-between gap-2">
                          <span className="font-medium text-[#192231] dark:text-[#EEF2F7] truncate">
                            {m.name} <span className="text-[#535E70] dark:text-[#A6B3C6]">· MF ({m.quantity.toFixed(2)}u)</span>
                          </span>
                          <span className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">{formatINR(m.marketValue)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                  {upstoxQuotes.length > 0 && (
                    <div className="pt-2 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-1">
                      <span className="font-semibold text-[#192231] dark:text-[#EEF2F7] block">Upstox Index Snapshot</span>
                      {upstoxQuotes.map((q) => (
                        <div key={q.symbol} className="flex items-center justify-between gap-2 text-[11px]">
                          <span className="text-[#535E70] dark:text-[#A6B3C6] font-medium truncate">{q.name || q.symbol}</span>
                          <span className="font-mono-num text-[#192231] dark:text-[#EEF2F7]">
                            {q.livePrice != null ? formatINR(q.livePrice) : '—'}
                            {q.changePct != null && (
                              <span className={`ml-1.5 ${q.changePct >= 0 ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#B83B3B] dark:text-[#EA7373]'}`}>
                                ({q.changePct >= 0 ? '+' : ''}{q.changePct.toFixed(2)}%)
                              </span>
                            )}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {brokers && (
                <div className="pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                  <button
                    type="button"
                    onClick={() => setShowRedirectHelper((v) => !v)}
                    className="text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white text-left"
                  >
                    {showRedirectHelper ? 'Hide OAuth callback details' : 'OAuth callback URLs & manual finish'}
                  </button>
                  {showRedirectHelper && (
                    <div className="mt-2.5 space-y-3">
                      <form onSubmit={handleCompleteRedirect} className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-[11px] text-[#192231] dark:text-[#EEF2F7]">
                            Finish Sign-In from Redirect URL
                          </span>
                          <button
                            type="button"
                            onClick={handlePasteAndConnect}
                            disabled={completingRedirect}
                            className="px-2 py-1 rounded-md bg-[#192231] dark:bg-[#2F6647] text-white text-[10px] font-semibold hover:opacity-90 whitespace-nowrap disabled:opacity-60"
                          >
                            Paste &amp; Connect
                          </button>
                        </div>
                        <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
                          If the popup lands on <span className="font-mono-num">127.0.0.1:8787</span> (&ldquo;refused to connect&rdquo;), copy that address bar URL and paste it below to connect immediately—or update your broker developer Redirect URL to the Hosted Callback URL below for 1-click auto-close.
                        </p>
                        <div className="flex gap-1.5">
                          <select
                            value={manualBroker}
                            onChange={(e) => setManualBroker(e.target.value as 'zerodha' | 'upstox')}
                            className="px-2 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[11px] font-semibold"
                          >
                            <option value="zerodha">Zerodha</option>
                            <option value="upstox">Upstox</option>
                          </select>
                          <input
                            type="text"
                            required
                            value={redirectUrlInput}
                            onChange={(e) => setRedirectUrlInput(e.target.value)}
                            onPaste={(e) => {
                              const pasted = e.clipboardData.getData('text').trim();
                              if (pasted && (pasted.includes('request_token=') || pasted.includes('code='))) {
                                e.preventDefault();
                                setRedirectUrlInput(pasted);
                                void submitRedirectUrl(pasted);
                              }
                            }}
                            placeholder="Paste 127.0.0.1:8787/api/...?request_token=... or code=..."
                            className="flex-1 min-w-0 px-2.5 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-[11px]"
                          />
                        </div>
                        <button
                          type="submit"
                          disabled={completingRedirect}
                          className="w-full py-1.5 rounded-md bg-[#2F6647] text-white text-[11px] font-semibold hover:bg-[#255239] disabled:opacity-60"
                        >
                          {completingRedirect ? 'Connecting...' : 'Complete Broker Connection'}
                        </button>
                      </form>

                      <div className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] space-y-2 text-[11px]">
                        <div className="text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6]">
                          Permanent 1-Click Fix: paste these into Kite / Upstox Developer Redirect URL
                        </div>
                        {(['zerodha', 'upstox'] as const).map((k) => {
                          const cb = brokers[k]?.hostedCallbackUrl || brokers[k]?.callbackUrl;
                          const activeCb = brokers[k]?.callbackUrl;
                          if (!cb) return null;
                          return (
                            <div key={k} className="space-y-0.5">
                              <div className="flex items-center justify-between gap-2">
                                <span className="font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                  {k === 'zerodha' ? 'Zerodha' : 'Upstox'} Hosted Callback URL
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleCopyCallbackUrl(k, cb)}
                                  className="inline-flex items-center gap-1 font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline shrink-0"
                                >
                                  {copiedKey === k ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                                  {copiedKey === k ? 'Copied' : 'Copy'}
                                </button>
                              </div>
                              <div className="font-mono-num text-[10px] text-[#535E70] dark:text-[#A6B3C6] break-all">{cb}</div>
                              {activeCb && activeCb !== cb && (
                                <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6]">
                                  Active broker redirect: <span className="font-mono-num">{activeCb}</span>
                                </div>
                              )}
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </Panel>
        </div>
      )}

      {section === 'health' && (
        <PortfolioHealthTab
          state={state}
          upstoxConnected={Boolean(brokers?.upstox?.connected)}
        />
      )}

      {section === 'planning' && <PlanningResearchTab stockData={state.stockData} />}

      {section === 'options' && (
        <div className="space-y-8">
          <OptionsHealthTab
            upstoxConnected={Boolean(brokers?.upstox?.connected)}
            upstoxExpiries={upstoxExpiries}
            selectedExpiry={selectedExpiry}
            setSelectedExpiry={setSelectedExpiry}
            liveLotSize={liveLotSize}
            setLiveLotSize={setLiveLotSize}
            spot={spot}
            setSpot={setSpot}
          />
          <div className="pt-6 border-t border-[#E4DDD0] dark:border-[#27354A] space-y-4">
            <div>
              <h2 className="font-display text-2xl font-semibold text-[#192231] dark:text-[#EEF2F7]">
                Regime &amp; Macro Context
              </h2>
              <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                Nifty 50 spot, India VIX, sector breadth, AI macro readout &amp; central bank watchpoints
              </p>
            </div>
            <RegimeMacroTab
              stockData={state.stockData}
              upstoxQuotes={upstoxQuotes}
              upstoxConnected={Boolean(brokers?.upstox?.connected)}
            />
          </div>
        </div>
      )}

      {section === 'strategies' && <StrategiesExecutionTab stockData={state.stockData} />}
    </div>
  );
}
