import React, { useEffect, useMemo, useState } from 'react';
import { Calendar, CheckCircle2, Copy, X } from 'lucide-react';
import type {
  BulkMFPaymentEntry,
  LedgerSettings,
  MFItem,
  MFSipPaymentDetails,
  Transaction,
  UserRole,
} from '../../types/ledger';
import { ownerDisplayName } from '../../lib/defaults';
import {
  buildPayerOptions,
  fmtDateHuman,
  formatINR,
  mfMatchingTransactions,
  monthLabel,
  parsePaymentMetaNote,
  paymentMethodsFor,
} from '../../lib/ledgerMath';

interface SourcePaymentDate {
  date: string; // YYYY-MM-DD
  monthKey: string; // YYYY-MM
  shortMonth: string; // e.g. May 2026
  sourceAmount: number;
  category: MFSipPaymentDetails['category'];
}

interface TargetFundConfig {
  included: boolean;
  amount: string;
  category: MFSipPaymentDetails['category'];
  paidBy: string;
  fromWhom: string;
  paymentMethod: string;
  nav: string;
  excludedDates: string[];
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

function normalizeCategory(
  raw: string | undefined,
  mf: MFItem
): MFSipPaymentDetails['category'] {
  if (
    raw === 'Mutual Fund SIP' ||
    raw === 'Mutual Fund Lumpsum' ||
    raw === 'Mutual Fund SWP' ||
    raw === 'Mutual Fund'
  ) {
    return raw;
  }
  if (mf.investmentType === 'SWP') return 'Mutual Fund SWP';
  if (mf.investmentType === 'Lumpsum') return 'Mutual Fund Lumpsum';
  return 'Mutual Fund SIP';
}

export function MFCopyPaymentsPanel({
  mfPortfolio,
  transactions,
  settings,
  userEmail,
  userRole = 'owner',
  onSubmitBulk,
  onClose,
}: {
  mfPortfolio: MFItem[];
  transactions: Transaction[];
  settings?: LedgerSettings;
  userEmail?: string;
  userRole?: UserRole;
  onSubmitBulk: (entries: BulkMFPaymentEntry[]) => Promise<void> | void;
  onClose: () => void;
}) {
  const nonSwpTxByMfId = useMemo(() => {
    const map = new Map<string, Transaction[]>();
    for (const mf of mfPortfolio) {
      const txs = mfMatchingTransactions(mf, transactions).filter(
        (tx) => String(tx.category || '').trim().toLowerCase() !== 'mutual fund swp'
      );
      map.set(mf.id, txs);
    }
    return map;
  }, [mfPortfolio, transactions]);

  const defaultSourceId = useMemo(() => {
    let bestId = mfPortfolio[0]?.id || '';
    let bestCount = -1;
    for (const mf of mfPortfolio) {
      const count = (nonSwpTxByMfId.get(mf.id) || []).length;
      if (count > bestCount) {
        bestCount = count;
        bestId = mf.id;
      }
    }
    return bestId;
  }, [mfPortfolio, nonSwpTxByMfId]);

  const [sourceMfId, setSourceMfId] = useState<string>(defaultSourceId);

  useEffect(() => {
    if (!mfPortfolio.some((m) => m.id === sourceMfId)) {
      setSourceMfId(defaultSourceId);
    }
  }, [mfPortfolio, sourceMfId, defaultSourceId]);

  const sourceMf = useMemo(
    () => mfPortfolio.find((m) => m.id === sourceMfId) || mfPortfolio[0],
    [mfPortfolio, sourceMfId]
  );

  const sourceDates = useMemo<SourcePaymentDate[]>(() => {
    if (!sourceMf) return [];
    const txs = nonSwpTxByMfId.get(sourceMf.id) || [];
    const byDate = new Map<string, SourcePaymentDate>();
    for (const tx of txs) {
      const d = String(tx.mfInstallmentDate || tx.date || '').slice(0, 10);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) continue;
      if (!byDate.has(d)) {
        const mk = d.slice(0, 7);
        byDate.set(d, {
          date: d,
          monthKey: mk,
          shortMonth: monthLabel(mk),
          sourceAmount: Number(tx.amount) || 0,
          category: normalizeCategory(tx.category, sourceMf),
        });
      }
    }
    return Array.from(byDate.values()).sort((a, b) => b.date.localeCompare(a.date));
  }, [nonSwpTxByMfId, sourceMf]);

