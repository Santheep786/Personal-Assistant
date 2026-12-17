import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardPaste,
  Clock,
  Lock,
  Mail,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import type {
  LedgerSettings,
  RecordVisibility,
  Transaction,
  TransactionType,
  UserRole,
} from '../types/ledger';
import { getUserAutoExpenseAccess, ownerDisplayName } from '../lib/defaults';
import { getWorkspaceAccessToken, hasGrantedGmailScope } from '../lib/firebaseAuth';
import {
  candidateToPendingTransaction,
  collectExistingAutoFingerprints,
  extractAutoDetectTag,
  parseAlertTextToDetectedExpenses,
  scanGmailExpenseAlerts,
  stripAutoDetectTag,
  type DetectedExpenseCandidate,
} from '../lib/gmailExpenseScanner';
import { categoriesFor, fmtDateHuman, formatINR, parsePaymentMetaNote } from '../lib/ledgerMath';
import { ConfirmModal, DuplicateWarningBanner, EmptyState, GoogleSignInButton, Panel, SectionHeading } from './ui';
import { describeTransactionMatch, findDuplicateTransactions } from '../lib/duplicateCheck';

interface AutoExpenseTrackerViewProps {
  transactions: Transaction[];
  settings: LedgerSettings;
  userEmail: string;
  userRole: UserRole;
  googleTokenReady: boolean;
  onConnectGmail: () => Promise<void> | void;
  onQueueDetectedTransactions: (txs: Transaction[]) => Promise<void> | void;
  onUpdateAndApproveTx: (txId: string, patch: Partial<Transaction>) => Promise<void> | void;
  onBulkApproveTx?: (txIds: string[]) => Promise<void> | void;
  onRejectTx: (txId: string) => Promise<void> | void;
  onOpenAccessSettings?: () => void;
}

