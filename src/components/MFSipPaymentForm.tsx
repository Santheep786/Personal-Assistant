import React, { useMemo, useState } from 'react';
import { Calendar, CheckCircle2, X } from 'lucide-react';
import type {
  LedgerSettings,
  MFItem,
  MFSipPaymentDetails,
  Transaction,
  UserRole,
} from '../types/ledger';
import { ownerDisplayName } from '../lib/defaults';
import {
  buildPayerOptions,
  fmtDateHuman,
  formatINR,
  monthLabel,
  parsePaymentMetaNote,
  paymentMethodsFor,
  todayISO,
  type MFScheduleSummary,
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

export function MFSipPaymentForm({
  mf,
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
  mf: MFItem;
  schedule: MFScheduleSummary;
  settings?: LedgerSettings;
  userEmail?: string;
  userRole?: UserRole;
  compact?: boolean;
  initialTransaction?: Transaction;
  existingTransactions?: Transaction[];
  onSubmit: (details: MFSipPaymentDetails) => Promise<void> | void;
  onCancel: () => void;
}) {
  const isEditing = Boolean(initialTransaction);
  const defaultCategory: MFSipPaymentDetails['category'] =
    mf.investmentType === 'SWP'
      ? 'Mutual Fund SWP'
      : mf.investmentType === 'Lumpsum'
        ? 'Mutual Fund Lumpsum'
        : 'Mutual Fund SIP';

  const defaultAmount =
    schedule.monthlySip > 0 ? Math.round(schedule.monthlySip) : 0;

  const payerOptions = useMemo(
    () => buildPayerOptions(settings, userEmail),
    [settings, userEmail]
  );

  const defaultPaidBy = useMemo(() => {
    if (mf.paidBy?.trim()) return mf.paidBy.trim();
    if (userRole !== 'owner' && userEmail) {
      const match = (settings?.familyMembers || []).find(
        (m) => m.email?.trim().toLowerCase() === userEmail.trim().toLowerCase()
      );
      return match?.name?.trim() || userEmail;
    }
    return payerOptions[0] || ownerDisplayName(settings);
  }, [mf.paidBy, payerOptions, settings, userEmail, userRole]);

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
      'Joint Household Account',
    ]);
  }, [settings]);

  const methodOptions = useMemo(() => {
    const base = paymentMethodsFor('Investment', settings);
    return uniqueStrings([
      mf.paymentMethod,
      ...base,
      'Auto-Debit / NACH',
      'UPI Mandate',
      'UPI',
      'NetBanking',
      ...(settings?.banks || []),
      ...(settings?.cards || []).map((c) => c.name),
    ]);
  }, [mf.paymentMethod, settings]);

  const initialMeta = useMemo(
    () => (initialTransaction ? parsePaymentMetaNote(initialTransaction, settings) : null),
    [initialTransaction, settings]
  );

  const initialCategory: MFSipPaymentDetails['category'] =
    initialTransaction?.category === 'Mutual Fund SIP' ||
    initialTransaction?.category === 'Mutual Fund Lumpsum' ||
    initialTransaction?.category === 'Mutual Fund SWP' ||
    initialTransaction?.category === 'Mutual Fund'
      ? initialTransaction.category
      : defaultCategory;

  const initialPaidByResolved = resolveDropdownChoice(
    initialMeta?.paidBy || mf.paidBy,
    payerOptions,
    defaultPaidBy
  );
  const initialFromWhomResolved = resolveDropdownChoice(
    initialMeta?.fromWhom,
    fromOptions,
    fromOptions[0] || 'Self / Primary Account'
  );
  const initialMethodResolved = resolveDropdownChoice(
    initialTransaction ? initialMeta?.via || initialTransaction.paymentMethod : mf.paymentMethod,
    methodOptions,
    methodOptions[0] || 'UPI'
  );

  const activeNav = mf.livePrice > 0 ? mf.livePrice : mf.avgCost;

  const [category, setCategory] = useState<MFSipPaymentDetails['category']>(initialCategory);
  const [amount, setAmount] = useState<string>(
    initialTransaction
      ? String(initialTransaction.amount)
      : defaultAmount > 0
        ? String(defaultAmount)
        : ''
  );
  const [navInput, setNavInput] = useState<string>(
    activeNav > 0 ? String(Number(activeNav.toFixed(4))) : ''
  );
  const [unitsInput, setUnitsInput] = useState<string>('');
  const [date, setDate] = useState<string>(
    initialTransaction
      ? (initialTransaction.mfInstallmentDate || initialTransaction.date || todayISO()).slice(0, 10)
      : todayISO()
  );
  const [paidByChoice, setPaidByChoice] = useState<string>(initialPaidByResolved.choice);
  const [customPaidBy, setCustomPaidBy] = useState<string>(initialPaidByResolved.custom);
  const [fromWhomChoice, setFromWhomChoice] = useState<string>(initialFromWhomResolved.choice);
  const [customFromWhom, setCustomFromWhom] = useState<string>(initialFromWhomResolved.custom);
  const [methodChoice, setMethodChoice] = useState<string>(initialMethodResolved.choice);
  const [customMethod, setCustomMethod] = useState<string>(initialMethodResolved.custom);
  const [notes, setNotes] = useState<string>(
    (initialMeta?.cleanNotes || '').replace(/\[MF:\s*[^\]]+\]/gi, '').trim()
  );
  const [err, setErr] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);
  const [pendingDuplicate, setPendingDuplicate] = useState<{
    details: MFSipPaymentDetails;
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

  const resolvedPaidBy =
    paidByChoice === '__custom__' ? customPaidBy.trim() : paidByChoice.trim();
  const resolvedFromWhom =
    fromWhomChoice === '__custom__' ? customFromWhom.trim() : fromWhomChoice.trim();
  const resolvedMethod =
    methodChoice === '__custom__' ? customMethod.trim() : methodChoice.trim();

  const parsedAmt = Number(amount);
  const validAmt = Number.isFinite(parsedAmt) && parsedAmt > 0 ? parsedAmt : 0;
  const parsedNav = Number(navInput);
  const validNav = Number.isFinite(parsedNav) && parsedNav > 0 ? parsedNav : activeNav;
  const parsedUnits = Number(unitsInput);
  const estUnits =
    Number.isFinite(parsedUnits) && parsedUnits > 0
      ? parsedUnits
      : validAmt > 0 && validNav > 0
        ? validAmt / validNav
        : 0;

  const estRemainingAfter =
    schedule.plannedTotal > 0 && category !== 'Mutual Fund SWP'
      ? Math.max(
          0,
          (isEditing && initialTransaction
            ? schedule.remainingTarget + (Number(initialTransaction.amount) || 0)
            : schedule.remainingTarget) - validAmt
        )
      : null;

  const duplicateMatchLines = useMemo(() => {
    if (!validAmt || !date) return [];
    return findDuplicateTransactions(
      {
        date,
        type: 'Investment',
        category,
        subcategory: mf.name,
        amount: validAmt,
        mfId: mf.id,
      },
      existingTransactions,
      { excludeId: initialTransaction?.id }
    ).map(describeTransactionMatch);
  }, [validAmt, date, category, mf.name, mf.id, existingTransactions, initialTransaction?.id]);

  const executeSubmit = async (details: MFSipPaymentDetails) => {
    setErr('');
    setSaving(true);
    try {
      await onSubmit(details);
    } catch (error) {
      setErr(
        error instanceof Error ? error.message : 'Failed to record mutual fund payment.'
      );
    } finally {
      setSaving(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!Number.isFinite(parsedAmt) || parsedAmt <= 0) {
      setErr('Enter a valid SIP / investment amount greater than ₹0.');
      return;
    }
    if (!resolvedPaidBy) {
      setErr('Select or enter who paid this installment ("By Whom").');
      return;
    }
    if (!resolvedFromWhom) {
      setErr('Select or enter the source account ("From Whom").');
      return;
    }
    if (!resolvedMethod) {
      setErr('Select or enter the payment channel ("By Which").');
      return;
    }
    const details: MFSipPaymentDetails = {
      amount: parsedAmt,
      date,
      category,
      paymentMethod: resolvedMethod,
      paidBy: resolvedPaidBy,
      fromWhom: resolvedFromWhom,
      nav: validNav > 0 ? validNav : undefined,
      units: estUnits > 0 ? estUnits : undefined,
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
            {isEditing ? `Edit MF Payment · ${mf.name}` : `Record SIP / MF Payment · ${mf.name}`}
          </h4>
          <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
            Tracks payer (By Whom) in Expense Manager, Transactions Log, and updates Mutual Fund units &amp; invested value.
          </p>
        </div>
        <button
          type="button"
          onClick={onCancel}
          aria-label="Close mutual fund payment form"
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
        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Payment Type
          </span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as MFSipPaymentDetails['category'])}
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-sm text-[#192231] dark:text-[#EEF2F7]"
          >
            <option value="Mutual Fund SIP">Mutual Fund SIP</option>
            <option value="Mutual Fund Lumpsum">Mutual Fund Lumpsum</option>
            <option value="Mutual Fund">Mutual Fund (General)</option>
            <option value="Mutual Fund SWP">Mutual Fund SWP (Withdrawal)</option>
          </select>
        </label>

        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Amount (INR)
          </span>
          <input
            type="number"
            required
            min="1"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            placeholder="e.g. 5000"
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7]"
          />
        </label>

        <div className="space-y-1.5">
          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              By Which (Bank / Mandate / UPI)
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
              placeholder="e.g. HDFC NACH, PhonePe"
              className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
            />
          )}
        </div>

        <div className="space-y-1.5">
          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              By Whom (Person / Expense Scope)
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
              placeholder="Enter person name"
              className="w-full px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
            />
          )}
        </div>

        <div className="space-y-1.5">
          <label className="block">
            <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
              From Whom (Source Account)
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
              <option value="__custom__">Other (Custom source)...</option>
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

        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Reference / Notes (Optional)
          </span>
          <input
            type="text"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Folio ref, mandate ID, or remark"
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-sm text-[#192231] dark:text-[#EEF2F7]"
          />
        </label>

        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Allotment NAV (Optional)
          </span>
          <input
            type="number"
            min="0"
            step="0.0001"
            value={navInput}
            onChange={(e) => setNavInput(e.target.value)}
            placeholder="Current NAV"
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7]"
          />
        </label>

        <label className="block">
          <span className="block text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Allotted Units (Optional override)
          </span>
          <input
            type="number"
            min="0"
            step="0.0001"
            value={unitsInput}
            onChange={(e) => setUnitsInput(e.target.value)}
            placeholder={estUnits > 0 ? `Auto: ${estUnits.toFixed(3)}` : 'Units allotted'}
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] font-mono-num text-sm text-[#192231] dark:text-[#EEF2F7]"
          />
        </label>
      </div>

      {/* Explicit Date / Month / Year selector */}
      <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
            <Calendar className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
            Installment Date (Date · Month · Year)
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
        title="Possible Duplicate MF Installment"
        subtitle={`A ${category} entry for ${mf.name} with the same date and amount already exists:`}
      />

      {/* Live Tally Preview */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-[#E9F3ED] dark:bg-[#142A21] border border-[#2F6647]/25 px-3 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[#192231] dark:text-[#EEF2F7]">
          <span>
            SIPs Paid: <strong className="font-mono-num">{formatINR(schedule.totalPaid)}</strong>
          </span>
          {estUnits > 0 && (
            <span>
              Units:{' '}
              <strong className="font-mono-num text-[#2F6647] dark:text-[#57B67D]">
                {category === 'Mutual Fund SWP' ? '-' : '+'}
                {estUnits.toFixed(3)}
              </strong>
            </span>
          )}
          {estRemainingAfter !== null && (
            <span>
              Plan Remaining: <strong className="font-mono-num">{formatINR(estRemainingAfter)}</strong>
            </span>
          )}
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
                ? `Save Changes (${formatINR(validAmt)})`
                : userRole === 'owner'
                  ? `Record Payment (${formatINR(validAmt)})`
                  : `Submit Payment (${formatINR(validAmt)})`}
          </button>
        </div>
      </div>

      <ConfirmModal
        open={Boolean(pendingDuplicate)}
        tone="warn"
        title="Possible Duplicate MF Payment"
        message={
          pendingDuplicate
            ? `This mutual fund payment matches an existing record:\n• ${pendingDuplicate.matchLines.slice(0, 3).join('\n• ')}\n\nRecord this duplicate payment anyway?`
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
