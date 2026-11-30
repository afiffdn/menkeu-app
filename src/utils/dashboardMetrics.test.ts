import test from 'node:test';
import assert from 'node:assert/strict';
import { computeDashboardMetrics } from './dashboardMetrics';
import type { Account, CashFlowPoint, DashboardSummary } from '../types/finance';

function makeSummary(overrides: Partial<DashboardSummary> = {}): DashboardSummary {
  return {
    total_balance: 25_000_000,
    monthly_income: 15_000_000,
    monthly_expense: 9_000_000,
    monthly_net: 6_000_000,
    total_savings: 12_000_000,
    total_emergency_fund: 18_000_000,
    total_investment_value: 20_000_000,
    total_net_worth: 45_000_000,
    total_business_balance: 5_000_000,
    total_wealth: 50_000_000,
    business_summary: {
      count: 1,
      total_cash_balance: 5_000_000,
      total_inventory_value: 2_000_000,
      monthly_revenue: 8_000_000,
      monthly_profit: 3_000_000,
      pending_qris_count: 1,
    },
    budgets: [
      {
        id: 1,
        user_id: 1,
        owner_name: 'Andi',
        family_id: 1,
        category_id: 1,
        category_name: 'Makan & Minum',
        period: 'monthly',
        month: 11,
        year: 2026,
        space: 'keluarga',
        amount_limit: 3_000_000,
        spent_amount: 1_500_000,
        remaining_amount: 1_500_000,
        usage_percentage: 50,
        status: 'safe',
        created_at: '2026-11-01T00:00:00Z',
      },
      {
        id: 2,
        user_id: 1,
        owner_name: 'Andi',
        family_id: 1,
        category_id: 2,
        category_name: 'Transportasi',
        period: 'monthly',
        month: 11,
        year: 2026,
        space: 'keluarga',
        amount_limit: 1_000_000,
        spent_amount: 900_000,
        remaining_amount: 100_000,
        usage_percentage: 90,
        status: 'warning',
        created_at: '2026-11-01T00:00:00Z',
      },
    ],
    recent_transactions: [],
    upcoming_bills: [],
    savings_goals: [],
    emergency_fund: null,
    ...overrides,
  };
}

function makeAccount(id: number, isActive: boolean): Account {
  return {
    id,
    user_id: 1,
    owner_name: 'Andi',
    family_id: 1,
    name: `Akun ${id}`,
    type: 'bank',
    initial_balance: 1_000_000,
    current_balance: 1_000_000,
    currency: 'IDR',
    space: 'keluarga',
    is_active: isActive,
    created_at: '2026-11-01T00:00:00Z',
    updated_at: '2026-11-01T00:00:00Z',
  };
}

test('computeDashboardMetrics calculates wealth shares, savings rate, and month-over-month deltas accurately', () => {
  const summary = makeSummary();
  const cashFlow: CashFlowPoint[] = [
    { label: 'Okt 2026', month: 10, year: 2026, income: 10_000_000, expense: 8_000_000, net: 2_000_000 },
    { label: 'Nov 2026', month: 11, year: 2026, income: 15_000_000, expense: 9_000_000, net: 6_000_000 },
  ];
  const accounts = [makeAccount(1, true), makeAccount(2, true), makeAccount(3, false)];

  const result = computeDashboardMetrics(summary, cashFlow, accounts);
  assert.equal(result.totalWealth, 50_000_000);
  assert.equal(result.householdSharePct, 90);
  assert.equal(result.businessSharePct, 10);
  assert.equal(result.savingsRatePct, 40);
  assert.equal(result.activeAccountCount, 2);
  assert.equal(result.incomeDeltaPct, 50);
  assert.equal(result.expenseDeltaPct, 12.5);
  assert.equal(result.netDeltaPct, 200);
  assert.equal(result.budgetHealthyCount, 1);
  assert.equal(result.budgetAlertCount, 1);
});

test('computeDashboardMetrics handles empty/zero inputs safely without NaN', () => {
  const result = computeDashboardMetrics(null, [], []);
  assert.equal(result.totalWealth, 0);
  assert.equal(result.householdSharePct, 0);
  assert.equal(result.businessSharePct, 0);
  assert.equal(result.savingsRatePct, 0);
  assert.equal(result.activeAccountCount, 0);
  assert.equal(result.incomeDeltaPct, null);
  assert.equal(result.expenseDeltaPct, null);
  assert.equal(result.netDeltaPct, null);
  assert.equal(result.budgetHealthyCount, 0);
  assert.equal(result.budgetAlertCount, 0);
});
