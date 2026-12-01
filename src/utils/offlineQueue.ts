import type {
  Account,
  Bill,
  Budget,
  CashFlowPoint,
  Category,
  DashboardSummary,
  EmergencyFund,
  ExpenseCategoryPoint,
  Family,
  Investment,
  SavingsGoal,
  SpaceType,
  Transaction,
} from '../types/finance';

export interface MobileDataSnapshot {
  summary: DashboardSummary | null;
  cashFlow: CashFlowPoint[];
  expenseCategories: ExpenseCategoryPoint[];
  accounts: Account[];
  categories: Category[];
  transactions: Transaction[];
  budgets: Budget[];
  savingsGoals: SavingsGoal[];
  emergencyFunds: EmergencyFund[];
  investments: Investment[];
  bills: Bill[];
  families: Family[];
  lastSyncedAt: string | null;
}

export type OfflineOpStatus = 'pending' | 'syncing' | 'failed';

export type OfflineOpPayload =
  | {
      kind: 'tx_create';
      data: {
        type: 'income' | 'expense' | 'transfer';
        category_id?: number | null;
        account_id: number;
        to_account_id?: number | null;
        amount: number;
        space: SpaceType;
        transaction_date: string;
        notes?: string | null;
        idempotency_key: string;
      };
    }
  | {
      kind: 'savings_contribute';
      goalId: number;
      goalName: string;
      data: {
        source_account_id?: number | null;
        amount: number;
        contribution_date: string;
        notes?: string;
      };
    }
  | {
      kind: 'emergency_transact';
      fundId: number;
      fundName: string;
      data: {
        type: 'deposit' | 'withdrawal';
        account_id?: number | null;
        amount: number;
        transaction_date: string;
        notes?: string;
      };
    }
  | {
      kind: 'bill_pay';
      billId: number;
      billName: string;
      data: {
        account_id: number;
        amount_paid: number;
        paid_date: string;
        notes?: string;
      };
    }
  | {
      kind: 'investment_transact';
      investmentId: number;
      investmentName: string;
      data: {
        type: 'buy' | 'sell' | 'dividend';
        units: number;
        price_per_unit: number;
        account_id?: number | null;
        transaction_date: string;
        notes?: string;
      };
    };

export interface OfflineSyncOperation {
  localId: string;
  createdAt: string;
  status: OfflineOpStatus;
  errorMessage?: string | null;
  summaryLabel: string;
  amount: number;
  payload: OfflineOpPayload;
}

export function createEmptyMobileSnapshot(): MobileDataSnapshot {
  return {
    summary: null,
    cashFlow: [],
    expenseCategories: [],
    accounts: [],
    categories: [],
    transactions: [],
    budgets: [],
    savingsGoals: [],
    emergencyFunds: [],
    investments: [],
    bills: [],
    families: [],
    lastSyncedAt: null,
  };
}

