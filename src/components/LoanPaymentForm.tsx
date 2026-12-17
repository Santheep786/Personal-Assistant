import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, X } from 'lucide-react';
import type {
  LedgerSettings,
  Loan,
  LoanPaymentDetails,
  Transaction,
  UserRole,
} from '../types/ledger';
import { ownerDisplayName } from '../lib/defaults';
import {
  fmtDateHuman,
  formatINR,
  monthLabel,
  parsePaymentMetaNote,
  paymentMethodsFor,
  todayISO,
  type LoanScheduleSummary,
} from '../lib/ledgerMath';
import { describeTransactionMatch, findDuplicateTransactions } from '../lib/duplicateCheck';
import { ConfirmModal, DuplicateWarningBanner } from './ui';

const MONTHS = [
  { value: 1, label: 'January' },
  { value: 2, label: 'February' },
  { value: 3, label: 'March' },
  { value: 4, label: 'April' },
  { value: 5, label: 'May' },
  { value: 6, label: 'June' },
  { value: 7, label: 'July' },
  { value: 8, label: 'August' },
  { value: 9, label: 'September' },
  { value: 10, label: 'October' },
  { value: 11, label: 'November' },
  { value: 12, label: 'December' },
];

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

function daysInMonth(year: number, month1To12: number): number {
  return new Date(year, month1To12, 0).getDate();
}

function parseYMD(iso: string): { year: number; month: number; day: number } {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (m) {
    const year = Number(m[1]);
    const month = Math.min(12, Math.max(1, Number(m[2])));
    const day = Math.min(daysInMonth(year, month), Math.max(1, Number(m[3])));
    return { year, month, day };
  }
  const now = new Date();
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
  };
}

function uniqueStrings(items: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const trimmed = String(item || '').trim();
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
  }
  return out;
}

function resolveDropdownChoice(
  rawValue: string | undefined,
  options: string[],
  fallback: string
): { choice: string; custom: string } {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed || trimmed === '—') {
    return { choice: fallback, custom: '' };
  }
  const match = options.find((opt) => opt.toLowerCase() === trimmed.toLowerCase());
  if (match) {
    return { choice: match, custom: '' };
  }
  return { choice: '__custom__', custom: trimmed };
}

