import type {
  LedgerSettings,
  LedgerState,
  Loan,
  Reminder,
  StockDataRow,
  TabKey,
  Transaction,
  UserRole,
} from '../types/ledger';
import { isFarmTransaction, todayISO } from './ledgerMath';

export const INCOME_CATEGORIES = [
  'Salary',
  'PF (Employer)',
  'Cow Milk Sale',
  'Farm Income',
  'Dividend / Interest',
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

export const WEEKLY_DIET_PLAN = [
  { day: 'Monday' as const, morning: 'Warm lemon water + soaked almonds + oats porridge', midday: 'Brown rice, dal tadka, greens stir-fry, curd', evening: 'Millet dosa + mint chutney', prepNote: 'Soak green gram overnight' },
  { day: 'Tuesday' as const, morning: 'Ragi malt + 2 boiled eggs / sprouts', midday: '2 phulkas, paneer/chana curry, cucumber salad', evening: 'Vegetable soup + roasted chana', prepNote: 'Prep paneer cubes' },
  { day: 'Wednesday' as const, morning: 'Idli + sambar + fruit bowl', midday: 'Red rice, rasam, mixed vegetable kootu', evening: 'Grilled sweet potato + buttermilk', prepNote: 'Stock fresh curry leaves' },
  { day: 'Thursday' as const, morning: 'Pesarattu + ginger chutney', midday: 'Quinoa pulao + raita + sautéed beans', evening: 'Moong dal khichdi + ghee', prepNote: 'Wash millets for Friday' },
  { day: 'Friday' as const, morning: 'Vegetable upma + coconut chutney', midday: 'Rice, mor kulambu, cluster beans poriyal', evening: '2 chapatis + palak dal', prepNote: 'Prepare weekend grocery list' },
  { day: 'Saturday' as const, morning: 'Millet pongal + sambar', midday: 'Farm-fresh vegetable sambar rice + papad', evening: 'Fruit & nut smoothie + light toast', prepNote: 'Refill spice jars' },
  { day: 'Sunday' as const, morning: 'Appam + vegetable stew', midday: 'Special family lunch + fresh curd', evening: 'Light clear soup + seasonal fruit', prepNote: 'Plan Monday groceries' },
];

export const WEEKLY_WORKOUT_PLAN = [
  { day: 'Monday' as const, morning: '30 min brisk walk + mobility flow', midday: '2 min posture stretch', evening: 'Upper body strength (push-ups, rows, planks)' },
  { day: 'Tuesday' as const, morning: '25 min Surya Namaskar + breathing', midday: '10 min sunlight walk', evening: 'Core stability + glute bridges' },
  { day: 'Wednesday' as const, morning: '35 min jog or cycling', midday: 'Desk shoulder release', evening: 'Leg strength (squats, lunges, calf raises)' },
  { day: 'Thursday' as const, morning: '20 min restorative yoga', midday: 'Hydration & eye rest', evening: 'Light farm / garden walk' },
  { day: 'Friday' as const, morning: '30 min brisk walk + intervals', midday: 'Spine mobility', evening: 'Full-body kettlebell / dumbbell circuit' },
  { day: 'Saturday' as const, morning: '45 min outdoor walk or farm chores', midday: 'Stretching', evening: 'Foam rolling & recovery' },
  { day: 'Sunday' as const, morning: 'Gentle walk + deep breathing', midday: 'Rest', evening: 'Weekly review & sleep prep' },
];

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
];

export const FAMILY_MODULE_OPTIONS: Array<{ key: TabKey; label: string; group: 'Standard' | 'Extended' }> = [
  { key: 'dashboard', label: 'Dashboard Summary', group: 'Standard' },
  { key: 'add', label: 'Add Entry', group: 'Standard' },
  { key: 'commonExpenses', label: 'Family & Farm Expenses', group: 'Standard' },
  { key: 'groceryList', label: 'Grocery List', group: 'Standard' },
  { key: 'loans', label: 'Household Loans', group: 'Standard' },
  { key: 'transport', label: 'Transportation', group: 'Standard' },
  { key: 'farm', label: 'Farm Entry & Milk', group: 'Standard' },
  { key: 'animals', label: 'Animal Register', group: 'Standard' },
  { key: 'hatching', label: 'Hatching Tracker', group: 'Standard' },
  { key: 'more', label: 'More & Sync', group: 'Standard' },
  { key: 'budgets', label: 'Budgets (View/Edit)', group: 'Extended' },
  { key: 'reminders', label: 'Reminders', group: 'Extended' },
  { key: 'cards', label: 'Credit Cards', group: 'Extended' },
  { key: 'insurance', label: 'Insurance Policies', group: 'Extended' },
  { key: 'dailyWork', label: 'Daily Work', group: 'Extended' },
  { key: 'planner', label: 'Weekly Planner', group: 'Extended' },
  { key: 'transactions', label: 'Full Transaction Log', group: 'Extended' },
];