export function toSafeNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : fallback;
  }
  if (typeof val === 'string' && val.trim() !== '') {
    const n = Number(val);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

export function normalizeMobileSnapshot(raw?: Partial<MobileDataSnapshot> | null): MobileDataSnapshot {
  const empty = createEmptyMobileSnapshot();
  if (!raw || typeof raw !== 'object') return empty;

  const accounts = Array.isArray(raw.accounts)
    ? raw.accounts.map((a) => ({
        ...a,
        initial_balance: toSafeNumber(a.initial_balance),
        current_balance: toSafeNumber(a.current_balance),
      }))
    : [];

  const investments = Array.isArray(raw.investments)
    ? raw.investments.map((inv) => ({
        ...inv,
        units: toSafeNumber(inv.units),
        unit_label: inv.unit_label || 'unit',
        buy_price_per_unit: toSafeNumber(inv.buy_price_per_unit),
        total_cost: toSafeNumber(inv.total_cost),
        current_market_price: toSafeNumber(inv.current_market_price),
        current_value: toSafeNumber(inv.current_value),
        profit_loss: toSafeNumber(inv.profit_loss),
        profit_loss_percentage: toSafeNumber(inv.profit_loss_percentage),
      }))
    : [];

  const savingsGoals = Array.isArray(raw.savingsGoals)
    ? raw.savingsGoals.map((g) => ({
        ...g,
        target_amount: toSafeNumber(g.target_amount),
        current_amount: toSafeNumber(g.current_amount),
        progress_percentage: toSafeNumber(g.progress_percentage),
        contributions: Array.isArray(g.contributions) ? g.contributions : [],
      }))
    : [];

  const emergencyFunds = Array.isArray(raw.emergencyFunds)
    ? raw.emergencyFunds.map((f) => ({
        ...f,
        target_amount: toSafeNumber(f.target_amount),
        current_amount: toSafeNumber(f.current_amount),
        shortfall_amount: toSafeNumber(f.shortfall_amount),
        progress_percentage: toSafeNumber(f.progress_percentage),
      }))
    : [];

  const budgets = Array.isArray(raw.budgets)
    ? raw.budgets.map((b) => ({
        ...b,
        amount_limit: toSafeNumber(b.amount_limit),
        spent_amount: toSafeNumber(b.spent_amount),
        remaining_amount: toSafeNumber(b.remaining_amount),
        usage_percentage: toSafeNumber(b.usage_percentage),
      }))
    : [];

  const bills = Array.isArray(raw.bills)
    ? raw.bills.map((bill) => ({
        ...bill,
        amount: toSafeNumber(bill.amount),
      }))
    : [];

  const transactions = Array.isArray(raw.transactions)
    ? raw.transactions.map((tx) => ({
        ...tx,
        amount: toSafeNumber(tx.amount),
        reference_code: tx.reference_code || '',
        account_name: tx.account_name || 'Rekening',
      }))
    : [];

  const summary =
    raw.summary && typeof raw.summary === 'object'
      ? {
          ...raw.summary,
          total_balance: toSafeNumber(raw.summary.total_balance),
          monthly_income: toSafeNumber(raw.summary.monthly_income),
          monthly_expense: toSafeNumber(raw.summary.monthly_expense),
          monthly_net: toSafeNumber(raw.summary.monthly_net),
          total_savings: toSafeNumber(raw.summary.total_savings),
          total_emergency_fund: toSafeNumber(raw.summary.total_emergency_fund),
          total_investment_value: toSafeNumber(raw.summary.total_investment_value),
          total_net_worth: toSafeNumber(raw.summary.total_net_worth),
          total_business_balance: toSafeNumber(raw.summary.total_business_balance),
          total_wealth: toSafeNumber(raw.summary.total_wealth),
          budgets: Array.isArray(raw.summary.budgets) ? raw.summary.budgets : [],
          recent_transactions: Array.isArray(raw.summary.recent_transactions) ? raw.summary.recent_transactions : [],
          upcoming_bills: Array.isArray(raw.summary.upcoming_bills) ? raw.summary.upcoming_bills : [],
          savings_goals: Array.isArray(raw.summary.savings_goals) ? raw.summary.savings_goals : [],
          emergency_fund: raw.summary.emergency_fund ?? null,
        }
      : null;

  return {
    summary,
    cashFlow: Array.isArray(raw.cashFlow) ? raw.cashFlow : [],
    expenseCategories: Array.isArray(raw.expenseCategories) ? raw.expenseCategories : [],
    accounts,
    categories: Array.isArray(raw.categories) ? raw.categories : [],
    transactions,
    budgets,
    savingsGoals,
    emergencyFunds,
    investments,
    bills,
    families: Array.isArray(raw.families) ? raw.families : [],
    lastSyncedAt: typeof raw.lastSyncedAt === 'string' ? raw.lastSyncedAt : null,
  };
}

export function isNetworkOfflineError(err: unknown): boolean {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return true;
  }
  if (!err || typeof err !== 'object') return false;
  const anyErr = err as {
    code?: string;
    message?: string;
    response?: unknown;
    isAxiosError?: boolean;
  };
  if (anyErr.response) return false;
  if (anyErr.code === 'ERR_NETWORK' || anyErr.code === 'ECONNABORTED') return true;
  if (typeof anyErr.message === 'string') {
    const msg = anyErr.message.toLowerCase();
    return (
      msg.includes('network error') ||
      msg.includes('failed to fetch') ||
      msg.includes('networkerror') ||
      msg.includes('offline')
    );
  }
  return Boolean(anyErr.isAxiosError && !anyErr.response);
}

