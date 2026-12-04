export type UserRole = 'owner' | 'family';

export type TabKey =
  | 'dashboard'
  | 'assist'
  | 'dailyWork'
  | 'add'
  | 'transactions'
  | 'groceryList'
  | 'loans'
  | 'cards'
  | 'budgets'
  | 'reminders'
  | 'farm'
  | 'animals'
  | 'hatching'
  | 'planner'
  | 'import'
  | 'investments'
  | 'itos'
  | 'more'
  | 'notifications'
  | 'ownerExpenses'
  | 'commonExpenses'
  | 'familyMembers'
  | 'insurance'
  | 'transport'
  | 'deletedRecords';

export type TransactionType = 'Income' | 'Expense' | 'Investment' | 'Loan Payment' | 'Transfer';
export type RecordVisibility = 'Household' | 'Only me';
export type ApprovalStatus = 'approved' | 'pending' | 'rejected';

export interface VersionFields {
  status?: 'active' | 'edited' | 'deleted';
  version?: number;
  supersedesId?: string;
  updatedAt?: string;
  expectedVersion?: number;
}

export interface Transaction extends VersionFields {
  id: string;
  date: string; // YYYY-MM-DD
  type: TransactionType;
  category: string;
  subcategory: string;
  paymentMethod: string;
  amount: number;
  notes: string;
  addedBy: string;
  timestamp: string;
  approvalStatus: ApprovalStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewNote?: string;
  visibility: RecordVisibility;
  pendingAction?: string;
  loanId?: string;
  loanInstallmentDate?: string;
  mfId?: string;
  mfInstallmentDate?: string;
  _extra?: Record<string, string>;
}

export interface LoanPaymentDetails {
  amount: number;
  date: string; // YYYY-MM-DD
  category: 'Loan EMI' | 'Loan Interest' | 'Loan Foreclosure';
  paymentMethod: string;
  paidBy: string;
  fromWhom: string;
  notes?: string;
}

export interface MFSipPaymentDetails {
  amount: number;
  date: string; // YYYY-MM-DD
  category: 'Mutual Fund' | 'Mutual Fund SIP' | 'Mutual Fund Lumpsum' | 'Mutual Fund SWP';
  paymentMethod: string;
  paidBy: string;
  fromWhom: string;
  units?: number;
  nav?: number;
  notes?: string;
}

export type LoanMode = 'EMI' | 'Renewable - interest only';

export interface Loan extends VersionFields {
  id: string;
  name: string;
  lender: string;
  principal: number;
  rate: number;
  tenureMonths: number;
  startDate: string; // YYYY-MM-DD
  dueDay: number;
  remindDaysBefore: number;
  visibility: RecordVisibility;
  manualEMI?: number;
  loanMode?: LoanMode;
  renewalRate?: number;
  renewalIncrease?: number;
  loanStatus?: 'Active' | 'Foreclosed';
  foreclosureDate?: string;
  foreclosureAmount?: number;
  loanOrder?: number;
  _extra?: Record<string, string>;
}

export type ReminderType = 'Birthday' | 'Insurance Renewal' | 'Recharge' | 'Subscription' | 'Other';
export type ReminderFrequency = 'Once' | 'Weekly' | 'Monthly' | 'Quarterly' | 'Yearly';
export type ReminderPriority = 'High' | 'Medium' | 'Low';

export interface Reminder extends VersionFields {
  id: string;
  title: string;
  type: ReminderType;
  dueDate: string; // YYYY-MM-DD
  frequency: ReminderFrequency;
  priority: ReminderPriority;
  remindDaysBefore: number;
  notes: string;
  completed: boolean;
  _extra?: Record<string, string>;
}

export interface MilkUser extends VersionFields {
  id: string;
  animalId: string;
  userName: string;
  milkUsageType: string;
  createdDate: string;
  notes: string;
  _extra?: Record<string, string>;
}

export interface AnimalLog extends VersionFields {
  id: string;
  animalId: string;
  animalType: 'Cow' | 'Goat' | 'Hen' | string;
  batchName: string;
  logType: string;
  stage: string;
  logDate: string;
  notes: string;
  _extra?: Record<string, string>;
}

