import type {
  AnimalEntry,
  BondItem,
  BudgetMap,
  CardConfig,
  ChitFundItem,
  DailyTask,
  ETFItem,
  LedgerSettings,
  LedgerState,
  Loan,
  MFItem,
  PortfolioItem,
  Reminder,
  Transaction,
  TransactionType,
} from '../types/ledger';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  INVESTMENT_TYPES,
  TRANSFER_CATEGORIES,
  ownerDisplayName,
} from './defaults';

export function uid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function roundCurrency(value: number): number {
  const num = Number(value) || 0;
  return Math.round((num + Number.EPSILON) * 100) / 100;
}

export function csvSafeCell(value: unknown): string {
  let raw = String(value ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(raw.trimStart())) {
    raw = `'${raw}`;
  }
  return `"${raw.replace(/"/g, '""')}"`;
}

export function formatINR(value: number): string {
  const raw = Number(value) || 0;
  const num = Math.abs(raw) < 0.005 ? 0 : raw;
  const sign = num < 0 ? '-' : '';
  return `${sign}\u20B9${Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: Math.abs(num) % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

export function formatNAV(value: number): string {
  const num = Number(value) || 0;
  const sign = num < 0 ? '-' : '';
  const abs = Math.abs(num);
  const hasSubPaise = Math.abs(abs * 100 - Math.round(abs * 100)) > 0.0001;
  return `${sign}\u20B9${abs.toLocaleString('en-IN', {
    minimumFractionDigits: hasSubPaise ? 4 : abs % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: hasSubPaise ? 4 : 2,
  })}`;
}

export function formatINRShort(value: number): string {
  const num = Number(value) || 0;
  const abs = Math.abs(num);
  const sign = num < 0 ? '-' : '';
  if (abs >= 1e7) return `${sign}\u20B9${(abs / 1e7).toFixed(2)} Cr`;
  if (abs >= 1e5) return `${sign}\u20B9${(abs / 1e5).toFixed(2)} L`;
  if (abs >= 1e3) return `${sign}\u20B9${(abs / 1e3).toFixed(1)}k`;
  return formatINR(num);
}

export function todayISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function localDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function monthKey(dateStr: string): string {
  return String(dateStr || '').slice(0, 7);
}

export function monthLabel(yyyyMm: string): string {
  const key = String(yyyyMm || '').slice(0, 7);
  const d = new Date(`${key}-01T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(yyyyMm || '');
  return d.toLocaleDateString('en-US', {
    month: 'short',
    year: 'numeric',
  });
}

export function fyMonthLabel(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return String(dateStr || '');
  return d.toLocaleDateString('en-US', {
    month: 'short',
    year: '2-digit',
  });
}