export function applyOfflineOpsToSnapshot(
  base: MobileDataSnapshot,
  ops: OfflineSyncOperation[],
  actorName = 'Anda (Offline)',
  periodFilter?: { month: number; year: number }
): MobileDataSnapshot {
  if (ops.length === 0) return base;

  const accounts = base.accounts.map((a) => ({ ...a }));
  const transactions = base.transactions.map((t) => ({ ...t }));
  const savingsGoals = base.savingsGoals.map((g) => ({ ...g }));
  const emergencyFunds = base.emergencyFunds.map((f) => ({ ...f }));
  const investments = base.investments.map((i) => ({ ...i }));
  const bills = base.bills.map((b) => ({ ...b }));
  const budgets = base.budgets.map((b) => ({ ...b }));

  const summary: DashboardSummary | null = base.summary
    ? {
        ...base.summary,
        recent_transactions: base.summary.recent_transactions.map((t) => ({ ...t })),
        budgets: base.summary.budgets.map((b) => ({ ...b })),
        savings_goals: base.summary.savings_goals.map((g) => ({ ...g })),
        upcoming_bills: base.summary.upcoming_bills.map((b) => ({ ...b })),
        emergency_fund: base.summary.emergency_fund ? { ...base.summary.emergency_fund } : null,
      }
    : null;

  const matchesPeriod = (isoDate: string) => {
    if (!periodFilter) return true;
    const [y, m] = isoDate.slice(0, 10).split('-').map(Number);
    return y === periodFilter.year && m === periodFilter.month;
  };

  let tempSeq = 1;

  for (const op of ops) {
    if (op.payload.kind === 'tx_create') {
      const d = op.payload.data;
      const srcAcc = accounts.find((a) => a.id === d.account_id);
      const dstAcc = d.to_account_id ? accounts.find((a) => a.id === d.to_account_id) : undefined;
      const cat = d.category_id ? base.categories.find((c) => c.id === d.category_id) : undefined;

      if (d.type === 'income') {
        if (srcAcc) srcAcc.current_balance += d.amount;
        if (summary) {
          summary.total_balance += d.amount;
          summary.total_net_worth += d.amount;
          summary.total_wealth += d.amount;
          if (matchesPeriod(d.transaction_date)) {
            summary.monthly_income += d.amount;
            summary.monthly_net += d.amount;
          }
        }
      } else if (d.type === 'expense') {
        if (srcAcc) srcAcc.current_balance -= d.amount;
        if (summary) {
          summary.total_balance -= d.amount;
          summary.total_net_worth -= d.amount;
          summary.total_wealth -= d.amount;
          if (matchesPeriod(d.transaction_date)) {
            summary.monthly_expense += d.amount;
            summary.monthly_net -= d.amount;
          }
        }
        if (d.category_id && matchesPeriod(d.transaction_date)) {
          for (const b of budgets) {
            if (b.category_id === d.category_id) {
              b.spent_amount += d.amount;
              b.remaining_amount = Math.max(0, b.amount_limit - b.spent_amount);
              b.usage_percentage = b.amount_limit > 0 ? Math.round((b.spent_amount / b.amount_limit) * 1000) / 10 : 0;
              b.status = b.usage_percentage >= 100 ? 'exceeded' : b.usage_percentage >= 80 ? 'warning' : 'safe';
            }
          }
        }
      } else if (d.type === 'transfer') {
        if (srcAcc) srcAcc.current_balance -= d.amount;
        if (dstAcc) dstAcc.current_balance += d.amount;
      }

      const syntheticTx: Transaction = {
        id: -1000 - tempSeq,
        reference_code: `OFFLINE-${tempSeq}`,
        user_id: srcAcc?.user_id ?? 0,
        recorder_name: actorName,
        family_id: srcAcc?.family_id ?? null,
        type: d.type,
        category_id: d.category_id ?? null,
        category_name: d.type === 'transfer' ? 'Transfer Antar Akun' : cat?.name ?? 'Transaksi Offline',
        account_id: d.account_id,
        account_name: srcAcc?.name ?? 'Rekening',
        to_account_id: d.to_account_id ?? null,
        to_account_name: dstAcc?.name ?? null,
        amount: d.amount,
        space: d.space,
        transaction_date: d.transaction_date,
        notes: d.notes ?? null,
        idempotency_key: d.idempotency_key,
        attachment: null,
        created_at: op.createdAt,
        updated_at: op.createdAt,
      };
      tempSeq += 1;

      transactions.unshift(syntheticTx);
      if (summary) {
        summary.recent_transactions.unshift(syntheticTx);
        summary.recent_transactions = summary.recent_transactions.slice(0, 10);
      }
    } else if (op.payload.kind === 'savings_contribute') {
      const { goalId, data } = op.payload;
      const goal = savingsGoals.find((g) => g.id === goalId);
      if (goal) {
        goal.current_amount += data.amount;
        goal.progress_percentage =
          goal.target_amount > 0 ? Math.min(100, Math.round((goal.current_amount / goal.target_amount) * 1000) / 10) : 0;
      }
      if (data.source_account_id) {
        const src = accounts.find((a) => a.id === data.source_account_id);
        if (src) src.current_balance -= data.amount;
        if (goal?.account_id) {
          const dst = accounts.find((a) => a.id === goal.account_id);
          if (dst) dst.current_balance += data.amount;
        } else if (summary) {
          summary.total_balance -= data.amount;
          summary.total_savings += data.amount;
        }
      } else if (summary) {
        summary.total_savings += data.amount;
        summary.total_net_worth += data.amount;
        summary.total_wealth += data.amount;
      }
    } else if (op.payload.kind === 'emergency_transact') {
      const { fundId, data } = op.payload;
      const fund = emergencyFunds.find((f) => f.id === fundId);
      const delta = data.type === 'deposit' ? data.amount : -data.amount;
      if (fund) {
        fund.current_amount = Math.max(0, fund.current_amount + delta);
        fund.shortfall_amount = Math.max(0, fund.target_amount - fund.current_amount);
        fund.progress_percentage =
          fund.target_amount > 0 ? Math.min(100, Math.round((fund.current_amount / fund.target_amount) * 1000) / 10) : 0;
      }
      if (data.account_id) {
        const acc = accounts.find((a) => a.id === data.account_id);
        if (acc) acc.current_balance += delta;
        if (summary) {
          summary.total_balance += delta;
          summary.total_emergency_fund = Math.max(0, summary.total_emergency_fund + delta);
          summary.total_net_worth += delta;
          summary.total_wealth += delta;
        }
      }
    } else if (op.payload.kind === 'bill_pay') {
      const { billId, data } = op.payload;
      const bill = bills.find((b) => b.id === billId);
      if (bill) {
        bill.status = 'paid';
      }
      const acc = accounts.find((a) => a.id === data.account_id);
      if (acc) acc.current_balance -= data.amount_paid;
      if (summary) {
        summary.total_balance -= data.amount_paid;
        summary.total_net_worth -= data.amount_paid;
        summary.total_wealth -= data.amount_paid;
        if (matchesPeriod(data.paid_date)) {
          summary.monthly_expense += data.amount_paid;
          summary.monthly_net -= data.amount_paid;
        }
        summary.upcoming_bills = summary.upcoming_bills.map((ub) =>
          ub.id === billId ? { ...ub, status: 'paid' } : ub
        );
      }
    } else if (op.payload.kind === 'investment_transact') {
      const { investmentId, data } = op.payload;
      const inv = investments.find((i) => i.id === investmentId);
      const totalAmt = Math.round(data.units * data.price_per_unit * 100) / 100;
      if (inv) {
        if (data.type === 'buy') {
          const prevCost = inv.total_cost;
          const nextUnits = inv.units + data.units;
          const nextCost = prevCost + totalAmt;
          inv.units = nextUnits;
          inv.total_cost = nextCost;
          inv.buy_price_per_unit = nextUnits > 0 ? nextCost / nextUnits : data.price_per_unit;
          inv.current_value = nextUnits * inv.current_market_price;
          inv.profit_loss = inv.current_value - inv.total_cost;
          inv.profit_loss_percentage = inv.total_cost > 0 ? (inv.profit_loss / inv.total_cost) * 100 : 0;
        } else if (data.type === 'sell') {
          const soldRatio = inv.units > 0 ? Math.min(1, data.units / inv.units) : 0;
          inv.units = Math.max(0, inv.units - data.units);
          inv.total_cost = Math.max(0, inv.total_cost * (1 - soldRatio));
          inv.current_value = inv.units * inv.current_market_price;
          inv.profit_loss = inv.current_value - inv.total_cost;
        }
      }
      if (data.account_id) {
        const acc = accounts.find((a) => a.id === data.account_id);
        if (acc) {
          if (data.type === 'buy') acc.current_balance -= totalAmt;
          else acc.current_balance += totalAmt;
        }
        if (summary) {
          if (data.type === 'buy') {
            summary.total_balance -= totalAmt;
            summary.total_investment_value += totalAmt;
          } else if (data.type === 'sell') {
            summary.total_balance += totalAmt;
            summary.total_investment_value = Math.max(0, summary.total_investment_value - totalAmt);
          } else {
            summary.total_balance += totalAmt;
            summary.total_net_worth += totalAmt;
            summary.total_wealth += totalAmt;
          }
        }
      }
    }
  }

  if (summary) {
    summary.budgets = budgets;
    summary.savings_goals = savingsGoals;
  }

  return {
    ...base,
    summary,
    accounts,
    transactions,
    budgets,
    savingsGoals,
    emergencyFunds,
    investments,
    bills,
  };
}

