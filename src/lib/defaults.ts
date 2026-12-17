import type {
  BudgetMap,
  LedgerSettings,
  LedgerState,
  Loan,
  Reminder,
  StockDataRow,
  TabKey,
  Transaction,
  UserRole,
} from '../types/ledger';
import { isFarmTransaction } from './ledgerMath';

export const INCOME_CATEGORIES = [
  'Salary',
  'PF (Employer)',
  'Cow Milk Sale',
  'Farm Income',
  'Dividend / Interest',
  'Bond Interest',
  'Freelance / Bonus',
  'Other Income',
];

export const EXPENSE_CATEGORIES = [
  'Rent',
  'Water',
  'Maintenance',
  'Electricity',
  'Internet Bill',
  'Milk',
  'Groceries',
  'Vegetables',
  'Food',
  'Farm Expense',
  'Animal Expense',
  'Cosmetic',
  'Medical',
  'Subscriptions',
  'Mobile Recharge',
  'Metro Recharge',
  'Fuel',
  'Movies',
  'Weekend Transport',
  'Shopping',
  'Self Care',
  'Money Sent',
  'Interest',
  'Credit Card Bill Payment',
  'Miscellaneous',
  'Other Expense',
];

export const INVESTMENT_TYPES = [
  'Mutual Fund',
  'Mutual Fund SIP',
  'Chit Fund',
  'Chit Fund Payout',
  'Bonds',
  'Bond Purchase',
  'Bond Redemption',
  'Stocks / Share Market',
  'Fixed Deposit',
  'Provident Fund (PF)',
  'Livestock - Cow',
  'Livestock - Goat',
  'Livestock - Hen',
  'Gold',
  'Other Investment',
];

export const TRANSFER_CATEGORIES = [
  'Cash Withdrawal (Credit Card)',
  'Credit Card Bill Payment',
  'Internal Bank Transfer',
  'Other Transfer',
];

export const REMINDER_TYPES = ['Birthday', 'Insurance Renewal', 'Recharge', 'Subscription', 'Other'] as const;
export const REMINDER_FREQUENCIES = ['Once', 'Weekly', 'Monthly', 'Quarterly', 'Yearly'] as const;
export const REMINDER_PRIORITIES = ['High', 'Medium', 'Low'] as const;

export const FARM_STAGES: Record<string, string[]> = {
  Cow: ['Calf', 'Heifer', 'Insemination', 'Pregnant', 'Lactating', 'Dry Period'],
  Goat: ['Kid', 'Grower', 'Breeding', 'Pregnant', 'Lactating'],
  Hen: ['Chick', 'Grower', 'Layer', 'Broody'],
};

export const WEEKLY_DIET_PLAN: LedgerSettings['weeklyDietPlan'] = [];

export const WEEKLY_WORKOUT_PLAN: LedgerSettings['weeklyWorkPlan'] = [];

export function currentFYStartYear(): number {
  const now = new Date();
  return now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1;
}

export const DEFAULT_FAMILY_MODULES: TabKey[] = [
  'dashboard',
  'add',
  'commonExpenses',
  'groceryList',
  'loans',
  'transport',
  'farm',
  'animals',
  'hatching',
  'more',
  'settings',
];

export const FAMILY_MODULE_OPTIONS: Array<{ key: TabKey; label: string; group: 'Standard' | 'Extended' }> = [
  { key: 'dashboard', label: 'Dashboard Summary', group: 'Standard' },
  { key: 'add', label: 'Add Entry', group: 'Standard' },
  { key: 'commonExpenses', label: 'Family & Farm Expenses', group: 'Standard' },
  { key: 'groceryList', label: 'Grocery List', group: 'Standard' },
  { key: 'loans', label: 'Household Loans', group: 'Standard' },
  { key: 'transport', label: 'Transportation', group: 'Standard' },
  { key: 'farm', label: 'Farm Register (Operations, Animals & Hatching)', group: 'Standard' },
  { key: 'more', label: 'More & Sync', group: 'Standard' },
  { key: 'settings', label: 'Settings & Cloud Sync', group: 'Standard' },
  { key: 'budgets', label: 'Budgets (View/Edit)', group: 'Extended' },
  { key: 'reminders', label: 'Reminders', group: 'Extended' },
  { key: 'dailyWork', label: 'Daily Work', group: 'Extended' },
  { key: 'planner', label: 'Weekly Diet & Workout', group: 'Extended' },
  { key: 'transactions', label: 'Full Transaction Log', group: 'Extended' },
  { key: 'autoTracker', label: 'Messages & Gmail Auto-Tracker', group: 'Extended' },
];