export function AutoExpenseTrackerView({
  transactions,
  settings,
  userEmail,
  userRole,
  googleTokenReady,
  onConnectGmail,
  onQueueDetectedTransactions,
  onUpdateAndApproveTx,
  onBulkApproveTx,
  onRejectTx,
  onOpenAccessSettings,
}: AutoExpenseTrackerViewProps) {
  const access = useMemo(
    () => getUserAutoExpenseAccess(userEmail, userRole, settings),
    [userEmail, userRole, settings]
  );
  const ownerLabel = ownerDisplayName(settings);
  const existingFingerprints = useMemo(
    () => collectExistingAutoFingerprints(transactions),
    [transactions]
  );

  const [gmailAuthorized, setGmailAuthorized] = useState(false);
  const [checkingScope, setCheckingScope] = useState(false);
  const [daysBack, setDaysBack] = useState<number>(14);
  const [autoQueueOnScan, setAutoQueueOnScan] = useState(true);
  const [gmailBusy, setGmailBusy] = useState(false);
  const [gmailStatus, setGmailStatus] = useState('');
  const [gmailError, setGmailError] = useState('');
  const [gmailCandidates, setGmailCandidates] = useState<DetectedExpenseCandidate[]>([]);
  const [selectedGmailIds, setSelectedGmailIds] = useState<Set<string>>(new Set());

  const [smsText, setSmsText] = useState('');
  const [smsCandidates, setSmsCandidates] = useState<DetectedExpenseCandidate[]>([]);
  const [selectedSmsIds, setSelectedSmsIds] = useState<Set<string>>(new Set());
  const [smsStatus, setSmsStatus] = useState('');
  const [smsError, setSmsError] = useState('');
  const [submittingQueue, setSubmittingQueue] = useState(false);

  const [approvalEdits, setApprovalEdits] = useState<
    Record<string, { type: TransactionType; category: string; visibility: RecordVisibility }>
  >({});
  const [selectedPendingIds, setSelectedPendingIds] = useState<Set<string>>(new Set());
  const [approvalBusyId, setApprovalBusyId] = useState('');
  const [approvalErr, setApprovalErr] = useState('');
  const [pendingDupConfirm, setPendingDupConfirm] = useState<{
    title: string;
    message: string;
    confirmLabel: string;
    run: () => Promise<void>;
  } | null>(null);

  const findCandidateLedgerMatches = (c: DetectedExpenseCandidate) =>
    findDuplicateTransactions(
      {
        date: c.date,
        type: c.type,
        category: c.category,
        subcategory: c.subcategory,
        amount: c.amount,
        paymentMethod: c.paymentMethod,
      },
      transactions,
      { dateWindowDays: 1, looseCategoryMatch: true }
    );

  useEffect(() => {
    let active = true;
    const check = async () => {
      const token = getWorkspaceAccessToken();
      if (!token) {
        if (active) setGmailAuthorized(false);
        return;
      }
      setCheckingScope(true);
      const ok = await hasGrantedGmailScope(token);
      if (active) {
        setGmailAuthorized(ok);
        setCheckingScope(false);
      }
    };
    void check();
    return () => {
      active = false;
    };
  }, [googleTokenReady, userEmail]);

  const pendingAutoTxs = useMemo(
    () =>
      transactions.filter((t) => {
        if (t.approvalStatus !== 'pending') return false;
        const { source } = extractAutoDetectTag(t);
        return Boolean(source);
      }),
    [transactions]
  );

  const recentReviewedAutoTxs = useMemo(
    () =>
      transactions
        .filter((t) => {
          if (t.approvalStatus === 'pending') return false;
          const { source } = extractAutoDetectTag(t);
          if (!source) return false;
          if (userRole !== 'owner') {
            return (t.addedBy || '').trim().toLowerCase() === userEmail.trim().toLowerCase();
          }
          return true;
        })
        .sort((a, b) => String(b.reviewedAt || b.timestamp).localeCompare(String(a.reviewedAt || a.timestamp)))
        .slice(0, 8),
    [transactions, userRole, userEmail]
  );

  const handleScanGmail = async () => {
    setGmailError('');
    setGmailStatus('');
    const token = getWorkspaceAccessToken();
    if (!token) {
      setGmailError('Connect Google first so the app can read transaction alerts from Gmail.');
      return;
    }
    setGmailBusy(true);
    try {
      const { scannedCount, candidates } = await scanGmailExpenseAlerts({
        accessToken: token,
        daysBack,
        settings,
        userEmail,
        existingFingerprints,
      });

      const fresh = candidates.filter((c) => !c.alreadyQueued);
      const freshClean = fresh.filter((c) => findCandidateLedgerMatches(c).length === 0);
      const freshDup = fresh.filter((c) => findCandidateLedgerMatches(c).length > 0);

      if (autoQueueOnScan && freshClean.length > 0) {
        const pendingTxs = freshClean.map((c) => candidateToPendingTransaction(c, userEmail));
        await onQueueDetectedTransactions(pendingTxs);
        setGmailCandidates(freshDup);
        setSelectedGmailIds(new Set());
        setGmailStatus(
          freshDup.length > 0
            ? `Queued ${freshClean.length} new expense${freshClean.length === 1 ? '' : 's'} for ${ownerLabel}. ${freshDup.length} possible duplicate${freshDup.length === 1 ? '' : 's'} held below for your review.`
            : `Scanned ${scannedCount} alert email${scannedCount === 1 ? '' : 's'} and queued ${freshClean.length} new expense${freshClean.length === 1 ? '' : 's'} waiting for ${ownerLabel} confirmation.`
        );
      } else {
        setGmailCandidates(candidates);
        setSelectedGmailIds(new Set(freshClean.map((c) => c.id)));
        setGmailStatus(
          candidates.length === 0
            ? `Scanned ${scannedCount} email${scannedCount === 1 ? '' : 's'} — no new transaction alerts detected.`
            : `Detected ${candidates.length} alert${candidates.length === 1 ? '' : 's'} (${freshClean.length} new${freshDup.length > 0 ? `, ${freshDup.length} possible duplicate${freshDup.length === 1 ? '' : 's'}` : ''}, ${candidates.length - fresh.length} already queued/logged).`
        );
      }
      setGmailAuthorized(true);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Failed to scan Gmail.';
      if (msg.includes('GMAIL_SCOPE_MISSING') || msg.includes('AUTH_EXPIRED')) {
        setGmailAuthorized(false);
      }
      setGmailError(msg.replace(/^(GMAIL_SCOPE_MISSING|AUTH_EXPIRED):\s*/i, ''));
    } finally {
      setGmailBusy(false);
    }
  };

  const executeQueueGmailSelected = async (chosen: DetectedExpenseCandidate[]) => {
    setGmailError('');
    setSubmittingQueue(true);
    try {
      const pendingTxs = chosen.map((c) => candidateToPendingTransaction(c, userEmail));
      await onQueueDetectedTransactions(pendingTxs);
      setGmailCandidates([]);
      setSelectedGmailIds(new Set());
      setGmailStatus(`Submitted ${pendingTxs.length} Gmail-detected item${pendingTxs.length === 1 ? '' : 's'} for ${ownerLabel} confirmation.`);
    } catch (err) {
      setGmailError(err instanceof Error ? err.message : 'Failed to queue detected items.');
    } finally {
      setSubmittingQueue(false);
    }
  };

  const handleQueueGmailSelected = async () => {
    const chosen = gmailCandidates.filter((c) => selectedGmailIds.has(c.id) && !c.alreadyQueued);
    if (chosen.length === 0) return;
    const dupHits = chosen.filter((c) => findCandidateLedgerMatches(c).length > 0);
    if (dupHits.length > 0) {
      setPendingDupConfirm({
        title: 'Possible Duplicate Gmail Expense',
        message: `${dupHits.length} selected Gmail alert${dupHits.length === 1 ? ' matches' : 's match'} an existing ledger entry:\n• ${dupHits
          .slice(0, 3)
          .map((c) => `${fmtDateHuman(c.date)} · ${c.subcategory} · ${formatINR(c.amount)}`)
          .join('\n• ')}\n\nQueue ${chosen.length} item${chosen.length === 1 ? '' : 's'} for approval anyway?`,
        confirmLabel: 'Queue Duplicate Anyway',
        run: () => executeQueueGmailSelected(chosen),
      });
      return;
    }
    await executeQueueGmailSelected(chosen);
  };

  const handleParseMessages = async (inputText: string, autoSubmit = false) => {
    setSmsError('');
    setSmsStatus('');
    const parsed = parseAlertTextToDetectedExpenses(inputText, {
      source: 'Message',
      settings,
      userEmail,
      existingFingerprints,
    });
    if (parsed.length === 0) {
      setSmsCandidates([]);
      setSelectedSmsIds(new Set());
      setSmsStatus('No bank, UPI, or card expense amounts were detected in those messages.');
      return;
    }
    const fresh = parsed.filter((c) => !c.alreadyQueued);
    const freshClean = fresh.filter((c) => findCandidateLedgerMatches(c).length === 0);
    const freshDup = fresh.filter((c) => findCandidateLedgerMatches(c).length > 0);

    if (autoSubmit && freshClean.length > 0) {
      setSubmittingQueue(true);
      try {
        const pendingTxs = freshClean.map((c) => candidateToPendingTransaction(c, userEmail));
        await onQueueDetectedTransactions(pendingTxs);
        if (freshDup.length > 0) {
          setSmsCandidates(freshDup);
          setSelectedSmsIds(new Set());
          setSmsStatus(
            `Queued ${pendingTxs.length} new message alert${pendingTxs.length === 1 ? '' : 's'}. ${freshDup.length} possible duplicate${freshDup.length === 1 ? '' : 's'} held below for review.`
          );
        } else {
          setSmsText('');
          setSmsCandidates([]);
          setSelectedSmsIds(new Set());
          setSmsStatus(
            `Detected and queued ${pendingTxs.length} message alert${pendingTxs.length === 1 ? '' : 's'} waiting for ${ownerLabel} confirmation.`
          );
        }
      } catch (err) {
        setSmsError(err instanceof Error ? err.message : 'Failed to queue detected messages.');
      } finally {
        setSubmittingQueue(false);
      }
      return;
    }
    setSmsCandidates(parsed);
    setSelectedSmsIds(new Set(freshClean.map((c) => c.id)));
    setSmsStatus(
      `Detected ${parsed.length} transaction${parsed.length === 1 ? '' : 's'} (${freshClean.length} new${freshDup.length > 0 ? `, ${freshDup.length} possible duplicate${freshDup.length === 1 ? '' : 's'}` : ''}, ${parsed.length - fresh.length} already queued).`
    );
  };

  const executeQueueSmsSelected = async (chosen: DetectedExpenseCandidate[]) => {
    setSmsError('');
    setSubmittingQueue(true);
    try {
      const pendingTxs = chosen.map((c) => candidateToPendingTransaction(c, userEmail));
      await onQueueDetectedTransactions(pendingTxs);
      setSmsText('');
      setSmsCandidates([]);
      setSelectedSmsIds(new Set());
      setSmsStatus(`Queued ${pendingTxs.length} detected message alert${pendingTxs.length === 1 ? '' : 's'} for ${ownerLabel} approval.`);
    } catch (err) {
      setSmsError(err instanceof Error ? err.message : 'Failed to queue detected items.');
    } finally {
      setSubmittingQueue(false);
    }
  };

  const handleQueueSmsSelected = async () => {
    const chosen = smsCandidates.filter((c) => selectedSmsIds.has(c.id) && !c.alreadyQueued);
    if (chosen.length === 0) return;
    const dupHits = chosen.filter((c) => findCandidateLedgerMatches(c).length > 0);
    if (dupHits.length > 0) {
      setPendingDupConfirm({
        title: 'Possible Duplicate Message Expense',
        message: `${dupHits.length} selected message alert${dupHits.length === 1 ? ' matches' : 's match'} an existing ledger entry:\n• ${dupHits
          .slice(0, 3)
          .map((c) => `${fmtDateHuman(c.date)} · ${c.subcategory} · ${formatINR(c.amount)}`)
          .join('\n• ')}\n\nQueue ${chosen.length} item${chosen.length === 1 ? '' : 's'} for approval anyway?`,
        confirmLabel: 'Queue Duplicate Anyway',
        run: () => executeQueueSmsSelected(chosen),
      });
      return;
    }
    await executeQueueSmsSelected(chosen);
  };

  const handlePasteFromClipboard = async () => {
    setSmsError('');
    try {
      if (!navigator.clipboard?.readText) {
        setSmsError('Clipboard read is unavailable in this browser. Paste the SMS alert into the box below.');
        return;
      }
      const text = await navigator.clipboard.readText();
      if (!text.trim()) {
        setSmsError('Clipboard is empty. Copy a bank or UPI SMS alert first.');
        return;
      }
      setSmsText(text);
      await handleParseMessages(text, false);
    } catch {
      setSmsError('Clipboard permission was blocked. Paste the message directly in the text area below.');
    }
  };

  const handleSmsFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setSmsText(text);
    await handleParseMessages(text, false);
  };

  const selectedPendingTxs = useMemo(
    () => pendingAutoTxs.filter((tx) => selectedPendingIds.has(tx.id)),
    [pendingAutoTxs, selectedPendingIds]
  );

  const executeApproveSelectedAuto = async (targets: Transaction[]) => {
    if (userRole !== 'owner' || targets.length === 0) return;
    setApprovalErr('');
    setApprovalBusyId('__all__');
    try {
      const edited = targets.filter((tx) => Boolean(approvalEdits[tx.id]));
      const uneditedIds = targets.filter((tx) => !approvalEdits[tx.id]).map((tx) => tx.id);
      for (const tx of edited) {
        await onUpdateAndApproveTx(tx.id, approvalEdits[tx.id]);
      }
      if (uneditedIds.length > 0) {
        if (onBulkApproveTx) {
          await onBulkApproveTx(uneditedIds);
        } else {
          for (const id of uneditedIds) {
            const tx = targets.find((x) => x.id === id);
            if (tx) {
              await onUpdateAndApproveTx(tx.id, {
                type: tx.type,
                category: tx.category,
                visibility: tx.visibility,
              });
            }
          }
        }
      }
      setSelectedPendingIds((prev) => {
        const next = new Set(prev);
        targets.forEach((t) => next.delete(t.id));
        return next;
      });
    } catch (err) {
      setApprovalErr(err instanceof Error ? err.message : 'Failed to approve entries.');
    } finally {
      setApprovalBusyId('');
    }
  };

  const handleApproveTargets = async (targets: Transaction[], label: string) => {
    if (userRole !== 'owner' || targets.length === 0) return;
    const dupEntries = targets.filter((tx) => {
      const draft = approvalEdits[tx.id] || { type: tx.type, category: tx.category, visibility: tx.visibility };
      return (
        findDuplicateTransactions(
          { date: tx.date, type: draft.type, category: draft.category, subcategory: tx.subcategory, amount: tx.amount },
          transactions,
          { excludeId: tx.id, dateWindowDays: 1, looseCategoryMatch: true }
        ).length > 0
      );
    });
    if (dupEntries.length > 0) {
      setPendingDupConfirm({
        title: 'Possible Duplicates in Approval Queue',
        message: `${dupEntries.length} pending auto-detected entr${dupEntries.length === 1 ? 'y matches' : 'ies match'} existing ledger entries:\n• ${dupEntries
          .slice(0, 3)
          .map((tx) => `${fmtDateHuman(tx.date)} · ${tx.subcategory || tx.category} · ${formatINR(tx.amount)}`)
          .join('\n• ')}\n\nApprove all ${targets.length} items anyway?`,
        confirmLabel: label,
        run: () => executeApproveSelectedAuto(targets),
      });
      return;
    }
    await executeApproveSelectedAuto(targets);
  };

  return (
    <div className="space-y-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-xs font-medium text-[#535E70] dark:text-[#A6B3C6]">
            Auto-Detected Expenses Waiting for {ownerLabel} Confirmation
          </p>
          <h1 className="font-display text-3xl font-semibold text-[#192231] dark:text-[#EEF2F7] mt-1">
            Messages &amp; Gmail Auto-Tracker
          </h1>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
              access.gmailEnabled
                ? 'border-[#2F6647]/40 bg-[#E9F3ED] dark:bg-[#182B23] text-[#2F6647] dark:text-[#57B67D]'
                : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
            }`}
          >
            <Mail className="w-3.5 h-3.5" />
            Gmail: {access.gmailEnabled ? 'Enabled' : 'Restricted'}
          </span>
          <span
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border text-xs font-semibold ${
              access.messagesEnabled
                ? 'border-[#2F6647]/40 bg-[#E9F3ED] dark:bg-[#182B23] text-[#2F6647] dark:text-[#57B67D]'
                : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#535E70] dark:text-[#A6B3C6]'
            }`}
          >
            <MessageSquare className="w-3.5 h-3.5" />
            Messages: {access.messagesEnabled ? 'Enabled' : 'Restricted'}
          </span>
          {userRole === 'owner' && onOpenAccessSettings && (
            <button
              type="button"
              onClick={onOpenAccessSettings}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] hover:bg-[#F3EEE3] dark:hover:bg-[#1A2538]"
            >
              <ShieldCheck className="w-3.5 h-3.5 text-[#2F6647] dark:text-[#57B67D]" />
              Manage User Access
            </button>
          )}
        </div>
      </header>

      <div className="px-4 py-3 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] flex flex-wrap items-center justify-between gap-2 text-xs text-[#535E70] dark:text-[#A6B3C6]">
        <span>
          <strong className="text-[#192231] dark:text-[#EEF2F7]">Owner Confirmation Guard:</strong> All transactions detected from Gmail or Messages enter the ledger as{' '}
          <span className="font-semibold text-[#8F5B09] dark:text-[#E7A83B]">Pending Approval</span> and do not affect budgets or totals until confirmed by {ownerLabel}.
        </span>
        <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7]">
          {pendingAutoTxs.length} waiting approval
        </span>
      </div>

      {!access.gmailEnabled && !access.messagesEnabled && (
        <Panel>
          <EmptyState
            title="Messages & Gmail Access Not Enabled for This Account"
            description={`Ask ${ownerLabel} to grant Messages or Gmail Auto-Tracker permission for ${userEmail || 'your account'} under More & Sync → User-Based Access & Permissions.`}
          />
        </Panel>
      )}

      {(access.gmailEnabled || access.messagesEnabled) && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {access.gmailEnabled && (
            <Panel className="space-y-4">
              <SectionHeading
                title="Gmail Transaction Scanner"
                subtitle="Automatically detect bank, UPI & credit card alert emails (read-only)"
                action={<Mail className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
              />

              {!googleTokenReady || !gmailAuthorized ? (
                <div className="p-4 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] space-y-3">
                  <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
                    {googleTokenReady
                      ? 'Your current Google session does not include read-only Gmail access yet. Re-authorize once to let this account scan bank & UPI email alerts.'
                      : 'Sign in with Google to scan your Gmail inbox for bank, UPI, and card transaction alerts.'}
                  </p>
                  <GoogleSignInButton
                    onClick={() => void onConnectGmail()}
                    loading={gmailBusy || checkingScope}
                    label={googleTokenReady ? 'Authorize Gmail Read Access' : 'Sign in with Google'}
                  />
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      <select
                        value={daysBack}
                        onChange={(e) => setDaysBack(Number(e.target.value))}
                        aria-label="Gmail scan period"
                        className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
                      >
                        <option value={7}>Last 7 days</option>
                        <option value={14}>Last 14 days</option>
                        <option value={30}>Last 30 days</option>
                      </select>
                      <button
                        type="button"
                        disabled={gmailBusy}
                        onClick={handleScanGmail}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${gmailBusy ? 'animate-spin' : ''}`} />
                        {gmailBusy ? 'Scanning Gmail...' : 'Scan Gmail Alerts'}
                      </button>
                    </div>

                    <label className="inline-flex items-center gap-1.5 text-xs text-[#535E70] dark:text-[#A6B3C6] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={autoQueueOnScan}
                        onChange={(e) => setAutoQueueOnScan(e.target.checked)}
                        className="accent-[#2F6647]"
                      />
                      Auto-queue for approval
                    </label>
                  </div>

                  {gmailError && (
                    <div className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">
                      {gmailError}
                    </div>
                  )}
                  {gmailStatus && (
                    <div className="px-3 py-2 rounded-lg border border-[#2F6647]/30 bg-[#E9F3ED] dark:bg-[#182B23] text-xs font-medium text-[#2F6647] dark:text-[#57B67D]">
                      {gmailStatus}
                    </div>
                  )}

                  {gmailCandidates.length > 0 && (
                    <div className="space-y-2.5 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                      {gmailCandidates.map((c) => {
                        const checked = selectedGmailIds.has(c.id);
                        const dupMatches = c.alreadyQueued ? [] : findCandidateLedgerMatches(c);
                        const isDup = dupMatches.length > 0;
                        return (
                          <div
                            key={c.id}
                            className={`p-3 rounded-lg border text-xs space-y-1.5 ${
                              c.alreadyQueued
                                ? 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/50 opacity-65'
                                : isDup
                                  ? 'border-[#B87914]/45 bg-[#FDF5E6] dark:bg-[#2C2212]'
                                  : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                                <input
                                  type="checkbox"
                                  disabled={c.alreadyQueued}
                                  checked={checked && !c.alreadyQueued}
                                  onChange={() =>
                                    setSelectedGmailIds((prev) => {
                                      const next = new Set(prev);
                                      if (next.has(c.id)) next.delete(c.id);
                                      else next.add(c.id);
                                      return next;
                                    })
                                  }
                                  className="mt-0.5 accent-[#2F6647]"
                                />
                                <div className="min-w-0">
                                  <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                    <span className="truncate">{c.subcategory} · {c.category}</span>
                                    {isDup && (
                                      <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#B87914]/15 text-[10px] font-semibold text-[#7A4E0B] dark:text-[#F4C46D]">
                                        <AlertTriangle className="w-3 h-3" />
                                        Possible Duplicate in Ledger
                                      </span>
                                    )}
                                  </div>
                                  <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                    {fmtDateHuman(c.date)} · {c.paymentMethod} · {c.type}
                                    {c.alreadyQueued ? ' · Already queued/logged' : ''}
                                  </div>
                                </div>
                              </label>
                              <span
                                className={`font-mono-num font-semibold shrink-0 ${
                                  c.type === 'Income'
                                    ? 'text-[#2F6647] dark:text-[#57B67D]'
                                    : 'text-[#B83B3B] dark:text-[#EA7373]'
                                }`}
                              >
                                {c.type === 'Income' ? '+' : '-'}
                                {formatINR(c.amount)}
                              </span>
                            </div>
                            {isDup && (
                              <p className="text-[11px] text-[#7A4E0B] dark:text-[#F4C46D] pl-6">
                                Matches: {describeTransactionMatch(dupMatches[0])}
                              </p>
                            )}
                            <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] line-clamp-2 pl-6">
                              {c.rawSnippet}
                            </p>
                          </div>
                        );
                      })}
                      {selectedGmailIds.size > 0 && (
                        <button
                          type="button"
                          disabled={submittingQueue}
                          onClick={handleQueueGmailSelected}
                          className="w-full py-2.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-60"
                        >
                          Submit {selectedGmailIds.size} Selected for {ownerLabel} Approval
                        </button>
                      )}
                    </div>
                  )}
                </>
              )}
            </Panel>
          )}

          {access.messagesEnabled && (
            <Panel className="space-y-4">
              <SectionHeading
                title="Messages / SMS Auto-Detector"
                subtitle="Paste or upload bank/UPI SMS alerts — parsed automatically into Pending Approval"
                action={<MessageSquare className="w-4 h-4 text-[#2F6647] dark:text-[#57B67D]" />}
              />

              <textarea
                rows={4}
                value={smsText}
                onChange={(e) => setSmsText(e.target.value)}
                placeholder={'Paste one or more SMS alerts:\ne.g. INR 1,250.00 debited from HDFC Bank A/c XX4321 via UPI to Swiggy on 16-12-2026\nRs. 450 spent on ICICI Credit Card at Indian Oil'}
                className="w-full px-3.5 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs text-[#192231] dark:text-[#EEF2F7] placeholder:text-[#535E70]/70 dark:placeholder:text-[#A6B3C6]/70 focus-visible:ring-2 focus-visible:ring-[#2F6647]/40 focus:border-[#2F6647]"
              />

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={!smsText.trim() || submittingQueue}
                  onClick={() => void handleParseMessages(smsText, true)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  Detect &amp; Queue for Approval
                </button>
                <button
                  type="button"
                  disabled={!smsText.trim() || submittingQueue}
                  onClick={() => void handleParseMessages(smsText, false)}
                  className="px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7] disabled:opacity-60"
                >
                  Preview First
                </button>
                <button
                  type="button"
                  onClick={handlePasteFromClipboard}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]"
                >
                  <ClipboardPaste className="w-3.5 h-3.5" />
                  Paste Clipboard
                </button>
                <label className="cursor-pointer inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-xs font-semibold text-[#192231] dark:text-[#EEF2F7]">
                  <Upload className="w-3.5 h-3.5" />
                  Upload SMS File
                  <input type="file" accept=".txt,.csv" onChange={handleSmsFileUpload} className="hidden" />
                </label>
              </div>

              {smsError && (
                <div className="px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">
                  {smsError}
                </div>
              )}
              {smsStatus && (
                <div className="px-3 py-2 rounded-lg border border-[#2F6647]/30 bg-[#E9F3ED] dark:bg-[#182B23] text-xs font-medium text-[#2F6647] dark:text-[#57B67D]">
                  {smsStatus}
                </div>
              )}

              {smsCandidates.length > 0 && (
                <div className="space-y-2.5 pt-2 border-t border-[#EFE9DC] dark:border-[#27354A]">
                  {smsCandidates.map((c) => {
                    const checked = selectedSmsIds.has(c.id);
                    const dupMatches = c.alreadyQueued ? [] : findCandidateLedgerMatches(c);
                    const isDup = dupMatches.length > 0;
                    return (
                      <div
                        key={c.id}
                        className={`p-3 rounded-lg border text-xs space-y-1 ${
                          c.alreadyQueued
                            ? 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3]/60 dark:bg-[#1A2538]/50 opacity-65'
                            : isDup
                              ? 'border-[#B87914]/45 bg-[#FDF5E6] dark:bg-[#2C2212]'
                              : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <label className="flex items-start gap-2 min-w-0 cursor-pointer">
                            <input
                              type="checkbox"
                              disabled={c.alreadyQueued}
                              checked={checked && !c.alreadyQueued}
                              onChange={() =>
                                setSelectedSmsIds((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(c.id)) next.delete(c.id);
                                  else next.add(c.id);
                                  return next;
                                })
                              }
                              className="mt-0.5 accent-[#2F6647]"
                            />
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 font-semibold text-[#192231] dark:text-[#EEF2F7]">
                                <span className="truncate">{c.subcategory} · {c.category}</span>
                                {isDup && (
                                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#B87914]/15 text-[10px] font-semibold text-[#7A4E0B] dark:text-[#F4C46D]">
                                    <AlertTriangle className="w-3 h-3" />
                                    Possible Duplicate in Ledger
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                                {fmtDateHuman(c.date)} · {c.paymentMethod} · {c.type}
                                {c.alreadyQueued ? ' · Already queued' : ''}
                              </div>
                            </div>
                          </label>
                          <span
                            className={`font-mono-num font-semibold shrink-0 ${
                              c.type === 'Income'
                                ? 'text-[#2F6647] dark:text-[#57B67D]'
                                : 'text-[#B83B3B] dark:text-[#EA7373]'
                            }`}
                          >
                            {c.type === 'Income' ? '+' : '-'}
                            {formatINR(c.amount)}
                          </span>
                        </div>
                        {isDup && (
                          <p className="text-[11px] text-[#7A4E0B] dark:text-[#F4C46D] pl-6">
                            Matches: {describeTransactionMatch(dupMatches[0])}
                          </p>
                        )}
                      </div>
                    );
                  })}
                  {selectedSmsIds.size > 0 && (
                    <button
                      type="button"
                      disabled={submittingQueue}
                      onClick={handleQueueSmsSelected}
                      className="w-full py-2.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:opacity-95 disabled:opacity-60"
                    >
                      Queue {selectedSmsIds.size} Selected for {ownerLabel} Approval
                    </button>
                  )}
                </div>
              )}
            </Panel>
          )}
        </div>
      )}

      {/* Waiting for Owner Confirmation Approval Queue */}
      <Panel>
        <SectionHeading
          title={`Waiting for ${ownerLabel} Confirmation (${pendingAutoTxs.length})`}
          subtitle={
            userRole === 'owner'
              ? 'Review automatically detected Gmail & Message entries, adjust category if needed, and confirm to post to your ledger'
              : `Your auto-detected entries are held safely here until ${ownerLabel} confirms them`
          }
          action={
            userRole === 'owner' && pendingAutoTxs.length > 0 ? (
              <div className="flex flex-wrap items-center gap-2">
                {selectedPendingTxs.length > 0 && (
                  <button
                    type="button"
                    disabled={approvalBusyId === '__all__'}
                    onClick={() =>
                      void handleApproveTargets(selectedPendingTxs, `Approve Selected (${selectedPendingTxs.length})`)
                    }
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-[#2F6647] text-[#2F6647] dark:text-[#57B67D] bg-white dark:bg-[#131C2B] text-xs font-semibold hover:bg-[#EAF3EE] dark:hover:bg-[#182B23] disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve Selected ({selectedPendingTxs.length})
                  </button>
                )}
                {pendingAutoTxs.length > 1 && (
                  <button
                    type="button"
                    disabled={approvalBusyId === '__all__'}
                    onClick={() => void handleApproveTargets(pendingAutoTxs, `Approve All (${pendingAutoTxs.length})`)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Approve All ({pendingAutoTxs.length})
                  </button>
                )}
              </div>
            ) : (
              <Clock className="w-4 h-4 text-[#8F5B09] dark:text-[#E7A83B]" />
            )
          }
        />

        {approvalErr && (
          <div className="mb-3 px-3 py-2 rounded-lg border border-[#B83B3B]/30 bg-[#FCEAEA] dark:bg-[#2B171B] text-xs font-medium text-[#B83B3B] dark:text-[#EA7373]">
            {approvalErr}
          </div>
        )}

        {pendingAutoTxs.length === 0 ? (
          <EmptyState
            title="No auto-detected entries waiting confirmation"
            description="Scan Gmail alerts or detect bank/UPI messages above to queue transactions for confirmation."
          />
        ) : (
          <div className="space-y-3">
            {userRole === 'owner' && pendingAutoTxs.length > 1 && (
              <label className="inline-flex items-center gap-2 text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6] cursor-pointer">
                <input
                  type="checkbox"
                  checked={selectedPendingTxs.length === pendingAutoTxs.length && pendingAutoTxs.length > 0}
                  onChange={() => {
                    if (selectedPendingTxs.length === pendingAutoTxs.length) {
                      setSelectedPendingIds(new Set());
                    } else {
                      setSelectedPendingIds(new Set(pendingAutoTxs.map((t) => t.id)));
                    }
                  }}
                  className="accent-[#2F6647]"
                />
                <span>Select all {pendingAutoTxs.length} pending items</span>
              </label>
            )}
            {pendingAutoTxs.map((tx) => {
              const { source } = extractAutoDetectTag(tx);
              const meta = parsePaymentMetaNote(tx, settings);
              const cleanDesc = stripAutoDetectTag(meta.cleanNotes || tx.notes);
              const draft = approvalEdits[tx.id] || {
                type: tx.type,
                category: tx.category,
                visibility: tx.visibility,
              };
              const cats = categoriesFor(draft.type, settings, transactions);
              const dupMatches = findDuplicateTransactions(
                {
                  date: tx.date,
                  type: draft.type,
                  category: draft.category,
                  subcategory: tx.subcategory,
                  amount: tx.amount,
                  paymentMethod: tx.paymentMethod,
                },
                transactions,
                { excludeId: tx.id, dateWindowDays: 1, looseCategoryMatch: true }
              );
              const dupSummaries = dupMatches.map(describeTransactionMatch);

              const executeSingleApprove = async () => {
                setApprovalErr('');
                setApprovalBusyId(tx.id);
                try {
                  await onUpdateAndApproveTx(tx.id, draft);
                } catch (err) {
                  setApprovalErr(err instanceof Error ? err.message : 'Failed to confirm entry.');
                } finally {
                  setApprovalBusyId('');
                }
              };

              return (
                <div
                  key={tx.id}
                  className={`p-3.5 rounded-lg border space-y-2.5 ${
                    dupSummaries.length > 0
                      ? 'border-[#B87914]/45 bg-[#FDF5E6]/60 dark:bg-[#2C2212]/60'
                      : 'border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538]'
                  }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {userRole === 'owner' && (
                        <input
                          type="checkbox"
                          aria-label={`Select pending ${tx.subcategory || tx.category} ${formatINR(tx.amount)}`}
                          checked={selectedPendingIds.has(tx.id)}
                          onChange={() =>
                            setSelectedPendingIds((prev) => {
                              const next = new Set(prev);
                              if (next.has(tx.id)) next.delete(tx.id);
                              else next.add(tx.id);
                              return next;
                            })
                          }
                          className="mt-1 accent-[#2F6647] shrink-0"
                        />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] text-[10px] font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {source === 'Gmail' ? (
                              <Mail className="w-3 h-3 text-[#2F6647] dark:text-[#57B67D]" />
                            ) : (
                              <MessageSquare className="w-3 h-3 text-[#8F5B09] dark:text-[#E7A83B]" />
                            )}
                            {source} Auto-Detect
                          </span>
                          <span className="text-sm font-semibold text-[#192231] dark:text-[#EEF2F7]">
                            {tx.subcategory || tx.category}
                          </span>
                          {dupSummaries.length > 0 && (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#B87914]/15 text-[10px] font-semibold text-[#7A4E0B] dark:text-[#F4C46D]">
                              <AlertTriangle className="w-3 h-3" />
                              Possible Duplicate in Ledger
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] mt-0.5">
                          {fmtDateHuman(tx.date)} · {tx.paymentMethod} · Detected for {meta.paidBy} ({tx.addedBy})
                        </p>
                        {cleanDesc && (
                          <p className="text-[11px] text-[#535E70] dark:text-[#A6B3C6] mt-1 line-clamp-2">
                            {cleanDesc}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`font-mono-num text-base font-semibold ${
                          tx.type === 'Income'
                            ? 'text-[#2F6647] dark:text-[#57B67D]'
                            : 'text-[#B83B3B] dark:text-[#EA7373]'
                        }`}
                      >
                        {tx.type === 'Income' ? '+' : '-'}
                        {formatINR(tx.amount)}
                      </div>
                      {userRole !== 'owner' && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#8F5B09] dark:text-[#E7A83B] mt-0.5">
                          <Lock className="w-3 h-3" />
                          Awaiting {ownerLabel} approval
                        </span>
                      )}
                    </div>
                  </div>

                  {dupSummaries.length > 0 && (
                    <DuplicateWarningBanner
                      matches={dupSummaries}
                      title="Possible Duplicate in Ledger"
                      subtitle="A similar transaction already exists within ±1 day:"
                    />
                  )}

                  {userRole === 'owner' && (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
                        <select
                          value={draft.type}
                          onChange={(e) =>
                            setApprovalEdits({
                              ...approvalEdits,
                              [tx.id]: { ...draft, type: e.target.value as TransactionType },
                            })
                          }
                          className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7]"
                        >
                          {(['Expense', 'Income', 'Investment', 'Loan Payment', 'Transfer'] as const).map((tp) => (
                            <option key={tp} value={tp}>
                              {tp}
                            </option>
                          ))}
                        </select>
                        <select
                          value={draft.category}
                          onChange={(e) =>
                            setApprovalEdits({
                              ...approvalEdits,
                              [tx.id]: { ...draft, category: e.target.value },
                            })
                          }
                          className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7]"
                        >
                          {[draft.category, ...cats.filter((c) => c !== draft.category)].map((c) => (
                            <option key={c} value={c}>
                              {c}
                            </option>
                          ))}
                        </select>
                        <select
                          value={draft.visibility}
                          onChange={(e) =>
                            setApprovalEdits({
                              ...approvalEdits,
                              [tx.id]: { ...draft, visibility: e.target.value as RecordVisibility },
                            })
                          }
                          className="px-2.5 py-1.5 rounded border border-[#E4DDD0] dark:border-[#27354A] bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7]"
                        >
                          <option value="Household">Household</option>
                          <option value="Only me">Only me</option>
                        </select>
                      </div>
                      <div className="flex justify-end gap-2">
                        <button
                          type="button"
                          disabled={Boolean(approvalBusyId)}
                          onClick={async () => {
                            setApprovalErr('');
                            setApprovalBusyId(tx.id);
                            try {
                              await onRejectTx(tx.id);
                            } catch (err) {
                              setApprovalErr(err instanceof Error ? err.message : 'Failed to reject entry.');
                            } finally {
                              setApprovalBusyId('');
                            }
                          }}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-[#B83B3B]/40 text-xs font-semibold text-[#B83B3B] dark:text-[#EA7373] hover:bg-[#FCEAEA] dark:hover:bg-[#2B171B] disabled:opacity-60"
                        >
                          <X className="w-3.5 h-3.5" />
                          Dismiss
                        </button>
                        <button
                          type="button"
                          disabled={Boolean(approvalBusyId)}
                          onClick={() => {
                            if (dupSummaries.length > 0) {
                              setPendingDupConfirm({
                                title: 'Possible Duplicate Transaction',
                                message: `This auto-detected item matches an existing ledger entry:\n• ${dupSummaries.slice(0, 3).join('\n• ')}\n\nConfirm & approve this duplicate anyway?`,
                                confirmLabel: 'Approve Duplicate Anyway',
                                run: executeSingleApprove,
                              });
                              return;
                            }
                            void executeSingleApprove();
                          }}
                          className="inline-flex items-center gap-1 px-4 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-60"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Confirm &amp; Approve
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

      {recentReviewedAutoTxs.length > 0 && (
        <Panel>
          <SectionHeading
            title="Recently Confirmed / Dismissed Auto-Detections"
            subtitle="Audit log of auto-detected expenses reviewed by the owner"
          />
          <div className="divide-y divide-[#EFE9DC] dark:divide-[#27354A] text-xs">
            {recentReviewedAutoTxs.map((tx) => {
              const { source } = extractAutoDetectTag(tx);
              return (
                <div key={tx.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-semibold text-[#192231] dark:text-[#EEF2F7] truncate">
                      {tx.subcategory || tx.category} · {tx.category}
                    </div>
                    <div className="text-[11px] text-[#535E70] dark:text-[#A6B3C6]">
                      {fmtDateHuman(tx.date)} · {source} · {tx.addedBy} ·{' '}
                      <span
                        className={
                          tx.approvalStatus === 'approved'
                            ? 'font-semibold text-[#2F6647] dark:text-[#57B67D]'
                            : 'font-semibold text-[#B83B3B] dark:text-[#EA7373]'
                        }
                      >
                        {tx.approvalStatus === 'approved' ? 'Confirmed' : 'Dismissed'}
                      </span>
                    </div>
                  </div>
                  <span className="font-mono-num font-semibold text-[#192231] dark:text-[#EEF2F7] shrink-0">
                    {tx.type === 'Income' ? '+' : '-'}
                    {formatINR(tx.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        </Panel>
      )}
      <ConfirmModal
        open={Boolean(pendingDupConfirm)}
        tone="warn"
        title={pendingDupConfirm?.title || 'Possible Duplicate'}
        message={pendingDupConfirm?.message || ''}
        confirmLabel={pendingDupConfirm?.confirmLabel || 'Proceed Anyway'}
        cancelLabel="Cancel & Review"
        onCancel={() => setPendingDupConfirm(null)}
        onConfirm={async () => {
          if (!pendingDupConfirm) return;
          const run = pendingDupConfirm.run;
          setPendingDupConfirm(null);
          await run();
        }}
      />
    </div>
  );
}