export function fmtDateHuman(dateStr: string): string {
  if (!dateStr) return '—';
  const normalized = dateStr.length === 10 ? `${dateStr}T00:00:00` : dateStr;
  const d = new Date(normalized);
  if (Number.isNaN(d.getTime())) return String(dateStr);
  return d.toLocaleDateString('en-GB', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function fyRange(fyStartYear: number): { start: string; end: string } {
  return {
    start: `${fyStartYear}-04-01`,
    end: `${fyStartYear + 1}-03-31`,
  };
}

export function fyMonths(fyStartYear: number): string[] {
  const months: string[] = [];
  for (let i = 0; i < 12; i++) {
    const year = i < 9 ? fyStartYear : fyStartYear + 1;
    const month = ((3 + i) % 12) + 1;
    months.push(`${year}-${String(month).padStart(2, '0')}`);
  }
  return months;
}

export function baseCategoriesFor(type: TransactionType): string[] {
  switch (type) {
    case 'Income':
      return INCOME_CATEGORIES;
    case 'Expense':
      return EXPENSE_CATEGORIES;
    case 'Investment':
      return INVESTMENT_TYPES;
    case 'Loan Payment':
      return ['Loan EMI', 'Loan Interest', 'Loan Foreclosure'];
    case 'Transfer':
      return TRANSFER_CATEGORIES;
    default:
      return EXPENSE_CATEGORIES;
  }
}

export function categoriesFor(
  type: TransactionType,
  settings?: Partial<LedgerSettings> | null,
  transactions?: Transaction[]
): string[] {
  const seen = new Set<string>();
  const list: string[] = [];
  const add = (val: string | undefined | null) => {
    const clean = String(val || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    list.push(clean);
  };

  baseCategoriesFor(type).forEach(add);
  (settings?.customCategories?.[type] || []).forEach(add);
  if (transactions) {
    for (const t of transactions) {
      if (t.status === 'deleted') continue;
      if (t.type === type && t.category) {
        add(t.category);
      }
    }
  }
  return list;
}

export function mergeCustomCategoryIntoSettings(
  settings: LedgerSettings,
  type: TransactionType,
  rawCategory: string,
  transactions?: Transaction[]
): { nextSettings: LedgerSettings; resolvedCategory: string; changed: boolean } {
  const cleaned = String(rawCategory || '').trim();
  const existing = categoriesFor(type, settings, transactions);
  if (!cleaned) {
    return {
      nextSettings: settings,
      resolvedCategory: existing[0] || 'Other',
      changed: false,
    };
  }
  const canonicalMatch = existing.find((c) => c.toLowerCase() === cleaned.toLowerCase());
  if (canonicalMatch) {
    // If it came from transactions only and isn't in base or customCategories yet, still persist it to customCategories
    const inBase = baseCategoriesFor(type).some((c) => c.toLowerCase() === canonicalMatch.toLowerCase());
    const inCustom = (settings.customCategories?.[type] || []).some(
      (c) => c.toLowerCase() === canonicalMatch.toLowerCase()
    );
    if (inBase || inCustom) {
      return {
        nextSettings: settings,
        resolvedCategory: canonicalMatch,
        changed: false,
      };
    }
    const prevCustom = settings.customCategories?.[type] || [];
    return {
      nextSettings: {
        ...settings,
        customCategories: {
          ...(settings.customCategories || {}),
          [type]: [...prevCustom, canonicalMatch],
        },
      },
      resolvedCategory: canonicalMatch,
      changed: true,
    };
  }

  const prevCustom = settings.customCategories?.[type] || [];
  return {
    nextSettings: {
      ...settings,
      customCategories: {
        ...(settings.customCategories || {}),
        [type]: [...prevCustom, cleaned],
      },
    },
    resolvedCategory: cleaned,
    changed: true,
  };
}

export function paymentMethodsFor(type: TransactionType, settings?: LedgerSettings): string[] {
  const seen = new Set<string>();
  const addUnique = (target: string[], raw?: string | null) => {
    const clean = String(raw || '').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    target.push(clean);
  };

  const banks: string[] = [];
  for (const b of settings?.banks || []) addUnique(banks, b);
  for (const acc of settings?.ownerProfile?.bankAccounts || []) addUnique(banks, acc.bankName);
  for (const m of settings?.familyMembers || []) {
    for (const acc of m.bankAccounts || []) addUnique(banks, acc.bankName);
  }

  const cards: string[] = [];
  const cardSeen = new Set<string>();
  for (const c of settings?.cards || []) {
    const clean = String(c.name || '').trim();
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key) || cardSeen.has(key)) continue;
    cardSeen.add(key);
    cards.push(clean);
  }

  if (type === 'Income') return ['Cash', ...banks];
  if (type === 'Transfer') return [...banks, ...cards, 'Cash'];
  return [...banks, ...cards, 'UPI', 'Cash'];
}

export type PaymentChannelKind = 'Bank' | 'Credit Card' | 'UPI' | 'Cash' | 'Other';

export function classifyPaymentChannel(
  rawMethod: string | undefined | null,
  settings?: Partial<LedgerSettings> | null
): {
  kind: PaymentChannelKind;
  methodLabel: string;
  matchedCard?: CardConfig;
} {
  const cleaned = String(rawMethod || '').trim() || 'Cash';
  const lower = cleaned.toLowerCase();

  const cards = settings?.cards || [];
  const exactCard = cards.find((c) => c.name.trim().toLowerCase() === lower);
  if (exactCard) {
    return { kind: 'Credit Card', methodLabel: exactCard.name, matchedCard: exactCard };
  }

  const bankNames = new Set<string>();
  for (const b of settings?.banks || []) {
    if (b.trim()) bankNames.add(b.trim().toLowerCase());
  }
  for (const acc of settings?.ownerProfile?.bankAccounts || []) {
    if (acc.bankName?.trim()) bankNames.add(acc.bankName.trim().toLowerCase());
  }
  for (const m of settings?.familyMembers || []) {
    for (const acc of m.bankAccounts || []) {
      if (acc.bankName?.trim()) bankNames.add(acc.bankName.trim().toLowerCase());
    }
  }

  if (bankNames.has(lower)) {
    return { kind: 'Bank', methodLabel: cleaned };
  }

  if (
    !lower.includes('bank') &&
    (/\b(credit\s*card|credit|card|visa|mastercard|rupay|amex|diners|tata\s*neo|tata\s*neu)\b/i.test(cleaned) ||
      cards.some((c) => {
        const cardBase = c.name.replace(/\s*credit\s*card$/i, '').trim().toLowerCase();
        return cardBase.length >= 3 && (lower === cardBase || lower.startsWith(`${cardBase} `));
      }))
  ) {
    const matchedCard = cards.find((c) => {
      const cardBase = c.name.replace(/\s*credit\s*card$/i, '').trim().toLowerCase();
      return lower === c.name.trim().toLowerCase() || (cardBase.length >= 3 && lower.includes(cardBase));
    });
    return { kind: 'Credit Card', methodLabel: matchedCard?.name || cleaned, matchedCard };
  }

  if (lower === 'upi' || /\b(upi|gpay|google\s*pay|phonepe|paytm|bhim)\b/i.test(cleaned)) {
    return { kind: 'UPI', methodLabel: cleaned };
  }

  if (lower === 'cash' || /\bcash\b/i.test(cleaned)) {
    return { kind: 'Cash', methodLabel: cleaned };
  }

  if (
    /\b(bank|a\/c|acct|account|neft|rtgs|imps|netbanking|debit|savings|checking|icici\s*bank|hdfc\s*bank|sbi|canara|iob|axis\s*bank|kotak|union\s*bank|indian\s*bank)\b/i.test(
      cleaned
    )
  ) {
    return { kind: 'Bank', methodLabel: cleaned };
  }

  for (const bankName of bankNames) {
    if (bankName.length >= 3 && lower.includes(bankName)) {
      return { kind: 'Bank', methodLabel: cleaned };
    }
  }

  return { kind: 'Other', methodLabel: cleaned };
}

export function safeAmount(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

export function txEffectiveDate(
  t: Pick<Transaction, 'date'> &
    Partial<Pick<Transaction, 'loanInstallmentDate' | 'mfInstallmentDate' | 'chitInstallmentDate' | 'bondPayoutDate'>>
): string {
  return String(
    t.date || t.loanInstallmentDate || t.mfInstallmentDate || t.chitInstallmentDate || t.bondPayoutDate || ''
  ).slice(0, 10);
}

export function isCalcTransaction(t: Pick<Transaction, 'approvalStatus' | 'status'>): boolean {
  if (String(t.status || '').trim().toLowerCase() === 'deleted') return false;
  const st = String(t.approvalStatus || '').trim().toLowerCase();
  return st !== 'pending' && st !== 'rejected';
}

export function isDailyTaskDoneOn(
  task: Pick<DailyTask, 'completed' | 'completedOn'>,
  dateISO: string
): boolean {
  if (task.completedOn) return task.completedOn === dateISO;
  return Boolean(task.completed);
}

export function calcGroceryLineTotal(
  priceRaw?: string | number,
  qtyRaw?: string | number
): number {
  const p = parseFloat(String(priceRaw ?? '').replace(/,/g, '').trim());
  if (!Number.isFinite(p) || p <= 0) return 0;
  const qStr = String(qtyRaw ?? '').trim();
  if (!qStr) return p;
  const match = qStr.replace(/,/g, '').match(/^-?\d+(?:\.\d+)?/);
  const q = match ? parseFloat(match[0]) : 1;
  return Number.isFinite(q) && q > 0 ? p * q : 0;
}

export interface HoldingValuation {
  invested: number;
  livePrice: number;
  marketValue: number;
  pnl: number;
  pnlPct: number;
  units?: number;
  avgCost?: number;
}

export function normalizeExchange(exchange?: string): string {
  const ex = String(exchange || '').trim().toUpperCase();
  if (!ex || ex === 'NSE_EQ' || ex === 'NSE_CM') return 'NSE';
  if (ex === 'BSE_EQ' || ex === 'BSE_CM') return 'BSE';
  return ex;
}

export function stockValuation(p: PortfolioItem): HoldingValuation {
  const qty = Math.max(0, Number(p.quantity) || 0);
  const avg = Math.max(0, Number(p.avgCost) || 0);
  const invested = qty * avg;
  const rawLive = Number(p.livePrice) || 0;
  const livePrice = rawLive > 0 ? rawLive : avg;
  const mvRaw = Number(p.marketValue) || 0;
  const marketValue = rawLive > 0 ? qty * rawLive : mvRaw > 0 ? mvRaw : qty * livePrice;
  const rawPnl = marketValue - invested;
  const pnl = Math.abs(rawPnl) < 0.005 ? 0 : rawPnl;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return { invested, livePrice, marketValue, pnl, pnlPct, units: qty, avgCost: avg };
}

function extractPortfolioBrokerTag(notes?: string): string {
  const m = String(notes || '').match(/synced from\s+([a-z0-9_-]+)/i);
  return m ? m[1].trim().toLowerCase() : '';
}

export function dedupePortfolioHoldings(items: PortfolioItem[]): PortfolioItem[] {
  const bySymbol = new Map<string, PortfolioItem[]>();
  for (const item of items) {
    if (!item) continue;
    // Bonds belong in the Bonds portfolio, not Direct Equity Stocks
    if (String(item.assetType || '').trim().toLowerCase() === 'bond') continue;
    const symKey = String(item.symbol || item.name || item.id).trim().toUpperCase();
    if (!symKey) continue;
    const group = bySymbol.get(symKey) || [];
    group.push(item);
    bySymbol.set(symKey, group);
  }

  const scoreItem = (p: PortfolioItem): number => {
    const qty = Math.max(0, Number(p.quantity) || 0);
    const avg = Math.max(0, Number(p.avgCost) || 0);
    const live = Math.max(0, Number(p.livePrice) || 0);
    const val = stockValuation(p);
    let score = 0;
    if (live > 0 && Math.abs(live - avg) > 0.005) score += 100;
    else if (Math.abs(val.pnl) > 0.01) score += 90;
    if (extractPortfolioBrokerTag(p.notes)) score += 30;
    if (live > 0) score += 10;
    if (qty > 0) score += 5;
    return score;
  };

  const result: PortfolioItem[] = [];
  for (const [, group] of bySymbol) {
    if (group.length === 1) {
      result.push(group[0]);
      continue;
    }
    const sorted = [...group].sort((a, b) => {
      const diffScore = scoreItem(b) - scoreItem(a);
      if (diffScore !== 0) return diffScore;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
    const kept: PortfolioItem[] = [];
    for (const candidate of sorted) {
      const candQty = Math.max(0, Number(candidate.quantity) || 0);
      const candAvg = Math.max(0, Number(candidate.avgCost) || 0);
      const candBroker = extractPortfolioBrokerTag(candidate.notes);
      const candHasLive = Math.abs(stockValuation(candidate).pnl) > 0.01;
      const isDup = kept.some((existing) => {
        const exQty = Math.max(0, Number(existing.quantity) || 0);
        const exAvg = Math.max(0, Number(existing.avgCost) || 0);
        const exBroker = extractPortfolioBrokerTag(existing.notes);
        const sameQtyAndAvg =
          Math.abs(candQty - exQty) <= 0.01 && Math.abs(candAvg - exAvg) <= 0.5;
        if (sameQtyAndAvg) return true;
        if (!candBroker || !exBroker || candBroker === exBroker) return true;
        if (!candHasLive) return true;
        return false;
      });
      if (!isDup) {
        kept.push(candidate);
      }
    }
    result.push(...kept);
  }
  return result;
}

export function mfValuation(m: MFItem, transactions?: Transaction[]): HoldingValuation {
  const rawUnits = Math.max(0, Number(m.units) || 0);
  const rawAvg = Math.max(0, Number(m.avgCost) || 0);
  const invRaw = Math.max(0, Number(m.invested) || 0);
  const storedInvested = invRaw > 0 ? invRaw : rawUnits * rawAvg;
  const liveRaw = Number(m.livePrice) || 0;

  let units = rawUnits;
  let invested = storedInvested;
  let missingInvested = 0;

  if (transactions) {
    const sched = mfSchedule(m, transactions);
    let contribTotal = 0;
    if (m.contributions) {
      try {
        const parsed = JSON.parse(m.contributions);
        if (Array.isArray(parsed)) {
          contribTotal = parsed.reduce((s, c) => s + Math.max(0, Number(c?.amount) || 0), 0);
        }
      } catch {
        // ignore invalid contributions JSON
      }
    }
    const recordedFlow = Math.max(0, sched.totalPaid - sched.totalWithdrawn + contribTotal);
    const refNav =
      liveRaw > 0
        ? liveRaw
        : rawAvg > 0
          ? rawAvg
          : rawUnits > 0 && storedInvested > 0
            ? storedInvested / rawUnits
            : 0;

    if (
      m.valuationMode === 'live' &&
      rawUnits > 0 &&
      refNav > 0 &&
      storedInvested > 0 &&
      sched.installmentsPaidCount >= 2 &&
      rawUnits * refNav < storedInvested * 0.45
    ) {
      units = storedInvested / refNav;
    }

    if (recordedFlow > storedInvested + 0.01) {
      missingInvested = recordedFlow - storedInvested;
      invested = recordedFlow;
      if (refNav > 0) {
        const baseUnits =
          units > 0 ? units : storedInvested > 0 ? storedInvested / refNav : 0;
        units = baseUnits + missingInvested / refNav;
      }
    }
  }

  const avgCost = units > 0 && invested > 0 ? invested / units : rawAvg;
  const livePrice = liveRaw > 0 ? liveRaw : avgCost;
  const mvRaw = Number(m.marketValue) || 0;
  const marketValue =
    m.valuationMode === 'manual' && mvRaw > 0
      ? mvRaw + missingInvested
      : units > 0 && livePrice > 0
        ? units * livePrice
        : m.valuationMode === 'actual' && mvRaw > 0
          ? mvRaw + missingInvested
          : invested;
  const pnl = marketValue - invested;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return { invested, livePrice, marketValue, pnl, pnlPct, units, avgCost };
}

export function etfValuation(e: ETFItem): HoldingValuation {
  const qty = Math.max(0, Number(e.quantity) || 0);
  const avg = Math.max(0, Number(e.avgCost) || 0);
  const invested = qty * avg;
  const rawLive = Number(e.livePrice) || 0;
  const livePrice = rawLive > 0 ? rawLive : avg;
  const mvRaw = Number(e.marketValue) || 0;
  const marketValue = rawLive > 0 ? qty * rawLive : mvRaw > 0 ? mvRaw : qty * livePrice;
  const rawPnl = marketValue - invested;
  const pnl = Math.abs(rawPnl) < 0.005 ? 0 : rawPnl;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return { invested, livePrice, marketValue, pnl, pnlPct };
}

export function isAnimalExpenseTransaction(
  t: Pick<Transaction, 'type' | 'category'> & Partial<Pick<Transaction, 'subcategory' | 'notes'>>
): boolean {
  if (t.type === 'Income' || t.type === 'Transfer') return false;
  const catLower = String(t.category || '').trim().toLowerCase();
  const subLower = String(t.subcategory || '').trim().toLowerCase();
  const notesStr = String(t.notes || '');
  return (
    catLower === 'animal expense' ||
    catLower === 'animal expenses' ||
    catLower === 'livestock expense' ||
    catLower === 'livestock expenses' ||
    catLower === 'animal register' ||
    catLower.startsWith('livestock') ||
    subLower.includes('animal expense') ||
    subLower.includes('animal register') ||
    subLower.includes('animal id:') ||
    /\[Farm Entry:/i.test(notesStr)
  );
}

export function isFarmTransaction(t: Transaction): boolean {
  const catLower = String(t.category || '').trim().toLowerCase();
  const subLower = String(t.subcategory || '').trim().toLowerCase();
  return (
    t.category === 'Farm Income' ||
    t.category === 'Farm Expense' ||
    t.category === 'Cow Milk Sale' ||
    catLower === 'farm income' ||
    catLower === 'farm expense' ||
    catLower === 'cow milk sale' ||
    catLower === 'animal expense' ||
    catLower === 'animal expenses' ||
    catLower === 'livestock expense' ||
    catLower === 'livestock expenses' ||
    catLower === 'animal register' ||
    catLower.startsWith('livestock') ||
    subLower.includes('farm') ||
    subLower.includes('animal expense') ||
    subLower.includes('animal register') ||
    subLower.includes('animal id:') ||
    /\[Farm Entry:/i.test(String(t.notes || ''))
  );
}

export function isOwnerPrivate(t: Transaction): boolean {
  return t.visibility === 'Only me';
}

export function isMutualFundOutflow(
  t: Pick<Transaction, 'type' | 'category'> & Partial<Pick<Transaction, 'mfId'>>
): boolean {
  if (t.type === 'Income' || t.type === 'Transfer') return false;
  const catLower = String(t.category || '').trim().toLowerCase();
  if (catLower === 'mutual fund swp') return false;
  if (
    catLower === 'mutual fund' ||
    catLower === 'mutual fund sip' ||
    catLower === 'mutual fund lumpsum'
  ) {
    return true;
  }
  return Boolean(t.mfId && t.type === 'Investment');
}

export function getOutflowBucket(
  t: Pick<Transaction, 'type' | 'category'> &
    Partial<Pick<Transaction, 'mfId' | 'chitId' | 'bondId' | 'subcategory' | 'notes'>>
): 'expense' | 'loan' | 'investment' | 'excluded' {
  if (t.type === 'Income' || t.type === 'Transfer') return 'excluded';
  const catLower = String(t.category || '').trim().toLowerCase();
  if (
    catLower === 'mutual fund swp' ||
    catLower === 'chit fund payout' ||
    catLower === 'bond redemption' ||
    catLower === 'bond interest'
  ) {
    return 'excluded';
  }
  if (
    t.type === 'Loan Payment' ||
    catLower === 'loan emi' ||
    catLower === 'loan interest' ||
    catLower === 'loan foreclosure' ||
    catLower === 'loan payment'
  ) {
    return 'loan';
  }
  if (isAnimalExpenseTransaction(t)) return 'expense';
  if (t.type === 'Investment') return 'investment';
  if (t.type === 'Expense') return 'expense';
  return 'excluded';
}

export function isExpenseOutflow(
  t: Pick<Transaction, 'type' | 'category'> &
    Partial<Pick<Transaction, 'mfId' | 'chitId' | 'bondId' | 'subcategory' | 'notes'>>
): boolean {
  return getOutflowBucket(t) !== 'excluded';
}

const NON_EXPENSE_CAPITAL_CATEGORIES = new Set([
  'stocks / share market',
  'fixed deposit',
  'provident fund (pf)',
  'gold',
  'bonds',
  'bond purchase',
  'mutual fund',
  'mutual fund lumpsum',
  'other investment',
  'credit card bill payment',
]);

export function txBudgetDate(
  t: Pick<Transaction, 'date'> &
    Partial<Pick<Transaction, 'loanInstallmentDate' | 'mfInstallmentDate' | 'chitInstallmentDate' | 'bondPayoutDate'>>
): string {
  return String(
    t.loanInstallmentDate || t.mfInstallmentDate || t.chitInstallmentDate || t.date || t.bondPayoutDate || ''
  ).slice(0, 10);
}

export function isMonthlyBudgetOutflow(
  t: Pick<Transaction, 'type' | 'category'> &
    Partial<Pick<Transaction, 'mfId' | 'chitId' | 'bondId' | 'subcategory' | 'notes'>>,
  budgetMap?: BudgetMap
): boolean {
  if (!isExpenseOutflow(t)) return false;
  const cat = String(t.category || '').trim();
  const catLower = cat.toLowerCase();
  if (budgetMap && (Number(budgetMap[cat]) || 0) > 0) return true;
  if (isAnimalExpenseTransaction(t)) return true;
  if (NON_EXPENSE_CAPITAL_CATEGORIES.has(catLower)) {
    return false;
  }
  if (t.type === 'Expense' || t.type === 'Loan Payment') return true;
  if (catLower === 'mutual fund sip' || catLower === 'chit fund' || catLower === 'etf sip') return true;
  return false;
}

function extractPaymentTags(rawNotes: string): {
  paidBy: string;
  fromWhom: string;
  via: string;
  cleanNotes: string;
} {
  const raw = String(rawNotes || '');
  let paidBy = '';
  let fromWhom = '';
  let via = '';
  const metaBrackets: string[] = [];

  for (const match of raw.matchAll(/\[([^\]]+)\]/g)) {
    const inner = match[1];
    const parts = inner.split('|').map((s) => s.trim());
    let hasMetaToken = false;
    for (const part of parts) {
      const lower = part.toLowerCase();
      if (lower.startsWith('paid by:')) {
        const val = part.slice(8).trim();
        if (val && !paidBy) paidBy = val;
        hasMetaToken = true;
      } else if (lower.startsWith('from/to:')) {
        const val = part.slice(8).trim();
        if (val && !fromWhom) fromWhom = val;
        hasMetaToken = true;
      } else if (lower.startsWith('by:')) {
        const val = part.slice(3).trim();
        if (val && !via) via = val;
        hasMetaToken = true;
      }
    }
    if (hasMetaToken) {
      metaBrackets.push(match[0]);
    }
  }

  if (!paidBy) {
    const bareMatch = raw.match(/(?:^|\n|\|)\s*paid by:\s*([^|\n\]]+)/i);
    if (bareMatch) paidBy = bareMatch[1].trim();
  }

  let clean = raw;
  for (const b of metaBrackets) {
    clean = clean.replace(b, '');
  }
  clean = stripAnimalOverridesTag(clean)
    .replace(/\[(?:MF|Loan|Renewal|Chit|Dividend|Bond|TDS):[^\]]+\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();

  return { paidBy, fromWhom, via, cleanNotes: clean };
}

function collectOwnerAndFamilyIdentifiers(settings?: Partial<LedgerSettings> | null) {
  const ownerIds = new Set<string>(['me', 'owner', 'self', 'my', 'primary account']);
  const familyIds = new Set<string>([
    'household',
    'household / joint',
    'joint',
    'family',
    'shared',
  ]);

  const addId = (set: Set<string>, raw?: string | null) => {
    const clean = String(raw || '').trim().toLowerCase();
    if (!clean) return;
    set.add(clean);
    if (clean.includes('@')) {
      const local = clean.split('@')[0].trim();
      if (local) set.add(local);
    }
  };

  addId(ownerIds, settings?.ownerProfile?.name);
  addId(ownerIds, settings?.ownerEmail);
  addId(ownerIds, settings?.ownerProfile?.email);
  const ownerDisplay = ownerDisplayName(settings);
  if (ownerDisplay) addId(ownerIds, ownerDisplay);

  const ownerEmailLower = String(settings?.ownerEmail || '').trim().toLowerCase();
  const familyFirstNames = new Set<string>();
  for (const m of settings?.familyMembers || []) {
    const mEmail = String(m.email || '').trim().toLowerCase();
    if (mEmail && mEmail === ownerEmailLower) continue;
    addId(familyIds, m.name);
    addId(familyIds, m.email);
    const first = String(m.name || '').trim().toLowerCase().split(/\s+/)[0];
    if (first && first.length >= 3) familyFirstNames.add(first);
  }
  for (const rawEmail of settings?.accessEmails || []) {
    const clean = String(rawEmail || '').trim().toLowerCase();
    if (!clean || clean === ownerEmailLower) continue;
    addId(familyIds, clean);
  }

  // Also match owner's first name (e.g. "Santheep" for "Santheep S") when unambiguous
  const ownerFirst = String(ownerDisplay || '').trim().toLowerCase().split(/\s+/)[0];
  if (
    ownerFirst &&
    ownerFirst.length >= 3 &&
    !familyIds.has(ownerFirst) &&
    !familyFirstNames.has(ownerFirst)
  ) {
    ownerIds.add(ownerFirst);
  }

  // Also add unambiguous family first names (>= 3 chars) that don't collide with owner or other members
  const firstCounts = new Map<string, number>();
  for (const m of settings?.familyMembers || []) {
    const mEmail = String(m.email || '').trim().toLowerCase();
    if (mEmail && mEmail === ownerEmailLower) continue;
    const first = String(m.name || '').trim().toLowerCase().split(/\s+/)[0];
    if (first && first.length >= 3) {
      firstCounts.set(first, (firstCounts.get(first) || 0) + 1);
    }
  }
  for (const [first, cnt] of firstCounts.entries()) {
    if (cnt === 1 && !ownerIds.has(first) && first !== ownerFirst) {
      familyIds.add(first);
    }
  }

  return { ownerIds, familyIds, ownerDisplay };
}

export function buildPayerOptions(
  settings?: Partial<LedgerSettings> | null,
  currentUserEmail?: string
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const push = (val?: string | null) => {
    const trimmed = String(val || '').trim();
    if (!trimmed) return;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    out.push(trimmed);
  };

  const ownerName = ownerDisplayName(settings);
  push(ownerName);

  const ownerEmailLower = String(settings?.ownerEmail || '').trim().toLowerCase();
  const memberByEmail = new Map<string, string>();
  for (const m of settings?.familyMembers || []) {
    const emailLower = String(m.email || '').trim().toLowerCase();
    const label = m.name?.trim() || (emailLower.includes('@') ? emailLower.split('@')[0] : emailLower);
    if (emailLower) memberByEmail.set(emailLower, label);
    if (!emailLower || emailLower !== ownerEmailLower) {
      push(label);
    }
  }

  for (const rawEmail of settings?.accessEmails || []) {
    const emailLower = String(rawEmail || '').trim().toLowerCase();
    if (!emailLower || emailLower === ownerEmailLower) continue;
    const mapped = memberByEmail.get(emailLower) || (emailLower.includes('@') ? emailLower.split('@')[0] : emailLower);
    push(mapped);
  }

  const curLower = String(currentUserEmail || '').trim().toLowerCase();
  if (curLower && curLower !== ownerEmailLower) {
    const mapped = memberByEmail.get(curLower) || (curLower.includes('@') ? curLower.split('@')[0] : curLower);
    push(mapped);
  }

  push('Household / Joint');
  return out;
}

function resolvePayerDisplayName(
  raw: string,
  settings?: Partial<LedgerSettings> | null
): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const lower = trimmed.toLowerCase();
  const local = lower.includes('@') ? lower.split('@')[0].trim() : lower;
  const { ownerIds, ownerDisplay } = collectOwnerAndFamilyIdentifiers(settings);

  if (ownerIds.has(lower) || ownerIds.has(local)) {
    return ownerDisplay;
  }

  if (lower === 'household' || lower === 'household / joint' || lower === 'joint' || lower === 'family' || lower === 'shared') {
    return 'Household / Joint';
  }

  const ownerEmailLower = String(settings?.ownerEmail || '').trim().toLowerCase();
  const nonOwnerMembers = (settings?.familyMembers || []).filter((m) => {
    const mEmail = String(m.email || '').trim().toLowerCase();
    return !mEmail || mEmail !== ownerEmailLower;
  });

  for (const m of nonOwnerMembers) {
    const mEmail = String(m.email || '').trim().toLowerCase();
    if (mEmail && (lower === mEmail || local === mEmail.split('@')[0])) {
      return m.name?.trim() || (mEmail.includes('@') ? mEmail.split('@')[0] : mEmail);
    }
    if (m.name?.trim() && lower === m.name.trim().toLowerCase()) {
      return m.name.trim();
    }
  }

  // Fallback: match unique family member first name (>= 3 chars)
  const firstMatches = nonOwnerMembers.filter((m) => {
    const first = String(m.name || '').trim().toLowerCase().split(/\s+/)[0];
    return first && first.length >= 3 && first === lower;
  });
  if (firstMatches.length === 1) {
    return firstMatches[0].name.trim();
  }

  if (trimmed.includes('@')) {
    return trimmed.split('@')[0];
  }
  return trimmed;
}

export function getTransactionPayer(
  tx: Pick<Transaction, 'notes' | 'addedBy' | 'paymentMethod'> & Partial<Pick<Transaction, 'visibility'>>,
  settings?: Partial<LedgerSettings> | null
): string {
  const { paidBy } = extractPaymentTags(String(tx.notes || ''));
  if (paidBy) {
    return resolvePayerDisplayName(paidBy, settings) || paidBy;
  }
  if (tx.addedBy?.trim()) {
    return resolvePayerDisplayName(tx.addedBy, settings) || tx.addedBy.trim();
  }
  if (tx.visibility === 'Only me') {
    return ownerDisplayName(settings);
  }
  return 'Household / Joint';
}

export function getTransactionPayerScope(
  tx: Pick<Transaction, 'notes' | 'addedBy' | 'visibility' | 'type' | 'category'> & Partial<Pick<Transaction, 'mfId'>>,
  settings?: Partial<LedgerSettings> | null
): 'my' | 'family' {
  if (tx.visibility === 'Only me') return 'my';

  const { ownerIds, familyIds } = collectOwnerAndFamilyIdentifiers(settings);
  const { paidBy: explicitPaidBy } = extractPaymentTags(String(tx.notes || ''));

  if (explicitPaidBy) {
    const pNorm = explicitPaidBy.toLowerCase();
    const pLocal = pNorm.includes('@') ? pNorm.split('@')[0].trim() : pNorm;
    if (familyIds.has(pNorm) || familyIds.has(pLocal)) return 'family';
    if (ownerIds.has(pNorm) || ownerIds.has(pLocal)) return 'my';
    if (pNorm.includes('household') || pNorm.includes('family') || pNorm.includes('joint')) {
      return 'family';
    }
    return 'family';
  }

  const addedNorm = String(tx.addedBy || '').trim().toLowerCase();
  const addedLocal = addedNorm.includes('@') ? addedNorm.split('@')[0].trim() : addedNorm;
  if (addedNorm && (familyIds.has(addedNorm) || familyIds.has(addedLocal))) {
    return 'family';
  }
  if (addedNorm && (ownerIds.has(addedNorm) || ownerIds.has(addedLocal))) {
    return 'my';
  }
  if (addedNorm) {
    return 'family';
  }

  const catLower = String(tx.category || '').trim().toLowerCase();
  const isLoanTx =
    tx.type === 'Loan Payment' ||
    catLower === 'loan emi' ||
    catLower === 'loan interest' ||
    catLower === 'loan foreclosure' ||
    catLower === 'loan payment';
  const isMfTx = isMutualFundOutflow(tx);
  const isChitTx = catLower === 'chit fund';
  const isBondTx = catLower === 'bond purchase' || catLower === 'bonds';

  if (isLoanTx || isMfTx || isChitTx || isBondTx) {
    return 'my';
  }

  return 'family';
}

export function findMemberBudgetKey(
  memberBudgets: Record<string, BudgetMap> | undefined,
  memberName: string,
  settings?: Partial<LedgerSettings> | null
): string | null {
  if (!memberBudgets || !memberName.trim()) return null;
  if (memberBudgets[memberName]) return memberName;
  const targetLower = memberName.trim().toLowerCase();
  const targetResolved = resolvePayerDisplayName(memberName, settings).toLowerCase();
  for (const key of Object.keys(memberBudgets)) {
    const keyLower = key.trim().toLowerCase();
    if (keyLower === targetLower) return key;
    if (targetResolved && resolvePayerDisplayName(key, settings).toLowerCase() === targetResolved) {
      return key;
    }
  }
  return null;
}

export function getMemberBudgetMap(
  settings: Partial<LedgerSettings> | null | undefined,
  memberName: string
): BudgetMap {
  const memberBudgets = settings?.memberBudgets;
  const matchedKey = findMemberBudgetKey(memberBudgets, memberName, settings);
  if (!matchedKey || !memberBudgets) return {};
  return memberBudgets[matchedKey] || {};
}

export function getAllMemberBudgetTotal(memberBudgets?: Record<string, BudgetMap>): number {
  if (!memberBudgets) return 0;
  let total = 0;
  for (const bMap of Object.values(memberBudgets)) {
    if (!bMap || typeof bMap !== 'object') continue;
    for (const v of Object.values(bMap)) {
      total += Math.max(0, Number(v) || 0);
    }
  }
  return total;
}

export function getMergedFamilyBudgetMap(
  familyBudgets?: BudgetMap,
  memberBudgets?: Record<string, BudgetMap>
): BudgetMap {
  const merged: BudgetMap = {};
  for (const [cat, amt] of Object.entries(familyBudgets || {})) {
    const num = Math.max(0, Number(amt) || 0);
    if (num > 0) merged[cat] = (merged[cat] || 0) + num;
  }
  for (const bMap of Object.values(memberBudgets || {})) {
    if (!bMap || typeof bMap !== 'object') continue;
    for (const [cat, amt] of Object.entries(bMap)) {
      const num = Math.max(0, Number(amt) || 0);
      if (num > 0) merged[cat] = (merged[cat] || 0) + num;
    }
  }
  return merged;
}

export function getBudgetMemberNames(
  settings?: Partial<LedgerSettings> | null,
  transactions: Array<Pick<Transaction, 'notes' | 'addedBy' | 'paymentMethod' | 'visibility' | 'type' | 'category'>> = []
): Array<{ name: string; roleLabel: string }> {
  const ownerEmailLower = String(settings?.ownerEmail || '').trim().toLowerCase();
  const ownerDisplayLower = ownerDisplayName(settings).trim().toLowerCase();
  const seen = new Map<string, { name: string; roleLabel: string }>();

  const push = (rawName: string, roleLabel: string) => {
    const clean = String(rawName || '').trim();
    if (!clean) return;
    const resolved = resolvePayerDisplayName(clean, settings) || clean;
    const low = resolved.toLowerCase();
    if (
      low === ownerDisplayLower ||
      low === 'household / joint' ||
      low === 'household' ||
      low === 'family' ||
      low === 'shared'
    ) {
      return;
    }
    if (!seen.has(low)) {
      seen.set(low, { name: resolved, roleLabel });
    }
  };

  for (const m of settings?.familyMembers || []) {
    const mEmail = String(m.email || '').trim().toLowerCase();
    if (mEmail && mEmail === ownerEmailLower) continue;
    const label = m.name?.trim() || (mEmail.includes('@') ? mEmail.split('@')[0] : mEmail);
    if (label) push(label, m.relationship?.trim() || 'Family Member');
  }

  for (const rawEmail of settings?.accessEmails || []) {
    const clean = String(rawEmail || '').trim().toLowerCase();
    if (!clean || clean === ownerEmailLower) continue;
    const label = clean.includes('@') ? clean.split('@')[0] : clean;
    if (label) push(label, 'Family Access');
  }

  for (const memberKey of Object.keys(settings?.memberBudgets || {})) {
    push(memberKey, 'Family Member');
  }

  for (const tx of transactions) {
    if (getTransactionPayerScope(tx, settings) !== 'family') continue;
    const payer = getTransactionPayer(tx, settings);
    if (payer && payer !== 'Household / Joint') {
      push(payer, 'Recorded Payer');
    }
  }

  return Array.from(seen.values());
}

// --- Loan Calculations ---
export function calcEMI(principal: number, ratePct: number, tenureMonths: number): number {
  const p = Number(principal) || 0;
  const n = Math.max(1, Number(tenureMonths) || 1);
  const monthlyRate = (Number(ratePct) || 0) / 12 / 100;
  if (monthlyRate <= 0) return p / n;
  const factor = Math.pow(1 + monthlyRate, n);
  return (p * monthlyRate * factor) / (factor - 1);
}

export function loanDueDateForMonth(loan: Loan, year: number, monthIndex0: number): Date {
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const day = Math.min(Math.max(1, Number(loan.dueDay) || 5), daysInMonth);
  return new Date(year, monthIndex0, day);
}

export function loanNextDueDate(loan: Loan, fromDate = new Date(), paidMonths?: Set<string>): Date {
  const today = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const thisMonthDue = loanDueDateForMonth(loan, today.getFullYear(), today.getMonth());
  let year = today.getFullYear();
  let monthOffset = thisMonthDue >= today ? today.getMonth() : today.getMonth() + 1;
  let candidate = loanDueDateForMonth(loan, year, monthOffset);
  if (paidMonths && paidMonths.size > 0) {
    let guard = 0;
    while (paidMonths.has(monthKey(localDateISO(candidate))) && guard < 24) {
      guard += 1;
      monthOffset += 1;
      candidate = loanDueDateForMonth(loan, year, monthOffset);
    }
  }
  return candidate;
}

export function formatPaymentMetaNote(meta: {
  paidBy?: string;
  fromWhom?: string;
  paymentMethod?: string;
  notes?: string;
}): string {
  const tokens = [
    meta.paidBy?.trim() ? `Paid by: ${meta.paidBy.trim()}` : '',
    meta.fromWhom?.trim() ? `From/To: ${meta.fromWhom.trim()}` : '',
    meta.paymentMethod?.trim() ? `By: ${meta.paymentMethod.trim()}` : '',
  ].filter(Boolean);
  const tag = tokens.length ? `[${tokens.join(' | ')}]` : '';
  const extra = String(meta.notes || '')
    .replace(/\[((?:Paid by|From\/To|By):[^\]]+)\]/gi, '')
    .trim();
  return [tag, extra].filter(Boolean).join(' ');
}

export function rebuildNotesWithPaymentMeta(
  originalNotes: string,
  meta: {
    paidBy?: string;
    fromWhom?: string;
    paymentMethod?: string;
    cleanNotes?: string;
  }
): string {
  const raw = String(originalNotes || '');
  const preservedTags: string[] = [];
  const structuredTagRegex =
    /\[(?:Farm Entry|AnimalOverrides|MF|Loan|Renewal|Chit|Dividend|Bond|TDS):[^\]]+\]/gi;
  for (const m of raw.matchAll(structuredTagRegex)) {
    const tag = m[0];
    if (
      !String(meta.cleanNotes || '').includes(tag) &&
      !preservedTags.includes(tag)
    ) {
      preservedTags.push(tag);
    }
  }
  const paymentFormatted = formatPaymentMetaNote({
    paidBy: meta.paidBy,
    fromWhom: meta.fromWhom,
    paymentMethod: meta.paymentMethod,
    notes: meta.cleanNotes,
  });
  return [paymentFormatted, ...preservedTags].filter(Boolean).join(' ').trim();
}

export function parsePaymentMetaNote(
  tx: Pick<Transaction, 'notes' | 'addedBy' | 'paymentMethod'> & Partial<Pick<Transaction, 'visibility'>>,
  settings?: Partial<LedgerSettings> | null
): {
  paidBy: string;
  fromWhom: string;
  via: string;
  cleanNotes: string;
} {
  const { paidBy, fromWhom, via, cleanNotes } = extractPaymentTags(String(tx.notes || ''));
  const rawPaidBy = paidBy || tx.addedBy || '';
  const resolvedPaidBy = rawPaidBy
    ? resolvePayerDisplayName(rawPaidBy, settings) || rawPaidBy
    : tx.visibility === 'Only me'
      ? ownerDisplayName(settings)
      : 'Household / Joint';
  const resolvedFromWhom =
    fromWhom && ['owner', 'me', 'self', 'primary account'].includes(fromWhom.toLowerCase())
      ? resolvePayerDisplayName(fromWhom, settings) || fromWhom
      : fromWhom;
  return {
    paidBy: resolvedPaidBy,
    fromWhom: resolvedFromWhom || '—',
    via: via || tx.paymentMethod || 'Cash',
    cleanNotes,
  };
}

export function cardMatchesOwner(
  card: CardConfig,
  settings?: Partial<LedgerSettings> | null
): boolean {
  const cEmail = String(card.ownerEmail || '').trim().toLowerCase();
  const cName = String(card.ownerName || '').trim().toLowerCase();
  if (!cEmail && !cName) return true;
  const { ownerIds } = collectOwnerAndFamilyIdentifiers(settings);
  if (cEmail) {
    const cLocal = cEmail.includes('@') ? cEmail.split('@')[0] : cEmail;
    if (ownerIds.has(cEmail) || ownerIds.has(cLocal)) return true;
    const matchedFamily = (settings?.familyMembers || []).some((m) => {
      const mEmail = String(m.email || '').trim().toLowerCase();
      return mEmail && mEmail === cEmail;
    });
    if (matchedFamily) return false;
  }
  if (cName) {
    if (ownerIds.has(cName)) return true;
    const matchedFamily = (settings?.familyMembers || []).some((m) => {
      const mName = String(m.name || '').trim().toLowerCase();
      return mName && mName === cName;
    });
    if (matchedFamily) return false;
  }
  return !cEmail && !cName;
}

export function cardMatchesMember(
  card: CardConfig,
  member: Pick<LedgerSettings['familyMembers'][number], 'email' | 'name'>
): boolean {
  const cEmail = String(card.ownerEmail || '').trim().toLowerCase();
  const cName = String(card.ownerName || '').trim().toLowerCase();
  const mEmail = String(member.email || '').trim().toLowerCase();
  const mName = String(member.name || '').trim().toLowerCase();
  if (cEmail && mEmail && cEmail === mEmail) return true;
  if (cName && mName && cName === mName) return true;
  return false;
}

export function loanMatchingTransactions(loan: Loan, transactions: Transaction[]): Transaction[] {
  const loanIdNorm = String(loan.id || '').trim().toLowerCase();
  const loanNameNorm = String(loan.name || '').trim().toLowerCase();

  return transactions
    .filter((t) => {
      if (!isCalcTransaction(t)) return false;
      const catNorm = String(t.category || '').trim().toLowerCase();
      const txLoanId = String(t.loanId || '').trim().toLowerCase();
      const isLoanTx =
        t.type === 'Loan Payment' ||
        (Boolean(loanIdNorm) && txLoanId === loanIdNorm) ||
        catNorm === 'loan emi' ||
        catNorm === 'loan interest' ||
        catNorm === 'loan foreclosure' ||
        catNorm === 'loan payment';
      if (!isLoanTx) return false;
      if (txLoanId) return txLoanId === loanIdNorm;
      if (!loanNameNorm) return false;
      const subNorm = String(t.subcategory || '').trim().toLowerCase();
      const notesNorm = String(t.notes || '').trim().toLowerCase();
      if (subNorm === loanNameNorm) return true;
      if (notesNorm.includes(`[loan: ${loanNameNorm}]`)) return true;
      if (!notesNorm.includes('[loan:') && notesNorm.includes(loanNameNorm)) return true;
      return false;
    })
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

export interface LoanScheduleSummary {
  payment: number;
  totalPayable: number;
  totalInterest: number;
  interestDue: number;
  annualRate: number;
  principalPaid: number;
  interestPaid: number;
  totalPaid: number;
  balance: number;
  nextDue: Date;
  dueInDays: number;
  installmentsPaidCount: number;
  progressPct: number;
}

export function loanSchedule(loan: Loan, transactions: Transaction[]): LoanScheduleSummary {
  const principal = Math.max(0, Number(loan.principal) || 0);
  const annualRate = Number(loan.loanMode === 'Renewable - interest only' ? loan.renewalRate || loan.rate : loan.rate) || 0;
  const tenure = Math.max(1, Number(loan.tenureMonths) || 12);
  const computedEmi = loan.manualEMI && loan.manualEMI > 0 ? loan.manualEMI : calcEMI(principal, annualRate, tenure);

  const matchingTx = loanMatchingTransactions(loan, transactions);

  const totalPaid = matchingTx.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const foreclosureTxPaid = matchingTx
    .filter((t) => String(t.category || '').trim().toLowerCase() === 'loan foreclosure')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const monthlyRate = annualRate / 12 / 100;

  const paidMonths = new Set(
    matchingTx
      .filter((t) => String(t.category || '').trim().toLowerCase() !== 'loan foreclosure')
      .map((t) => monthKey(t.loanInstallmentDate || t.date))
      .filter(Boolean)
  );

  if (loan.loanMode === 'Renewable - interest only') {
    const annualInterest = (principal * annualRate) / 100;
    const totalPayable = principal + annualInterest;
    const nonForeclosurePaid = totalPaid - foreclosureTxPaid;
    const interestPaid = Math.min(nonForeclosurePaid, annualInterest);
    const principalPaid = Math.min(principal, foreclosureTxPaid + Math.max(0, nonForeclosurePaid - interestPaid));
    const remaining = loan.loanStatus === 'Foreclosed' ? 0 : Math.max(0, principal - principalPaid);
    const monthlyInterest = (remaining * annualRate) / 100 / 12;
    const nextDue = loanNextDueDate(loan, new Date(), paidMonths);
    const today = new Date();
    const dueInDays = Math.ceil((nextDue.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
    return {
      payment: loan.loanStatus === 'Foreclosed' ? 0 : monthlyInterest,
      totalPayable,
      totalInterest: annualInterest,
      interestDue: loan.loanStatus === 'Foreclosed' ? 0 : monthlyInterest,
      annualRate,
      principalPaid,
      interestPaid,
      totalPaid,
      balance: remaining,
      nextDue,
      dueInDays,
      installmentsPaidCount: matchingTx.length,
      progressPct:
        loan.loanStatus === 'Foreclosed'
          ? 100
          : principal > 0
            ? Math.min(100, ((principal - remaining) / principal) * 100)
            : 0,
    };
  }

  // Standard EMI loan: chronological reducing-balance amortization
  const totalPayable = Math.max(0, roundCurrency(computedEmi * tenure));
  const totalInterest = Math.max(0, roundCurrency(totalPayable - principal));

  const chronologicalTx = [...matchingTx].sort((a, b) =>
    String(a.loanInstallmentDate || a.date || '').localeCompare(String(b.loanInstallmentDate || b.date || ''))
  );

  let runningPrincipal = principal;
  let principalPaid = 0;
  let interestPaid = 0;
  let lastRegularInterestMonth = '';

  for (const tx of chronologicalTx) {
    const amt = Math.max(0, Number(tx.amount) || 0);
    if (amt <= 0) continue;
    const catLower = String(tx.category || '').trim().toLowerCase();
    const txMonth = monthKey(tx.loanInstallmentDate || tx.date || '');

    if (catLower === 'loan foreclosure') {
      const pPart = Math.min(runningPrincipal, amt);
      principalPaid += pPart;
      runningPrincipal = Math.max(0, runningPrincipal - pPart);
      if (amt > pPart) {
        interestPaid += amt - pPart;
      }
      continue;
    }

    if (catLower === 'loan interest') {
      interestPaid += amt;
      if (txMonth) lastRegularInterestMonth = txMonth;
      continue;
    }

    // Charge monthly interest on current reducing principal once per installment month;
    // any additional payment in the same month reduces principal directly.
    const chargeInterestThisTx =
      monthlyRate > 0 && runningPrincipal > 0 && (!txMonth || txMonth !== lastRegularInterestMonth);
    const accruedInterest = chargeInterestThisTx ? roundCurrency(runningPrincipal * monthlyRate) : 0;
    const iPart = Math.min(amt, accruedInterest);
    const pPart = Math.min(runningPrincipal, Math.max(0, amt - iPart));

    interestPaid += iPart;
    principalPaid += pPart;
    runningPrincipal = Math.max(0, runningPrincipal - pPart);
    if (amt - iPart - pPart > 0) {
      interestPaid += amt - iPart - pPart;
    }
    if (chargeInterestThisTx && txMonth) {
      lastRegularInterestMonth = txMonth;
    }
  }

  principalPaid = roundCurrency(principalPaid);
  interestPaid = roundCurrency(interestPaid);
  const remainingPrincipalEst = Math.max(0, roundCurrency(runningPrincipal));

  let remaining = 0;
  if (loan.loanStatus !== 'Foreclosed' && remainingPrincipalEst > 0.01) {
    if (monthlyRate <= 0 || computedEmi <= 0) {
      remaining = remainingPrincipalEst;
    } else if (computedEmi > remainingPrincipalEst * monthlyRate) {
      let simBalance = remainingPrincipalEst;
      let simTotalDue = 0;
      const maxLoops = Math.max(tenure * 2, 600);
      for (let m = 0; m < maxLoops && simBalance > 0.01; m++) {
        const simInt = simBalance * monthlyRate;
        const payThisMonth = Math.min(computedEmi, simBalance + simInt);
        simTotalDue += payThisMonth;
        simBalance = Math.max(0, simBalance + simInt - payThisMonth);
      }
      remaining = roundCurrency(simTotalDue);
    } else {
      remaining = Math.max(0, roundCurrency(totalPayable - totalPaid));
    }
  }

  const nextDue = loanNextDueDate(loan, new Date(), paidMonths);
  const today = new Date();
  const dueInDays = Math.ceil((nextDue.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);

  return {
    payment: computedEmi,
    totalPayable,
    totalInterest,
    interestDue: loan.loanStatus === 'Foreclosed' || remaining <= 0 ? 0 : roundCurrency(remainingPrincipalEst * monthlyRate),
    annualRate,
    principalPaid,
    interestPaid,
    totalPaid: roundCurrency(totalPaid),
    balance: remaining,
    nextDue,
    dueInDays,
    installmentsPaidCount: matchingTx.length,
    progressPct:
      loan.loanStatus === 'Foreclosed'
        ? 100
        : totalPayable > 0
          ? Math.min(100, (principalPaid / Math.max(1, principal)) * 100)
          : 0,
  };
}

// --- Mutual Fund SIP Schedule & Transaction Matching ---
export function mfDueDayOf(mf: Pick<MFItem, 'dueDay' | 'startDate'>): number {
  const explicit = Number(mf.dueDay);
  if (Number.isFinite(explicit) && explicit >= 1 && explicit <= 31) {
    return Math.round(explicit);
  }
  const m = String(mf.startDate || '').match(/^\d{4}-\d{2}-(\d{2})$/);
  if (m) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) return d;
  }
  return 5;
}

export function mfDueDateForMonth(
  mf: Pick<MFItem, 'dueDay' | 'startDate'>,
  year: number,
  monthIndex0: number
): Date {
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const day = Math.min(Math.max(1, mfDueDayOf(mf)), daysInMonth);
  return new Date(year, monthIndex0, day);
}

export function mfNextDueDate(
  mf: Pick<MFItem, 'dueDay' | 'startDate'>,
  fromDate = new Date(),
  paidMonths?: Set<string>
): Date {
  const today = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const year = today.getFullYear();
  let monthOffset = today.getMonth();
  let candidate = mfDueDateForMonth(mf, year, monthOffset);

  if (paidMonths && paidMonths.size > 0) {
    if (paidMonths.has(monthKey(localDateISO(candidate)))) {
      let guard = 0;
      while (paidMonths.has(monthKey(localDateISO(candidate))) && guard < 24) {
        guard += 1;
        monthOffset += 1;
        candidate = mfDueDateForMonth(mf, year, monthOffset);
      }
      return candidate;
    }
    return candidate;
  }

  if (candidate < today) {
    candidate = mfDueDateForMonth(mf, year, monthOffset + 1);
  }
  return candidate;
}

export function mfMatchingTransactions(mf: MFItem, transactions: Transaction[]): Transaction[] {
  const mfIdNorm = String(mf.id || '').trim().toLowerCase();
  const mfNameNorm = String(mf.name || '').trim().toLowerCase();

  return transactions
    .filter((t) => {
      if (!isCalcTransaction(t)) return false;
      const catNorm = String(t.category || '').trim().toLowerCase();
      const txMfId = String(t.mfId || '').trim().toLowerCase();
      const isMfTx =
        (Boolean(mfIdNorm) && txMfId === mfIdNorm) ||
        t.type === 'Investment' ||
        catNorm.includes('mutual fund');
      if (!isMfTx) return false;
      if (txMfId) return txMfId === mfIdNorm;
      if (!mfNameNorm) return false;
      if (!catNorm.includes('mutual fund') && t.type !== 'Investment') return false;
      const subNorm = String(t.subcategory || '').trim().toLowerCase();
      const notesNorm = String(t.notes || '').trim().toLowerCase();
      if (subNorm === mfNameNorm) return true;
      if (notesNorm.includes(`[mf: ${mfNameNorm}]`)) return true;
      if (!notesNorm.includes('[mf:') && mfNameNorm.length >= 4 && notesNorm.includes(mfNameNorm)) return true;
      return false;
    })
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

export interface MFScheduleSummary {
  monthlySip: number;
  dueDay: number;
  tenureMonths: number;
  plannedTotal: number;
  totalPaid: number;
  totalWithdrawn: number;
  remainingTarget: number;
  remainingInstallments: number;
  installmentsPaidCount: number;
  paidThisMonth: boolean;
  paidThisMonthAmount: number;
  nextDue: Date;
  dueInDays: number;
  progressPct: number;
}

export function mfSchedule(mf: MFItem, transactions: Transaction[]): MFScheduleSummary {
  const monthlySip = mf.investmentType === 'Lumpsum' ? 0 : Math.max(0, Number(mf.monthlyAmount) || 0);
  const dueDay = mfDueDayOf(mf);
  const tenureMonths = Math.max(0, Number(mf.tenureMonths) || 0);
  const matchingTx = mfMatchingTransactions(mf, transactions);

  const swpTx = matchingTx.filter(
    (t) => String(t.category || '').trim().toLowerCase() === 'mutual fund swp'
  );
  const payTx = matchingTx.filter(
    (t) => String(t.category || '').trim().toLowerCase() !== 'mutual fund swp'
  );

  const totalPaid = payTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalWithdrawn = swpTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);

  const curMonth = monthKey(todayISO());
  const paidThisMonthAmount = (mf.investmentType === 'SWP' ? swpTx : payTx)
    .filter((t) => monthKey(t.mfInstallmentDate || t.date) === curMonth)
    .reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const paidThisMonth = paidThisMonthAmount > 0;

  const paidMonths = new Set(
    (mf.investmentType === 'SWP' ? swpTx : payTx)
      .map((t) => monthKey(t.mfInstallmentDate || t.date))
      .filter(Boolean)
  );

  const plannedTotal = tenureMonths > 0 && monthlySip > 0 ? monthlySip * tenureMonths : 0;
  const remainingTarget =
    mf.mfStatus === 'Closed' || mf.mfStatus === 'Paused'
      ? 0
      : plannedTotal > 0
        ? Math.max(0, plannedTotal - totalPaid)
        : 0;
  const installmentsPaidCount = payTx.length;
  const remainingInstallments =
    tenureMonths > 0 ? Math.max(0, tenureMonths - installmentsPaidCount) : 0;

  const nextDue = mfNextDueDate(mf, new Date(), paidMonths);
  const today = new Date();
  const dueInDays = Math.ceil(
    (nextDue.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86400000
  );

  const progressPct =
    mf.mfStatus === 'Closed'
      ? 100
      : plannedTotal > 0
        ? Math.min(100, (totalPaid / plannedTotal) * 100)
        : paidThisMonth
          ? 100
          : 0;

  return {
    monthlySip,
    dueDay,
    tenureMonths,
    plannedTotal,
    totalPaid,
    totalWithdrawn,
    remainingTarget,
    remainingInstallments,
    installmentsPaidCount,
    paidThisMonth,
    paidThisMonthAmount,
    nextDue,
    dueInDays,
    progressPct,
  };
}

// --- Chit Fund Schedule, Dividend Parsing & Valuation ---
export function chitDueDayOf(chit: Pick<ChitFundItem, 'dueDay' | 'startDate'>): number {
  const explicit = Number(chit.dueDay);
  if (Number.isFinite(explicit) && explicit >= 1 && explicit <= 31) {
    return Math.round(explicit);
  }
  const m = String(chit.startDate || '').match(/^\d{4}-\d{2}-(\d{2})$/);
  if (m) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) return d;
  }
  return 5;
}

export function chitDueDateForMonth(
  chit: Pick<ChitFundItem, 'dueDay' | 'startDate'>,
  year: number,
  monthIndex0: number
): Date {
  const daysInMonth = new Date(year, monthIndex0 + 1, 0).getDate();
  const day = Math.min(Math.max(1, chitDueDayOf(chit)), daysInMonth);
  return new Date(year, monthIndex0, day);
}

export function chitNextDueDate(
  chit: Pick<ChitFundItem, 'dueDay' | 'startDate'>,
  fromDate = new Date(),
  paidMonths?: Set<string>
): Date {
  const today = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const year = today.getFullYear();
  let monthOffset = today.getMonth();
  let candidate = chitDueDateForMonth(chit, year, monthOffset);

  if (paidMonths && paidMonths.size > 0) {
    if (paidMonths.has(monthKey(localDateISO(candidate)))) {
      let guard = 0;
      while (paidMonths.has(monthKey(localDateISO(candidate))) && guard < 24) {
        guard += 1;
        monthOffset += 1;
        candidate = chitDueDateForMonth(chit, year, monthOffset);
      }
      return candidate;
    }
    return candidate;
  }

  if (candidate < today) {
    candidate = chitDueDateForMonth(chit, year, monthOffset + 1);
  }
  return candidate;
}

export function extractChitDividend(rawNotes?: string): number {
  const match = String(rawNotes || '').match(/\[Dividend:\s*([^\]]+)\]/i);
  if (!match) return 0;
  const cleaned = match[1].replace(/[^\d.-]/g, '');
  const val = Number(cleaned);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

export function chitMatchingTransactions(
  chit: ChitFundItem,
  transactions: Transaction[]
): Transaction[] {
  const chitIdNorm = String(chit.id || '').trim().toLowerCase();
  const chitNameNorm = String(chit.name || '').trim().toLowerCase();

  return transactions
    .filter((t) => {
      if (!isCalcTransaction(t)) return false;
      const catNorm = String(t.category || '').trim().toLowerCase();
      const txChitId = String(t.chitId || '').trim().toLowerCase();
      const isChitCat = catNorm === 'chit fund' || catNorm === 'chit fund payout';
      const isChitTx = (Boolean(chitIdNorm) && txChitId === chitIdNorm) || isChitCat;
      if (!isChitTx) return false;
      if (txChitId) return txChitId === chitIdNorm;
      if (!chitNameNorm || !isChitCat) return false;
      const subNorm = String(t.subcategory || '').trim().toLowerCase();
      const notesNorm = String(t.notes || '').trim().toLowerCase();
      if (subNorm === chitNameNorm) return true;
      if (notesNorm.includes(`[chit: ${chitNameNorm}]`)) return true;
      if (!notesNorm.includes('[chit:') && chitNameNorm.length >= 4 && notesNorm.includes(chitNameNorm)) return true;
      return false;
    })
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

export interface ChitScheduleSummary {
  chitValue: number;
  monthlyContribution: number;
  dueDay: number;
  tenureMonths: number;
  plannedTotal: number;
  totalPaid: number;
  totalDividend: number;
  totalPayout: number;
  netHeldValue: number;
  remainingPayable: number;
  remainingInstallments: number;
  installmentsPaidCount: number;
  paidThisMonth: boolean;
  paidThisMonthAmount: number;
  nextDue: Date;
  dueInDays: number;
  progressPct: number;
}

export function chitSchedule(chit: ChitFundItem, transactions: Transaction[]): ChitScheduleSummary {
  const chitValue = Math.max(0, Number(chit.chitValue) || 0);
  const monthlyContribution = Math.max(0, Number(chit.monthlyAmount) || 0);
  const dueDay = chitDueDayOf(chit);
  const tenureMonths = Math.max(0, Number(chit.tenureMonths) || 0);
  const matchingTx = chitMatchingTransactions(chit, transactions);

  const payoutTx = matchingTx.filter(
    (t) => String(t.category || '').trim().toLowerCase() === 'chit fund payout'
  );
  const payTx = matchingTx.filter(
    (t) => String(t.category || '').trim().toLowerCase() !== 'chit fund payout'
  );

  const totalPaid = payTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalDividend = payTx.reduce((s, t) => s + extractChitDividend(t.notes), 0);
  const payoutFromTx = payoutTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalPayout = payoutFromTx > 0 ? payoutFromTx : Math.max(0, Number(chit.prizedAmount) || 0);

  const curMonth = monthKey(todayISO());
  const paidThisMonthAmount = payTx
    .filter((t) => monthKey(t.chitInstallmentDate || t.date) === curMonth)
    .reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const paidThisMonth = paidThisMonthAmount > 0;

  const paidMonths = new Set(
    payTx.map((t) => monthKey(t.chitInstallmentDate || t.date)).filter(Boolean)
  );

  const plannedTotal =
    tenureMonths > 0 && monthlyContribution > 0
      ? monthlyContribution * tenureMonths
      : chitValue > 0
        ? chitValue
        : 0;
  const installmentsPaidCount = payTx.length;
  const remainingInstallments =
    chit.chitStatus === 'Closed'
      ? 0
      : tenureMonths > 0
        ? Math.max(0, tenureMonths - installmentsPaidCount)
        : 0;
  const remainingPayable =
    chit.chitStatus === 'Closed' || chit.chitStatus === 'Paused'
      ? 0
      : tenureMonths > 0 && monthlyContribution > 0
        ? remainingInstallments * monthlyContribution
        : plannedTotal > 0
          ? Math.max(0, plannedTotal - totalPaid - totalDividend)
          : 0;

  const netHeldValue =
    chit.chitStatus === 'Closed' ? 0 : Math.max(0, totalPaid - totalPayout);

  const nextDue = chitNextDueDate(chit, new Date(), paidMonths);
  const today = new Date();
  const dueInDays = Math.ceil(
    (nextDue.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) /
      86400000
  );

  const progressPct =
    chit.chitStatus === 'Closed'
      ? 100
      : tenureMonths > 0
        ? Math.min(100, (installmentsPaidCount / tenureMonths) * 100)
        : plannedTotal > 0
          ? Math.min(100, ((totalPaid + totalDividend) / plannedTotal) * 100)
          : paidThisMonth
            ? 100
            : 0;

  return {
    chitValue,
    monthlyContribution,
    dueDay,
    tenureMonths,
    plannedTotal,
    totalPaid,
    totalDividend,
    totalPayout,
    netHeldValue,
    remainingPayable,
    remainingInstallments,
    installmentsPaidCount,
    paidThisMonth,
    paidThisMonthAmount,
    nextDue,
    dueInDays,
    progressPct,
  };
}

export function chitValuation(chit: ChitFundItem, transactions: Transaction[]): HoldingValuation {
  const sched = chitSchedule(chit, transactions);
  const invested = sched.totalPaid;
  const marketValue = sched.netHeldValue;
  const pnl =
    sched.totalPayout > 0
      ? sched.totalPayout + marketValue - invested
      : sched.totalDividend;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return {
    invested,
    livePrice: sched.chitValue,
    marketValue,
    pnl,
    pnlPct,
  };
}

// --- Bond Schedule, Accrued Interest, YTM & Valuation ---
export function bondDueDayOf(bond: Pick<BondItem, 'dueDay' | 'purchaseDate'>): number {
  const explicit = Number(bond.dueDay);
  if (Number.isFinite(explicit) && explicit >= 1 && explicit <= 31) {
    return Math.round(explicit);
  }
  const m = String(bond.purchaseDate || '').match(/^\d{4}-\d{2}-(\d{2})$/);
  if (m) {
    const d = Number(m[1]);
    if (d >= 1 && d <= 31) return d;
  }
  return 1;
}

export function bondFrequencyPayoutsPerYear(freq: BondItem['payoutFrequency']): number {
  switch (freq) {
    case 'Monthly':
      return 12;
    case 'Quarterly':
      return 4;
    case 'Half-Yearly':
      return 2;
    case 'Yearly':
      return 1;
    case 'At Maturity':
    default:
      return 0;
  }
}

function bondStepMonths(freq: BondItem['payoutFrequency']): number {
  switch (freq) {
    case 'Monthly':
      return 1;
    case 'Quarterly':
      return 3;
    case 'Half-Yearly':
      return 6;
    case 'Yearly':
      return 12;
    case 'At Maturity':
    default:
      return 0;
  }
}

function bondClampedDate(year: number, monthIndex0: number, desiredDay: number): Date {
  const normalized = new Date(year, monthIndex0, 1);
  const daysInMonth = new Date(normalized.getFullYear(), normalized.getMonth() + 1, 0).getDate();
  const day = Math.min(Math.max(1, desiredDay), daysInMonth);
  return new Date(normalized.getFullYear(), normalized.getMonth(), day);
}

function parseIsoDay(iso?: string): Date | null {
  const clean = String(iso || '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const d = new Date(`${clean}T00:00:00`);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function extractBondTds(rawNotes?: string): number {
  const match = String(rawNotes || '').match(/\[TDS:\s*([^\]]+)\]/i);
  if (!match) return 0;
  const cleaned = match[1].replace(/[^\d.-]/g, '');
  const val = Number(cleaned);
  return Number.isFinite(val) && val > 0 ? val : 0;
}

export function bondMatchingTransactions(
  bond: BondItem,
  transactions: Transaction[]
): Transaction[] {
  const bondIdNorm = String(bond.id || '').trim().toLowerCase();
  const bondNameNorm = String(bond.name || '').trim().toLowerCase();

  return transactions
    .filter((t) => {
      if (!isCalcTransaction(t)) return false;
      const catNorm = String(t.category || '').trim().toLowerCase();
      const txBondId = String(t.bondId || '').trim().toLowerCase();
      const isBondCat =
        catNorm === 'bond interest' ||
        catNorm === 'bond redemption' ||
        catNorm === 'bond purchase' ||
        catNorm === 'bonds';
      const isBondTx = (Boolean(bondIdNorm) && txBondId === bondIdNorm) || isBondCat;
      if (!isBondTx) return false;
      if (txBondId) return txBondId === bondIdNorm;
      if (!bondNameNorm || !isBondCat) return false;
      const subNorm = String(t.subcategory || '').trim().toLowerCase();
      const notesNorm = String(t.notes || '').trim().toLowerCase();
      if (subNorm === bondNameNorm) return true;
      if (notesNorm.includes(`[bond: ${bondNameNorm}]`)) return true;
      if (!notesNorm.includes('[bond:') && bondNameNorm.length >= 4 && notesNorm.includes(bondNameNorm)) return true;
      return false;
    })
    .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')));
}

export interface BondScheduleSummary {
  units: number;
  faceValuePerUnit: number;
  purchasePricePerUnit: number;
  totalFaceValue: number;
  invested: number;
  couponRate: number;
  tdsRatePct: number;
  payoutsPerYear: number;
  termYears: number;
  annualInterestGross: number;
  annualInterestNet: number;
  perPayoutInterestGross: number;
  perPayoutInterestNet: number;
  totalTermInterestGross: number;
  totalTermInterestNet: number;
  totalInterestReceivedNet: number;
  totalInterestReceivedGross: number;
  totalTdsDeducted: number;
  totalRedeemed: number;
  accruedInterest: number;
  expectedInterestRemaining: number;
  currentYieldPct: number;
  ytmPct: number;
  currentHoldingValue: number;
  dueDay: number;
  payoutsReceivedCount: number;
  totalScheduledPayouts: number;
  paidThisCycle: boolean;
  paidThisCycleAmount: number;
  nextDue: Date;
  dueInDays: number;
  isMaturedOrMaturingSoon: boolean;
  daysToMaturity: number | null;
  progressPct: number;
}

export function bondSchedule(bond: BondItem, transactions: Transaction[]): BondScheduleSummary {
  const units = Math.max(0, Number(bond.units) || 0);
  const faceValuePerUnit = Math.max(0, Number(bond.faceValuePerUnit) || 0);
  const purchasePricePerUnit = Math.max(0, Number(bond.purchasePricePerUnit) || 0);
  const totalFaceValue = units * faceValuePerUnit;
  const baseInvested = units * purchasePricePerUnit;

  const matchingTx = bondMatchingTransactions(bond, transactions);
  const interestTx = matchingTx.filter(
    (t) => String(t.category || '').trim().toLowerCase() === 'bond interest'
  );
  const redemptionTx = matchingTx.filter(
    (t) => String(t.category || '').trim().toLowerCase() === 'bond redemption'
  );
  const purchaseTx = matchingTx.filter((t) => {
    const cat = String(t.category || '').trim().toLowerCase();
    return cat === 'bond purchase' || cat === 'bonds';
  });

  const extraPurchasedFromTx = purchaseTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const invested = baseInvested > 0 ? baseInvested : extraPurchasedFromTx > 0 ? extraPurchasedFromTx : totalFaceValue;
  const interestBasis = totalFaceValue > 0 ? totalFaceValue : invested;

  const couponRate = Math.max(0, Number(bond.couponRate) || 0);
  const tdsRatePct = Math.max(0, Math.min(100, Number(bond.tdsRatePct) || 0));
  const payoutsPerYear = bondFrequencyPayoutsPerYear(bond.payoutFrequency);
  const stepMonths = bondStepMonths(bond.payoutFrequency);
  const dueDay = bondDueDayOf(bond);

  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const purchaseParsed = parseIsoDay(bond.purchaseDate);
  const maturityParsed = parseIsoDay(bond.maturityDate);

  const termDays =
    purchaseParsed && maturityParsed && maturityParsed > purchaseParsed
      ? Math.max(1, Math.round((maturityParsed.getTime() - purchaseParsed.getTime()) / 86400000))
      : 365.25;
  const termYears = purchaseParsed && maturityParsed && maturityParsed > purchaseParsed ? termDays / 365.25 : 1;

  const annualInterestGross = interestBasis * (couponRate / 100);
  const annualInterestNet = annualInterestGross * (1 - tdsRatePct / 100);

  const totalTermInterestGross =
    purchaseParsed && maturityParsed && maturityParsed > purchaseParsed
      ? annualInterestGross * termYears
      : annualInterestGross;
  const totalTermInterestNet = totalTermInterestGross * (1 - tdsRatePct / 100);

  const perPayoutInterestGross =
    bond.payoutFrequency === 'At Maturity'
      ? totalTermInterestGross
      : payoutsPerYear > 0
        ? annualInterestGross / payoutsPerYear
        : annualInterestGross;
  const perPayoutInterestNet = perPayoutInterestGross * (1 - tdsRatePct / 100);

  const totalInterestReceivedNet = interestTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalTdsDeducted = interestTx.reduce((s, t) => s + extractBondTds(t.notes), 0);
  const totalInterestReceivedGross = totalInterestReceivedNet + totalTdsDeducted;

  const redemptionFromTx = redemptionTx.reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const totalRedeemed =
    redemptionFromTx > 0 ? redemptionFromTx : Math.max(0, Number(bond.soldAmount) || 0);

  // Build scheduled coupon dates
  const scheduledDates: Date[] = [];
  if (bond.payoutFrequency === 'At Maturity') {
    if (maturityParsed) {
      scheduledDates.push(maturityParsed);
    } else {
      scheduledDates.push(new Date(today.getFullYear() + 1, today.getMonth(), today.getDate()));
    }
  } else if (stepMonths > 0) {
    const anchor = purchaseParsed || new Date(today.getFullYear(), today.getMonth(), 1);
    const horizon = maturityParsed || new Date(today.getFullYear() + 2, today.getMonth(), today.getDate());
    let offset = stepMonths;
    let guard = 0;
    while (guard < 600) {
      guard += 1;
      const cand = bondClampedDate(anchor.getFullYear(), anchor.getMonth() + offset, dueDay);
      if (purchaseParsed && cand <= purchaseParsed) {
        offset += stepMonths;
        continue;
      }
      if (cand > horizon) break;
      scheduledDates.push(cand);
      offset += stepMonths;
    }
    if (maturityParsed && (scheduledDates.length === 0 || scheduledDates[scheduledDates.length - 1] < maturityParsed)) {
      const lastSched = scheduledDates[scheduledDates.length - 1];
      if (!lastSched || localDateISO(lastSched) !== localDateISO(maturityParsed)) {
        scheduledDates.push(maturityParsed);
      }
    }
  }

  // Map recorded interest payments to scheduled coupon dates / months
  const paidMonthKeys = new Set(
    interestTx.map((t) => monthKey(t.bondPayoutDate || t.date)).filter(Boolean)
  );
  const paidDates = interestTx
    .map((t) => parseIsoDay(t.bondPayoutDate || t.date))
    .filter((d): d is Date => Boolean(d));

  const isScheduledDatePaid = (schedDate: Date): boolean => {
    const mk = monthKey(localDateISO(schedDate));
    if (paidMonthKeys.has(mk)) return true;
    return paidDates.some((pd) => Math.abs(pd.getTime() - schedDate.getTime()) <= 20 * 86400000);
  };

  // Pick nextDue: earliest unpaid scheduled date within recent window (to catch due/slightly overdue coupons without nagging years-old history), else first future scheduled date
  const recentLookback =
    bond.payoutFrequency === 'Monthly'
      ? new Date(today.getFullYear(), today.getMonth(), 1)
      : new Date(today.getFullYear(), today.getMonth(), today.getDate() - 31);

  let nextDue: Date | null = null;
  for (const d of scheduledDates) {
    if (d >= recentLookback && !isScheduledDatePaid(d)) {
      nextDue = d;
      break;
    }
  }
  if (!nextDue) {
    const futurePaidFallback = scheduledDates.find((d) => d > today && !isScheduledDatePaid(d));
    nextDue =
      futurePaidFallback ||
      maturityParsed ||
      (stepMonths > 0
        ? bondClampedDate(today.getFullYear(), today.getMonth() + stepMonths, dueDay)
        : new Date(today.getFullYear() + 1, today.getMonth(), today.getDate()));
  }

  const dueInDays = Math.ceil((nextDue.getTime() - today.getTime()) / 86400000);

  const curMonth = monthKey(localDateISO(today));
  const paidThisCycleAmount = interestTx
    .filter((t) => monthKey(t.bondPayoutDate || t.date) === curMonth)
    .reduce((s, t) => s + (Number(t.amount) || 0), 0);
  const paidThisCycle =
    paidThisCycleAmount > 0 ||
    (scheduledDates.length > 0 &&
      scheduledDates.some(
        (d) => Math.abs(d.getTime() - today.getTime()) <= 20 * 86400000 && isScheduledDatePaid(d)
      ));

  // Accrued interest since last coupon / purchase date
  let accruedInterest = 0;
  if (bond.bondStatus === 'Active') {
    const startAnchor = purchaseParsed || today;
    if (today >= startAnchor) {
      if (bond.payoutFrequency === 'At Maturity') {
        const endRef = maturityParsed && today > maturityParsed ? maturityParsed : today;
        const elapsedDays = Math.max(0, Math.round((endRef.getTime() - startAnchor.getTime()) / 86400000));
        accruedInterest = Math.min(totalTermInterestGross, annualInterestGross * (elapsedDays / 365.25));
      } else {
        const prevDates = scheduledDates.filter((d) => d <= today);
        const lastCoupon = prevDates.length > 0 ? prevDates[prevDates.length - 1] : startAnchor;
        const nextCoupon = scheduledDates.find((d) => d > today) || nextDue;
        const periodDays = Math.max(
          1,
          Math.round((nextCoupon.getTime() - lastCoupon.getTime()) / 86400000)
        );
        const elapsedDays = Math.max(0, Math.round((today.getTime() - lastCoupon.getTime()) / 86400000));
        accruedInterest = Math.min(
          perPayoutInterestGross,
          perPayoutInterestGross * Math.min(1, elapsedDays / periodDays)
        );
      }
    }
  }

  const expectedInterestRemaining =
    bond.bondStatus !== 'Active' ? 0 : Math.max(0, totalTermInterestGross - totalInterestReceivedGross);

  const currentYieldPct = invested > 0 ? (annualInterestGross / invested) * 100 : couponRate;
  const redemptionPrincipal = totalFaceValue > 0 ? totalFaceValue : invested;
  const avgPrice = (redemptionPrincipal + invested) / 2;
  const ytmPct =
    avgPrice > 0 && termYears > 0
      ? ((annualInterestGross + (redemptionPrincipal - invested) / termYears) / avgPrice) * 100
      : currentYieldPct;

  const currentHoldingValue = bond.bondStatus === 'Active' ? invested : 0;

  const daysToMaturity = maturityParsed
    ? Math.ceil((maturityParsed.getTime() - today.getTime()) / 86400000)
    : null;
  const remindWin = Math.max(0, Number(bond.remindDaysBefore) || 5);
  const isMaturedOrMaturingSoon =
    bond.bondStatus === 'Active' && daysToMaturity !== null && daysToMaturity <= remindWin;

  const totalScheduledPayouts = scheduledDates.length;
  const progressPct =
    bond.bondStatus !== 'Active'
      ? 100
      : totalScheduledPayouts > 0
        ? Math.min(100, (interestTx.length / totalScheduledPayouts) * 100)
        : totalTermInterestGross > 0
          ? Math.min(100, (totalInterestReceivedGross / totalTermInterestGross) * 100)
          : 0;

  return {
    units,
    faceValuePerUnit,
    purchasePricePerUnit,
    totalFaceValue,
    invested,
    couponRate,
    tdsRatePct,
    payoutsPerYear,
    termYears,
    annualInterestGross,
    annualInterestNet,
    perPayoutInterestGross,
    perPayoutInterestNet,
    totalTermInterestGross,
    totalTermInterestNet,
    totalInterestReceivedNet,
    totalInterestReceivedGross,
    totalTdsDeducted,
    totalRedeemed,
    accruedInterest,
    expectedInterestRemaining,
    currentYieldPct,
    ytmPct,
    currentHoldingValue,
    dueDay,
    payoutsReceivedCount: interestTx.length,
    totalScheduledPayouts,
    paidThisCycle,
    paidThisCycleAmount,
    nextDue,
    dueInDays,
    isMaturedOrMaturingSoon,
    daysToMaturity,
    progressPct,
  };
}

export function bondValuation(bond: BondItem, transactions: Transaction[]): HoldingValuation {
  const sched = bondSchedule(bond, transactions);
  const invested = sched.invested;
  const marketValue = sched.currentHoldingValue;
  const pnl = sched.totalInterestReceivedNet + sched.totalRedeemed + marketValue - invested;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return {
    invested,
    livePrice: sched.faceValuePerUnit,
    marketValue,
    pnl,
    pnlPct,
    units: sched.units,
    avgCost: sched.purchasePricePerUnit,
  };
}

// --- Reminders Date Math (clean, zero nested dead functions) ---
export function reminderDateFor(reminder: Reminder): Date {
  const base = new Date(`${reminder.dueDate}T00:00:00`);
  const today = new Date(`${todayISO()}T00:00:00`);
  if (reminder.frequency === 'Once' || Number.isNaN(base.getTime())) return base;
  let guard = 0;
  while (base < today && guard < 240) {
    guard += 1;
    if (reminder.frequency === 'Weekly') base.setDate(base.getDate() + 7);
    else if (reminder.frequency === 'Monthly') base.setMonth(base.getMonth() + 1);
    else if (reminder.frequency === 'Quarterly') base.setMonth(base.getMonth() + 3);
    else if (reminder.frequency === 'Yearly') base.setFullYear(base.getFullYear() + 1);
    else break;
  }
  return base;
}

export function reminderDaysUntil(reminder: Reminder): number {
  const target = reminderDateFor(reminder);
  if (Number.isNaN(target.getTime())) return 999;
  const today = new Date(`${todayISO()}T00:00:00`);
  return Math.ceil((target.getTime() - today.getTime()) / 86400000);
}

// --- Weekly Planner Monday=0 -> JS Sunday=0 Weekday Alignment Fix ---
export function nextDateForMondayIndexedDay(mondayBasedIndex: number, fromDate = new Date()): string {
  // Weekly plan index 0=Monday .. 6=Sunday maps to JS Date.getDay() 1..6,0 via (index + 1) % 7
  const targetJsDay = (mondayBasedIndex + 1) % 7;
  const base = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const daysAhead = (targetJsDay - base.getDay() + 7) % 7;
  base.setDate(base.getDate() + daysAhead);
  return localDateISO(base);
}

export interface AnimalOverrideData {
  animalId?: string;
  animalType?: 'Cow' | 'Goat' | 'Hen';
  batchName?: string;
  breed?: string;
  gender?: string;
  purpose?: string;
  status?: AnimalEntry['status'];
  amount?: number;
}

export function stripAnimalOverridesTag(notes: string): string {
  const raw = String(notes || '');
  const idx = raw.search(/\[AnimalOverrides:/i);
  if (idx < 0) return raw.trim();
  const braceStart = raw.indexOf('{', idx);
  if (braceStart < 0) return raw.trim();
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = braceStart; i < raw.length; i++) {
    const ch = raw[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\') {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        const closeBracket = raw.indexOf(']', i);
        const end = closeBracket >= 0 ? closeBracket + 1 : i + 1;
        return `${raw.slice(0, idx)} ${raw.slice(end)}`.replace(/\s{2,}/g, ' ').trim();
      }
    }
  }
  return raw.trim();
}

export function parseAnimalOverrides(notes: string): Record<string, AnimalOverrideData> {
  const raw = String(notes || '');
  const idx = raw.search(/\[AnimalOverrides:/i);
  if (idx < 0) return {};
  const braceStart = raw.indexOf('{', idx);
  if (braceStart < 0) return {};
  let depth = 0;
  let inStr = false;
  let esc = false;
  for (let i = braceStart; i < raw.length; i++) {
    const ch = raw[i];
    if (esc) {
      esc = false;
      continue;
    }
    if (ch === '\\') {
      esc = true;
      continue;
    }
    if (ch === '"') {
      inStr = !inStr;
      continue;
    }
    if (inStr) continue;
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) {
        try {
          const parsed = JSON.parse(raw.slice(braceStart, i + 1));
          return parsed && typeof parsed === 'object' ? (parsed as Record<string, AnimalOverrideData>) : {};
        } catch {
          return {};
        }
      }
    }
  }
  return {};
}

function inferAnimalType(text: string): 'Cow' | 'Goat' | 'Hen' {
  const low = text.toLowerCase();
  if (low.includes('goat') || /\bkid\b/.test(low)) return 'Goat';
  if (
    low.includes('hen') ||
    low.includes('poultry') ||
    low.includes('chick') ||
    low.includes('rooster') ||
    low.includes('layer')
  ) {
    return 'Hen';
  }
  return 'Cow';
}

// --- Animal Register Extractor ---
export function extractAnimalRegister(transactions: Transaction[]): AnimalEntry[] {
  const entries: AnimalEntry[] = [];
  for (const t of transactions) {
    const notes = String(t.notes || '');
    const cat = String(t.category || '').trim();
    const catLower = cat.toLowerCase();
    const sub = String(t.subcategory || '').trim();
    const subLower = sub.toLowerCase();
    const hasFarmEntryTag = /\[Farm Entry:/i.test(notes);

    const isAnimalCat =
      catLower === 'animal register' ||
      catLower.startsWith('livestock') ||
      subLower.includes('animal register') ||
      subLower.includes('animal id:') ||
      hasFarmEntryTag;

    if (!isAnimalCat) continue;
    if (t.type === 'Income' && !hasFarmEntryTag && catLower !== 'animal register') continue;

    const farmMatch = notes.match(/\[Farm Entry:\s*(.*?)\]/i);
    const metaTokens = (farmMatch ? farmMatch[1] : '').split('|').map((s) => s.trim());
    const subTokens = sub.split('|').map((s) => s.trim());

    const findKV = (tokens: string[], prefix: string) => {
      const hit = tokens.find((tok) => tok.toLowerCase().startsWith(prefix.toLowerCase()));
      return hit ? hit.slice(prefix.length).trim() : '';
    };

    const rawAnimalId =
      findKV(metaTokens, 'Animal ID:') ||
      findKV(subTokens, 'Animal ID:') ||
      `FARM-${t.id.slice(0, 6).toUpperCase()}`;

    const animalType = inferAnimalType(
      `${cat} ${metaTokens.join(' ')} ${subTokens.join(' ')} ${rawAnimalId}`
    );

    const batchName = findKV(metaTokens, 'Batch:') || findKV(subTokens, 'Batch:') || 'Main Herd';
    const breed = findKV(metaTokens, 'Breed:') || findKV(subTokens, 'Breed:') || 'Local';
    const gender = findKV(metaTokens, 'Gender:') || findKV(subTokens, 'Gender:') || 'Female';
    const purpose =
      findKV(metaTokens, 'Purpose:') ||
      findKV(subTokens, 'Purpose:') ||
      (animalType === 'Cow' ? 'Milk' : animalType === 'Hen' ? 'Eggs' : 'Breeding');
    const rawStatus = findKV(metaTokens, 'Status:') || findKV(subTokens, 'Status:') || 'Active';
    const baseStatus = (
      ['Active', 'Sold', 'Deceased', 'Transferred'].includes(rawStatus) ? rawStatus : 'Active'
    ) as AnimalEntry['status'];

    const idTokens = rawAnimalId
      .split(/[,;\n]+/)
      .map((s) => s.trim())
      .filter(Boolean);
    const uniqueIds = Array.from(new Set(idTokens)).sort((a, b) =>
      a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })
    );
    const ids = uniqueIds.length > 0 ? uniqueIds : [`FARM-${t.id.slice(0, 6).toUpperCase()}`];
    const totalAmount = Number(t.amount) || 0;
    const perAnimalAmount = ids.length > 1 ? totalAmount / ids.length : totalAmount;
    const overrides = parseAnimalOverrides(notes);
    const displayNotes = stripAnimalOverridesTag(notes).replace(/\[Farm Entry:\s*.*?\]/i, '').trim();

    for (const idKey of ids) {
      const ov = overrides[idKey] || {};
      const resolvedType = ov.animalType || animalType;
      entries.push({
        sourceTransactionId: t.id,
        sourceAnimalKey: idKey,
        groupSize: ids.length,
        animalType: resolvedType,
        batchName: ov.batchName ?? batchName,
        animalId: ov.animalId ?? idKey,
        breed: ov.breed ?? breed,
        gender: ov.gender ?? gender,
        purpose: ov.purpose ?? purpose,
        status: (ov.status && ['Active', 'Sold', 'Deceased', 'Transferred'].includes(ov.status)
          ? ov.status
          : baseStatus) as AnimalEntry['status'],
        amount: ov.amount !== undefined && Number.isFinite(Number(ov.amount)) ? Number(ov.amount) : perAnimalAmount,
        date: t.date,
        notes: displayNotes,
        sourceNotes: notes,
        sourceSubcategory: sub,
      });
    }
  }
  return entries.sort((a, b) => {
    const dCmp = String(b.date || '').localeCompare(String(a.date || ''));
    if (dCmp !== 0) return dCmp;
    return String(a.animalId || '').localeCompare(String(b.animalId || ''), undefined, {
      numeric: true,
      sensitivity: 'base',
    });
  });
}

