import type {
  AnimalEntry,
  LedgerSettings,
  Loan,
  Reminder,
  Transaction,
  TransactionType,
} from '../types/ledger';
import {
  EXPENSE_CATEGORIES,
  INCOME_CATEGORIES,
  INVESTMENT_TYPES,
  TRANSFER_CATEGORIES,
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

export function paymentMethodsFor(type: TransactionType, settings: LedgerSettings): string[] {
  const banks = settings.banks || [];
  const cards = (settings.cards || []).map((c) => c.name);
  if (type === 'Income') return ['Cash', ...banks];
  if (type === 'Transfer') return [...banks, ...cards, 'Cash'];
  return [...banks, ...cards, 'UPI', 'Cash'];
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

export function loanNextDueDate(loan: Loan, fromDate = new Date()): Date {
  const today = new Date(fromDate.getFullYear(), fromDate.getMonth(), fromDate.getDate());
  const thisMonthDue = loanDueDateForMonth(loan, today.getFullYear(), today.getMonth());
  if (thisMonthDue >= today) return thisMonthDue;
  return loanDueDateForMonth(loan, today.getFullYear(), today.getMonth() + 1);
}

export interface LoanScheduleSummary {
  payment: number;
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

  const matchingTx = transactions.filter(
    (t) =>
      t.type === 'Loan Payment' &&
      (t.loanId === loan.id ||
        t.subcategory.toLowerCase() === loan.name.toLowerCase() ||
        t.notes.toLowerCase().includes(loan.name.toLowerCase()))
  );

  const totalPaid = matchingTx.reduce((sum, t) => sum + (Number(t.amount) || 0), 0);
  const monthlyRate = annualRate / 12 / 100;

  let remaining = principal;
  let principalPaid = 0;
  let interestPaid = 0;

  if (loan.loanMode === 'Renewable - interest only') {
    const monthlyInterest = (principal * annualRate) / 100 / 12;
    const annualInterest = (principal * annualRate) / 100;
    interestPaid = Math.min(totalPaid, annualInterest);
    principalPaid = Math.max(0, totalPaid - interestPaid);
    remaining = loan.loanStatus === 'Foreclosed' ? 0 : Math.max(0, principal - principalPaid);
    const nextDue = loanNextDueDate(loan);
    const today = new Date();
    const dueInDays = Math.ceil((nextDue.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);
    return {
      payment: monthlyInterest,
      interestDue: annualInterest,
      annualRate,
      principalPaid,
      interestPaid,
      totalPaid,
      balance: remaining,
      nextDue,
      dueInDays,
      installmentsPaidCount: matchingTx.length,
      progressPct: principal > 0 ? Math.min(100, (principalPaid / principal) * 100) : 0,
    };
  }

  // Standard amortizing schedule applied against actual payments logged
  let paymentBudget = totalPaid;
  for (let m = 0; m < tenure && paymentBudget > 0 && remaining > 0; m++) {
    const interestForMonth = remaining * monthlyRate;
    const installment = Math.min(paymentBudget, Math.max(computedEmi, 0));
    const interestPortion = Math.min(installment, interestForMonth);
    const principalPortion = Math.min(remaining, Math.max(0, installment - interestPortion));
    interestPaid += interestPortion;
    principalPaid += principalPortion;
    remaining = Math.max(0, remaining - principalPortion);
    paymentBudget -= installment;
  }
  if (paymentBudget > 0 && remaining > 0) {
    const extra = Math.min(remaining, paymentBudget);
    principalPaid += extra;
    remaining = Math.max(0, remaining - extra);
  }
  if (loan.loanStatus === 'Foreclosed') {
    remaining = 0;
  }

  const nextDue = loanNextDueDate(loan);
  const today = new Date();
  const dueInDays = Math.ceil((nextDue.getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86400000);

  return {
    payment: computedEmi,
    interestDue: remaining * monthlyRate,
    annualRate,
    principalPaid,
    interestPaid,
    totalPaid,
    balance: remaining,
    nextDue,
    dueInDays,
    installmentsPaidCount: matchingTx.length,
    progressPct: principal > 0 ? Math.min(100, ((principal - remaining) / principal) * 100) : 0,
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
