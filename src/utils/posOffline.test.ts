import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPosOfflineOperations,
  computePosAnalytics,
  createEmptyPosSnapshot,
  replayPosOfflineQueue,
  type PosDataSnapshot,
  type PosOfflineOperation,
} from './posOffline';

function makeBaseSnapshot(): PosDataSnapshot {
  const base = createEmptyPosSnapshot();
  base.businesses = [
    {
      id: 1,
      user_id: 1,
      owner_name: 'Andi Pratama',
      can_edit: true,
      name: 'Kopi Pratama',
      category: 'Kuliner / F&B',
      currency: 'IDR',
      initial_capital: 2000000,
      cash_balance: 2000000,
      outstanding_loan_balance: 0,
      is_active: true,
      products_count: 2,
      inventory_value: 200000,
      monthly_revenue: 100000,
      monthly_expense: 20000,
      monthly_profit: 50000,
      pending_qris_count: 0,
      created_at: '2026-11-01T08:00:00.000Z',
      updated_at: '2026-11-17T08:00:00.000Z',
    },
  ];
  base.detailsByBusiness[1] = {
    products: [
      {
        id: 10,
        business_id: 1,
        user_id: 1,
        sku: 'KOP-1',
        name: 'Kopi Susu',
        category: 'Minuman',
        selling_price: 20000,
        cost_price: 8000,
        stock: 15,
        low_stock_threshold: 5,
        track_stock: true,
        is_active: true,
        created_at: '2026-11-01T08:00:00.000Z',
        updated_at: '2026-11-01T08:00:00.000Z',
      },
    ],
    orders: [
      {
        id: 1,
        order_code: 'POS-001',
        business_id: 1,
        user_id: 1,
        cashier_name: 'Andi Pratama',
        payment_method: 'qris',
        payment_status: 'paid',
        subtotal: 40000,
        discount_amount: 0,
        tax_amount: 0,
        total_amount: 40000,
        paid_amount: 40000,
        change_amount: 0,
        paid_at: '2026-11-17T09:00:00.000Z',
        items: [
          {
            id: 1,
            pos_order_id: 1,
            product_id: 10,
            product_name: 'Kopi Susu',
            unit_price: 20000,
            cost_price: 8000,
            quantity: 2,
            line_total: 40000,
            line_cost: 16000,
          },
        ],
        created_at: '2026-11-17T09:00:00.000Z',
        updated_at: '2026-11-17T09:00:00.000Z',
      },
    ],
    ledger: [
      {
        id: 1,
        business_id: 1,
        user_id: 1,
        actor_name: 'Andi',
        type: 'expense',
        amount: 10000,
        entry_date: '2026-11-17',
        category: 'Operasional',
        created_at: '2026-11-17T08:30:00.000Z',
      },
    ],
    auditLogs: [],
  };
  return base;
}

test('applyPosOfflineOperations optimistically deducts stock, updates cash balance, and handles kasbon/expenses', () => {
  const base = makeBaseSnapshot();
  const ops: PosOfflineOperation[] = [
    {
      localId: 'op-sale-1',
      createdAt: '2026-11-17T10:00:00.000Z',
      status: 'pending',
      summaryLabel: 'Penjualan Tunai',
      amount: 55000,
      payload: {
        kind: 'pos_order_create',
        businessId: 1,
        businessName: 'Kopi Pratama',
        data: {
          items: [
            {
              product_id: 10,
              product_name: 'Kopi Susu',
              selling_price: 20000,
              cost_price: 8000,
              quantity: 3,
            },
          ],
          payment_method: 'cash',
          discount_amount: 5000,
          paid_amount: 100000,
          idempotency_key: 'idem-offline-pos-1',
        },
      },
    },
    {
      localId: 'op-loan-1',
      createdAt: '2026-11-17T10:05:00.000Z',
      status: 'pending',
      summaryLabel: 'Pinjam Kasbon',
      amount: 15000,
      payload: {
        kind: 'pos_ledger_create',
        businessId: 1,
        businessName: 'Kopi Pratama',
        data: {
          type: 'owner_loan',
          amount: 15000,
          entry_date: '2026-11-17',
          category: 'Kasbon Pemilik',
          notes: 'Beli bensin',
        },
      },
    },
  ];

  const optimistic = applyPosOfflineOperations(base, ops);
  const biz = optimistic.businesses[0];
  const detail = optimistic.detailsByBusiness[1];

  // Stock deducted: 15 - 3 = 12
  assert.equal(detail.products[0].stock, 12);
  // Cash: 2,000,000 + 55,000 - 15,000 = 2,040,000
  assert.equal(biz.cash_balance, 2040000);
  // Outstanding loan increased by 15,000
  assert.equal(biz.outstanding_loan_balance, 15000);
  // Order list prepends synthetic paid offline order with change = 45,000
  assert.equal(detail.orders.length, 2);
  assert.equal(detail.orders[0].change_amount, 45000);
  assert.equal(detail.orders[0].total_amount, 55000);
});

