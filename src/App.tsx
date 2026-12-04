import React, { Component, useEffect, useRef, useState } from 'react';
import {
  Bell,
  Check,
  Compass,
  CreditCard,
  Eye,
  Home,
  Landmark,
  List,
  Menu,
  Moon,
  PiggyBank,
  Plus,
  ShieldAlert,
  ShoppingBasket,
  Sprout,
  Sun,
  TrendingUp,
} from 'lucide-react';
import type {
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
  ownerDisplayName,
} from './lib/defaults';
import { fmtDateHuman, formatINR, formatPaymentMetaNote, todayISO, uid } from './lib/ledgerMath';
import { clearOfflineCache } from './lib/offlineCache';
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
} from './lib/googleSheets';
import { DashboardView } from './components/DashboardView';
import { AddTransactionView } from './components/AddTransactionView';
import { TransactionsView } from './components/TransactionsView';
import {
  BudgetsView,
  CardsView,
  InsuranceTransportView,
  LoansView,
  RemindersView,
} from './components/MoneyToolsViews';
import { AnimalRegisterView, FarmView, HatchingView } from './components/FarmViews';
import { AssistView, ImportStatementView, WeeklyPlannerView } from './components/AssistAndImportViews';
import { GroceryListView, DailyWorkView } from './components/HouseholdExtrasViews';
import { InvestmentsView, MarketWorkspaceView } from './components/MarketWorkspaceView';
import {
  DeletedRecordsView,
  FamilyMembersView,
  MoreHubView,
  NotificationsView,
} from './components/MoreAndSettingsView';
import { GoogleSignInButton } from './components/ui';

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