export const STRICT_OWNER_TABS: Set<TabKey> = new Set([
  'ownerExpenses',
  'familyMembers',
  'deletedRecords',
  'notifications',
  'import',
  'investments',
  'market',
]);

export function normalizeAccessEmails(emails: Array<string | undefined | null>): string[] {
  const seen = new Set<string>();
  for (const raw of emails) {
    const clean = String(raw || '').trim().toLowerCase();
    if (clean && clean.includes('@')) {
      seen.add(clean);
    }
  }
  return Array.from(seen);
}

export function isAuthorizedUserEmail(email: string, settings: LedgerSettings): boolean {
  const clean = email.trim().toLowerCase();
  if (!clean) return false;
  if (clean === settings.ownerEmail.trim().toLowerCase()) return true;
  const allowed = normalizeAccessEmails([
    ...(settings.accessEmails || []),
    ...(settings.familyMembers || []).map((m) => m.email),
  ]);
  return allowed.includes(clean);
}

export function ownerDisplayName(settings?: Partial<LedgerSettings> | null): string {
  const explicit = settings?.ownerProfile?.name?.trim();
  if (explicit && !['owner', 'self', 'me', 'primary account'].includes(explicit.toLowerCase())) {
    return explicit;
  }
  const email = settings?.ownerEmail?.trim() || settings?.ownerProfile?.email?.trim() || '';
  if (email && email.includes('@')) return email.split('@')[0];
  return email || 'Primary Account';
}

export function getUserAutoExpenseAccess(
  email: string,
  role: UserRole,
  settings: LedgerSettings
): { gmailEnabled: boolean; messagesEnabled: boolean; tabEnabled: boolean } {
  const clean = email.trim().toLowerCase();
  const ownerLower = (settings.ownerEmail || '').trim().toLowerCase();
  const explicitMap = settings.autoExpenseConfig?.userAccess || {};
  const mapEntry = (clean && explicitMap[clean]) || (role === 'owner' && ownerLower ? explicitMap[ownerLower] : undefined);

  if (role === 'owner') {
    const gmailEnabled = mapEntry ? Boolean(mapEntry.gmailEnabled) : true;
    const messagesEnabled = mapEntry ? Boolean(mapEntry.messagesEnabled) : true;
    return {
      gmailEnabled,
      messagesEnabled,
      tabEnabled: true,
    };
  }

  const member = (settings.familyMembers || []).find(
    (m) => m.email.trim().toLowerCase() === clean
  );
  const access = mapEntry || member?.autoExpenseAccess;
  const gmailEnabled = Boolean(access?.gmailEnabled);
  const messagesEnabled = Boolean(access?.messagesEnabled);
  const hasTabPermission = Boolean(member?.allowedModules?.includes('autoTracker'));
  return {
    gmailEnabled,
    messagesEnabled,
    tabEnabled: gmailEnabled || messagesEnabled || hasTabPermission,
  };
}

export function getEffectiveAllowedModules(
  email: string,
  role: UserRole,
  settings: LedgerSettings
): Set<TabKey> | null {
  if (role === 'owner') return null; // unrestricted
  const clean = email.trim().toLowerCase();
  const member = (settings.familyMembers || []).find(
    (m) => m.email.trim().toLowerCase() === clean
  );
  const rawList =
    member?.allowedModules && member.allowedModules.length > 0
      ? member.allowedModules
      : DEFAULT_FAMILY_MODULES;
  const set = new Set<TabKey>(['dashboard', 'more']);
  for (const mod of rawList) {
    if (!STRICT_OWNER_TABS.has(mod)) {
      set.add(mod);
    }
  }
  const autoAccess = getUserAutoExpenseAccess(email, role, settings);
  if (autoAccess.gmailEnabled || autoAccess.messagesEnabled) {
    set.add('autoTracker');
  }
  return set;
}

