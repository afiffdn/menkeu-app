import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyOfflineOpsToSnapshot,
  createEmptyMobileSnapshot,
  normalizeMobileSnapshot,
  replayOfflineQueue,
  type MobileDataSnapshot,
  type OfflineSyncOperation,
} from './offlineQueue';

function createSampleSnapshot(): MobileDataSnapshot {
  const base = createEmptyMobileSnapshot();
  base.accounts = [
    {
      id: 1,
      user_id: 1,
      owner_name: 'Andi',
      family_id: 1,
      name: 'BCA Utama',
      type: 'bank',
      initial_balance: 5000000,
      current_balance: 5000000,
      currency: 'IDR',
      space: 'keluarga',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
    {
      id: 2,
      user_id: 1,
      owner_name: 'Andi',
      family_id: 1,
      name: 'Dompet Tunai',
      type: 'cash',
      initial_balance: 500000,
      current_balance: 500000,
      currency: 'IDR',
      space: 'keluarga',
      is_active: true,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
    },
  ];
  base.categories = [
    { id: 8, family_id: null, user_id: null, name: 'Belanja Harian', type: 'expense', is_system: true },
    { id: 1, family_id: null, user_id: null, name: 'Gaji', type: 'income', is_system: true },
  ];
  base.summary = {
    total_balance: 5500000,
    monthly_income: 10000000,
    monthly_expense: 2000000,
    monthly_net: 8000000,
    total_savings: 3000000,
    total_emergency_fund: 10000000,
    total_investment_value: 2000000,
    total_net_worth: 20500000,
    total_business_balance: 0,
    total_wealth: 20500000,
    business_summary: {
      count: 0,
      total_cash_balance: 0,
      total_inventory_value: 0,
      monthly_revenue: 0,
      monthly_profit: 0,
      pending_qris_count: 0,
    },
    budgets: [],
    recent_transactions: [],
    upcoming_bills: [],
    savings_goals: [],
    emergency_fund: null,
  };
  return base;
}

test('applyOfflineOpsToSnapshot applies queued expense and transfer deterministically without mutating base snapshot', () => {
  const base = createSampleSnapshot();
  const ops: OfflineSyncOperation[] = [
    {
      localId: 'op-1',
      createdAt: '2026-12-01T08:00:00.000Z',
      status: 'pending',
      summaryLabel: 'Belanja Harian',
      amount: 150000,
      payload: {
        kind: 'tx_create',
        data: {
          type: 'expense',
          category_id: 8,
          account_id: 2,
          amount: 150000,
          space: 'keluarga',
          transaction_date: '2026-12-01',
          notes: 'Beli buah & sayur offline',
          idempotency_key: 'offline-1',
        },
      },
    },
    {
      localId: 'op-2',
      createdAt: '2026-12-01T08:05:00.000Z',
      status: 'pending',
      summaryLabel: 'Transfer BCA -> Dompet',
      amount: 300000,
      payload: {
        kind: 'tx_create',
        data: {
          type: 'transfer',
          account_id: 1,
          to_account_id: 2,
          amount: 300000,
          space: 'keluarga',
          transaction_date: '2026-12-01',
          notes: 'Tarik ATM',
          idempotency_key: 'offline-2',
        },
      },
    },
  ];

  const optimistic = applyOfflineOpsToSnapshot(base, ops, 'Andi', { month: 12, year: 2026 });

  // Base snapshot stays untouched
  assert.equal(base.accounts[0].current_balance, 5000000);
  assert.equal(base.transactions.length, 0);

  // Optimistic account balances & summary totals update cleanly
  assert.equal(optimistic.accounts.find((a) => a.id === 1)!.current_balance, 4700000);
  assert.equal(optimistic.accounts.find((a) => a.id === 2)!.current_balance, 650000);
  assert.equal(optimistic.summary!.total_balance, 5350000);
  assert.equal(optimistic.summary!.monthly_expense, 2150000);
  assert.equal(optimistic.summary!.monthly_income, 10000000);
  assert.equal(optimistic.transactions.length, 2);
  assert.equal(optimistic.transactions[0].reference_code, 'OFFLINE-2');
});

test('replayOfflineQueue syncs FIFO items, keeps 4xx failures inspectable, and halts gracefully if connection drops mid-sync', async () => {
  const ops: OfflineSyncOperation[] = [
    {
      localId: 'op-1',
      createdAt: '2026-12-01T08:00:00.000Z',
      status: 'pending',
      summaryLabel: 'Makan siang',
      amount: 50000,
      payload: {
        kind: 'tx_create',
        data: {
          type: 'expense',
          category_id: 8,
          account_id: 2,
          amount: 50000,
          space: 'keluarga',
          transaction_date: '2026-12-01',
          idempotency_key: 'k-1',
        },
      },
    },
    {
      localId: 'op-2',
      createdAt: '2026-12-01T08:01:00.000Z',
      status: 'pending',
      summaryLabel: 'Tagihan gagal',
      amount: 99999999,
      payload: {
        kind: 'tx_create',
        data: {
          type: 'expense',
          category_id: 8,
          account_id: 2,
          amount: 99999999,
          space: 'keluarga',
          transaction_date: '2026-12-01',
          idempotency_key: 'k-2',
        },
      },
    },
    {
      localId: 'op-3',
      createdAt: '2026-12-01T08:02:00.000Z',
      status: 'pending',
      summaryLabel: 'Koneksi putus',
      amount: 25000,
      payload: {
        kind: 'tx_create',
        data: {
          type: 'expense',
          category_id: 8,
          account_id: 2,
          amount: 25000,
          space: 'keluarga',
          transaction_date: '2026-12-01',
          idempotency_key: 'k-3',
        },
      },
    },
  ];

  const executed: string[] = [];
  const res = await replayOfflineQueue(
    ops,
    async (op) => {
      executed.push(op.localId);
      if (op.localId === 'op-2') {
        const err = Object.assign(new Error('Saldo tidak mencukupi'), { response: { status: 422 } });
        throw err;
      }
      if (op.localId === 'op-3') {
        const netErr = Object.assign(new Error('Network Error'), { code: 'ERR_NETWORK', isAxiosError: true });
        throw netErr;
      }
    },
    () => true
  );

  assert.deepEqual(executed, ['op-1', 'op-2', 'op-3']);
  assert.equal(res.syncedCount, 1);
  assert.equal(res.failedCount, 1);
  assert.equal(res.abortedOffline, true);
  assert.equal(res.remainingOps.length, 2);
  assert.equal(res.remainingOps[0].localId, 'op-2');
  assert.equal(res.remainingOps[0].status, 'failed');
  assert.equal(res.remainingOps[1].localId, 'op-3');
  assert.equal(res.remainingOps[1].status, 'pending');
});

test('normalizeMobileSnapshot coerces decimal strings and guards missing arrays without throwing', () => {
  const partialRaw = {
    investments: [
      {
        id: 7,
        family_id: 1,
        user_id: 1,
        owner_name: 'Andi',
        name: 'Reksa Dana Pasar Uang',
        platform: 'Bibit',
        type: 'mutual_fund',
        purchase_date: '2026-11-30',
        units: '15.1392' as unknown as number,
        unit_label: null as unknown as string,
        buy_price_per_unit: '1321.07' as unknown as number,
        total_cost: '20000' as unknown as number,
        current_market_price: '1322.33' as unknown as number,
        current_value: '20019' as unknown as number,
        profit_loss: '19' as unknown as number,
        profit_loss_percentage: '0.10' as unknown as number,
        space: 'keluarga',
      },
    ],
    savingsGoals: [
      {
        id: 3,
        family_id: 1,
        user_id: 1,
        owner_name: 'Andi',
        account_id: null,
        account_name: null,
        name: 'Pendidikan Anak',
        target_amount: '10000000' as unknown as number,
        current_amount: '2500000' as unknown as number,
        progress_percentage: '25' as unknown as number,
        start_date: '2026-01-01',
        target_date: '2027-01-01',
        space: 'keluarga',
        status: 'active',
        created_at: '2026-01-01T00:00:00Z',
      },
    ],
    // Intentionally omit accounts, budgets, bills, summary, etc. to simulate legacy partial cache
  } as Partial<MobileDataSnapshot>;

  const normalized = normalizeMobileSnapshot(partialRaw);

  assert.deepEqual(normalized.accounts, []);
  assert.deepEqual(normalized.budgets, []);
  assert.deepEqual(normalized.bills, []);
  assert.equal(normalized.summary, null);

  assert.equal(normalized.investments[0].units, 15.1392);
  assert.equal(normalized.investments[0].units.toFixed(4), '15.1392');
  assert.equal(normalized.investments[0].profit_loss_percentage.toFixed(2), '0.10');
  assert.equal(normalized.investments[0].unit_label, 'unit');

  assert.equal(normalized.savingsGoals[0].target_amount, 10000000);
  assert.equal(normalized.savingsGoals[0].progress_percentage.toFixed(0), '25');
  assert.deepEqual(normalized.savingsGoals[0].contributions, []);
});

