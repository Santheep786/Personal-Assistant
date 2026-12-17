import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Edit3,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  TrendingUp,
} from 'lucide-react';
import type {
  BondCategoryType,
  BondItem,
  BondPaymentDetails,
  BondPayoutFrequency,
  BulkMFPaymentEntry,
  ChitFundItem,
  ChitPaymentDetails,
  ETFItem,
  LedgerState,
  MFItem,
  MFSipPaymentDetails,
  PortfolioItem,
  RecordVisibility,
  Transaction,
  UserRole,
} from '../../types/ledger';
import { ownerDisplayName } from '../../lib/defaults';
import {
  bondFrequencyPayoutsPerYear,
  bondMatchingTransactions,
  bondSchedule,
  bondValuation,
  buildPayerOptions,
  chitMatchingTransactions,
  chitSchedule,
  chitValuation,
  dedupePortfolioHoldings,
  etfValuation,
  extractBondTds,
  extractChitDividend,
  fmtDateHuman,
  formatINR,
  formatINRShort,
  formatNAV,
  localDateISO,
  mfMatchingTransactions,
  mfSchedule,
  mfValuation,
  monthKey,
  monthLabel,
  normalizeExchange,
  parsePaymentMetaNote,
  paymentMethodsFor,
  stockValuation,
  todayISO,
  uid,
} from '../../lib/ledgerMath';
import { ConfirmModal, DuplicateWarningBanner, EmptyState, MetricTile, Panel, ProgressTrack, SectionHeading } from '../ui';
import { BondPaymentForm } from '../BondPaymentForm';
import { ChitPaymentForm } from '../ChitPaymentForm';
import { MFSipPaymentForm } from '../MFSipPaymentForm';
import { MFCopyPaymentsPanel } from './MFCopyPaymentsPanel';
import {
  findDuplicateBond,
  findDuplicateChit,
  findDuplicateETF,
  findDuplicateMF,
  findDuplicateStock,
} from '../../lib/duplicateCheck';
import { apiFetch } from '../../lib/apiClient';
import {
  BondsBreakdownChart,
  ChitFundsBreakdownChart,
  InvestmentsMasterAnalytics,
  MutualFundsBreakdownChart,
  StocksBreakdownChart,
} from './InvestmentCharts';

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