export interface AnimalCostBreakdown {
  animalKey: string;
  animalId: string;
  animalType: 'Cow' | 'Goat' | 'Hen';
  acquisitionCost: number;
  acquisitionDate: string;
  acquisitionTxId: string;
  acquisitionPaidBy?: string;
  acquisitionPaymentMethod?: string;
  acquisitionNotes?: string;
  directExpenseTotal: number;
  directExpenseCount: number;
  totalCost: number;
  directExpenseTxIds: string[];
}

export interface AnimalCostLedgerItem {
  id: string;
  kind: 'Acquisition' | 'Expense';
  date: string;
  animalType: 'Cow' | 'Goat' | 'Hen' | 'General';
  linkedAnimalIds: string[];
  title: string;
  subtitle: string;
  amount: number;
  paidBy: string;
  paymentMethod: string;
  tx: Transaction;
}

export interface AnimalTypeCostSummary {
  animalType: 'Cow' | 'Goat' | 'Hen' | 'General';
  totalAnimals: number;
  activeAnimals: number;
  soldAnimals: number;
  deceasedAnimals: number;
  transferredAnimals: number;
  acquisitionTotal: number;
  acquisitionCount: number;
  directExpenseTotal: number;
  generalExpenseTotal: number;
  expenseTotal: number;
  expenseCount: number;
  combinedTotal: number;
  ledgerItems: AnimalCostLedgerItem[];
}