export function LoanPaymentForm({
  loan,
  schedule,
  settings,
  userEmail,
  userRole = 'owner',
  compact = false,
  initialTransaction,
  existingTransactions = [],
  onSubmit,
  onCancel,
}: {
  loan: Loan;
  schedule: LoanScheduleSummary;
  settings?: LedgerSettings;
  userEmail?: string;
  userRole?: UserRole;
  compact?: boolean;
  initialTransaction?: Transaction;
  existingTransactions?: Transaction[];
  onSubmit: (details: LoanPaymentDetails) => Promise<void> | void;
  onCancel: () => void;
}) {
  const isEditing = Boolean(initialTransaction);
  const defaultCategory: LoanPaymentDetails['category'] =
    loan.loanMode === 'Renewable - interest only' ? 'Loan Interest' : 'Loan EMI';

  const defaultAmount =
    defaultCategory === 'Loan Interest'
      ? Math.round(schedule.interestDue > 0 ? schedule.interestDue : schedule.payment)
      : Math.round(schedule.payment > 0 ? schedule.payment : schedule.balance);

  const payerOptions = useMemo(() => {
    const ownerLabel = ownerDisplayName(settings);
    const memberLabels = (settings?.familyMembers || []).map(
      (m) => m.name?.trim() || m.email?.trim()
    );
    return uniqueStrings([
      ownerLabel,
      userEmail && userEmail !== settings?.ownerEmail ? userEmail : '',
      ...memberLabels,
      'Household / Joint',
    ]);
  }, [settings, userEmail]);

  const defaultPaidBy = useMemo(() => {
    if (userRole !== 'owner' && userEmail) {
      const match = (settings?.familyMembers || []).find(
        (m) => m.email?.trim().toLowerCase() === userEmail.trim().toLowerCase()
      );
      return match?.name?.trim() || userEmail;
    }
    return payerOptions[0] || ownerDisplayName(settings);
  }, [payerOptions, settings, userEmail, userRole]);

  const fromOptions = useMemo(() => {
    const ownerLabel =
      settings?.ownerProfile?.name?.trim() ||
      settings?.ownerEmail?.trim() ||
      '';
    const memberLabels = (settings?.familyMembers || []).map(
      (m) => m.name?.trim() || m.email?.trim()
    );
    return uniqueStrings([
      'Self / Primary Account',
      ownerLabel,
      ...memberLabels,
      ...(settings?.banks || []),
      loan.lender ? `${loan.lender} (Lender)` : '',
      'Joint Household Account',
    ]);
  }, [loan.lender, settings]);

  const methodOptions = useMemo(() => {
    const base = paymentMethodsFor('Loan Payment', settings);
    return uniqueStrings([
      ...base,
      'UPI',
      'Auto-Debit / NACH',
      'Cash',
      ...(settings?.banks || []),
      ...(settings?.cards || []).map((c) => c.name),
    ]);
  }, [settings]);

  const initialMeta = useMemo(
    () => (initialTransaction ? parsePaymentMetaNote(initialTransaction, settings) : null),
    [initialTransaction, settings]
  );

  const initialCategory: LoanPaymentDetails['category'] =
    initialTransaction?.category === 'Loan EMI' ||
    initialTransaction?.category === 'Loan Interest' ||
    initialTransaction?.category === 'Loan Foreclosure'
      ? initialTransaction.category
      : defaultCategory;

  const initialPaidByResolved = resolveDropdownChoice(
    initialMeta?.paidBy,
    payerOptions,
    defaultPaidBy
  );
  const initialFromWhomResolved = resolveDropdownChoice(
    initialMeta?.fromWhom,
    fromOptions,
    fromOptions[0] || 'Self / Primary Account'
  );
  const initialMethodResolved = resolveDropdownChoice(
    initialTransaction ? initialMeta?.via || initialTransaction.paymentMethod : '',
    methodOptions,
    methodOptions[0] || 'Cash'
  );

  const [category, setCategory] = useState<LoanPaymentDetails['category']>(initialCategory);
  const [amount, setAmount] = useState<string>(
    initialTransaction
      ? String(initialTransaction.amount)
      : defaultAmount > 0
      ? String(defaultAmount)
      : ''
  );
  const [date, setDate] = useState<string>(
    initialTransaction
      ? (initialTransaction.loanInstallmentDate || initialTransaction.date || todayISO()).slice(0, 10)
      : todayISO()
  );
  const [paidByChoice, setPaidByChoice] = useState<string>(initialPaidByResolved.choice);
  const [customPaidBy, setCustomPaidBy] = useState<string>(initialPaidByResolved.custom);
  const [fromWhomChoice, setFromWhomChoice] = useState<string>(initialFromWhomResolved.choice);
  const [customFromWhom, setCustomFromWhom] = useState<string>(initialFromWhomResolved.custom);
  const [methodChoice, setMethodChoice] = useState<string>(initialMethodResolved.choice);
  const [customMethod, setCustomMethod] = useState<string>(initialMethodResolved.custom);
  const [notes, setNotes] = useState<string>(initialMeta?.cleanNotes || '');
  const [err, setErr] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [pendingDuplicate, setPendingDuplicate] = useState<{
    details: LoanPaymentDetails;
    matchLines: string[];
  } | null>(null);

  const { year, month, day } = parseYMD(date);
  const currentYear = new Date().getFullYear();
  const minYear = Math.min(2015, year, currentYear - 10);
  const maxYear = Math.max(currentYear + 2, year);
  const years = Array.from({ length: maxYear - minYear + 1 }, (_, i) => minYear + i).reverse();
  const maxDays = daysInMonth(year, month);
  const days = Array.from({ length: maxDays }, (_, i) => i + 1);

  const updateDateParts = (nextY: number, nextM: number, nextD: number) => {
    const clampedM = Math.min(12, Math.max(1, nextM));
    const clampedD = Math.min(daysInMonth(nextY, clampedM), Math.max(1, nextD));
    setDate(`${nextY}-${pad2(clampedM)}-${pad2(clampedD)}`);
  };

  const handleCategoryChange = (nextCat: LoanPaymentDetails['category']) => {
    setCategory(nextCat);
    if (isEditing) return;
    if (nextCat === 'Loan Foreclosure') {
      setAmount(String(Math.max(0, Math.round(schedule.balance))));
    } else if (nextCat === 'Loan Interest') {
      const interestAmt = Math.round(schedule.interestDue > 0 ? schedule.interestDue : schedule.payment);
      setAmount(String(Math.max(0, interestAmt)));
    } else {
      const emiAmt = Math.round(schedule.payment > 0 ? schedule.payment : schedule.balance);
      setAmount(String(Math.max(0, emiAmt)));
    }
  };

  const resolvedPaidBy =
    paidByChoice === '__custom__' ? customPaidBy.trim() : paidByChoice.trim();
  const resolvedFromWhom =
    fromWhomChoice === '__custom__' ? customFromWhom.trim() : fromWhomChoice.trim();
  const resolvedMethod =
    methodChoice === '__custom__' ? customMethod.trim() : methodChoice.trim();

  const parsedAmt = Number(amount);
  const validAmt = Number.isFinite(parsedAmt) && parsedAmt > 0 ? parsedAmt : 0;
  const baseBalanceForPreview =
    isEditing && initialTransaction
      ? String(initialTransaction.category || '').trim().toLowerCase() === 'loan interest'
        ? schedule.balance
        : Math.min(
            Math.max(0, schedule.totalPayable || schedule.balance + (Number(initialTransaction.amount) || 0)),
            schedule.balance + (Number(initialTransaction.amount) || 0)
          )
      : schedule.balance;
  const estBalanceAfter =
    category === 'Loan Interest'
      ? baseBalanceForPreview
      : Math.max(0, baseBalanceForPreview - validAmt);

  const duplicateMatchLines = useMemo(() => {
    if (!validAmt || !date) return [];
    return findDuplicateTransactions(
      {
        date,
        type: 'Loan Payment',
        category,
        subcategory: loan.name,
        amount: validAmt,
        loanId: loan.id,
      },
      existingTransactions,
      { excludeId: initialTransaction?.id }
    ).map(describeTransactionMatch);
  }, [validAmt, date, category, loan.name, loan.id, existingTransactions, initialTransaction?.id]);

  const executeSubmit = async (details: LoanPaymentDetails) => {
    setErr('');
    setSaving(true);
    try {
      await onSubmit(details);
    } catch (error) {
      setErr(
        error instanceof Error
          ? error.message
          : 'Failed to record loan payment.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setErr('Enter a valid payment amount greater than ₹0.');
      return;
    }
    if (!resolvedPaidBy) {
      setErr('Select or enter who paid this payment ("By Whom").');
      return;
    }
    if (!resolvedFromWhom) {
      setErr('Select or enter the source/counterparty ("From Whom").');
      return;
    }
    if (!resolvedMethod) {
      setErr('Select or enter the payment channel ("By Which").');
      return;
    }
    const details: LoanPaymentDetails = {
      amount: parsedAmt,
      date,
      category,
      paymentMethod: resolvedMethod,
      paidBy: resolvedPaidBy,
      fromWhom: resolvedFromWhom,
      notes: notes.trim(),
    };
    if (duplicateMatchLines.length > 0) {
      setPendingDuplicate({ details, matchLines: duplicateMatchLines });
      return;
    }
    await executeSubmit(details);
  };

  return (
    <form
      onSubmit={handleSubmit}
      className={`rounded-xl border border-[#2F6647]/30 bg-[#FAF8F3] dark:bg-[#162032] ${
        compact ? 'p-3.5 space-y-3' : 'p-4 space-y-4'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-[#E4DDD0] dark:border-[#27354A] pb-2.5">
        <div>
          <h4 className="font-display text-base font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {isEditing ? `Edit Payment · ${loan.name}` : `Record Payment · ${loan.name}`}
          </h4>
          <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
            Choose payer (By Whom), source (From Whom), channel (By Which), and exact Date / Month / Year — automatically counted in loan, monthly, and FY tallies.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close payment form"
          className="p-1 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {err && (
        <div className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">
          {err}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {/* Payment Type */}
        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Payment Type
          </span>
          <select
            value={category}
            onChange={(e) =>
              handleCategoryChange(e.target.value as LoanPaymentDetails['category'])
            }
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-sm text-[#192231] dark:text-[#EEF2F7]"
          >
            <option value="Loan EMI">Loan EMI</option>
            <option value="Loan Interest">Loan Interest</option>
            <option value="Loan Foreclosure">Loan Foreclosure</option>
          </select>
        </label>

        {/* Amount */}
        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Amount Paid (INR)
          </span>
          <input
            type="number"
            required
            min="1"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="Enter amount"
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7]"
          />
        </label>

        {/* By Which (Payment Channel / Mode) */}
        <div className="space-y-1.5">
          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              By Which (Payment Mode / Account)
            </span>
            <select
              value={methodChoice}
              onChange={(e) => setMethodChoice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-sm text-[#192231] dark:text-[#EEF2F7]"
            >
              {methodOptions.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
              <option value="__custom__">Other (Enter method)...</option>
            </select>
          </label>
          {methodChoice === '__custom__' && (
            <input
              type="text"
              value={customMethod}
              onChange={(e) => setCustomMethod(e.target.value)}
              placeholder="e.g. IMPS, Cheque, PhonePe"
              className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
            />
          )}
        </div>

        {/* By Whom */}
        <div className="space-y-1.5">
          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              By Whom (Paid By)
            </span>
            <select
              value={paidByChoice}
              onChange={(e) => setPaidByChoice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-sm text-[#192231] dark:text-[#EEF2F7]"
            >
              {payerOptions.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
              <option value="__custom__">Other (Custom name)...</option>
            </select>
          </label>
          {paidByChoice === '__custom__' && (
            <input
              type="text"
              value={customPaidBy}
              onChange={(e) => setCustomPaidBy(e.target.value)}
              placeholder="Enter payer name"
              className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
            />
          )}
        </div>

        {/* From Whom */}
        <div className="space-y-1.5">
          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              From Whom (Source / Counterparty)
            </span>
            <select
              value={fromWhomChoice}
              onChange={(e) => setFromWhomChoice(e.target.value)}
              className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-sm text-[#192231] dark:text-[#EEF2F7]"
            >
              {fromOptions.map((f) => (
                <option key={f} value={f}>
                  {f}
                </option>
              ))}
              <option value="__custom__">Other (Custom person/source)...</option>
            </select>
          </label>
          {fromWhomChoice === '__custom__' && (
            <input
              type="text"
              value={customFromWhom}
              onChange={(e) => setCustomFromWhom(e.target.value)}
              placeholder="Enter source person or account"
              className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
            />
          )}
        </div>

        {/* Notes */}
        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Reference / Notes (Optional)
          </span>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="UTR, receipt #, or remark"
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-sm text-[#192231] dark:text-[#EEF2F7]"
          />
        </label>
      </div>

      {/* Explicit Date / Month / Year selector */}
      <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
            <Calendar className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
            Payment Date (Date · Month · Year)
          </span>
          <div className="flex items-center gap-2">
            <span className="font-mono-num text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
              Selected: <strong>{fmtDateHuman(date)}</strong>
            </span>
            <button
              type="button"
              onClick={() => setDate(todayISO())}
              className="px-2 py-0.5 rounded border border-[#E4DDD0] dark:border-[#27354A] text-[11px] font-semibold text-[#2F6647] dark:text-[#57B67D] hover:bg-[#FAF8F3] dark:hover:bg-[#1A2538]"
            >
              Today
            </button>
          </div>
        </div>
        <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5 items-end">
          <label className="block">
            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              Date (Day)
            </span>
            <select
              value={day}
              onChange={(e) => updateDateParts(year, month, Number(e.target.value))}
              className="w-full px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            >
              {days.map((d) => (
                <option key={d} value={d}>
                  {pad2(d)}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              Month
            </span>
            <select
              value={month}
              onChange={(e) => updateDateParts(year, Number(e.target.value), day)}
              className="w-full px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-sm"
            >
              {MONTHS.map((m) => (
                <option key={m.value} value={m.value}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="block">
            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              Year
            </span>
            <select
              value={year}
              onChange={(e) => updateDateParts(Number(e.target.value), month, day)}
              className="w-full px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-sm"
            >
              {years.map((y) => (
                <option key={y} value={y}>
                  {y}
                </option>
              ))}
            </select>
          </label>
          <label className="block col-span-3 sm:col-span-1">
            <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              Quick Calendar
            </span>
            <input
              type="date"
              value={date}
              onChange={(e) => {
                if (e.target.value) setDate(e.target.value);
              }}
              className="w-full px-2.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
            />
          </label>
        </div>
      </div>

      <DuplicateWarningBanner
        matches={duplicateMatchLines}
        title="Possible Duplicate Loan Payment"
        subtitle={`A ${category} entry for ${loan.name} with the same date and amount already exists:`}
      />

      {/* Live Tally Preview */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#E9F3ED] dark:bg-[#142A21] border border-[#2F6647]/25 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#192231] dark:text-[#EEF2F7]">
          <span>
            Current Balance: <strong className="font-mono-num">{formatINR(schedule.balance)}</strong>
          </span>
          <span>
            {isEditing ? 'Est. Updated Balance: ' : 'Est. After Payment: '}
            <strong className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
              {formatINR(estBalanceAfter)}
            </strong>
          </span>
          <span className="text-[#535E70] dark:text-[#A6B3C6]">
            Tally Month: <strong>{monthLabel(`${year}-${pad2(month)}`)}</strong>
          </span>
        </div>
        <div className="flex items-center gap-2 ml-auto">
          <button
            type="button"
            onClick={onCancel}
            className="px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {saving
              ? isEditing
                ? 'Saving...'
                : 'Recording...'
              : isEditing
              ? userRole === 'owner'
                ? `Save Changes (${formatINR(validAmt)})`
                : `Submit Changes (${formatINR(validAmt)})`
              : userRole === 'owner'
              ? `Save Payment (${formatINR(validAmt)})`
              : `Submit Payment (${formatINR(validAmt)})`}
          </button>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingDuplicate)}
        tone="warn"
        title="Possible Duplicate Loan Payment"
        message={
          pendingDuplicate
            ? `This loan payment matches an existing record:\n• ${pendingDuplicate.matchLines.slice(0, 3).join('\n• ')}\n\nSave this duplicate loan payment anyway?`
            : ''
        }
        confirmLabel="Save Duplicate Anyway"
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDuplicate(null)}
        onConfirm={async () => {
          if (!pendingDuplicate) return;
          const payload = pendingDuplicate;
          setPendingDuplicate(null);
          await executeSubmit(payload.details);
        }}
      />
    </form>
  );
}