export async function replayOfflineQueue(
  ops: OfflineSyncOperation[],
  executor: (op: OfflineSyncOperation) => Promise<void>,
  checkOnline: () => boolean = () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
  extractError: (err: unknown) => string = (e) => (e instanceof Error ? e.message : 'Gagal sinkronisasi.')
): Promise<{
  remainingOps: OfflineSyncOperation[];
  syncedCount: number;
  failedCount: number;
  abortedOffline: boolean;
}> {
  if (!checkOnline()) {
    return {
      remainingOps: ops,
      syncedCount: 0,
      failedCount: ops.filter((o) => o.status === 'failed').length,
      abortedOffline: true,
    };
  }

  const remainingOps: OfflineSyncOperation[] = [];
  let syncedCount = 0;
  let abortedOffline = false;

  for (let i = 0; i < ops.length; i += 1) {
    const op = ops[i];
    if (abortedOffline) {
      remainingOps.push(op);
      continue;
    }

    try {
      await executor(op);
      syncedCount += 1;
    } catch (err) {
      if (isNetworkOfflineError(err) || !checkOnline()) {
        abortedOffline = true;
        remainingOps.push({ ...op, status: 'pending', errorMessage: null });
      } else {
        remainingOps.push({
          ...op,
          status: 'failed',
          errorMessage: extractError(err),
        });
      }
    }
  }

  return {
    remainingOps,
    syncedCount,
    failedCount: remainingOps.filter((o) => o.status === 'failed').length,
    abortedOffline,
  };
}