export interface AnimalCostSummaryResult {
  animals: AnimalEntry[];
  perAnimal: Record<string, AnimalCostBreakdown>;
  byType: Record<'Cow' | 'Goat' | 'Hen' | 'General', AnimalTypeCostSummary>;
  orderedTypes: Array<'Cow' | 'Goat' | 'Hen' | 'General'>;
  totalAcquisition: number;
  totalExpense: number;
  totalCombined: number;
}

function escapeRegExpToken(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function inferAnimalExpenseSpecies(text: string): 'Cow' | 'Goat' | 'Hen' | 'General' {
  const low = text.toLowerCase();
  if (/\b(goat|goats|sheep|lamb|kid|buck|doe)\b/.test(low) || low.includes('goat')) return 'Goat';
  if (/\b(hen|hens|poultry|chick|chicks|chicken|rooster|layer|broiler|egg)\b/.test(low) || low.includes('poultry')) {
    return 'Hen';
  }
  if (/\b(cow|cows|cattle|calf|calves|heifer|bull|dairy|buffalo|milch)\b/.test(low) || low.includes('cattle')) {
    return 'Cow';
  }
  return 'General';
}

export function summarizeAnimalCosts(
  transactions: Transaction[],
  settings?: LedgerSettings | null
): AnimalCostSummaryResult {
  const calcTxs = transactions.filter(isCalcTransaction);
  const animals = extractAnimalRegister(calcTxs);
  const txById = new Map<string, Transaction>();
  for (const t of calcTxs) {
    txById.set(t.id, t);
  }

  const acquisitionTxIds = new Set(animals.map((a) => a.sourceTransactionId));
  const perAnimal: Record<string, AnimalCostBreakdown> = {};
  const makeEmptyType = (
    animalType: 'Cow' | 'Goat' | 'Hen' | 'General'
  ): AnimalTypeCostSummary => ({
    animalType,
    totalAnimals: 0,
    activeAnimals: 0,
    soldAnimals: 0,
    deceasedAnimals: 0,
    transferredAnimals: 0,
    acquisitionTotal: 0,
    acquisitionCount: 0,
    directExpenseTotal: 0,
    generalExpenseTotal: 0,
    expenseTotal: 0,
    expenseCount: 0,
    combinedTotal: 0,
    ledgerItems: [],
  });

  const byType: Record<'Cow' | 'Goat' | 'Hen' | 'General', AnimalTypeCostSummary> = {
    Cow: makeEmptyType('Cow'),
    Goat: makeEmptyType('Goat'),
    Hen: makeEmptyType('Hen'),
    General: makeEmptyType('General'),
  };

  for (const a of animals) {
    const key = `${a.sourceTransactionId}::${a.sourceAnimalKey || a.animalId}`;
    const acq = Number(a.amount) || 0;
    const srcTx = txById.get(a.sourceTransactionId);
    const meta = srcTx ? parsePaymentMetaNote(srcTx, settings) : null;
    const paidBy = meta?.paidBy || (srcTx ? getTransactionPayer(srcTx, settings) : '—');
    const paymentMethod = meta?.via || srcTx?.paymentMethod || 'Cash';
    const cleanNotes = meta?.cleanNotes
      ? stripAnimalOverridesTag(meta.cleanNotes).replace(/\[Farm Entry:\s*.*?\]/i, '').trim()
      : a.notes;

    perAnimal[key] = {
      animalKey: key,
      animalId: a.animalId,
      animalType: a.animalType,
      acquisitionCost: acq,
      acquisitionDate: a.date || srcTx?.date || '',
      acquisitionTxId: a.sourceTransactionId,
      acquisitionPaidBy: paidBy,
      acquisitionPaymentMethod: paymentMethod,
      acquisitionNotes: cleanNotes,
      directExpenseTotal: 0,
      directExpenseCount: 0,
      totalCost: acq,
      directExpenseTxIds: [],
    };

    const bucket = byType[a.animalType];
    bucket.totalAnimals += 1;
    if (a.status === 'Active') bucket.activeAnimals += 1;
    else if (a.status === 'Sold') bucket.soldAnimals += 1;
    else if (a.status === 'Deceased') bucket.deceasedAnimals += 1;
    else if (a.status === 'Transferred') bucket.transferredAnimals += 1;
    bucket.acquisitionTotal += acq;
    bucket.acquisitionCount += 1;

    // Itemize each animal's acquisition transaction so every animal has its own acquisition transaction record
    bucket.ledgerItems.push({
      id: `acq::${a.sourceTransactionId}::${a.sourceAnimalKey || a.animalId}`,
      kind: 'Acquisition',
      date: a.date || srcTx?.date || '',
      animalType: a.animalType,
      linkedAnimalIds: [a.animalId],
      title: `${a.animalId} · ${a.animalType} Acquisition`,
      subtitle: [
        `${a.batchName} · ${a.breed}`,
        (a.groupSize || 1) > 1 ? `Lot of ${a.groupSize} (${formatINR(srcTx?.amount || 0)} total lot cost)` : '',
        cleanNotes,
      ]
        .filter(Boolean)
        .join(' · ') || 'Livestock purchase / registration',
      amount: acq,
      paidBy,
      paymentMethod,
      tx:
        srcTx ||
        ({
          id: a.sourceTransactionId,
          date: a.date,
          type: 'Expense',
          category: `Livestock - ${a.animalType}`,
          subcategory: `Animal Register | Breed: ${a.breed} | Status: ${a.status}`,
          paymentMethod,
          amount: acq,
          notes: a.notes,
          addedBy: '',
          timestamp: new Date().toISOString(),
          approvalStatus: 'approved',
          visibility: 'Household',
        } as Transaction),
    });
  }

  const animalIdMatchers = animals
    .map((a) => {
      const cleanId = String(a.animalId || '').trim();
      if (!cleanId) return null;
      return {
        animal: a,
        key: `${a.sourceTransactionId}::${a.sourceAnimalKey || a.animalId}`,
        regex: new RegExp(`(^|[^a-z0-9])${escapeRegExpToken(cleanId)}([^a-z0-9]|$)`, 'i'),
      };
    })
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  for (const t of calcTxs) {
    if (!isExpenseOutflow(t)) continue;
    if (acquisitionTxIds.has(t.id)) continue;

    const catLower = String(t.category || '').trim().toLowerCase();
    const subStr = String(t.subcategory || '').trim();
    const rawNotes = String(t.notes || '');
    if (
      catLower === 'animal register' ||
      catLower.startsWith('livestock') ||
      /\[Farm Entry:/i.test(rawNotes)
    ) {
      continue;
    }

    const meta = parsePaymentMetaNote(t, settings);
    const cleanText = `${subStr} ${stripAnimalOverridesTag(meta.cleanNotes || '')}`.trim();
    const matchedAnimals = animalIdMatchers.filter((m) => m.regex.test(cleanText));

    const isExplicitAnimalExpense =
      catLower === 'animal expense' ||
      catLower === 'animal expenses' ||
      catLower === 'livestock expense' ||
      catLower === 'livestock expenses' ||
      subStr.toLowerCase().includes('animal expense') ||
      matchedAnimals.length > 0;

    const isFarmAnimalCare =
      catLower === 'farm expense' &&
      /\b(cow|cows|cattle|goat|goats|sheep|hen|hens|poultry|chick|chicks|calf|kid|fodder|silage|vet|veterinary|deworm|vaccine|animal|livestock|shed|broiler|layer|milch)\b/i.test(
        cleanText
      );

    if (!isExplicitAnimalExpense && !isFarmAnimalCare) continue;

    const txAmount = Number(t.amount) || 0;
    if (txAmount <= 0) continue;

    if (matchedAnimals.length > 0) {
      const share = txAmount / matchedAnimals.length;
      const typesMatched = new Set<'Cow' | 'Goat' | 'Hen'>();
      for (const m of matchedAnimals) {
        const rec = perAnimal[m.key];
        if (rec) {
          rec.directExpenseTotal += share;
          rec.directExpenseCount += 1;
          rec.totalCost = rec.acquisitionCost + rec.directExpenseTotal;
          rec.directExpenseTxIds.push(t.id);
        }
        typesMatched.add(m.animal.animalType);
      }

      // Attribute transaction to each matched animal type proportionally (usually 1 species)
      const matchedByType = new Map<'Cow' | 'Goat' | 'Hen', typeof matchedAnimals>();
      for (const m of matchedAnimals) {
        const list = matchedByType.get(m.animal.animalType) || [];
        list.push(m);
        matchedByType.set(m.animal.animalType, list);
      }

      for (const [species, list] of matchedByType.entries()) {
        const portion = share * list.length;
        const bucket = byType[species];
        bucket.directExpenseTotal += portion;
        bucket.expenseTotal += portion;
        bucket.expenseCount += 1;
        bucket.ledgerItems.push({
          id: `exp::${t.id}::${species}`,
          kind: 'Expense',
          date: t.date,
          animalType: species,
          linkedAnimalIds: list.map((x) => x.animal.animalId),
          title: subStr || t.category,
          subtitle: meta.cleanNotes ? `${list.map((x) => x.animal.animalId).join(', ')} · ${meta.cleanNotes}` : `Linked: ${list.map((x) => x.animal.animalId).join(', ')}`,
          amount: portion,
          paidBy: meta.paidBy || getTransactionPayer(t, settings),
          paymentMethod: meta.via || t.paymentMethod || 'Cash',
          tx: t,
        });
      }
    } else {
      const inferredSpecies = inferAnimalExpenseSpecies(`${t.category} ${cleanText}`);
      const bucket = byType[inferredSpecies];
      bucket.generalExpenseTotal += txAmount;
      bucket.expenseTotal += txAmount;
      bucket.expenseCount += 1;
      bucket.ledgerItems.push({
        id: `exp::${t.id}::${inferredSpecies}`,
        kind: 'Expense',
        date: t.date,
        animalType: inferredSpecies,
        linkedAnimalIds: [],
        title: subStr || t.category,
        subtitle: meta.cleanNotes || `${inferredSpecies === 'General' ? 'General livestock' : `${inferredSpecies} herd`} expense`,
        amount: txAmount,
        paidBy: meta.paidBy || getTransactionPayer(t, settings),
        paymentMethod: meta.via || t.paymentMethod || 'Cash',
        tx: t,
      });
    }
  }

  const allTypes: Array<'Cow' | 'Goat' | 'Hen' | 'General'> = ['Cow', 'Goat', 'Hen', 'General'];
  for (const tp of allTypes) {
    const b = byType[tp];
    b.combinedTotal = b.acquisitionTotal + b.expenseTotal;
    b.ledgerItems.sort((a, z) => String(z.date || '').localeCompare(String(a.date || '')));
  }

  const orderedTypes = allTypes.filter(
    (tp) => byType[tp].totalAnimals > 0 || byType[tp].acquisitionTotal > 0 || byType[tp].expenseTotal > 0
  );

  const totalAcquisition = allTypes.reduce((s, tp) => s + byType[tp].acquisitionTotal, 0);
  const totalExpense = allTypes.reduce((s, tp) => s + byType[tp].expenseTotal, 0);

  return {
    animals,
    perAnimal,
    byType,
    orderedTypes,
    totalAcquisition,
    totalExpense,
    totalCombined: totalAcquisition + totalExpense,
  };
}

// --- Renewal Period & Expiring Reminder Helpers ---
export type RenewalPresetKey =
  | 'none'
  | '7d'
  | '14d'
  | '28d'
  | '1m'
  | '56d'
  | '84d'
  | '3m'
  | '6m'
  | '1y'
  | 'custom_days'
  | 'custom_date';

export const RENEWAL_PERIOD_OPTIONS: Array<{
  key: RenewalPresetKey;
  label: string;
  days?: number;
  months?: number;
}> = [
  { key: 'none', label: 'No renewal / One-time' },
  { key: '7d', label: '7 Days (1 Week)', days: 7 },
  { key: '14d', label: '14 Days (2 Weeks)', days: 14 },
  { key: '28d', label: '28 Days (Recharge Cycle)', days: 28 },
  { key: '1m', label: '1 Month', months: 1 },
  { key: '56d', label: '56 Days', days: 56 },
  { key: '84d', label: '84 Days (3 Months Cycle)', days: 84 },
  { key: '3m', label: '3 Months (Quarterly)', months: 3 },
  { key: '6m', label: '6 Months (Half-Yearly)', months: 6 },
  { key: '1y', label: '1 Year (Annual)', months: 12 },
  { key: 'custom_days', label: 'Custom Days...' },
  { key: 'custom_date', label: 'Custom End Date...' },
];

export function isRenewalExpenseCategory(category: string): boolean {
  const low = String(category || '').trim().toLowerCase();
  if (!low) return false;
  return /(recharge|subscription|renewal|internet|wifi|broadband|dth|ott|plan|membership|insurance|domain|hosting)/.test(
    low
  );
}

export function defaultRenewalPresetForCategory(category: string): RenewalPresetKey {
  const low = String(category || '').trim().toLowerCase();
  if (!isRenewalExpenseCategory(low)) return 'none';
  if (low.includes('mobile recharge') || low.includes('recharge')) return '28d';
  if (low.includes('insurance') || low.includes('domain') || low.includes('hosting')) return '1y';
  return '1m';
}

function addMonthsClamped(baseDate: Date, months: number): Date {
  const targetMonth = baseDate.getMonth() + months;
  const targetYear = baseDate.getFullYear() + Math.floor(targetMonth / 12);
  const normalizedMonth = ((targetMonth % 12) + 12) % 12;
  const maxDay = new Date(targetYear, normalizedMonth + 1, 0).getDate();
  return new Date(targetYear, normalizedMonth, Math.min(baseDate.getDate(), maxDay));
}

export function computeRenewalEndDate(
  startDateISO: string,
  preset: RenewalPresetKey,
  customDays?: number,
  customEndDate?: string
): { endDate: string; periodLabel: string; periodDays: number } | null {
  if (preset === 'none') return null;
  const start = new Date(`${String(startDateISO || todayISO()).slice(0, 10)}T00:00:00`);
  if (Number.isNaN(start.getTime())) return null;

  if (preset === 'custom_date') {
    const cleanEnd = String(customEndDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanEnd)) return null;
    const end = new Date(`${cleanEnd}T00:00:00`);
    if (Number.isNaN(end.getTime()) || end < start) return null;
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
    return { endDate: cleanEnd, periodLabel: `${days} Days`, periodDays: days };
  }

  if (preset === 'custom_days') {
    const days = Math.floor(Number(customDays) || 0);
    if (days <= 0) return null;
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + days);
    return {
      endDate: localDateISO(end),
      periodLabel: days === 1 ? '1 Day' : `${days} Days`,
      periodDays: days,
    };
  }

  const opt = RENEWAL_PERIOD_OPTIONS.find((o) => o.key === preset);
  if (!opt) return null;

  if (opt.days) {
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + opt.days);
    return {
      endDate: localDateISO(end),
      periodLabel: `${opt.days} Days`,
      periodDays: opt.days,
    };
  }

  if (opt.months) {
    const end = addMonthsClamped(start, opt.months);
    const days = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
    const label = opt.months === 12 ? '1 Year' : opt.months === 1 ? '1 Month' : `${opt.months} Months`;
    return {
      endDate: localDateISO(end),
      periodLabel: label,
      periodDays: days,
    };
  }

  return null;
}