export interface HatchingRecord extends VersionFields {
  id: string;
  eggId: string;
  startDate: string;
  expectedHatchDate: string;
  currentStage: string;
  lastUpdated: string;
  hatchingStatus: 'Incubating' | 'Hatched' | 'Failed';
  notes: string;
  _extra?: Record<string, string>;
}

export interface BankAccountInfo {
  bankName: string;
  accountNumber: string;
  ifsc: string;
  accountType: string;
}

export interface FamilyMemberProfile {
  id: string;
  name: string;
  email: string;
  relationship: string;
  birthday?: string;
  mobile1?: string;
  mobile2?: string;
  bankAccounts: BankAccountInfo[];
  allowedModules?: TabKey[];
}

export interface CardConfig {
  id: string;
  name: string;
  creditLimit: number;
  billingDay: number;
  dueDay: number;
}

export interface InsurancePolicy {
  id: string;
  type: 'Person' | 'Car' | 'Bike' | 'Health' | 'Life' | 'Vehicle' | 'Property' | 'Other';
  ownerName: string;
  provider: string;
  policyNumber: string;
  premium: number;
  coverage?: string;
  startDate?: string;
  expiryDate: string;
  remindDaysBefore?: number;
  vehicleNumber?: string;
  vehicleModel?: string;
  notes?: string;
}

export interface TransportBooking {
  id: string;
  mode: string;
  route: string;
  travelDate: string;
  fare: number;
  notes?: string;
  createdAt?: string;
}

export interface GroceryItem {
  id: string;
  name: string;
  category: 'Grocery' | 'Cosmetic' | 'Healthy';
  price: string;
  quantity: string;
  bought: boolean;
  addedBy?: string;
}

export interface WeeklyPlanDay {
  day: 'Monday' | 'Tuesday' | 'Wednesday' | 'Thursday' | 'Friday' | 'Saturday' | 'Sunday';
  morning: string;
  midday: string;
  evening: string;
  prepNote?: string;
}

export interface DailyTask {
  id: string;
  title: string;
  days?: string[];
  period: 'Morning' | 'Focus' | 'Evening';
  time: string;
  notes?: string;
  completed: boolean;
  completedOn?: string;
  order?: number;
}

export interface LedgerSettings {
  fyStartYear: number;
  ownerEmail: string;
  spreadsheetId: string;
  accessEmails: string[];
  banks: string[];
  cards: CardConfig[];
  ownerProfile: {
    name: string;
    email: string;
    birthday?: string;
    mobile?: string;
    mobile1?: string;
    mobile2?: string;
    bankAccounts: BankAccountInfo[];
  };
  familyMembers: FamilyMemberProfile[];
  insurancePolicies: InsurancePolicy[];
  transportBookings: TransportBooking[];
  groceryLists?: Record<string, GroceryItem[]>;
  weeklyDietPlan: WeeklyPlanDay[];
  weeklyWorkPlan: WeeklyPlanDay[];
  dailyTasks: DailyTask[];
  familyBudgets?: BudgetMap;
  extraKeys?: Record<string, string>;
}

export type BudgetScope = 'home' | 'family';
export type BudgetMap = Record<string, number>;

export interface PortfolioItem {
  id: string;
  symbol: string;
  name: string;
  assetType: string;
  quantity: number;
  avgCost: number;
  exchange: string;
  livePrice: number;
  marketValue: number;
  pnl: number;
  pnlPct: number;
  targetWeight: number;
  notes: string;
  updatedAt: string;
  _formulas?: Record<string, string>;
  _extra?: Record<string, string>;
}

export interface MFItem {
  id: string;
  name: string;
  category: string;
  units: number;
  avgCost: number;
  livePrice: number;
  invested: number;
  marketValue: number;
  pnl: number;
  pnlPct: number;
  notes: string;
  updatedAt: string;
  investmentType: 'Lumpsum' | 'SIP' | 'SWP';
  startMonth: string;
  startDate: string;
  remindDaysBefore: number;
  contributions?: string;
  monthlyAmount: number;
  schemeCode: string;
  valuationMode?: 'live' | 'manual' | 'actual';
  valuationDate?: string;
  folioNumber?: string;
  dueDay?: number;
  tenureMonths?: number;
  paidBy?: string;
  paymentMethod?: string;
  visibility?: RecordVisibility;
  mfStatus?: 'Active' | 'Paused' | 'Closed';
  _extra?: Record<string, string>;
}