export function filterStateForUser(
  state: LedgerState,
  role: UserRole,
  effectiveEmail: string,
  allowedModules: Set<TabKey> | null
): LedgerState {
  if (role === 'owner') return state;
  const emailLower = effectiveEmail.trim().toLowerCase();
  const canSeeTab = (k: TabKey) => !allowedModules || allowedModules.has(k);

  const visibleTransactions = state.transactions.filter((t) => {
    const isOwn = Boolean(emailLower && t.addedBy?.trim().toLowerCase() === emailLower);
    if (t.visibility === 'Only me' && !isOwn && !isFarmTransaction(t)) return false;
    if (t.approvalStatus !== 'approved' && !isOwn) return false;
    return true;
  });

  const visibleLoans = canSeeTab('loans')
    ? state.loans.filter((l) => l.visibility !== 'Only me')
    : [];

  const canSeeBudgets = canSeeTab('budgets');
  const canSeeInsurance = canSeeTab('insurance');
  const canSeeTransport = canSeeTab('transport');
  const scopedAutoAccess = state.settings.autoExpenseConfig?.userAccess?.[emailLower];

  const scopedSettings: LedgerSettings = {
    ...state.settings,
    accessEmails: emailLower ? [emailLower] : [],
    ownerProfile: {
      ...state.settings.ownerProfile,
      mobile: '',
      bankAccounts: [],
    },
    insurancePolicies: canSeeInsurance
      ? (state.settings.insurancePolicies || []).filter((p) => (p as { visibility?: string }).visibility !== 'Only me')
      : (state.settings.insurancePolicies || []).filter((p) => Boolean(emailLower && p.ownerEmail?.trim().toLowerCase() === emailLower)),
    vehicles: (state.settings.vehicles || []).filter(
      (v) => !v.ownerEmail || (Boolean(emailLower) && v.ownerEmail.trim().toLowerCase() === emailLower)
    ),
    transportBookings: canSeeTransport ? state.settings.transportBookings || [] : [],
    familyBudgets: canSeeBudgets ? state.settings.familyBudgets : {},
    memberBudgets: canSeeBudgets ? state.settings.memberBudgets : {},
    autoExpenseConfig: {
      autoScanGmailOnOpen: state.settings.autoExpenseConfig?.autoScanGmailOnOpen ?? false,
      userAccess: emailLower && scopedAutoAccess ? { [emailLower]: scopedAutoAccess } : {},
    },
  };

  return {
    ...state,
    transactions: visibleTransactions,
    loans: visibleLoans,
    reminders: canSeeTab('reminders') ? state.reminders : [],
    budgets: canSeeBudgets ? state.budgets : {},
    settings: scopedSettings,
    portfolio: [],
    mfPortfolio: [],
    etfPortfolio: [],
    chitFunds: [],
    bonds: [],
    stockData: [],
    deletedRecords: [],
    pendingApprovals: [],
  };
}

export const DEFAULT_SPREADSHEET_ID = '';

const SEED_RECORD_IDS = new Set([
  'tx-seed-1',
  'tx-seed-2',
  'tx-seed-3',
  'tx-seed-4',
  'tx-seed-5',
  'tx-seed-6',
  'loan-home',
  'loan-agri',
  'rem-seed-1',
  'rem-seed-2',
  'milk-u-1',
  'alog-1',
  'hatch-1',
  'port-1',
  'mf-1',
  'etf-1',
]);

function mergeById<T extends { id: string; version?: number; updatedAt?: string }>(
  remoteList: T[],
  localList: T[],
  deletedIds: Set<string>,
  hasUnsyncedLocal: boolean
): T[] {
  const byId = new Map<string, T>();
  for (const r of remoteList) {
    if (!r?.id || deletedIds.has(r.id)) continue;
    byId.set(r.id, r);
  }
  if (!hasUnsyncedLocal) {
    return Array.from(byId.values());
  }
  for (const l of localList) {
    if (!l?.id || deletedIds.has(l.id) || SEED_RECORD_IDS.has(l.id)) continue;
    const existing = byId.get(l.id);
    if (!existing) {
      byId.set(l.id, l);
      continue;
    }
    const lv = Number(l.version) || 1;
    const rv = Number(existing.version) || 1;
    const lt = String(l.updatedAt || '');
    const rt = String(existing.updatedAt || '');
    if (lv > rv || (lv === rv && lt >= rt)) {
      byId.set(l.id, l);
    }
  }
  return Array.from(byId.values());
}