export function formatRenewalMetaNote(meta: {
  periodLabel?: string;
  periodDays?: number;
  endDate?: string;
  remindDaysBefore?: number;
  reminderId?: string;
}): string {
  const end = String(meta.endDate || '').slice(0, 10);
  if (!end) return '';
  const parts = [
    `Period: ${meta.periodLabel?.trim() || (meta.periodDays ? `${meta.periodDays} Days` : 'Custom')}`,
    `Ends: ${end}`,
    `Remind: ${Math.max(0, Number(meta.remindDaysBefore) || 0)}d`,
  ];
  if (meta.reminderId?.trim()) {
    parts.push(`RemID: ${meta.reminderId.trim()}`);
  }
  return `[Renewal: ${parts.join(' | ')}]`;
}

export interface ParsedRenewalMeta {
  periodLabel: string;
  periodDays: number;
  endDate: string;
  remindDaysBefore: number;
  reminderId: string;
  daysLeft: number;
  isCompletingSoon: boolean;
  isExpired: boolean;
}

export function parseRenewalMeta(
  tx: Pick<
    Transaction,
    | 'date'
    | 'notes'
    | 'renewalPeriodLabel'
    | 'renewalPeriodDays'
    | 'renewalEndDate'
    | 'renewalRemindDaysBefore'
    | 'reminderId'
  >
): ParsedRenewalMeta | null {
  let periodLabel = String(tx.renewalPeriodLabel || '').trim();
  let periodDays = Number(tx.renewalPeriodDays) || 0;
  let endDate = String(tx.renewalEndDate || '').slice(0, 10);
  let remindDaysBefore =
    tx.renewalRemindDaysBefore !== undefined ? Math.max(0, Number(tx.renewalRemindDaysBefore) || 0) : 3;
  let reminderId = String(tx.reminderId || '').trim();

  const match = String(tx.notes || '').match(/\[Renewal:\s*([^\]]+)\]/i);
  if (match) {
    for (const part of match[1].split('|').map((s) => s.trim())) {
      const lower = part.toLowerCase();
      if (lower.startsWith('period:') && !periodLabel) {
        periodLabel = part.slice(7).trim();
      } else if (lower.startsWith('ends:') && !endDate) {
        endDate = part.slice(5).trim().slice(0, 10);
      } else if (lower.startsWith('remind:') && tx.renewalRemindDaysBefore === undefined) {
        const parsed = parseInt(part.slice(7).trim(), 10);
        if (Number.isFinite(parsed) && parsed >= 0) remindDaysBefore = parsed;
      } else if (lower.startsWith('remid:') && !reminderId) {
        reminderId = part.slice(6).trim();
      }
    }
  }

  if (!endDate || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) return null;
  const start = new Date(`${String(tx.date || endDate).slice(0, 10)}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(end.getTime())) return null;

  if (!periodDays && !Number.isNaN(start.getTime())) {
    periodDays = Math.max(1, Math.round((end.getTime() - start.getTime()) / 86400000));
  }
  if (!periodLabel) {
    periodLabel = periodDays ? `${periodDays} Days` : 'Renewal';
  }

  const today = new Date(`${todayISO()}T00:00:00`);
  const daysLeft = Math.ceil((end.getTime() - today.getTime()) / 86400000);
  const windowDays = Math.max(0, remindDaysBefore);

  return {
    periodLabel,
    periodDays,
    endDate,
    remindDaysBefore: windowDays,
    reminderId,
    daysLeft,
    isCompletingSoon: daysLeft >= 0 && daysLeft <= windowDays,
    isExpired: daysLeft < 0,
  };
}

export interface ActiveRenewalItem {
  tx: Transaction;
  meta: ParsedRenewalMeta;
  linkedReminder?: Reminder;
  isSupersededByNewer: boolean;
}

export function extractActiveRenewalExpenses(
  transactions: Transaction[],
  reminders: Reminder[] = []
): ActiveRenewalItem[] {
  const reminderById = new Map(reminders.map((r) => [r.id, r]));
  const parsed: Array<{ tx: Transaction; meta: ParsedRenewalMeta }> = [];

  for (const t of transactions) {
    if (!isCalcTransaction(t)) continue;
    const meta = parseRenewalMeta(t);
    if (!meta) continue;
    parsed.push({ tx: t, meta });
  }

  // Track latest transaction date / endDate per (category, subcategory) so older paid cycles don't nag once renewed
  const latestEndByKey = new Map<string, string>();
  const latestDateByKey = new Map<string, string>();
  for (const { tx, meta } of parsed) {
    const key = `${tx.category.trim().toLowerCase()}::${(tx.subcategory || '').trim().toLowerCase()}`;
    const prevEnd = latestEndByKey.get(key) || '';
    if (meta.endDate > prevEnd) latestEndByKey.set(key, meta.endDate);
    const prevDate = latestDateByKey.get(key) || '';
    if (tx.date > prevDate) latestDateByKey.set(key, tx.date);
  }

  const items: ActiveRenewalItem[] = parsed.map(({ tx, meta }) => {
    const key = `${tx.category.trim().toLowerCase()}::${(tx.subcategory || '').trim().toLowerCase()}`;
    const linkedReminder = meta.reminderId ? reminderById.get(meta.reminderId) : undefined;
    const newerEnd = latestEndByKey.get(key) || meta.endDate;
    const newerDate = latestDateByKey.get(key) || tx.date;
    const isSupersededByNewer =
      newerEnd > meta.endDate ||
      (newerDate > tx.date && meta.daysLeft <= meta.remindDaysBefore) ||
      Boolean(linkedReminder?.completed);
    return {
      tx,
      meta,
      linkedReminder,
      isSupersededByNewer,
    };
  });

  return items
    .filter((item) => !item.isSupersededByNewer)
    .sort((a, b) => a.meta.daysLeft - b.meta.daysLeft);
}

export function monthsDiff(startMonthKey: string, targetMonthKey: string): number {
  const [sy, sm] = String(startMonthKey || '').split('-').map(Number);
  const [ty, tm] = String(targetMonthKey || '').split('-').map(Number);
  if (!Number.isFinite(sy) || !Number.isFinite(sm) || !Number.isFinite(ty) || !Number.isFinite(tm)) {
    return 0;
  }
  return (ty - sy) * 12 + (tm - sm);
}

export interface TenureCommitmentItem {
  id: string;
  kind: 'loan' | 'mf_sip' | 'etf_sip' | 'chit' | 'renewal';
  name: string;
  institutionOrOrganizer?: string;
  category: string;
  monthlyAmount: number;
  startDate: string;
  startMonth: string;
  endMonth?: string;
  tenureMonths: number;
  currentMonthIndex: number;
  remainingMonths: number;
  isWithinTenure: boolean;
  status: string;
  paidBy: string;
  payerScope: 'my' | 'family';
  paymentMethod?: string;
  paidInMonth: number;
  isPaidThisMonth: boolean;
  tenureProgressPct: number;
  tenureLabel: string;
}

export interface TenureMonthlySummary {
  targetMonth: string;
  targetMonthLabel: string;
  items: TenureCommitmentItem[];
  loanItems: TenureCommitmentItem[];
  investmentItems: TenureCommitmentItem[];
  renewalItems: TenureCommitmentItem[];
  totalLoanEmi: number;
  totalInvestments: number;
  totalRenewals: number;
  grandTotal: number;
  totalPaidInMonth: number;
  suggestedBudgetMap: Record<string, number>;
  byScope: {
    my: { total: number; map: Record<string, number>; items: TenureCommitmentItem[] };
    family: { total: number; map: Record<string, number>; items: TenureCommitmentItem[] };
  };
}

export function getTenureMonthlyCommitments(
  targetMonth: string,
  data: {
    loans?: Loan[];
    mfPortfolio?: MFItem[];
    etfPortfolio?: ETFItem[];
    chitFunds?: ChitFundItem[];
    reminders?: Reminder[];
    transactions?: Transaction[];
    settings?: LedgerSettings;
  }
): TenureMonthlySummary {
  const target = /^\d{4}-\d{2}$/.test(targetMonth) ? targetMonth : monthKey(todayISO());
  const transactions = (data.transactions || []).filter(isCalcTransaction);
  const loans = data.loans || [];
  const mfPortfolio = data.mfPortfolio || [];
  const etfPortfolio = data.etfPortfolio || [];
  const chitFunds = data.chitFunds || [];
  const reminders = data.reminders || [];
  const settings = data.settings;

  const items: TenureCommitmentItem[] = [];

  // 1. Loans
  for (const loan of loans) {
    if (loan.loanStatus === 'Foreclosed' || loan.includeInBudget === false) continue;
    const sched = loanSchedule(loan, transactions);
    const startIso = loan.startDate || '2024-01-01';
    const startMk = monthKey(startIso);
    const tenureMonths = Math.max(1, Number(loan.tenureMonths) || 12);
    const diff = monthsDiff(startMk, target);
    const matchingLoanTxs = loanMatchingTransactions(loan, transactions);
    const paidTx = matchingLoanTxs.filter(
      (t) => monthKey(t.loanInstallmentDate || t.date) === target
    );
    const paidInMonth = paidTx.reduce((s, t) => s + safeAmount(t.amount), 0);
    const isWithinTenure = diff >= 0 && diff < tenureMonths && (sched.balance > 0 || paidInMonth > 0);
    if (!isWithinTenure) continue;

    const monthlyAmount = Math.max(0, Number(sched.payment) || 0);
    if (monthlyAmount <= 0) continue;

    const currentMonthIndex = Math.min(diff + 1, tenureMonths);
    const remainingMonths = Math.max(0, tenureMonths - currentMonthIndex + 1);
    const tenureProgressPct = Math.min(100, Math.round((currentMonthIndex / tenureMonths) * 100));

    const endYear = Number(startMk.slice(0, 4)) + Math.floor((Number(startMk.slice(5, 7)) - 1 + tenureMonths) / 12);
    const endMon = ((Number(startMk.slice(5, 7)) - 1 + tenureMonths) % 12) + 1;
    const endMonth = `${endYear}-${String(endMon).padStart(2, '0')}`;

    const isPaidThisMonth = paidInMonth >= monthlyAmount * 0.95;

    const explicitPaidBy = loan._extra?.paidBy?.trim();
    const latestTx = paidTx[0] || matchingLoanTxs[0];
    const scopePref = String(loan.budgetScope || '').trim();
    let paidBy = explicitPaidBy || (latestTx ? getTransactionPayer(latestTx, settings) : ownerDisplayName(settings));
    let payerScope: 'my' | 'family' = 'my';
    if (scopePref === 'home') {
      paidBy = ownerDisplayName(settings);
      payerScope = 'my';
    } else if (scopePref === 'family') {
      paidBy = 'Family (Shared)';
      payerScope = 'family';
    } else if (scopePref.startsWith('member:')) {
      const memberName = scopePref.slice(7).trim();
      if (memberName) {
        paidBy = memberName;
        payerScope = 'family';
      }
    } else if (explicitPaidBy) {
      payerScope = getTransactionPayerScope(
        { type: 'Loan Payment', category: 'Loan EMI', notes: `[Paid by: ${explicitPaidBy}]` } as unknown as Transaction,
        settings
      );
    } else if (latestTx) {
      payerScope = getTransactionPayerScope(latestTx, settings);
    }
    const paymentMethod = loan._extra?.paymentMethod || latestTx?.paymentMethod;

    items.push({
      id: `loan-${loan.id}`,
      kind: 'loan',
      name: loan.name,
      institutionOrOrganizer: loan.lender,
      category: 'Loan EMI',
      monthlyAmount,
      startDate: startIso,
      startMonth: startMk,
      endMonth,
      tenureMonths,
      currentMonthIndex,
      remainingMonths,
      isWithinTenure: true,
      status: loan.loanStatus || 'Active',
      paidBy,
      payerScope,
      paymentMethod,
      paidInMonth,
      isPaidThisMonth,
      tenureProgressPct,
      tenureLabel: `Month ${currentMonthIndex} of ${tenureMonths} · ${remainingMonths} mos left`,
    });
  }

  // 2. Chit Funds
  for (const chit of chitFunds) {
    if (chit.chitStatus === 'Closed' || chit.includeInBudget === false) continue;
    const sched = chitSchedule(chit, transactions);
    const startIso = chit.startDate || '2024-01-01';
    const startMk = monthKey(startIso);
    const tenureMonths = Math.max(1, Number(chit.tenureMonths) || 20);
    const diff = monthsDiff(startMk, target);
    const paidTx = chitMatchingTransactions(chit, transactions).filter(
      (t) =>
        monthKey(t.chitInstallmentDate || t.date) === target &&
        String(t.category || '').toLowerCase() !== 'chit fund payout'
    );
    const paidInMonth = paidTx.reduce((s, t) => s + safeAmount(t.amount), 0);
    const isWithinTenure =
      diff >= 0 &&
      diff < tenureMonths &&
      (sched.remainingInstallments > 0 || paidInMonth > 0);
    if (!isWithinTenure) continue;

    const monthlyAmount = Math.max(0, Number(chit.monthlyAmount) || 0);
    if (monthlyAmount <= 0) continue;

    const currentMonthIndex = Math.min(diff + 1, tenureMonths);
    const remainingMonths = Math.max(0, tenureMonths - currentMonthIndex + 1);
    const tenureProgressPct = Math.min(100, Math.round((currentMonthIndex / tenureMonths) * 100));

    const endYear = Number(startMk.slice(0, 4)) + Math.floor((Number(startMk.slice(5, 7)) - 1 + tenureMonths) / 12);
    const endMon = ((Number(startMk.slice(5, 7)) - 1 + tenureMonths) % 12) + 1;
    const endMonth = `${endYear}-${String(endMon).padStart(2, '0')}`;

    const isPaidThisMonth = paidInMonth >= monthlyAmount * 0.95;

    const paidBy = chit.paidBy || ownerDisplayName(settings);
    const payerScope = getTransactionPayerScope(
      {
        type: 'Investment',
        category: 'Chit Fund',
        notes: `[Paid by: ${paidBy}]`,
      } as unknown as Transaction,
      settings
    );

    items.push({
      id: `chit-${chit.id}`,
      kind: 'chit',
      name: chit.name,
      institutionOrOrganizer: chit.organizer || 'Chit Fund',
      category: 'Chit Fund',
      monthlyAmount,
      startDate: startIso,
      startMonth: startMk,
      endMonth,
      tenureMonths,
      currentMonthIndex,
      remainingMonths,
      isWithinTenure: true,
      status: chit.chitStatus || 'Active',
      paidBy,
      payerScope,
      paymentMethod: chit.paymentMethod,
      paidInMonth,
      isPaidThisMonth,
      tenureProgressPct,
      tenureLabel: `Month ${currentMonthIndex} of ${tenureMonths} · ${remainingMonths} mos left`,
    });
  }

  // 3. Mutual Fund SIPs
  for (const mf of mfPortfolio) {
    if (
      mf.investmentType !== 'SIP' ||
      mf.mfStatus === 'Paused' ||
      mf.mfStatus === 'Closed' ||
      mf.includeInBudget === false
    ) {
      continue;
    }
    const monthlyAmount = Math.max(0, Number(mf.monthlyAmount) || 0);
    if (monthlyAmount <= 0) continue;

    const startIso = mf.startDate || `${mf.startMonth || '2024-01'}-01`;
    const startMk = mf.startMonth || monthKey(startIso);
    const diff = monthsDiff(startMk, target);
    if (diff < 0) continue;

    const tenureMonths = Math.max(0, Number(mf.tenureMonths) || 0);
    if (tenureMonths > 0 && diff >= tenureMonths) continue;

    const currentMonthIndex = diff + 1;
    const remainingMonths = tenureMonths > 0 ? Math.max(0, tenureMonths - currentMonthIndex + 1) : 999;
    const tenureProgressPct =
      tenureMonths > 0 ? Math.min(100, Math.round((currentMonthIndex / tenureMonths) * 100)) : 100;
    const tenureLabel =
      tenureMonths > 0
        ? `Month ${currentMonthIndex} of ${tenureMonths} · ${remainingMonths} mos left`
        : `Ongoing SIP · Month ${currentMonthIndex}`;

    const paidTx = mfMatchingTransactions(mf, transactions).filter(
      (t) =>
        monthKey(t.mfInstallmentDate || t.date) === target &&
        String(t.category || '').toLowerCase() !== 'mutual fund swp'
    );
    const paidInMonth = paidTx.reduce((s, t) => s + safeAmount(t.amount), 0);
    const isPaidThisMonth = paidInMonth >= monthlyAmount * 0.95;

    const paidBy = mf.paidBy || ownerDisplayName(settings);
    const payerScope = getTransactionPayerScope(
      {
        type: 'Investment',
        category: 'Mutual Fund SIP',
        mfId: mf.id,
        notes: `[Paid by: ${paidBy}]`,
      } as unknown as Transaction,
      settings
    );

    items.push({
      id: `mf-${mf.id}`,
      kind: 'mf_sip',
      name: mf.name,
      institutionOrOrganizer: 'Mutual Fund SIP',
      category: 'Mutual Fund SIP',
      monthlyAmount,
      startDate: startIso,
      startMonth: startMk,
      tenureMonths,
      currentMonthIndex,
      remainingMonths,
      isWithinTenure: true,
      status: mf.mfStatus || 'Active',
      paidBy,
      payerScope,
      paymentMethod: mf.paymentMethod,
      paidInMonth,
      isPaidThisMonth,
      tenureProgressPct,
      tenureLabel,
    });
  }

  // 4. ETF SIPs
  for (const etf of etfPortfolio) {
    if (etf.investmentType !== 'SIP' || etf.includeInBudget === false) continue;
    const monthlyAmount = Math.max(0, Number(etf.monthlyAmount) || 0);
    if (monthlyAmount <= 0) continue;
    const paidBy = etf.paidBy?.trim() || ownerDisplayName(settings);
    const payerScope = getTransactionPayerScope(
      {
        type: 'Investment',
        category: 'ETF SIP',
        notes: `[Paid by: ${paidBy}]`,
      } as unknown as Transaction,
      settings
    );
    items.push({
      id: `etf-${etf.id}`,
      kind: 'etf_sip',
      name: etf.name || etf.symbol,
      institutionOrOrganizer: 'ETF SIP',
      category: 'ETF SIP',
      monthlyAmount,
      startDate: etf.startDate || '2024-01-01',
      startMonth: etf.startMonth || monthKey(etf.startDate || '2024-01-01'),
      tenureMonths: 0,
      currentMonthIndex: 1,
      remainingMonths: 999,
      isWithinTenure: true,
      status: 'Active',
      paidBy,
      payerScope,
      paidInMonth: 0,
      isPaidThisMonth: false,
      tenureProgressPct: 100,
      tenureLabel: 'Ongoing ETF SIP',
    });
  }

  // 5. Active Recurring Renewals due or paid in targetMonth
  const activeRenewals = extractActiveRenewalExpenses(transactions, reminders);
  for (const ren of activeRenewals) {
    if (ren.tx.includeInBudget === false || /\[NoBudget\]/i.test(ren.tx.notes || '')) continue;
    const periodDays = Math.max(1, Number(ren.meta.periodDays) || 30);
    const txAmount = safeAmount(ren.tx.amount);
    if (txAmount <= 0) continue;

    const startMk = monthKey(ren.tx.date);
    const endMk = monthKey(ren.meta.endDate);
    const isMonthlyCycle = periodDays <= 35;
    const isPaidInTargetMonth = startMk === target;
    const isDueInTargetMonth = endMk === target || (isMonthlyCycle && startMk < target && endMk >= target);

    if (!isPaidInTargetMonth && !isDueInTargetMonth) continue;

    const cat = ren.tx.category || 'Subscription';
    const paidBy = getTransactionPayer(ren.tx, settings);
    const payerScope = getTransactionPayerScope(ren.tx, settings);
    const paidInMonth = isPaidInTargetMonth ? txAmount : 0;

    items.push({
      id: `renewal-${ren.tx.id}`,
      kind: 'renewal',
      name: ren.tx.subcategory || ren.tx.category,
      institutionOrOrganizer: ren.meta.periodLabel,
      category: cat,
      monthlyAmount: txAmount,
      startDate: ren.tx.date,
      startMonth: startMk,
      endMonth: endMk,
      tenureMonths: Math.max(1, Math.round(periodDays / 30)),
      currentMonthIndex: 1,
      remainingMonths: Math.max(0, Math.ceil(ren.meta.daysLeft / 30)),
      isWithinTenure: true,
      status: isPaidInTargetMonth ? 'Paid' : ren.meta.isExpired ? 'Expired' : 'Due',
      paidBy,
      payerScope,
      paymentMethod: ren.tx.paymentMethod,
      paidInMonth,
      isPaidThisMonth: isPaidInTargetMonth,
      tenureProgressPct: Math.min(100, Math.max(0, Math.round(((periodDays - ren.meta.daysLeft) / periodDays) * 100))),
      tenureLabel: isPaidInTargetMonth
        ? `Paid ${fmtDateHuman(ren.tx.date)} · ${ren.meta.periodLabel}`
        : `Due ${fmtDateHuman(ren.meta.endDate)} · ${ren.meta.periodLabel}`,
    });
  }

  const loanItems = items.filter((x) => x.kind === 'loan');
  const investmentItems = items.filter((x) => x.kind === 'mf_sip' || x.kind === 'etf_sip' || x.kind === 'chit');
  const renewalItems = items.filter((x) => x.kind === 'renewal');

  const totalLoanEmi = loanItems.reduce((s, x) => s + x.monthlyAmount, 0);
  const totalInvestments = investmentItems.reduce((s, x) => s + x.monthlyAmount, 0);
  const totalRenewals = renewalItems.reduce((s, x) => s + x.monthlyAmount, 0);
  const grandTotal = totalLoanEmi + totalInvestments + totalRenewals;
  const totalPaidInMonth = items.reduce((s, x) => s + x.paidInMonth, 0);

  const suggestedBudgetMap: Record<string, number> = {};
  const myMap: Record<string, number> = {};
  const familyMap: Record<string, number> = {};

  for (const item of items) {
    suggestedBudgetMap[item.category] = (suggestedBudgetMap[item.category] || 0) + item.monthlyAmount;
    if (item.payerScope === 'my') {
      myMap[item.category] = (myMap[item.category] || 0) + item.monthlyAmount;
    } else {
      familyMap[item.category] = (familyMap[item.category] || 0) + item.monthlyAmount;
    }
  }

  const myItems = items.filter((x) => x.payerScope === 'my');
  const familyItems = items.filter((x) => x.payerScope === 'family');

  return {
    targetMonth: target,
    targetMonthLabel: monthLabel(target),
    items,
    loanItems,
    investmentItems,
    renewalItems,
    totalLoanEmi,
    totalInvestments,
    totalRenewals,
    grandTotal,
    totalPaidInMonth,
    suggestedBudgetMap,
    byScope: {
      my: {
        total: myItems.reduce((s, x) => s + x.monthlyAmount, 0),
        map: myMap,
        items: myItems,
      },
      family: {
        total: familyItems.reduce((s, x) => s + x.monthlyAmount, 0),
        map: familyMap,
        items: familyItems,
      },
    },
  };
}

export function resolveBudgetTargetFromPayer(
  scopeOrPaidBy: string,
  settings?: Partial<LedgerSettings> | null,
  transactions: Array<Pick<Transaction, 'notes' | 'addedBy' | 'paymentMethod' | 'visibility' | 'type' | 'category'>> = []
): { scope: 'home' | 'family' | 'member'; memberName?: string } {
  const raw = String(scopeOrPaidBy || '').trim();
  if (!raw || raw === 'home') return { scope: 'home' };
  if (raw === 'family') return { scope: 'family' };
  if (raw.startsWith('member:')) {
    const mName = raw.slice(7).trim();
    return mName ? { scope: 'member', memberName: mName } : { scope: 'family' };
  }

  const payerScope = getTransactionPayerScope(
    {
      type: 'Expense',
      category: 'Other',
      notes: `[Paid by: ${raw}]`,
    } as unknown as Transaction,
    settings
  );
  if (payerScope === 'my') {
    return { scope: 'home' };
  }

  const existingMemberKey = findMemberBudgetKey(settings?.memberBudgets, raw, settings);
  if (existingMemberKey) {
    return { scope: 'member', memberName: existingMemberKey };
  }

  const knownMembers = getBudgetMemberNames(settings, transactions);
  const resolvedNorm = resolvePayerDisplayName(raw, settings).toLowerCase();
  const matchedMember = knownMembers.find(
    (m) => m.name.trim().toLowerCase() === raw.toLowerCase() || (resolvedNorm && m.name.trim().toLowerCase() === resolvedNorm)
  );
  if (matchedMember) {
    return { scope: 'member', memberName: matchedMember.name };
  }

  return { scope: 'family' };
}

export function applyBudgetLimitToState(
  state: Pick<LedgerState, 'budgets' | 'settings'>,
  scopeOrPaidBy: string,
  category: string,
  monthlyLimit: number,
  transactions: Array<Pick<Transaction, 'notes' | 'addedBy' | 'paymentMethod' | 'visibility' | 'type' | 'category'>> = []
): Pick<LedgerState, 'budgets' | 'settings'> {
  const cleanCat = String(category || '').trim();
  if (!cleanCat) return { budgets: state.budgets, settings: state.settings };
  const limit = Math.max(0, Math.round(Number(monthlyLimit) || 0));
  const target = resolveBudgetTargetFromPayer(scopeOrPaidBy, state.settings, transactions);

  if (target.scope === 'member' && target.memberName) {
    const prevMembers = { ...(state.settings.memberBudgets || {}) };
    const canonicalKey =
      findMemberBudgetKey(prevMembers, target.memberName, state.settings) || target.memberName;
    const prevMap = { ...(prevMembers[canonicalKey] || {}) };
    if (limit > 0) {
      prevMap[cleanCat] = limit;
      prevMembers[canonicalKey] = prevMap;
    } else {
      delete prevMap[cleanCat];
      if (Object.keys(prevMap).length === 0) {
        delete prevMembers[canonicalKey];
      } else {
        prevMembers[canonicalKey] = prevMap;
      }
    }
    return {
      budgets: state.budgets,
      settings: {
        ...state.settings,
        memberBudgets: prevMembers,
      },
    };
  }

  if (target.scope === 'family') {
    const nextFamily = { ...(state.settings.familyBudgets || {}) };
    if (limit > 0) {
      nextFamily[cleanCat] = limit;
    } else {
      delete nextFamily[cleanCat];
    }
    return {
      budgets: state.budgets,
      settings: {
        ...state.settings,
        familyBudgets: nextFamily,
      },
    };
  }

  const nextBudgets = { ...(state.budgets || {}) };
  if (limit > 0) {
    nextBudgets[cleanCat] = limit;
  } else {
    delete nextBudgets[cleanCat];
  }
  return {
    budgets: nextBudgets,
    settings: state.settings,
  };
}

export function reconcileTenureBudgetCategories(
  state: LedgerState,
  categories: Array<'Loan EMI' | 'Mutual Fund SIP' | 'ETF SIP' | 'Chit Fund'>,
  targetMonth: string = monthKey(todayISO())
): Pick<LedgerState, 'budgets' | 'settings'> {
  if (!categories.length) return { budgets: state.budgets, settings: state.settings };

  const summary = getTenureMonthlyCommitments(targetMonth, {
    loans: state.loans,
    mfPortfolio: state.mfPortfolio,
    etfPortfolio: state.etfPortfolio,
    chitFunds: state.chitFunds || [],
    reminders: state.reminders,
    transactions: state.transactions,
    settings: state.settings,
  });

  const nextHome = { ...(state.budgets || {}) };
  const nextFamily = { ...(state.settings.familyBudgets || {}) };
  const nextMembers: Record<string, BudgetMap> = {};
  for (const [k, v] of Object.entries(state.settings.memberBudgets || {})) {
    nextMembers[k] = { ...(v || {}) };
  }

  for (const cat of categories) {
    let homeSum = 0;
    let familySum = 0;
    const memberSums = new Map<string, number>();

    for (const item of summary.items) {
      if (item.category !== cat) continue;
      if (item.payerScope === 'my') {
        homeSum += item.monthlyAmount;
      } else {
        const resolved = resolveBudgetTargetFromPayer(
          item.paidBy,
          state.settings,
          state.transactions
        );
        if (resolved.scope === 'member' && resolved.memberName) {
          const key =
            findMemberBudgetKey(nextMembers, resolved.memberName, state.settings) ||
            resolved.memberName;
          memberSums.set(key, (memberSums.get(key) || 0) + item.monthlyAmount);
        } else {
          familySum += item.monthlyAmount;
        }
      }
    }

    if (homeSum > 0) nextHome[cat] = Math.round(homeSum);
    else delete nextHome[cat];

    if (familySum > 0) nextFamily[cat] = Math.round(familySum);
    else delete nextFamily[cat];

    const memberKeys = new Set<string>([...Object.keys(nextMembers), ...memberSums.keys()]);
    for (const mKey of memberKeys) {
      const mSum = Math.round(memberSums.get(mKey) || 0);
      const mapCopy = { ...(nextMembers[mKey] || {}) };
      if (mSum > 0) {
        mapCopy[cat] = mSum;
        nextMembers[mKey] = mapCopy;
      } else {
        delete mapCopy[cat];
        if (Object.keys(mapCopy).length === 0) {
          delete nextMembers[mKey];
        } else {
          nextMembers[mKey] = mapCopy;
        }
      }
    }
  }

  return {
    budgets: nextHome,
    settings: {
      ...state.settings,
      familyBudgets: nextFamily,
      memberBudgets: nextMembers,
    },
  };
}