export const STRICT_OWNER_TABS: Set<TabKey> = new Set([
  'ownerExpenses',
  'familyMembers',
  'deletedRecords',
  'notifications',
  'import',
  'investments',
  'itos',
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

  return {
    ...state,
    transactions: visibleTransactions,
    loans: visibleLoans,
    reminders: canSeeTab('reminders') ? state.reminders : [],
    budgets: canSeeBudgets ? state.budgets : {},
    settings: canSeeBudgets ? state.settings : { ...state.settings, familyBudgets: {} },
    portfolio: [],
    mfPortfolio: [],
    etfPortfolio: [],
    stockData: [],
    deletedRecords: [],
    pendingApprovals: [],
  };
}

export const DEFAULT_SPREADSHEET_ID = '12Y1fQFGMaFOkc6HhlX5zjw-HtcmzI_nF3kRp_2yuVWU';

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
  hasUnsyncedLocal: boolean,
  remoteHasRealData: boolean
): T[] {
  const byId = new Map<string, T>();
  for (const r of remoteList) {
    if (!r?.id || deletedIds.has(r.id)) continue;
    byId.set(r.id, r);
  }
  for (const l of localList) {
    if (!l?.id || deletedIds.has(l.id)) continue;
    if (remoteHasRealData && SEED_RECORD_IDS.has(l.id) && !byId.has(l.id)) {
      continue;
    }
    const existing = byId.get(l.id);
    if (!existing) {
      if (hasUnsyncedLocal || !remoteHasRealData) {
        byId.set(l.id, l);
      }
      continue;
    }
    if (hasUnsyncedLocal) {
      const lv = Number(l.version) || 1;
      const rv = Number(existing.version) || 1;
      const lt = String(l.updatedAt || '');
      const rt = String(existing.updatedAt || '');
      if (lv > rv || (lv === rv && lt >= rt)) {
        byId.set(l.id, l);
      }
    }
  }
  return Array.from(byId.values());
}

