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
  InsurancePolicy,
  LedgerSettings,
  LedgerState,
  Loan,
  PendingApproval,
  Reminder,
  TabKey,
  Transaction,
  TransportBooking,
  UserRole,
} from './types/ledger';
import {
  DEFAULT_LOANS,
  DEFAULT_SETTINGS,
  DEFAULT_SPREADSHEET_ID,
  EXPENSE_CATEGORIES,
  filterStateForUser,
  getEffectiveAllowedModules,
  INCOME_CATEGORIES,
  INITIAL_LEDGER_STATE,
  isAuthorizedUserEmail,
  mergeLedgerStates,
} from './lib/defaults';
import { formatINR, todayISO, uid } from './lib/ledgerMath';
import {
  clearOfflineMutationQueue,
  enqueueOfflineMutation,
  getOfflineMutationCount,
  loadCachedLedgerState,
  saveCachedLedgerState,
} from './lib/offlineCache';
import {
  getWorkspaceAccessToken,
  initGoogleAuthListener,
  signInWithGoogleWorkspace,
  signOutGoogleWorkspace,
} from './lib/firebaseAuth';
import {
  createHouseholdSpreadsheet,
  loadLedgerFromGoogleSheet,
  syncLedgerToGoogleSheet,
  uploadBackupToGoogleDrive,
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
  const [state, setState] = useState<LedgerState>(INITIAL_LEDGER_STATE);
  const [hydrated, setHydrated] = useState(false);
  const [tab, setTab] = useState<TabKey>('dashboard');
  const [cardFilter, setCardFilter] = useState('');
  const [userEmail, setUserEmail] = useState<string>('');
  const [previewUserEmail, setPreviewUserEmail] = useState<string>('');
  const [googleTokenReady, setGoogleTokenReady] = useState(false);
  const [authLoading, setAuthLoading] = useState(false);
  const [offlineCount, setOfflineCount] = useState(0);
  const [theme, setTheme] = useState<'light' | 'dark'>(() =>
    localStorage.getItem('ledger-theme-v2') === 'dark' ? 'dark' : 'light'
  );
  const [toast, setToast] = useState<{ text: string; tone: 'ok' | 'err' } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const latestStateRef = useRef<LedgerState>(state);
  const hasPulledRemoteRef = useRef<boolean>(false);
  const autoSyncTimerRef = useRef<number | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const syncPendingRef = useRef<boolean>(false);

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
    }, 4000);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
      if (autoSyncTimerRef.current !== null) {
        window.clearTimeout(autoSyncTimerRef.current);
      }
    };
  }, []);

  const realUserRole: UserRole =
    !userEmail || userEmail.trim().toLowerCase() === state.settings.ownerEmail.trim().toLowerCase()
      ? 'owner'
      : 'family';
  const isAuthorized = !userEmail || isAuthorizedUserEmail(userEmail, state.settings);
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
    let active = true;
    (async () => {
      const cached = await loadCachedLedgerState();
      const qCount = await getOfflineMutationCount();
      if (!active) return;
      if (cached && Array.isArray(cached.transactions)) {
        let nextCached = cached;
        const patchedSettings = { ...DEFAULT_SETTINGS, ...(cached.settings || {}) };
        let settingsChanged = false;
        if (!patchedSettings.spreadsheetId) {
          patchedSettings.spreadsheetId = DEFAULT_SPREADSHEET_ID;
          settingsChanged = true;
        }
        if (
          (!Array.isArray(cached.settings?.accessEmails) || cached.settings.accessEmails.length === 0) &&
          !localStorage.getItem('ledger-access-seeded-v1')
        ) {
          patchedSettings.accessEmails = DEFAULT_SETTINGS.accessEmails;
          localStorage.setItem('ledger-access-seeded-v1', '1');
          settingsChanged = true;
        }
        if (settingsChanged) {
          nextCached = { ...cached, settings: patchedSettings };
        }
        latestStateRef.current = nextCached;
        setState(nextCached);
      } else {
        localStorage.setItem('ledger-access-seeded-v1', '1');
      }
      setOfflineCount(qCount);
      setHydrated(true);
    })();
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!hydrated) return;
    saveCachedLedgerState(state);
  }, [state, hydrated]);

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
        hasPulledRemoteRef.current = false;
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

  const flushAutoSyncToSheet = async () => {
    if (syncInFlightRef.current) {
      syncPendingRef.current = true;
      return;
    }
    const token = getWorkspaceAccessToken();
    const targetSheetId = latestStateRef.current.settings.spreadsheetId;
    if (!token || !targetSheetId) {
      return;
    }
    syncInFlightRef.current = true;
    try {
      if (!hasPulledRemoteRef.current) {
        const remote = await loadLedgerFromGoogleSheet(
          token,
          targetSheetId,
          latestStateRef.current.settings
        );
        const merged = mergeLedgerStates(remote, latestStateRef.current, true);
        latestStateRef.current = merged;
        setState(merged);
        hasPulledRemoteRef.current = true;
      }
      await syncLedgerToGoogleSheet(token, targetSheetId, latestStateRef.current);
      await clearOfflineMutationQueue();
      setOfflineCount(0);
    } catch (err) {
      showToast(
        err instanceof Error
          ? `Saved locally — Sheet sync pending: ${err.message}`
          : 'Saved locally — Google Sheet sync pending',
        'err'
      );
    } finally {
      syncInFlightRef.current = false;
      if (syncPendingRef.current) {
        syncPendingRef.current = false;
        void flushAutoSyncToSheet();
      }
    }
  };

  const scheduleAutoSyncToSheet = (delayMs = 700) => {
    if (autoSyncTimerRef.current !== null) {
      window.clearTimeout(autoSyncTimerRef.current);
    }
    autoSyncTimerRef.current = window.setTimeout(() => {
      autoSyncTimerRef.current = null;
      void flushAutoSyncToSheet();
    }, delayMs);
  };

  const commitState = async (updater: (prev: LedgerState) => LedgerState, queueNote = 'Workspace update') => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = latestStateRef.current.settings.spreadsheetId;
    if (!token || !targetSheetId || targetSheetId === DEFAULT_SPREADSHEET_ID) {
      showToast('Error: Google Sheets is not connected. Every single entry requires an active Google Sheets connection and Spreadsheet ID.', 'err');
      throw new Error('Google Sheets is not connected. Single entry requires Google Sheets connection.');
    }
    const next = updater(latestStateRef.current);
    try {
      await syncLedgerToGoogleSheet(token, targetSheetId, next);
      latestStateRef.current = next;
      setState(next);
      await clearOfflineMutationQueue();
      setOfflineCount(0);
      showToast('Entry saved and synced to Google Sheets');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Google Sheets sync failed';
      showToast(`Error: ${msg}. Entry blocked.`, 'err');
      throw err;
    }
  };

  const handleGoogleSignIn = async () => {
    setAuthLoading(true);
    try {
      const session = await signInWithGoogleWorkspace();
      setUserEmail(session.user.email || '');
      setGoogleTokenReady(Boolean(session.accessToken));
      hasPulledRemoteRef.current = false;
      showToast(`Connected as ${session.user.email}`);
      const targetSheetId = latestStateRef.current.settings.spreadsheetId || DEFAULT_SPREADSHEET_ID;
      if (session.accessToken && targetSheetId) {
        const qCount = await getOfflineMutationCount();
        const remote = await loadLedgerFromGoogleSheet(
          session.accessToken,
          targetSheetId,
          latestStateRef.current.settings
        );
        const merged = mergeLedgerStates(remote, latestStateRef.current, qCount > 0);
        latestStateRef.current = merged;
        setState(merged);
        hasPulledRemoteRef.current = true;
        if (qCount > 0) {
          await syncLedgerToGoogleSheet(session.accessToken, targetSheetId, merged);
          await clearOfflineMutationQueue();
          setOfflineCount(0);
          showToast('Merged offline updates and saved to Google Sheets');
        } else {
          showToast('Synced workspace from Google Sheets');
        }
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Google sign-in failed', 'err');
    } finally {
      setAuthLoading(false);
    }
  };

  const handleGoogleSignOut = async () => {
    await signOutGoogleWorkspace();
    setUserEmail('');
    setPreviewUserEmail('');
    setGoogleTokenReady(false);
    hasPulledRemoteRef.current = false;
    showToast('Signed out of Google Workspace');
  };

  const handleSyncPull = async () => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = latestStateRef.current.settings.spreadsheetId;
    if (!token || !targetSheetId) {
      showToast('Connect Google Sheets and set a Spreadsheet ID first.', 'err');
      return;
    }
    try {
      const qCount = await getOfflineMutationCount();
      const remote = await loadLedgerFromGoogleSheet(token, targetSheetId, latestStateRef.current.settings);
      const merged = mergeLedgerStates(remote, latestStateRef.current, qCount > 0);
      latestStateRef.current = merged;
      setState(merged);
      hasPulledRemoteRef.current = true;
      if (qCount > 0) {
        await syncLedgerToGoogleSheet(token, targetSheetId, merged);
        await clearOfflineMutationQueue();
        setOfflineCount(0);
        showToast('Pulled Google Sheet and merged your pending offline changes');
      } else {
        showToast('Pulled latest ledger data from Google Sheets');
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sheet pull failed', 'err');
    }
  };

  const handleSyncPush = async () => {
    const token = getWorkspaceAccessToken();
    const targetSheetId = latestStateRef.current.settings.spreadsheetId;
    if (!token || !targetSheetId) {
      showToast('Connect Google Sheets and set a Spreadsheet ID first.', 'err');
      return;
    }
    try {
      if (!hasPulledRemoteRef.current) {
        const remote = await loadLedgerFromGoogleSheet(token, targetSheetId, latestStateRef.current.settings);
        const merged = mergeLedgerStates(remote, latestStateRef.current, true);
        latestStateRef.current = merged;
        setState(merged);
        hasPulledRemoteRef.current = true;
      }
      await syncLedgerToGoogleSheet(token, targetSheetId, latestStateRef.current);
      await clearOfflineMutationQueue();
      setOfflineCount(0);
      showToast('Pushed workspace changes to Google Sheets');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sheet push failed', 'err');
    }
  };

  const handleCreateSheet = async () => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      showToast('Sign in with Google first.', 'err');
      return;
    }
    try {
      const newId = await createHouseholdSpreadsheet(token, 'Ledger Household Finance');
      const nextState: LedgerState = {
        ...latestStateRef.current,
        settings: { ...latestStateRef.current.settings, spreadsheetId: newId },
      };
      await syncLedgerToGoogleSheet(token, newId, nextState);
      latestStateRef.current = nextState;
      setState(nextState);
      hasPulledRemoteRef.current = true;
      await clearOfflineMutationQueue();
      setOfflineCount(0);
      showToast(`Created Google Sheet (${newId.slice(0, 8)}...) and synced data`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Could not create spreadsheet', 'err');
    }
  };

  const handleBackupDrive = async () => {
    const token = getWorkspaceAccessToken();
    if (!token) {
      showToast('Sign in with Google first.', 'err');
      return;
    }
    try {
      const file = await uploadBackupToGoogleDrive(token, latestStateRef.current);
      showToast(`Saved "${file.name}" to Google Drive`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Drive backup failed', 'err');
    }
  };

  const addTransaction = (tx: Transaction) => {
    commitState(
      (prev) => ({ ...prev, transactions: [tx, ...prev.transactions] }),
      `Add ${tx.type} ${tx.category}`
    );
  };

  const deleteTransaction = (tx: Transaction) => {
    if (userRole !== 'owner') {
      queueApprovalRequest('delete_transaction', tx.id, {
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
    commitState(
      (prev) => ({
        ...prev,
        transactions: prev.transactions.filter((t) => t.id !== tx.id),
        deletedRecords: [archive, ...prev.deletedRecords],
      }),
      `Delete transaction ${tx.id}`
    );
    showToast('Transaction moved to Deleted Records archive');
  };

  const approveTransaction = (txId: string, approved: boolean) => {
    commitState(
      (prev) => ({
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
      }),
      `${approved ? 'Approve' : 'Reject'} ${txId}`
    );
  };

  const updateAndApproveTx = (txId: string, patch: Partial<Transaction>) => {
    commitState(
      (prev) => ({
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
      }),
      `Approve tx ${txId}`
    );
    showToast('Family transaction approved');
  };

  const queueApprovalRequest = (action: string, targetId: string, payload: unknown) => {
    const reqItem: PendingApproval = {
      id: uid(),
      target_id: targetId,
      payload: JSON.stringify({ action, ...(typeof payload === 'object' && payload !== null ? payload : {}) }),
      submitted_by: effectiveUserEmail || 'family',
      submitted_at: todayISO(),
      status: 'pending',
    };
    commitState((prev) => ({
      ...prev,
      pendingApprovals: [reqItem, ...prev.pendingApprovals],
    }));
    showToast('Submitted request for Owner approval');
  };

  const resolvePendingApproval = (item: PendingApproval, approve: boolean) => {
    if (userRole !== 'owner') {
      showToast('Only the Owner can approve or reject requests.', 'err');
      return;
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = JSON.parse(item.payload) as Record<string, unknown>;
    } catch {
      // ignore invalid JSON
    }
    const action = String(parsed.action || '');

    commitState((prev) => {
      let nextTransactions = prev.transactions;
      let nextLoans = prev.loans;
      let nextReminders = prev.reminders;
      let nextBudgets = prev.budgets;
      let nextMilkUsers = prev.milkUsers;
      let nextHatching = prev.hatchingTracker;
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
        } else if (action === 'delete_transaction') {
          const id = String(parsed.txId || item.target_id);
          const target = prev.transactions.find((t) => t.id === id);
          if (target) {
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

  const recordLoanPayment = (loan: Loan, amount: number) => {
    addTransaction({
      id: uid(),
      date: todayISO(),
      type: 'Loan Payment',
      category: 'Loan EMI',
      subcategory: loan.name,
      paymentMethod: state.settings.banks[0] || 'ICICI Bank',
      amount,
      notes: 'Recorded from Loans / Assist',
      addedBy: effectiveUserEmail,
      timestamp: new Date().toISOString(),
      approvalStatus: userRole === 'owner' ? 'approved' : 'pending',
      visibility: 'Household',
      loanId: loan.id,
      status: 'active',
      version: 1,
    });
    showToast(`Recorded payment for ${loan.name}`);
  };

  const restoreDeletedRecord = (rec: DeletedRecord) => {
    try {
      const parsed = JSON.parse(rec.recordSnapshot);
      if (rec.entityType === 'Transaction') {
        commitState((prev) => ({
          ...prev,
          transactions: [parsed as Transaction, ...prev.transactions],
          deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
        }));
      } else if (rec.entityType === 'Loan') {
        commitState((prev) => ({
          ...prev,
          loans: [...prev.loans, parsed as Loan],
          deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
        }));
      } else if (rec.entityType === 'Reminder') {
        commitState((prev) => ({
          ...prev,
          reminders: [...prev.reminders, parsed as Reminder],
          deletedRecords: prev.deletedRecords.filter((d) => d.id !== rec.id),
        }));
      }
      showToast('Record restored to active ledger');
    } catch {
      showToast('Unable to parse archived record', 'err');
    }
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
    { key: 'assist', label: 'Daily Assist', icon: Bell, ownerOnly: true },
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
          <div className="w-11 h-11 rounded-xl bg-[#FCEAEA] dark:bg-[#3A1E22] flex items-center justify-center text-[#B83B3B]">
            <ShieldAlert className="w-5 h-5" />
          </div>
          <div className="space-y-1.5">
            <h1 className="font-display text-2xl font-semibold">Access Restricted</h1>
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
              The Google account <strong className="text-[#192231] dark:text-[#EEF2F7] font-mono-num">{userEmail}</strong> is not on the authorized access list for this Household Ledger workspace.
            </p>
            <p className="text-xs text-[#535E70] dark:text-[#A6B3C6] leading-relaxed">
              Ask the household owner (<span className="font-mono-num">{state.settings.ownerEmail}</span>) to grant access to your email under <strong>More &amp; Sync → User-Based Access</strong> or <strong>Family Members</strong>.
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
              <GoogleSignInButton onClick={handleGoogleSignIn} loading={authLoading} label="Connect Sheets" />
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
                  Previewing User Access for <strong className="font-mono-num">{activePreviewEmail}</strong> — Owner private records and restricted sections are hidden.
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

            {toast && (
              <div
                role="status"
                className={`mb-5 px-4 py-2.5 rounded-lg border text-xs font-semibold ${
                  toast.tone === 'err'
                    ? 'bg-[#FCEAEA] border-[#B83B3B]/30 text-[#B83B3B]'
                    : 'bg-[#E9F3ED] border-[#2F6647]/30 text-[#2F6647]'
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
                  onSaveSettings={(settings) => {
                    commitState((prev) => ({ ...prev, settings }), 'Update grocery list');
                  }}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'dailyWork' && (
                <DailyWorkView
                  tasks={scopedState.settings.dailyTasks || []}
                  userRole={userRole}
                  onSaveTasks={(dailyTasks) => {
                    commitState((prev) => ({ ...prev, settings: { ...prev.settings, dailyTasks } }), 'Update daily work');
                  }}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'budgets' && (
                <BudgetsView
                  budgets={scopedState.budgets}
                  familyBudgets={scopedState.settings.familyBudgets || {}}
                  transactions={scopedState.transactions}
                  userRole={userRole}
                  onSaveBudgets={(next) => {
                    commitState((prev) => ({ ...prev, budgets: next }), 'Update home budgets');
                    showToast('Home budgets updated');
                  }}
                  onSaveFamilyBudgets={(familyBudgets) => {
                    commitState(
                      (prev) => ({ ...prev, settings: { ...prev.settings, familyBudgets } }),
                      'Update family budgets'
                    );
                    showToast('Family budgets updated');
                  }}
                  onQueueApproval={queueApprovalRequest}
                />
              )}

              {tab === 'loans' && (
                <LoansView
                  loans={scopedState.loans}
                  transactions={scopedState.transactions}
                  userRole={userRole}
                  onSaveLoan={(loan) => {
                    commitState((prev) => ({ ...prev, loans: [...prev.loans, loan] }), `Add loan ${loan.name}`);
                    showToast(`Added loan "${loan.name}"`);
                  }}
                  onUpdateLoan={(updated) => {
                    commitState(
                      (prev) => ({
                        ...prev,
                        loans: prev.loans.map((l) => (l.id === updated.id ? updated : l)),
                      }),
                      `Update loan ${updated.name}`
                    );
                    showToast(`Updated loan "${updated.name}"`);
                  }}
                  onReorderLoans={(ordered) => {
                    commitState((prev) => ({ ...prev, loans: ordered }), 'Reorder loans');
                  }}
                  onForecloseLoan={(loan, settlementAmount, foreclosureDate) => {
                    commitState(
                      (prev) => ({
                        ...prev,
                        loans: prev.loans.map((l) =>
                          l.id === loan.id
                            ? {
                                ...l,
                                loanStatus: 'Foreclosed',
                                foreclosureAmount: settlementAmount,
                                foreclosureDate,
                              }
                            : l
                        ),
                      }),
                      `Foreclose loan ${loan.name}`
                    );
                    if (settlementAmount > 0) {
                      addTransaction({
                        id: uid(),
                        date: foreclosureDate,
                        type: 'Loan Payment',
                        category: 'Loan EMI',
                        subcategory: `${loan.name} (Foreclosure)`,
                        paymentMethod: state.settings.banks[0] || 'ICICI Bank',
                        amount: settlementAmount,
                        notes: 'Loan foreclosure settlement',
                        addedBy: userEmail || state.settings.ownerEmail,
                        timestamp: new Date().toISOString(),
                        approvalStatus: 'approved',
                        visibility: loan.visibility || 'Household',
                        loanId: loan.id,
                        status: 'active',
                        version: 1,
                      });
                    }
                    showToast(`Foreclosed loan "${loan.name}"`);
                  }}
                  onRestoreDefaults={() => {
                    commitState((prev) => ({ ...prev, loans: DEFAULT_LOANS }), 'Restore default loans');
                    showToast(`Restored ${DEFAULT_LOANS.length} default loans`);
                  }}
                  onRecordPayment={recordLoanPayment}
                  onDeleteLoan={(loan) => {
                    const archive: DeletedRecord = {
                      id: uid(),
                      entityType: 'Loan',
                      deletedAt: todayISO(),
                      deletedBy: userEmail || state.settings.ownerEmail,
                      recordSnapshot: JSON.stringify(loan),
                    };
                    commitState((prev) => ({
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
                  onSaveCards={(cards) => {
                    commitState((prev) => ({ ...prev, settings: { ...prev.settings, cards } }));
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
                  onSaveReminder={(r) => {
                    commitState((prev) => ({ ...prev, reminders: [r, ...prev.reminders] }));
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
                  onLogTransportExpense={(booking) => {
                    addTransaction({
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
                  onAddTransaction={(tx) => {
                    addTransaction(tx);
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
                  onUpdateAnimalTransaction={(txId, updates) => {
                    commitState((prev) => ({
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
                    commitState((prev) => ({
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
                />
              )}

              {tab === 'planner' && (
                <WeeklyPlannerView
                  dietPlan={state.settings.weeklyDietPlan}
                  workPlan={state.settings.weeklyWorkPlan}
                  onSaveWeeklyPlan={(kind, next) => {
                    commitState((prev) => ({
                      ...prev,
                      settings: {
                        ...prev.settings,
                        ...(kind === 'diet' ? { weeklyDietPlan: next } : { weeklyWorkPlan: next }),
                      },
                    }));
                    showToast(`Updated ${kind === 'diet' ? 'Diet' : 'Workout'} schedule`);
                  }}
                  onScheduleReminders={(items: Reminder[]) => {
                    commitState((prev) => ({ ...prev, reminders: [...items, ...prev.reminders] }));
                  }}
                />
              )}

              {tab === 'import' && (
                <ImportStatementView
                  userEmail={userEmail || state.settings.ownerEmail}
                  onImportTransactions={(txs) => {
                    commitState((prev) => ({ ...prev, transactions: [...txs, ...prev.transactions] }));
                    showToast(`Imported ${txs.length} transactions`);
                  }}
                />
              )}

              {tab === 'investments' && (
                <InvestmentsView
                  state={state}
                  onUpdatePortfolio={(portfolio) => commitState((prev) => ({ ...prev, portfolio }))}
                  onUpdateMF={(mfPortfolio) => commitState((prev) => ({ ...prev, mfPortfolio }))}
                  onUpdateETF={(etfPortfolio) => commitState((prev) => ({ ...prev, etfPortfolio }))}
                  onOpenMarketWorkspace={() => goToTab('itos')}
                />
              )}

              {tab === 'itos' && (
                <MarketWorkspaceView
                  state={state}
                  onSyncBrokerHoldings={(incoming) => {
                    commitState((prev) => {
                      const existingMap = new Map<string, (typeof incoming)[number]>(
                        prev.portfolio.map((item) => [`${item.exchange}:${item.symbol}`.toUpperCase(), item])
                      );
                      for (const row of incoming) {
                        const k = `${row.exchange}:${row.symbol}`.toUpperCase();
                        const old = existingMap.get(k);
                        existingMap.set(k, old ? { ...old, ...row, id: old.id } : row);
                      }
                      return { ...prev, portfolio: Array.from(existingMap.values()) };
                    }, 'Sync broker holdings');
                    showToast(`Synced ${incoming.length} live holdings from broker`);
                  }}
                  onSyncBrokerMFHoldings={(incomingMf) => {
                    commitState((prev) => {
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
                    }, 'Sync Zerodha MF holdings');
                    showToast(`Synced ${incomingMf.length} Zerodha MF holding${incomingMf.length === 1 ? '' : 's'}`);
                  }}
                />
              )}

              {tab === 'familyMembers' && (
                <FamilyMembersView
                  settings={state.settings}
                  onSaveSettings={(settings: LedgerSettings) => {
                    commitState((prev) => ({ ...prev, settings }));
                    showToast('Family profile settings saved');
                  }}
                />
              )}

              {tab === 'deletedRecords' && (
                <DeletedRecordsView records={state.deletedRecords} onRestoreRecord={restoreDeletedRecord} />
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
                    showToast(email ? `Previewing access as ${email}` : 'Returned to Owner access');
                  }}
                  googleTokenReady={googleTokenReady}
                  offlineQueueCount={offlineCount}
                  pendingCount={pendingCount}
                  theme={theme}
                  onToggleTheme={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
                  onQuickAdd={(text) => {
                    const tx = parseQuickEntryText(text, state.settings, effectiveUserEmail, userRole);
                    if (!tx) {
                      showToast('Include an amount in Quick Entry (e.g. "450 groceries upi")', 'err');
                      return;
                    }
                    addTransaction(tx);
                    showToast(`Quick added ${tx.type}: ${tx.category} (${tx.amount})`);
                  }}
                  onSignInGoogle={handleGoogleSignIn}
                  onSignOutGoogle={handleGoogleSignOut}
                  onSyncPush={handleSyncPush}
                  onSyncPull={handleSyncPull}
                  onCreateSheet={handleCreateSheet}
                  onBackupDrive={handleBackupDrive}
                  onUpdateSettings={(settings) => {
                    commitState((prev) => ({ ...prev, settings }));
                    showToast('Settings saved');
                  }}
                  onImportFullBackup={(next) => {
                    const mergedSettings = {
                      ...DEFAULT_SETTINGS,
                      ...(next.settings || {}),
                      spreadsheetId:
                        next.settings?.spreadsheetId ||
                        latestStateRef.current.settings.spreadsheetId ||
                        DEFAULT_SPREADSHEET_ID,
                    };
                    const restored = { ...next, settings: mergedSettings };
                    commitState(() => restored, 'Restore JSON backup');
                    showToast('Backup restored');
                  }}
                  onClearSection={(section) => {
                    commitState((prev) => ({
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
                    showToast(`Cleared ${section} data`);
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
