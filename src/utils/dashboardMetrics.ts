import type { Account, CashFlowPoint, DashboardSummary } from '../types/finance';

export interface ComputedDashboardMetrics {
  totalWealth: number;
  householdSharePct: number;
  businessSharePct: number;
  savingsRatePct: number;
  activeAccountCount: number;
  incomeDeltaPct: number | null;
  expenseDeltaPct: number | null;
  netDeltaPct: number | null;
  budgetHealthyCount: number;
  budgetAlertCount: number;
}

function computePctDelta(current: number, previous: number): number | null {
  if (!Number.isFinite(current) || !Number.isFinite(previous) || previous === 0) {
    return null;
  }
  const base = Math.abs(previous);
  return Math.round(((current - previous) / base) * 1000) / 10;
}

export function computeDashboardMetrics(
  summary: DashboardSummary | null,
  cashFlow: CashFlowPoint[],
  accounts: Account[]
): ComputedDashboardMetrics {
  const totalWealth = summary ? summary.total_wealth ?? summary.total_net_worth : 0;
  const householdSharePct =
    summary && totalWealth > 0
      ? Math.round((summary.total_net_worth / totalWealth) * 1000) / 10
      : 0;
  const businessSharePct =
    summary && totalWealth > 0
      ? Math.round(((summary.total_business_balance ?? 0) / totalWealth) * 1000) / 10
      : 0;
  const savingsRatePct =
    summary && summary.monthly_income > 0
      ? Math.round((summary.monthly_net / summary.monthly_income) * 1000) / 10
      : 0;

  const activeAccountCount = accounts.filter((a) => a.is_active).length;

  let incomeDeltaPct: number | null = null;
  let expenseDeltaPct: number | null = null;
  let netDeltaPct: number | null = null;

  if (cashFlow.length >= 2) {
    const prev = cashFlow[cashFlow.length - 2];
    const curr = cashFlow[cashFlow.length - 1];
    incomeDeltaPct = computePctDelta(curr.income, prev.income);
    expenseDeltaPct = computePctDelta(curr.expense, prev.expense);
    netDeltaPct = computePctDelta(curr.net, prev.net);
  }

  const budgets = summary?.budgets ?? [];
  const budgetHealthyCount = budgets.filter((b) => b.status === 'safe').length;
  const budgetAlertCount = budgets.filter((b) => b.status !== 'safe').length;

  return {
    totalWealth,
    householdSharePct,
    businessSharePct,
    savingsRatePct,
    activeAccountCount,
    incomeDeltaPct,
    expenseDeltaPct,
    netDeltaPct,
    budgetHealthyCount,
    budgetAlertCount,
  };
}