  const [selectedSourceDates, setSelectedSourceDates] = useState<string[]>(() =>
    sourceDates.map((d) => d.date)
  );
  const [skipDuplicates, setSkipDuplicates] = useState<boolean>(true);
  const [notes, setNotes] = useState<string>('');
  const [err, setErr] = useState<string>('');
  const [saving, setSaving] = useState<boolean>(false);

  useEffect(() => {
    setSelectedSourceDates(sourceDates.map((d) => d.date));
  }, [sourceMfId, sourceDates]);

  const payerOptions = useMemo(
    () => buildPayerOptions(settings, userEmail),
    [settings, userEmail]
  );

  const fromOptions = useMemo(() => {
    const ownerLabel =
      settings?.ownerProfile?.name?.trim() || settings?.ownerEmail?.trim() || '';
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
      ...base,
      'Auto-Debit / NACH',
      'UPI Mandate',
      'UPI',
      'NetBanking',
      ...(settings?.banks || []),
      ...(settings?.cards || []).map((c) => c.name),
    ]);
  }, [settings]);

  const targetFunds = useMemo(
    () => mfPortfolio.filter((m) => m.id !== sourceMf?.id && m.mfStatus !== 'Closed'),
    [mfPortfolio, sourceMf?.id]
  );

  const [targetConfigs, setTargetConfigs] = useState<Record<string, TargetFundConfig>>({});

  useEffect(() => {
    setTargetConfigs((prev) => {
      const next: Record<string, TargetFundConfig> = {};
      for (const mf of targetFunds) {
        const prevCfg = prev[mf.id];
        const txs = nonSwpTxByMfId.get(mf.id) || [];
        const latestTx = txs[txs.length - 1];
        const latestMeta = latestTx ? parsePaymentMetaNote(latestTx, settings) : null;
        const suggestedAmt =
          mf.monthlyAmount > 0
            ? Math.round(mf.monthlyAmount)
            : latestTx && Number(latestTx.amount) > 0
              ? Number(latestTx.amount)
              : 0;
        const activeNav = mf.livePrice > 0 ? mf.livePrice : mf.avgCost;
        const defaultPaidBy =
          mf.paidBy?.trim() ||
          latestMeta?.paidBy ||
          payerOptions[0] ||
          ownerDisplayName(settings);
        const defaultFrom =
          latestMeta?.fromWhom && latestMeta.fromWhom !== '—'
            ? latestMeta.fromWhom
            : fromOptions[0] || 'Self / Primary Account';
        const defaultMethod =
          mf.paymentMethod?.trim() ||
          latestMeta?.via ||
          latestTx?.paymentMethod ||
          methodOptions[0] ||
          'UPI';

        next[mf.id] = prevCfg
          ? {
              ...prevCfg,
              excludedDates: prevCfg.excludedDates.filter((d) =>
                sourceDates.some((sd) => sd.date === d)
              ),
            }
          : {
              included: true,
              amount: suggestedAmt > 0 ? String(suggestedAmt) : '',
              category: normalizeCategory(undefined, mf),
              paidBy: defaultPaidBy,
              fromWhom: defaultFrom,
              paymentMethod: defaultMethod,
              nav: activeNav > 0 ? String(Number(activeNav.toFixed(4))) : '',
              excludedDates: [],
            };
      }
      return next;
    });
  }, [
    targetFunds,
    nonSwpTxByMfId,
    settings,
    payerOptions,
    fromOptions,
    methodOptions,
    sourceDates,
  ]);

  const updateTarget = (mfId: string, patch: Partial<TargetFundConfig>) => {
    setTargetConfigs((prev) => {
      const current = prev[mfId];
      if (!current) return prev;
      return { ...prev, [mfId]: { ...current, ...patch } };
    });
  };

  const toggleTargetDate = (mfId: string, date: string) => {
    setTargetConfigs((prev) => {
      const current = prev[mfId];
      if (!current) return prev;
      const exists = current.excludedDates.includes(date);
      return {
        ...prev,
        [mfId]: {
          ...current,
          excludedDates: exists
            ? current.excludedDates.filter((d) => d !== date)
            : [...current.excludedDates, date],
        },
      };
    });
  };

  const toggleTargetMonthNumber = (mfId: string, monthTwoDigits: string) => {
    const matchingDates = sourceDates
      .filter((sd) => selectedSourceDates.includes(sd.date) && sd.date.slice(5, 7) === monthTwoDigits)
      .map((sd) => sd.date);
    if (matchingDates.length === 0) return;

    setTargetConfigs((prev) => {
      const current = prev[mfId];
      if (!current) return prev;
      const allExcluded = matchingDates.every((d) => current.excludedDates.includes(d));
      const nextExcluded = allExcluded
        ? current.excludedDates.filter((d) => !matchingDates.includes(d))
        : Array.from(new Set([...current.excludedDates, ...matchingDates]));
      return { ...prev, [mfId]: { ...current, excludedDates: nextExcluded } };
    });
  };

  const plannedSummary = useMemo(() => {
    const entries: BulkMFPaymentEntry[] = [];
    const perFundStats = new Map<
      string,
      { datesToAdd: string[]; duplicateDates: string[]; totalAmount: number; validAmount: boolean }
    >();

    for (const mf of targetFunds) {
      const cfg = targetConfigs[mf.id];
      if (!cfg) continue;
      const existingDates = new Set(
        (nonSwpTxByMfId.get(mf.id) || []).map((tx) =>
          String(tx.mfInstallmentDate || tx.date || '').slice(0, 10)
        )
      );
      const amt = Number(cfg.amount);
      const validAmount = Number.isFinite(amt) && amt > 0;
      const navVal = Number(cfg.nav);

      const candidateDates = selectedSourceDates.filter(
        (d) => !cfg.excludedDates.includes(d)
      );
      const duplicateDates = candidateDates.filter((d) => existingDates.has(d));
      const finalDates = skipDuplicates
        ? candidateDates.filter((d) => !existingDates.has(d))
        : candidateDates;

      perFundStats.set(mf.id, {
        datesToAdd: finalDates,
        duplicateDates,
        totalAmount: validAmount ? finalDates.length * amt : 0,
        validAmount,
      });

      if (cfg.included && validAmount) {
        for (const d of finalDates) {
          entries.push({
            mf,
            details: {
              amount: amt,
              date: d,
              category: cfg.category,
              paymentMethod: cfg.paymentMethod || mf.paymentMethod || 'UPI',
              paidBy: cfg.paidBy || mf.paidBy || ownerDisplayName(settings),
              fromWhom: cfg.fromWhom || 'Self / Primary Account',
              nav: Number.isFinite(navVal) && navVal > 0 ? navVal : undefined,
              notes: notes.trim() || undefined,
            },
          });
        }
      }
    }

    const totalAmount = entries.reduce((s, e) => s + e.details.amount, 0);
    const activeFundCount = new Set(entries.map((e) => e.mf.id)).size;

    return { entries, perFundStats, totalAmount, activeFundCount };
  }, [targetFunds, targetConfigs, nonSwpTxByMfId, selectedSourceDates, skipDuplicates, settings, notes]);

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    setErr('');

    if (selectedSourceDates.length === 0) {
      setErr('Select at least one payment date from the source fund.');
      return;
    }

    const selectedTargets = targetFunds.filter((mf) => targetConfigs[mf.id]?.included);
    if (selectedTargets.length === 0) {
      setErr('Select at least one target mutual fund to receive the payments.');
      return;
    }

    const missingAmtFunds = selectedTargets.filter((mf) => {
      const stat = plannedSummary.perFundStats.get(mf.id);
      return !stat?.validAmount && (stat?.datesToAdd.length || 0) > 0;
    });
    if (missingAmtFunds.length > 0) {
      setErr(
        `Enter a valid SIP amount (> 0) for: ${missingAmtFunds.map((m) => m.name).join(', ')}.`
      );
      return;
    }

    if (plannedSummary.entries.length === 0) {
      setErr('No new payment entries to record (all dates are excluded or already recorded).');
      return;
    }

    setSaving(true);
    try {
      await onSubmitBulk(plannedSummary.entries);
      onClose();
    } catch (submitErr) {
      setErr(
        submitErr instanceof Error
          ? submitErr.message
          : 'Failed to copy mutual fund payments to Google Sheets.'
      );
    } finally {
      setSaving(false);
    }
  };

  const hasMayInSelection = sourceDates.some(
    (sd) => selectedSourceDates.includes(sd.date) && sd.date.slice(5, 7) === '05'
  );

  return (
    <form
      onSubmit={handleApply}
      className="mb-6 rounded-xl border border-[#2F6647]/35 bg-[#FAF8F3] dark:bg-[#1A2538]/90 p-4 space-y-4"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Copy className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />
            <h3 className="font-display text-base font-semibold text-[#192231] dark:text-[#EEF2F7]">
              Copy Payment Dates Across Mutual Funds
            </h3>
          </div>
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
            Replicate recorded payment dates from one fund onto others using each fund&apos;s own SIP amount, with per-fund month exclusions.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-[#535E70] dark:text-[#A6B3C6] hover:bg-white dark:hover:bg-[#131C2B]"
          aria-label="Close copy payments panel"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Source Fund + Date Picker */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3">
        <label className="block">
          <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Copy Dates From (Source Fund)
          </span>
          <select
            value={sourceMf?.id || ''}
            onChange={(e) => setSourceMfId(e.target.value)}
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-medium text-[#192231] dark:text-[#EEF2F7]"
          >
            {mfPortfolio.map((mf) => {
              const count = (nonSwpTxByMfId.get(mf.id) || []).length;
              return (
                <option key={mf.id} value={mf.id}>
                  {mf.name} ({count} payment{count === 1 ? '' : 's'})
                </option>
              );
            })}
          </select>
        </label>

        <label className="block">
          <span className="block text-[11px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
            Shared Notes (Optional)
          </span>
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Optional note added to copied transactions"
            className="w-full px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs"
          />
        </label>

        <div className="flex items-end">
          <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-medium text-[#192231] dark:text-[#EEF2F7] cursor-pointer w-full">
            <input
              type="checkbox"
              checked={skipDuplicates}
              onChange={(e) => setSkipDuplicates(e.target.checked)}
              className="accent-[#2F6647]"
            />
            <span>Skip dates already recorded on target fund</span>
          </label>
        </div>
      </div>

      {/* Source Dates List */}
      <div className="rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] p-3 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
            <Calendar className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
            Source Payment Dates ({selectedSourceDates.length} of {sourceDates.length} selected)
          </span>
          {sourceDates.length > 0 && (
            <div className="flex items-center gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSelectedSourceDates(sourceDates.map((d) => d.date))}
                className="font-semibold text-[#2F6647] dark:text-[#57B67D] hover:underline"
              >
                Select All
              </button>
              <span className="text-[#E4DDD0] dark:text-[#27354A]">|</span>
              <button
                type="button"
                onClick={() => setSelectedSourceDates([])}
                className="font-semibold text-[#535E70] dark:text-[#A6B3C6] hover:underline"
              >
                Clear
              </button>
            </div>
          )}
        </div>

        {sourceDates.length === 0 ? (
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
            No SIP or Lumpsum payment dates recorded on {sourceMf?.name} yet. Pick a fund that already has recorded payments.
          </p>
        ) : (
          <div className="flex flex-wrap gap-1.5">
            {sourceDates.map((sd) => {
              const active = selectedSourceDates.includes(sd.date);
              return (
                <label
                  key={sd.date}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md border text-xs font-mono-num cursor-pointer transition-colors ${
                    active
                      ? 'border-[#2F6647] bg-[#E9F3ED] dark:bg-[#142A21] text-[#2F6647] dark:text-[#57B67D] font-semibold'
                      : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={active}
                    onChange={() =>
                      setSelectedSourceDates((prev) =>
                        prev.includes(sd.date)
                          ? prev.filter((d) => d !== sd.date)
                          : [...prev, sd.date]
                      )
                    }
                    className="accent-[#2F6647]"
                  />
                  <span>{fmtDateHuman(sd.date)}</span>
                </label>
              );
            })}
          </div>
        )}
      </div>

      {/* Target Mutual Funds Configuration */}
      {sourceDates.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
              Target Mutual Funds &amp; Each Fund&apos;s Amount
            </span>
            <span className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
              Uncheck any month button on a specific fund (e.g. Skip May on Parag Parikh)
            </span>
          </div>

          {targetFunds.length === 0 ? (
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
              No active target mutual funds available.
            </p>
          ) : (
            <div className="space-y-2.5">
              {targetFunds.map((mf) => {
                const cfg = targetConfigs[mf.id];
                if (!cfg) return null;
                const stat = plannedSummary.perFundStats.get(mf.id);
                const datesCount = stat?.datesToAdd.length || 0;
                const dupCount = stat?.duplicateDates.length || 0;
                const existingDates = new Set(
                  (nonSwpTxByMfId.get(mf.id) || []).map((tx) =>
                    String(tx.mfInstallmentDate || tx.date || '').slice(0, 10)
                  )
                );
                const mayDates = sourceDates.filter(
                  (sd) =>
                    selectedSourceDates.includes(sd.date) && sd.date.slice(5, 7) === '05'
                );
                const maySkipped =
                  mayDates.length > 0 &&
                  mayDates.every((sd) => cfg.excludedDates.includes(sd.date));

                return (
                  <div
                    key={mf.id}
                    className={`rounded-lg border p-3 space-y-2.5 transition-colors ${
                      cfg.included
                        ? 'border-[#2F6647]/40 bg-white dark:bg-[#131C2B]'
                        : 'border-[#E4DDD0] dark:border-[#27354A] bg-white/50 dark:bg-[#131C2B]/50 opacity-75'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="inline-flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={cfg.included}
                          onChange={(e) =>
                            updateTarget(mf.id, { included: e.target.checked })
                          }
                          className="accent-[#2F6647] w-4 h-4"
                        />
                        <div>
                          <span className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {mf.name}
                          </span>
                          <span className="ml-2 text-[11px] font-mono-num text-[#535E70] dark:text-[#A6B3C6]">
                            {mf.monthlyAmount > 0
                              ? `Plan SIP ${formatINR(mf.monthlyAmount)}`
                              : 'No fixed SIP set'}
                          </span>
                        </div>
                      </label>

                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        {cfg.included && hasMayInSelection && (
                          <button
                            type="button"
                            onClick={() => toggleTargetMonthNumber(mf.id, '05')}
                            className={`px-2.5 py-1 rounded-md border text-[11px] font-semibold transition-colors whitespace-nowrap ${
                              maySkipped
                                ? 'border-[#B87914] bg-[#FEF6E8] dark:bg-[#2C2210] text-[#B87914] dark:text-[#E7A83B]'
                                : 'border-[#E4DDD0] dark:border-[#27354A] text-[#535E70] dark:text-[#A6B3C6] hover:text-[#192231] dark:hover:text-white'
                            }`}
                          >
                            {maySkipped ? 'May Skipped (Undo)' : 'Exclude May Month'}
                          </button>
                        )}
                        {cfg.included && (
                          <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D] whitespace-nowrap">
                            {datesCount} payment{datesCount === 1 ? '' : 's'}
                            {stat?.validAmount ? ` · ${formatINR(stat.totalAmount)}` : ''}
                            {skipDuplicates && dupCount > 0
                              ? ` (${dupCount} already recorded)`
                              : ''}
                          </span>
                        )}
                      </div>
                    </div>

                    {cfg.included && (
                      <>
                        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                          <label className="block">
                            <span className="block text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Amount / SIP (INR) *
                            </span>
                            <input
                              type="number"
                              min="1"
                              step="0.01"
                              required={cfg.included && datesCount > 0}
                              value={cfg.amount}
                              onChange={(e) =>
                                updateTarget(mf.id, { amount: e.target.value })
                              }
                              placeholder="Enter amount"
                              className="w-full px-2.5 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] font-mono-num text-xs"
                            />
                          </label>

                          <label className="block">
                            <span className="block text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              Entry Type
                            </span>
                            <select
                              value={cfg.category}
                              onChange={(e) =>
                                updateTarget(mf.id, {
                                  category: e.target.value as MFSipPaymentDetails['category'],
                                })
                              }
                              className="w-full px-2.5 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                            >
                              <option value="Mutual Fund SIP">Mutual Fund SIP</option>
                              <option value="Mutual Fund Lumpsum">Mutual Fund Lumpsum</option>
                              <option value="Mutual Fund">Mutual Fund</option>
                            </select>
                          </label>

                          <label className="block">
                            <span className="block text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              By Whom
                            </span>
                            <select
                              value={
                                payerOptions.includes(cfg.paidBy)
                                  ? cfg.paidBy
                                  : payerOptions[0] || cfg.paidBy
                              }
                              onChange={(e) =>
                                updateTarget(mf.id, { paidBy: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                            >
                              {uniqueStrings([cfg.paidBy, ...payerOptions]).map((p) => (
                                <option key={p} value={p}>
                                  {p}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="block">
                            <span className="block text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              From Whom
                            </span>
                            <select
                              value={cfg.fromWhom}
                              onChange={(e) =>
                                updateTarget(mf.id, { fromWhom: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                            >
                              {uniqueStrings([cfg.fromWhom, ...fromOptions]).map((f) => (
                                <option key={f} value={f}>
                                  {f}
                                </option>
                              ))}
                            </select>
                          </label>

                          <label className="block">
                            <span className="block text-[10px] font-semibold text-[#535E70] dark:text-[#A6B3C6] mb-1">
                              By Which (Mode)
                            </span>
                            <select
                              value={cfg.paymentMethod}
                              onChange={(e) =>
                                updateTarget(mf.id, { paymentMethod: e.target.value })
                              }
                              className="w-full px-2.5 py-1.5 rounded-md border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs"
                            >
                              {uniqueStrings([cfg.paymentMethod, ...methodOptions]).map(
                                (mOpt) => (
                                  <option key={mOpt} value={mOpt}>
                                    {mOpt}
                                  </option>
                                )
                              )}
                            </select>
                          </label>
                        </div>

                        {/* Per-target date toggles */}
                        <div className="flex flex-wrap items-center gap-1.5 pt-1">
                          <span className="text-[11px] font-medium text-[#535E70] dark:text-[#A6B3C6] mr-1">
                            Dates:
                          </span>
                          {sourceDates
                            .filter((sd) => selectedSourceDates.includes(sd.date))
                            .map((sd) => {
                              const isExcluded = cfg.excludedDates.includes(sd.date);
                              const isDup = skipDuplicates && existingDates.has(sd.date);
                              return (
                                <button
                                  key={sd.date}
                                  type="button"
                                  onClick={() => toggleTargetDate(mf.id, sd.date)}
                                  title={
                                    isDup
                                      ? `${fmtDateHuman(sd.date)} is already recorded on ${mf.name}`
                                      : `Click to ${isExcluded ? 'include' : 'exclude'} ${fmtDateHuman(sd.date)}`
                                  }
                                  className={`px-2 py-0.5 rounded border text-[11px] font-mono-num transition-colors ${
                                    isExcluded
                                      ? 'border-[#E4DDD0] dark:border-[#27354A] bg-transparent text-[#8B95A5] line-through'
                                      : isDup
                                        ? 'border-[#B87914]/40 bg-[#FEF6E8] dark:bg-[#2C2210] text-[#B87914] dark:text-[#E7A83B]'
                                        : 'border-[#2F6647]/40 bg-[#E9F3ED] dark:bg-[#142A21] text-[#2F6647] dark:text-[#57B67D] font-medium'
                                  }`}
                                >
                                  {sd.shortMonth}
                                  {isDup ? ' (Paid)' : ''}
                                </button>
                              );
                            })}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {err && (
        <div className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B]">
          {err}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#E4DDD0] dark:border-[#27354A]">
        <div className="text-xs text-[#535E70] dark:text-[#A6B3C6]">
          Ready to record{' '}
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {plannedSummary.entries.length}
          </span>{' '}
          payment{plannedSummary.entries.length === 1 ? '' : 's'} across{' '}
          <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
            {plannedSummary.activeFundCount}
          </span>{' '}
          fund{plannedSummary.activeFundCount === 1 ? '' : 's'} · Total{' '}
          <span className="font-mono-num font-semibold text-[#2F6647] dark:text-[#57B67D]">
            {formatINR(plannedSummary.totalAmount)}
          </span>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || plannedSummary.entries.length === 0}
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-50 whitespace-nowrap"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            {saving
              ? 'Recording...'
              : userRole === 'owner'
                ? `Record ${plannedSummary.entries.length} Payment${plannedSummary.entries.length === 1 ? '' : 's'}`
                : `Submit ${plannedSummary.entries.length} for Approval`}
          </button>
        </div>
      </div>
    </form>
  );
}