export function mergeLedgerStates(
  remote: LedgerState,
  local: LedgerState,
  hasUnsyncedLocal: boolean
): LedgerState {

  const deletedMap = new Map(remote.deletedRecords.map((d) => [d.id, d]));
  if (hasUnsyncedLocal) {
    for (const d of local.deletedRecords) {
      if (!deletedMap.has(d.id)) deletedMap.set(d.id, d);
    }
  }
  const mergedDeleted = Array.from(deletedMap.values());
  const deletedTargetIds = new Set<string>();
  for (const d of mergedDeleted) {
    try {
      const snap = JSON.parse(d.recordSnapshot) as { id?: string };
      if (snap?.id) deletedTargetIds.add(snap.id);
    } catch {
      // ignore malformed snapshot
    }
  }

  const mergeSettingsListById = <T extends { id: string }>(rArr: T[] = [], lArr: T[] = []): T[] => {
    const map = new Map<string, T>();
    for (const item of rArr) {
      if (item?.id) map.set(item.id, item);
    }
    if (hasUnsyncedLocal) {
      for (const item of lArr) {
        if (item?.id) map.set(item.id, item);
      }
    }
    return Array.from(map.values());
  };

  const mergedGroceryLists: LedgerSettings['groceryLists'] = {
    ...(remote.settings.groceryLists || {}),
    ...(hasUnsyncedLocal ? local.settings.groceryLists || {} : {}),
  };

  const mergedSettings: LedgerSettings = {
    ...DEFAULT_SETTINGS,
    ...remote.settings,
    ...(hasUnsyncedLocal ? { fyStartYear: local.settings.fyStartYear || remote.settings.fyStartYear } : {}),
    spreadsheetId:
      remote.settings.spreadsheetId || local.settings.spreadsheetId || '',
    ownerEmail:
      remote.settings.ownerEmail || local.settings.ownerEmail || '',
    accessEmails: normalizeAccessEmails([
      ...(remote.settings.accessEmails || []),
      ...(hasUnsyncedLocal ? local.settings.accessEmails || [] : []),
    ]),
    banks: Array.from(
      new Set([
        ...(remote.settings.banks || []),
        ...(hasUnsyncedLocal ? local.settings.banks || [] : []),
      ].filter(Boolean))
    ),
    cards: mergeSettingsListById(remote.settings.cards, local.settings.cards),
    familyMembers: mergeSettingsListById(remote.settings.familyMembers, local.settings.familyMembers),
    insurancePolicies: mergeSettingsListById(
      remote.settings.insurancePolicies,
      local.settings.insurancePolicies
    ),
    vehicles: mergeSettingsListById(
      remote.settings.vehicles || [],
      local.settings.vehicles || []
    ),
    transportBookings: mergeSettingsListById(
      remote.settings.transportBookings,
      local.settings.transportBookings
    ),
    dailyTasks: mergeSettingsListById(remote.settings.dailyTasks, local.settings.dailyTasks),
    groceryLists: mergedGroceryLists,
    familyBudgets: {
      ...(remote.settings.familyBudgets || {}),
      ...(hasUnsyncedLocal ? local.settings.familyBudgets || {} : {}),
    },
    memberBudgets: (() => {
      const merged: Record<string, BudgetMap> = {};
      for (const [m, bMap] of Object.entries(remote.settings.memberBudgets || {})) {
        if (bMap && typeof bMap === 'object') merged[m] = { ...bMap };
      }
      if (hasUnsyncedLocal) {
        for (const [m, bMap] of Object.entries(local.settings.memberBudgets || {})) {
          if (bMap && typeof bMap === 'object') {
            merged[m] = { ...(merged[m] || {}), ...bMap };
          }
        }
      }
      return merged;
    })(),
    customCategories: (() => {
      const types: Array<'Income' | 'Expense' | 'Investment' | 'Loan Payment' | 'Transfer'> = [
        'Income',
        'Expense',
        'Investment',
        'Loan Payment',
        'Transfer',
      ];
      const merged: NonNullable<LedgerSettings['customCategories']> = {};
      for (const tp of types) {
        const seen = new Set<string>();
        const list: string[] = [];
        const add = (val: string) => {
          const clean = String(val || '').trim();
          if (!clean) return;
          const lower = clean.toLowerCase();
          if (seen.has(lower)) return;
          seen.add(lower);
          list.push(clean);
        };
        (remote.settings.customCategories?.[tp] || []).forEach(add);
        if (hasUnsyncedLocal) {
          (local.settings.customCategories?.[tp] || []).forEach(add);
        }
        if (list.length > 0) merged[tp] = list;
      }
      return merged;
    })(),
    autoExpenseConfig: {
      autoScanGmailOnOpen: hasUnsyncedLocal
        ? (local.settings.autoExpenseConfig?.autoScanGmailOnOpen ?? remote.settings.autoExpenseConfig?.autoScanGmailOnOpen ?? false)
        : (remote.settings.autoExpenseConfig?.autoScanGmailOnOpen ?? false),
      userAccess: {
        ...(remote.settings.autoExpenseConfig?.userAccess || {}),
        ...(hasUnsyncedLocal ? local.settings.autoExpenseConfig?.userAccess || {} : {}),
      },
    },
    extraKeys: {
      ...(remote.settings.extraKeys || {}),
      ...(hasUnsyncedLocal ? local.settings.extraKeys || {} : {}),
    },
  };

  const stockBySymbol = new Map(remote.stockData.map((s) => [s.symbol.toUpperCase(), s]));
  if (hasUnsyncedLocal) {
    for (const s of local.stockData) {
      if (s.symbol) stockBySymbol.set(s.symbol.toUpperCase(), s);
    }
  }

  const marketBySymbol = new Map((remote.marketData || []).map((m) => [m.symbol.toUpperCase(), m]));
  if (hasUnsyncedLocal) {
    for (const m of local.marketData || []) {
      if (m.symbol) marketBySymbol.set(m.symbol.toUpperCase(), m);
    }
  }

  return {
    transactions: mergeById(remote.transactions, local.transactions, deletedTargetIds, hasUnsyncedLocal),
    loans: mergeById(remote.loans, local.loans, deletedTargetIds, hasUnsyncedLocal),
    reminders: mergeById(remote.reminders, local.reminders, deletedTargetIds, hasUnsyncedLocal),
    budgets: {
      ...remote.budgets,
      ...(hasUnsyncedLocal ? local.budgets : {}),
    },
    settings: mergedSettings,
    milkUsers: mergeById(remote.milkUsers, local.milkUsers, deletedTargetIds, hasUnsyncedLocal),
    animalLogs: mergeById(remote.animalLogs, local.animalLogs, deletedTargetIds, hasUnsyncedLocal),
    hatchingTracker: mergeById(remote.hatchingTracker, local.hatchingTracker, deletedTargetIds, hasUnsyncedLocal),
    portfolio: mergeById(remote.portfolio, local.portfolio, deletedTargetIds, hasUnsyncedLocal),
    mfPortfolio: mergeById(remote.mfPortfolio, local.mfPortfolio, deletedTargetIds, hasUnsyncedLocal),
    etfPortfolio: mergeById(remote.etfPortfolio, local.etfPortfolio, deletedTargetIds, hasUnsyncedLocal),
    chitFunds: mergeById(remote.chitFunds || [], local.chitFunds || [], deletedTargetIds, hasUnsyncedLocal),
    bonds: mergeById(remote.bonds || [], local.bonds || [], deletedTargetIds, hasUnsyncedLocal),
    marketData: Array.from(marketBySymbol.values()),
    stockData: Array.from(stockBySymbol.values()),
    deletedRecords: mergedDeleted,
    pendingApprovals: mergeById(remote.pendingApprovals, local.pendingApprovals, new Set(), hasUnsyncedLocal),
  };
}