export interface ETFItem {
  id: string;
  symbol: string;
  name: string;
  category: string;
  quantity: number;
  avgCost: number;
  exchange: string;
  livePrice: number;
  marketValue: number;
  pnl: number;
  pnlPct: number;
  notes: string;
  updatedAt: string;
  investmentType: 'Lumpsum' | 'SIP' | 'SWP';
  startMonth: string;
  startDate: string;
  remindDaysBefore: number;
  monthlyAmount?: number;
  contributions?: string;
  _formulas?: Record<string, string>;
  _extra?: Record<string, string>;
}

export interface MarketDataRow {
  symbol: string;
  name: string;
  assetType: string;
  exchange: string;
  livePrice: number;
  previousClose: number;
  change: number;
  changePct: number;
  updatedAt: string;
  _formulas?: Record<string, string>;
  _extra?: Record<string, string>;
}

export interface StockDataRow {
  symbol: string;
  name: string;
  sector: string;
  price: number;
  changePct: number;
  volumeRatio: number;
  deliveryPct: number;
  rs: number;
  momentum: boolean;
  aboveVwap: boolean;
  stage2: boolean;
  rsi: number;
  macdBullish: boolean;
  atrExpansion: boolean;
  oiBullish: boolean;
  smartMoney: boolean;
  breakout: boolean;
  sectorRank?: number;
  marketCapCr?: number;
  roe: number;
  roce?: number;
  debtEquity: number;
  fcfPositive: boolean;
  volumeProfile?: number;
  bullishOb?: boolean;
  bosConfirmed?: boolean;
  correlation?: number;
  winRate?: number;
  risk?: number;
  updatedAt: string;
  _extra?: Record<string, string>;
}

export interface DeletedRecord {
  id: string;
  entityType: string;
  deletedAt: string;
  deletedBy: string;
  recordSnapshot: string; // JSON
}

export interface PendingApproval {
  id: string;
  submitted_by: string;
  submitted_at: string;
  target_id: string;
  payload: string; // JSON
  status: ApprovalStatus;
  reviewed_by?: string;
  reviewed_at?: string;
}

export interface AnimalEntry {
  sourceTransactionId: string;
  animalType: 'Cow' | 'Goat' | 'Hen';
  batchName: string;
  animalId: string;
  breed: string;
  gender: string;
  purpose: string;
  status: 'Active' | 'Sold' | 'Deceased' | 'Transferred';
  amount: number;
  date: string;
  notes: string;
  sourceNotes: string;
  sourceSubcategory: string;
}

export interface TabSyncAudit {
  tab: string;
  sheetRows: number;
  activeSheetRecords: number;
  appRecords: number;
  onlyInSheet: number;
  onlyInApp: number;
  modifiedDiffs: number;
  skippedRows: number;
  skippedSamples: string[];
  archivedOrSuperseded: number;
  formulaErrors: number;
  extraColumns: string[];
  notes: string[];
}

export interface ExtraTabAudit {
  title: string;
  nonEmptyRows: number;
  headers: string[];
}

export interface SyncAuditReport {
  checkedAt: string;
  spreadsheetId: string;
  inSync: boolean;
  totalIssues: number;
  tabs: TabSyncAudit[];
  extraTabs: ExtraTabAudit[];
}

export interface LedgerState {
  transactions: Transaction[];
  loans: Loan[];
  reminders: Reminder[];
  budgets: BudgetMap;
  settings: LedgerSettings;
  milkUsers: MilkUser[];
  animalLogs: AnimalLog[];
  hatchingTracker: HatchingRecord[];
  portfolio: PortfolioItem[];
  mfPortfolio: MFItem[];
  etfPortfolio: ETFItem[];
  marketData?: MarketDataRow[];
  stockData: StockDataRow[];
  deletedRecords: DeletedRecord[];
  pendingApprovals: PendingApproval[];
}
