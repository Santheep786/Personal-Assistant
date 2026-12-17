import React, { Component, Suspense, lazy, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Check,
  Compass,
  Eye,
  Home,
  Landmark,
  List,
  Mail,
  Menu,
  Moon,
  PiggyBank,
  Plus,
  ShieldAlert,
  ShoppingBasket,
  Sprout,
  Sun,
  TrendingUp,
  Settings,
} from 'lucide-react';
import type {
  BondItem,
  BondPaymentDetails,
  BulkMFPaymentEntry,
  ChitFundItem,
  ChitPaymentDetails,
  DeletedRecord,
  ETFItem,
  InsurancePolicy,
  LedgerSettings,
  LedgerState,
  Loan,
  LoanPaymentDetails,
  MFItem,
  MFSipPaymentDetails,
  PendingApproval,
  PortfolioItem,
  Reminder,
  SyncAuditReport,
  TabKey,
  Transaction,
  TransactionBudgetOption,
  TransactionType,
  TransportBooking,
  UserRole,
} from './types/ledger';
import {
  DEFAULT_SETTINGS,
  EXPENSE_CATEGORIES,
  filterStateForUser,
  getEffectiveAllowedModules,
  INCOME_CATEGORIES,
  INITIAL_LEDGER_STATE,
  isAuthorizedUserEmail,
  mergeLedgerStates,
  ownerDisplayName,
} from './lib/defaults';
import {
  applyBudgetLimitToState,
  dedupePortfolioHoldings,
  fmtDateHuman,
  formatINR,
  formatPaymentMetaNote,
  mergeCustomCategoryIntoSettings,
  normalizeExchange,
  reconcileTenureBudgetCategories,
  todayISO,
  uid,
} from './lib/ledgerMath';
import {
  clearOfflineMutationQueue,
  enqueueOfflineMutation,
  getOfflineMutationCount,
  loadCachedLedgerState,
  saveCachedLedgerState,
} from './lib/offlineCache';
import {
  clearWorkspaceAccessToken,
  getAuthDiagnostics,
  getWorkspaceAccessToken,
  initGoogleAuthListener,
  setCustomGoogleOAuthClientId,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
} from './lib/firebaseAuth';
import {
  auditGoogleSheetSync,
  createHouseholdSpreadsheet,
  extractSpreadsheetId,
  GoogleSheetsError,
  listAppSpreadsheets,
  loadLedgerFromGoogleSheetWithAudit,
  reconcileGoogleSheetSync,
  syncLedgerToGoogleSheet,
  uploadBackupToGoogleDrive,
  type DriveSpreadsheetInfo,
  type SheetTabName,
} from './lib/googleSheets';
import { collectExistingAutoFingerprints, extractAutoDetectTag } from './lib/gmailExpenseScanner';
import { describeTransactionMatch, findDuplicateTransactions } from './lib/duplicateCheck';
import { GoogleSignInButton, PanelSkeleton } from './components/ui';

const DashboardView = lazy(() => import('./components/DashboardView').then((m) => ({ default: m.DashboardView })));
const HouseholdMoneyView = lazy(() =>
  import('./components/HouseholdMoneyView').then((m) => ({ default: m.HouseholdMoneyView }))
);
const LoansView = lazy(() => import('./components/MoneyToolsViews').then((m) => ({ default: m.LoansView })));
const CardsView = lazy(() => import('./components/MoneyToolsViews').then((m) => ({ default: m.CardsView })));
const RemindersView = lazy(() => import('./components/MoneyToolsViews').then((m) => ({ default: m.RemindersView })));
const InsuranceTransportView = lazy(() =>
  import('./components/MoneyToolsViews').then((m) => ({ default: m.InsuranceTransportView }))
);
const FarmRegisterView = lazy(() => import('./components/FarmViews').then((m) => ({ default: m.FarmRegisterView })));
const AssistView = lazy(() => import('./components/AssistAndImportViews').then((m) => ({ default: m.AssistView })));
const ImportStatementView = lazy(() =>
  import('./components/AssistAndImportViews').then((m) => ({ default: m.ImportStatementView }))
);
const WeeklyPlannerView = lazy(() =>
  import('./components/AssistAndImportViews').then((m) => ({ default: m.WeeklyPlannerView }))
);
const GroceryListView = lazy(() =>
  import('./components/HouseholdExtrasViews').then((m) => ({ default: m.GroceryListView }))
);
const DailyWorkView = lazy(() => import('./components/HouseholdExtrasViews').then((m) => ({ default: m.DailyWorkView })));
const InvestmentsView = lazy(() =>
  import('./components/MarketWorkspaceView').then((m) => ({ default: m.InvestmentsView }))
);
const MarketWorkspaceView = lazy(() =>
  import('./components/MarketWorkspaceView').then((m) => ({ default: m.MarketWorkspaceView }))
);
const DeletedRecordsView = lazy(() =>
  import('./components/MoreAndSettingsView').then((m) => ({ default: m.DeletedRecordsView }))
);
const FamilyMembersView = lazy(() =>
  import('./components/MoreAndSettingsView').then((m) => ({ default: m.FamilyMembersView }))
);
const MoreHubView = lazy(() => import('./components/MoreAndSettingsView').then((m) => ({ default: m.MoreHubView })));
const SettingsView = lazy(() => import('./components/MoreAndSettingsView').then((m) => ({ default: m.SettingsView })));
const NotificationsView = lazy(() =>
  import('./components/MoreAndSettingsView').then((m) => ({ default: m.NotificationsView }))
);
const AutoExpenseTrackerView = lazy(() =>
  import('./components/AutoExpenseTrackerView').then((m) => ({ default: m.AutoExpenseTrackerView }))
);

function computeChangedSheetTabs(prev: LedgerState, next: LedgerState): SheetTabName[] {
  const changed: SheetTabName[] = [];
  if (prev.transactions !== next.transactions) changed.push('Transactions');
  if (prev.loans !== next.loans) changed.push('Loans');
  if (prev.reminders !== next.reminders) changed.push('Reminders');
  if (
    prev.budgets !== next.budgets ||
    prev.settings.familyBudgets !== next.settings.familyBudgets ||
    prev.settings.memberBudgets !== next.settings.memberBudgets
  ) {
    changed.push('Budgets');
  }
  if (prev.settings !== next.settings) changed.push('Settings');
  if (prev.milkUsers !== next.milkUsers) changed.push('MilkUsers');
  if (prev.animalLogs !== next.animalLogs) changed.push('AnimalLogs');
  if (prev.hatchingTracker !== next.hatchingTracker) changed.push('HatchingTracker');
  if (prev.portfolio !== next.portfolio) changed.push('Portfolio');
  if (prev.mfPortfolio !== next.mfPortfolio) changed.push('MFPortfolio');
  if (prev.etfPortfolio !== next.etfPortfolio) changed.push('ETFPortfolio');
  if (prev.chitFunds !== next.chitFunds) changed.push('ChitFunds');
  if (prev.bonds !== next.bonds) changed.push('Bonds');
  if (prev.marketData !== next.marketData) changed.push('MarketData');
  if (prev.stockData !== next.stockData) changed.push('StockData');
  if (prev.deletedRecords !== next.deletedRecords) changed.push('DeletedRecords');
  if (prev.pendingApprovals !== next.pendingApprovals) changed.push('PendingApproval');
  return changed.length > 0 ? changed : ['Settings'];
}

class WorkspaceErrorBoundary extends Component<
  { children: React.ReactNode; onReset: () => void },
  { hasError: boolean; message: string }