test('replayPosOfflineQueue executes FIFO and aborts gracefully on network error without losing trailing ops', async () => {
  const ops: PosOfflineOperation[] = [
    {
      localId: 'op-1',
      createdAt: '2026-11-17T10:00:00.000Z',
      status: 'pending',
      summaryLabel: 'Order 1',
      amount: 20000,
      payload: {
        kind: 'pos_order_create',
        businessId: 1,
        businessName: 'Kopi Pratama',
        data: {
          items: [{ product_id: 10, product_name: 'Kopi Susu', selling_price: 20000, cost_price: 8000, quantity: 1 }],
          payment_method: 'cash',
          paid_amount: 20000,
          idempotency_key: 'k1',
        },
      },
    },
    {
      localId: 'op-2',
      createdAt: '2026-11-17T10:01:00.000Z',
      status: 'pending',
      summaryLabel: 'Stok',
      amount: 0,
      payload: {
        kind: 'pos_stock_adjust',
        businessId: 1,
        productId: 10,
        productName: 'Kopi Susu',
        delta: 5,
        newStock: 19,
      },
    },
    {
      localId: 'op-3',
      createdAt: '2026-11-17T10:02:00.000Z',
      status: 'pending',
      summaryLabel: 'Pengeluaran',
      amount: 12000,
      payload: {
        kind: 'pos_ledger_create',
        businessId: 1,
        businessName: 'Kopi Pratama',
        data: {
          type: 'expense',
          amount: 12000,
          entry_date: '2026-11-17',
          category: 'Es Batu',
        },
      },
    },
  ];

  const executed: string[] = [];
  const res = await replayPosOfflineQueue(ops, {
    createOrder: async () => {
      executed.push('order');
    },
    updateStock: async () => {
      throw { code: 'ERR_NETWORK', message: 'Network Error' };
    },
    createLedgerEntry: async () => {
      executed.push('ledger');
    },
  });

  assert.deepEqual(executed, ['order']);
  assert.equal(res.syncedCount, 1);
  assert.equal(res.abortedByNetwork, true);
  assert.equal(res.remaining.length, 2);
  assert.equal(res.remaining[0].localId, 'op-2');
  assert.equal(res.remaining[1].localId, 'op-3');
});

test('computePosAnalytics aggregates revenue, COGS, gross profit, method breakdown, and top products', () => {
  const base = makeBaseSnapshot();
  const detail = base.detailsByBusiness[1];
  const analytics = computePosAnalytics(detail.orders, detail.ledger, '2026-11-17');

  assert.equal(analytics.paidOrdersCount, 1);
  assert.equal(analytics.totalRevenue, 40000);
  assert.equal(analytics.totalCogs, 16000);
  assert.equal(analytics.grossProfit, 24000);
  assert.equal(analytics.grossMarginPercent, 60);
  assert.equal(analytics.totalBusinessExpense, 10000);
  assert.equal(analytics.netCashflow, 30000);
  assert.equal(analytics.todayRevenue, 40000);
  assert.equal(analytics.topProducts[0].name, 'Kopi Susu');
  assert.equal(analytics.topProducts[0].quantitySold, 2);
});
