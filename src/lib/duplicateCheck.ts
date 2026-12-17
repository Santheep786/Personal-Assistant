import type {
  AnimalEntry,
  AnimalLog,
  BondItem,
  CardConfig,
  ChitFundItem,
  DailyTask,
  ETFItem,
  FamilyMemberProfile,
  GroceryItem,
  HatchingRecord,
  InsurancePolicy,
  Loan,
  MFItem,
  MilkUser,
  PortfolioItem,
  Reminder,
  Transaction,
  TransactionType,
  TransportBooking,
} from '../types/ledger';
import { fmtDateHuman, formatINR, txEffectiveDate } from './ledgerMath';

export interface DuplicateMatchSummary {
  id?: string;
  summary: string;
}

function norm(s: unknown): string {
  return String(s ?? '')
    .trim()
    .replace(/\s+/g, ' ')
    .toLowerCase();
}

function sameAmount(a: unknown, b: unknown): boolean {
  const na = Number(a);
  const nb = Number(b);
  if (!Number.isFinite(na) || !Number.isFinite(nb)) return false;
  return Math.abs(na - nb) < 0.01;
}

function parseDayMs(iso: string): number | null {
  const clean = String(iso || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
  const ms = Date.parse(`${clean}T00:00:00Z`);
  return Number.isFinite(ms) ? ms : null;
}

function dayDiff(d1: string, d2: string): number {
  const m1 = parseDayMs(d1);
  const m2 = parseDayMs(d2);
  if (m1 === null || m2 === null) {
    return norm(d1) === norm(d2) ? 0 : 9999;
  }
  return Math.abs(Math.round((m1 - m2) / 86400000));
}

export function describeTransactionMatch(tx: Transaction): string {
  const effDate = txEffectiveDate(tx) || tx.date;
  const cat = tx.subcategory ? `${tx.category} (${tx.subcategory})` : tx.category || tx.type;
  const who = tx.addedBy ? ` · by ${tx.addedBy}` : '';
  const statusTag = tx.approvalStatus === 'pending' ? ' [Pending]' : '';
  return `${fmtDateHuman(effDate)} · ${tx.type} · ${cat} · ${formatINR(tx.amount)}${who}${statusTag}`;
}

export interface TransactionCandidate {
  date: string;
  type: TransactionType | string;
  category?: string;
  subcategory?: string;
  amount: number;
  loanId?: string;
  mfId?: string;
  chitId?: string;
  bondId?: string;
  paymentMethod?: string;
}

export function findDuplicateTransactions(
  candidate: TransactionCandidate,
  existingTransactions: Transaction[],
  options?: {
    excludeId?: string;
    dateWindowDays?: number;
    looseCategoryMatch?: boolean;
  }
): Transaction[] {
  const excludeId = options?.excludeId;
  const windowDays = options?.dateWindowDays ?? 0;
  const looseCategoryMatch = options?.looseCategoryMatch ?? false;

  const candDate = String(candidate.date || '').trim().slice(0, 10);
  const candAmount = Number(candidate.amount);
  if (!candDate || !Number.isFinite(candAmount) || candAmount <= 0) return [];

  const candType = norm(candidate.type);
  const candCat = norm(candidate.category);
  const candSub = norm(candidate.subcategory);
  const candLoanId = norm(candidate.loanId);
  const candMfId = norm(candidate.mfId);
  const candChitId = norm(candidate.chitId);
  const candBondId = norm(candidate.bondId);

  const matches: Transaction[] = [];

  for (const tx of existingTransactions) {
    if (!tx) continue;
    if (excludeId && tx.id === excludeId) continue;
    if (norm(tx.status) === 'deleted') continue;
    if (norm(tx.approvalStatus) === 'rejected') continue;

    if (!sameAmount(tx.amount, candAmount)) continue;
    if (norm(tx.type) !== candType) continue;

    const txDate = txEffectiveDate(tx);
    if (!txDate || dayDiff(txDate, candDate) > windowDays) continue;

    if (looseCategoryMatch) {
      matches.push(tx);
      continue;
    }

    const txCat = norm(tx.category);
    const txSub = norm(tx.subcategory);
    const sameAsset =
      (Boolean(candLoanId) && candLoanId === norm(tx.loanId)) ||
      (Boolean(candMfId) && candMfId === norm(tx.mfId)) ||
      (Boolean(candChitId) && candChitId === norm(tx.chitId)) ||
      (Boolean(candBondId) && candBondId === norm(tx.bondId));

    const sameCat = Boolean(candCat && txCat && candCat === txCat);
    const sameSub = Boolean(candSub && txSub && candSub === txSub);

    if (sameAsset && (sameCat || !candCat || !txCat)) {
      matches.push(tx);
    } else if (sameCat && (!candSub || !txSub || sameSub)) {
      matches.push(tx);
    } else if (sameSub) {
      matches.push(tx);
    }
  }

  return matches;
}

export function findDuplicateLoans(
  cand: { name?: string; lender?: string; principal?: number; startDate?: string },
  loans: Loan[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cName = norm(cand.name);
  const cLender = norm(cand.lender);
  const cDate = String(cand.startDate || '').slice(0, 10);
  if (!cName && !cLender) return [];

  return loans
    .filter((l) => {
      if (!l || (excludeId && l.id === excludeId) || norm(l.status) === 'deleted') return false;
      if (cName && norm(l.name) === cName) return true;
      if (
        cLender &&
        norm(l.lender) === cLender &&
        sameAmount(l.principal, cand.principal) &&
        (!cDate || String(l.startDate || '').slice(0, 10) === cDate)
      ) {
        return true;
      }
      return false;
    })
    .map((l) => ({
      id: l.id,
      summary: `${l.name} (${l.lender || 'Lender'}) · ${formatINR(l.principal)}`,
    }));
}

export function findDuplicateCards(
  candName: string,
  cards: CardConfig[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cName = norm(candName);
  if (!cName) return [];
  return cards
    .filter((c) => c && (!excludeId || c.id !== excludeId) && norm(c.name) === cName)
    .map((c) => ({
      id: c.id,
      summary: `${c.name} (Limit ${formatINR(c.creditLimit)})`,
    }));
}

export function findDuplicateReminders(
  cand: { title?: string; type?: string; dueDate?: string },
  reminders: Reminder[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cTitle = norm(cand.title);
  const cDate = String(cand.dueDate || '').slice(0, 10);
  const cType = norm(cand.type);
  if (!cTitle) return [];

  return reminders
    .filter((r) => {
      if (!r || (excludeId && r.id === excludeId) || norm(r.status) === 'deleted') return false;
      if (norm(r.title) !== cTitle) return false;
      if (cDate && String(r.dueDate || '').slice(0, 10) === cDate) return true;
      if (cType && norm(r.type) === cType) return true;
      return false;
    })
    .map((r) => ({
      id: r.id,
      summary: `${r.title} (${r.type}) · Due ${fmtDateHuman(r.dueDate)}`,
    }));
}

export function findDuplicatePolicies(
  cand: {
    policyNumber?: string;
    provider?: string;
    type?: string;
    ownerName?: string;
    expiryDate?: string;
  },
  policies: InsurancePolicy[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cNum = norm(cand.policyNumber);
  const cProv = norm(cand.provider);
  const cType = norm(cand.type);
  const cOwner = norm(cand.ownerName);
  const cExp = String(cand.expiryDate || '').slice(0, 10);

  return policies
    .filter((p) => {
      if (!p || (excludeId && p.id === excludeId)) return false;
      if (cNum && norm(p.policyNumber) === cNum) return true;
      if (
        cProv &&
        cOwner &&
        norm(p.provider) === cProv &&
        norm(p.type) === cType &&
        norm(p.ownerName) === cOwner &&
        (!cExp || String(p.expiryDate || '').slice(0, 10) === cExp)
      ) {
        return true;
      }
      return false;
    })
    .map((p) => ({
      id: p.id,
      summary: `${p.provider} · ${p.type} (${p.ownerName})${p.policyNumber ? ` #${p.policyNumber}` : ''}`,
    }));
}

export function findDuplicateTransport(
  cand: { mode?: string; route?: string; travelDate?: string; fare?: number },
  bookings: TransportBooking[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cMode = norm(cand.mode);
  const cRoute = norm(cand.route);
  const cDate = String(cand.travelDate || '').slice(0, 10);
  if (!cRoute || !cDate) return [];

  return bookings
    .filter((b) => {
      if (!b || (excludeId && b.id === excludeId)) return false;
      return (
        norm(b.mode) === cMode &&
        norm(b.route) === cRoute &&
        String(b.travelDate || '').slice(0, 10) === cDate &&
        sameAmount(b.fare, cand.fare)
      );
    })
    .map((b) => ({
      id: b.id,
      summary: `${b.mode}: ${b.route} · ${fmtDateHuman(b.travelDate)} · ${formatINR(b.fare)}`,
    }));
}

export function findDuplicateMilkUser(
  cand: { userName?: string; animalId?: string },
  milkUsers: MilkUser[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cUser = norm(cand.userName);
  const cAnimal = norm(cand.animalId);
  if (!cUser) return [];

  return milkUsers
    .filter((u) => {
      if (!u || (excludeId && u.id === excludeId) || norm(u.status) === 'deleted') return false;
      return norm(u.userName) === cUser && (!cAnimal || norm(u.animalId) === cAnimal);
    })
    .map((u) => ({
      id: u.id,
      summary: `${u.userName} (${u.animalId || 'No Tag'}) · ${u.milkUsageType}`,
    }));
}

export function findDuplicateAnimalId(
  candAnimalId: string,
  animals: AnimalEntry[],
  excludeSourceTransactionId?: string,
  excludeSourceAnimalKey?: string
): DuplicateMatchSummary[] {
  const cId = norm(candAnimalId);
  if (!cId) return [];

  return animals
    .filter((a) => {
      if (!a) return false;
      if (
        excludeSourceTransactionId &&
        a.sourceTransactionId === excludeSourceTransactionId &&
        (!excludeSourceAnimalKey || a.sourceAnimalKey === excludeSourceAnimalKey)
      ) {
        return false;
      }
      return norm(a.animalId) === cId;
    })
    .map((a) => ({
      id: a.sourceTransactionId,
      summary: `${a.animalType} #${a.animalId}${a.batchName ? ` (${a.batchName})` : ''}`,
    }));
}

export function findDuplicateAnimalLog(
  cand: { animalId?: string; stage?: string; logDate?: string },
  logs: AnimalLog[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cAnimal = norm(cand.animalId);
  const cStage = norm(cand.stage);
  const cDate = String(cand.logDate || '').slice(0, 10);
  if (!cAnimal || !cDate) return [];

  return logs
    .filter((l) => {
      if (!l || (excludeId && l.id === excludeId) || norm(l.status) === 'deleted') return false;
      return (
        norm(l.animalId) === cAnimal &&
        String(l.logDate || '').slice(0, 10) === cDate &&
        (!cStage || norm(l.stage) === cStage)
      );
    })
    .map((l) => ({
      id: l.id,
      summary: `${l.animalId} · ${l.stage} · ${fmtDateHuman(l.logDate)}`,
    }));
}

export function findDuplicateHatching(
  candEggId: string,
  records: HatchingRecord[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cEgg = norm(candEggId);
  if (!cEgg) return [];

  return records
    .filter(
      (r) =>
        r &&
        (!excludeId || r.id !== excludeId) &&
        norm(r.status) !== 'deleted' &&
        norm(r.eggId) === cEgg
    )
    .map((r) => ({
      id: r.id,
      summary: `Batch ${r.eggId} · ${r.hatchingStatus} (Started ${fmtDateHuman(r.startDate)})`,
    }));
}

export function findDuplicateGrocery(
  candName: string,
  items: GroceryItem[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cName = norm(candName);
  if (!cName) return [];

  return items
    .filter((g) => g && (!excludeId || g.id !== excludeId) && norm(g.name) === cName)
    .map((g) => ({
      id: g.id,
      summary: `${g.name} (${g.category})${g.quantity ? ` · ${g.quantity}` : ''}`,
    }));
}

export function findDuplicateDailyTask(
  candTitle: string,
  tasks: DailyTask[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cTitle = norm(candTitle);
  if (!cTitle) return [];

  return tasks
    .filter((t) => t && (!excludeId || t.id !== excludeId) && norm(t.title) === cTitle)
    .map((t) => ({
      id: t.id,
      summary: `${t.title} (${t.period}${t.time ? ` @ ${t.time}` : ''})`,
    }));
}

export function findDuplicateStock(
  symbol: string,
  exchange: string | undefined,
  items: PortfolioItem[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cSym = norm(symbol);
  const cEx = norm(exchange);
  if (!cSym) return [];

  return items
    .filter((p) => {
      if (!p || (excludeId && p.id === excludeId)) return false;
      if (norm(p.assetType) === 'bond') return false;
      if (norm(p.symbol) !== cSym) return false;
      if (cEx && norm(p.exchange) && norm(p.exchange) !== cEx) return false;
      return true;
    })
    .map((p) => ({
      id: p.id,
      summary: `${p.symbol} (${p.exchange || 'NSE'}) · Qty ${p.quantity} @ ${formatINR(p.avgCost)}`,
    }));
}

export function findDuplicateMF(
  name: string,
  schemeCode: string | undefined,
  items: MFItem[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cName = norm(name);
  const cCode = norm(schemeCode);
  if (!cName && !cCode) return [];

  return items
    .filter((m) => {
      if (!m || (excludeId && m.id === excludeId)) return false;
      if (cCode && norm(m.schemeCode) === cCode) return true;
      if (cName && norm(m.name) === cName) return true;
      return false;
    })
    .map((m) => ({
      id: m.id,
      summary: `${m.name}${m.schemeCode ? ` (Code ${m.schemeCode})` : ''} · ${m.investmentType}`,
    }));
}

export function findDuplicateETF(
  symbol: string,
  name: string,
  items: ETFItem[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cSym = norm(symbol);
  const cName = norm(name);
  if (!cSym && !cName) return [];

  return items
    .filter((e) => {
      if (!e || (excludeId && e.id === excludeId)) return false;
      if (cSym && norm(e.symbol) === cSym) return true;
      if (cName && norm(e.name) === cName) return true;
      return false;
    })
    .map((e) => ({
      id: e.id,
      summary: `${e.symbol} (${e.name}) · Qty ${e.quantity}`,
    }));
}

export function findDuplicateChit(
  name: string,
  organizer: string | undefined,
  items: ChitFundItem[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cName = norm(name);
  const cOrg = norm(organizer);
  if (!cName) return [];

  return items
    .filter((c) => {
      if (!c || (excludeId && c.id === excludeId)) return false;
      return norm(c.name) === cName && (!cOrg || !norm(c.organizer) || norm(c.organizer) === cOrg);
    })
    .map((c) => ({
      id: c.id,
      summary: `${c.name}${c.organizer ? ` · ${c.organizer}` : ''} (${formatINR(c.chitValue)})`,
    }));
}

export function findDuplicateBond(
  name: string,
  isin: string | undefined,
  items: BondItem[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cName = norm(name);
  const cIsin = norm(isin);
  if (!cName && !cIsin) return [];

  return items
    .filter((b) => {
      if (!b || (excludeId && b.id === excludeId)) return false;
      if (cIsin && norm(b.isin) === cIsin) return true;
      if (cName && norm(b.name) === cName) return true;
      return false;
    })
    .map((b) => ({
      id: b.id,
      summary: `${b.name}${b.isin ? ` (${b.isin})` : ''} · ${b.issuer || b.bondType}`,
    }));
}

export function findDuplicateFamilyMember(
  name: string,
  email: string,
  ownerEmail: string,
  members: FamilyMemberProfile[],
  excludeId?: string
): DuplicateMatchSummary[] {
  const cName = norm(name);
  const cEmail = norm(email);
  const oEmail = norm(ownerEmail);
  const hits: DuplicateMatchSummary[] = [];

  if (cEmail && oEmail && cEmail === oEmail) {
    hits.push({
      id: 'owner',
      summary: `${email} is already the Primary Owner email`,
    });
  }

  for (const m of members) {
    if (!m || (excludeId && m.id === excludeId)) continue;
    if (cEmail && norm(m.email) === cEmail) {
      hits.push({
        id: m.id,
        summary: `Email "${m.email}" is already used by ${m.name}`,
      });
    } else if (cName && norm(m.name) === cName) {
      hits.push({
        id: m.id,
        summary: `Member "${m.name}" (${m.relationship || 'Family'}) already exists`,
      });
    }
  }

  return hits;
}
