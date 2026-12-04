import type {
  AnimalEntry,
  DailyTask,
  ETFItem,
  LedgerSettings,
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

export function formatINR(value: number): string {
  const num = Number(value) || 0;
  const sign = num < 0 ? '-' : '';
  return `${sign}\u20B9${Math.abs(num).toLocaleString('en-IN', {
    minimumFractionDigits: Math.abs(num) % 1 !== 0 ? 2 : 0,
    maximumFractionDigits: 2,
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

export function categoriesFor(type: TransactionType): string[] {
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

export function paymentMethodsFor(type: TransactionType, settings?: LedgerSettings): string[] {
  const banks = settings?.banks || [];
  const cards = (settings?.cards || []).map((c) => c.name);
  if (type === 'Income') return ['Cash', ...banks];
  if (type === 'Transfer') return [...banks, ...cards, 'Cash'];
  return [...banks, ...cards, 'UPI', 'Cash'];
}

export function isCalcTransaction(t: Pick<Transaction, 'approvalStatus' | 'status'>): boolean {
  if (t.status === 'deleted') return false;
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
}

export function stockValuation(p: PortfolioItem): HoldingValuation {
  const qty = Math.max(0, Number(p.quantity) || 0);
  const avg = Math.max(0, Number(p.avgCost) || 0);
  const invested = qty * avg;
  const livePrice = (Number(p.livePrice) || 0) > 0 ? Number(p.livePrice) : avg;
  const mvRaw = Number(p.marketValue) || 0;
  const marketValue = mvRaw > 0 ? mvRaw : qty * livePrice;
  const pnl = marketValue - invested;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return { invested, livePrice, marketValue, pnl, pnlPct };
}

export function mfValuation(m: MFItem): HoldingValuation {
  const units = Math.max(0, Number(m.units) || 0);
  const avg = Math.max(0, Number(m.avgCost) || 0);
  const invRaw = Number(m.invested) || 0;
  const invested = invRaw > 0 ? invRaw : units * avg;
  const livePrice = (Number(m.livePrice) || 0) > 0 ? Number(m.livePrice) : avg;
  const mvRaw = Number(m.marketValue) || 0;
  const marketValue = mvRaw > 0 ? mvRaw : units * livePrice > 0 ? units * livePrice : invested;
  const pnl = marketValue - invested;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return { invested, livePrice, marketValue, pnl, pnlPct };
}

export function etfValuation(e: ETFItem): HoldingValuation {
  const qty = Math.max(0, Number(e.quantity) || 0);
  const avg = Math.max(0, Number(e.avgCost) || 0);
  const invested = qty * avg;
  const livePrice = (Number(e.livePrice) || 0) > 0 ? Number(e.livePrice) : avg;
  const mvRaw = Number(e.marketValue) || 0;
  const marketValue = mvRaw > 0 ? mvRaw : qty * livePrice;
  const pnl = marketValue - invested;
  const pnlPct = invested > 0 ? (pnl / invested) * 100 : 0;
  return { invested, livePrice, marketValue, pnl, pnlPct };
}

export function isFarmTransaction(t: Transaction): boolean {
  return (
    t.category === 'Farm Income' ||
    t.category === 'Farm Expense' ||
    t.category === 'Cow Milk Sale' ||
    String(t.category).startsWith('Livestock') ||
    String(t.subcategory).toLowerCase().includes('farm') ||
    String(t.notes).includes('[Farm Entry:')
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

export function isExpenseOutflow(
  t: Pick<Transaction, 'type' | 'category'> & Partial<Pick<Transaction, 'mfId'>>
): boolean {
  if (t.type === 'Expense' || t.type === 'Loan Payment') return true;
  if (isMutualFundOutflow(t)) return true;
  const catLower = String(t.category || '').trim().toLowerCase();
  return (
    catLower === 'loan emi' ||
    catLower === 'loan interest' ||
    catLower === 'loan foreclosure' ||
    catLower === 'loan payment'
  );
}

function collectOwnerAndFamilyIdentifiers(settings?: Partial<LedgerSettings> | null) {
  const ownerIds = new Set<string>(['me', 'owner', 'self', 'my']);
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
  for (const m of settings?.familyMembers || []) {
    const mEmail = String(m.email || '').trim().toLowerCase();
    if (mEmail && mEmail === ownerEmailLower) continue;
    addId(familyIds, m.name);
    addId(familyIds, m.email);
  }
  for (const rawEmail of settings?.accessEmails || []) {
    const clean = String(rawEmail || '').trim().toLowerCase();
    if (!clean || clean === ownerEmailLower) continue;
    addId(familyIds, clean);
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
  const ownerEmailLower = String(settings?.ownerEmail || '').trim().toLowerCase();
  const ownerProfileEmailLower = String(settings?.ownerProfile?.email || '').trim().toLowerCase();
  const ownerLabel = ownerDisplayName(settings);

  if (
    lower === 'me' ||
    lower === 'owner' ||
    lower === 'self' ||
    (ownerEmailLower && (lower === ownerEmailLower || lower === ownerEmailLower.split('@')[0])) ||
    (ownerProfileEmailLower && (lower === ownerProfileEmailLower || lower === ownerProfileEmailLower.split('@')[0]))
  ) {
    return ownerLabel;
  }

  for (const m of settings?.familyMembers || []) {
    const mEmail = String(m.email || '').trim().toLowerCase();
    if (mEmail && (lower === mEmail || lower === mEmail.split('@')[0])) {
      return m.name?.trim() || (mEmail.includes('@') ? mEmail.split('@')[0] : mEmail);
    }
    if (m.name?.trim() && lower === m.name.trim().toLowerCase()) {
      return m.name.trim();
    }
  }

  if (trimmed.includes('@')) {
    return trimmed.split('@')[0];
  }
  return trimmed;
}

export function getTransactionPayer(
  tx: Pick<Transaction, 'notes' | 'addedBy' | 'paymentMethod'>,
  settings?: Partial<LedgerSettings> | null
): string {
  const rawNotes = String(tx.notes || '');
  const match = rawNotes.match(/\[((?:Paid by|From\/To|By):[^\]]+)\]/i);
  if (match) {
    const parts = match[1].split('|').map((s) => s.trim());
    for (const part of parts) {
      if (part.toLowerCase().startsWith('paid by:')) {
        const explicit = part.slice(8).trim();
        if (explicit) {
          return resolvePayerDisplayName(explicit, settings) || explicit;
        }
      }
    }
  }
  if (tx.addedBy?.trim()) {
    return resolvePayerDisplayName(tx.addedBy, settings) || tx.addedBy.trim();
  }
  return 'Household';
}

export function getTransactionPayerScope(
  tx: Pick<Transaction, 'notes' | 'addedBy' | 'visibility' | 'type' | 'category'>,
  settings?: Partial<LedgerSettings> | null
): 'my' | 'family' {
  if (tx.visibility === 'Only me') return 'my';

  const { ownerIds, familyIds } = collectOwnerAndFamilyIdentifiers(settings);

  const rawNotes = String(tx.notes || '');
  const match = rawNotes.match(/\[((?:Paid by|From\/To|By):[^\]]+)\]/i);
  let explicitPaidBy = '';
  if (match) {
    const parts = match[1].split('|').map((s) => s.trim());
    for (const part of parts) {
      if (part.toLowerCase().startsWith('paid by:')) {
        explicitPaidBy = part.slice(8).trim();
        break;
      }
    }
  }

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

  const catLower = String(tx.category || '').trim().toLowerCase();
  const isLoanTx =
    tx.type === 'Loan Payment' ||
    catLower === 'loan emi' ||
    catLower === 'loan interest' ||
    catLower === 'loan foreclosure' ||
    catLower === 'loan payment';
  const isMfTx = isMutualFundOutflow(tx);

  if ((isLoanTx || isMfTx) && (!addedNorm || ownerIds.has(addedNorm) || ownerIds.has(addedLocal))) {
    return 'my';
  }

  return 'family';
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

export function parsePaymentMetaNote(
  tx: Pick<Transaction, 'notes' | 'addedBy' | 'paymentMethod'>,
  settings?: Partial<LedgerSettings> | null
): {
  paidBy: string;
  fromWhom: string;
  via: string;
  cleanNotes: string;
} {
  const raw = String(tx.notes || '');
  const match = raw.match(/\[((?:Paid by|From\/To|By):[^\]]+)\]/i);
  let paidBy = '';
  let fromWhom = '';
  let via = '';
  if (match) {
    const parts = match[1].split('|').map((s) => s.trim());
    for (const part of parts) {
      const lower = part.toLowerCase();
      if (lower.startsWith('paid by:')) paidBy = part.slice(8).trim();
      else if (lower.startsWith('from/to:')) fromWhom = part.slice(8).trim();
      else if (lower.startsWith('by:')) via = part.slice(3).trim();
    }
  }
  const cleanNotes = (match ? raw.replace(match[0], '') : raw)
    .replace(/\[(?:MF|Loan):[^\]]+\]/gi, '')
    .trim();
  const rawPaidBy = paidBy || tx.addedBy || '';
  const resolvedPaidBy = rawPaidBy
    ? resolvePayerDisplayName(rawPaidBy, settings) || rawPaidBy
    : 'Household';
  const resolvedFromWhom =
    fromWhom && ['owner', 'me', 'self'].includes(fromWhom.toLowerCase())
      ? resolvePayerDisplayName(fromWhom, settings) || fromWhom
      : fromWhom;
  return {
    paidBy: resolvedPaidBy,
    fromWhom: resolvedFromWhom || '—',
    via: via || tx.paymentMethod || 'Cash',
    cleanNotes,
  };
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
  const interestOnlyTxPaid = matchingTx
    .filter((t) => String(t.category || '').trim().toLowerCase() === 'loan interest')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const foreclosureTxPaid = matchingTx
    .filter((t) => String(t.category || '').trim().toLowerCase() === 'loan foreclosure')
    .reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const regularPaid = Math.max(0, totalPaid - interestOnlyTxPaid - foreclosureTxPaid);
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

  // Standard EMI loan:
  // Total Payable = EMI * Tenure
  // Total Interest = Total Payable - Principal (floored at 0)
  // Remaining Amount = Total Payable - Total Paid (floored at 0, or 0 when Foreclosed)
  const totalPayable = Math.max(0, computedEmi * tenure);
  const totalInterest = Math.max(0, totalPayable - principal);
  const remaining = loan.loanStatus === 'Foreclosed' ? 0 : Math.max(0, totalPayable - totalPaid);

  let principalPaid = 0;
  let interestPaid = 0;

  if (totalPayable > 0 && totalInterest > 0) {
    const interestRatio = totalInterest / totalPayable;
    const scheduledRegularCovered = Math.min(regularPaid, totalPayable);
    const regularInterest = scheduledRegularCovered * interestRatio;
    const regularPrincipal = scheduledRegularCovered - regularInterest;
    const extraRegular = Math.max(0, regularPaid - scheduledRegularCovered);

    principalPaid = Math.min(principal, regularPrincipal + foreclosureTxPaid);
    const remainingPrincipalAfter = Math.max(0, principal - principalPaid);
    const extraToPrincipal = Math.min(remainingPrincipalAfter, extraRegular);
    principalPaid += extraToPrincipal;
    interestPaid = Math.max(0, totalPaid - principalPaid);
  } else {
    principalPaid = Math.min(principal, regularPaid + foreclosureTxPaid);
    interestPaid = Math.max(0, totalPaid - principalPaid);
    if (interestOnlyTxPaid > 0 && interestPaid < interestOnlyTxPaid) {
      interestPaid = interestOnlyTxPaid;
      principalPaid = Math.max(0, totalPaid - interestPaid);
    }
  }

  const remainingPrincipalEst = Math.max(0, principal - principalPaid);
  const nextDue = loanNextDueDate(loan, new Date(), paidMonths);
  const today = new Date();
  const dueInDays = Math.ceil((nextDue.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);

  return {
    payment: computedEmi,
    totalPayable,
    totalInterest,
    interestDue: loan.loanStatus === 'Foreclosed' || remaining <= 0 ? 0 : remainingPrincipalEst * monthlyRate,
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
        : totalPayable > 0
          ? Math.min(100, (totalPaid / totalPayable) * 100)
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

// --- Animal Register Extractor ---
export function extractAnimalRegister(transactions: Transaction[]): AnimalEntry[] {
  const entries: AnimalEntry[] = [];
  for (const t of transactions) {
    const notes = String(t.notes || '');
    const sub = String(t.subcategory || '');
    const isAnimalCat =
      t.category === 'Livestock - Cow' ||
      t.category === 'Livestock - Goat' ||
      t.category === 'Livestock - Hen' ||
      sub.startsWith('Animal Register');

    if (!isAnimalCat) continue;

    const farmMatch = notes.match(/\[Farm Entry:\s*(.*?)\]/);
    const metaTokens = (farmMatch ? farmMatch[1] : '').split('|').map((s) => s.trim());
    const subTokens = sub.split('|').map((s) => s.trim());

    const findKV = (tokens: string[], prefix: string) => {
      const hit = tokens.find((tok) => tok.toLowerCase().startsWith(prefix.toLowerCase()));
      return hit ? hit.slice(prefix.length).trim() : '';
    };

    let animalType: 'Cow' | 'Goat' | 'Hen' = 'Cow';
    const joined = `${t.category} ${metaTokens.join(' ')} ${subTokens.join(' ')}`.toLowerCase();
    if (joined.includes('goat')) animalType = 'Goat';
    else if (joined.includes('hen') || joined.includes('poultry') || joined.includes('chick')) animalType = 'Hen';

    const animalId = findKV(metaTokens, 'Animal ID:') || findKV(subTokens, 'Animal ID:') || `FARM-${t.id.slice(0, 6).toUpperCase()}`;
    const batchName = findKV(metaTokens, 'Batch:') || findKV(subTokens, 'Batch:') || 'Main Herd';
    const breed = findKV(subTokens, 'Breed:') || 'Local';
    const gender = findKV(subTokens, 'Gender:') || 'Female';
    const purpose = findKV(subTokens, 'Purpose:') || (animalType === 'Cow' ? 'Milk' : animalType === 'Hen' ? 'Eggs' : 'Breeding');
    const rawStatus = findKV(subTokens, 'Status:') || 'Active';
    const status = (['Active', 'Sold', 'Deceased', 'Transferred'].includes(rawStatus) ? rawStatus : 'Active') as AnimalEntry['status'];

    entries.push({
      sourceTransactionId: t.id,
      animalType,
      batchName,
      animalId,
      breed,
      gender,
      purpose,
      status,
      amount: Number(t.amount) || 0,
      date: t.date,
      notes: notes.replace(/\[Farm Entry:\s*.*?\]/, '').trim(),
      sourceNotes: notes,
      sourceSubcategory: sub,
    });
  }
  return entries;
}