export const DEFAULT_SETTINGS: LedgerSettings = {
  fyStartYear: currentFYStartYear(),
  ownerEmail: '',
  spreadsheetId: '',
  accessEmails: [],
  banks: [],
  cards: [],
  ownerProfile: {
    name: '',
    email: '',
    birthday: '',
    mobile: '',
    bankAccounts: [],
  },
  familyMembers: [],
  insurancePolicies: [],
  vehicles: [],
  transportBookings: [],
  groceryLists: {},
  familyBudgets: {},
  memberBudgets: {},
  customCategories: {},
  autoExpenseConfig: { userAccess: {}, autoScanGmailOnOpen: false },
  weeklyDietPlan: [],
  weeklyWorkPlan: [],
  dailyTasks: [],
};

export const DEFAULT_LOANS: Loan[] = [];

export const SEED_TRANSACTIONS: Transaction[] = [];

export const SEED_REMINDERS: Reminder[] = [];

export const SEED_STOCK_DATA: StockDataRow[] = [];

export const INITIAL_LEDGER_STATE: LedgerState = {
  transactions: [],
  loans: [],
  reminders: [],
  budgets: {},
  settings: DEFAULT_SETTINGS,
  milkUsers: [],
  animalLogs: [],
  hatchingTracker: [],
  portfolio: [],
  mfPortfolio: [],
  etfPortfolio: [],
  chitFunds: [],
  bonds: [],
  marketData: [],
  stockData: [],
  deletedRecords: [],
  pendingApprovals: [],
};