function parseQuickEntryText(text: string, settings: LedgerSettings, userEmail: string, userRole: UserRole): Transaction | null {
  const cleaned = text.trim();
  if (!cleaned) return null;
  const amountMatch = cleaned.match(/(\d+(?:\.\d{1,2})?)/);
  if (!amountMatch) return null;
  const amount = Number(amountMatch[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;

  const rest = cleaned.replace(amountMatch[0], ' ').replace(/\s+/g, ' ').trim();
  const lower = rest.toLowerCase();

  let type: Transaction['type'] = 'Expense';
  if (/(salary|income|received|dividend|refund|milk sale|egg sale)/.test(lower)) type = 'Income';
  else if (/(sip|mutual fund|etf|stock|invest)/.test(lower)) type = 'Investment';
  else if (/(emi|loan)/.test(lower)) type = 'Loan Payment';
  else if (/transfer/.test(lower)) type = 'Transfer';

  const catList = type === 'Income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  const matchedCat = catList.find((c) => lower.includes(c.toLowerCase()));
  const category =
    matchedCat ||
    (lower.includes('grocer') || lower.includes('veg') || lower.includes('milk')
      ? 'Groceries'
      : lower.includes('fuel') || lower.includes('petrol') || lower.includes('diesel')
        ? 'Fuel'
        : catList[0] || 'Other');

  const allMethods = [...settings.banks, ...settings.cards.map((c) => c.name), 'Cash', 'UPI'];
  const matchedMethod = allMethods.find((m) => lower.includes(m.toLowerCase().replace(' credit card', '')));
  const paymentMethod = matchedMethod || (lower.includes('upi') ? 'UPI' : lower.includes('card') ? (settings.cards[0]?.name || 'Cash') : 'Cash');

  return {
    id: uid(),
    date: todayISO(),
    type,
    category,
    subcategory: rest || category,
    paymentMethod,
    amount,
    notes: `Quick entry: "${cleaned}"`,
    addedBy: userEmail || settings.ownerEmail,
    timestamp: new Date().toISOString(),
    approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
    visibility: 'Household',
    loanId: '',
    status: 'active',
    version: 1,
    updatedAt: new Date().toISOString(),
  };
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
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<LedgerState>(state);

  useEffect(() => {
    latestStateRef.current = state;
  }, [state]);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    localStorage.setItem('ledger-theme-v2', theme);
  }, [theme]);

  const showToast = (text: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ text, tone });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToast(null);
      toastTimerRef.current = null;
    }, 4500);
  };

  useEffect(() => {
    localStorage.removeItem('ledger-access-seeded-v1');
    void clearOfflineCache();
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
    if (next !== 'transactions') setCardFilter('');
    setTab(next);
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

  const commitState = async (updater: (prev: LedgerState) => LedgerState): Promise<void> => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = extractSpreadsheetId(latestStateRef.current.settings.spreadsheetId);
    if (!token) {
      setGoogleTokenReady(false);
      const msg = 'Google Sheets is not connected. Sign in with Google Sheets first.';
      showToast(`Error: ${msg}`, 'err');
      throw new Error(msg);
    }
    if (!targetSheetId) {
      const msg = 'No Google Spreadsheet ID linked. Create a new Google Sheet or link an existing Spreadsheet ID in More & Sync.';
      showToast(`Error: ${msg}`, 'err');
      throw new Error(msg);
    }
    const next = updater(latestStateRef.current);
    try {
      await syncLedgerToGoogleSheet(token, targetSheetId, next);
      latestStateRef.current = next;
      setState(next);
      showToast('Saved directly to Google Sheets');
    } catch (err) {
      handleWorkspaceApiError(err);
      const msg = err instanceof Error ? err.message : 'Google Sheets write failed';
      showToast(`Error: ${msg}. Entry was not saved.`, 'err');
      throw err instanceof Error ? err : new Error(msg);
    }
  };

  const handleGoogleSignIn = async (mode: 'auto' | 'gis' | 'firebase' = 'auto') => {
    setAuthLoading(true);
    setSheetConnectError('');
    try {
      const session = await signInWithGoogleWorkspace(false, mode);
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
          const skippedSum = audit.tabs.reduce((s, t) => s + t.skippedRows, 0);
          const extraNote = skippedSum > 0 || audit.extraTabs.some((e) => e.nonEmptyRows > 0)
            ? ` (Check More & Sync for ${skippedSum} skipped rows / extra sheet tabs)`
            : '';
          showToast(
            autoDiscovered
              ? `Connected as ${session.user.email || 'Google user'} and loaded your Drive sheet${extraNote}`
              : `Connected as ${session.user.email || 'Google user'} and synced Google Sheet${extraNote}`
          );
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
      latestStateRef.current = result.state;
      setState(result.state);
      setSyncAudit(result.audit);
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
    if (mf.valuationMode === 'actual') return mf;
    const nextUnits = Math.max(0, (Number(mf.units) || 0) + deltaUnits);
    const nextInvested = Math.max(0, (Number(mf.invested) || 0) + deltaInvested);
    const nextAvg = nextUnits > 0 ? nextInvested / nextUnits : mf.avgCost || navOverride || 0;
    const live = navOverride && navOverride > 0 ? navOverride : mf.livePrice > 0 ? mf.livePrice : nextAvg;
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
      updatedAt: todayISO(),
    };
  };

  const addTransaction = (tx: Transaction) =>
    commitState((prev) => {
      let nextMf = prev.mfPortfolio;
      if (tx.mfId && tx.approvalStatus === 'approved') {
        const isSwp = String(tx.category || '').trim().toLowerCase() === 'mutual fund swp';
        const sign = isSwp ? -1 : 1;
        nextMf = prev.mfPortfolio.map((m) => {
          if (m.id !== tx.mfId) return m;
          const nav = m.livePrice > 0 ? m.livePrice : m.avgCost;
          const units = nav > 0 ? (Number(tx.amount) || 0) / nav : 0;
          return applyMfDelta(m, sign * (Number(tx.amount) || 0), sign * units, nav);
        });
      }
      return {
        ...prev,
        transactions: [tx, ...prev.transactions],
        mfPortfolio: nextMf,
      };
    });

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
    showToast('Transaction moved to Deleted Records archive');
  };

  const approveTransaction = (txId: string, approved: boolean) =>
    commitState((prev) => {
      const target = prev.transactions.find((t) => t.id === txId);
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
    await commitState((prev) => {
      const target = prev.transactions.find((t) => t.id === txId);
      const nextTx = target ? { ...target, ...patch } : null;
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
        transactions: prev.transactions.map((t) =>
          t.id === txId
            ? {
                ...t,
                ...patch,
                approvalStatus: 'approved',
                reviewedBy: userEmail || prev.settings.ownerEmail,
                reviewedAt: new Date().toISOString(),
              }
            : t
        ),
        mfPortfolio: nextMf,
      };
    });
    showToast('Family transaction approved');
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
      let nextDeleted = prev.deletedRecords;
      let nextSettings = prev.settings;

      if (approve) {
        if (action === 'add_loan') {
          nextLoans = [...prev.loans, parsed as unknown as Loan];
        } else if (action === 'update_loan') {
          const upd = parsed as unknown as Loan;
          nextLoans = prev.loans.map((l) => (l.id === upd.id ? upd : l));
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
        } else if (action === 'delete_budget') {
          const scope = String(parsed.scope || 'home');
          const cat = String(parsed.category || '');
          if (cat) {
            if (scope === 'family') {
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

    await addTransaction({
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
    showToast(
      userRole === 'owner'
        ? `Recorded ${category} (${formatINR(details.amount)}) on ${fmtDateHuman(paymentDate)} for ${loan.name}`
        : `Submitted ${category} (${formatINR(details.amount)}) for ${ownerDisplayName(state.settings)} approval`
    );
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

    showToast(
      userRole === 'owner'
        ? `Recorded ${category} (${formatINR(details.amount)}) on ${fmtDateHuman(paymentDate)} for ${mf.name}`
        : `Submitted ${category} (${formatINR(details.amount)}) for ${ownerDisplayName(state.settings)} approval`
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
      await commitState((prev) => ({
        ...prev,
        transactions: [parsed as Transaction, ...prev.transactions],
        deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
      }));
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
        portfolio: [parsed as PortfolioItem, ...prev.portfolio],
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
    icon: React.ComponentType<{ className?: string }>;
    ownerOnly?: boolean;
    badge?: number;
  }> = [
    { key: 'assist', label: 'Daily Assist', icon: Bell, ownerOnly: true },
    { key: 'dashboard', label: 'Dashboard', icon: Home },
    { key: 'add', label: 'Add Entry', icon: Plus },
    { key: 'transactions', label: 'Transactions', icon: List, ownerOnly: true },
    { key: 'groceryList', label: 'Grocery List', icon: ShoppingBasket },
    { key: 'budgets', label: 'Budgets', icon: PiggyBank, ownerOnly: true },
    { key: 'loans', label: 'Loans', icon: Landmark },
    { key: 'cards', label: 'Credit Cards', icon: CreditCard, ownerOnly: true },
    { key: 'reminders', label: 'Reminders', icon: Bell, ownerOnly: true },
    { key: 'insurance', label: 'Insurance', icon: Landmark, ownerOnly: true },
    { key: 'transport', label: 'Transportation', icon: Compass },
    { key: 'farm', label: 'Farm', icon: Sprout },
    { key: 'animals', label: 'Animals', icon: Sprout },
    { key: 'hatching', label: 'Hatching', icon: Bell },
    { key: 'dailyWork', label: 'Daily Work', icon: Check, ownerOnly: true },
    { key: 'planner', label: 'Weekly Planner', icon: List, ownerOnly: true },
    { key: 'investments', label: 'Investments', icon: TrendingUp, ownerOnly: true },
    { key: 'itos', label: 'Market (ITOS)', icon: Compass, ownerOnly: true },
    { key: 'notifications', label: 'Approvals & Alerts', icon: Bell, ownerOnly: true, badge: pendingCount },
    { key: 'more', label: 'More & Sync', icon: Menu },
  ];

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
          { key: 'transactions' as TabKey, label: 'Log' },
          { key: 'loans' as TabKey, label: 'Loans' },
          { key: 'farm' as TabKey, label: 'Farm' },
          { key: 'itos' as TabKey, label: 'Market' },
        ]
      : [
          { key: 'dashboard' as TabKey, label: 'Dashboard' },
          { key: 'loans' as TabKey, label: 'Loans' },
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
    <div className="min-h-screen flex flex-col bg-[#FAF8F3] dark:bg-[#0D131E] text-[#192231] dark:text-[#EEF2F7] transition-colors">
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
              const active = tab === item.key;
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

        <main className="flex-1 min-w-0 p-4 sm:p-6 lg:p-8 pb-24 lg:pb-12">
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
                className={`mb-5 px-4 py-2.5 rounded-lg border text-xs font-semibold ${
                  toast.tone === 'err'
                    ? 'bg-[#FCEAEA] dark:bg-[#2B171B] border-[#B83B3B]/30 text-[#B83B3B] dark:text-[#EA7373]'
                    : 'bg-[#E9F3ED] dark:bg-[#142A21] border-[#2F6647]/30 text-[#2F6647] dark:text-[#57B67D]'
                }`}
              >
                {toast.text}
              </div>
            )}

            <WorkspaceErrorBoundary key={tab} onReset={() => goToTab('dashboard')}>
              {tab === 'dashboard' && (
                <DashboardView
                  state={scopedState}
                  userRole={userRole}
                  allowedModules={allowedModules}
                  goToTab={goToTab}
                />
              )}

              {tab === 'add' && (
                <AddTransactionView
                  settings={scopedState.settings}
                  loans={scopedState.loans}
                  mfPortfolio={scopedState.mfPortfolio}
                  transactions={scopedState.transactions}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  onAddTransaction={addTransaction}
                />
              )}

              {(tab === 'transactions' || tab === 'ownerExpenses' || tab === 'commonExpenses') && (
                <TransactionsView
                  transactions={scopedState.transactions}
                  userRole={userRole}
                  scope={tab === 'ownerExpenses' ? 'owner' : tab === 'commonExpenses' ? 'common' : 'all'}
                  initialPaymentFilter={cardFilter}
                  onDeleteTransaction={deleteTransaction}
                  onRequestDeleteTransaction={(tx) =>
                    queueApprovalRequest('delete_transaction', tx.id, {
                      txId: tx.id,
                      name: `${tx.category} (${formatINR(tx.amount)} · ${tx.date})`,
                    })
                  }
                  onApproveTransaction={approveTransaction}
                  onGoAdd={() => goToTab('add')}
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

              {tab === 'budgets' && (
                <BudgetsView
                  budgets={scopedState.budgets}
                  familyBudgets={scopedState.settings.familyBudgets || {}}
                  transactions={scopedState.transactions}
                  userRole={userRole}
                  onSaveBudgets={async (next) => {
                    await commitState((prev) => ({ ...prev, budgets: next }));
                    showToast('Home budgets updated');
                  }}
                  onSaveFamilyBudgets={async (familyBudgets) => {
                    await commitState((prev) => ({ ...prev, settings: { ...prev.settings, familyBudgets } }));
                    showToast('Family budgets updated');
                  }}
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
                    await commitState((prev) => ({ ...prev, loans: [...prev.loans, loan] }));
                    showToast(`Added loan "${loan.name}"`);
                  }}
                  onUpdateLoan={async (updated) => {
                    await commitState((prev) => ({
                      ...prev,
                      loans: prev.loans.map((l) => (l.id === updated.id ? updated : l)),
                    }));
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
                      return {
                        ...prev,
                        loans: nextLoans,
                        transactions: settlementTx ? [settlementTx, ...prev.transactions] : prev.transactions,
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
                    await commitState((prev) => ({
                      ...prev,
                      loans: prev.loans.filter((l) => l.id !== loan.id),
                      deletedRecords: [archive, ...prev.deletedRecords],
                    }));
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
                  policies={state.settings.insurancePolicies as InsurancePolicy[]}
                  bookings={state.settings.transportBookings as TransportBooking[]}
                  onSavePolicies={(insurancePolicies) =>
                    commitState((prev) => ({ ...prev, settings: { ...prev.settings, insurancePolicies } }))
                  }
                  onSaveBookings={(transportBookings) =>
                    commitState((prev) => ({ ...prev, settings: { ...prev.settings, transportBookings } }))
                  }
                  onQueueApproval={queueApprovalRequest}
                  onLogTransportExpense={async (booking) => {
                    await addTransaction({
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
                    showToast('Logged transport booking as Weekend Transport expense');
                  }}
                />
              )}

              {tab === 'farm' && (
                <FarmView
                  transactions={scopedState.transactions}
                  milkUsers={scopedState.milkUsers}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  onAddTransaction={async (tx) => {
                    await addTransaction(tx);
                    showToast('Farm activity recorded');
                  }}
                  onSaveMilkUsers={(milkUsers) => commitState((prev) => ({ ...prev, milkUsers }))}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'animals' && (
                <AnimalRegisterView
                  transactions={scopedState.transactions}
                  animalLogs={scopedState.animalLogs}
                  userRole={userRole}
                  onUpdateAnimalTransaction={async (txId, updates) => {
                    await commitState((prev) => ({
                      ...prev,
                      transactions: prev.transactions.map((t) => (t.id === txId ? { ...t, ...updates } : t)),
                    }));
                    showToast('Animal register record updated');
                  }}
                  onSaveAnimalLogs={(animalLogs) => commitState((prev) => ({ ...prev, animalLogs }))}
                />
              )}

              {tab === 'hatching' && (
                <HatchingView
                  records={scopedState.hatchingTracker}
                  userRole={userRole}
                  onSaveRecords={(hatchingTracker) => commitState((prev) => ({ ...prev, hatchingTracker }))}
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
                  onRecordLoanPayment={recordLoanPayment}
                  onRecordMFPayment={recordMFPayment}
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
                    showToast('Updated Weekly Planner in Google Sheets');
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
                  onImportTransactions={async (txs) => {
                    await commitState((prev) => ({ ...prev, transactions: [...txs, ...prev.transactions] }));
                    showToast(`Imported ${txs.length} transactions`);
                  }}
                />
              )}

              {tab === 'investments' && (
                <InvestmentsView
                  state={state}
                  userEmail={effectiveUserEmail}
                  userRole={userRole}
                  onUpdatePortfolio={(portfolio) => commitState((prev) => ({ ...prev, portfolio }))}
                  onUpdateMF={(mfPortfolio) => commitState((prev) => ({ ...prev, mfPortfolio }))}
                  onUpdateETF={(etfPortfolio) => commitState((prev) => ({ ...prev, etfPortfolio }))}
                  onRecordMFPayment={recordMFPayment}
                  onUpdateMFTransaction={updateMFTransaction}
                  onDeleteMFTransaction={deleteMFTransaction}
                  onOpenMarketWorkspace={() => goToTab('itos')}
                />
              )}

              {tab === 'itos' && (
                <MarketWorkspaceView
                  state={state}
                  onSyncBrokerHoldings={async (incoming) => {
                    await commitState((prev) => {
                      const existingMap = new Map<string, (typeof incoming)[number]>(
                        prev.portfolio.map((item) => [`${item.exchange}:${item.symbol}`.toUpperCase(), item])
                      );
                      for (const row of incoming) {
                        const k = `${row.exchange}:${row.symbol}`.toUpperCase();
                        const old = existingMap.get(k);
                        existingMap.set(k, old ? { ...old, ...row, id: old.id, _formulas: undefined } : row);
                      }
                      return { ...prev, portfolio: Array.from(existingMap.values()) };
                    });
                    showToast(`Synced ${incoming.length} live holdings from broker`);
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
                  offlineQueueCount={0}
                  pendingCount={pendingCount}
                  theme={theme}
                  onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  onQuickAdd={async (text) => {
                    const tx = parseQuickEntryText(text, state.settings, effectiveUserEmail, userRole);
                    if (!tx) {
                      const msg = 'Include an amount in Quick Entry (e.g. "450 groceries upi")';
                      showToast(msg, 'err');
                      throw new Error(msg);
                    }
                    await addTransaction(tx);
                    showToast(`Quick added ${tx.type}: ${tx.category} (${tx.amount})`);
                  }}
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
                    const restored = { ...next, settings: mergedSettings };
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
                          ? { ...prev.settings, familyBudgets: {} }
                          : prev.settings,
                      portfolio: section === 'portfolio' ? [] : prev.portfolio,
                      mfPortfolio: section === 'portfolio' ? [] : prev.mfPortfolio,
                      etfPortfolio: section === 'portfolio' ? [] : prev.etfPortfolio,
                    }));
                    showToast(`Cleared ${section} data in Google Sheets`);
                  }}
                  goToTab={goToTab}
                />
              )}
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
              className={`flex flex-col items-center justify-center py-1 rounded-lg text-[10px] font-semibold transition-colors ${
                active ? 'text-[#2F6647] dark:text-[#57B67D]' : 'text-[#535E70] dark:text-[#A6B3C6]'
              }`}
            >
              <Icon className="w-4 h-4 mb-0.5" />
              <span className="truncate max-w-[64px]">{item.label.split(' ')[0]}</span>
            </button>
          );
        })}
      </nav>
    </div>
  );
}