interface KiteFetchedBond {
  broker: string;
  tradingsymbol: string;
  exchange: string;
  isin: string;
  name: string;
  issuer: string;
  bondType: BondCategoryType;
  units: number;
  faceValuePerUnit: number;
  purchasePricePerUnit: number;
  livePrice: number;
  marketValue: number;
  investedValue: number;
  pnl: number;
  couponRate: number;
  payoutFrequency: BondPayoutFrequency;
  tdsRatePct: number;
  maturityDate: string;
  dueDay: number;
  notes: string;
  selected: boolean;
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
  userEmail,
  userRole = 'owner',
  onUpdatePortfolio,
  onUpdateMF,
  onUpdateETF,
  onUpdateChits,
  onUpdateBonds,
  onRecordMFPayment,
  onBulkRecordMFPayments,
  onUpdateMFTransaction,
  onDeleteMFTransaction,
  onRecordChitPayment,
  onUpdateChitTransaction,
  onDeleteChitTransaction,
  onRecordBondPayment,
  onUpdateBondTransaction,
  onDeleteBondTransaction,
  onOpenMarketWorkspace,
}: {
  state: LedgerState;
  userEmail?: string;
  userRole?: UserRole;
  onUpdatePortfolio: (next: PortfolioItem[]) => Promise<void> | void;
  onUpdateMF: (next: MFItem[]) => Promise<void> | void;
  onUpdateETF: (next: ETFItem[]) => Promise<void> | void;
  onUpdateChits?: (next: ChitFundItem[]) => Promise<void> | void;
  onUpdateBonds?: (next: BondItem[]) => Promise<void> | void;
  onRecordMFPayment?: (mf: MFItem, details: MFSipPaymentDetails) => Promise<void> | void;
  onBulkRecordMFPayments?: (entries: BulkMFPaymentEntry[]) => Promise<void> | void;
  onUpdateMFTransaction?: (tx: Transaction, mf: MFItem, details: MFSipPaymentDetails) => Promise<void> | void;
  onDeleteMFTransaction?: (tx: Transaction, mf: MFItem) => Promise<void> | void;
  onRecordChitPayment?: (chit: ChitFundItem, details: ChitPaymentDetails) => Promise<void> | void;
  onUpdateChitTransaction?: (tx: Transaction, chit: ChitFundItem, details: ChitPaymentDetails) => Promise<void> | void;
  onDeleteChitTransaction?: (tx: Transaction, chit: ChitFundItem) => Promise<void> | void;
  onRecordBondPayment?: (bond: BondItem, details: BondPaymentDetails) => Promise<void> | void;
  onUpdateBondTransaction?: (tx: Transaction, bond: BondItem, details: BondPaymentDetails) => Promise<void> | void;
  onDeleteBondTransaction?: (tx: Transaction, bond: BondItem) => Promise<void> | void;
  onOpenMarketWorkspace: () => void;
}) {
  const [tab, setTab] = useState<'stocks' | 'mf' | 'etf' | 'chit' | 'bond'>('stocks');
  const [investError, setInvestError] = useState('');
  const [saving, setSaving] = useState(false);

  const payerOptions = useMemo(
    () => buildPayerOptions(state.settings, userEmail),
    [state.settings, userEmail]
  );
  const mfMethodOptions = useMemo(
    () =>
      Array.from(
        new Set([
          ...paymentMethodsFor('Investment', state.settings),
          'Auto-Debit / NACH',
          'UPI Mandate',
          'UPI',
        ])
      ),
    [state.settings]
  );

  // Stock add / edit
  const [editingStockId, setEditingStockId] = useState('');
  const [sym, setSym] = useState('');
  const [stockName, setStockName] = useState('');
  const [qty, setQty] = useState('');
  const [cost, setCost] = useState('');
  const [exchange, setExchange] = useState('NSE');

  // Mutual Fund add / edit
  const [showMfForm, setShowMfForm] = useState(false);
  const [showCopyMfPanel, setShowCopyMfPanel] = useState(false);
  const [editingMfId, setEditingMfId] = useState('');
  const [mfScheme, setMfScheme] = useState('');
  const [mfName, setMfName] = useState('');
  const [mfCategory, setMfCategory] = useState('Flexi Cap');
  const [mfFolio, setMfFolio] = useState('');
  const [mfType, setMfType] = useState<'SIP' | 'Lumpsum' | 'SWP'>('SIP');
  const [mfMonthlyAmt, setMfMonthlyAmt] = useState('');
  const [mfDueDay, setMfDueDay] = useState('5');
  const [mfTenureMonths, setMfTenureMonths] = useState('');
  const [mfStartDate, setMfStartDate] = useState(todayISO());
  const [mfRemindDays, setMfRemindDays] = useState('3');
  const [mfPaidBy, setMfPaidBy] = useState(() => ownerDisplayName(state.settings));
  const [mfPaymentMethod, setMfPaymentMethod] = useState(
    () => state.settings.banks[0] || 'Auto-Debit / NACH'
  );
  const [mfVisibility, setMfVisibility] = useState<RecordVisibility>('Household');
  const [mfPlanStatus, setMfPlanStatus] = useState<'Active' | 'Paused' | 'Closed'>('Active');
  const [mfUnits, setMfUnits] = useState('');
  const [mfAvgNav, setMfAvgNav] = useState('');
  const [mfNotes, setMfNotes] = useState('');
  const [mfIncludeInBudget, setMfIncludeInBudget] = useState(true);
  const [mfRefreshing, setMfRefreshing] = useState(false);
  const [mfStatus, setMfStatus] = useState('');
  const [amfiQuery, setAmfiQuery] = useState('');
  const [amfiHits, setAmfiHits] = useState<AmfiSearchHit[]>([]);
  const [amfiSearching, setAmfiSearching] = useState(false);

  // MF payment recording / tally / tx edit
  const [recordingMfId, setRecordingMfId] = useState('');
  const [editingMfTx, setEditingMfTx] = useState<{ mfId: string; tx: Transaction } | null>(null);
  const [expandedTallyMfId, setExpandedTallyMfId] = useState('');
  const [expandedTxMfIds, setExpandedTxMfIds] = useState<string[]>([]);
  const [deleteMfTxTarget, setDeleteMfTxTarget] = useState<{ mf: MFItem; tx: Transaction } | null>(null);
  const toggleMfTxDropdown = (mfId: string) => {
    setExpandedTxMfIds((curr) =>
      curr.includes(mfId) ? curr.filter((id) => id !== mfId) : [...curr, mfId]
    );
  };
  const [mfCardNotice, setMfCardNotice] = useState<{ mfId: string; text: string } | null>(null);
  const mfCardNoticeTimerRef = useRef<number | null>(null);
  const mfCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    return () => {
      if (mfCardNoticeTimerRef.current !== null) {
        window.clearTimeout(mfCardNoticeTimerRef.current);
      }
    };
  }, []);

  const showMfCardNotice = (mfId: string, text: string) => {
    setMfCardNotice({ mfId, text });
    if (mfCardNoticeTimerRef.current !== null) {
      window.clearTimeout(mfCardNoticeTimerRef.current);
    }
    mfCardNoticeTimerRef.current = window.setTimeout(() => {
      setMfCardNotice(null);
      mfCardNoticeTimerRef.current = null;
    }, 4500);
  };

  const captureMfCardTop = (mfId: string): number | null => {
    const el = mfCardRefs.current[mfId];
    if (!el) return null;
    el.focus({ preventScroll: true });
    return el.getBoundingClientRect().top;
  };

  const restoreMfCardViewport = (mfId: string, prevTop: number | null) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = mfCardRefs.current[mfId];
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const stickyOffset = 76;
        if (prevTop !== null && prevTop >= stickyOffset && prevTop <= window.innerHeight - 160) {
          const delta = rect.top - prevTop;
          if (Math.abs(delta) > 4) {
            window.scrollBy({ top: delta, behavior: 'auto' });
          }
        } else if (rect.top < stickyOffset || rect.top > window.innerHeight - 160) {
          window.scrollBy({ top: rect.top - stickyOffset, behavior: 'auto' });
        }
      });
    });
  };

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
  const [etfPaidBy, setEtfPaidBy] = useState(() => ownerDisplayName(state.settings));
  const [etfIncludeInBudget, setEtfIncludeInBudget] = useState(true);

  // Chit Fund add / edit
  const [showChitForm, setShowChitForm] = useState(false);
  const [editingChitId, setEditingChitId] = useState('');
  const [chitName, setChitName] = useState('');
  const [chitOrganizer, setChitOrganizer] = useState('');
  const [chitValue, setChitValue] = useState('');
  const [chitMonthlyAmt, setChitMonthlyAmt] = useState('');
  const [chitTenureMonths, setChitTenureMonths] = useState('20');
  const [chitDueDay, setChitDueDay] = useState('5');
  const [chitStartDate, setChitStartDate] = useState(todayISO());
  const [chitRemindDays, setChitRemindDays] = useState('3');
  const [chitPaidBy, setChitPaidBy] = useState(() => ownerDisplayName(state.settings));
  const [chitPaymentMethod, setChitPaymentMethod] = useState(
    () => state.settings.banks[0] || 'UPI'
  );
  const [chitVisibility, setChitVisibility] = useState<RecordVisibility>('Household');
  const [chitStatus, setChitStatus] = useState<'Active' | 'Prized' | 'Paused' | 'Closed'>('Active');
  const [chitPrizedAmount, setChitPrizedAmount] = useState('');
  const [chitPrizedDate, setChitPrizedDate] = useState('');
  const [chitNotes, setChitNotes] = useState('');
  const [chitIncludeInBudget, setChitIncludeInBudget] = useState(true);

  // Chit payment recording / tally / tx edit
  const [recordingChit, setRecordingChit] = useState<{
    chitId: string;
    mode: 'installment' | 'payout';
  } | null>(null);
  const [editingChitTx, setEditingChitTx] = useState<{ chitId: string; tx: Transaction } | null>(null);
  const [expandedTallyChitId, setExpandedTallyChitId] = useState('');
  const [expandedTxChitIds, setExpandedTxChitIds] = useState<string[]>([]);
  const [deleteChitTxTarget, setDeleteChitTxTarget] = useState<{
    chit: ChitFundItem;
    tx: Transaction;
  } | null>(null);
  const toggleChitTxDropdown = (chitId: string) => {
    setExpandedTxChitIds((curr) =>
      curr.includes(chitId) ? curr.filter((id) => id !== chitId) : [...curr, chitId]
    );
  };
  const [chitCardNotice, setChitCardNotice] = useState<{ chitId: string; text: string } | null>(null);
  const chitCardNoticeTimerRef = useRef<number | null>(null);
  const chitCardRefs = useRef<Record<string, HTMLDivElement | null>>({});

  useEffect(() => {
    return () => {
      if (chitCardNoticeTimerRef.current !== null) {
        window.clearTimeout(chitCardNoticeTimerRef.current);
      }
    };
  }, []);

  const showChitCardNotice = (chitId: string, text: string) => {
    setChitCardNotice({ chitId, text });
    if (chitCardNoticeTimerRef.current !== null) {
      window.clearTimeout(chitCardNoticeTimerRef.current);
    }
    chitCardNoticeTimerRef.current = window.setTimeout(() => {
      setChitCardNotice(null);
      chitCardNoticeTimerRef.current = null;
    }, 4500);
  };

  const captureChitCardTop = (chitId: string): number | null => {
    const el = chitCardRefs.current[chitId];
    if (!el) return null;
    el.focus({ preventScroll: true });
    return el.getBoundingClientRect().top;
  };

  const restoreChitCardViewport = (chitId: string, prevTop: number | null) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = chitCardRefs.current[chitId];
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const stickyOffset = 76;
        if (prevTop !== null && prevTop >= stickyOffset && prevTop <= window.innerHeight - 160) {
          const delta = rect.top - prevTop;
          if (Math.abs(delta) > 4) {
            window.scrollBy({ top: delta, behavior: 'auto' });
          }
        } else if (rect.top < stickyOffset || rect.top > window.innerHeight - 160) {
          window.scrollBy({ top: rect.top - stickyOffset, behavior: 'auto' });
        }
      });
    });
  };

  // Bond add / edit
  const [showBondForm, setShowBondForm] = useState(false);
  const [editingBondId, setEditingBondId] = useState('');
  const [bondName, setBondName] = useState('');
  const [bondIssuer, setBondIssuer] = useState('');
  const [bondIsin, setBondIsin] = useState('');
  const [bondType, setBondType] = useState<BondCategoryType>('Corporate Bond');
  const [bondUnits, setBondUnits] = useState('1');
  const [bondFaceVal, setBondFaceVal] = useState('1000');
  const [bondBuyPrice, setBondBuyPrice] = useState('1000');
  const [bondCouponRate, setBondCouponRate] = useState('9.5');
  const [bondFrequency, setBondFrequency] = useState<BondPayoutFrequency>('Monthly');
  const [bondTdsRate, setBondTdsRate] = useState('10');
  const [bondPurchaseDate, setBondPurchaseDate] = useState(todayISO());
  const [bondMaturityDate, setBondMaturityDate] = useState('');
  const [bondDueDay, setBondDueDay] = useState('1');
  const [bondRemindDays, setBondRemindDays] = useState('5');
  const [bondPaidBy, setBondPaidBy] = useState(() => ownerDisplayName(state.settings));
  const [bondPaymentMethod, setBondPaymentMethod] = useState(
    () => state.settings.banks[0] || 'Bank Transfer'
  );
  const [bondVisibility, setBondVisibility] = useState<RecordVisibility>('Household');
  const [bondStatus, setBondStatus] = useState<'Active' | 'Matured' | 'Sold'>('Active');
  const [bondSoldAmount, setBondSoldAmount] = useState('');
  const [bondSoldDate, setBondSoldDate] = useState('');
  const [bondNotes, setBondNotes] = useState('');

  // Bond payment recording / tally / tx edit
  const [recordingBond, setRecordingBond] = useState<{
    bondId: string;
    mode: 'interest' | 'redemption' | 'purchase';
  } | null>(null);
  const [editingBondTx, setEditingBondTx] = useState<{ bondId: string; tx: Transaction } | null>(null);
  const [expandedTallyBondId, setExpandedTallyBondId] = useState('');
  const [expandedTxBondIds, setExpandedTxBondIds] = useState<string[]>([]);
  const [deleteBondTxTarget, setDeleteBondTxTarget] = useState<{
    bond: BondItem;
    tx: Transaction;
  } | null>(null);
  const toggleBondTxDropdown = (bondId: string) => {
    setExpandedTxBondIds((curr) =>
      curr.includes(bondId) ? curr.filter((id) => id !== bondId) : [...curr, bondId]
    );
  };
  const [bondCardNotice, setBondCardNotice] = useState<{ bondId: string; text: string } | null>(null);
  const bondCardNoticeTimerRef = useRef<number | null>(null);
  const bondCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const [kiteBondsLoading, setKiteBondsLoading] = useState(false);
  const [kiteBondsPreview, setKiteBondsPreview] = useState<KiteFetchedBond[]>([]);
  const [kiteBondsStatus, setKiteBondsStatus] = useState<{
    text: string;
    tone: 'ok' | 'err';
    needsConnect?: boolean;
  } | null>(null);

  const fetchBondsFromKite = async () => {
    setKiteBondsLoading(true);
    setKiteBondsStatus(null);
    setInvestError('');
    try {
      const res = await apiFetch('/api/zerodha/bond-holdings');
      const data = (await res.json().catch(() => ({}))) as {
        configured?: boolean;
        connected?: boolean;
        totalDematHoldings?: number;
        holdings?: Array<Omit<KiteFetchedBond, 'selected'>>;
        error?: string;
      };
      if (!res.ok || !data.connected) {
        setKiteBondsPreview([]);
        setKiteBondsStatus({
          text:
            data.error ||
            'Zerodha Kite is not connected for today. Connect Zerodha Kite in Market Workspace first.',
          tone: 'err',
          needsConnect: Boolean(data.configured),
        });
        return;
      }
      const rows = Array.isArray(data.holdings) ? data.holdings : [];
      if (rows.length === 0) {
        setKiteBondsPreview([]);
        setKiteBondsStatus({
          text: `Connected to Zerodha Kite (scanned ${data.totalDematHoldings ?? 0} demat holdings). No Bonds, SGBs, G-Secs, T-Bills, or NCDs were found in your Kite demat holdings.`,
          tone: 'ok',
        });
        return;
      }
      const mergedPreview: KiteFetchedBond[] = rows.map((row) => {
        const isinNorm = String(row.isin || '').trim().toUpperCase();
        const symNorm = String(row.tradingsymbol || '').trim().toUpperCase();
        const existing = bonds.find(
          (b) =>
            (isinNorm && String(b.isin || '').trim().toUpperCase() === isinNorm) ||
            (symNorm && b.name.toUpperCase().includes(symNorm))
        );
        return {
          ...row,
          faceValuePerUnit: existing?.faceValuePerUnit || row.faceValuePerUnit,
          couponRate: existing ? existing.couponRate : row.couponRate,
          payoutFrequency: existing?.payoutFrequency || row.payoutFrequency,
          tdsRatePct: existing?.tdsRatePct ?? row.tdsRatePct,
          maturityDate: existing?.maturityDate || row.maturityDate,
          dueDay: existing?.dueDay || row.dueDay,
          selected: true,
        };
      });
      setKiteBondsPreview(mergedPreview);
      setKiteBondsStatus({
        text: `Fetched ${mergedPreview.length} bond holding${mergedPreview.length === 1 ? '' : 's'} from Zerodha Kite (${data.totalDematHoldings ?? mergedPreview.length} total demat holdings scanned). Review details below and click Import / Sync.`,
        tone: 'ok',
      });
    } catch (err) {
      setKiteBondsPreview([]);
      setKiteBondsStatus({
        text: err instanceof Error ? err.message : 'Unable to fetch bonds from Zerodha Kite.',
        tone: 'err',
      });
    } finally {
      setKiteBondsLoading(false);
    }
  };

  const importSelectedKiteBonds = async () => {
    if (!onUpdateBonds) return;
    const chosen = kiteBondsPreview.filter((x) => x.selected && x.units > 0);
    if (chosen.length === 0) {
      setInvestError('Select at least one Zerodha Kite bond to import.');
      return;
    }
    setInvestError('');
    setSaving(true);
    try {
      const nextBonds = [...bonds];
      let addedCount = 0;
      let updatedCount = 0;
      for (const item of chosen) {
        const isinNorm = String(item.isin || '').trim().toUpperCase();
        const symNorm = String(item.tradingsymbol || '').trim().toUpperCase();
        const existingIdx = nextBonds.findIndex(
          (b) =>
            (isinNorm && String(b.isin || '').trim().toUpperCase() === isinNorm) ||
            (symNorm && b.name.toUpperCase().includes(symNorm))
        );
        const existing = existingIdx >= 0 ? nextBonds[existingIdx] : undefined;
        const entry: BondItem = {
          id: existing?.id || uid(),
          name: existing?.name || item.name,
          issuer: item.issuer || existing?.issuer || 'Zerodha Kite Bond',
          isin: isinNorm || existing?.isin || undefined,
          bondType: item.bondType,
          units: item.units,
          faceValuePerUnit: Math.max(0, Number(item.faceValuePerUnit) || 0) || item.purchasePricePerUnit,
          purchasePricePerUnit: Math.max(0, Number(item.purchasePricePerUnit) || 0) || item.faceValuePerUnit,
          couponRate: Math.max(0, Number(item.couponRate) || 0),
          payoutFrequency: item.payoutFrequency,
          tdsRatePct: Math.max(0, Math.min(100, Number(item.tdsRatePct) || 0)),
          purchaseDate: existing?.purchaseDate || todayISO(),
          maturityDate: item.maturityDate || existing?.maturityDate || '',
          dueDay: Math.min(31, Math.max(1, Number(item.dueDay) || 1)),
          remindDaysBefore: existing?.remindDaysBefore ?? 5,
          paidBy: existing?.paidBy || ownerDisplayName(state.settings),
          paymentMethod: existing?.paymentMethod || state.settings.banks[0] || 'Bank Transfer',
          visibility: existing?.visibility || (userRole === 'owner' ? 'Household' : 'Household'),
          bondStatus: existing?.bondStatus || 'Active',
          soldAmount: existing?.soldAmount,
          soldDate: existing?.soldDate,
          notes: existing?.notes ? existing.notes : item.notes,
          updatedAt: todayISO(),
        };
        if (existingIdx >= 0) {
          nextBonds[existingIdx] = entry;
          updatedCount += 1;
        } else {
          nextBonds.unshift(entry);
          addedCount += 1;
        }
      }
      await onUpdateBonds(nextBonds);
      setKiteBondsPreview([]);
      setKiteBondsStatus({
        text: `Synced ${chosen.length} Zerodha Kite bond${chosen.length === 1 ? '' : 's'} (${addedCount} added, ${updatedCount} updated) to your ledger.`,
        tone: 'ok',
      });
    } catch (err) {
      setInvestError(err instanceof Error ? err.message : 'Failed to save Kite bonds to Google Sheets.');
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    return () => {
      if (bondCardNoticeTimerRef.current !== null) {
        window.clearTimeout(bondCardNoticeTimerRef.current);
      }
    };
  }, []);

  const showBondCardNotice = (bondId: string, text: string) => {
    setBondCardNotice({ bondId, text });
    if (bondCardNoticeTimerRef.current !== null) {
      window.clearTimeout(bondCardNoticeTimerRef.current);
    }
    bondCardNoticeTimerRef.current = window.setTimeout(() => {
      setBondCardNotice(null);
      bondCardNoticeTimerRef.current = null;
    }, 4500);
  };

  const captureBondCardTop = (bondId: string): number | null => {
    const el = bondCardRefs.current[bondId];
    if (!el) return null;
    el.focus({ preventScroll: true });
    return el.getBoundingClientRect().top;
  };

  const restoreBondCardViewport = (bondId: string, prevTop: number | null) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const el = bondCardRefs.current[bondId];
        if (!el) return;
        const rect = el.getBoundingClientRect();
        const stickyOffset = 76;
        if (prevTop !== null && prevTop >= stickyOffset && prevTop <= window.innerHeight - 160) {
          const delta = rect.top - prevTop;
          if (Math.abs(delta) > 4) {
            window.scrollBy({ top: delta, behavior: 'auto' });
          }
        } else if (rect.top < stickyOffset || rect.top > window.innerHeight - 160) {
          window.scrollBy({ top: rect.top - stickyOffset, behavior: 'auto' });
        }
      });
    });
  };

  // Delete confirmation modal
  const [deleteConfirm, setDeleteConfirm] = useState<{
    kind: 'stock' | 'mf' | 'etf' | 'chit' | 'bond';
    id: string;
    label: string;
  } | null>(null);
  const [pendingDupSave, setPendingDupSave] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);

  const chitFunds = state.chitFunds || [];
  const bonds = state.bonds || [];

  const contribDupMatches = useMemo(() => {
    if (!contribTarget) return [];
    const amt = Number(contribAmount);
    if (!contribDate || !Number.isFinite(amt) || amt <= 0) return [];
    const list =
      contribTarget.kind === 'mf'
        ? parseContributions(state.mfPortfolio.find((m) => m.id === contribTarget.id)?.contributions)
        : parseContributions(state.etfPortfolio.find((et) => et.id === contribTarget.id)?.contributions);
    return list
      .filter((c) => c.date.slice(0, 10) === contribDate && Math.abs(Number(c.amount) - amt) < 0.01)
      .map((c) => `${fmtDateHuman(c.date)} · ${formatINR(c.amount)}${c.note ? ` · ${c.note}` : ''}`);
  }, [contribTarget, contribDate, contribAmount, state.mfPortfolio, state.etfPortfolio]);

  const stockDupMatches = useMemo(
    () => findDuplicateStock(sym, exchange, state.portfolio, editingStockId || undefined).map((m) => m.summary),
    [sym, exchange, state.portfolio, editingStockId]
  );

  const mfDupMatches = useMemo(
    () => findDuplicateMF(mfName, mfScheme, state.mfPortfolio, editingMfId || undefined).map((m) => m.summary),
    [mfName, mfScheme, state.mfPortfolio, editingMfId]
  );

  const etfDupMatches = useMemo(
    () => findDuplicateETF(etfSym, etfName, state.etfPortfolio, editingEtfId || undefined).map((m) => m.summary),
    [etfSym, etfName, state.etfPortfolio, editingEtfId]
  );

  const chitDupMatches = useMemo(
    () => findDuplicateChit(chitName, chitOrganizer, chitFunds, editingChitId || undefined).map((m) => m.summary),
    [chitName, chitOrganizer, chitFunds, editingChitId]
  );

  const bondDupMatches = useMemo(
    () => findDuplicateBond(bondName, bondIsin, bonds, editingBondId || undefined).map((m) => m.summary),
    [bondName, bondIsin, bonds, editingBondId]
  );

  const cleanStocks = dedupePortfolioHoldings(state.portfolio);
  const duplicateStockCount = Math.max(0, state.portfolio.length - cleanStocks.length);
  const stockTotal = cleanStocks.reduce((s, p) => s + stockValuation(p).marketValue, 0);
  const mfTotal = state.mfPortfolio.reduce((s, m) => s + mfValuation(m, state.transactions).marketValue, 0);
  const etfTotal = state.etfPortfolio.reduce((s, e) => s + etfValuation(e).marketValue, 0);
  const chitTotal = chitFunds.reduce((s, c) => s + chitValuation(c, state.transactions).marketValue, 0);
  const bondTotal = bonds.reduce((s, b) => s + bondValuation(b, state.transactions).marketValue, 0);
  const bondAnnualNetInterest = bonds
    .filter((b) => (b.bondStatus || 'Active') === 'Active')
    .reduce((s, b) => s + bondSchedule(b, state.transactions).annualInterestNet, 0);
  const bondReceivedTotal = bonds.reduce(
    (s, b) => s + bondSchedule(b, state.transactions).totalInterestReceivedNet,
    0
  );

  const stockInvested = cleanStocks.reduce((s, p) => s + stockValuation(p).invested, 0);
  const stockPnl = stockTotal - stockInvested;
  const stockPnlPct = stockInvested > 0 ? (stockPnl / stockInvested) * 100 : 0;

  const mfInvested = state.mfPortfolio.reduce(
    (s, m) => s + mfValuation(m, state.transactions).invested,
    0
  );
  const mfPnl = mfTotal - mfInvested;
  const mfPnlPct = mfInvested > 0 ? (mfPnl / mfInvested) * 100 : 0;

  const etfInvested = state.etfPortfolio.reduce((s, e) => s + etfValuation(e).invested, 0);
  const etfPnl = etfTotal - etfInvested;
  const etfPnlPct = etfInvested > 0 ? (etfPnl / etfInvested) * 100 : 0;

  const chitInvested = chitFunds.reduce(
    (s, c) => s + chitValuation(c, state.transactions).invested,
    0
  );
  const chitPnl = chitTotal - chitInvested;
  const chitPnlPct = chitInvested > 0 ? (chitPnl / chitInvested) * 100 : 0;

  const bondInvested = bonds.reduce(
    (s, b) => s + bondValuation(b, state.transactions).invested,
    0
  );
  const bondPnl = bondTotal - bondInvested;
  const bondPnlPct = bondInvested > 0 ? (bondPnl / bondInvested) * 100 : 0;

  const sipStartSummary = [
    ...state.mfPortfolio.map((item) => ({ kind: 'mf' as const, item })),
    ...state.etfPortfolio.map((item) => ({ kind: 'etf' as const, item })),
  ].reduce(
    (acc, { kind, item }) => {
      const contribs = parseContributions(item.contributions);
      acc.contributionCount += contribs.length;
      const contribTotal = contribs.reduce((s, c) => s + (Number(c.amount) || 0), 0);
      if (kind === 'mf') {
        const mfItem = item as MFItem;
        const val = mfValuation(mfItem, state.transactions);
        const sched = mfSchedule(mfItem, state.transactions);
        if (val.invested > 0 || sched.installmentsPaidCount > 0) {
          acc.sipScheduled += val.invested;
        } else if (mfItem.investmentType === 'SIP') {
          const months = monthsBetween(mfItem.startMonth || (mfItem.startDate || todayISO()).slice(0, 7));
          const monthly = Number(mfItem.monthlyAmount) || 0;
          acc.sipScheduled += monthly > 0 ? months * monthly + contribTotal : contribTotal;
        } else {
          acc.sipScheduled += contribTotal;
        }
      } else {
        const etfItem = item as ETFItem;
        const baseInv = etfItem.quantity * etfItem.avgCost + contribTotal;
        if (baseInv > 0) {
          acc.sipScheduled += baseInv;
        } else if (etfItem.investmentType === 'SIP') {
          const months = monthsBetween(etfItem.startMonth || (etfItem.startDate || todayISO()).slice(0, 7));
          const monthly = Number(etfItem.monthlyAmount) || 0;
          acc.sipScheduled += monthly > 0 ? months * monthly + contribTotal : contribTotal;
        } else {
          acc.sipScheduled += contribTotal;
        }
      }
      return acc;
    },
    { sipScheduled: 0, contributionCount: 0 }
  );

  const searchAmfiSchemes = async () => {
    if (!amfiQuery.trim()) return;
    setAmfiSearching(true);
    try {
      const res = await apiFetch(`/api/mf/search?q=${encodeURIComponent(amfiQuery.trim())}`);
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
          const res = await apiFetch(`/api/mf/${item.schemeCode}`);
          if (!res.ok) return item;
          const json = (await res.json()) as { data?: Array<{ date: string; nav: string }> };
          const latest = json.data?.[0];
          const nav = Number(latest?.nav);
          if (!Number.isFinite(nav) || nav <= 0) return item;
          const val = mfValuation(item, state.transactions);
          const effectiveInvested = val.invested;
          const effectiveUnits =
            (val.units ?? item.units) > 0
              ? (val.units ?? item.units)
              : effectiveInvested > 0
                ? effectiveInvested / nav
                : 0;
          const mv = effectiveUnits > 0 ? effectiveUnits * nav : effectiveInvested;
          const pnl = mv - effectiveInvested;
          return {
            ...item,
            units: effectiveUnits,
            invested: effectiveInvested,
            avgCost: effectiveUnits > 0 && effectiveInvested > 0 ? effectiveInvested / effectiveUnits : item.avgCost,
            livePrice: nav,
            marketValue: mv,
            pnl,
            pnlPct: effectiveInvested > 0 ? (pnl / effectiveInvested) * 100 : 0,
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
    setShowMfForm(false);
    setEditingMfId('');
    setMfName('');
    setMfScheme('');
    setMfCategory('Flexi Cap');
    setMfFolio('');
    setMfType('SIP');
    setMfMonthlyAmt('');
    setMfDueDay('5');
    setMfTenureMonths('');
    setMfStartDate(todayISO());
    setMfRemindDays('3');
    setMfPaidBy(payerOptions[0] || ownerDisplayName(state.settings));
    setMfPaymentMethod(state.settings.banks[0] || 'Auto-Debit / NACH');
    setMfVisibility('Household');
    setMfPlanStatus('Active');
    setMfUnits('');
    setMfAvgNav('');
    setMfNotes('');
    setMfIncludeInBudget(true);
    setAmfiQuery('');
    setAmfiHits([]);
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
    setEtfPaidBy(payerOptions[0] || ownerDisplayName(state.settings));
    setEtfIncludeInBudget(true);
  };

  const resetChitForm = () => {
    setShowChitForm(false);
    setEditingChitId('');
    setChitName('');
    setChitOrganizer('');
    setChitValue('');
    setChitMonthlyAmt('');
    setChitTenureMonths('20');
    setChitDueDay('5');
    setChitStartDate(todayISO());
    setChitRemindDays('3');
    setChitPaidBy(payerOptions[0] || ownerDisplayName(state.settings));
    setChitPaymentMethod(state.settings.banks[0] || 'UPI');
    setChitVisibility('Household');
    setChitStatus('Active');
    setChitPrizedAmount('');
    setChitPrizedDate('');
    setChitNotes('');
    setChitIncludeInBudget(true);
  };

  const resetBondForm = () => {
    setShowBondForm(false);
    setEditingBondId('');
    setBondName('');
    setBondIssuer('');
    setBondIsin('');
    setBondType('Corporate Bond');
    setBondUnits('1');
    setBondFaceVal('1000');
    setBondBuyPrice('1000');
    setBondCouponRate('9.5');
    setBondFrequency('Monthly');
    setBondTdsRate('10');
    setBondPurchaseDate(todayISO());
    setBondMaturityDate('');
    setBondDueDay('1');
    setBondRemindDays('5');
    setBondPaidBy(payerOptions[0] || ownerDisplayName(state.settings));
    setBondPaymentMethod(state.settings.banks[0] || 'Bank Transfer');
    setBondVisibility('Household');
    setBondStatus('Active');
    setBondSoldAmount('');
    setBondSoldDate('');
    setBondNotes('');
  };

  // Live preview calculations inside Add/Edit Bond form
  const formBondUnitsNum = Math.max(0, Number(bondUnits) || 0);
  const formBondFaceNum = Math.max(0, Number(bondFaceVal) || 0);
  const formBondBuyNum = Math.max(0, Number(bondBuyPrice) || 0);
  const formBondCouponNum = Math.max(0, Number(bondCouponRate) || 0);
  const formBondTdsNum = Math.max(0, Math.min(100, Number(bondTdsRate) || 0));
  const formBondTotalFace = formBondUnitsNum * formBondFaceNum;
  const formBondTotalInv = formBondUnitsNum * formBondBuyNum;
  const formBondAnnualGross = formBondTotalFace * (formBondCouponNum / 100);
  const formBondAnnualNet = formBondAnnualGross * (1 - formBondTdsNum / 100);
  const formBondPayoutsPerYr = bondFrequencyPayoutsPerYear(bondFrequency);
  const formBondTermYears = (() => {
    if (!bondPurchaseDate || !bondMaturityDate) return 1;
    const pD = new Date(`${bondPurchaseDate}T00:00:00`);
    const mD = new Date(`${bondMaturityDate}T00:00:00`);
    if (Number.isNaN(pD.getTime()) || Number.isNaN(mD.getTime()) || mD <= pD) return 1;
    return Math.max(1 / 365.25, (mD.getTime() - pD.getTime()) / (86400000 * 365.25));
  })();
  const formBondPerPayoutGross =
    bondFrequency === 'At Maturity'
      ? formBondAnnualGross * formBondTermYears
      : formBondPayoutsPerYr > 0
        ? formBondAnnualGross / formBondPayoutsPerYr
        : formBondAnnualGross;
  const formBondPerPayoutNet = formBondPerPayoutGross * (1 - formBondTdsNum / 100);
  const formBondCurrentYield =
    formBondTotalInv > 0 ? (formBondAnnualGross / formBondTotalInv) * 100 : formBondCouponNum;
  const formBondAvgPrice = (formBondTotalFace + formBondTotalInv) / 2;
  const formBondApproxYtm =
    formBondAvgPrice > 0 && formBondTermYears > 0
      ? ((formBondAnnualGross + (formBondTotalFace - formBondTotalInv) / formBondTermYears) /
          formBondAvgPrice) *
        100
      : formBondCurrentYield;

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            Equity, Mutual Funds (SIP/SWP/Lumpsum), ETFs, Chit Funds &amp; Fixed-Income Bonds
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">Investments</h1>
        </div>
        <button
          type="button"
          onClick={onOpenMarketWorkspace}
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347]"
        >
          <TrendingUp className="w-3.5 h-3.5" />
          Open Market Workspace
        </button>
      </header>

      {/* Visual Portfolio Analytics & Asset Allocation Charts */}
      <InvestmentsMasterAnalytics
        state={state}
        stockTotal={stockTotal}
        stockInvested={stockInvested}
        stockPnl={stockPnl}
        stockPnlPct={stockPnlPct}
        cleanStocks={cleanStocks}
        mfTotal={mfTotal}
        mfInvested={mfInvested}
        mfPnl={mfPnl}
        mfPnlPct={mfPnlPct}
        etfTotal={etfTotal}
        etfInvested={etfInvested}
        etfPnl={etfPnl}
        etfPnlPct={etfPnlPct}
        chitFunds={chitFunds}
        chitTotal={chitTotal}
        chitInvested={chitInvested}
        chitPnl={chitPnl}
        chitPnlPct={chitPnlPct}
        bonds={bonds}
        bondTotal={bondTotal}
        bondInvested={bondInvested}
        bondPnl={bondPnl}
        bondPnlPct={bondPnlPct}
        bondAnnualNetInterest={bondAnnualNetInterest}
        onSelectTab={(newTab) => setTab(newTab)}
      />

      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="inline-flex p-1 bg-[#F3EEE3] dark:bg-[#1A2538] rounded-lg gap-1 flex-wrap">
          {[
            ['stocks', 'Stocks'],
            ['mf', 'Mutual Funds'],
            ['etf', 'ETFs'],
            ['chit', 'Chit Funds'],
            ['bond', 'Bonds'],
          ].map(([k, label]) => (
            <button
              key={k}
              type="button"
              onClick={() => setTab(k as typeof tab)}
              className={`px-3.5 py-1.5 rounded-md text-xs font-semibold transition-colors whitespace-nowrap ${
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
              const entry: ContributionEntry = {
                id: uid(),
                date: contribDate,
                amount: amt,
                units: u > 0 ? u : undefined,
                note: contribNote.trim() || undefined,
              };
              const executeContrib = async () => {
                setInvestError('');
                setSaving(true);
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
              };
              if (contribDupMatches.length > 0) {
                setPendingDupSave({
                  title: 'Possible Duplicate Lumpsum Contribution',
                  message: `A matching contribution already exists for ${contribTarget.label}:\n• ${contribDupMatches.slice(0, 3).join('\n• ')}\n\nAdd this contribution anyway?`,
                  confirmLabel: 'Add Duplicate Anyway',
                  run: executeContrib,
                });
                return;
              }
              await executeContrib();
            }}
            className="space-y-3"
          >
            <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
              <input type="date" value={contribDate} onChange={(e) => setContribDate(e.target.value)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
              <input type="number" required min="1" step="0.01" value={contribAmount} onChange={(e) => setContribAmount(e.target.value)} placeholder="Amount (INR)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
              <input type="number" min="0" step="0.001" value={contribUnits} onChange={(e) => setContribUnits(e.target.value)} placeholder="Units (optional)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs" />
              <input value={contribNote} onChange={(e) => setContribNote(e.target.value)} placeholder="Note (e.g. Dip top-up)" className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs" />
              <div className="flex gap-2">
                <button type="submit" disabled={saving} className="flex-1 px-3 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-60">Add</button>
                <button type="button" onClick={() => setContribTarget(null)} className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold">Cancel</button>
              </div>
            </div>
            <DuplicateWarningBanner
              matches={contribDupMatches}
              title="Possible Duplicate Contribution"
              subtitle="A contribution with the same date and amount already exists for this asset:"
            />
          </form>
        </Panel>
      )}

      {tab === 'stocks' && (
        <Panel className="space-y-5">
          <StocksBreakdownChart
            stocks={cleanStocks}
            totalStockValue={stockTotal}
            totalStockInvested={stockInvested}
          />
          <SectionHeading
            title={editingStockId ? 'Edit Equity Holding' : 'Direct Equity Holdings'}
            action={
              duplicateStockCount > 0 ? (
                <button
                  type="button"
                  disabled={saving}
                  onClick={async () => {
                    setSaving(true);
                    setInvestError('');
                    try {
                      await onUpdatePortfolio(cleanStocks);
                    } catch (err) {
                      setInvestError(err instanceof Error ? err.message : 'Failed to clean duplicate holdings.');
                    } finally {
                      setSaving(false);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#B83B3B]/40 bg-[#FCEAEA] dark:bg-[#2B171B] text-[#B83B3B] dark:text-[#EA7373] text-xs font-semibold hover:opacity-90 disabled:opacity-60"
                >
                  Remove {duplicateStockCount} duplicate{duplicateStockCount === 1 ? '' : 's'}
                </button>
              ) : undefined
            }
          />
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              const q = Number(qty);
              const c = Number(cost);
              if (!sym.trim() || !Number.isFinite(q) || q <= 0 || !Number.isFinite(c) || c <= 0) return;
              const upper = sym.trim().toUpperCase();
              const normEx = normalizeExchange(exchange);
              const existing = editingStockId
                ? state.portfolio.find((p) => p.id === editingStockId)
                : state.portfolio.find((p) => String(p.symbol || '').trim().toUpperCase() === upper && !String(p.notes || '').toLowerCase().includes('synced from'));
              const ltp = existing?.livePrice && existing.livePrice !== existing.avgCost ? existing.livePrice : c;
              const mv = q * ltp;
              const inv = q * c;
              const nextItem: PortfolioItem = {
                id: existing?.id || uid(),
                symbol: upper,
                name: stockName.trim() || upper,
                assetType: 'Stock',
                quantity: q,
                avgCost: c,
                exchange: normEx,
                livePrice: ltp,
                marketValue: mv,
                pnl: mv - inv,
                pnlPct: inv > 0 ? ((mv - inv) / inv) * 100 : 0,
                targetWeight: existing?.targetWeight ?? 0,
                notes: existing?.notes || '',
                updatedAt: todayISO(),
              };
              const executeSaveStock = async () => {
                setInvestError('');
                setSaving(true);
                try {
                  if (editingStockId) {
                    await onUpdatePortfolio(
                      dedupePortfolioHoldings(state.portfolio.map((p) => (p.id === editingStockId ? nextItem : p)))
                    );
                  } else {
                    const baseList = existing
                      ? state.portfolio.map((p) => (p.id === existing.id ? nextItem : p))
                      : [nextItem, ...state.portfolio];
                    await onUpdatePortfolio(dedupePortfolioHoldings(baseList));
                  }
                  resetStockForm();
                } catch (err) {
                  setInvestError(err instanceof Error ? err.message : 'Failed to save equity holding to Google Sheets.');
                } finally {
                  setSaving(false);
                }
              };
              if (stockDupMatches.length > 0) {
                setPendingDupSave({
                  title: 'Existing Equity Holding Detected',
                  message: `A holding for "${upper}" already exists:\n• ${stockDupMatches.slice(0, 3).join('\n• ')}\n\nProceed and update/save this holding anyway?`,
                  confirmLabel: existing ? 'Update Existing Holding' : 'Save Anyway',
                  run: executeSaveStock,
                });
                return;
              }
              await executeSaveStock();
            }}
            className="space-y-3 mb-5"
          >
            <div className="flex flex-wrap gap-2.5">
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
            </div>
            <DuplicateWarningBanner
              matches={stockDupMatches}
              title="Existing Equity Holding Detected"
              subtitle="This stock symbol is already in your portfolio — saving will update/merge the holding:"
            />
          </form>

          {cleanStocks.length === 0 ? (
            <EmptyState title="No stock holdings" description="Add your equity holdings above or sync from a connected broker in Market Workspace." />
          ) : (
            <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
              {cleanStocks.map((p) => {
                const val = stockValuation(p);
                return (
                <div key={p.id} className="py-3 flex items-center justify-between gap-3 text-sm">
                  <div>
                    <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{p.symbol} <span className="text-xs font-normal text-[#535E70] dark:text-[#A6B3C6]">· {p.name}</span></div>
                    <div className="text-xs text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                      {p.quantity} shares · {normalizeExchange(p.exchange)} · Avg {formatINR(p.avgCost)} · LTP {formatINR(val.livePrice)}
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
                        setExchange(normalizeExchange(p.exchange));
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
        <Panel className="space-y-5">
          <MutualFundsBreakdownChart
            mfPortfolio={state.mfPortfolio}
            transactions={state.transactions}
            totalMfValue={mfTotal}
            totalMfInvested={mfInvested}
          />
          <SectionHeading
            title={editingMfId ? 'Edit Mutual Fund' : 'Mutual Fund Holdings'}
            subtitle="Search AMFI schemes or configure SIP / SWP / Lumpsum plans"
            action={
              <div className="flex flex-wrap items-center gap-2">
                {onBulkRecordMFPayments && state.mfPortfolio.length >= 2 && (
                  <button
                    type="button"
                    onClick={() => {
                      setShowCopyMfPanel((prev) => {
                        const next = !prev;
                        if (next) {
                          setShowMfForm(false);
                          setEditingMfId('');
                        }
                        return next;
                      });
                    }}
                    className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap border ${
                      showCopyMfPanel
                        ? 'border-[#2F6647] bg-[#E9F3ED] dark:bg-[#142A21] text-[#2F6647] dark:text-[#57B67D]'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]'
                    }`}
                  >
                    <Copy className="w-3.5 h-3.5" />
                    {showCopyMfPanel ? 'Close Copy Payments' : 'Copy Payments'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => {
                    if (showMfForm || editingMfId) {
                      resetMfForm();
                    } else {
                      setShowCopyMfPanel(false);
                      setShowMfForm(true);
                    }
                  }}
                  className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold whitespace-nowrap ${
                    showMfForm || editingMfId
                      ? 'border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7]'
                      : 'bg-[#2F6647] text-white hover:bg-[#255239]'
                  }`}
                >
                  {showMfForm || editingMfId ? (
                    <>
                      <ChevronUp className="w-3.5 h-3.5" />
                      Close Form
                    </>
                  ) : (
                    <>
                      <Plus className="w-3.5 h-3.5" />
                      Add Mutual Fund
                    </>
                  )}
                </button>
              </div>
            }
          />

          {showCopyMfPanel && onBulkRecordMFPayments && state.mfPortfolio.length >= 2 && (
            <MFCopyPaymentsPanel
              mfPortfolio={state.mfPortfolio}
              transactions={state.transactions}
              settings={state.settings}
              userEmail={userEmail}
              userRole={userRole}
              onSubmitBulk={async (entries) => {
                setInvestError('');
                await onBulkRecordMFPayments(entries);
                const touchedCount = new Set(entries.map((e) => e.mf.id)).size;
                setMfStatus(
                  `Recorded ${entries.length} copied payment${entries.length === 1 ? '' : 's'} across ${touchedCount} mutual fund${touchedCount === 1 ? '' : 's'}.`
                );
              }}
              onClose={() => setShowCopyMfPanel(false)}
            />
          )}

          {(showMfForm || Boolean(editingMfId)) && (
            <>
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
              const uRaw = mfUnits.trim() === '' ? 0 : Number(mfUnits);
              const navRaw = mfAvgNav.trim() === '' ? 0 : Number(mfAvgNav);
              if (!mfName.trim() || !Number.isFinite(uRaw) || uRaw < 0) return;
              const existing = editingMfId ? state.mfPortfolio.find((m) => m.id === editingMfId) : undefined;
              const avg = Number.isFinite(navRaw) && navRaw > 0 ? navRaw : existing?.avgCost || 0;
              if (uRaw > 0 && avg <= 0) {
                setInvestError('Enter a valid Avg NAV greater than 0 when initial units are above 0.');
                return;
              }
              const parsedDueDay = Math.min(
                31,
                Math.max(1, Number(mfDueDay) || Number((mfStartDate || todayISO()).slice(8, 10)) || 5)
              );
              const parsedTenure = Math.max(0, Math.round(Number(mfTenureMonths) || 0));
              const invested = uRaw > 0 && avg > 0 ? uRaw * avg : existing?.invested || 0;
              const live = existing?.livePrice || avg;
              const mv = uRaw > 0 && live > 0 ? uRaw * live : invested;
              const nextMf: MFItem = {
                id: existing?.id || uid(),
                name: mfName.trim(),
                category: mfCategory.trim() || 'Equity Mutual Fund',
                units: uRaw,
                avgCost: avg,
                livePrice: live,
                invested,
                marketValue: mv,
                pnl: mv - invested,
                pnlPct: invested > 0 ? ((mv - invested) / invested) * 100 : 0,
                notes: mfNotes.trim(),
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
                folioNumber: mfFolio.trim(),
                dueDay: parsedDueDay,
                tenureMonths: parsedTenure > 0 ? parsedTenure : undefined,
                paidBy: mfPaidBy.trim() || ownerDisplayName(state.settings),
                paymentMethod: mfPaymentMethod.trim() || 'Auto-Debit / NACH',
                visibility: mfVisibility,
                mfStatus: mfPlanStatus,
                includeInBudget: mfType === 'SIP' ? mfIncludeInBudget : false,
              };
              const executeSaveMf = async () => {
                setInvestError('');
                setSaving(true);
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
              };
              if (mfDupMatches.length > 0) {
                setPendingDupSave({
                  title: 'Possible Duplicate Mutual Fund',
                  message: `A mutual fund with the same name or AMFI code already exists:\n• ${mfDupMatches.slice(0, 3).join('\n• ')}\n\nSave this mutual fund anyway?`,
                  confirmLabel: editingMfId ? 'Save Update Anyway' : 'Save Duplicate Anyway',
                  run: executeSaveMf,
                });
                return;
              }
              await executeSaveMf();
            }}
            className="grid grid-cols-1 sm:grid-cols-4 gap-3 mb-6 p-3.5 rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/70 dark:bg-[#1A2538]/50"
          >
            <label className="sm:col-span-2 block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Mutual Fund Name *
              </span>
              <input
                required
                value={mfName}
                onChange={(e) => setMfName(e.target.value)}
                placeholder="e.g. Parag Parikh Flexi Cap Direct Growth"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                AMFI Code
              </span>
              <input
                value={mfScheme}
                onChange={(e) => setMfScheme(e.target.value)}
                placeholder="e.g. 122639"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Folio Number
              </span>
              <input
                value={mfFolio}
                onChange={(e) => setMfFolio(e.target.value)}
                placeholder="Optional folio #"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Category
              </span>
              <input
                value={mfCategory}
                onChange={(e) => setMfCategory(e.target.value)}
                placeholder="e.g. Flexi Cap, Nifty 50, Mid Cap"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Plan Type
              </span>
              <select
                value={mfType}
                onChange={(e) => setMfType(e.target.value as 'SIP' | 'Lumpsum' | 'SWP')}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              >
                <option value="SIP">Monthly SIP</option>
                <option value="SWP">Monthly SWP</option>
                <option value="Lumpsum">Lumpsum</option>
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Monthly SIP / SWP (INR)
              </span>
              <input
                type="number"
                step="100"
                min="0"
                value={mfMonthlyAmt}
                onChange={(e) => setMfMonthlyAmt(e.target.value)}
                placeholder="e.g. 5000"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                SIP Due Day (1–31)
              </span>
              <input
                type="number"
                min="1"
                max="31"
                value={mfDueDay}
                onChange={(e) => setMfDueDay(e.target.value)}
                placeholder="5"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                SIP Tenure Months (Optional)
              </span>
              <input
                type="number"
                min="0"
                value={mfTenureMonths}
                onChange={(e) => setMfTenureMonths(e.target.value)}
                placeholder="e.g. 60 (blank = Ongoing)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Start Date
              </span>
              <input
                type="date"
                value={mfStartDate}
                onChange={(e) => setMfStartDate(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Paid By (Person Scope)
              </span>
              <select
                value={mfPaidBy}
                onChange={(e) => setMfPaidBy(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              >
                {payerOptions.map((p) => (
                  <option key={p} value={p}>
                    {p}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Default Mode / Bank
              </span>
              <select
                value={mfPaymentMethod}
                onChange={(e) => setMfPaymentMethod(e.target.value)}
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              >
                {mfMethodOptions.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </label>

            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Current / Initial Units
              </span>
              <input
                type="number"
                step="0.001"
                min="0"
                value={mfUnits}
                onChange={(e) => setMfUnits(e.target.value)}
                placeholder="0 (auto-updates on SIP)"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Avg NAV (INR)
              </span>
              <input
                type="number"
                step="0.01"
                min="0"
                value={mfAvgNav}
                onChange={(e) => setMfAvgNav(e.target.value)}
                placeholder="Optional if 0 units"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Remind Days Before Due
              </span>
              <input
                type="number"
                min="0"
                max="30"
                value={mfRemindDays}
                onChange={(e) => setMfRemindDays(e.target.value)}
                placeholder="3"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
              />
            </label>
            <label className="block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Plan Status &amp; Visibility
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                <select
                  value={mfPlanStatus}
                  onChange={(e) => setMfPlanStatus(e.target.value as 'Active' | 'Paused' | 'Closed')}
                  className="px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  <option value="Active">Active</option>
                  <option value="Paused">Paused</option>
                  <option value="Closed">Closed</option>
                </select>
                <select
                  value={mfVisibility}
                  onChange={(e) => setMfVisibility(e.target.value as RecordVisibility)}
                  className="px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  <option value="Household">Household</option>
                  <option value="Only me">Only me</option>
                </select>
              </div>
            </label>

            <label className="sm:col-span-2 block">
              <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                Notes (Optional)
              </span>
              <input
                value={mfNotes}
                onChange={(e) => setMfNotes(e.target.value)}
                placeholder="Goal, mandate bank, or tax saving note"
                className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
              />
            </label>

            {mfType === 'SIP' && (
              <div className="sm:col-span-4 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={mfIncludeInBudget}
                    onChange={(e) => setMfIncludeInBudget(e.target.checked)}
                    className="rounded border-[#C8BFAF] text-[#2F6647] focus:ring-[#2F6647]"
                  />
                  <span>Include monthly SIP in Monthly Budget</span>
                </label>
                <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  {mfIncludeInBudget
                    ? `Updates Mutual Fund SIP budget for ${mfPaidBy || 'selected person'} on save.`
                    : 'Excluded from Monthly Budget & Due Commitments.'}
                </span>
              </div>
            )}

            <div className="sm:col-span-4">
              <DuplicateWarningBanner
                matches={mfDupMatches}
                title="Possible Duplicate Mutual Fund"
                subtitle="A fund with a matching name or AMFI code is already tracked:"
              />
            </div>

            <div className="sm:col-span-2 flex items-end gap-2">
              <button
                type="submit"
                disabled={saving}
                className="flex-1 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
              >
                {editingMfId ? 'Save Mutual Fund Updates' : 'Add Mutual Fund'}
              </button>
              <button
                type="button"
                onClick={resetMfForm}
                className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold"
              >
                Cancel
              </button>
            </div>
          </form>
            </>
          )}

          {state.mfPortfolio.length === 0 ? (
            <EmptyState
              title="No mutual funds added yet"
              description="Click Add Mutual Fund at the top right to track a monthly SIP, SWP, or Lumpsum plan."
            />
          ) : (
            <div className="space-y-4">
              {state.mfPortfolio.map((m) => {
                const contribs = parseContributions(m.contributions);
                const val = mfValuation(m, state.transactions);
                const sched = mfSchedule(m, state.transactions);
                const matchingTxs = mfMatchingTransactions(m, state.transactions);
                const isRecording = recordingMfId === m.id;
                const isTallyOpen = expandedTallyMfId === m.id;
                const isTxOpen = expandedTxMfIds.includes(m.id) || editingMfTx?.mfId === m.id;

                const tallyByPerson = new Map<string, { amount: number; count: number }>();
                const tallyBySource = new Map<string, { amount: number; count: number }>();
                const tallyByMethod = new Map<string, { amount: number; count: number }>();
                const tallyByMonth = new Map<string, { amount: number; count: number }>();

                for (const tx of matchingTxs) {
                  const meta = parsePaymentMetaNote(tx, state.settings);
                  const amt = Number(tx.amount) || 0;
                  const prevP = tallyByPerson.get(meta.paidBy) || { amount: 0, count: 0 };
                  tallyByPerson.set(meta.paidBy, { amount: prevP.amount + amt, count: prevP.count + 1 });

                  const srcKey = meta.fromWhom && meta.fromWhom !== '—' ? meta.fromWhom : 'Primary / Unspecified';
                  const prevS = tallyBySource.get(srcKey) || { amount: 0, count: 0 };
                  tallyBySource.set(srcKey, { amount: prevS.amount + amt, count: prevS.count + 1 });

                  const viaKey = meta.via || tx.paymentMethod || 'UPI';
                  const prevM = tallyByMethod.get(viaKey) || { amount: 0, count: 0 };
                  tallyByMethod.set(viaKey, { amount: prevM.amount + amt, count: prevM.count + 1 });

                  const mk = monthKey(tx.mfInstallmentDate || tx.date);
                  if (mk) {
                    const prevMo = tallyByMonth.get(mk) || { amount: 0, count: 0 };
                    tallyByMonth.set(mk, { amount: prevMo.amount + amt, count: prevMo.count + 1 });
                  }
                }

                const sortedTxsDesc = [...matchingTxs].reverse();
                const assignedPayer = m.paidBy?.trim() || ownerDisplayName(state.settings);
                const dueStatusText =
                  m.mfStatus === 'Closed'
                    ? 'Closed'
                    : m.mfStatus === 'Paused'
                      ? 'Paused'
                      : m.investmentType === 'Lumpsum'
                        ? 'Lumpsum holding'
                        : sched.paidThisMonth
                          ? `Paid this month · Next ${fmtDateHuman(localDateISO(sched.nextDue))}`
                          : sched.dueInDays < 0
                            ? `Overdue ${Math.abs(sched.dueInDays)}d (${fmtDateHuman(localDateISO(sched.nextDue))})`
                            : sched.dueInDays === 0
                              ? `SIP due today (${fmtDateHuman(localDateISO(sched.nextDue))})`
                              : `Next SIP ${fmtDateHuman(localDateISO(sched.nextDue))} (In ${sched.dueInDays}d)`;

                return (
                  <div
                    key={m.id}
                    ref={(el) => {
                      mfCardRefs.current[m.id] = el;
                    }}
                    tabIndex={-1}
                    className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-4 space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6647]/40"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {m.name}
                          {m.mfStatus && m.mfStatus !== 'Active' && (
                            <span className="ml-2 text-xs font-mono-num text-[#B87914] dark:text-[#E7A83B]">
                              [{m.mfStatus}]
                            </span>
                          )}
                          {m.visibility === 'Only me' && (
                            <span className="ml-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">[Only me]</span>
                          )}
                        </h3>
                        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                          {m.category || 'Mutual Fund'}
                          {m.folioNumber ? ` · Folio ${m.folioNumber}` : ''}
                          {m.schemeCode ? ` · AMFI ${m.schemeCode}` : ''}
                          {` · ${m.investmentType}`}
                          {` · Paid by ${assignedPayer}`}
                          {m.paymentMethod ? ` · Via ${m.paymentMethod}` : ''}
                          {' · '}
                          <span
                            className={
                              sched.paidThisMonth || m.mfStatus === 'Closed'
                                ? 'text-[#2F6647] dark:text-[#57B67D] font-semibold'
                                : sched.dueInDays <= 0 && m.investmentType !== 'Lumpsum'
                                  ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                                  : 'text-[#B87914] dark:text-[#E7A83B] font-semibold'
                            }
                          >
                            {dueStatusText}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {onRecordMFPayment && m.mfStatus !== 'Closed' && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setInvestError('');
                              setEditingMfTx(null);
                              setRecordingMfId((curr) => (curr === m.id ? '' : m.id));
                            }}
                            className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] disabled:opacity-60"
                          >
                            {isRecording
                              ? 'Close Payment Form'
                              : sched.monthlySip > 0
                                ? `Record SIP (${formatINRShort(sched.monthlySip)})`
                                : 'Record MF Payment'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => setContribTarget({ kind: 'mf', id: m.id, label: m.name })}
                          className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]"
                        >
                          + Lumpsum
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setActualTargetId(m.id === actualTargetId ? '' : m.id);
                            setActualUnitsInput(String(Number((val.units ?? m.units).toFixed(4))));
                            setActualInvestedInput(String(Math.round(val.invested)));
                          }}
                          className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]"
                        >
                          Set Actual
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMfForm(true);
                            setEditingMfId(m.id);
                            setMfName(m.name);
                            setMfScheme(m.schemeCode);
                            setMfCategory(m.category);
                            setMfFolio(m.folioNumber || '');
                            setMfType(m.investmentType);
                            setMfMonthlyAmt(String(m.monthlyAmount || 0));
                            setMfDueDay(String(m.dueDay || sched.dueDay));
                            setMfTenureMonths(m.tenureMonths ? String(m.tenureMonths) : '');
                            setMfStartDate(m.startDate || todayISO());
                            setMfRemindDays(String(m.remindDaysBefore ?? 3));
                            setMfPaidBy(m.paidBy || payerOptions[0] || ownerDisplayName(state.settings));
                            setMfPaymentMethod(m.paymentMethod || state.settings.banks[0] || 'Auto-Debit / NACH');
                            setMfVisibility(m.visibility || 'Household');
                            setMfPlanStatus(m.mfStatus || 'Active');
                            setMfUnits(String(m.units));
                            setMfAvgNav(String(m.avgCost));
                            setMfNotes(m.notes || '');
                            setMfIncludeInBudget(m.includeInBudget !== false);
                          }}
                          className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                          aria-label={`Edit ${m.name}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirm({ kind: 'mf', id: m.id, label: m.name })}
                          className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                          aria-label={`Delete ${m.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {mfCardNotice?.mfId === m.id && (
                      <div
                        role="status"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#2F6647]/30 bg-[#E9F3ED] dark:bg-[#142A21] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{mfCardNotice.text}</span>
                      </div>
                    )}

                    {isRecording && onRecordMFPayment && (
                      <div className="my-2">
                        <MFSipPaymentForm
                          mf={m}
                          schedule={sched}
                          settings={state.settings}
                          existingTransactions={state.transactions}
                          userEmail={userEmail}
                          userRole={userRole}
                          onSubmit={async (details) => {
                            setInvestError('');
                            const prevTop = captureMfCardTop(m.id);
                            await onRecordMFPayment(m, details);
                            setRecordingMfId('');
                            setExpandedTallyMfId(m.id);
                            showMfCardNotice(
                              m.id,
                              `Recorded ${details.category} (${formatINR(details.amount)}) on ${fmtDateHuman(details.date)}`
                            );
                            restoreMfCardViewport(m.id, prevTop);
                          }}
                          onCancel={() => {
                            const prevTop = captureMfCardTop(m.id);
                            setRecordingMfId('');
                            restoreMfCardViewport(m.id, prevTop);
                          }}
                        />
                      </div>
                    )}

                    {/* Loan-like 8-Metric MF Schedule & Valuation Summary */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Monthly {m.investmentType === 'SWP' ? 'SWP' : 'SIP'} (Day {sched.dueDay})
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {sched.monthlySip > 0 ? formatINR(sched.monthlySip) : m.investmentType}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          {sched.tenureMonths > 0 ? `Planned Target (${sched.tenureMonths}m)` : 'Plan Tenure'}
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {sched.plannedTotal > 0 ? formatINR(sched.plannedTotal) : 'Ongoing SIP'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          SIPs Paid ({sched.installmentsPaidCount})
                        </span>
                        <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                          {formatINR(sched.totalPaid)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          {sched.plannedTotal > 0 ? 'Plan Remaining' : 'This Month Status'}
                        </span>
                        <span
                          className={`font-mono-num font-semibold whitespace-nowrap ${
                            sched.plannedTotal > 0
                              ? 'text-[#B87914] dark:text-[#E7A83B]'
                              : sched.paidThisMonth
                                ? 'text-[#2F6647] dark:text-[#57B67D]'
                                : 'text-[#B83B3B] dark:text-[#EA7373]'
                          }`}
                        >
                          {sched.plannedTotal > 0
                            ? formatINR(sched.remainingTarget)
                            : sched.paidThisMonth
                              ? `Paid ${formatINR(sched.paidThisMonthAmount)}`
                              : sched.monthlySip > 0
                                ? `Due ${formatINR(sched.monthlySip)}`
                                : '—'}
                        </span>
                      </div>

                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">Units Held</span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {(val.units ?? m.units).toFixed(3)} u · Avg {formatNAV(val.avgCost ?? m.avgCost)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">Folio Invested</span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(val.invested)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Current Value (NAV {formatNAV(val.livePrice)})
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(val.marketValue)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">Total P&amp;L</span>
                        <span
                          className={`font-mono-num font-semibold whitespace-nowrap ${
                            val.pnl >= 0
                              ? 'text-[#2F6647] dark:text-[#57B67D]'
                              : 'text-[#B83B3B] dark:text-[#EA7373]'
                          }`}
                        >
                          {val.pnl >= 0 ? '+' : ''}
                          {formatINR(val.pnl)} ({val.pnlPct.toFixed(1)}%)
                        </span>
                      </div>
                    </div>

                    {m.investmentType !== 'Lumpsum' && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          <span>
                            {sched.plannedTotal > 0
                              ? `SIP Plan Progress (${sched.installmentsPaidCount}/${sched.tenureMonths} installments tallied)`
                              : `Monthly SIP Tracker (${sched.installmentsPaidCount} payment${sched.installmentsPaidCount === 1 ? '' : 's'} tallied)`}
                          </span>
                          <span className="font-mono-num">{sched.progressPct.toFixed(1)}%</span>
                        </div>
                        <ProgressTrack pct={sched.progressPct} tone="green" />
                      </div>
                    )}

                    {actualTargetId === m.id && (
                      <div className="p-2.5 rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A] flex flex-wrap items-center gap-2 text-xs">
                        <span className="font-semibold">Actual Folio Override:</span>
                        <input
                          type="number"
                          step="0.001"
                          value={actualUnitsInput}
                          onChange={(e) => setActualUnitsInput(e.target.value)}
                          placeholder="Actual Units"
                          className="w-28 px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num"
                        />
                        <input
                          type="number"
                          step="1"
                          value={actualInvestedInput}
                          onChange={(e) => setActualInvestedInput(e.target.value)}
                          placeholder="Actual Invested"
                          className="w-32 px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num"
                        />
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
                                  const mv = u * (row.livePrice || inv / u);
                                  return {
                                    ...row,
                                    units: u,
                                    invested: inv,
                                    avgCost: inv / u,
                                    marketValue: mv,
                                    pnl: mv - inv,
                                    pnlPct: ((mv - inv) / inv) * 100,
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

                    {/* Mutual Fund Transactions Dropdown & Tally Breakdown (mirrors LoansView) */}
                    <div className="pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleMfTxDropdown(m.id)}
                          aria-expanded={isTxOpen}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:text-[#2F6647] dark:hover:text-[#57B67D] cursor-pointer"
                        >
                          <span>Mutual Fund Transactions ({matchingTxs.length})</span>
                          {matchingTxs.length > 0 && (
                            <span className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                              · {formatINR(sched.totalPaid)}
                            </span>
                          )}
                          <span className="p-0.5 rounded bg-[#EFE9DC]/70 dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]">
                            {isTxOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </span>
                        </button>
                        {matchingTxs.length > 0 && (
                          <button
                            type="button"
                            onClick={() => setExpandedTallyMfId((curr) => (curr === m.id ? '' : m.id))}
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline cursor-pointer"
                          >
                            <span>{isTallyOpen ? 'Hide Tally Breakdown' : 'Tally Breakdown'}</span>
                            {isTallyOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        )}
                      </div>

                      {isTallyOpen && matchingTxs.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Person (By Whom)
                            </span>
                            {Array.from(tallyByPerson.entries()).map(([person, info]) => (
                              <div key={person} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {person} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                                  {formatINR(info.amount)}
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Source (From Whom)
                            </span>
                            {Array.from(tallyBySource.entries()).map(([source, info]) => (
                              <div key={source} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {source} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Mode (By Which)
                            </span>
                            {Array.from(tallyByMethod.entries()).map(([method, info]) => (
                              <div key={method} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {method} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Month / Year
                            </span>
                            {Array.from(tallyByMonth.entries())
                              .sort((a, b) => b[0].localeCompare(a[0]))
                              .map(([mk, info]) => (
                                <div key={mk} className="flex justify-between gap-2 py-0.5">
                                  <span>
                                    {monthLabel(mk)} ({info.count})
                                  </span>
                                  <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}

                      {isTxOpen && (
                        <div className="space-y-3">
                          {editingMfTx?.mfId === m.id && onUpdateMFTransaction && (
                            <MFSipPaymentForm
                              key={editingMfTx.tx.id}
                              mf={m}
                              schedule={sched}
                              settings={state.settings}
                              existingTransactions={state.transactions}
                              userEmail={userEmail}
                              userRole={userRole}
                              compact
                              initialTransaction={editingMfTx.tx}
                              onSubmit={async (details) => {
                                setInvestError('');
                                const prevTop = captureMfCardTop(m.id);
                                await onUpdateMFTransaction(editingMfTx.tx, m, details);
                                setEditingMfTx(null);
                                showMfCardNotice(
                                  m.id,
                                  `Updated ${details.category} (${formatINR(details.amount)})`
                                );
                                restoreMfCardViewport(m.id, prevTop);
                              }}
                              onCancel={() => {
                                const prevTop = captureMfCardTop(m.id);
                                setEditingMfTx(null);
                                restoreMfCardViewport(m.id, prevTop);
                              }}
                            />
                          )}

                          {matchingTxs.length === 0 ? (
                            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                              No SIP or payment transactions recorded for this mutual fund yet.
                            </p>
                          ) : (
                            <div className="overflow-x-auto rounded-lg border border-[#E4DDD0] dark:border-[#27354A]">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-[#FAF8F3] dark:bg-[#1A2538] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                  <tr>
                                    <th className="px-2.5 py-1.5 font-semibold">Date Paid</th>
                                    <th className="px-2.5 py-1.5 font-semibold">Type</th>
                                    <th className="px-2.5 py-1.5 font-semibold">By Whom</th>
                                    <th className="px-2.5 py-1.5 font-semibold">From Whom</th>
                                    <th className="px-2.5 py-1.5 font-semibold">By Which</th>
                                    <th className="px-2.5 py-1.5 font-semibold">Notes</th>
                                    <th className="px-2.5 py-1.5 font-semibold text-right">Amount</th>
                                    <th className="px-2.5 py-1.5 font-semibold text-right">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                                  {sortedTxsDesc.map((tx) => {
                                    const meta = parsePaymentMetaNote(tx, state.settings);
                                    const isRowEditing = editingMfTx?.tx.id === tx.id;
                                    const cleanNote = meta.cleanNotes.replace(/\[MF:\s*[^\]]+\]/gi, '').trim();
                                    return (
                                      <tr
                                        key={tx.id}
                                        className={
                                          isRowEditing ? 'bg-[#E9F3ED]/60 dark:bg-[#142A21]/60' : undefined
                                        }
                                      >
                                        <td className="px-2.5 py-1.5 font-mono-num whitespace-nowrap text-[#192231] dark:text-[#EEF2F7]">
                                          {fmtDateHuman(tx.mfInstallmentDate || tx.date)}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-[#192231] dark:text-[#EEF2F7]">{tx.category}</td>
                                        <td className="px-2.5 py-1.5 text-[#192231] dark:text-[#EEF2F7]">{meta.paidBy}</td>
                                        <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">{meta.fromWhom}</td>
                                        <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">{meta.via}</td>
                                        <td
                                          className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6] max-w-[180px] truncate"
                                          title={cleanNote || ''}
                                        >
                                          {cleanNote || '—'}
                                        </td>
                                        <td className="px-2.5 py-1.5 font-mono-num font-semibold text-right text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                                          {formatINR(tx.amount)}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                                          <div className="inline-flex items-center justify-end gap-1">
                                            {onUpdateMFTransaction && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setInvestError('');
                                                  setRecordingMfId('');
                                                  setEditingMfTx((curr) =>
                                                    curr?.tx.id === tx.id ? null : { mfId: m.id, tx }
                                                  );
                                                }}
                                                aria-label={`Edit ${tx.category} payment on ${fmtDateHuman(tx.mfInstallmentDate || tx.date)}`}
                                                title="Edit transaction"
                                                className={`p-1 rounded-md transition-colors ${
                                                  isRowEditing
                                                    ? 'bg-[#2F6647] text-white'
                                                    : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]'
                                                }`}
                                              >
                                                <Edit3 className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                            {onDeleteMFTransaction && (
                                              <button
                                                type="button"
                                                onClick={() => setDeleteMfTxTarget({ mf: m, tx })}
                                                aria-label={`Delete ${tx.category} payment on ${fmtDateHuman(tx.mfInstallmentDate || tx.date)}`}
                                                title="Delete transaction"
                                                className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] transition-colors"
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    {contribs.length > 0 && (
                      <div className="pl-3 border-l-2 border-[#E4DDD0] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6] space-y-0.5">
                        {contribs.map((c) => (
                          <div key={c.id} className="font-mono-num">
                            +{formatINR(c.amount)} on {c.date}
                            {c.units ? ` (${c.units} u)` : ''}
                            {c.note ? ` · ${c.note}` : ''}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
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
                paidBy: etfPaidBy.trim() || ownerDisplayName(state.settings),
                includeInBudget: etfType === 'SIP' ? etfIncludeInBudget : false,
              };
              const executeSaveEtf = async () => {
                setInvestError('');
                setSaving(true);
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
              };
              if (etfDupMatches.length > 0) {
                setPendingDupSave({
                  title: 'Possible Duplicate ETF Holding',
                  message: `An ETF with a matching symbol or name already exists:\n• ${etfDupMatches.slice(0, 3).join('\n• ')}\n\nSave this ETF holding anyway?`,
                  confirmLabel: editingEtfId ? 'Save Update Anyway' : 'Save Duplicate Anyway',
                  run: executeSaveEtf,
                });
                return;
              }
              await executeSaveEtf();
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
            <select
              value={etfPaidBy}
              onChange={(e) => setEtfPaidBy(e.target.value)}
              className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
            >
              {payerOptions.map((p) => (
                <option key={p} value={p}>
                  Paid by: {p}
                </option>
              ))}
            </select>
            {etfType === 'SIP' && (
              <div className="sm:col-span-3 flex items-center gap-2 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={etfIncludeInBudget}
                    onChange={(e) => setEtfIncludeInBudget(e.target.checked)}
                    className="rounded border-[#C8BFAF] text-[#2F6647] focus:ring-[#2F6647]"
                  />
                  <span>Include monthly ETF SIP in Monthly Budget</span>
                </label>
              </div>
            )}
            <div className="sm:col-span-4">
              <DuplicateWarningBanner
                matches={etfDupMatches}
                title="Possible Duplicate ETF"
                subtitle="An ETF with this symbol or name already exists in your portfolio:"
              />
            </div>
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
                          setEtfPaidBy(e.paidBy || payerOptions[0] || ownerDisplayName(state.settings));
                          setEtfIncludeInBudget(e.includeInBudget !== false);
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

      {tab === 'chit' && (
        <Panel className="space-y-5">
          <ChitFundsBreakdownChart
            chitFunds={chitFunds}
            transactions={state.transactions}
            totalChitValue={chitTotal}
            totalChitInvested={chitInvested}
          />
          <SectionHeading
            title="Chit Funds"
            subtitle="Track monthly chit installments, auction dividends, payouts & due reminders"
            action={
              onUpdateChits ? (
                <button
                  type="button"
                  onClick={() => {
                    if (showChitForm || editingChitId) {
                      resetChitForm();
                    } else {
                      setInvestError('');
                      setEditingChitId('');
                      setChitName('');
                      setChitOrganizer('');
                      setChitValue('');
                      setChitMonthlyAmt('');
                      setChitTenureMonths('20');
                      setChitDueDay('5');
                      setChitStartDate(todayISO());
                      setChitRemindDays('3');
                      setChitPaidBy(payerOptions[0] || ownerDisplayName(state.settings));
                      setChitPaymentMethod(state.settings.banks[0] || 'UPI');
                      setChitVisibility('Household');
                      setChitStatus('Active');
                      setChitPrizedAmount('');
                      setChitPrizedDate('');
                      setChitNotes('');
                      setChitIncludeInBudget(true);
                      setShowChitForm(true);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap"
                >
                  {showChitForm || editingChitId ? 'Close Form' : '+ Add Chit Fund'}
                </button>
              ) : undefined
            }
          />

          {(showChitForm || editingChitId) && onUpdateChits && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!chitName.trim()) return;
                const monthlyAmt = Math.max(0, Number(chitMonthlyAmt) || 0);
                const tenure = Math.max(0, Math.round(Number(chitTenureMonths) || 0));
                const totalVal = Math.max(0, Number(chitValue) || 0) || monthlyAmt * tenure;
                if (monthlyAmt <= 0 && totalVal <= 0) {
                  setInvestError('Enter a valid Monthly Installment or Total Chit Value.');
                  return;
                }
                const existing = editingChitId
                  ? chitFunds.find((x) => x.id === editingChitId)
                  : undefined;
                const dueDayNum = Math.min(31, Math.max(1, Number(chitDueDay) || 5));
                const startIso = chitStartDate || todayISO();
                const entry: ChitFundItem = {
                  id: existing?.id || uid(),
                  name: chitName.trim(),
                  organizer: chitOrganizer.trim() || 'Private / Local Chit',
                  chitValue: totalVal,
                  monthlyAmount: monthlyAmt,
                  tenureMonths: tenure,
                  dueDay: dueDayNum,
                  startMonth: startIso.slice(0, 7),
                  startDate: startIso,
                  remindDaysBefore: Math.max(0, Number(chitRemindDays) || 0),
                  paidBy: chitPaidBy || ownerDisplayName(state.settings),
                  paymentMethod: chitPaymentMethod || state.settings.banks[0] || 'UPI',
                  visibility: userRole === 'owner' ? chitVisibility : 'Household',
                  chitStatus,
                  prizedAmount: Math.max(0, Number(chitPrizedAmount) || 0) || undefined,
                  prizedDate: chitPrizedDate || undefined,
                  prizedMonth: chitPrizedDate ? chitPrizedDate.slice(0, 7) : undefined,
                  notes: chitNotes.trim(),
                  includeInBudget: chitIncludeInBudget,
                  updatedAt: todayISO(),
                };
                const executeSaveChit = async () => {
                  setInvestError('');
                  setSaving(true);
                  try {
                    if (editingChitId) {
                      await onUpdateChits(chitFunds.map((x) => (x.id === editingChitId ? entry : x)));
                    } else {
                      await onUpdateChits([entry, ...chitFunds]);
                    }
                    resetChitForm();
                  } catch (err) {
                    setInvestError(
                      err instanceof Error ? err.message : 'Failed to save Chit Fund to Google Sheets.'
                    );
                  } finally {
                    setSaving(false);
                  }
                };
                if (chitDupMatches.length > 0) {
                  setPendingDupSave({
                    title: 'Possible Duplicate Chit Fund',
                    message: `A chit fund with a matching name already exists:\n• ${chitDupMatches.slice(0, 3).join('\n• ')}\n\nSave this chit fund anyway?`,
                    confirmLabel: editingChitId ? 'Save Update Anyway' : 'Save Duplicate Anyway',
                    run: executeSaveChit,
                  });
                  return;
                }
                await executeSaveChit();
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 mb-5 p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]"
            >
              <label className="sm:col-span-2 block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Chit Group Name
                </span>
                <input
                  required
                  value={chitName}
                  onChange={(e) => setChitName(e.target.value)}
                  placeholder="e.g. Margadarsi ₹5L Chit (Group A)"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Organizer / Foreman
                </span>
                <input
                  value={chitOrganizer}
                  onChange={(e) => setChitOrganizer(e.target.value)}
                  placeholder="e.g. Margadarsi / Friends"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Total Chit Value (INR)
                </span>
                <input
                  type="number"
                  step="100"
                  min="0"
                  value={chitValue}
                  onChange={(e) => setChitValue(e.target.value)}
                  placeholder="e.g. 500000"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Monthly Installment (INR)
                </span>
                <input
                  required
                  type="number"
                  step="100"
                  min="1"
                  value={chitMonthlyAmt}
                  onChange={(e) => setChitMonthlyAmt(e.target.value)}
                  placeholder="e.g. 25000"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Tenure (Months)
                </span>
                <input
                  type="number"
                  min="1"
                  max="120"
                  value={chitTenureMonths}
                  onChange={(e) => setChitTenureMonths(e.target.value)}
                  placeholder="20"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Monthly Due Day (1–31)
                </span>
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={chitDueDay}
                  onChange={(e) => setChitDueDay(e.target.value)}
                  placeholder="5"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Start Date
                </span>
                <input
                  type="date"
                  value={chitStartDate}
                  onChange={(e) => setChitStartDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Paid By (Person Scope)
                </span>
                <select
                  value={chitPaidBy}
                  onChange={(e) => setChitPaidBy(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {payerOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Default Mode / Bank
                </span>
                <select
                  value={chitPaymentMethod}
                  onChange={(e) => setChitPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {mfMethodOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Remind Days Before Due
                </span>
                <input
                  type="number"
                  min="0"
                  max="30"
                  value={chitRemindDays}
                  onChange={(e) => setChitRemindDays(e.target.value)}
                  placeholder="3"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Status &amp; Visibility
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={chitStatus}
                    onChange={(e) =>
                      setChitStatus(e.target.value as 'Active' | 'Prized' | 'Paused' | 'Closed')
                    }
                    className="px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                  >
                    <option value="Active">Active</option>
                    <option value="Prized">Prized</option>
                    <option value="Paused">Paused</option>
                    <option value="Closed">Closed</option>
                  </select>
                  <select
                    value={chitVisibility}
                    onChange={(e) => setChitVisibility(e.target.value as RecordVisibility)}
                    className="px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                  >
                    <option value="Household">Household</option>
                    <option value="Only me">Only me</option>
                  </select>
                </div>
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Prized / Bid Payout (Optional)
                </span>
                <input
                  type="number"
                  step="100"
                  min="0"
                  value={chitPrizedAmount}
                  onChange={(e) => setChitPrizedAmount(e.target.value)}
                  placeholder="0 if not prized"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Prized Date (Optional)
                </span>
                <input
                  type="date"
                  value={chitPrizedDate}
                  onChange={(e) => setChitPrizedDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="sm:col-span-2 block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Notes (Optional)
                </span>
                <input
                  value={chitNotes}
                  onChange={(e) => setChitNotes(e.target.value)}
                  placeholder="Group number, surety, auction strategy, or bank account"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
              </label>

              <div className="sm:col-span-4 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={chitIncludeInBudget}
                    onChange={(e) => setChitIncludeInBudget(e.target.checked)}
                    className="rounded border-[#C8BFAF] text-[#2F6647] focus:ring-[#2F6647]"
                  />
                  <span>Include monthly installment in Monthly Budget</span>
                </label>
                <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                  {chitIncludeInBudget
                    ? `Updates Chit Fund budget for ${chitPaidBy || 'selected person'} on save.`
                    : 'Excluded from Monthly Budget & Due Commitments.'}
                </span>
              </div>

              <div className="sm:col-span-4">
                <DuplicateWarningBanner
                  matches={chitDupMatches}
                  title="Possible Duplicate Chit Fund"
                  subtitle="A chit fund with this group name already exists:"
                />
              </div>

              <div className="sm:col-span-4 flex items-end gap-2 pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  {editingChitId ? 'Save Chit Updates' : 'Add Chit Fund'}
                </button>
                <button
                  type="button"
                  onClick={resetChitForm}
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {chitFunds.length === 0 ? (
            <EmptyState
              title="No chit funds added yet"
              description="Click Add Chit Fund at the top right to track monthly installments, dividends & Daily Assist reminders."
            />
          ) : (
            <div className="space-y-4">
              {chitFunds.map((c) => {
                const sched = chitSchedule(c, state.transactions);
                const val = chitValuation(c, state.transactions);
                const matchingTxs = chitMatchingTransactions(c, state.transactions);
                const isRecordingThis = recordingChit?.chitId === c.id;
                const isTallyOpen = expandedTallyChitId === c.id;
                const isTxOpen = expandedTxChitIds.includes(c.id) || editingChitTx?.chitId === c.id;

                const tallyByPerson = new Map<string, { amount: number; count: number }>();
                const tallyBySource = new Map<string, { amount: number; count: number }>();
                const tallyByMethod = new Map<string, { amount: number; count: number }>();
                const tallyByMonth = new Map<string, { amount: number; count: number }>();

                for (const tx of matchingTxs) {
                  const meta = parsePaymentMetaNote(tx, state.settings);
                  const amt = Number(tx.amount) || 0;
                  const prevP = tallyByPerson.get(meta.paidBy) || { amount: 0, count: 0 };
                  tallyByPerson.set(meta.paidBy, { amount: prevP.amount + amt, count: prevP.count + 1 });

                  const srcKey = meta.fromWhom && meta.fromWhom !== '—' ? meta.fromWhom : 'Primary / Unspecified';
                  const prevS = tallyBySource.get(srcKey) || { amount: 0, count: 0 };
                  tallyBySource.set(srcKey, { amount: prevS.amount + amt, count: prevS.count + 1 });

                  const viaKey = meta.via || tx.paymentMethod || 'UPI';
                  const prevM = tallyByMethod.get(viaKey) || { amount: 0, count: 0 };
                  tallyByMethod.set(viaKey, { amount: prevM.amount + amt, count: prevM.count + 1 });

                  const mk = monthKey(tx.chitInstallmentDate || tx.date);
                  if (mk) {
                    const prevMo = tallyByMonth.get(mk) || { amount: 0, count: 0 };
                    tallyByMonth.set(mk, { amount: prevMo.amount + amt, count: prevMo.count + 1 });
                  }
                }

                const sortedTxsDesc = [...matchingTxs].reverse();
                const assignedPayer = c.paidBy?.trim() || ownerDisplayName(state.settings);
                const dueStatusText =
                  c.chitStatus === 'Closed'
                    ? 'Closed'
                    : c.chitStatus === 'Paused'
                      ? 'Paused'
                      : sched.paidThisMonth
                        ? `Paid this month · Next ${fmtDateHuman(localDateISO(sched.nextDue))}`
                        : sched.dueInDays < 0
                          ? `Overdue ${Math.abs(sched.dueInDays)}d (${fmtDateHuman(localDateISO(sched.nextDue))})`
                          : sched.dueInDays === 0
                            ? `Chit due today (${fmtDateHuman(localDateISO(sched.nextDue))})`
                            : `Next due ${fmtDateHuman(localDateISO(sched.nextDue))} (In ${sched.dueInDays}d)`;

                return (
                  <div
                    key={c.id}
                    ref={(el) => {
                      chitCardRefs.current[c.id] = el;
                    }}
                    tabIndex={-1}
                    className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-4 space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6647]/40"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {c.name}
                          {c.chitStatus && c.chitStatus !== 'Active' && (
                            <span className="ml-2 text-xs font-mono-num text-[#B87914] dark:text-[#E7A83B]">
                              [{c.chitStatus}]
                            </span>
                          )}
                          {c.visibility === 'Only me' && (
                            <span className="ml-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">[Only me]</span>
                          )}
                        </h3>
                        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                          {c.organizer || 'Chit Fund'}
                          {sched.chitValue > 0 ? ` · Pool ${formatINRShort(sched.chitValue)}` : ''}
                          {sched.tenureMonths > 0 ? ` · ${sched.tenureMonths}m` : ''}
                          {` · Paid by ${assignedPayer}`}
                          {c.paymentMethod ? ` · Via ${c.paymentMethod}` : ''}
                          {Number(c.remindDaysBefore) > 0 ? ` · Remind ${c.remindDaysBefore}d before` : ''}
                          {' · '}
                          <span
                            className={
                              sched.paidThisMonth || c.chitStatus === 'Closed'
                                ? 'text-[#2F6647] dark:text-[#57B67D] font-semibold'
                                : sched.dueInDays <= 0
                                  ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                                  : 'text-[#B87914] dark:text-[#E7A83B] font-semibold'
                            }
                          >
                            {dueStatusText}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {onRecordChitPayment && c.chitStatus !== 'Closed' && (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setInvestError('');
                                setEditingChitTx(null);
                                setRecordingChit((curr) =>
                                  curr?.chitId === c.id && curr.mode === 'installment'
                                    ? null
                                    : { chitId: c.id, mode: 'installment' }
                                );
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] disabled:opacity-60 whitespace-nowrap"
                            >
                              {isRecordingThis && recordingChit?.mode === 'installment'
                                ? 'Close Form'
                                : sched.monthlyContribution > 0
                                  ? `Record Installment (${formatINRShort(sched.monthlyContribution)})`
                                  : 'Record Installment'}
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setInvestError('');
                                setEditingChitTx(null);
                                setRecordingChit((curr) =>
                                  curr?.chitId === c.id && curr.mode === 'payout'
                                    ? null
                                    : { chitId: c.id, mode: 'payout' }
                                );
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538] whitespace-nowrap"
                            >
                              {isRecordingThis && recordingChit?.mode === 'payout' ? 'Close' : '+ Payout'}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setShowChitForm(true);
                            setEditingChitId(c.id);
                            setChitName(c.name);
                            setChitOrganizer(c.organizer || '');
                            setChitValue(c.chitValue ? String(c.chitValue) : '');
                            setChitMonthlyAmt(c.monthlyAmount ? String(c.monthlyAmount) : '');
                            setChitTenureMonths(c.tenureMonths ? String(c.tenureMonths) : '');
                            setChitDueDay(String(c.dueDay || sched.dueDay));
                            setChitStartDate(c.startDate || todayISO());
                            setChitRemindDays(String(c.remindDaysBefore ?? 3));
                            setChitPaidBy(c.paidBy || payerOptions[0] || ownerDisplayName(state.settings));
                            setChitPaymentMethod(c.paymentMethod || state.settings.banks[0] || 'UPI');
                            setChitVisibility(c.visibility || 'Household');
                            setChitStatus(c.chitStatus || 'Active');
                            setChitPrizedAmount(c.prizedAmount ? String(c.prizedAmount) : '');
                            setChitPrizedDate(c.prizedDate || '');
                            setChitNotes(c.notes || '');
                            setChitIncludeInBudget(c.includeInBudget !== false);
                          }}
                          className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                          aria-label={`Edit ${c.name}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirm({ kind: 'chit', id: c.id, label: c.name })}
                          className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                          aria-label={`Delete ${c.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {chitCardNotice?.chitId === c.id && (
                      <div
                        role="status"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#2F6647]/30 bg-[#E9F3ED] dark:bg-[#142A21] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{chitCardNotice.text}</span>
                      </div>
                    )}

                    {isRecordingThis && onRecordChitPayment && (
                      <div className="my-2">
                        <ChitPaymentForm
                          key={`${c.id}-${recordingChit.mode}`}
                          chit={c}
                          schedule={sched}
                          settings={state.settings}
                          existingTransactions={state.transactions}
                          userEmail={userEmail}
                          userRole={userRole}
                          defaultCategory={
                            recordingChit.mode === 'payout' ? 'Chit Fund Payout' : 'Chit Fund'
                          }
                          onSubmit={async (details) => {
                            setInvestError('');
                            const prevTop = captureChitCardTop(c.id);
                            await onRecordChitPayment(c, details);
                            setRecordingChit(null);
                            setExpandedTallyChitId(c.id);
                            showChitCardNotice(
                              c.id,
                              `Recorded ${details.category} (${formatINR(details.amount)}) on ${fmtDateHuman(details.date)}`
                            );
                            restoreChitCardViewport(c.id, prevTop);
                          }}
                          onCancel={() => {
                            const prevTop = captureChitCardTop(c.id);
                            setRecordingChit(null);
                            restoreChitCardViewport(c.id, prevTop);
                          }}
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Monthly Installment (Day {sched.dueDay})
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(sched.monthlyContribution)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Chit Pool Value{sched.tenureMonths > 0 ? ` (${sched.tenureMonths}m)` : ''}
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(sched.chitValue)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Installments Paid ({sched.installmentsPaidCount}
                          {sched.tenureMonths > 0 ? `/${sched.tenureMonths}` : ''})
                        </span>
                        <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                          {formatINR(sched.totalPaid)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">This Month Status</span>
                        <span
                          className={`font-mono-num font-semibold whitespace-nowrap ${
                            sched.paidThisMonth
                              ? 'text-[#2F6647] dark:text-[#57B67D]'
                              : c.chitStatus === 'Closed'
                                ? 'text-[#535E70] dark:text-[#A6B3C6]'
                                : 'text-[#B83B3B] dark:text-[#EA7373]'
                          }`}
                        >
                          {sched.paidThisMonth
                            ? `Paid ${formatINR(sched.paidThisMonthAmount)}`
                            : c.chitStatus === 'Closed'
                              ? 'Closed'
                              : `Due ${formatINR(sched.monthlyContribution)}`}
                        </span>
                      </div>

                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">Dividend / Kasar Saved</span>
                        <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                          {formatINR(sched.totalDividend)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">Net Held in Chit</span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(val.marketValue)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">Auction Payout Received</span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {sched.totalPayout > 0 ? formatINR(sched.totalPayout) : 'Not prized yet'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">Remaining Payable</span>
                        <span className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B] whitespace-nowrap">
                          {sched.remainingPayable > 0 ? formatINR(sched.remainingPayable) : '—'}
                        </span>
                      </div>
                    </div>

                    {(sched.tenureMonths > 0 || sched.installmentsPaidCount > 0) && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          <span>
                            {sched.tenureMonths > 0
                              ? `Chit Installment Progress (${sched.installmentsPaidCount}/${sched.tenureMonths} installments)`
                              : `Chit Payments Tallied (${sched.installmentsPaidCount} installments)`}
                          </span>
                          <span className="font-mono-num">{sched.progressPct.toFixed(1)}%</span>
                        </div>
                        <ProgressTrack pct={sched.progressPct} tone="green" />
                      </div>
                    )}

                    {/* Chit Fund Transactions Dropdown & Tally Breakdown */}
                    <div className="pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleChitTxDropdown(c.id)}
                          aria-expanded={isTxOpen}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:text-[#2F6647] dark:hover:text-[#57B67D] cursor-pointer"
                        >
                          <span>Chit Fund Transactions ({matchingTxs.length})</span>
                          {matchingTxs.length > 0 && (
                            <span className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                              · {formatINR(sched.totalPaid)} paid
                            </span>
                          )}
                          <span className="p-0.5 rounded bg-[#EFE9DC]/70 dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]">
                            {isTxOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </button>
                        {matchingTxs.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTallyChitId((curr) => (curr === c.id ? '' : c.id))
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline cursor-pointer"
                          >
                            <span>{isTallyOpen ? 'Hide Tally Breakdown' : 'Tally Breakdown'}</span>
                            {isTallyOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {isTallyOpen && matchingTxs.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Person (By Whom)
                            </span>
                            {Array.from(tallyByPerson.entries()).map(([person, info]) => (
                              <div key={person} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {person} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                                  {formatINR(info.amount)}
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Source (From Whom)
                            </span>
                            {Array.from(tallyBySource.entries()).map(([source, info]) => (
                              <div key={source} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {source} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Mode (By Which)
                            </span>
                            {Array.from(tallyByMethod.entries()).map(([method, info]) => (
                              <div key={method} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {method} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Month / Year
                            </span>
                            {Array.from(tallyByMonth.entries())
                              .sort((a, b) => b[0].localeCompare(a[0]))
                              .map(([mk, info]) => (
                                <div key={mk} className="flex justify-between gap-2 py-0.5">
                                  <span>
                                    {monthLabel(mk)} ({info.count})
                                  </span>
                                  <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}

                      {isTxOpen && (
                        <div className="space-y-3">
                          {editingChitTx?.chitId === c.id && onUpdateChitTransaction && (
                            <ChitPaymentForm
                              key={editingChitTx.tx.id}
                              chit={c}
                              schedule={sched}
                              settings={state.settings}
                              existingTransactions={state.transactions}
                              userEmail={userEmail}
                              userRole={userRole}
                              compact
                              initialTransaction={editingChitTx.tx}
                              onSubmit={async (details) => {
                                setInvestError('');
                                const prevTop = captureChitCardTop(c.id);
                                await onUpdateChitTransaction(editingChitTx.tx, c, details);
                                setEditingChitTx(null);
                                showChitCardNotice(
                                  c.id,
                                  `Updated ${details.category} (${formatINR(details.amount)})`
                                );
                                restoreChitCardViewport(c.id, prevTop);
                              }}
                              onCancel={() => {
                                const prevTop = captureChitCardTop(c.id);
                                setEditingChitTx(null);
                                restoreChitCardViewport(c.id, prevTop);
                              }}
                            />
                          )}

                          {matchingTxs.length === 0 ? (
                            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                              No installment or payout transactions recorded for this chit fund yet.
                            </p>
                          ) : (
                            <div className="overflow-x-auto rounded-lg border border-[#E4DDD0] dark:border-[#27354A]">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-[#FAF8F3] dark:bg-[#1A2538] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                  <tr>
                                    <th className="px-2.5 py-1.5 font-semibold">Date Paid</th>
                                    <th className="px-2.5 py-1.5 font-semibold">Type</th>
                                    <th className="px-2.5 py-1.5 font-semibold">By Whom</th>
                                    <th className="px-2.5 py-1.5 font-semibold">From Whom</th>
                                    <th className="px-2.5 py-1.5 font-semibold">By Which</th>
                                    <th className="px-2.5 py-1.5 font-semibold">Dividend / Notes</th>
                                    <th className="px-2.5 py-1.5 font-semibold text-right">Amount</th>
                                    <th className="px-2.5 py-1.5 font-semibold text-right">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                                  {sortedTxsDesc.map((tx) => {
                                    const meta = parsePaymentMetaNote(tx, state.settings);
                                    const divAmt = extractChitDividend(tx.notes);
                                    const isRowEditing = editingChitTx?.tx.id === tx.id;
                                    const isPayout =
                                      String(tx.category || '').trim().toLowerCase() === 'chit fund payout';
                                    const cleanNote = meta.cleanNotes
                                      .replace(/\[(?:Chit|Dividend):\s*[^\]]+\]/gi, '')
                                      .trim();
                                    const noteDisplay = [
                                      divAmt > 0 ? `Dividend ${formatINR(divAmt)}` : '',
                                      cleanNote,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ');
                                    return (
                                      <tr
                                        key={tx.id}
                                        className={
                                          isRowEditing ? 'bg-[#E9F3ED]/60 dark:bg-[#142A21]/60' : undefined
                                        }
                                      >
                                        <td className="px-2.5 py-1.5 font-mono-num whitespace-nowrap text-[#192231] dark:text-[#EEF2F7]">
                                          {fmtDateHuman(tx.chitInstallmentDate || tx.date)}
                                        </td>
                                        <td className="px-2.5 py-1.5 whitespace-nowrap text-[#192231] dark:text-[#EEF2F7]">
                                          {isPayout ? 'Auction Payout' : 'Installment'}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-[#192231] dark:text-[#EEF2F7]">
                                          {meta.paidBy}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">
                                          {meta.fromWhom}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">
                                          {meta.via}
                                        </td>
                                        <td
                                          className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6] max-w-[200px] truncate"
                                          title={noteDisplay || ''}
                                        >
                                          {noteDisplay || '—'}
                                        </td>
                                        <td
                                          className={`px-2.5 py-1.5 font-mono-num font-semibold text-right whitespace-nowrap ${
                                            isPayout
                                              ? 'text-[#B87914] dark:text-[#E7A83B]'
                                              : 'text-[#2F6647] dark:text-[#57B67D]'
                                          }`}
                                        >
                                          {isPayout ? '+' : ''}
                                          {formatINR(tx.amount)}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                                          <div className="inline-flex items-center justify-end gap-1">
                                            {onUpdateChitTransaction && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setInvestError('');
                                                  setRecordingChit(null);
                                                  setEditingChitTx((curr) =>
                                                    curr?.tx.id === tx.id
                                                      ? null
                                                      : { chitId: c.id, tx }
                                                  );
                                                }}
                                                aria-label={`Edit ${tx.category} on ${fmtDateHuman(tx.chitInstallmentDate || tx.date)}`}
                                                title="Edit transaction"
                                                className={`p-1 rounded-md transition-colors ${
                                                  isRowEditing
                                                    ? 'bg-[#2F6647] text-white'
                                                    : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]'
                                                }`}
                                              >
                                                <Edit3 className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                            {onDeleteChitTransaction && (
                                              <button
                                                type="button"
                                                onClick={() => setDeleteChitTxTarget({ chit: c, tx })}
                                                aria-label={`Delete ${tx.category} on ${fmtDateHuman(tx.chitInstallmentDate || tx.date)}`}
                                                title="Delete transaction"
                                                className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] transition-colors"
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </Panel>
      )}

      {tab === 'bond' && (
        <Panel className="space-y-5">
          <BondsBreakdownChart
            bonds={bonds}
            transactions={state.transactions}
            totalBondValue={bondTotal}
            totalBondInvested={bondInvested}
            bondAnnualNetInterest={bondAnnualNetInterest}
          />
          <SectionHeading
            title="Bonds & Fixed-Income"
            subtitle="Track Government, Corporate, NCD, RBI & Sovereign Gold Bonds, exact coupon interest, accrued yield, TDS & maturity reminders"
            action={
              onUpdateBonds ? (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={fetchBondsFromKite}
                    disabled={kiteBondsLoading}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538] transition-colors whitespace-nowrap disabled:opacity-60"
                  >
                    <RefreshCw className={`w-3.5 h-3.5 ${kiteBondsLoading ? 'animate-spin' : ''}`} />
                    {kiteBondsLoading ? 'Fetching Kite...' : 'Fetch from Zerodha Kite'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (showBondForm || editingBondId) {
                        resetBondForm();
                      } else {
                        setInvestError('');
                        resetBondForm();
                        setShowBondForm(true);
                      }
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap"
                  >
                    {showBondForm || editingBondId ? 'Close Form' : '+ Add Bond'}
                  </button>
                </div>
              ) : undefined
            }
          />

          {kiteBondsStatus && (
            <div
              className={`mb-4 px-3.5 py-2.5 rounded-lg border text-xs flex flex-wrap items-center justify-between gap-2 ${
                kiteBondsStatus.tone === 'err'
                  ? 'border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-[#B83B3B] dark:text-[#EA7373]'
                  : 'border-[#2F6647]/30 bg-[#E9F3ED] dark:bg-[#142A21] text-[#2F6647] dark:text-[#57B67D]'
              }`}
            >
              <span className="font-medium">{kiteBondsStatus.text}</span>
              {kiteBondsStatus.needsConnect && (
                <button
                  type="button"
                  onClick={onOpenMarketWorkspace}
                  className="px-2.5 py-1 rounded-md bg-[#2F6647] text-white text-[11px] font-semibold hover:bg-[#255239] whitespace-nowrap"
                >
                  Open Broker Connect
                </button>
              )}
            </div>
          )}

          {kiteBondsPreview.length > 0 && onUpdateBonds && (
            <div className="mb-5 p-3.5 rounded-xl border border-[#2F6647]/30 bg-[#FAF8F3] dark:bg-[#1A2538] space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h4 className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                    Zerodha Kite Bond Holdings Preview ({kiteBondsPreview.length})
                  </h4>
                  <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                    Verify Face Value, Coupon %, Payout Frequency, TDS % &amp; Maturity Date before importing into your ledger.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={importSelectedKiteBonds}
                    disabled={saving}
                    className="px-3.5 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60 whitespace-nowrap"
                  >
                    Import Selected ({kiteBondsPreview.filter((x) => x.selected).length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setKiteBondsPreview([])}
                    className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-[#E4DDD0] dark:border-[#27354A] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      <th className="py-1.5 pr-2">Import</th>
                      <th className="py-1.5 pr-3">Bond / ISIN</th>
                      <th className="py-1.5 pr-2">Type</th>
                      <th className="py-1.5 pr-2 text-right">Units</th>
                      <th className="py-1.5 pr-2 text-right">Buy Price</th>
                      <th className="py-1.5 pr-2 text-right">Face Value</th>
                      <th className="py-1.5 pr-2 text-right">Coupon %</th>
                      <th className="py-1.5 pr-2">Frequency</th>
                      <th className="py-1.5 pr-2 text-right">TDS %</th>
                      <th className="py-1.5">Maturity</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                    {kiteBondsPreview.map((item, idx) => (
                      <tr key={`${item.tradingsymbol}-${item.isin || idx}`}>
                        <td className="py-2 pr-2">
                          <input
                            type="checkbox"
                            checked={item.selected}
                            onChange={(e) =>
                              setKiteBondsPreview((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, selected: e.target.checked } : row))
                              )
                            }
                            className="rounded border-[#C8BFAF] text-[#2F6647]"
                          />
                        </td>
                        <td className="py-2 pr-3">
                          <div className="font-semibold text-[#192231] dark:text-[#EEF2F7]">{item.name}</div>
                          <div className="text-[10px] text-[#535E70] dark:text-[#A6B3C6] font-mono-num">
                            {item.exchange}:{item.tradingsymbol}
                            {item.isin ? ` · ${item.isin}` : ''}
                          </div>
                        </td>
                        <td className="py-2 pr-2 text-[11px] whitespace-nowrap">{item.bondType}</td>
                        <td className="py-2 pr-2 text-right font-mono-num whitespace-nowrap">{item.units}</td>
                        <td className="py-2 pr-2 text-right font-mono-num whitespace-nowrap">
                          {formatINR(item.purchasePricePerUnit)}
                        </td>
                        <td className="py-2 pr-2 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="1"
                            value={item.faceValuePerUnit}
                            onChange={(e) => {
                              const v = Number(e.target.value) || 0;
                              setKiteBondsPreview((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, faceValuePerUnit: v } : row))
                              );
                            }}
                            className="w-20 px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-right text-xs"
                          />
                        </td>
                        <td className="py-2 pr-2 text-right">
                          <input
                            type="number"
                            step="0.01"
                            min="0"
                            max="30"
                            value={item.couponRate}
                            onChange={(e) => {
                              const v = Number(e.target.value) || 0;
                              setKiteBondsPreview((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, couponRate: v } : row))
                              );
                            }}
                            className="w-16 px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-right text-xs"
                          />
                        </td>
                        <td className="py-2 pr-2">
                          <select
                            value={item.payoutFrequency}
                            onChange={(e) => {
                              const v = e.target.value as BondPayoutFrequency;
                              setKiteBondsPreview((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, payoutFrequency: v } : row))
                              );
                            }}
                            className="px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                          >
                            {(['Monthly', 'Quarterly', 'Half-Yearly', 'Yearly', 'At Maturity'] as BondPayoutFrequency[]).map((f) => (
                              <option key={f} value={f}>
                                {f}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="py-2 pr-2 text-right">
                          <input
                            type="number"
                            step="0.1"
                            min="0"
                            max="50"
                            value={item.tdsRatePct}
                            onChange={(e) => {
                              const v = Number(e.target.value) || 0;
                              setKiteBondsPreview((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, tdsRatePct: v } : row))
                              );
                            }}
                            className="w-14 px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-right text-xs"
                          />
                        </td>
                        <td className="py-2">
                          <input
                            type="date"
                            value={item.maturityDate}
                            onChange={(e) => {
                              const v = e.target.value;
                              setKiteBondsPreview((curr) =>
                                curr.map((row, i) => (i === idx ? { ...row, maturityDate: v } : row))
                              );
                            }}
                            className="px-2 py-1 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                          />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {(showBondForm || editingBondId) && onUpdateBonds && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (!bondName.trim()) return;
                const unitsNum = Math.max(0, Number(bondUnits) || 0);
                const faceValNum = Math.max(0, Number(bondFaceVal) || 0);
                const buyPriceNum = Math.max(0, Number(bondBuyPrice) || 0) || faceValNum;
                const couponNum = Math.max(0, Number(bondCouponRate) || 0);
                if (unitsNum <= 0 || (faceValNum <= 0 && buyPriceNum <= 0)) {
                  setInvestError('Enter valid Bond Units and Face Value / Purchase Price.');
                  return;
                }
                const existing = editingBondId
                  ? bonds.find((x) => x.id === editingBondId)
                  : undefined;
                const purchaseIso = bondPurchaseDate || todayISO();
                const dueDayNum = Math.min(31, Math.max(1, Number(bondDueDay) || 1));
                const tdsNum = bondTdsRate.trim() === '' ? 0 : Math.max(0, Math.min(100, Number(bondTdsRate) || 0));
                const entry: BondItem = {
                  id: existing?.id || uid(),
                  name: bondName.trim(),
                  issuer: bondIssuer.trim() || 'Bond Issuer',
                  isin: bondIsin.trim().toUpperCase() || undefined,
                  bondType,
                  units: unitsNum,
                  faceValuePerUnit: faceValNum > 0 ? faceValNum : buyPriceNum,
                  purchasePricePerUnit: buyPriceNum > 0 ? buyPriceNum : faceValNum,
                  couponRate: couponNum,
                  payoutFrequency: bondFrequency,
                  tdsRatePct: tdsNum,
                  purchaseDate: purchaseIso,
                  maturityDate: bondMaturityDate || '',
                  dueDay: dueDayNum,
                  remindDaysBefore: Math.max(0, Number(bondRemindDays) || 0),
                  paidBy: bondPaidBy || ownerDisplayName(state.settings),
                  paymentMethod: bondPaymentMethod || state.settings.banks[0] || 'Bank Transfer',
                  visibility: userRole === 'owner' ? bondVisibility : 'Household',
                  bondStatus,
                  soldAmount: Math.max(0, Number(bondSoldAmount) || 0) || undefined,
                  soldDate: bondSoldDate || undefined,
                  notes: bondNotes.trim(),
                  updatedAt: todayISO(),
                };
                const executeSaveBond = async () => {
                  setInvestError('');
                  setSaving(true);
                  try {
                    if (editingBondId) {
                      await onUpdateBonds(bonds.map((x) => (x.id === editingBondId ? entry : x)));
                    } else {
                      await onUpdateBonds([entry, ...bonds]);
                    }
                    resetBondForm();
                  } catch (err) {
                    setInvestError(
                      err instanceof Error ? err.message : 'Failed to save Bond to Google Sheets.'
                    );
                  } finally {
                    setSaving(false);
                  }
                };
                if (bondDupMatches.length > 0) {
                  setPendingDupSave({
                    title: 'Possible Duplicate Bond',
                    message: `A bond with a matching name or ISIN already exists:\n• ${bondDupMatches.slice(0, 3).join('\n• ')}\n\nSave this bond anyway?`,
                    confirmLabel: editingBondId ? 'Save Update Anyway' : 'Save Duplicate Anyway',
                    run: executeSaveBond,
                  });
                  return;
                }
                await executeSaveBond();
              }}
              className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 mb-5 p-3.5 rounded-xl bg-[#FAF8F3] dark:bg-[#1A2538] border border-[#E4DDD0] dark:border-[#27354A]"
            >
              <label className="sm:col-span-2 block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Bond / Debenture Name
                </span>
                <input
                  required
                  value={bondName}
                  onChange={(e) => setBondName(e.target.value)}
                  placeholder="e.g. Navi Finserv 10.5% NCD 2028"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Issuer / Platform
                </span>
                <input
                  value={bondIssuer}
                  onChange={(e) => setBondIssuer(e.target.value)}
                  placeholder="e.g. RBI / HDFC / Wint Wealth"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Bond Category
                </span>
                <select
                  value={bondType}
                  onChange={(e) => setBondType(e.target.value as BondCategoryType)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  <option value="Corporate Bond">Corporate Bond</option>
                  <option value="NCD / Debenture">NCD / Debenture</option>
                  <option value="Government / G-Sec">Government / G-Sec</option>
                  <option value="RBI Savings Bond">RBI Savings Bond</option>
                  <option value="Sovereign Gold Bond">Sovereign Gold Bond</option>
                  <option value="Tax-Free Bond">Tax-Free Bond</option>
                  <option value="Other">Other</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Units Held
                </span>
                <input
                  required
                  type="number"
                  min="0.0001"
                  step="any"
                  value={bondUnits}
                  onChange={(e) => setBondUnits(e.target.value)}
                  placeholder="10"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Face Value / Unit (INR)
                </span>
                <input
                  required
                  type="number"
                  min="1"
                  step="0.01"
                  value={bondFaceVal}
                  onChange={(e) => setBondFaceVal(e.target.value)}
                  placeholder="1000"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Purchase Price / Unit (INR)
                </span>
                <input
                  required
                  type="number"
                  min="1"
                  step="0.01"
                  value={bondBuyPrice}
                  onChange={(e) => setBondBuyPrice(e.target.value)}
                  placeholder="1000"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Coupon Rate (% p.a. on Face Val)
                </span>
                <input
                  required
                  type="number"
                  min="0"
                  step="0.01"
                  value={bondCouponRate}
                  onChange={(e) => setBondCouponRate(e.target.value)}
                  placeholder="9.5"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Interest Payout Frequency
                </span>
                <select
                  value={bondFrequency}
                  onChange={(e) => setBondFrequency(e.target.value as BondPayoutFrequency)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  <option value="Monthly">Monthly (12/yr)</option>
                  <option value="Quarterly">Quarterly (4/yr)</option>
                  <option value="Half-Yearly">Half-Yearly (2/yr)</option>
                  <option value="Yearly">Yearly (1/yr)</option>
                  <option value="At Maturity">At Maturity</option>
                </select>
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  TDS Rate % (0 if Tax-Free)
                </span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.1"
                  value={bondTdsRate}
                  onChange={(e) => setBondTdsRate(e.target.value)}
                  placeholder="10"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Purchase Date
                </span>
                <input
                  type="date"
                  value={bondPurchaseDate}
                  onChange={(e) => {
                    const next = e.target.value;
                    setBondPurchaseDate(next);
                    const dm = next.match(/^\d{4}-\d{2}-(\d{2})$/);
                    if (dm) setBondDueDay(String(Number(dm[1])));
                  }}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Maturity Date
                </span>
                <input
                  type="date"
                  value={bondMaturityDate}
                  onChange={(e) => setBondMaturityDate(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Coupon Due Day (1–31)
                </span>
                <input
                  type="number"
                  min="1"
                  max="31"
                  value={bondDueDay}
                  onChange={(e) => setBondDueDay(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Remind Days Before Due
                </span>
                <input
                  type="number"
                  min="0"
                  max="60"
                  value={bondRemindDays}
                  onChange={(e) => setBondRemindDays(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Holder (Person Scope)
                </span>
                <select
                  value={bondPaidBy}
                  onChange={(e) => setBondPaidBy(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {payerOptions.map((p) => (
                    <option key={p} value={p}>
                      {p}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Credit Bank Account
                </span>
                <select
                  value={bondPaymentMethod}
                  onChange={(e) => setBondPaymentMethod(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                >
                  {mfMethodOptions.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  ISIN (Optional)
                </span>
                <input
                  value={bondIsin}
                  onChange={(e) => setBondIsin(e.target.value)}
                  placeholder="e.g. INE342T07445"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-xs uppercase"
                />
              </label>

              <label className="block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Status &amp; Visibility
                </span>
                <div className="grid grid-cols-2 gap-1.5">
                  <select
                    value={bondStatus}
                    onChange={(e) =>
                      setBondStatus(e.target.value as 'Active' | 'Matured' | 'Sold')
                    }
                    className="px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                  >
                    <option value="Active">Active</option>
                    <option value="Matured">Matured</option>
                    <option value="Sold">Sold</option>
                  </select>
                  <select
                    value={bondVisibility}
                    onChange={(e) => setBondVisibility(e.target.value as RecordVisibility)}
                    className="px-2 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                  >
                    <option value="Household">Household</option>
                    <option value="Only me">Only me</option>
                  </select>
                </div>
              </label>

              <label className="sm:col-span-2 block">
                <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                  Notes (Optional)
                </span>
                <input
                  value={bondNotes}
                  onChange={(e) => setBondNotes(e.target.value)}
                  placeholder="Rating (e.g. AA+), demat folio, call/put option date"
                  className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
                />
              </label>

              {/* Live Interest & YTM Preview Banner */}
              <div className="sm:col-span-4 rounded-lg bg-[#E9F3ED] dark:bg-[#142A21] border border-[#2F6647]/25 px-3 py-2 text-xs flex flex-wrap items-center gap-x-5 gap-y-1 text-[#192231] dark:text-[#EEF2F7]">
                <span>
                  Face Value:{' '}
                  <strong className="font-mono-num">{formatINR(formBondTotalFace)}</strong>
                </span>
                <span>
                  Invested:{' '}
                  <strong className="font-mono-num">{formatINR(formBondTotalInv)}</strong>
                </span>
                <span>
                  {bondFrequency} Coupon:{' '}
                  <strong className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                    {formatINR(formBondPerPayoutNet)} net
                  </strong>
                  {formBondTdsNum > 0 && (
                    <span className="text-[#535E70] dark:text-[#A6B3C6]">
                      {' '}
                      ({formatINR(formBondPerPayoutGross)} gross)
                    </span>
                  )}
                </span>
                <span>
                  Annual Interest:{' '}
                  <strong className="font-mono-num">{formatINR(formBondAnnualNet)}/yr</strong>
                </span>
                <span>
                  Current Yield:{' '}
                  <strong className="font-mono-num">{formBondCurrentYield.toFixed(2)}%</strong> · Est. YTM:{' '}
                  <strong className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                    {formBondApproxYtm.toFixed(2)}%
                  </strong>
                </span>
              </div>

              <div className="sm:col-span-4">
                <DuplicateWarningBanner
                  matches={bondDupMatches}
                  title="Possible Duplicate Bond"
                  subtitle="A bond with a matching name or ISIN already exists:"
                />
              </div>

              <div className="sm:col-span-4 flex items-end gap-2 pt-1">
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  {editingBondId ? 'Save Bond Updates' : 'Add Bond'}
                </button>
                <button
                  type="button"
                  onClick={resetBondForm}
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold"
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {bonds.length === 0 ? (
            <EmptyState
              title="No bonds added yet"
              description="Click + Add Bond at the top right to calculate exact coupon payouts, accrued interest, TDS, YTM & Daily Assist reminders."
            />
          ) : (
            <div className="space-y-4">
              {bonds.map((b) => {
                const sched = bondSchedule(b, state.transactions);
                const val = bondValuation(b, state.transactions);
                const matchingTxs = bondMatchingTransactions(b, state.transactions);
                const isRecordingThis = recordingBond?.bondId === b.id;
                const isTallyOpen = expandedTallyBondId === b.id;
                const isTxOpen = expandedTxBondIds.includes(b.id) || editingBondTx?.bondId === b.id;

                const tallyByPerson = new Map<string, { amount: number; count: number }>();
                const tallyBySource = new Map<string, { amount: number; count: number }>();
                const tallyByMethod = new Map<string, { amount: number; count: number }>();
                const tallyByMonth = new Map<string, { amount: number; count: number }>();

                for (const tx of matchingTxs) {
                  const meta = parsePaymentMetaNote(tx, state.settings);
                  const amt = Number(tx.amount) || 0;
                  const prevP = tallyByPerson.get(meta.paidBy) || { amount: 0, count: 0 };
                  tallyByPerson.set(meta.paidBy, { amount: prevP.amount + amt, count: prevP.count + 1 });

                  const srcKey = meta.fromWhom && meta.fromWhom !== '—' ? meta.fromWhom : b.issuer || 'Issuer';
                  const prevS = tallyBySource.get(srcKey) || { amount: 0, count: 0 };
                  tallyBySource.set(srcKey, { amount: prevS.amount + amt, count: prevS.count + 1 });

                  const viaKey = meta.via || tx.paymentMethod || 'Bank Transfer';
                  const prevM = tallyByMethod.get(viaKey) || { amount: 0, count: 0 };
                  tallyByMethod.set(viaKey, { amount: prevM.amount + amt, count: prevM.count + 1 });

                  const mk = monthKey(tx.bondPayoutDate || tx.date);
                  if (mk) {
                    const prevMo = tallyByMonth.get(mk) || { amount: 0, count: 0 };
                    tallyByMonth.set(mk, { amount: prevMo.amount + amt, count: prevMo.count + 1 });
                  }
                }

                const sortedTxsDesc = [...matchingTxs].reverse();
                const assignedHolder = b.paidBy?.trim() || ownerDisplayName(state.settings);
                const dueStatusText =
                  b.bondStatus === 'Matured'
                    ? 'Matured'
                    : b.bondStatus === 'Sold'
                      ? 'Sold'
                      : sched.paidThisCycle
                        ? `Coupon received · Next ${fmtDateHuman(localDateISO(sched.nextDue))}`
                        : sched.dueInDays < 0
                          ? `Coupon overdue ${Math.abs(sched.dueInDays)}d (${fmtDateHuman(localDateISO(sched.nextDue))})`
                          : sched.dueInDays === 0
                            ? `Coupon due today (${fmtDateHuman(localDateISO(sched.nextDue))})`
                            : `Next coupon ${fmtDateHuman(localDateISO(sched.nextDue))} (In ${sched.dueInDays}d)`;

                return (
                  <div
                    key={b.id}
                    ref={(el) => {
                      bondCardRefs.current[b.id] = el;
                    }}
                    tabIndex={-1}
                    className="rounded-xl border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-4 space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2F6647]/40"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div>
                        <h3 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
                          {b.name}
                          {b.bondStatus && b.bondStatus !== 'Active' && (
                            <span className="ml-2 text-xs font-mono-num text-[#B87914] dark:text-[#E7A83B]">
                              [{b.bondStatus}]
                            </span>
                          )}
                          {b.visibility === 'Only me' && (
                            <span className="ml-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">[Only me]</span>
                          )}
                        </h3>
                        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                          {b.issuer || b.bondType}
                          {` · ${b.bondType}`}
                          {b.isin ? ` · ISIN ${b.isin}` : ''}
                          {b.maturityDate ? ` · Matures ${fmtDateHuman(b.maturityDate)}` : ''}
                          {` · Holder ${assignedHolder}`}
                          {b.paymentMethod ? ` · Bank ${b.paymentMethod}` : ''}
                          {' · '}
                          <span
                            className={
                              sched.paidThisCycle || (b.bondStatus && b.bondStatus !== 'Active')
                                ? 'text-[#2F6647] dark:text-[#57B67D] font-semibold'
                                : sched.dueInDays <= 0
                                  ? 'text-[#B83B3B] dark:text-[#EA7373] font-semibold'
                                  : 'text-[#B87914] dark:text-[#E7A83B] font-semibold'
                            }
                          >
                            {dueStatusText}
                          </span>
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {onRecordBondPayment && (b.bondStatus || 'Active') === 'Active' && (
                          <>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setInvestError('');
                                setEditingBondTx(null);
                                setRecordingBond((curr) =>
                                  curr?.bondId === b.id && curr.mode === 'interest'
                                    ? null
                                    : { bondId: b.id, mode: 'interest' }
                                );
                              }}
                              className="px-3 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#273347] disabled:opacity-60 whitespace-nowrap"
                            >
                              {isRecordingThis && recordingBond?.mode === 'interest'
                                ? 'Close Form'
                                : sched.perPayoutInterestNet > 0
                                  ? `Record Interest (${formatINRShort(sched.perPayoutInterestNet)})`
                                  : 'Record Interest'}
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setInvestError('');
                                setEditingBondTx(null);
                                setRecordingBond((curr) =>
                                  curr?.bondId === b.id && curr.mode === 'redemption'
                                    ? null
                                    : { bondId: b.id, mode: 'redemption' }
                                );
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#B87914] dark:text-[#E7A83B] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538] whitespace-nowrap"
                            >
                              {isRecordingThis && recordingBond?.mode === 'redemption'
                                ? 'Close'
                                : '+ Redeem / Sale'}
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => {
                                setInvestError('');
                                setEditingBondTx(null);
                                setRecordingBond((curr) =>
                                  curr?.bondId === b.id && curr.mode === 'purchase'
                                    ? null
                                    : { bondId: b.id, mode: 'purchase' }
                                );
                              }}
                              className="px-2.5 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538] whitespace-nowrap"
                            >
                              {isRecordingThis && recordingBond?.mode === 'purchase' ? 'Close' : '+ Buy Units'}
                            </button>
                          </>
                        )}
                        <button
                          type="button"
                          onClick={() => {
                            setShowBondForm(true);
                            setEditingBondId(b.id);
                            setBondName(b.name);
                            setBondIssuer(b.issuer || '');
                            setBondIsin(b.isin || '');
                            setBondType(b.bondType);
                            setBondUnits(String(b.units || 1));
                            setBondFaceVal(String(b.faceValuePerUnit || 1000));
                            setBondBuyPrice(String(b.purchasePricePerUnit || b.faceValuePerUnit || 1000));
                            setBondCouponRate(String(b.couponRate || 0));
                            setBondFrequency(b.payoutFrequency);
                            setBondTdsRate(String(b.tdsRatePct ?? 0));
                            setBondPurchaseDate(b.purchaseDate || todayISO());
                            setBondMaturityDate(b.maturityDate || '');
                            setBondDueDay(String(b.dueDay || sched.dueDay));
                            setBondRemindDays(String(b.remindDaysBefore ?? 5));
                            setBondPaidBy(b.paidBy || payerOptions[0] || ownerDisplayName(state.settings));
                            setBondPaymentMethod(b.paymentMethod || state.settings.banks[0] || 'Bank Transfer');
                            setBondVisibility(b.visibility || 'Household');
                            setBondStatus(b.bondStatus || 'Active');
                            setBondSoldAmount(b.soldAmount ? String(b.soldAmount) : '');
                            setBondSoldDate(b.soldDate || '');
                            setBondNotes(b.notes || '');
                          }}
                          className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
                          aria-label={`Edit ${b.name}`}
                        >
                          <Edit3 className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteConfirm({ kind: 'bond', id: b.id, label: b.name })}
                          className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B]"
                          aria-label={`Delete ${b.name}`}
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {bondCardNotice?.bondId === b.id && (
                      <div
                        role="status"
                        className="flex items-center gap-2 px-3 py-2 rounded-lg border border-[#2F6647]/30 bg-[#E9F3ED] dark:bg-[#142A21] text-xs font-semibold text-[#2F6647] dark:text-[#57B67D]"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>{bondCardNotice.text}</span>
                      </div>
                    )}

                    {isRecordingThis && onRecordBondPayment && (
                      <div className="my-2">
                        <BondPaymentForm
                          key={`${b.id}-${recordingBond.mode}`}
                          bond={b}
                          schedule={sched}
                          settings={state.settings}
                          existingTransactions={state.transactions}
                          userEmail={userEmail}
                          userRole={userRole}
                          defaultCategory={
                            recordingBond.mode === 'redemption'
                              ? 'Bond Redemption'
                              : recordingBond.mode === 'purchase'
                                ? 'Bond Purchase'
                                : 'Bond Interest'
                          }
                          onSubmit={async (details) => {
                            setInvestError('');
                            const prevTop = captureBondCardTop(b.id);
                            await onRecordBondPayment(b, details);
                            setRecordingBond(null);
                            setExpandedTallyBondId(b.id);
                            showBondCardNotice(
                              b.id,
                              `Recorded ${details.category} (${formatINR(details.amount)}) on ${fmtDateHuman(details.date)}`
                            );
                            restoreBondCardViewport(b.id, prevTop);
                          }}
                          onCancel={() => {
                            const prevTop = captureBondCardTop(b.id);
                            setRecordingBond(null);
                            restoreBondCardViewport(b.id, prevTop);
                          }}
                        />
                      </div>
                    )}

                    {/* 8-Metric Bond Yield, Interest & Maturity Breakdown */}
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Total Face Value ({sched.units} u × {formatINR(sched.faceValuePerUnit)})
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(sched.totalFaceValue)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Invested Cost (Avg {formatINR(sched.purchasePricePerUnit)})
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(sched.invested)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Coupon ({sched.couponRate.toFixed(2)}% · {b.payoutFrequency})
                        </span>
                        <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                          {formatINR(sched.perPayoutInterestNet)}/payout
                          {sched.tdsRatePct > 0 ? ` (${formatINR(sched.perPayoutInterestGross)} gross)` : ''}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Annual Interest · Yield / YTM
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(sched.annualInterestNet)}/yr · {sched.currentYieldPct.toFixed(2)}% / {sched.ytmPct.toFixed(2)}%
                        </span>
                      </div>

                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Interest Received ({sched.payoutsReceivedCount}
                          {sched.totalScheduledPayouts > 0 ? `/${sched.totalScheduledPayouts}` : ''})
                        </span>
                        <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                          {formatINR(sched.totalInterestReceivedNet)}
                          {sched.totalTdsDeducted > 0 ? ` (TDS ${formatINR(sched.totalTdsDeducted)})` : ''}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Accrued Interest Till Date
                        </span>
                        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap">
                          {formatINR(sched.accruedInterest)}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          {sched.totalRedeemed > 0 ? 'Redeemed Principal' : 'Expected Interest Remaining'}
                        </span>
                        <span className="font-mono-num font-semibold text-[#B87914] dark:text-[#E7A83B] whitespace-nowrap">
                          {sched.totalRedeemed > 0
                            ? formatINR(sched.totalRedeemed)
                            : sched.expectedInterestRemaining > 0
                              ? formatINR(sched.expectedInterestRemaining)
                              : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="text-[#535E70] dark:text-[#A6B3C6] block">
                          Total P&amp;L (Interest + Gain)
                        </span>
                        <span
                          className={`font-mono-num font-semibold whitespace-nowrap ${
                            val.pnl >= 0
                              ? 'text-[#2F6647] dark:text-[#57B67D]'
                              : 'text-[#B83B3B] dark:text-[#EA7373]'
                          }`}
                        >
                          {val.pnl >= 0 ? '+' : ''}
                          {formatINR(val.pnl)} ({val.pnlPct.toFixed(1)}%)
                        </span>
                      </div>
                    </div>

                    {(sched.totalScheduledPayouts > 0 || sched.payoutsReceivedCount > 0) && (
                      <div className="space-y-1">
                        <div className="flex justify-between text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                          <span>
                            {sched.totalScheduledPayouts > 0
                              ? `Coupon Schedule Progress (${sched.payoutsReceivedCount}/${sched.totalScheduledPayouts} payouts)`
                              : `Coupon Payouts Received (${sched.payoutsReceivedCount})`}
                          </span>
                          <span className="font-mono-num">{sched.progressPct.toFixed(1)}%</span>
                        </div>
                        <ProgressTrack pct={sched.progressPct} tone="green" />
                      </div>
                    )}

                    {/* Bond Transactions Dropdown & Tally Breakdown */}
                    <div className="pt-3 border-t border-[#EFE9DC] dark:border-[#27354A] space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleBondTxDropdown(b.id)}
                          aria-expanded={isTxOpen}
                          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:text-[#2F6647] dark:hover:text-[#57B67D] cursor-pointer"
                        >
                          <span>Bond Transactions ({matchingTxs.length})</span>
                          {sched.totalInterestReceivedNet > 0 && (
                            <span className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                              · {formatINR(sched.totalInterestReceivedNet)} interest recd
                            </span>
                          )}
                          <span className="p-0.5 rounded bg-[#EFE9DC]/70 dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]">
                            {isTxOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </span>
                        </button>
                        {matchingTxs.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedTallyBondId((curr) => (curr === b.id ? '' : b.id))
                            }
                            className="inline-flex items-center gap-1 text-xs font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline cursor-pointer"
                          >
                            <span>{isTallyOpen ? 'Hide Tally Breakdown' : 'Tally Breakdown'}</span>
                            {isTallyOpen ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        )}
                      </div>

                      {isTallyOpen && matchingTxs.length > 0 && (
                        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Holder (By Whom)
                            </span>
                            {Array.from(tallyByPerson.entries()).map(([person, info]) => (
                              <div key={person} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {person} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
                                  {formatINR(info.amount)}
                                </span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Issuer / Source
                            </span>
                            {Array.from(tallyBySource.entries()).map(([source, info]) => (
                              <div key={source} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {source} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Bank (By Which)
                            </span>
                            {Array.from(tallyByMethod.entries()).map(([method, info]) => (
                              <div key={method} className="flex justify-between gap-2 py-0.5">
                                <span className="truncate">
                                  {method} ({info.count})
                                </span>
                                <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                              </div>
                            ))}
                          </div>

                          <div className="rounded-lg bg-[#FAF8F3] dark:bg-[#1A2538] p-2.5">
                            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Tally by Month / Year
                            </span>
                            {Array.from(tallyByMonth.entries())
                              .sort((a, b) => b[0].localeCompare(a[0]))
                              .map(([mk, info]) => (
                                <div key={mk} className="flex justify-between gap-2 py-0.5">
                                  <span>
                                    {monthLabel(mk)} ({info.count})
                                  </span>
                                  <span className="font-mono-num font-semibold">{formatINR(info.amount)}</span>
                                </div>
                              ))}
                          </div>
                        </div>
                      )}

                      {isTxOpen && (
                        <div className="space-y-3">
                          {editingBondTx?.bondId === b.id && onUpdateBondTransaction && (
                            <BondPaymentForm
                              key={editingBondTx.tx.id}
                              bond={b}
                              schedule={sched}
                              settings={state.settings}
                              existingTransactions={state.transactions}
                              userEmail={userEmail}
                              userRole={userRole}
                              compact
                              initialTransaction={editingBondTx.tx}
                              onSubmit={async (details) => {
                                setInvestError('');
                                const prevTop = captureBondCardTop(b.id);
                                await onUpdateBondTransaction(editingBondTx.tx, b, details);
                                setEditingBondTx(null);
                                showBondCardNotice(
                                  b.id,
                                  `Updated ${details.category} (${formatINR(details.amount)})`
                                );
                                restoreBondCardViewport(b.id, prevTop);
                              }}
                              onCancel={() => {
                                const prevTop = captureBondCardTop(b.id);
                                setEditingBondTx(null);
                                restoreBondCardViewport(b.id, prevTop);
                              }}
                            />
                          )}

                          {matchingTxs.length === 0 ? (
                            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
                              No interest payouts or redemptions recorded for this bond yet.
                            </p>
                          ) : (
                            <div className="overflow-x-auto rounded-lg border border-[#E4DDD0] dark:border-[#27354A]">
                              <table className="w-full text-left text-xs">
                                <thead className="bg-[#FAF8F3] dark:bg-[#1A2538] text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                  <tr>
                                    <th className="px-2.5 py-1.5 font-semibold">Date</th>
                                    <th className="px-2.5 py-1.5 font-semibold">Type</th>
                                    <th className="px-2.5 py-1.5 font-semibold">By Whom</th>
                                    <th className="px-2.5 py-1.5 font-semibold">From Whom</th>
                                    <th className="px-2.5 py-1.5 font-semibold">Bank / Mode</th>
                                    <th className="px-2.5 py-1.5 font-semibold">TDS / Notes</th>
                                    <th className="px-2.5 py-1.5 font-semibold text-right">Amount</th>
                                    <th className="px-2.5 py-1.5 font-semibold text-right">Actions</th>
                                  </tr>
                                </thead>
                                <tbody className="divide-y divide-[#EFE9DC] dark:divide-[#27354A]">
                                  {sortedTxsDesc.map((tx) => {
                                    const meta = parsePaymentMetaNote(tx, state.settings);
                                    const tdsAmt = extractBondTds(tx.notes);
                                    const isRowEditing = editingBondTx?.tx.id === tx.id;
                                    const catLow = String(tx.category || '').trim().toLowerCase();
                                    const isInterest = catLow === 'bond interest';
                                    const isRedemption = catLow === 'bond redemption';
                                    const cleanNote = meta.cleanNotes
                                      .replace(/\[(?:Bond|TDS):\s*[^\]]+\]/gi, '')
                                      .trim();
                                    const noteDisplay = [
                                      tdsAmt > 0 ? `TDS ${formatINR(tdsAmt)}` : '',
                                      cleanNote,
                                    ]
                                      .filter(Boolean)
                                      .join(' · ');
                                    return (
                                      <tr
                                        key={tx.id}
                                        className={
                                          isRowEditing ? 'bg-[#E9F3ED]/60 dark:bg-[#142A21]/60' : undefined
                                        }
                                      >
                                        <td className="px-2.5 py-1.5 font-mono-num whitespace-nowrap text-[#192231] dark:text-[#EEF2F7]">
                                          {fmtDateHuman(tx.bondPayoutDate || tx.date)}
                                        </td>
                                        <td className="px-2.5 py-1.5 whitespace-nowrap text-[#192231] dark:text-[#EEF2F7]">
                                          {isInterest
                                            ? 'Coupon Interest'
                                            : isRedemption
                                              ? 'Redemption / Sale'
                                              : 'Unit Purchase'}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-[#192231] dark:text-[#EEF2F7]">
                                          {meta.paidBy}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">
                                          {meta.fromWhom}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6]">
                                          {meta.via}
                                        </td>
                                        <td
                                          className="px-2.5 py-1.5 text-[#535E70] dark:text-[#A6B3C6] max-w-[200px] truncate"
                                          title={noteDisplay || ''}
                                        >
                                          {noteDisplay || '—'}
                                        </td>
                                        <td
                                          className={`px-2.5 py-1.5 font-mono-num font-semibold text-right whitespace-nowrap ${
                                            isInterest
                                              ? 'text-[#2F6647] dark:text-[#57B67D]'
                                              : isRedemption
                                                ? 'text-[#B87914] dark:text-[#E7A83B]'
                                                : 'text-[#192231] dark:text-[#EEF2F7]'
                                          }`}
                                        >
                                          {isInterest || isRedemption ? '+' : ''}
                                          {formatINR(tx.amount)}
                                        </td>
                                        <td className="px-2.5 py-1.5 text-right whitespace-nowrap">
                                          <div className="inline-flex items-center justify-end gap-1">
                                            {onUpdateBondTransaction && (
                                              <button
                                                type="button"
                                                onClick={() => {
                                                  setInvestError('');
                                                  setRecordingBond(null);
                                                  setEditingBondTx((curr) =>
                                                    curr?.tx.id === tx.id
                                                      ? null
                                                      : { bondId: b.id, tx }
                                                  );
                                                }}
                                                aria-label={`Edit ${tx.category} on ${fmtDateHuman(tx.bondPayoutDate || tx.date)}`}
                                                title="Edit transaction"
                                                className={`p-1 rounded-md transition-colors ${
                                                  isRowEditing
                                                    ? 'bg-[#2F6647] text-white'
                                                    : 'text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]'
                                                }`}
                                              >
                                                <Edit3 className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                            {onDeleteBondTransaction && (
                                              <button
                                                type="button"
                                                onClick={() => setDeleteBondTxTarget({ bond: b, tx })}
                                                aria-label={`Delete ${tx.category} on ${fmtDateHuman(tx.bondPayoutDate || tx.date)}`}
                                                title="Delete transaction"
                                                className="p-1 rounded-md text-[#535E70] dark:text-[#A6B3C6] hover:text-[#B83B3B] dark:hover:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] transition-colors"
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                          </div>
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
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
            } else if (deleteConfirm?.kind === 'chit' && onUpdateChits) {
              await onUpdateChits(chitFunds.filter((x) => x.id !== deleteConfirm.id));
            } else if (deleteConfirm?.kind === 'bond' && onUpdateBonds) {
              await onUpdateBonds(bonds.filter((x) => x.id !== deleteConfirm.id));
            }
          } catch (err) {
            setInvestError(err instanceof Error ? err.message : 'Failed to delete holding in Google Sheets.');
          } finally {
            setDeleteConfirm(null);
          }
        }}
        onCancel={() => setDeleteConfirm(null)}
      />

      <ConfirmModal
        open={Boolean(deleteMfTxTarget)}
        title="Delete Mutual Fund Payment?"
        message={
          deleteMfTxTarget
            ? `Remove ${deleteMfTxTarget.tx.category} (${formatINR(deleteMfTxTarget.tx.amount)} on ${fmtDateHuman(deleteMfTxTarget.tx.mfInstallmentDate || deleteMfTxTarget.tx.date)}) from "${deleteMfTxTarget.mf.name}"?`
            : ''
        }
        confirmLabel="Delete Payment"
        destructive
        onConfirm={async () => {
          if (deleteMfTxTarget && onDeleteMFTransaction) {
            setInvestError('');
            const targetMfId = deleteMfTxTarget.mf.id;
            const prevTop = captureMfCardTop(targetMfId);
            try {
              await onDeleteMFTransaction(deleteMfTxTarget.tx, deleteMfTxTarget.mf);
              if (editingMfTx?.tx.id === deleteMfTxTarget.tx.id) setEditingMfTx(null);
              restoreMfCardViewport(targetMfId, prevTop);
            } catch (err) {
              setInvestError(err instanceof Error ? err.message : 'Failed to delete mutual fund payment.');
            }
          }
          setDeleteMfTxTarget(null);
        }}
        onCancel={() => setDeleteMfTxTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteChitTxTarget)}
        title="Delete Chit Fund Transaction?"
        message={
          deleteChitTxTarget
            ? `Remove ${deleteChitTxTarget.tx.category} (${formatINR(deleteChitTxTarget.tx.amount)} on ${fmtDateHuman(deleteChitTxTarget.tx.chitInstallmentDate || deleteChitTxTarget.tx.date)}) from "${deleteChitTxTarget.chit.name}"?`
            : ''
        }
        confirmLabel="Delete Transaction"
        destructive
        onConfirm={async () => {
          if (deleteChitTxTarget && onDeleteChitTransaction) {
            setInvestError('');
            const targetChitId = deleteChitTxTarget.chit.id;
            const prevTop = captureChitCardTop(targetChitId);
            try {
              await onDeleteChitTransaction(deleteChitTxTarget.tx, deleteChitTxTarget.chit);
              if (editingChitTx?.tx.id === deleteChitTxTarget.tx.id) setEditingChitTx(null);
              restoreChitCardViewport(targetChitId, prevTop);
            } catch (err) {
              setInvestError(err instanceof Error ? err.message : 'Failed to delete chit fund transaction.');
            }
          }
          setDeleteChitTxTarget(null);
        }}
        onCancel={() => setDeleteChitTxTarget(null)}
      />

      <ConfirmModal
        open={Boolean(deleteBondTxTarget)}
        title="Delete Bond Transaction?"
        message={
          deleteBondTxTarget
            ? `Remove ${deleteBondTxTarget.tx.category} (${formatINR(deleteBondTxTarget.tx.amount)} on ${fmtDateHuman(deleteBondTxTarget.tx.bondPayoutDate || deleteBondTxTarget.tx.date)}) from "${deleteBondTxTarget.bond.name}"?`
            : ''
        }
        confirmLabel="Delete Transaction"
        destructive
        onConfirm={async () => {
          if (deleteBondTxTarget && onDeleteBondTransaction) {
            setInvestError('');
            const targetBondId = deleteBondTxTarget.bond.id;
            const prevTop = captureBondCardTop(targetBondId);
            try {
              await onDeleteBondTransaction(deleteBondTxTarget.tx, deleteBondTxTarget.bond);
              if (editingBondTx?.tx.id === deleteBondTxTarget.tx.id) setEditingBondTx(null);
              restoreBondCardViewport(targetBondId, prevTop);
            } catch (err) {
              setInvestError(err instanceof Error ? err.message : 'Failed to delete bond transaction.');
            }
          }
          setDeleteBondTxTarget(null);
        }}
        onCancel={() => setDeleteBondTxTarget(null)}
      />

      <ConfirmModal
        open={Boolean(pendingDupSave)}
        tone="warn"
        title={pendingDupSave?.title || 'Possible Duplicate Entry'}
        message={pendingDupSave?.message || ''}
        confirmLabel={pendingDupSave?.confirmLabel || 'Save Duplicate Anyway'}
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDupSave(null)}
        onConfirm={async () => {
          if (!pendingDupSave) return;
          const run = pendingDupSave.run;
          setPendingDupSave(null);
          await run();
        }}
      />
    </div>
  );
}