> {
  constructor(props: { children: React.ReactNode; onReset: () => void }) {
    super(props);
    this.state = { hasError: false, message: '' };
  }

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, message: error?.message || 'Unexpected rendering error' };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] rounded-xl p-6 space-y-3">
          <h2 className="font-display text-lg font-semibold text-[#192231] dark:text-[#EEF2F7]">
            Something went wrong in this view
          </h2>
          <p className="text-xs text-[#535E70] dark:text-[#A6B3C6]">{this.state.message}</p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false, message: '' });
              this.props.onReset();
            }}
            className="px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239]"
          >
            Return to Dashboard
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export default function App() {
  const [state, setState] = useState<LedgerState>(() => {
    const savedSheetId = extractSpreadsheetId(localStorage.getItem('ledger-spreadsheet-id-v1') || '');
    if (savedSheetId) {
      return {
        ...INITIAL_LEDGER_STATE,
        settings: { ...INITIAL_LEDGER_STATE.settings, spreadsheetId: savedSheetId },
      };
    }
    return INITIAL_LEDGER_STATE;
  });
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [addInitialType, setAddInitialType] = useState<TransactionType>('Expense');
  const [addDraft, setAddDraft] = useState<Transaction | null>(null);
  const [cardFilter, setCardFilter] = useState('');
  const [userEmail, setUserEmail] = useState<string>('');
  const [previewUserEmail, setPreviewUserEmail] = useState<string>('');
  const [googleTokenReady, setGoogleTokenReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [sheetConnectError, setSheetConnectError] = useState('');
  const [sheetBusy, setSheetBusy] = useState(false);
  const [quickSheetInput, setQuickSheetInput] = useState('');
  const [availableSheets, setAvailableSheets] = useState<DriveSpreadsheetInfo[]>([]);
  const [syncAudit, setSyncAudit] = useState<SyncAuditReport | null>(null);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('ledger-theme-v2') === 'dark' ? 'dark' : 'light'
  );
  const [offlineQueueCount, setOfflineQueueCount] = useState(0);
  const [toast, setToast] = useState<{
    text: string;
    tone: 'ok' | 'err' | 'warn';
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<LedgerState>(state);

  useEffect(() => {
    latestStateRef.current = state;
  }, [state]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('ledger-theme-v2', theme);
  }, [theme]);

  const showToast = (
    text: string,
    tone: 'ok' | 'err' | 'warn' = 'ok',
    action?: { label: string; onAction: () => void }
  ) => {
    setToast({
      text,
      tone,
      actionLabel: action?.label,
      onAction: action?.onAction,
    });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, action ? 6000 : 4500);
  };

  useEffect(() => {
    localStorage.removeItem('ledger-access-seeded-v1');
    const savedId = extractSpreadsheetId(localStorage.getItem('ledger-spreadsheet-id-v1') || '');
    void (async () => {
      try {
        const count = await getOfflineMutationCount();
        setOfflineQueueCount(count);
        if (savedId) {
          const cached = await loadCachedLedgerState(savedId);
          if (cached && latestStateRef.current === INITIAL_LEDGER_STATE) {
            latestStateRef.current = cached;
            setState(cached);
          }
        }
      } catch {
        // Ignore IndexedDB unavailability in private mode
      }
    })();
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const ownerEmailLower = state.settings.ownerEmail.trim().toLowerCase();
  const realUserRole: UserRole =
    !userEmail || !ownerEmailLower || userEmail.trim().toLowerCase() === ownerEmailLower
      ? 'owner'
      : 'family';
  const isAuthorized = !userEmail || !ownerEmailLower || isAuthorizedUserEmail(userEmail, state.settings);
  const activePreviewEmail = realUserRole === 'owner' ? previewUserEmail : '';
  const effectiveUserEmail = activePreviewEmail || userEmail || state.settings.ownerEmail;
  const userRole: UserRole = activePreviewEmail ? 'family' : realUserRole;
  const allowedModules = getEffectiveAllowedModules(effectiveUserEmail, userRole, state.settings);
  const canAccessTab = (next: TabKey): boolean =>
    userRole === 'owner' || !allowedModules || allowedModules.has(next);

  const scopedState = filterStateForUser(state, userRole, effectiveUserEmail, allowedModules);

  useEffect(() => {
    if (!canAccessTab(tab)) {
      setTab('dashboard');
    }
  }, [userRole, effectiveUserEmail, state.settings, tab]);

  useEffect(() => {
    const unsub = initGoogleAuthListener(
      (session) => {
        setUserEmail(session.user.email || '');
        setGoogleTokenReady(Boolean(session.accessToken));
      },
      () => {
        setUserEmail('');
        setPreviewUserEmail('');
        setGoogleTokenReady(false);
      }
    );
    return unsub;
  }, []);

  const goToTab = (next: TabKey) => {
    if (!canAccessTab(next)) {
      setTab('dashboard');
      return;
    }
    if (next === 'add') {
      setAddInitialType('Expense');
      setAddDraft(null);
    }
    if (next !== 'transactions') setCardFilter('');
    setTab(next);
  };

  const goToAddWithType = (initialType: TransactionType) => {
    if (!canAccessTab('add')) {
      setTab('dashboard');
      return;
    }
    setAddInitialType(initialType);
    setAddDraft(null);
    setCardFilter('');
    setTab('add');
  };

  const goToRenewExpense = (tx: Transaction) => {
    if (!canAccessTab('add')) {
      setTab('dashboard');
      return;
    }
    setAddInitialType('Expense');
    setAddDraft(tx);
    setCardFilter('');
    setTab('add');
  };

  const handleWorkspaceApiError = (err: unknown): boolean => {
    if (err instanceof GoogleSheetsError) {
      if (err.status === 401 || err.reason === 'UNAUTHENTICATED') {
        clearWorkspaceAccessToken(false);
        setGoogleTokenReady(false);
        return true;
      }
      if (err.reason === 'INSUFFICIENT_SCOPE') {
        clearWorkspaceAccessToken(true);
        setGoogleTokenReady(false);
        return true;
      }
    }
    return false;
  };

  const refreshAvailableSheets = async (tokenOverride?: string): Promise<DriveSpreadsheetInfo[]> => {
    const token = tokenOverride || getWorkspaceAccessToken();
    if (!token) return [];
    try {
      const files = await listAppSpreadsheets(token);
      setAvailableSheets(files);
      return files;
    } catch (err) {
      // Only clear session if the token itself is unauthorized (401); Drive listing errors shouldn't break Sheets access
      if (err instanceof GoogleSheetsError && (err.status === 401 || err.reason === 'UNAUTHENTICATED')) {
        handleWorkspaceApiError(err);
      }
      return [];
    }
  };

  const flushOfflineQueue = async (tokenOverride?: string): Promise<boolean> => {
    const token = tokenOverride || getWorkspaceAccessToken();
    const targetSheetId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
    const pendingCountNow = await getOfflineMutationCount().catch(() => 0);
    if (!token || !targetSheetId || pendingCountNow === 0 || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      return false;
    }
    try {
      const reconciled = await reconcileGoogleSheetSync(token, targetSheetId, latestStateRef.current);
      await clearOfflineMutationQueue();
      setOfflineQueueCount(0);
      latestStateRef.current = reconciled.state;
      setState(reconciled.state);
      setSyncAudit(reconciled.audit);
      void saveCachedLedgerState(reconciled.state, targetSheetId);
      showToast(
        `Synced ${pendingCountNow} queued offline change${pendingCountNow === 1 ? '' : 's'} to Google Sheets`
      );
      return true;
    } catch (err) {
      handleWorkspaceApiError(err);
      return false;
    }
  };

  useEffect(() => {
    const onOnline = () => {
      void flushOfflineQueue();
    };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [googleTokenReady]);

  const commitState = async (updater: (prev: LedgerState) => LedgerState): Promise<void> => {
    const token = getWorkspaceAccessToken();
    const prevSnapshot = latestStateRef.current;
    const targetSheetId = extractSpreadsheetId(prevSnapshot.settings.spreadsheetId);
    if (!targetSheetId) {
      const msg = 'No Google Spreadsheet ID linked. Create a new Google Sheet or link an existing Spreadsheet ID in More & Sync.';
      showToast(`Error: ${msg}`, 'err');
      throw new Error(msg);
    }

    const next = updater(prevSnapshot);
    const changedTabs = computeChangedSheetTabs(prevSnapshot, next);
    void saveCachedLedgerState(next, targetSheetId);

    const saveToOfflineQueue = async (reasonText: string) => {
      latestStateRef.current = next;
      setState(next);
      await enqueueOfflineMutation({
        id: uid(),
        createdAt: new Date().toISOString(),
        spreadsheetId: targetSheetId,
        description: changedTabs.join(', ') || 'Workspace update',
      });
      const count = await getOfflineMutationCount().catch(() => offlineQueueCount + 1);
      setOfflineQueueCount(count);
      showToast(
        `${reasonText} — saved offline (${count} queued). Sync when reconnected.`,
        'warn',
        { label: 'Reconnect', onAction: () => void handleGoogleSignIn('auto') }
      );
    };

    if (!token) {
      setGoogleTokenReady(false);
      await saveToOfflineQueue('Session paused');
      return;
    }

    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      await saveToOfflineQueue('You are offline');
      return;
    }

    try {
      const expectedRevision = Math.max(0, Math.floor(Number(prevSnapshot.settings.workspaceRevision) || 0));
      const syncResult = await syncLedgerToGoogleSheet(token, targetSheetId, next, {
        changedTabs,
        expectedRevision,
        onConflictState: (remoteState) => mergeLedgerStates(remoteState, next, true),
      });
      latestStateRef.current = syncResult.syncedState;
      setState(syncResult.syncedState);
      void saveCachedLedgerState(syncResult.syncedState, targetSheetId);
      if (offlineQueueCount > 0) {
        await clearOfflineMutationQueue();
        setOfflineQueueCount(0);
      }
      if (syncResult.mergedConflict) {
        showToast('Merged newer teammate edits from Google Sheets before saving', 'warn');
      } else {
        showToast('Saved directly to Google Sheets');
      }
    } catch (err) {
      const isAuthFailure = handleWorkspaceApiError(err);
      const isNetworkFailure =
        err instanceof TypeError ||
        (err instanceof Error && /network|fetch|offline|timeout/i.test(err.message));
      if (isAuthFailure || isNetworkFailure) {
        await saveToOfflineQueue(isAuthFailure ? 'Google session expired' : 'Network issue');
        return;
      }
      const msg = err instanceof Error ? err.message : 'Google Sheets write failed';
      showToast(`Error: ${msg}. Entry was not saved.`, 'err');
      throw err instanceof Error ? err : new Error(msg);
    }
  };

  const handleGoogleSignIn = async (mode: 'auto' | 'gis' | 'firebase' = 'auto', forceConsent = false) => {
    setAuthLoading(true);
    setSheetConnectError('');
    try {
      const session = await signInWithGoogleWorkspace(forceConsent, mode);
      const signedEmail = (session.user.email || '').trim().toLowerCase();
      const signedName = (session.user.displayName || '').trim();
      const isGenericName = (val?: string) => {
        const s = String(val || '').trim().toLowerCase();
        return !s || ['owner', 'self', 'me', 'primary account'].includes(s);
      };
      setUserEmail(session.user.email || '');
      setGoogleTokenReady(Boolean(session.accessToken));

      let discoveredSheets: DriveSpreadsheetInfo[] = [];
      if (session.accessToken) {
        discoveredSheets = await refreshAvailableSheets(session.accessToken);
      }

      let targetSheetId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
      let autoDiscovered = false;
      if (!targetSheetId && discoveredSheets.length > 0) {
        const preferred =
          discoveredSheets.find((f) => /ledger/i.test(f.name)) || discoveredSheets[0];
        if (preferred?.id) {
          targetSheetId = preferred.id;
          autoDiscovered = true;
        }
      }

      if (session.accessToken && targetSheetId) {
        try {
          const { state: remote, audit } = await loadLedgerFromGoogleSheetWithAudit(
            session.accessToken,
            targetSheetId,
            {
              ...latestStateRef.current.settings,
              ownerEmail: latestStateRef.current.settings.ownerEmail || signedEmail,
            }
          );
          const resolvedOwnerName = !isGenericName(remote.settings.ownerProfile?.name)
            ? remote.settings.ownerProfile.name.trim()
            : !isGenericName(signedName)
              ? signedName
              : remote.settings.ownerProfile?.name || '';
          const nextState: LedgerState = {
            ...remote,
            settings: {
              ...remote.settings,
              spreadsheetId: targetSheetId,
              ownerEmail: remote.settings.ownerEmail || signedEmail,
              ownerProfile: {
                ...remote.settings.ownerProfile,
                name: resolvedOwnerName,
                email: remote.settings.ownerProfile?.email || remote.settings.ownerEmail || signedEmail,
              },
            },
          };
          latestStateRef.current = nextState;
          setState(nextState);
          setSyncAudit(audit);
          setSheetConnectError('');
          localStorage.setItem('ledger-spreadsheet-id-v1', targetSheetId);
          void saveCachedLedgerState(nextState, targetSheetId);
          const flushed = await flushOfflineQueue(session.accessToken);
          const skippedSum = audit.tabs.reduce((s, t) => s + t.skippedRows, 0);
          const extraNote = skippedSum > 0 || audit.extraTabs.some((e) => e.nonEmptyRows > 0)
            ? ` (Check More & Sync for ${skippedSum} skipped rows / extra sheet tabs)`
            : '';
          if (!flushed) {
            showToast(
              autoDiscovered
                ? `Connected as ${session.user.email || 'Google user'} and loaded your Drive sheet${extraNote}`
                : `Connected as ${session.user.email || 'Google user'} and synced Google Sheet${extraNote}`
            );
          }
        } catch (sheetErr) {
          handleWorkspaceApiError(sheetErr);
          const isMissingOrDenied =
            sheetErr instanceof GoogleSheetsError &&
            (sheetErr.status === 404 || sheetErr.reason === 'FORBIDDEN');
          if (isMissingOrDenied) {
            localStorage.removeItem('ledger-spreadsheet-id-v1');
            const clearedState: LedgerState = {
              ...latestStateRef.current,
              settings: {
                ...latestStateRef.current.settings,
                spreadsheetId: '',
                ownerEmail: latestStateRef.current.settings.ownerEmail || signedEmail,
                ownerProfile: {
                  ...latestStateRef.current.settings.ownerProfile,
                  email: latestStateRef.current.settings.ownerProfile.email || signedEmail,
                },
              },
            };
            latestStateRef.current = clearedState;
            setState(clearedState);
            setSyncAudit(null);
          }
          const sheetMsg = sheetErr instanceof Error ? sheetErr.message : 'Could not load spreadsheet';
          setSheetConnectError(sheetMsg);
          showToast(
            `Signed in as ${session.user.email || 'Google user'}, but Google Sheet load failed: ${sheetMsg}`,
            'err'
          );
        }
      } else {
        const currentProfileName = latestStateRef.current.settings.ownerProfile?.name;
        const shouldSetName = isGenericName(currentProfileName) && !isGenericName(signedName);
        if ((!latestStateRef.current.settings.ownerEmail && signedEmail) || shouldSetName) {
          const nextLocal: LedgerState = {
            ...latestStateRef.current,
            settings: {
              ...latestStateRef.current.settings,
              ownerEmail: latestStateRef.current.settings.ownerEmail || signedEmail,
              ownerProfile: {
                ...latestStateRef.current.settings.ownerProfile,
                name: shouldSetName ? signedName : currentProfileName || '',
                email: latestStateRef.current.settings.ownerProfile.email || signedEmail,
              },
            },
          };
          latestStateRef.current = nextLocal;
          setState(nextLocal);
        }
        setSheetConnectError('');
        showToast(
          `Connected as ${session.user.email || 'Google user'}. Create or link a Google Sheet to start saving entries.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google sign-in failed';
      setSheetConnectError(msg);
      showToast(msg, 'err');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleWorkspace();
    setUserEmail('');
    setPreviewUserEmail('');
    setGoogleTokenReady(false);
    setAvailableSheets([]);
    setSyncAudit(null);
    setSheetConnectError('');
    showToast('Signed out of Google Workspace');
  };

  const handleSyncPull = async () => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
    if (!token || !targetSheetId) {
      if (!token) setGoogleTokenReady(false);
      showToast('Connect Google Sheets and link a Spreadsheet ID first.', 'err');
      return;
    }
    setSheetBusy(true);
    try {
      const { state: remote, audit } = await loadLedgerFromGoogleSheetWithAudit(
        token,
        targetSheetId,
        latestStateRef.current.settings
      );
      latestStateRef.current = remote;
      setState(remote);
      setSyncAudit(audit);
      showToast(`Pulled latest data from Google Sheets (${remote.transactions.length} transactions, ${remote.loans.length} loans)`);
    } catch (err) {
      handleWorkspaceApiError(err);
      showToast(err instanceof Error ? err.message : 'Sheet pull failed', 'err');
    } finally {
      setSheetBusy(false);
    }
  };

  const handleSyncPush = async () => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
    if (!token || !targetSheetId) {
      if (!token) setGoogleTokenReady(false);
      showToast('Connect Google Sheets and link a Spreadsheet ID first.', 'err');
      return;
    }
    setSheetBusy(true);
    try {
      await syncLedgerToGoogleSheet(token, targetSheetId, latestStateRef.current);
      const { audit } = await auditGoogleSheetSync(token, targetSheetId, latestStateRef.current);
      setSyncAudit(audit);
      showToast('Pushed workspace changes to Google Sheets');
    } catch (err) {
      handleWorkspaceApiError(err);
      showToast(err instanceof Error ? err.message : 'Sheet push failed', 'err');
    } finally {
      setSheetBusy(false);
    }
  };

  const handleAuditSync = async (): Promise<SyncAuditReport | null> => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
    if (!token || !targetSheetId) {
      if (!token) setGoogleTokenReady(false);
      showToast('Connect Google Sheets and link a Spreadsheet ID first.', 'err');
      return null;
    }
    setSheetBusy(true);
    try {
      const { audit } = await auditGoogleSheetSync(token, targetSheetId, latestStateRef.current);
      setSyncAudit(audit);
      showToast(
        audit.inSync
          ? 'All tabs verified in sync with Google Sheets'
          : `Sync check found ${audit.totalIssues} discrepancy/non-synced item(s)`
      );
      return audit;
    } catch (err) {
      handleWorkspaceApiError(err);
      showToast(err instanceof Error ? err.message : 'Sync audit failed', 'err');
      return null;
    } finally {
      setSheetBusy(false);
    }
  };

  const handleReconcileSyncAll = async (): Promise<void> => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
    if (!token || !targetSheetId) {
      if (!token) setGoogleTokenReady(false);
      showToast('Connect Google Sheets and link a Spreadsheet ID first.', 'err');
      return;
    }
    setSheetBusy(true);
    try {
      const result = await reconcileGoogleSheetSync(token, targetSheetId, latestStateRef.current);
      await clearOfflineMutationQueue();
      setOfflineQueueCount(0);
      latestStateRef.current = result.state;
      setState(result.state);
      setSyncAudit(result.audit);
      void saveCachedLedgerState(result.state, targetSheetId);
      showToast(
        `Synced all data cleanly (pulled ${result.pulledMissing} from Sheet, pushed ${result.pushedMissing} from app)`
      );
    } catch (err) {
      handleWorkspaceApiError(err);
      showToast(err instanceof Error ? err.message : 'Full sync reconciliation failed', 'err');
    } finally {
      setSheetBusy(false);
    }
  };

  const handleCreateSheet = async () => {
    if (sheetBusy) return;
    const token = getWorkspaceAccessToken();
    if (!token) {
      setGoogleTokenReady(false);
      showToast('Sign in with Google first.', 'err');
      return;
    }
    setSheetBusy(true);
    try {
      const newId = await createHouseholdSpreadsheet(token, 'Ledger Household Finance');
      const ownerEmailToUse = (latestStateRef.current.settings.ownerEmail || userEmail || '').trim().toLowerCase();
      const nextState: LedgerState = {
        ...latestStateRef.current,
        settings: {
          ...latestStateRef.current.settings,
          spreadsheetId: newId,
          ownerEmail: ownerEmailToUse,
          ownerProfile: {
            ...latestStateRef.current.settings.ownerProfile,
            email: latestStateRef.current.settings.ownerProfile.email || ownerEmailToUse,
          },
        },
      };
      latestStateRef.current = nextState;
      setState(nextState);
      localStorage.setItem('ledger-spreadsheet-id-v1', newId);
      await syncLedgerToGoogleSheet(token, newId, nextState);
      setSyncAudit(null);
      void refreshAvailableSheets(token);
      showToast(`Created Google Sheet (${newId.slice(0, 8)}...) and connected`);
    } catch (err) {
      handleWorkspaceApiError(err);
      showToast(err instanceof Error ? err.message : 'Could not create spreadsheet', 'err');
    } finally {
      setSheetBusy(false);
    }
  };

  const handleLinkAndPullSheet = async (rawSheetId: string): Promise<void> => {
    const cleanId = extractSpreadsheetId(rawSheetId);
    if (!cleanId) {
      const msg = 'Enter a valid Google Spreadsheet ID or URL.';
      showToast(`Error: ${msg}`, 'err');
      throw new Error(msg);
    }
    const token = getWorkspaceAccessToken();
    if (!token) {
      setGoogleTokenReady(false);
      const msg = 'Sign in with Google Sheets first before linking a Spreadsheet ID.';
      showToast(`Error: ${msg}`, 'err');
      throw new Error(msg);
    }
    setSheetBusy(true);
    try {
      const { state: remote, audit } = await loadLedgerFromGoogleSheetWithAudit(token, cleanId, {
        ...latestStateRef.current.settings,
        spreadsheetId: cleanId,
        ownerEmail: latestStateRef.current.settings.ownerEmail || userEmail.trim().toLowerCase(),
      });
      const nextState: LedgerState = {
        ...remote,
        settings: {
          ...remote.settings,
          spreadsheetId: cleanId,
          ownerEmail: remote.settings.ownerEmail || userEmail.trim().toLowerCase(),
        },
      };
      latestStateRef.current = nextState;
      setState(nextState);
      setSyncAudit(audit);
      setSheetConnectError('');
      localStorage.setItem('ledger-spreadsheet-id-v1', cleanId);
      showToast(`Linked and synced Google Sheet (${remote.transactions.length} transactions, ${remote.loans.length} loans)`);
    } catch (err) {
      handleWorkspaceApiError(err);
      const msg = err instanceof Error ? err.message : 'Could not open linked Google Sheet';
      setSheetConnectError(msg);
      showToast(`Error: ${msg}`, 'err');
      throw err instanceof Error ? err : new Error(msg);
    } finally {
      setSheetBusy(false);
    }
  };

  const handleBackupDrive = async () => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      setGoogleTokenReady(false);
      showToast('Sign in with Google first.', 'err');
      return;
    }
    setSheetBusy(true);
    try {
      const file = await uploadBackupToGoogleDrive(token, latestStateRef.current);
      showToast(`Saved "${file.name}" to Google Drive`);
    } catch (err) {
      handleWorkspaceApiError(err);
      showToast(err instanceof Error ? err.message : 'Drive backup failed', 'err');
    } finally {
      setSheetBusy(false);
    }
  };

  const applyMfDelta = (
    mf: MFItem,
    deltaInvested: number,
    deltaUnits: number,
    navOverride?: number
  ): MFItem => {
    const prevUnits = Math.max(0, Number(mf.units) || 0);
    const prevInvested = Math.max(0, Number(mf.invested) || 0);
    const knownLive =
      navOverride && navOverride > 0
        ? navOverride
        : mf.livePrice > 0
          ? mf.livePrice
          : mf.avgCost > 0
            ? mf.avgCost
            : 0;
    const baseUnits =
      prevUnits > 0 ? prevUnits : prevInvested > 0 && knownLive > 0 ? prevInvested / knownLive : 0;
    const effectiveDeltaUnits =
      deltaUnits !== 0
        ? deltaUnits
        : deltaInvested !== 0 && knownLive > 0
          ? deltaInvested / knownLive
          : 0;
    const nextUnits = Math.max(0, baseUnits + effectiveDeltaUnits);
    const nextInvested = Math.max(0, prevInvested + deltaInvested);
    const nextAvg = nextUnits > 0 ? nextInvested / nextUnits : mf.avgCost || navOverride || 0;
    const live = mf.livePrice > 0 ? mf.livePrice : navOverride && navOverride > 0 ? navOverride : nextAvg;
    const nextMv = nextUnits > 0 && live > 0 ? nextUnits * live : nextInvested;
    const pnl = nextMv - nextInvested;
    return {
      ...mf,
      units: nextUnits,
      invested: nextInvested,
      avgCost: nextAvg,
      livePrice: mf.livePrice > 0 ? mf.livePrice : live,
      marketValue: nextMv,
      pnl,
      pnlPct: nextInvested > 0 ? (pnl / nextInvested) * 100 : 0,
      valuationDate: mf.valuationMode === 'actual' ? todayISO() : mf.valuationDate,
      updatedAt: todayISO(),
    };
  };

  const saveTransactionCore = async (
    tx: Transaction,
    autoReminder?: Reminder,
    budgetOption?: TransactionBudgetOption
  ): Promise<Transaction[]> => {
    const dupMatches = findDuplicateTransactions(
      {
        date: tx.date,
        type: tx.type,
        category: tx.category,
        subcategory: tx.subcategory,
        amount: tx.amount,
        loanId: tx.loanId,
        mfId: tx.mfId,
        chitId: tx.chitId,
        bondId: tx.bondId,
        paymentMethod: tx.paymentMethod,
      },
      latestStateRef.current.transactions,
      { excludeId: tx.id, dateWindowDays: 0 }
    );
    await commitState((prev) => {
      const catSync = mergeCustomCategoryIntoSettings(prev.settings, tx.type, tx.category, prev.transactions);
      const savedTx: Transaction =
        catSync.resolvedCategory && catSync.resolvedCategory !== tx.category
          ? { ...tx, category: catSync.resolvedCategory }
          : tx;
      let nextMf = prev.mfPortfolio;
      if (savedTx.mfId && savedTx.approvalStatus === 'approved') {
        const isSwp = String(savedTx.category || '').trim().toLowerCase() === 'mutual fund swp';
        const sign = isSwp ? -1 : 1;
        nextMf = prev.mfPortfolio.map((m) => {
          if (m.id !== savedTx.mfId) return m;
          const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
          const units = nav > 0 ? (Number(savedTx.amount) || 0) / nav : 0;
          return applyMfDelta(m, sign * (Number(savedTx.amount) || 0), sign * units, nav);
        });
      }
      const nextTxs = [savedTx, ...prev.transactions];
      const baseSettings = catSync.changed ? catSync.nextSettings : prev.settings;
      const syncedBudget =
        budgetOption && budgetOption.includeInBudget && budgetOption.monthlyLimit > 0
          ? applyBudgetLimitToState(
              { budgets: prev.budgets, settings: baseSettings },
              budgetOption.paidBy,
              budgetOption.category || savedTx.category,
              budgetOption.monthlyLimit,
              nextTxs
            )
          : { budgets: prev.budgets, settings: baseSettings };
      return {
        ...prev,
        budgets: syncedBudget.budgets,
        settings: syncedBudget.settings,
        transactions: nextTxs,
        reminders: autoReminder ? [autoReminder, ...prev.reminders] : prev.reminders,
        mfPortfolio: nextMf,
      };
    });
    if (dupMatches.length > 0) {
      showToast(
        `Saved — possible duplicate detected (${describeTransactionMatch(dupMatches[0])})`,
        'warn'
      );
    }
    return dupMatches;
  };

  const addTransaction = async (
    tx: Transaction,
    autoReminder?: Reminder,
    budgetOption?: TransactionBudgetOption
  ): Promise<void> => {
    await saveTransactionCore(tx, autoReminder, budgetOption);
  };

  const addDetectedTransactions = async (incoming: Transaction[]) => {
    if (!incoming.length) return;
    let addedCount = 0;
    let dupCount = 0;
    await commitState((prev) => {
      const seenFp = collectExistingAutoFingerprints(prev.transactions);
      let nextSettings = prev.settings;
      const toInsert: Transaction[] = [];
      for (const rawTx of incoming) {
        const tag = extractAutoDetectTag(rawTx);
        if (tag.fingerprint && seenFp.has(tag.fingerprint)) continue;
        if (tag.fingerprint) seenFp.add(tag.fingerprint);
        if (
          findDuplicateTransactions(
            {
              date: rawTx.date,
              type: rawTx.type,
              category: rawTx.category,
              subcategory: rawTx.subcategory,
              amount: rawTx.amount,
              paymentMethod: rawTx.paymentMethod,
            },
            prev.transactions,
            { excludeId: rawTx.id, dateWindowDays: 1, looseCategoryMatch: true }
          ).length > 0
        ) {
          dupCount += 1;
        }
        const catSync = mergeCustomCategoryIntoSettings(
          nextSettings,
          rawTx.type,
          rawTx.category,
          prev.transactions
        );
        if (catSync.changed) nextSettings = catSync.nextSettings;
        toInsert.push({
          ...rawTx,
          category: catSync.resolvedCategory || rawTx.category,
          approvalStatus: 'pending',
          pendingAction: rawTx.pendingAction || 'auto_detected_message',
        });
      }
      addedCount = toInsert.length;
      if (addedCount === 0) return prev;
      return {
        ...prev,
        settings: nextSettings,
        transactions: [...toInsert, ...prev.transactions],
      };
    });
    if (addedCount > 0) {
      if (dupCount > 0) {
        showToast(
          `Queued ${addedCount} auto-detected entr${addedCount === 1 ? 'y' : 'ies'} (${dupCount} possible duplicate${dupCount === 1 ? '' : 's'} flagged) for ${ownerDisplayName(state.settings)} review`,
          'warn'
        );
      } else {
        showToast(
          `Queued ${addedCount} auto-detected entr${addedCount === 1 ? 'y' : 'ies'} for ${ownerDisplayName(state.settings)} confirmation`
        );
      }
    } else {
      showToast('All selected alerts are already in the ledger');
    }
  };

  const deleteTransaction = async (tx: Transaction) => {
    if (userRole !== 'owner') {
      await queueApprovalRequest('delete_transaction', tx.id, {
        txId: tx.id,
        name: `${tx.category} (${formatINR(tx.amount)} · ${tx.date})`,
      });
      return;
    }
    const archive: DeletedRecord = {
      id: uid(),
      entityType: 'Transaction',
      deletedAt: todayISO(),
      deletedBy: userEmail || state.settings.ownerEmail,
      recordSnapshot: JSON.stringify(tx),
    };
    await commitState((prev) => {
      let nextMf = prev.mfPortfolio;
      if (tx.mfId && tx.approvalStatus === 'approved') {
        const isSwp = String(tx.category || '').trim().toLowerCase() === 'mutual fund swp';
        const sign = isSwp ? -1 : 1;
        nextMf = prev.mfPortfolio.map((m) => {
          if (m.id !== tx.mfId) return m;
          const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
          const units = nav > 0 ? (Number(tx.amount) || 0) / nav : 0;
          return applyMfDelta(m, -sign * (Number(tx.amount) || 0), -sign * units, nav);
        });
      }
      return {
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== tx.id),
        mfPortfolio: nextMf,
        deletedRecords: [archive, ...prev.deletedRecords],
      };
    });
    showToast('Transaction moved to Deleted Records', 'ok', {
      label: 'Undo',
      onAction: () => {
        void restoreDeletedRecord(archive);
      },
    });
  };

  const updateTransaction = async (updatedTx: Transaction) => {
    await commitState((prev) => {
      const prevTx = prev.transactions.find((t) => t.id === updatedTx.id);
      if (!prevTx) return prev;
      const catSync = mergeCustomCategoryIntoSettings(
        prev.settings,
        updatedTx.type,
        updatedTx.category,
        prev.transactions
      );
      const nextTx: Transaction = {
        ...prevTx,
        ...updatedTx,
        category: catSync.resolvedCategory || updatedTx.category,
        version: (Number(prevTx.version) || 1) + 1,
        updatedAt: new Date().toISOString(),
      };
      let nextMf = prev.mfPortfolio;
      if (prevTx.mfId && prevTx.approvalStatus === 'approved') {
        const wasSwp = String(prevTx.category || '').trim().toLowerCase() === 'mutual fund swp';
        const wasSign = wasSwp ? -1 : 1;
        nextMf = nextMf.map((m) => {
          if (m.id !== prevTx.mfId) return m;
          const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
          const units = nav > 0 ? (Number(prevTx.amount) || 0) / nav : 0;
          return applyMfDelta(m, -wasSign * (Number(prevTx.amount) || 0), -wasSign * units, nav);
        });
      }
      if (nextTx.mfId && nextTx.approvalStatus === 'approved') {
        const isSwp = String(nextTx.category || '').trim().toLowerCase() === 'mutual fund swp';
        const sign = isSwp ? -1 : 1;
        nextMf = nextMf.map((m) => {
          if (m.id !== nextTx.mfId) return m;
          const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
          const units = nav > 0 ? (Number(nextTx.amount) || 0) / nav : 0;
          return applyMfDelta(m, sign * (Number(nextTx.amount) || 0), sign * units, nav);
        });
      }
      return {
        ...prev,
        settings: catSync.changed ? catSync.nextSettings : prev.settings,
        transactions: prev.transactions.map((t) => (t.id === updatedTx.id ? nextTx : t)),
        mfPortfolio: nextMf,
      };
    });
    showToast('Transaction updated');
  };

  const bulkDeleteTransactions = async (txs: Transaction[]) => {
    if (txs.length === 0) return;
    if (userRole !== 'owner') {
      for (const tx of txs) {
        await queueApprovalRequest('delete_transaction', tx.id, {
          txId: tx.id,
          name: `${tx.category} (${formatINR(tx.amount)} · ${tx.date})`,
        });
      }
      return;
    }
    const idSet = new Set(txs.map((t) => t.id));
    const archives: DeletedRecord[] = txs.map((tx) => ({
      id: uid(),
      entityType: 'Transaction',
      deletedAt: todayISO(),
      deletedBy: userEmail || state.settings.ownerEmail,
      recordSnapshot: JSON.stringify(tx),
    }));
    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => !idSet.has(t.id)),
      deletedRecords: [...archives, ...prev.deletedRecords],
    }));
    showToast(`Moved ${txs.length} transactions to Deleted Records`);
  };

  const bulkApproveTransactions = async (txIds: string[], approved: boolean) => {
    if (txIds.length === 0) return;
    const idSet = new Set(txIds);
    await commitState((prev) => {
      let nextSettings = prev.settings;
      let nextMf = prev.mfPortfolio;
      const nextTransactions = prev.transactions.map((t) => {
        if (!idSet.has(t.id)) return t;
        const catSync = approved
          ? mergeCustomCategoryIntoSettings(nextSettings, t.type, t.category, prev.transactions)
          : null;
        if (catSync?.changed) nextSettings = catSync.nextSettings;
        if (approved && t.mfId && t.approvalStatus !== 'approved') {
          const isSwp = String(t.category || '').trim().toLowerCase() === 'mutual fund swp';
          const sign = isSwp ? -1 : 1;
          nextMf = nextMf.map((m) => {
            if (m.id !== t.mfId) return m;
            const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
            const units = nav > 0 ? (Number(t.amount) || 0) / nav : 0;
            return applyMfDelta(m, sign * (Number(t.amount) || 0), sign * units, nav);
          });
        }
        return {
          ...t,
          ...(catSync?.resolvedCategory ? { category: catSync.resolvedCategory } : {}),
          approvalStatus: (approved ? 'approved' : 'rejected') as Transaction['approvalStatus'],
          reviewedBy: userEmail || prev.settings.ownerEmail,
          reviewedAt: new Date().toISOString(),
        };
      });
      return {
        ...prev,
        settings: nextSettings,
        transactions: nextTransactions,
        mfPortfolio: nextMf,
      };
    });
    showToast(`${approved ? 'Approved' : 'Rejected'} ${txIds.length} transactions`);
  };

  const bulkUpdateCategoryTransactions = async (txIds: string[], category: string) => {
    const clean = category.trim();
    if (txIds.length === 0 || !clean) return;
    const idSet = new Set(txIds);
    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        idSet.has(t.id)
          ? {
              ...t,
              category: clean,
              version: (Number(t.version) || 1) + 1,
              updatedAt: new Date().toISOString(),
            }
          : t
      ),
    }));
    showToast(`Updated category to "${clean}" for ${txIds.length} entries`);
  };

  const approveTransaction = (txId: string, approved: boolean) =>
    commitState((prev) => {
      const target = prev.transactions.find((t) => t.id === txId);
      const catSync =
        approved && target
          ? mergeCustomCategoryIntoSettings(prev.settings, target.type, target.category, prev.transactions)
          : null;
      let nextMf = prev.mfPortfolio;
      if (approved && target && target.mfId && target.approvalStatus !== 'approved') {
        const isSwp = String(target.category || '').trim().toLowerCase() === 'mutual fund swp';
        const sign = isSwp ? -1 : 1;
        nextMf = prev.mfPortfolio.map((m) => {
          if (m.id !== target.mfId) return m;
          const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
          const units = nav > 0 ? (Number(target.amount) || 0) / nav : 0;
          return applyMfDelta(m, sign * (Number(target.amount) || 0), sign * units, nav);
        });
      }
      return {
        ...prev,
        settings: catSync?.changed ? catSync.nextSettings : prev.settings,
        transactions: prev.transactions.map((t) =>
          t.id === txId
            ? {
                ...t,
                approvalStatus: approved ? 'approved' : 'rejected',
                reviewedBy: userEmail || prev.settings.ownerEmail,
                reviewedAt: new Date().toISOString(),
              }
            : t
        ),
        mfPortfolio: nextMf,
      };
    });

  const updateAndApproveTx = async (txId: string, patch: Partial<Transaction>) => {
    const existingTarget = latestStateRef.current.transactions.find((t) => t.id === txId);
    const previewTx = existingTarget ? { ...existingTarget, ...patch } : null;
    const dupMatches = previewTx
      ? findDuplicateTransactions(
          {
            date: previewTx.date,
            type: previewTx.type,
            category: previewTx.category,
            subcategory: previewTx.subcategory,
            amount: previewTx.amount,
            loanId: previewTx.loanId,
            mfId: previewTx.mfId,
            chitId: previewTx.chitId,
            bondId: previewTx.bondId,
            paymentMethod: previewTx.paymentMethod,
          },
          latestStateRef.current.transactions,
          { excludeId: txId, dateWindowDays: 1, looseCategoryMatch: true }
        )
      : [];
    await commitState((prev) => {
      const target = prev.transactions.find((t) => t.id === txId);
      const nextTx = target ? { ...target, ...patch } : null;
      const catSync = nextTx
        ? mergeCustomCategoryIntoSettings(prev.settings, nextTx.type, nextTx.category, prev.transactions)
        : null;
      let nextMf = prev.mfPortfolio;
      if (nextTx && nextTx.mfId && target?.approvalStatus !== 'approved') {
        const isSwp = String(nextTx.category || '').trim().toLowerCase() === 'mutual fund swp';
        const sign = isSwp ? -1 : 1;
        nextMf = prev.mfPortfolio.map((m) => {
          if (m.id !== nextTx.mfId) return m;
          const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
          const units = nav > 0 ? (Number(nextTx.amount) || 0) / nav : 0;
          return applyMfDelta(m, sign * (Number(nextTx.amount) || 0), sign * units, nav);
        });
      }
      return {
        ...prev,
        settings: catSync?.changed ? catSync.nextSettings : prev.settings,
        transactions: prev.transactions.map((t) =>
          t.id === txId
            ? {
                ...t,
                ...patch,
                ...(catSync?.resolvedCategory ? { category: catSync.resolvedCategory } : {}),
                approvalStatus: 'approved',
                reviewedBy: userEmail || prev.settings.ownerEmail,
                reviewedAt: new Date().toISOString(),
              }
            : t
        ),
        mfPortfolio: nextMf,
      };
    });
    if (dupMatches.length > 0) {
      showToast(
        `Approved — possible duplicate in ledger (${describeTransactionMatch(dupMatches[0])})`,
        'warn'
      );
    } else {
      showToast('Family transaction approved');
    }
  };

  const queueApprovalRequest = async (action: string, targetId: string, payload: unknown) => {
    const reqItem: PendingApproval = {
      id: uid(),
      target_id: targetId,
      payload: JSON.stringify({ action, ...(typeof payload === 'object' && payload !== null ? payload : {}) }),
      submitted_by: effectiveUserEmail || 'family',
      submitted_at: todayISO(),
      status: 'pending',
    };
    await commitState((prev) => ({
      ...prev,
      pendingApprovals: [reqItem, ...prev.pendingApprovals],
    }));
    showToast(`Submitted request for ${ownerDisplayName(state.settings)} approval`);
  };

  const resolvePendingApproval = async (item: PendingApproval, approve: boolean) => {
    if (userRole !== 'owner') {
      const msg = `Only ${ownerDisplayName(state.settings)} can approve or reject requests.`;
      showToast(msg, 'err');
      throw new Error(msg);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(item.payload) as Record<string, unknown>;
    } catch {
      // ignore invalid JSON
    }
    const action = String(parsed.action || '');

    await commitState((prev) => {
      let nextTransactions = prev.transactions;
      let nextLoans = prev.loans;
      let nextReminders = prev.reminders;
      let nextBudgets = prev.budgets;
      let nextMilkUsers = prev.milkUsers;
      let nextHatching = prev.hatchingTracker;
      let nextPortfolio = prev.portfolio;
      let nextMf = prev.mfPortfolio;
      let nextEtf = prev.etfPortfolio;
      let nextChit = prev.chitFunds || [];
      let nextBonds = prev.bonds || [];
      let nextDeleted = prev.deletedRecords;
      let nextSettings = prev.settings;

      if (approve) {
        if (action === 'add_loan') {
          nextLoans = [...prev.loans, parsed as unknown as Loan];
          const synced = reconcileTenureBudgetCategories(
            { ...prev, loans: nextLoans, transactions: nextTransactions, settings: nextSettings, budgets: nextBudgets },
            ['Loan EMI']
          );
          nextBudgets = synced.budgets;
          nextSettings = synced.settings;
        } else if (action === 'update_loan') {
          const upd = parsed as unknown as Loan;
          nextLoans = prev.loans.map((l) => (l.id === upd.id ? upd : l));
          const synced = reconcileTenureBudgetCategories(
            { ...prev, loans: nextLoans, transactions: nextTransactions, settings: nextSettings, budgets: nextBudgets },
            ['Loan EMI']
          );
          nextBudgets = synced.budgets;
          nextSettings = synced.settings;
        } else if (action === 'foreclose_loan') {
          const id = String(parsed.loanId || item.target_id);
          nextLoans = prev.loans.map((l) =>
            l.id === id
              ? {
                  ...l,
                  loanStatus: 'Foreclosed',
                  foreclosureAmount: Number(parsed.foreclosureAmount) || 0,
                  foreclosureDate: String(parsed.foreclosureDate || todayISO()),
                }
              : l
          );
          const synced = reconcileTenureBudgetCategories(
            { ...prev, loans: nextLoans, transactions: nextTransactions, settings: nextSettings, budgets: nextBudgets },
            ['Loan EMI']
          );
          nextBudgets = synced.budgets;
          nextSettings = synced.settings;
        } else if (action === 'edit_transaction') {
          const id = String(parsed.txId || item.target_id);
          const patch = (parsed.patch && typeof parsed.patch === 'object' ? parsed.patch : {}) as Partial<Transaction>;
          nextTransactions = prev.transactions.map((t) =>
            t.id === id
              ? {
                  ...t,
                  ...patch,
                  approvalStatus: 'approved',
                  reviewedBy: userEmail || prev.settings.ownerEmail,
                  reviewedAt: new Date().toISOString(),
                  version: (Number(t.version) || 1) + 1,
                  updatedAt: new Date().toISOString(),
                }
              : t
          );
        } else if (action === 'delete_transaction') {
          const id = String(parsed.txId || item.target_id);
          const target = prev.transactions.find((t) => t.id === id);
          if (target) {
            if (target.mfId && target.approvalStatus === 'approved') {
              const isSwp = String(target.category || '').trim().toLowerCase() === 'mutual fund swp';
              const sign = isSwp ? -1 : 1;
              nextMf = nextMf.map((m) => {
                if (m.id !== target.mfId) return m;
                const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
                const units = nav > 0 ? (Number(target.amount) || 0) / nav : 0;
                return applyMfDelta(m, -sign * (Number(target.amount) || 0), -sign * units, nav);
              });
            }
            nextDeleted = [
              {
                id: uid(),
                entityType: 'Transaction',
                deletedAt: todayISO(),
                deletedBy: `${item.submitted_by} (approved by ${userEmail || prev.settings.ownerEmail})`,
                recordSnapshot: JSON.stringify(target),
              },
              ...nextDeleted,
            ];
            nextTransactions = prev.transactions.filter((t) => t.id !== id);
          }
        } else if (action === 'delete_loan') {
          const id = String(parsed.loanId || item.target_id);
          const target = prev.loans.find((l) => l.id === id);
          if (target) {
            nextDeleted = [
              {
                id: uid(),
                entityType: 'Loan',
                deletedAt: todayISO(),
                deletedBy: `${item.submitted_by} (approved by ${userEmail || prev.settings.ownerEmail})`,
                recordSnapshot: JSON.stringify(target),
              },
              ...nextDeleted,
            ];
          }
          nextLoans = prev.loans.filter((l) => l.id !== id);
          const synced = reconcileTenureBudgetCategories(
            { ...prev, loans: nextLoans, transactions: nextTransactions, settings: nextSettings, budgets: nextBudgets },
            ['Loan EMI']
          );
          nextBudgets = synced.budgets;
          nextSettings = synced.settings;
        } else if (action === 'delete_budget') {
          const scope = String(parsed.scope || 'home');
          const cat = String(parsed.category || '');
          const memberName = String(parsed.memberName || '').trim();
          if (cat) {
            if (scope === 'member' && memberName) {
              const prevMembers = { ...(nextSettings.memberBudgets || {}) };
              const prevMap = { ...(prevMembers[memberName] || {}) };
              delete prevMap[cat];
              if (Object.keys(prevMap).length === 0) {
                delete prevMembers[memberName];
              } else {
                prevMembers[memberName] = prevMap;
              }
              nextSettings = { ...nextSettings, memberBudgets: prevMembers };
            } else if (scope === 'family') {
              const nextFamily = { ...(nextSettings.familyBudgets || {}) };
              delete nextFamily[cat];
              nextSettings = { ...nextSettings, familyBudgets: nextFamily };
            } else {
              const copy = { ...nextBudgets };
              delete copy[cat];
              nextBudgets = copy;
            }
          }
        } else if (action === 'delete_reminder') {
          const id = String(parsed.reminderId || item.target_id);
          const target = prev.reminders.find((r) => r.id === id);
          if (target) {
            nextDeleted = [
              {
                id: uid(),
                entityType: 'Reminder',
                deletedAt: todayISO(),
                deletedBy: `${item.submitted_by} (approved by ${userEmail || prev.settings.ownerEmail})`,
                recordSnapshot: JSON.stringify(target),
              },
              ...nextDeleted,
            ];
          }
          nextReminders = prev.reminders.filter((r) => r.id !== id);
        } else if (action === 'delete_insurance') {
          const id = String(parsed.policyId || item.target_id);
          nextSettings = {
            ...nextSettings,
            insurancePolicies: nextSettings.insurancePolicies.filter((p) => p.id !== id),
          };
        } else if (action === 'delete_transport') {
          const id = String(parsed.bookingId || item.target_id);
          nextSettings = {
            ...nextSettings,
            transportBookings: nextSettings.transportBookings.filter((b) => b.id !== id),
          };
        } else if (action === 'delete_milk_user') {
          const id = String(parsed.milkUserId || item.target_id);
          nextMilkUsers = prev.milkUsers.filter((m) => m.id !== id);
        } else if (action === 'delete_hatching') {
          const id = String(parsed.hatchingId || item.target_id);
          nextHatching = prev.hatchingTracker.filter((h) => h.id !== id);
        } else if (action === 'delete_grocery') {
          const month = String(parsed.month || '');
          const id = String(parsed.itemId || item.target_id);
          const lists = { ...(nextSettings.groceryLists || {}) };
          if (month && Array.isArray(lists[month])) {
            lists[month] = lists[month].filter((g) => g.id !== id);
            nextSettings = { ...nextSettings, groceryLists: lists };
          }
        } else if (action === 'delete_daily_task') {
          const id = String(parsed.taskId || item.target_id);
          nextSettings = {
            ...nextSettings,
            dailyTasks: (nextSettings.dailyTasks || []).filter((t) => t.id !== id),
          };
        } else {
          // Legacy PendingApproval payloads written without `action`
          const entityType = String(parsed.entityType || '').toLowerCase();
          const pendingAct = String(parsed.pendingAction || '').toLowerCase();
          if (entityType === 'loan') {
            const loanId = String(parsed.id || item.target_id);
            if (pendingAct === 'delete') {
              nextLoans = prev.loans.filter((l) => l.id !== loanId);
            } else if (pendingAct === 'foreclosure') {
              nextLoans = prev.loans.map((l) =>
                l.id === loanId
                  ? {
                      ...l,
                      loanStatus: 'Foreclosed',
                      foreclosureAmount: Number(parsed.foreclosureAmount) || l.foreclosureAmount || 0,
                      foreclosureDate: String(parsed.foreclosureDate || todayISO()),
                    }
                  : l
              );
            } else {
              const incomingLoan = {
                ...(parsed as unknown as Loan),
                id: loanId || uid(),
                visibility: ((parsed.visibility === 'Only me' ? 'Only me' : 'Household') as Loan['visibility']),
              };
              const exists = prev.loans.some((l) => l.id === incomingLoan.id);
              nextLoans = exists
                ? prev.loans.map((l) => (l.id === incomingLoan.id ? { ...l, ...incomingLoan } : l))
                : [...prev.loans, incomingLoan];
            }
          } else if (entityType === 'investment') {
            const invType = String(parsed.investmentType || '').toUpperCase();
            const invId = String(parsed.id || item.target_id);
            if (invType === 'ETF') {
              nextEtf =
                pendingAct === 'delete'
                  ? prev.etfPortfolio.filter((x) => x.id !== invId)
                  : [parsed as unknown as ETFItem, ...prev.etfPortfolio.filter((x) => x.id !== invId)];
            } else {
              nextMf =
                pendingAct === 'delete'
                  ? prev.mfPortfolio.filter((x) => x.id !== invId)
                  : [parsed as unknown as MFItem, ...prev.mfPortfolio.filter((x) => x.id !== invId)];
            }
          } else if (entityType === 'insurance') {
            const insId = String(parsed.id || item.target_id);
            if (pendingAct === 'delete') {
              nextSettings = {
                ...nextSettings,
                insurancePolicies: nextSettings.insurancePolicies.filter((p) => p.id !== insId),
              };
            }
          } else if (parsed.category || parsed.amount !== undefined) {
            const txId = String(parsed.id || item.target_id || uid());
            const approvedTx: Transaction = {
              id: txId,
              date: String(parsed.date || todayISO()).slice(0, 10),
              type: (parsed.type || 'Expense') as Transaction['type'],
              category: String(parsed.category || 'Miscellaneous'),
              subcategory: String(parsed.subcategory || ''),
              paymentMethod: String(parsed.paymentMethod || 'Cash'),
              amount: Number(parsed.amount) || 0,
              notes: String(parsed.notes || ''),
              addedBy: String(parsed.addedBy || item.submitted_by || ''),
              timestamp: String(parsed.timestamp || item.submitted_at || new Date().toISOString()),
              approvalStatus: 'approved',
              reviewedBy: userEmail || prev.settings.ownerEmail,
              reviewedAt: new Date().toISOString(),
              visibility: (parsed.visibility === 'Only me' ? 'Only me' : 'Household') as Transaction['visibility'],
              loanId: String(parsed.loanId || ''),
              mfId: String(parsed.mfId || ''),
              mfInstallmentDate: String(parsed.mfInstallmentDate || ''),
              chitId: String(parsed.chitId || ''),
              chitInstallmentDate: String(parsed.chitInstallmentDate || ''),
              bondId: String(parsed.bondId || ''),
              bondPayoutDate: String(parsed.bondPayoutDate || ''),
              status: 'active',
              version: Number(parsed.version) || 1,
              updatedAt: new Date().toISOString(),
            };
            const exists = prev.transactions.some((t) => t.id === txId);
            if (!exists && approvedTx.mfId) {
              const isSwp = String(approvedTx.category || '').trim().toLowerCase() === 'mutual fund swp';
              const sign = isSwp ? -1 : 1;
              nextMf = nextMf.map((m) => {
                if (m.id !== approvedTx.mfId) return m;
                const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
                const units = nav > 0 ? (Number(approvedTx.amount) || 0) / nav : 0;
                return applyMfDelta(m, sign * (Number(approvedTx.amount) || 0), sign * units, nav);
              });
            }
            nextTransactions = exists
              ? prev.transactions.map((t) => (t.id === txId ? approvedTx : t))
              : [approvedTx, ...prev.transactions];
          }
        }
      }
      return {
        ...prev,
        transactions: nextTransactions,
        loans: nextLoans,
        reminders: nextReminders,
        budgets: nextBudgets,
        milkUsers: nextMilkUsers,
        hatchingTracker: nextHatching,
        portfolio: nextPortfolio,
        mfPortfolio: nextMf,
        etfPortfolio: nextEtf,
        chitFunds: nextChit,
        bonds: nextBonds,
        deletedRecords: nextDeleted,
        settings: nextSettings,
        pendingApprovals: prev.pendingApprovals.map((p) =>
          p.id === item.id
            ? {
                ...p,
                status: approve ? 'approved' : 'rejected',
                reviewed_by: userEmail || prev.settings.ownerEmail,
                reviewed_at: new Date().toISOString(),
              }
            : p
        ),
      };
    });
    showToast(approve ? 'Approved and applied family request' : 'Rejected family request');
  };

  const recordLoanPayment = async (loan: Loan, paymentOrAmount: number | LoanPaymentDetails) => {
    const details: LoanPaymentDetails =
      typeof paymentOrAmount === 'number'
        ? {
            amount: paymentOrAmount,
            date: todayISO(),
            category: loan.loanMode === 'Renewable - interest only' ? 'Loan Interest' : 'Loan EMI',
            paymentMethod: state.settings.banks[0] || 'Cash',
            paidBy: userRole === 'owner' ? ownerDisplayName(state.settings) : effectiveUserEmail,
            fromWhom: 'Self / Primary Account',
            notes: 'Recorded from Loans / Assist',
          }
        : paymentOrAmount;

    const paymentDate = details.date || todayISO();
    const method = details.paymentMethod || state.settings.banks[0] || 'Cash';
    const category = details.category || 'Loan EMI';

    const dups = await saveTransactionCore({
      id: uid(),
      date: paymentDate,
      loanInstallmentDate: paymentDate,
      type: 'Loan Payment',
      category,
      subcategory: loan.name,
      paymentMethod: method,
      amount: details.amount,
      notes: formatPaymentMetaNote({
        paidBy: details.paidBy || effectiveUserEmail,
        fromWhom: details.fromWhom,
        paymentMethod: method,
        notes: details.notes,
      }),
      addedBy: effectiveUserEmail,
      timestamp: new Date().toISOString(),
      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
      visibility: loan.visibility || 'Household',
      loanId: loan.id,
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    });
    if (dups.length === 0) {
      showToast(
        userRole === 'owner'
          ? `Recorded ${category} (${formatINR(details.amount)}) on ${fmtDateHuman(paymentDate)} for ${loan.name}`
          : `Submitted ${category} (${formatINR(details.amount)}) for ${ownerDisplayName(state.settings)} approval`
      );
    }
  };

  const updateLoanTransaction = async (
    tx: Transaction,
    loan: Loan,
    details: LoanPaymentDetails
  ) => {
    const paymentDate = details.date || tx.date || todayISO();
    const method = details.paymentMethod || tx.paymentMethod || state.settings.banks[0] || 'Cash';
    const category = details.category || tx.category || 'Loan EMI';
    const patch: Partial<Transaction> = {
      date: paymentDate,
      loanInstallmentDate: paymentDate,
      category,
      subcategory: tx.subcategory || loan.name,
      paymentMethod: method,
      amount: details.amount,
      notes: formatPaymentMetaNote({
        paidBy: details.paidBy || effectiveUserEmail,
        fromWhom: details.fromWhom,
        paymentMethod: method,
        notes: details.notes,
      }),
      loanId: tx.loanId || loan.id,
    };

    if (userRole !== 'owner') {
      await queueApprovalRequest('edit_transaction', tx.id, {
        txId: tx.id,
        name: `${loan.name} · ${category} (${formatINR(details.amount)} · ${paymentDate})`,
        patch,
      });
      return;
    }

    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        t.id === tx.id
          ? {
              ...t,
              ...patch,
              version: (Number(t.version) || 1) + 1,
              updatedAt: new Date().toISOString(),
            }
          : t
      ),
    }));
    showToast(`Updated ${category} (${formatINR(details.amount)}) for ${loan.name}`);
  };

  const recordMFPayment = async (mf: MFItem, details: MFSipPaymentDetails) => {
    const paymentDate = details.date || todayISO();
    const method = details.paymentMethod || mf.paymentMethod || state.settings.banks[0] || 'UPI';
    const category = details.category || 'Mutual Fund SIP';
    const isSwp = category === 'Mutual Fund SWP';
    const sign = isSwp ? -1 : 1;
    const baseNote = formatPaymentMetaNote({
      paidBy: details.paidBy || mf.paidBy || effectiveUserEmail,
      fromWhom: details.fromWhom,
      paymentMethod: method,
      notes: details.notes,
    });
    const fullNote = `${baseNote}${baseNote ? ' ' : ''}[MF: ${mf.name}]`.trim();

    const nav = details.nav && details.nav > 0 ? details.nav : mf.livePrice > 0 ? mf.livePrice : mf.avgCost;
    const units =
      details.units && details.units > 0
        ? details.units
        : nav > 0
          ? details.amount / nav
          : 0;

    const newTx: Transaction = {
      id: uid(),
      date: paymentDate,
      mfInstallmentDate: paymentDate,
      type: 'Investment',
      category,
      subcategory: mf.name,
      paymentMethod: method,
      amount: details.amount,
      notes: fullNote,
      addedBy: effectiveUserEmail,
      timestamp: new Date().toISOString(),
      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
      visibility: mf.visibility || 'Household',
      mfId: mf.id,
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    };

    const dupMatches = findDuplicateTransactions(
      {
        date: paymentDate,
        type: 'Investment',
        category,
        subcategory: mf.name,
        amount: details.amount,
        mfId: mf.id,
        paymentMethod: method,
      },
      latestStateRef.current.transactions,
      { excludeId: newTx.id, dateWindowDays: 0 }
    );

    await commitState((prev) => ({
      ...prev,
      transactions: [newTx, ...prev.transactions],
      mfPortfolio:
        userRole === 'owner'
          ? prev.mfPortfolio.map((m) =>
              m.id === mf.id
                ? applyMfDelta(m, sign * details.amount, sign * units, nav)
                : m
            )
          : prev.mfPortfolio,
    }));

    if (dupMatches.length > 0) {
      showToast(
        `Saved — possible duplicate detected (${describeTransactionMatch(dupMatches[0])})`,
        'warn'
      );
    } else {
      showToast(
        userRole === 'owner'
          ? `Recorded ${category} (${formatINR(details.amount)}) on ${fmtDateHuman(paymentDate)} for ${mf.name}`
          : `Submitted ${category} (${formatINR(details.amount)}) for ${ownerDisplayName(state.settings)} approval`
      );
    }
  };

  const recordBulkMFPayments = async (entries: BulkMFPaymentEntry[]) => {
    if (entries.length === 0) return;
    const nowIso = new Date().toISOString();
    const newTxs: Transaction[] = [];
    const perMfDeltas = new Map<string, Array<{ deltaInvested: number; deltaUnits: number; nav: number }>>();
    const fundIds = new Set<string>();

    for (const { mf, details } of entries) {
      const paymentDate = details.date || todayISO();
      const method = details.paymentMethod || mf.paymentMethod || state.settings.banks[0] || 'UPI';
      const category = details.category || 'Mutual Fund SIP';
      const isSwp = category === 'Mutual Fund SWP';
      const sign = isSwp ? -1 : 1;
      const baseNote = formatPaymentMetaNote({
        paidBy: details.paidBy || mf.paidBy || effectiveUserEmail,
        fromWhom: details.fromWhom,
        paymentMethod: method,
        notes: details.notes,
      });
      const fullNote = `${baseNote}${baseNote ? ' ' : ''}[MF: ${mf.name}]`.trim();

      const nav = details.nav && details.nav > 0 ? details.nav : mf.livePrice > 0 ? mf.livePrice : mf.avgCost;
      const units =
        details.units && details.units > 0
          ? details.units
          : nav > 0
            ? details.amount / nav
            : 0;

      newTxs.push({
        id: uid(),
        date: paymentDate,
        mfInstallmentDate: paymentDate,
        type: 'Investment',
        category,
        subcategory: mf.name,
        paymentMethod: method,
        amount: details.amount,
        notes: fullNote,
        addedBy: effectiveUserEmail,
        timestamp: nowIso,
        approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
        visibility: mf.visibility || 'Household',
        mfId: mf.id,
        status: 'active',
        version: 1,
        updatedAt: nowIso,
      });

      fundIds.add(mf.id);
      const list = perMfDeltas.get(mf.id) || [];
      list.push({
        deltaInvested: sign * details.amount,
        deltaUnits: sign * units,
        nav,
      });
      perMfDeltas.set(mf.id, list);
    }

    await commitState((prev) => ({
      ...prev,
      transactions: [...newTxs, ...prev.transactions],
      mfPortfolio:
        userRole === 'owner'
          ? prev.mfPortfolio.map((m) => {
              const deltas = perMfDeltas.get(m.id);
              if (!deltas || deltas.length === 0) return m;
              let nextM = m;
              for (const d of deltas) {
                nextM = applyMfDelta(nextM, d.deltaInvested, d.deltaUnits, d.nav);
              }
              return nextM;
            })
          : prev.mfPortfolio,
    }));

    const fundCount = fundIds.size;
    showToast(
      userRole === 'owner'
        ? `Recorded ${newTxs.length} payment${newTxs.length === 1 ? '' : 's'} across ${fundCount} mutual fund${fundCount === 1 ? '' : 's'}`
        : `Submitted ${newTxs.length} payment${newTxs.length === 1 ? '' : 's'} for ${ownerDisplayName(state.settings)} approval`
    );
  };

  const updateMFTransaction = async (
    tx: Transaction,
    mf: MFItem,
    details: MFSipPaymentDetails
  ) => {
    const paymentDate = details.date || tx.date || todayISO();
    const method = details.paymentMethod || tx.paymentMethod || state.settings.banks[0] || 'UPI';
    const category = details.category || tx.category || 'Mutual Fund SIP';
    const baseNote = formatPaymentMetaNote({
      paidBy: details.paidBy || effectiveUserEmail,
      fromWhom: details.fromWhom,
      paymentMethod: method,
      notes: details.notes,
    });
    const fullNote = `${baseNote}${baseNote ? ' ' : ''}[MF: ${mf.name}]`.trim();

    const patch: Partial<Transaction> = {
      date: paymentDate,
      mfInstallmentDate: paymentDate,
      category,
      subcategory: tx.subcategory || mf.name,
      paymentMethod: method,
      amount: details.amount,
      notes: fullNote,
      mfId: tx.mfId || mf.id,
    };

    if (userRole !== 'owner') {
      await queueApprovalRequest('edit_transaction', tx.id, {
        txId: tx.id,
        name: `${mf.name} · ${category} (${formatINR(details.amount)} · ${paymentDate})`,
        patch,
      });
      return;
    }

    const oldSwp = String(tx.category || '').trim().toLowerCase() === 'mutual fund swp';
    const newSwp = category === 'Mutual Fund SWP';
    const oldSign = oldSwp ? -1 : 1;
    const newSign = newSwp ? -1 : 1;
    const nav = details.nav && details.nav > 0 ? details.nav : mf.livePrice > 0 ? mf.livePrice : mf.avgCost;
    const oldUnits = nav > 0 ? (Number(tx.amount) || 0) / nav : 0;
    const newUnits =
      details.units && details.units > 0
        ? details.units
        : nav > 0
          ? details.amount / nav
          : 0;

    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        t.id === tx.id
          ? {
              ...t,
              ...patch,
              version: (Number(t.version) || 1) + 1,
              updatedAt: new Date().toISOString(),
            }
          : t
      ),
      mfPortfolio: prev.mfPortfolio.map((m) =>
        m.id === mf.id
          ? applyMfDelta(
              m,
              newSign * details.amount - oldSign * (Number(tx.amount) || 0),
              newSign * newUnits - oldSign * oldUnits,
              nav
            )
          : m
      ),
    }));
    showToast(`Updated ${category} (${formatINR(details.amount)}) for ${mf.name}`);
  };

  const deleteMFTransaction = async (tx: Transaction, mf: MFItem) => {
    if (userRole !== 'owner') {
      await queueApprovalRequest('delete_transaction', tx.id, {
        txId: tx.id,
        name: `${mf.name} · ${tx.category} (${formatINR(tx.amount)} · ${tx.date})`,
      });
      return;
    }
    const isSwp = String(tx.category || '').trim().toLowerCase() === 'mutual fund swp';
    const sign = isSwp ? -1 : 1;
    const nav = mf.livePrice > 0 ? mf.livePrice : mf.avgCost;
    const units = nav > 0 ? (Number(tx.amount) || 0) / nav : 0;
    const archive: DeletedRecord = {
      id: uid(),
      entityType: 'Transaction',
      deletedAt: todayISO(),
      deletedBy: userEmail || state.settings.ownerEmail,
      recordSnapshot: JSON.stringify(tx),
    };
    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== tx.id),
      mfPortfolio: prev.mfPortfolio.map((m) =>
        m.id === mf.id
          ? applyMfDelta(m, -sign * (Number(tx.amount) || 0), -sign * units, nav)
          : m
      ),
      deletedRecords: [archive, ...prev.deletedRecords],
    }));
    showToast(`Removed ${tx.category} payment from ${mf.name}`);
  };

  const recordChitPayment = async (chit: ChitFundItem, details: ChitPaymentDetails) => {
    const paymentDate = details.date || todayISO();
    const method = details.paymentMethod || chit.paymentMethod || state.settings.banks[0] || 'UPI';
    const category = details.category || 'Chit Fund';
    const baseNote = formatPaymentMetaNote({
      paidBy: details.paidBy || chit.paidBy || effectiveUserEmail,
      fromWhom: details.fromWhom,
      paymentMethod: method,
      notes: details.notes,
    });
    const divVal = Number(details.dividend) || 0;
    const divTag = divVal > 0 ? `[Dividend: ${divVal}]` : '';
    const fullNote = [baseNote, divTag, `[Chit: ${chit.name}]`].filter(Boolean).join(' ').trim();

    const newTx: Transaction = {
      id: uid(),
      date: paymentDate,
      chitInstallmentDate: paymentDate,
      type: 'Investment',
      category,
      subcategory: chit.name,
      paymentMethod: method,
      amount: details.amount,
      notes: fullNote,
      addedBy: effectiveUserEmail,
      timestamp: new Date().toISOString(),
      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
      visibility: chit.visibility || 'Household',
      chitId: chit.id,
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    };

    const dupMatches = findDuplicateTransactions(
      {
        date: paymentDate,
        type: 'Investment',
        category,
        subcategory: chit.name,
        amount: details.amount,
        chitId: chit.id,
        paymentMethod: method,
      },
      latestStateRef.current.transactions,
      { excludeId: newTx.id, dateWindowDays: 0 }
    );

    await commitState((prev) => ({
      ...prev,
      transactions: [newTx, ...prev.transactions],
      chitFunds:
        userRole === 'owner' && category === 'Chit Fund Payout'
          ? (prev.chitFunds || []).map((c) =>
              c.id === chit.id
                ? {
                    ...c,
                    chitStatus: c.chitStatus === 'Closed' ? 'Closed' : 'Prized',
                    prizedAmount: (c.prizedAmount || 0) > 0 ? c.prizedAmount : details.amount,
                    prizedDate: c.prizedDate || paymentDate,
                    updatedAt: new Date().toISOString(),
                  }
                : c
            )
          : prev.chitFunds || [],
    }));

    if (dupMatches.length > 0) {
      showToast(
        `Saved — possible duplicate detected (${describeTransactionMatch(dupMatches[0])})`,
        'warn'
      );
    } else {
      showToast(
        userRole === 'owner'
          ? `Recorded ${category} (${formatINR(details.amount)}) on ${fmtDateHuman(paymentDate)} for ${chit.name}`
          : `Submitted ${category} (${formatINR(details.amount)}) for ${ownerDisplayName(state.settings)} approval`
      );
    }
  };

  const updateChitTransaction = async (
    tx: Transaction,
    chit: ChitFundItem,
    details: ChitPaymentDetails
  ) => {
    const paymentDate = details.date || tx.date || todayISO();
    const method = details.paymentMethod || tx.paymentMethod || state.settings.banks[0] || 'UPI';
    const category = details.category || (tx.category === 'Chit Fund Payout' ? 'Chit Fund Payout' : 'Chit Fund');
    const baseNote = formatPaymentMetaNote({
      paidBy: details.paidBy || effectiveUserEmail,
      fromWhom: details.fromWhom,
      paymentMethod: method,
      notes: details.notes,
    });
    const divVal = Number(details.dividend) || 0;
    const divTag = divVal > 0 ? `[Dividend: ${divVal}]` : '';
    const fullNote = [baseNote, divTag, `[Chit: ${chit.name}]`].filter(Boolean).join(' ').trim();

    const patch: Partial<Transaction> = {
      date: paymentDate,
      chitInstallmentDate: paymentDate,
      category,
      subcategory: tx.subcategory || chit.name,
      paymentMethod: method,
      amount: details.amount,
      notes: fullNote,
      chitId: tx.chitId || chit.id,
    };

    if (userRole !== 'owner') {
      await queueApprovalRequest('edit_transaction', tx.id, {
        txId: tx.id,
        name: `${chit.name} · ${category} (${formatINR(details.amount)} · ${paymentDate})`,
        patch,
      });
      return;
    }

    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        t.id === tx.id
          ? {
              ...t,
              ...patch,
              version: (Number(t.version) || 1) + 1,
              updatedAt: new Date().toISOString(),
            }
          : t
      ),
    }));
    showToast(`Updated ${category} (${formatINR(details.amount)}) for ${chit.name}`);
  };

  const deleteChitTransaction = async (tx: Transaction, chit: ChitFundItem) => {
    if (userRole !== 'owner') {
      await queueApprovalRequest('delete_transaction', tx.id, {
        txId: tx.id,
        name: `${chit.name} · ${tx.category} (${formatINR(tx.amount)} · ${tx.date})`,
      });
      return;
    }
    const archive: DeletedRecord = {
      id: uid(),
      entityType: 'Transaction',
      deletedAt: todayISO(),
      deletedBy: userEmail || state.settings.ownerEmail,
      recordSnapshot: JSON.stringify(tx),
    };
    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== tx.id),
      deletedRecords: [archive, ...prev.deletedRecords],
    }));
    showToast(`Removed ${tx.category} payment from ${chit.name}`);
  };

  const recordBondPayment = async (bond: BondItem, details: BondPaymentDetails) => {
    const paymentDate = details.date || todayISO();
    const method = details.paymentMethod || bond.paymentMethod || state.settings.banks[0] || 'Bank Transfer';
    const category = details.category || 'Bond Interest';
    const txType: TransactionType = category === 'Bond Interest' ? 'Income' : 'Investment';
    const baseNote = formatPaymentMetaNote({
      paidBy: details.paidBy || bond.paidBy || effectiveUserEmail,
      fromWhom: details.fromWhom || (bond.issuer ? `${bond.issuer} (Issuer)` : 'Self / Primary Account'),
      paymentMethod: method,
      notes: details.notes,
    });
    const tdsVal = category === 'Bond Interest' ? Number(details.tds) || 0 : 0;
    const tdsTag = tdsVal > 0 ? `[TDS: ${tdsVal}]` : '';
    const fullNote = [baseNote, tdsTag, `[Bond: ${bond.name}]`].filter(Boolean).join(' ').trim();

    const newTx: Transaction = {
      id: uid(),
      date: paymentDate,
      bondPayoutDate: paymentDate,
      type: txType,
      category,
      subcategory: bond.name,
      paymentMethod: method,
      amount: details.amount,
      notes: fullNote,
      addedBy: effectiveUserEmail,
      timestamp: new Date().toISOString(),
      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
      visibility: bond.visibility || 'Household',
      bondId: bond.id,
      status: 'active',
      version: 1,
      updatedAt: new Date().toISOString(),
    };

    const dupMatches = findDuplicateTransactions(
      {
        date: paymentDate,
        type: txType,
        category,
        subcategory: bond.name,
        amount: details.amount,
        bondId: bond.id,
        paymentMethod: method,
      },
      latestStateRef.current.transactions,
      { excludeId: newTx.id, dateWindowDays: 0 }
    );

    await commitState((prev) => {
      let nextBonds = prev.bonds || [];
      if (userRole === 'owner' && category === 'Bond Redemption') {
        const isMature =
          Boolean(bond.maturityDate) && paymentDate >= String(bond.maturityDate).slice(0, 10);
        nextBonds = nextBonds.map((b) =>
          b.id === bond.id
            ? {
                ...b,
                bondStatus: b.bondStatus === 'Active' ? (isMature ? 'Matured' : 'Sold') : b.bondStatus,
                soldAmount: (Number(b.soldAmount) || 0) + details.amount,
                soldDate: paymentDate,
                updatedAt: new Date().toISOString(),
              }
            : b
        );
      } else if (userRole === 'owner' && category === 'Bond Purchase') {
        nextBonds = nextBonds.map((b) => {
          if (b.id !== bond.id) return b;
          const prevUnits = Math.max(0, Number(b.units) || 0);
          const prevCost = prevUnits * Math.max(0, Number(b.purchasePricePerUnit) || 0);
          const unitPriceRef =
            Number(b.purchasePricePerUnit) > 0
              ? Number(b.purchasePricePerUnit)
              : Number(b.faceValuePerUnit) > 0
                ? Number(b.faceValuePerUnit)
                : details.amount;
          const addedUnits = unitPriceRef > 0 ? details.amount / unitPriceRef : 0;
          const totalUnits = prevUnits + addedUnits;
          const weightedAvg = totalUnits > 0 ? (prevCost + details.amount) / totalUnits : b.purchasePricePerUnit;
          return {
            ...b,
            units: Math.round(totalUnits * 10000) / 10000,
            purchasePricePerUnit: Math.round(weightedAvg * 100) / 100,
            updatedAt: new Date().toISOString(),
          };
        });
      }
      return {
        ...prev,
        transactions: [newTx, ...prev.transactions],
        bonds: nextBonds,
      };
    });

    if (dupMatches.length > 0) {
      showToast(
        `Saved — possible duplicate detected (${describeTransactionMatch(dupMatches[0])})`,
        'warn'
      );
    } else {
      showToast(
        userRole === 'owner'
          ? `Recorded ${category} (${formatINR(details.amount)}) on ${fmtDateHuman(paymentDate)} for ${bond.name}`
          : `Submitted ${category} (${formatINR(details.amount)}) for ${ownerDisplayName(state.settings)} approval`
      );
    }
  };

  const updateBondTransaction = async (
    tx: Transaction,
    bond: BondItem,
    details: BondPaymentDetails
  ) => {
    const paymentDate = details.date || tx.date || todayISO();
    const method = details.paymentMethod || tx.paymentMethod || state.settings.banks[0] || 'Bank Transfer';
    const category = details.category || 'Bond Interest';
    const txType: TransactionType = category === 'Bond Interest' ? 'Income' : 'Investment';
    const baseNote = formatPaymentMetaNote({
      paidBy: details.paidBy || effectiveUserEmail,
      fromWhom: details.fromWhom,
      paymentMethod: method,
      notes: details.notes,
    });
    const tdsVal = category === 'Bond Interest' ? Number(details.tds) || 0 : 0;
    const tdsTag = tdsVal > 0 ? `[TDS: ${tdsVal}]` : '';
    const fullNote = [baseNote, tdsTag, `[Bond: ${bond.name}]`].filter(Boolean).join(' ').trim();

    const patch: Partial<Transaction> = {
      date: paymentDate,
      bondPayoutDate: paymentDate,
      type: txType,
      category,
      subcategory: tx.subcategory || bond.name,
      paymentMethod: method,
      amount: details.amount,
      notes: fullNote,
      bondId: tx.bondId || bond.id,
    };

    if (userRole !== 'owner') {
      await queueApprovalRequest('edit_transaction', tx.id, {
        txId: tx.id,
        name: `${bond.name} · ${category} (${formatINR(details.amount)} · ${paymentDate})`,
        patch,
      });
      return;
    }

    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.map((t) =>
        t.id === tx.id
          ? {
              ...t,
              ...patch,
              version: (Number(t.version) || 1) + 1,
              updatedAt: new Date().toISOString(),
            }
          : t
      ),
    }));
    showToast(`Updated ${category} (${formatINR(details.amount)}) for ${bond.name}`);
  };

  const deleteBondTransaction = async (tx: Transaction, bond: BondItem) => {
    if (userRole !== 'owner') {
      await queueApprovalRequest('delete_transaction', tx.id, {
        txId: tx.id,
        name: `${bond.name} · ${tx.category} (${formatINR(tx.amount)} · ${tx.date})`,
      });
      return;
    }
    const archive: DeletedRecord = {
      id: uid(),
      entityType: 'Transaction',
      deletedAt: todayISO(),
      deletedBy: userEmail || state.settings.ownerEmail,
      recordSnapshot: JSON.stringify(tx),
    };
    await commitState((prev) => ({
      ...prev,
      transactions: prev.transactions.filter((t) => t.id !== tx.id),
      deletedRecords: [archive, ...prev.deletedRecords],
    }));
    showToast(`Removed ${tx.category} entry from ${bond.name}`);
  };

  const restoreDeletedRecord = async (rec: DeletedRecord) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(rec.recordSnapshot);
    } catch {
      const msg = 'Unable to parse archived record';
      showToast(msg, 'err');
      throw new Error(msg);
    }
    const kind = String(rec.entityType || '').trim().toLowerCase();
    if (kind === 'transaction') {
      const restoredTx = parsed as Transaction;
      await commitState((prev) => {
        let nextMf = prev.mfPortfolio;
        if (restoredTx.mfId && restoredTx.approvalStatus === 'approved') {
          const isSwp = String(restoredTx.category || '').trim().toLowerCase() === 'mutual fund swp';
          const sign = isSwp ? -1 : 1;
          nextMf = prev.mfPortfolio.map((m) => {
            if (m.id !== restoredTx.mfId) return m;
            const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
            const units = nav > 0 ? (Number(restoredTx.amount) || 0) / nav : 0;
            return applyMfDelta(m, sign * (Number(restoredTx.amount) || 0), sign * units, nav);
          });
        }
        return {
          ...prev,
          transactions: [restoredTx, ...prev.transactions],
          mfPortfolio: nextMf,
          deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
        };
      });
    } else if (kind === 'loan') {
      await commitState((prev) => ({
        ...prev,
        loans: [...prev.loans, parsed as Loan],
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
    } else if (kind === 'reminder') {
      await commitState((prev) => ({
        ...prev,
        reminders: [...prev.reminders, parsed as Reminder],
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
    } else if (kind === 'portfolio') {
      await commitState((prev) => ({
        ...prev,
        portfolio: dedupePortfolioHoldings([parsed as PortfolioItem, ...prev.portfolio]),
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
    } else if (kind === 'etf') {
      await commitState((prev) => ({
        ...prev,
        etfPortfolio: [parsed as ETFItem, ...prev.etfPortfolio],
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
    } else if (kind === 'mutual_fund' || kind === 'mf') {
      await commitState((prev) => ({
        ...prev,
        mfPortfolio: [parsed as MFItem, ...prev.mfPortfolio],
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
    } else if (kind === 'chit_fund' || kind === 'chit') {
      await commitState((prev) => ({
        ...prev,
        chitFunds: [parsed as ChitFundItem, ...(prev.chitFunds || [])],
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
    } else if (kind === 'bond') {
      await commitState((prev) => ({
        ...prev,
        bonds: [parsed as BondItem, ...(prev.bonds || [])],
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
    } else {
      const msg = `Unsupported archived record type "${rec.entityType}"`;
      showToast(msg, 'err');
      throw new Error(msg);
    }
    showToast('Record restored to active ledger');
  };

  const pendingCount =
    state.transactions.filter((t) => t.approvalStatus === 'pending').length +
    state.pendingApprovals.filter((a) => a.status === 'pending').length;

  const sidebarItems: Array<{
    key: TabKey;
    label: string;
    mobileLabel?: string;
    icon: React.ComponentType<{ className?: string }>;
    ownerOnly?: boolean;
    badge?: number;
  }> = [
    { key: 'assist', label: 'Daily Assist', icon: Bell, ownerOnly: true },
    { key: 'dashboard', label: 'Dashboard', mobileLabel: 'Home', icon: Home },
    { key: 'add', label: 'Add Entry', mobileLabel: 'Add', icon: Plus },
    { key: 'transactions', label: 'Transactions', mobileLabel: 'Log', icon: List, ownerOnly: true },
    { key: 'groceryList', label: 'Grocery List', icon: ShoppingBasket },
    { key: 'budgets', label: 'Budgets', icon: PiggyBank, ownerOnly: true },
    { key: 'loans', label: 'Loans', mobileLabel: 'Loans', icon: Landmark },
    { key: 'reminders', label: 'Reminders', icon: Bell, ownerOnly: true },
    { key: 'transport', label: 'Transportation', icon: Compass },
    { key: 'farm', label: 'Farm Register', mobileLabel: 'Farm', icon: Sprout },
    { key: 'dailyWork', label: 'Daily Work', icon: Check, ownerOnly: true },
    { key: 'investments', label: 'Investments', icon: TrendingUp, ownerOnly: true },
    { key: 'market', label: 'Market', icon: Compass, ownerOnly: true },
    { key: 'autoTracker', label: 'Messages & Gmail', icon: Mail },
    { key: 'notifications', label: 'Approvals & Alerts', icon: Bell, ownerOnly: true, badge: pendingCount },
    { key: 'more', label: 'More & Sync', mobileLabel: 'More', icon: Menu },
  ];

  useEffect(() => {
    const onGlobalKey = (e: KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName || '';
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target?.isContentEditable) {
        return;
      }
      if (e.key === '/') {
        e.preventDefault();
        if (canAccessTab('transactions')) {
          goToTab('transactions');
        } else if (canAccessTab('commonExpenses')) {
          goToTab('commonExpenses');
        }
        window.setTimeout(() => {
          const el = document.getElementById('ledger-tx-search') as HTMLInputElement | null;
          el?.focus();
        }, 80);
      } else if (e.key === 'n' || e.key === 'N') {
        if (canAccessTab('add')) {
          e.preventDefault();
          goToTab('add');
        }
      }
    };
    window.addEventListener('keydown', onGlobalKey);
    return () => window.removeEventListener('keydown', onGlobalKey);
  }, [userRole, effectiveUserEmail, state.settings]);

  const visibleSidebar = sidebarItems.filter((item) => canAccessTab(item.key));
  const mobileBottomKeys: TabKey[] = (
    userRole === 'owner'
      ? (['dashboard', 'transactions', 'add', 'farm', 'more'] as TabKey[])
      : (['dashboard', 'loans', 'add', 'farm', 'more'] as TabKey[])
  ).filter((k) => canAccessTab(k));

  const topLinks: Array<{ key: TabKey; label: string }> = (
    userRole === 'owner'
      ? [
          { key: 'assist' as TabKey, label: 'Daily Assist' },
          { key: 'dashboard' as TabKey, label: 'Dashboard' },
          { key: 'farm' as TabKey, label: 'Farm' },
          { key: 'market' as TabKey, label: 'Market' },
        ]
      : [
          { key: 'dashboard' as TabKey, label: 'Dashboard' },
          { key: 'farm' as TabKey, label: 'Farm' },
          { key: 'groceryList' as TabKey, label: 'Grocery' },
          { key: 'more' as TabKey, label: 'Settings' },
        ]
  ).filter((link) => canAccessTab(link.key));

  if (userEmail && !isAuthorized) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[#FAF8F3] dark:bg-[#0D131E] text-[#192231] dark:text-[#EEF2F7] p-6">
        <div className="max-w-md w-full bg-white dark:bg-[#131C2B] border border-[#E4DDD0] dark:border-[#27354A] rounded-2xl p-6 space-y-4 shadow-sm">
          <div className="w-11 h-11 rounded-xl bg-[#FCEAEA] dark:bg-[#3A1E22] flex items-center justify-center text-[#B83B3B] dark:text-[#EA7373]">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-semibold">Access Restricted</h1>
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
              The Google account <strong className="text-[#192231] dark:text-[#EEF2F7] font-mono-num">{userEmail}</strong> is not on the authorized access list for this Household Ledger workspace.
            </p>
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
              Ask {ownerDisplayName(state.settings)} (<span className="font-mono-num">{state.settings.ownerEmail}</span>) to grant access to your email under <strong>More &amp; Sync → User-Based Access</strong> or <strong>Family Members</strong>.
            </p>
          </div>
          <div className="pt-2 flex flex-wrap gap-2.5">
            <button
              type="button"
              onClick={handleGoogleSignOut}
              className="flex-1 px-4 py-2.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold hover:opacity-95"
            >
              Sign Out &amp; Switch Account
            </button>
            <button
              type="button"
              onClick={() => {
                localStorage.removeItem('ledger-spreadsheet-id-v1');
                const resetState: LedgerState = {
                  ...INITIAL_LEDGER_STATE,
                  settings: {
                    ...INITIAL_LEDGER_STATE.settings,
                    ownerEmail: userEmail.trim().toLowerCase(),
                  },
                };
                latestStateRef.current = resetState;
                setState(resetState);
                showToast('Unlinked spreadsheet — link or create your own Google Sheet.');
              }}
              className="px-4 py-2.5 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] text-xs font-semibold text-[#535E70] dark:text-[#A6B3C6]"
            >
              Unlink Sheet
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen flex flex-col overflow-x-clip bg-[#FAF8F3] dark:bg-[#0D131E] text-[#192231] dark:text-[#EEF2F7] transition-colors">
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#131C2B]/95 backdrop-blur-xs border-b border-[#E4DDD0] dark:border-[#27354A]">
        <div className="max-w-[1440px] mx-auto px-4 lg:px-6 h-14 flex items-center justify-between gap-6">
          <button
            type="button"
            onClick={() => goToTab('dashboard')}
            className="font-display text-xl font-bold tracking-tight text-[#192231] dark:text-[#EEF2F7] whitespace-nowrap shrink-0"
          >
            Ledger
          </button>

          <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-[#535E70] dark:text-[#A6B3C6]">
            {topLinks.map((link) => (
              <button
                key={link.key}
                type="button"
                onClick={() => goToTab(link.key)}
                className={`whitespace-nowrap shrink-0 pb-0.5 transition-colors ${
                  tab === link.key
                    ? 'text-[#192231] dark:text-[#EEF2F7] font-semibold border-b-2 border-[#2F6647]'
                    : 'hover:text-[#192231] dark:hover:text-white'
                }`}
              >
                {link.label}
              </button>
            ))}
          </nav>

          <div className="flex items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label="Toggle Light/Dark theme"
              className="p-2 rounded-lg border border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#1A2538] text-[#192231] dark:text-[#EEF2F7]"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-[#E7A83B]" /> : <Moon className="w-4 h-4" />}
            </button>
            {!googleTokenReady ? (
              <GoogleSignInButton onClick={() => void handleGoogleSignIn('auto')} loading={authLoading} label="Connect Sheets" />
            ) : (
              <button
                type="button"
                onClick={() => goToTab('add')}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] transition-colors whitespace-nowrap shrink-0"
              >
                <Plus className="w-3.5 h-3.5" />
                Add Entry
              </button>
            )}
          </div>
        </div>
      </header>

      <div className="flex-1 max-w-[1440px] w-full mx-auto flex">
        <aside className="hidden lg:block w-60 shrink-0 border-r border-[#E4DDD0] dark:border-[#27354A] bg-[#FAF8F3] dark:bg-[#0D131E] p-4">
          <nav className="space-y-1">
            {visibleSidebar.map((item) => {
              const Icon = item.icon;
              const active =
                tab === item.key ||
                (item.key === 'transactions' && (tab === 'commonExpenses' || tab === 'ownerExpenses'));
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => goToTab(item.key)}
                  className={`w-full flex items-center justify-between gap-2 px-3 py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#192231] dark:bg-[#2F6647] text-white'
                      : 'text-[#535E70] dark:text-[#A6B3C6] hover:bg-[#EFE9DC] dark:hover:bg-[#1A2538] hover:text-[#192231] dark:hover:text-white'
                  }`}
                >
                  <span className="flex items-center gap-2.5 min-w-0">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge && item.badge > 0 ? (
                    <span className="px-1.5 py-0.5 rounded bg-[#B83B3B] text-white font-mono-num text-[10px]">
                      {item.badge}
                    </span>
                  ) : null}
                </button>
              );
            })}
          </nav>
        </aside>

        <main className="flex-1 min-w-0 px-4 pt-4 pb-28 sm:px-6 sm:pt-6 lg:px-8 lg:pt-8 lg:pb-12">
          <div className="max-w-[1180px] mx-auto">
            {activePreviewEmail && (
              <div className="mb-4 px-4 py-2.5 rounded-lg border border-[#B87914]/40 bg-[#FDF5E6] dark:bg-[#2C2212] flex flex-wrap items-center justify-between gap-3 text-xs">
                <span className="inline-flex items-center gap-2 font-medium text-[#7A4E0B] dark:text-[#F4C46D]">
                  <Eye className="w-4 h-4 shrink-0" />
                  Previewing User Access for <strong className="font-mono-num">{activePreviewEmail}</strong> — {ownerDisplayName(state.settings)}&apos;s private records and restricted sections are hidden.
                </span>
                <button
                  type="button"
                  onClick={() => setPreviewUserEmail('')}
                  className="px-3 py-1 rounded-md bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold"
                >
                  Exit Preview
                </button>
              </div>
            )}

            {(!googleTokenReady || !state.settings.spreadsheetId.trim() || sheetConnectError) && (
              <div className="mb-4 px-4 py-3 rounded-xl border border-[#B87914]/40 bg-[#FDF5E6] dark:bg-[#2C2212] space-y-2.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <span className="font-medium text-[#7A4E0B] dark:text-[#F4C46D]">
                    {!googleTokenReady
                      ? userEmail
                        ? `Google Sheets session expired for ${userEmail} — reconnect to load your ledger and save entries directly to Google Sheets.`
                        : 'Google Sheets disconnected — connect your Google account to load your existing spreadsheet or create a new one.'
                      : state.settings.spreadsheetId.trim()
                        ? `Signed in as ${userEmail || 'Google user'} — spreadsheet connection needs attention.`
                        : `Signed in as ${userEmail || 'Google user'} — paste your existing Google Sheet URL/ID below to sync your data, or create a new Ledger Sheet.`}
                  </span>
                  {!googleTokenReady ? (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <GoogleSignInButton onClick={() => void handleGoogleSignIn('auto')} loading={authLoading} label="Connect Sheets" />
                      <button
                        type="button"
                        disabled={authLoading}
                        onClick={() => void handleGoogleSignIn('gis')}
                        className="px-3 py-2 rounded-lg border border-[#B87914]/50 bg-white/80 dark:bg-[#131C2B] text-[#7A4E0B] dark:text-[#F4C46D] text-xs font-semibold hover:bg-white dark:hover:bg-[#1A2538] disabled:opacity-50"
                      >
                        Use Custom Client ID
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={sheetBusy}
                        onClick={handleCreateSheet}
                        className="px-3 py-1.5 rounded-lg bg-[#2F6647] text-white text-xs font-semibold hover:bg-[#255239] disabled:opacity-50"
                      >
                        {sheetBusy ? 'Creating Sheet...' : 'Create Google Sheet'}
                      </button>
                      {availableSheets.length > 0 && (
                        <button
                          type="button"
                          disabled={sheetBusy}
                          onClick={() => void handleLinkAndPullSheet(availableSheets[0].id)}
                          className="px-3 py-1.5 rounded-lg border border-[#2F6647]/40 bg-white/80 dark:bg-[#131C2B] text-[#2F6647] dark:text-[#57B67D] text-xs font-semibold disabled:opacity-50"
                        >
                          Load &ldquo;{availableSheets[0].name}&rdquo;
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => goToTab('more')}
                        className="px-3 py-1.5 rounded-lg border border-[#B87914]/50 text-[#7A4E0B] dark:text-[#F4C46D] text-xs font-semibold"
                      >
                        More &amp; Sync
                      </button>
                    </div>
                  )}
                </div>
                {sheetConnectError && (
                  <div className="px-3 py-2.5 rounded-lg border border-[#B83B3B]/40 bg-[#FCEAEA] dark:bg-[#2B171B] text-[#8F2424] dark:text-[#F39B9B] space-y-2">
                    <div className="font-semibold">Connection Error: {sheetConnectError}</div>
                    {!googleTokenReady && (
                      <div className="flex flex-wrap items-center gap-2 text-[11px]">
                        <span className="text-[#7A2020] dark:text-[#E7B5B5]">
                          Origin: <code className="font-mono-num">{getAuthDiagnostics().origin}</code>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            void navigator.clipboard?.writeText(getAuthDiagnostics().origin);
                            showToast('Copied current Origin URL to clipboard');
                          }}
                          className="px-2 py-0.5 rounded border border-[#B83B3B]/40 bg-white/80 dark:bg-[#131C2B] text-[#8F2424] dark:text-[#F39B9B] font-semibold"
                        >
                          Copy Origin
                        </button>
                      </div>
                    )}
                  </div>
                )}
                {googleTokenReady && (
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      const cleanId = extractSpreadsheetId(quickSheetInput);
                      if (!cleanId) return;
                      try {
                        await handleLinkAndPullSheet(cleanId);
                        setQuickSheetInput('');
                      } catch {
                        // toast and sheetConnectError already set
                      }
                    }}
                    className="flex flex-wrap items-center gap-2"
                  >
                    <input
                      value={quickSheetInput}
                      onChange={(e) => setQuickSheetInput(e.target.value)}
                      placeholder="Paste your existing Google Sheet URL or Spreadsheet ID..."
                      className="flex-1 min-w-[240px] px-3 py-1.5 rounded-lg border border-[#B87914]/40 bg-white dark:bg-[#131C2B] text-[#192231] dark:text-[#EEF2F7] font-mono-num text-xs"
                    />
                    <button
                      type="submit"
                      disabled={sheetBusy || !extractSpreadsheetId(quickSheetInput)}
                      className="px-3.5 py-1.5 rounded-lg bg-[#192231] dark:bg-[#2F6647] text-white text-xs font-semibold disabled:opacity-50"
                    >
                      {sheetBusy ? 'Syncing...' : 'Sync Existing Sheet'}
                    </button>
                  </form>
                )}
              </div>
            )}

            {toast && (
              <div
                role="status"
                className={`fixed top-16 right-4 sm:right-6 z-40 max-w-md px-4 py-2.5 rounded-lg border text-xs font-semibold shadow-lg pointer-events-auto flex items-center gap-2.5 ${
                  toast.tone === 'err'
                    ? 'bg-[#FCEAEA] dark:bg-[#2B171B] border-[#B83B3B]/40 text-[#B83B3B] dark:text-[#EA7373]'
                    : toast.tone === 'warn'
                      ? 'bg-[#FDF5E6] dark:bg-[#2C2212] border-[#B87914]/45 text-[#7A4E0B] dark:text-[#F4C46D]'
                      : 'bg-[#E9F3ED] dark:bg-[#142A21] border-[#2F6647]/40 text-[#2F6647] dark:text-[#57B67D]'
                }`}
              >
                {toast.tone === 'warn' && <AlertTriangle className="w-4 h-4 shrink-0" />}
                <span>{toast.text}</span>
                {toast.actionLabel && toast.onAction && (
                  <button
                    type="button"
                    onClick={() => {
                      const fn = toast.onAction;
                      setToast(null);
                      fn?.();
                    }}
                    className="ml-1 px-2.5 py-1 rounded bg-[#192231] dark:bg-[#2F6647] text-white text-[11px] font-semibold hover:opacity-90 shrink-0"
                  >
                    {toast.actionLabel}
                  </button>
                )}
              </div>
            )}

            <WorkspaceErrorBoundary
              key={
                tab === 'add' ||
                tab === 'transactions' ||
                tab === 'ownerExpenses' ||
                tab === 'commonExpenses' ||
                tab === 'budgets'
                  ? 'householdMoney'
                  : tab
              }
              onReset={() => goToTab('dashboard')}
            >
              <Suspense fallback={<PanelSkeleton />}>
              {tab === 'dashboard' && (
                <DashboardView
                  state={scopedState}
                  userRole={userRole}
                  allowedModules={allowedModules}
                  goToTab={goToTab}
                  onAddExpense={() => goToAddWithType('Expense')}
                  onAddIncome={() => goToAddWithType('Income')}
                  onSaveBudgets={async (next) => {
                    await commitState((prev) => ({ ...prev, budgets: next }));
                    showToast('Home budgets updated');
                  }}
                  onSaveFamilyBudgets={async (familyBudgets) => {
                    await commitState((prev) => ({ ...prev, settings: { ...prev.settings, familyBudgets } }));
                    showToast('Family budgets updated');
                  }}
                  onSaveMemberBudgets={async (memberBudgets) => {
                    await commitState((prev) => ({ ...prev, settings: { ...prev.settings, memberBudgets } }));
                    showToast('Member budgets updated');
                  }}
                />
              )}

              {(tab === 'add' ||
                tab === 'transactions' ||
                tab === 'ownerExpenses' ||
                tab === 'commonExpenses' ||
                tab === 'budgets') && (
                <HouseholdMoneyView
                  state={scopedState}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  allowedModules={allowedModules}
                  section={
                    tab === 'add'
                      ? addInitialType === 'Income'
                        ? 'addIncome'
                        : 'addExpense'
                      : tab === 'ownerExpenses'
                        ? 'owner'
                        : tab === 'commonExpenses'
                          ? 'common'
                          : tab === 'budgets'
                            ? 'budgets'
                            : 'all'
                  }
                  initialPaymentFilter={cardFilter}
                  addInitialType={addInitialType}
                  addDraft={addDraft}
                  onSelectSection={(next) => {
                    if (next === 'addExpense') goToAddWithType('Expense');
                    else if (next === 'addIncome') goToAddWithType('Income');
                    else if (next === 'owner') goToTab('ownerExpenses');
                    else if (next === 'common') goToTab('commonExpenses');
                    else if (next === 'budgets') goToTab('budgets');
                    else goToTab('transactions');
                  }}
                  onAddTransaction={addTransaction}
                  onUpdateTransaction={updateTransaction}
                  onDeleteTransaction={deleteTransaction}
                  onBulkDeleteTransactions={bulkDeleteTransactions}
                  onBulkApproveTransactions={bulkApproveTransactions}
                  onBulkUpdateCategory={bulkUpdateCategoryTransactions}
                  onRequestDeleteTransaction={(tx) =>
                    queueApprovalRequest('delete_transaction', tx.id, {
                      txId: tx.id,
                      name: `${tx.category} (${formatINR(tx.amount)} · ${tx.date})`,
                    })
                  }
                  onApproveTransaction={approveTransaction}
                  onRenewTransaction={goToRenewExpense}
                  onSaveBudgets={async (next) => {
                    await commitState((prev) => ({ ...prev, budgets: next }));
                    showToast('Home budgets updated');
                  }}
                  onSaveFamilyBudgets={async (familyBudgets) => {
                    await commitState((prev) => ({ ...prev, settings: { ...prev.settings, familyBudgets } }));
                    showToast('Family budgets updated');
                  }}
                  onSaveMemberBudgets={async (memberBudgets) => {
                    await commitState((prev) => ({ ...prev, settings: { ...prev.settings, memberBudgets } }));
                    showToast('Member budgets updated');
                  }}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'groceryList' && (
                <GroceryListView
                  settings={scopedState.settings}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  onSaveSettings={(settings) => commitState((prev) => ({ ...prev, settings }))}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'dailyWork' && (
                <DailyWorkView
                  tasks={scopedState.settings.dailyTasks || []}
                  userRole={userRole}
                  onSaveTasks={(dailyTasks) =>
                    commitState((prev) => ({ ...prev, settings: { ...prev.settings, dailyTasks } }))
                  }
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'loans' && (
                <LoansView
                  loans={scopedState.loans}
                  transactions={scopedState.transactions}
                  settings={scopedState.settings}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  onSaveLoan={async (loan) => {
                    await commitState((prev) => {
                      const nextLoans = [...prev.loans, loan];
                      const synced = reconcileTenureBudgetCategories(
                        { ...prev, loans: nextLoans },
                        ['Loan EMI']
                      );
                      return {
                        ...prev,
                        loans: nextLoans,
                        budgets: synced.budgets,
                        settings: synced.settings,
                      };
                    });
                    showToast(`Added loan "${loan.name}"`);
                  }}
                  onUpdateLoan={async (updated) => {
                    await commitState((prev) => {
                      const nextLoans = prev.loans.map((l) => (l.id === updated.id ? updated : l));
                      const synced = reconcileTenureBudgetCategories(
                        { ...prev, loans: nextLoans },
                        ['Loan EMI']
                      );
                      return {
                        ...prev,
                        loans: nextLoans,
                        budgets: synced.budgets,
                        settings: synced.settings,
                      };
                    });
                    showToast(`Updated loan "${updated.name}"`);
                  }}
                  onReorderLoans={(ordered) => commitState((prev) => ({ ...prev, loans: ordered }))}
                  onForecloseLoan={async (loan, settlementAmount, foreclosureDate) => {
                    await commitState((prev) => {
                      const nextLoans = prev.loans.map((l) =>
                        l.id === loan.id
                          ? {
                              ...l,
                              loanStatus: 'Foreclosed' as const,
                              foreclosureAmount: settlementAmount,
                              foreclosureDate,
                            }
                          : l
                      );
                      const settlementTx: Transaction | null =
                        settlementAmount > 0
                          ? {
                              id: uid(),
                              date: foreclosureDate,
                              loanInstallmentDate: foreclosureDate,
                              type: 'Loan Payment',
                              category: 'Loan Foreclosure',
                              subcategory: `${loan.name} (Foreclosure)`,
                              paymentMethod: prev.settings.banks[0] || 'Cash',
                              amount: settlementAmount,
                              notes: 'Loan foreclosure settlement',
                              addedBy: userEmail || prev.settings.ownerEmail,
                              timestamp: new Date().toISOString(),
                              approvalStatus: 'approved',
                              visibility: loan.visibility || 'Household',
                              loanId: loan.id,
                              status: 'active',
                              version: 1,
                            }
                          : null;
                      const nextTransactions = settlementTx
                        ? [settlementTx, ...prev.transactions]
                        : prev.transactions;
                      const synced = reconcileTenureBudgetCategories(
                        { ...prev, loans: nextLoans, transactions: nextTransactions },
                        ['Loan EMI']
                      );
                      return {
                        ...prev,
                        loans: nextLoans,
                        transactions: nextTransactions,
                        budgets: synced.budgets,
                        settings: synced.settings,
                      };
                    });
                    showToast(`Foreclosed loan "${loan.name}"`);
                  }}
                  onRecordPayment={recordLoanPayment}
                  onUpdateLoanTransaction={updateLoanTransaction}
                  onDeleteLoanTransaction={deleteTransaction}
                  onDeleteLoan={async (loan) => {
                    const archive: DeletedRecord = {
                      id: uid(),
                      entityType: 'Loan',
                      deletedAt: todayISO(),
                      deletedBy: userEmail || state.settings.ownerEmail,
                      recordSnapshot: JSON.stringify(loan),
                    };
                    await commitState((prev) => {
                      const nextLoans = prev.loans.filter((l) => l.id !== loan.id);
                      const synced = reconcileTenureBudgetCategories(
                        { ...prev, loans: nextLoans },
                        ['Loan EMI']
                      );
                      return {
                        ...prev,
                        loans: nextLoans,
                        budgets: synced.budgets,
                        settings: synced.settings,
                        deletedRecords: [archive, ...prev.deletedRecords],
                      };
                    });
                    showToast('Loan archived to Deleted Records');
                  }}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'cards' && (
                <CardsView
                  settings={scopedState.settings}
                  transactions={scopedState.transactions}
                  onSaveCards={async (cards) => {
                    await commitState((prev) => ({ ...prev, settings: { ...prev.settings, cards } }));
                    showToast('Credit cards updated');
                  }}
                  onInspectCardTransactions={(cardName) => {
                    setCardFilter(cardName);
                    setTab('transactions');
                  }}
                />
              )}

              {tab === 'reminders' && (
                <RemindersView
                  reminders={scopedState.reminders}
                  userRole={userRole}
                  onSaveReminder={async (r) => {
                    await commitState((prev) => ({ ...prev, reminders: [r, ...prev.reminders] }));
                    showToast('Reminder added');
                  }}
                  onToggleReminder={(id) =>
                    commitState((prev) => ({
                      ...prev,
                      reminders: prev.reminders.map((r) => (r.id === id ? { ...r, completed: !r.completed } : r)),
                    }))
                  }
                  onDeleteReminder={(id) =>
                    commitState((prev) => {
                      const target = prev.reminders.find((r) => r.id === id);
                      const nextDeleted = target
                        ? [
                            {
                              id: uid(),
                              entityType: 'Reminder',
                              deletedAt: todayISO(),
                              deletedBy: userEmail || prev.settings.ownerEmail,
                              recordSnapshot: JSON.stringify(target),
                            },
                            ...prev.deletedRecords,
                          ]
                        : prev.deletedRecords;
                      return {
                        ...prev,
                        reminders: prev.reminders.filter((r) => r.id !== id),
                        deletedRecords: nextDeleted,
                      };
                    })
                  }
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {(tab === 'insurance' || tab === 'transport') && (
                <InsuranceTransportView
                  mode={tab}
                  userRole={userRole}
                  policies={scopedState.settings.insurancePolicies as InsurancePolicy[]}
                  bookings={scopedState.settings.transportBookings as TransportBooking[]}
                  onSavePolicies={(insurancePolicies) =>
                    commitState((prev) => ({ ...prev, settings: { ...prev.settings, insurancePolicies } }))
                  }
                  onSaveBookings={(transportBookings) =>
                    commitState((prev) => ({ ...prev, settings: { ...prev.settings, transportBookings } }))
                  }
                  onQueueApproval={queueApprovalRequest}
                  onLogTransportExpense={async (booking) => {
                    const dups = await saveTransactionCore({
                      id: uid(),
                      date: booking.travelDate || todayISO(),
                      type: 'Expense',
                      category: 'Weekend Transport',
                      subcategory: `${booking.mode}: ${booking.route}`,
                      paymentMethod: 'UPI',
                      amount: booking.fare,
                      notes: booking.notes || `Travel booking (${booking.mode})`,
                      addedBy: effectiveUserEmail,
                      timestamp: new Date().toISOString(),
                      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
                      visibility: 'Household',
                      status: 'active',
                      version: 1,
                    });
                    if (dups.length === 0) {
                      showToast('Logged transport booking as Weekend Transport expense');
                    }
                  }}
                />
              )}

              {(tab === 'farm' || tab === 'animals' || tab === 'hatching') && (
                <FarmRegisterView
                  transactions={scopedState.transactions}
                  milkUsers={scopedState.milkUsers}
                  animalLogs={scopedState.animalLogs}
                  hatchingRecords={scopedState.hatchingTracker}
                  settings={scopedState.settings}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  allowedModules={allowedModules}
                  initialSection={tab === 'animals' ? 'animals' : tab === 'hatching' ? 'hatching' : 'all'}
                  onAddTransaction={async (tx) => {
                    const dups = await saveTransactionCore(tx);
                    if (dups.length === 0) {
                      showToast('Farm activity recorded');
                    }
                  }}
                  onUpdateTransaction={updateTransaction}
                  onDeleteTransaction={deleteTransaction}
                  onSaveMilkUsers={(milkUsers) => commitState((prev) => ({ ...prev, milkUsers }))}
                  onUpdateAnimalTransaction={async (txId, updates) => {
                    await commitState((prev) => ({
                      ...prev,
                      transactions: prev.transactions.map((t) => (t.id === txId ? { ...t, ...updates } : t)),
                    }));
                    showToast('Animal register record updated');
                  }}
                  onSaveAnimalLogs={(animalLogs) => commitState((prev) => ({ ...prev, animalLogs }))}
                  onSaveHatchingRecords={(hatchingTracker) => commitState((prev) => ({ ...prev, hatchingTracker }))}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'assist' && (
                <AssistView
                  state={scopedState}
                  goToTab={goToTab}
                  onToggleDailyTask={(taskId) => {
                    const today = todayISO();
                    return commitState((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        dailyTasks: (prev.settings.dailyTasks || []).map((t) =>
                          t.id === taskId
                            ? {
                                ...t,
                                completed: !(t.completedOn === today),
                                completedOn: t.completedOn === today ? '' : today,
                              }
                            : t
                        ),
                      },
                    }));
                  }}
                  onToggleReminder={(reminderId) =>
                    commitState((prev) => ({
                      ...prev,
                      reminders: prev.reminders.map((r) =>
                        r.id === reminderId ? { ...r, completed: !r.completed } : r
                      ),
                    }))
                  }
                  onRenewTransaction={goToRenewExpense}
                  onRecordLoanPayment={recordLoanPayment}
                  onRecordMFPayment={recordMFPayment}
                  onRecordChitPayment={recordChitPayment}
                  onRecordBondPayment={recordBondPayment}
                />
              )}

              {tab === 'planner' && (
                <WeeklyPlannerView
                  dietPlan={state.settings.weeklyDietPlan}
                  workPlan={state.settings.weeklyWorkPlan}
                  onSaveWeeklyPlans={async (weeklyDietPlan, weeklyWorkPlan) => {
                    await commitState((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        weeklyDietPlan,
                        weeklyWorkPlan,
                      },
                    }));
                    showToast('Updated Weekly Diet & Workout in Google Sheets');
                  }}
                  onScheduleReminders={(items: Reminder[]) =>
                    commitState((prev) => ({ ...prev, reminders: [...items, ...prev.reminders] }))
                  }
                />
              )}

              {tab === 'import' && (
                <ImportStatementView
                  banks={state.settings.banks}
                  userEmail={userEmail || state.settings.ownerEmail}
                  transactions={scopedState.transactions}
                  onImportTransactions={async (txs) => {
                    let dupCount = 0;
                    const seen: Transaction[] = [...latestStateRef.current.transactions];
                    for (const row of txs) {
                      if (
                        findDuplicateTransactions(
                          {
                            date: row.date,
                            type: row.type,
                            category: row.category,
                            subcategory: row.subcategory,
                            amount: row.amount,
                            paymentMethod: row.paymentMethod,
                          },
                          seen,
                          { excludeId: row.id, dateWindowDays: 0, looseCategoryMatch: true }
                        ).length > 0
                      ) {
                        dupCount += 1;
                      }
                      seen.push(row);
                    }
                    await commitState((prev) => ({ ...prev, transactions: [...txs, ...prev.transactions] }));
                    if (dupCount > 0) {
                      showToast(
                        `Imported ${txs.length} transactions (${dupCount} possible duplicate${dupCount === 1 ? '' : 's'} flagged)`,
                        'warn'
                      );
                    } else {
                      showToast(`Imported ${txs.length} transactions`);
                    }
                  }}
                />
              )}

              {tab === 'investments' && (
                <InvestmentsView
                  state={state}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  onUpdatePortfolio={(portfolio) => commitState((prev) => ({ ...prev, portfolio }))}
                  onUpdateMF={(mfPortfolio) =>
                    commitState((prev) => {
                      const synced = reconcileTenureBudgetCategories(
                        { ...prev, mfPortfolio },
                        ['Mutual Fund SIP']
                      );
                      return {
                        ...prev,
                        mfPortfolio,
                        budgets: synced.budgets,
                        settings: synced.settings,
                      };
                    })
                  }
                  onUpdateETF={(etfPortfolio) =>
                    commitState((prev) => {
                      const synced = reconcileTenureBudgetCategories(
                        { ...prev, etfPortfolio },
                        ['ETF SIP']
                      );
                      return {
                        ...prev,
                        etfPortfolio,
                        budgets: synced.budgets,
                        settings: synced.settings,
                      };
                    })
                  }
                  onUpdateChits={(chitFunds) =>
                    commitState((prev) => {
                      const synced = reconcileTenureBudgetCategories(
                        { ...prev, chitFunds },
                        ['Chit Fund']
                      );
                      return {
                        ...prev,
                        chitFunds,
                        budgets: synced.budgets,
                        settings: synced.settings,
                      };
                    })
                  }
                  onUpdateBonds={(bonds) => commitState((prev) => ({ ...prev, bonds }))}
                  onRecordMFPayment={recordMFPayment}
                  onBulkRecordMFPayments={recordBulkMFPayments}
                  onUpdateMFTransaction={updateMFTransaction}
                  onDeleteMFTransaction={deleteMFTransaction}
                  onRecordChitPayment={recordChitPayment}
                  onUpdateChitTransaction={updateChitTransaction}
                  onDeleteChitTransaction={deleteChitTransaction}
                  onRecordBondPayment={recordBondPayment}
                  onUpdateBondTransaction={updateBondTransaction}
                  onDeleteBondTransaction={deleteBondTransaction}
                  onOpenMarketWorkspace={() => goToTab('market')}
                />
              )}

              {tab === 'market' && (
                <MarketWorkspaceView
                  state={state}
                  onSyncBrokerHoldings={async (incoming) => {
                    const equityIncoming = incoming
                      .filter((row) => String(row.assetType || 'Stock').trim().toLowerCase() !== 'bond')
                      .map((row) => ({
                        ...row,
                        symbol: String(row.symbol || '').trim().toUpperCase(),
                        exchange: normalizeExchange(row.exchange),
                      }));
                    await commitState((prev) => {
                      const nextList = [...prev.portfolio];
                      for (const row of equityIncoming) {
                        const rowSym = row.symbol.trim().toUpperCase();
                        const rowEx = normalizeExchange(row.exchange);
                        const matchIdx = nextList.findIndex((item) => {
                          const itemSym = String(item.symbol || '').trim().toUpperCase();
                          if (itemSym !== rowSym) return false;
                          if (normalizeExchange(item.exchange) === rowEx) return true;
                          const sameQtyAndAvg =
                            Math.abs((Number(item.quantity) || 0) - (Number(row.quantity) || 0)) <= 0.01 &&
                            Math.abs((Number(item.avgCost) || 0) - (Number(row.avgCost) || 0)) <= 0.5;
                          const itemHasNoLive =
                            (Number(item.livePrice) || 0) <= 0 ||
                            Math.abs((Number(item.livePrice) || 0) - (Number(item.avgCost) || 0)) <= 0.005;
                          return sameQtyAndAvg || itemHasNoLive;
                        });
                        if (matchIdx >= 0) {
                          const old = nextList[matchIdx];
                          nextList[matchIdx] = {
                            ...old,
                            ...row,
                            id: old.id,
                            targetWeight: row.targetWeight || old.targetWeight || 0,
                            _formulas: undefined,
                          };
                        } else {
                          nextList.push(row);
                        }
                      }
                      const deduped = dedupePortfolioHoldings(nextList);
                      return { ...prev, portfolio: deduped };
                    });
                    showToast(`Synced ${equityIncoming.length} live holdings from broker`);
                  }}
                  onSyncBrokerMFHoldings={async (incomingMf) => {
                    await commitState((prev) => {
                      const existingMap = new Map<string, (typeof incomingMf)[number]>(
                        prev.mfPortfolio.map((item) => [
                          (item.schemeCode || item.name).trim().toUpperCase(),
                          item,
                        ])
                      );
                      for (const row of incomingMf) {
                        const k = (row.schemeCode || row.name).trim().toUpperCase();
                        const old = existingMap.get(k);
                        existingMap.set(k, old ? { ...old, ...row, id: old.id } : row);
                      }
                      return { ...prev, mfPortfolio: Array.from(existingMap.values()) };
                    });
                    showToast(`Synced ${incomingMf.length} Zerodha MF holding${incomingMf.length === 1 ? '' : 's'}`);
                  }}
                />
              )}

              {tab === 'familyMembers' && (
                <FamilyMembersView
                  settings={state.settings}
                  onSaveSettings={async (settings: LedgerSettings) => {
                    await commitState((prev) => ({ ...prev, settings }));
                    showToast('Family profile settings saved');
                  }}
                />
              )}

              {tab === 'deletedRecords' && (
                <DeletedRecordsView
                  records={state.deletedRecords}
                  ownerName={ownerDisplayName(state.settings)}
                  onRestoreRecord={restoreDeletedRecord}
                />
              )}

              {tab === 'autoTracker' && (
                <AutoExpenseTrackerView
                  transactions={scopedState.transactions}
                  settings={scopedState.settings}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  googleTokenReady={googleTokenReady}
                  onConnectGmail={() => handleGoogleSignIn('auto', true)}
                  onQueueDetectedTransactions={addDetectedTransactions}
                  onUpdateAndApproveTx={updateAndApproveTx}
                  onBulkApproveTx={(ids) => bulkApproveTransactions(ids, true)}
                  onRejectTx={(txId) => approveTransaction(txId, false)}
                  onOpenAccessSettings={() => goToTab('settings')}
                />
              )}

              {tab === 'notifications' && (
                <NotificationsView
                  state={state}
                  userRole={userRole}
                  onUpdateAndApproveTx={updateAndApproveTx}
                  onRejectTx={(txId) => approveTransaction(txId, false)}
                  onResolvePendingApproval={resolvePendingApproval}
                />
              )}

              {tab === 'more' && (
                <MoreHubView
                  state={scopedState}
                  userRole={userRole}
                  realUserRole={realUserRole}
                  userEmail={activePreviewEmail || userEmail}
                  allowedModules={allowedModules}
                  previewUserEmail={activePreviewEmail}
                  onSetPreviewUser={(email) => {
                    setPreviewUserEmail(email);
                    showToast(email ? `Previewing access as ${email}` : `Returned to ${ownerDisplayName(state.settings)} access`);
                  }}
                  googleTokenReady={googleTokenReady}
                  sheetConnectError={sheetConnectError}
                  availableSheets={availableSheets}
                  syncAudit={syncAudit}
                  sheetBusy={authLoading || sheetBusy}
                  offlineQueueCount={offlineQueueCount}
                  onRetryOfflineSync={() => void flushOfflineQueue()}
                  pendingCount={pendingCount}
                  onSignInGoogle={handleGoogleSignIn}
                  onUpdateOAuthClientId={(clientId) => {
                    const saved = setCustomGoogleOAuthClientId(clientId);
                    setSheetConnectError('');
                    showToast(`Updated Google OAuth Client ID (${saved.slice(0, 18)}...)`);
                  }}
                  onSignOutGoogle={handleGoogleSignOut}
                  onSyncPush={handleSyncPush}
                  onSyncPull={handleSyncPull}
                  onAuditSync={handleAuditSync}
                  onReconcileSyncAll={handleReconcileSyncAll}
                  onCreateSheet={handleCreateSheet}
                  onLinkSpreadsheet={handleLinkAndPullSheet}
                  onRefreshSheets={async () => {
                    await refreshAvailableSheets();
                  }}
                  onBackupDrive={handleBackupDrive}
                  onUpdateSettings={async (settings) => {
                    const prevId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
                    const nextId = extractSpreadsheetId(settings.spreadsheetId);
                    const normalizedSettings = { ...settings, spreadsheetId: nextId };
                    if (nextId && nextId !== prevId) {
                      await handleLinkAndPullSheet(nextId);
                      return;
                    }
                    await commitState((prev) => ({ ...prev, settings: normalizedSettings }));
                    if (nextId) {
                      localStorage.setItem('ledger-spreadsheet-id-v1', nextId);
                    }
                    showToast('Settings saved');
                  }}
                  onImportFullBackup={async (next) => {
                    const mergedSettings = {
                      ...DEFAULT_SETTINGS,
                      ...(next.settings || {}),
                      spreadsheetId:
                        next.settings?.spreadsheetId ||
                        latestStateRef.current.settings.spreadsheetId ||
                        '',
                    };
                    const restored = {
                      ...next,
                      chitFunds: Array.isArray(next.chitFunds) ? next.chitFunds : [],
                      bonds: Array.isArray(next.bonds) ? next.bonds : [],
                      settings: mergedSettings,
                    };
                    await commitState(() => restored);
                    showToast('Backup restored to Google Sheets');
                  }}
                  onClearSection={async (section) => {
                    await commitState((prev) => ({
                      ...prev,
                      transactions: section === 'transactions' ? [] : prev.transactions,
                      loans: section === 'loans' ? [] : prev.loans,
                      reminders: section === 'reminders' ? [] : prev.reminders,
                      milkUsers: section === 'farm' ? [] : prev.milkUsers,
                      animalLogs: section === 'farm' ? [] : prev.animalLogs,
                      hatchingTracker: section === 'farm' ? [] : prev.hatchingTracker,
                      budgets: section === 'budgets' ? {} : prev.budgets,
                      settings:
                        section === 'budgets'
                          ? { ...prev.settings, familyBudgets: {}, memberBudgets: {} }
                          : prev.settings,
                      portfolio: section === 'portfolio' ? [] : prev.portfolio,
                      mfPortfolio: section === 'portfolio' ? [] : prev.mfPortfolio,
                      etfPortfolio: section === 'portfolio' ? [] : prev.etfPortfolio,
                      chitFunds: section === 'portfolio' ? [] : prev.chitFunds || [],
                      bonds: section === 'portfolio' ? [] : prev.bonds || [],
                    }));
                    showToast(`Cleared ${section} data in Google Sheets`);
                  }}
                  goToTab={goToTab}
                />
              )}

              {tab === 'settings' && (
                <SettingsView
                  state={scopedState}
                  userRole={userRole}
                  realUserRole={realUserRole}
                  userEmail={activePreviewEmail || userEmail}
                  allowedModules={allowedModules}
                  previewUserEmail={activePreviewEmail}
                  onSetPreviewUser={(email) => {
                    setPreviewUserEmail(email);
                    showToast(email ? `Previewing access as ${email}` : `Returned to ${ownerDisplayName(state.settings)} access`);
                  }}
                  googleTokenReady={googleTokenReady}
                  sheetConnectError={sheetConnectError}
                  availableSheets={availableSheets}
                  syncAudit={syncAudit}
                  sheetBusy={authLoading || sheetBusy}
                  offlineQueueCount={offlineQueueCount}
                  onRetryOfflineSync={() => void flushOfflineQueue()}
                  pendingCount={pendingCount}
                  onSignInGoogle={handleGoogleSignIn}
                  onUpdateOAuthClientId={(clientId) => {
                    const saved = setCustomGoogleOAuthClientId(clientId);
                    setSheetConnectError('');
                    showToast(`Updated Google OAuth Client ID (${saved.slice(0, 18)}...)`);
                  }}
                  onSignOutGoogle={handleGoogleSignOut}
                  onSyncPush={handleSyncPush}
                  onSyncPull={handleSyncPull}
                  onAuditSync={handleAuditSync}
                  onReconcileSyncAll={handleReconcileSyncAll}
                  onCreateSheet={handleCreateSheet}
                  onLinkSpreadsheet={handleLinkAndPullSheet}
                  onRefreshSheets={async () => {
                    await refreshAvailableSheets();
                  }}
                  onBackupDrive={handleBackupDrive}
                  onUpdateSettings={async (settings) => {
                    const prevId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
                    const nextId = extractSpreadsheetId(settings.spreadsheetId);
                    const normalizedSettings = { ...settings, spreadsheetId: nextId };
                    if (nextId && nextId !== prevId) {
                      await handleLinkAndPullSheet(nextId);
                      return;
                    }
                    await commitState((prev) => ({ ...prev, settings: normalizedSettings }));
                    if (nextId) {
                      localStorage.setItem('ledger-spreadsheet-id-v1', nextId);
                    }
                    showToast('Settings saved');
                  }}
                  onImportFullBackup={async (next) => {
                    const mergedSettings = {
                      ...DEFAULT_SETTINGS,
                      ...(next.settings || {}),
                      spreadsheetId:
                        next.settings?.spreadsheetId ||
                        latestStateRef.current.settings.spreadsheetId ||
                        '',
                    };
                    const restored = {
                      ...next,
                      chitFunds: Array.isArray(next.chitFunds) ? next.chitFunds : [],
                      bonds: Array.isArray(next.bonds) ? next.bonds : [],
                      settings: mergedSettings,
                    };
                    await commitState(() => restored);
                    showToast('Backup restored to Google Sheets');
                  }}
                  onClearSection={async (section) => {
                    await commitState((prev) => ({
                      ...prev,
                      transactions: section === 'transactions' ? [] : prev.transactions,
                      loans: section === 'loans' ? [] : prev.loans,
                      reminders: section === 'reminders' ? [] : prev.reminders,
                      milkUsers: section === 'farm' ? [] : prev.milkUsers,
                      animalLogs: section === 'farm' ? [] : prev.animalLogs,
                      hatchingTracker: section === 'farm' ? [] : prev.hatchingTracker,
                      budgets: section === 'budgets' ? {} : prev.budgets,
                      settings:
                        section === 'budgets'
                          ? { ...prev.settings, familyBudgets: {}, memberBudgets: {} }
                          : prev.settings,
                      portfolio: section === 'portfolio' ? [] : prev.portfolio,
                      mfPortfolio: section === 'portfolio' ? [] : prev.mfPortfolio,
                      etfPortfolio: section === 'portfolio' ? [] : prev.etfPortfolio,
                      chitFunds: section === 'portfolio' ? [] : prev.chitFunds || [],
                      bonds: section === 'portfolio' ? [] : prev.bonds || [],
                    }));
                    showToast(`Cleared ${section} data in Google Sheets`);
                  }}
                  goToTab={goToTab}
                />
              )}
              </Suspense>
            </WorkspaceErrorBoundary>
          </div>
        </main>
      </div>

      <nav
        aria-label="Mobile Navigation"
        className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 dark:bg-[#131C2B]/95 backdrop-blur-xs border-t border-[#E4DDD0] dark:border-[#27354A] px-2 py-1.5 grid grid-cols-5"
      >
        {mobileBottomKeys.map((key) => {
          const item = sidebarItems.find((s) => s.key === key) || sidebarItems[0];
          const Icon = item.icon;
          const active = tab === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => goToTab(key)}
              className={`flex flex-col items-center justify-center py-1 rounded-lg text-[11px] leading-tight font-semibold transition-colors ${
                active ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#535E70] dark:text-[#A6B3C6]'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" />
              <span className="truncate max-w-[64px]">{item.mobileLabel || item.label.split(' ')[0]}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