export function mergeLedgerStates(
  remote: LedgerState,
  local: LedgerState,
  hasUnsyncedLocal: boolean
): LedgerState {
  const remoteHasRealData =
    remote.transactions.length > 0 ||
    remote.loans.length > 0 ||
    remote.deletedRecords.length > 0 ||
    remote.portfolio.length > 0 ||
    remote.mfPortfolio.length > 0 ||
    remote.etfPortfolio.length > 0;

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
      remote.settings.spreadsheetId || local.settings.spreadsheetId || DEFAULT_SPREADSHEET_ID,
    ownerEmail:
      remote.settings.ownerEmail || local.settings.ownerEmail || DEFAULT_SETTINGS.ownerEmail,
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
  };

  const stockBySymbol = new Map(remote.stockData.map((s) => [s.symbol.toUpperCase(), s]));
  if (hasUnsyncedLocal) {
    for (const s of local.stockData) {
      if (s.symbol) stockBySymbol.set(s.symbol.toUpperCase(), s);
    }
  }

  return {
    transactions: mergeById(remote.transactions, local.transactions, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    loans: mergeById(remote.loans, local.loans, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    reminders: mergeById(remote.reminders, local.reminders, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    budgets: {
      ...remote.budgets,
      ...(hasUnsyncedLocal ? local.budgets : {}),
    },
    settings: mergedSettings,
    milkUsers: mergeById(remote.milkUsers, local.milkUsers, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    animalLogs: mergeById(remote.animalLogs, local.animalLogs, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    hatchingTracker: mergeById(remote.hatchingTracker, local.hatchingTracker, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    portfolio: mergeById(remote.portfolio, local.portfolio, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    mfPortfolio: mergeById(remote.mfPortfolio, local.mfPortfolio, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    etfPortfolio: mergeById(remote.etfPortfolio, local.etfPortfolio, deletedTargetIds, hasUnsyncedLocal, remoteHasRealData),
    stockData: Array.from(stockBySymbol.values()),
    deletedRecords: mergedDeleted,
    pendingApprovals: mergeById(remote.pendingApprovals, local.pendingApprovals, new Set(), hasUnsyncedLocal, remoteHasRealData),
  };
}

export const DEFAULT_SETTINGS: LedgerSettings = {
  fyStartYear: currentFYStartYear(),
  ownerEmail: 'santheeps987@gmail.com',
  spreadsheetId: DEFAULT_SPREADSHEET_ID,
  accessEmails: ['santheep.sandy96@gmail.com'],
  banks: ['ICICI Bank', 'HDFC Bank', 'SBI'],
  cards: [
    { id: 'card-icici', name: 'ICICI Credit Card', creditLimit: 150000, billingDay: 18, dueDay: 5 },
    { id: 'card-idfc', name: 'IDFC Credit Card', creditLimit: 100000, billingDay: 20, dueDay: 8 },
    { id: 'card-tata', name: 'TATA NEO Credit Card', creditLimit: 120000, billingDay: 15, dueDay: 3 },
  ],
  ownerProfile: {
    name: 'Household Owner',
    email: 'santheeps987@gmail.com',
    birthday: '',
    mobile: '',
    bankAccounts: [],
  },
  familyMembers: [],
  insurancePolicies: [],
  transportBookings: [],
  groceryLists: {},
  familyBudgets: {},
  weeklyDietPlan: WEEKLY_DIET_PLAN,
  weeklyWorkPlan: WEEKLY_WORKOUT_PLAN,
  dailyTasks: [
    {
      id: 'dt-1',
      title: 'Record morning farm milk yield',
      days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      period: 'Morning',
      time: '07:30',
      completed: false,
      order: 0,
    },
    {
      id: 'dt-2',
      title: 'Review due reminders & loan dates',
      days: ['Monday', 'Wednesday', 'Friday'],
      period: 'Focus',
      time: '10:00',
      completed: false,
      order: 1,
    },
    {
      id: 'dt-3',
      title: 'Log today household expenses',
      days: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
      period: 'Evening',
      time: '20:30',
      completed: false,
      order: 2,
    },
  ],
};

export const DEFAULT_LOANS: Loan[] = [
  {
    id: 'loan-home',
    name: 'Home Improvement Loan',
    lender: 'HDFC Bank',
    principal: 450000,
    rate: 9.25,
    tenureMonths: 36,
    startDate: '2025-04-01',
    dueDay: 5,
    remindDaysBefore: 5,
    visibility: 'Household',
    loanMode: 'EMI',
    loanStatus: 'Active',
    loanOrder: 1,
  },
  {
    id: 'loan-agri',
    name: 'Farm Equipment Jewel Loan',
    lender: 'Co-operative Bank',
    principal: 180000,
    rate: 8.5,
    tenureMonths: 12,
    startDate: '2026-01-10',
    dueDay: 10,
    remindDaysBefore: 7,
    visibility: 'Household',
    loanMode: 'Renewable - interest only',
    renewalRate: 8.5,
    loanStatus: 'Active',
    loanOrder: 2,
  },
];

export const SEED_TRANSACTIONS: Transaction[] = [
  {
    id: 'tx-seed-1',
    date: `${todayISO().slice(0, 8)}01`,
    type: 'Income',
    category: 'Salary',
    subcategory: 'Monthly salary',
    paymentMethod: 'ICICI Bank',
    amount: 72000,
    notes: 'Monthly household income',
    addedBy: 'santheeps987@gmail.com',
    timestamp: new Date().toISOString(),
    approvalStatus: 'approved',
    visibility: 'Only me',
  },
  {
    id: 'tx-seed-2',
    date: `${todayISO().slice(0, 8)}03`,
    type: 'Income',
    category: 'Cow Milk Sale',
    subcategory: 'Morning dairy collection',
    paymentMethod: 'Cash',
    amount: 5850,
    notes: '10-day milk settlement',
    addedBy: 'santheeps987@gmail.com',
    timestamp: new Date().toISOString(),
    approvalStatus: 'approved',
    visibility: 'Household',
  },
  {
    id: 'tx-seed-3',
    date: `${todayISO().slice(0, 8)}04`,
    type: 'Expense',
    category: 'Groceries',
    subcategory: 'Monthly provisions',
    paymentMethod: 'ICICI Credit Card',
    amount: 6420,
    notes: 'Rice, pulses, and cooking oil',
    addedBy: 'santheeps987@gmail.com',
    timestamp: new Date().toISOString(),
    approvalStatus: 'approved',
    visibility: 'Household',
  },
  {
    id: 'tx-seed-4',
    date: `${todayISO().slice(0, 8)}05`,
    type: 'Loan Payment',
    category: 'Loan EMI',
    subcategory: 'Home Improvement Loan',
    paymentMethod: 'HDFC Bank',
    amount: 14362,
    notes: 'Monthly EMI auto-debit',
    addedBy: 'santheeps987@gmail.com',
    timestamp: new Date().toISOString(),
    approvalStatus: 'approved',
    visibility: 'Household',
    loanId: 'loan-home',
  },
  {
    id: 'tx-seed-5',
    date: `${todayISO().slice(0, 8)}06`,
    type: 'Expense',
    category: 'Farm Expense',
    subcategory: 'Cattle feed & mineral mix',
    paymentMethod: 'Cash',
    amount: 3200,
    notes: 'Green fodder supplement',
    addedBy: 'santheeps987@gmail.com',
    timestamp: new Date().toISOString(),
    approvalStatus: 'approved',
    visibility: 'Household',
  },
  {
    id: 'tx-seed-6',
    date: `${todayISO().slice(0, 8)}07`,
    type: 'Investment',
    category: 'Livestock - Cow',
    subcategory: 'Animal Register | Breed: Jersey Cross | Gender: Female | Purpose: Milk | Status: Active',
    paymentMethod: 'Cash',
    amount: 52000,
    notes: '[Farm Entry: Cow | Batch: Shed A | Animal ID: COW-01] First lactation milch cow',
    addedBy: 'santheeps987@gmail.com',
    timestamp: new Date().toISOString(),
    approvalStatus: 'approved',
    visibility: 'Household',
  },
];

export const SEED_REMINDERS: Reminder[] = [
  {
    id: 'rem-seed-1',
    title: 'Home Loan Monthly EMI',
    type: 'Other',
    dueDate: `${todayISO().slice(0, 8)}05`,
    frequency: 'Monthly',
    priority: 'High',
    remindDaysBefore: 5,
    notes: 'Keep sufficient balance in HDFC Bank',
    completed: false,
  },
  {
    id: 'rem-seed-2',
    title: 'Jio Fiber Internet Renewal',
    type: 'Recharge',
    dueDate: `${todayISO().slice(0, 8)}18`,
    frequency: 'Monthly',
    priority: 'Medium',
    remindDaysBefore: 3,
    notes: 'Auto-pay backup check',
    completed: false,
  },
];

export const SEED_STOCK_DATA: StockDataRow[] = [
  {
    symbol: 'INFY',
    name: 'Infosys Ltd',
    sector: 'IT Services',
    price: 1890,
    changePct: 1.4,
    volumeRatio: 1.35,
    deliveryPct: 58,
    rs: 74,
    momentum: true,
    aboveVwap: true,
    stage2: true,
    rsi: 61,
    macdBullish: true,
    atrExpansion: true,
    oiBullish: true,
    smartMoney: true,
    breakout: false,
    roe: 31.2,
    debtEquity: 0.08,
    fcfPositive: true,
    updatedAt: todayISO(),
  },
  {
    symbol: 'HDFCBANK',
    name: 'HDFC Bank Ltd',
    sector: 'Private Banks',
    price: 1765,
    changePct: 0.8,
    volumeRatio: 1.25,
    deliveryPct: 62,
    rs: 78,
    momentum: true,
    aboveVwap: true,
    stage2: true,
    rsi: 64,
    macdBullish: true,
    atrExpansion: false,
    oiBullish: true,
    smartMoney: true,
    breakout: true,
    roe: 16.9,
    debtEquity: 0.65,
    fcfPositive: true,
    updatedAt: todayISO(),
  },
  {
    symbol: 'TCS',
    name: 'Tata Consultancy Services',
    sector: 'IT Services',
    price: 4120,
    changePct: -0.3,
    volumeRatio: 0.95,
    deliveryPct: 54,
    rs: 66,
    momentum: false,
    aboveVwap: false,
    stage2: true,
    rsi: 53,
    macdBullish: false,
    atrExpansion: false,
    oiBullish: false,
    smartMoney: true,
    breakout: false,
    roe: 48.5,
    debtEquity: 0.04,
    fcfPositive: true,
    updatedAt: todayISO(),
  },
];

export const INITIAL_LEDGER_STATE: LedgerState = {
  transactions: SEED_TRANSACTIONS,
  loans: DEFAULT_LOANS,
  reminders: SEED_REMINDERS,
  budgets: {
    Groceries: 12000,
    'Farm Expense': 8000,
    Electricity: 2500,
    Fuel: 4000,
    Medical: 3000,
  },
  settings: DEFAULT_SETTINGS,
  milkUsers: [
    {
      id: 'milk-u-1',
      animalId: 'COW-01',
      userName: 'Household Kitchen',
      milkUsageType: 'Daily Home Use (2L)',
      createdDate: todayISO(),
      notes: 'Morning & evening split',
    },
  ],
  animalLogs: [
    {
      id: 'alog-1',
      animalId: 'COW-01',
      animalType: 'Cow',
      batchName: 'Shed A',
      logType: 'Stage Update',
      stage: 'Lactating',
      logDate: todayISO(),
      notes: 'Yield steady at 11.5L/day',
    },
  ],
  hatchingTracker: [
    {
      id: 'hatch-1',
      eggId: 'BATCH-A1',
      startDate: todayISO(),
      expectedHatchDate: (() => {
        const d = new Date();
        d.setDate(d.getDate() + 21);
        return d.toISOString().slice(0, 10);
      })(),
      currentStage: 'Setting',
      lastUpdated: todayISO(),
      hatchingStatus: 'Incubating',
      notes: '18 country hen eggs set in incubator',
    },
  ],
  portfolio: [
    {
      id: 'port-1',
      symbol: 'INFY',
      name: 'Infosys Ltd',
      assetType: 'Stock',
      quantity: 25,
      avgCost: 1620,
      exchange: 'NSE',
      livePrice: 1890,
      marketValue: 47250,
      pnl: 6750,
      pnlPct: 16.67,
      targetWeight: 20,
      notes: 'Long-term IT compounder',
      updatedAt: todayISO(),
    },
  ],
  mfPortfolio: [
    {
      id: 'mf-1',
      name: 'Parag Parikh Flexi Cap Fund Direct Growth',
      category: 'Flexi Cap',
      units: 640.5,
      avgCost: 68.5,
      livePrice: 84.2,
      invested: 43874,
      marketValue: 53930,
      pnl: 10056,
      pnlPct: 22.92,
      notes: 'Monthly core SIP',
      updatedAt: todayISO(),
      investmentType: 'SIP',
      startMonth: '2024-04',
      startDate: '2024-04-10',
      remindDaysBefore: 3,
      monthlyAmount: 5000,
      schemeCode: '122639',
      valuationMode: 'live',
      valuationDate: todayISO(),
    },
  ],
  etfPortfolio: [
    {
      id: 'etf-1',
      symbol: 'NIFTYBEES',
      name: 'Nippon India ETF Nifty 50 BeES',
      category: 'Large Cap Index',
      quantity: 120,
      avgCost: 232,
      exchange: 'NSE',
      livePrice: 268,
      marketValue: 32160,
      pnl: 4320,
      pnlPct: 15.52,
      notes: 'Core index accumulation',
      updatedAt: todayISO(),
      investmentType: 'Lumpsum',
      startMonth: '2024-06',
      startDate: '2024-06-15',
      remindDaysBefore: 5,
    },
  ],
  stockData: SEED_STOCK_DATA,
  deletedRecords: [],
  pendingApprovals: [],
};
