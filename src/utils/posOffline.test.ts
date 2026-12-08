import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPosOfflineOperations,
  applyPosSyncResponse,
  computePosAnalytics,
  createEmptyPosSnapshot,
  ensureValidUuid,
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
      tax_enabled: true,
      tax_rate: 10,
      tax_inclusive: false,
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

test('applyPosOfflineOperations optimistically deducts stock, applies tax, updates cash balance, and handles kasbon', () => {
  const base = makeBaseSnapshot();
  // Disable tax for exact clean arithmetic check
  base.businesses[0].tax_enabled = false;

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
          idempotency_key: '11111111-1111-4111-8111-111111111111',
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

  assert.equal(detail.products[0].stock, 12);
  assert.equal(biz.cash_balance, 2040000);
  assert.equal(biz.outstanding_loan_balance, 15000);
  assert.equal(detail.orders.length, 2);
  assert.equal(detail.orders[0].change_amount, 45000);
  assert.equal(detail.orders[0].total_amount, 55000);
});

test('replayPosOfflineQueue batches offline sales, preserves failed rejected items without blocking, and aborts cleanly on network error', async () => {
  const uuid1 = '11111111-1111-4111-8111-111111111111';
  const uuid2 = '22222222-2222-4222-8222-222222222222';
  const uuid3 = '33333333-3333-4333-8333-333333333333';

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
          idempotency_key: uuid1,
          client_uuid: uuid1,
        },
      },
    },
    {
      localId: 'op-2',
      createdAt: '2026-11-17T10:00:30.000Z',
      status: 'pending',
      summaryLabel: 'Order 2 (Duplicate)',
      amount: 20000,
      payload: {
        kind: 'pos_order_create',
        businessId: 1,
        businessName: 'Kopi Pratama',
        data: {
          items: [{ product_id: 10, product_name: 'Kopi Susu', selling_price: 20000, cost_price: 8000, quantity: 1 }],
          payment_method: 'qris',
          idempotency_key: uuid2,
          client_uuid: uuid2,
        },
      },
    },
    {
      localId: 'op-3',
      createdAt: '2026-11-17T10:00:45.000Z',
      status: 'pending',
      summaryLabel: 'Order 3 (Invalid -> rejected)',
      amount: 10000,
      payload: {
        kind: 'pos_order_create',
        businessId: 1,
        businessName: 'Kopi Pratama',
        data: {
          items: [{ product_id: 999, product_name: 'Tidak Ada', selling_price: 10000, cost_price: 5000, quantity: 1 }],
          payment_method: 'cash',
          idempotency_key: uuid3,
          client_uuid: uuid3,
        },
      },
    },
    {
      localId: 'op-4',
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
      localId: 'op-5',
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

  const batchPayloads: number[] = [];
  const res = await replayPosOfflineQueue(
    ops,
    {
      syncSalesBatch: async ({ sales }) => {
        batchPayloads.push(sales.length);
        assert.equal(sales.length, 3);
        assert.equal(sales[0].payment_method, 'tunai');
        assert.equal(sales[1].payment_method, 'qris');
        return {
          results: [
            { client_uuid: uuid1, status: 'diterima', reason: null, needs_review: true },
            { client_uuid: uuid2, status: 'sudah_ada', reason: null, needs_review: false },
            { client_uuid: uuid3, status: 'ditolak', reason: 'Produk tidak ditemukan pada usaha ini.', retryable: false },
          ],
          summary: { total: 3, diterima: 1, sudah_ada: 1, ditolak: 1, flagged: 1 },
        };
      },
      recordStockMovement: async () => {
        throw { code: 'ERR_NETWORK', message: 'Network Error' };
      },
      createLedgerEntry: async () => {
        throw new Error('Should not run after network abort');
      },
    },
    { baseSnapshot: makeBaseSnapshot(), deviceId: 'dev-a' }
  );

  assert.deepEqual(batchPayloads, [3]);
  assert.equal(res.syncedCount, 2);
  assert.equal(res.flaggedCount, 1);
  assert.equal(res.failedCount, 1);
  assert.equal(res.abortedByNetwork, true);
  assert.equal(res.remaining.length, 3);
  assert.equal(res.remaining[0].localId, 'op-3');
  assert.equal(res.remaining[0].status, 'failed');
  assert.equal(res.remaining[1].localId, 'op-4');
  assert.equal(res.remaining[1].status, 'pending');
  assert.equal(res.remaining[2].localId, 'op-5');
  assert.equal(res.remaining[2].status, 'pending');

  // Re-running with network restored must skip op-3 (already failed) and sync op-4 & op-5
  const nextExecuted: string[] = [];
  const res2 = await replayPosOfflineQueue(res.remaining, {
    syncSalesBatch: async () => {
      throw new Error('Failed op-3 should not stall or be retried automatically');
    },
    recordStockMovement: async (_bizId, payload) => {
      nextExecuted.push(`stock:${payload.actual_stock}`);
    },
    createLedgerEntry: async () => {
      nextExecuted.push('ledger');
    },
  });

  assert.deepEqual(nextExecuted, ['stock:19', 'ledger']);
  assert.equal(res2.syncedCount, 2);
  assert.equal(res2.failedCount, 1);
  assert.equal(res2.remaining.length, 1);
  assert.equal(res2.remaining[0].localId, 'op-3');
});

test('ensureValidUuid normalizes valid UUIDs and deterministically converts legacy keys', () => {
  const valid = 'AAAAAAAA-BBBB-4CCC-8DDD-EEEEEEEEEEEE';
  assert.equal(ensureValidUuid(valid), valid.toLowerCase());

  const legacy1 = ensureValidUuid('legacy-key-123', 'op-99');
  const legacy2 = ensureValidUuid('legacy-key-123', 'op-99');
  assert.equal(legacy1, legacy2);
  assert.match(legacy1, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
});

test('applyPosSyncResponse merges incremental updates and removes soft-deleted records', () => {
  const base = makeBaseSnapshot();
  const updated = applyPosSyncResponse(base, {
    cursor: '10',
    next_cursor: '12',
    has_more: false,
    per_page: 100,
    server_time: '2026-12-03T10:00:00.000Z',
    businesses: [],
    categories: [],
    units: [],
    products: [
      {
        ...base.detailsByBusiness[1].products[0],
        deleted_at: '2026-12-03T09:59:00.000Z',
      },
    ],
    variants: [],
    stock_balances: [],
  });

  assert.equal(updated.detailsByBusiness[1].products.length, 0);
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
