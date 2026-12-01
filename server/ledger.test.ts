import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoSeedState } from './seed';
import {
  canViewRecord,
  computeAvailableYears,
  computeDashboardSummary,
  computeMultiYearSummary,
  createTransaction,
  deleteTransaction,
  DomainError,
  recalculateAllAccountBalances,
  updateTransaction,
} from './ledger';

test('transfers move balance between accounts without counting as income or expense', () => {
  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  const beforeSummary = computeDashboardSummary(state, 1, { month: 11, year: 2026 });
  const srcBefore = state.accounts.find((a) => a.id === 1)!.current_balance;
  const dstBefore = state.accounts.find((a) => a.id === 3)!.current_balance;

  const { transaction, deduplicated } = createTransaction(state, 1, {
    type: 'transfer',
    account_id: 1,
    to_account_id: 3,
    amount: 500000,
    transaction_date: '2026-11-17',
    notes: 'Tarik tunai kas rumah',
    idempotency_key: 'test-transfer-1',
  });

  assert.equal(deduplicated, false);
  assert.equal(transaction.type, 'transfer');
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, srcBefore - 500000);
  assert.equal(state.accounts.find((a) => a.id === 3)!.current_balance, dstBefore + 500000);

  const afterSummary = computeDashboardSummary(state, 1, { month: 11, year: 2026 });
  assert.equal(afterSummary.monthly_income, beforeSummary.monthly_income);
  assert.equal(afterSummary.monthly_expense, beforeSummary.monthly_expense);
  assert.equal(afterSummary.total_balance, beforeSummary.total_balance);
});

test('idempotency key prevents duplicate transaction creation on retries', () => {
  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  const balBefore = state.accounts.find((a) => a.id === 1)!.current_balance;
  const first = createTransaction(state, 1, {
    type: 'expense',
    category_id: 8,
    account_id: 1,
    amount: 125000,
    transaction_date: '2026-11-17',
    notes: 'Makan siang',
    idempotency_key: 'idem-abc-123',
  });
  const second = createTransaction(state, 1, {
    type: 'expense',
    category_id: 8,
    account_id: 1,
    amount: 125000,
    transaction_date: '2026-11-17',
    notes: 'Makan siang',
    idempotency_key: 'idem-abc-123',
  });

  assert.equal(first.deduplicated, false);
  assert.equal(second.deduplicated, true);
  assert.equal(first.transaction.id, second.transaction.id);
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, balBefore - 125000);
});

test('updating and deleting a transaction accurately recalculates balances and monthly reports', () => {
  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  const startBal = state.accounts.find((a) => a.id === 1)!.current_balance;
  const { transaction } = createTransaction(state, 1, {
    type: 'expense',
    category_id: 8,
    account_id: 1,
    amount: 200000,
    transaction_date: '2026-11-17',
    notes: 'Belanja sayur',
  });
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, startBal - 200000);

  updateTransaction(state, 1, transaction.id, { amount: 350000 });
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, startBal - 350000);

  deleteTransaction(state, 1, transaction.id);
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, startBal);
});

test('private space isolation blocks other family members without explicit permission', () => {
  const state = createDemoSeedState();
  const sariPrivateAccount = state.accounts.find((a) => a.id === 6)!; // user_id 2, space 'pribadi'
  const sharedFamilyAccount = state.accounts.find((a) => a.id === 1)!; // user_id 1, space 'keluarga'

  assert.equal(canViewRecord(state, 1, sariPrivateAccount), false);
  assert.equal(canViewRecord(state, 3, sariPrivateAccount), false);
  assert.equal(canViewRecord(state, 3, sharedFamilyAccount), true);
  assert.equal(canViewRecord(state, 2, sariPrivateAccount), true);
});

test('expense exceeding account balance is rejected cleanly', () => {
  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  assert.throws(
    () =>
      createTransaction(state, 1, {
        type: 'expense',
        category_id: 8,
        account_id: 3, // Dompet Tunai
        amount: 999999999,
        transaction_date: '2026-11-17',
      }),
    (err: unknown) => err instanceof DomainError && err.status === 422
  );
});

test('computeAvailableYears and computeMultiYearSummary work dynamically across long-term years', () => {
  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  createTransaction(state, 1, {
    type: 'income',
    category_id: 1,
    account_id: 1,
    amount: 25000000,
    transaction_date: '2032-03-10',
    notes: 'Proyeksi tahun 2032',
  });

  const meta = computeAvailableYears(state, 1, new Date(2028, 0, 15));
  assert.ok(meta.data_years.includes(2032));
  assert.ok(meta.years.includes(2023));
  assert.ok(meta.years.includes(2033));
  assert.equal(meta.current_year, 2028);

  const series = computeMultiYearSummary(state, 1, 2026, 2032, 'all');
  assert.equal(series.length, 7);
  const y2032 = series.find((p) => p.year === 2032)!;
  assert.equal(y2032.income, 25000000);
  assert.equal(y2032.savings_rate, 100);
});

test('newly registered independent user cannot view any data from existing users or families', () => {
  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  const newUserId = 99;
  const newFamilyId = 99;
  state.users.push({
    id: newUserId,
    name: 'Budi Santoso',
    email: 'budi@contoh.id',
    password_hash: 'hash',
    avatar_url: null,
    currency: 'IDR',
    created_at: new Date().toISOString(),
  });
  state.families.push({
    id: newFamilyId,
    name: 'Keluarga Santoso',
    owner_id: newUserId,
    description: null,
    created_at: new Date().toISOString(),
  });
  state.family_members.push({
    id: 99,
    family_id: newFamilyId,
    user_id: newUserId,
    role: 'owner',
    can_view_private: false,
    joined_at: new Date().toISOString(),
  });

  const existingSharedAccount = state.accounts.find((a) => a.id === 1)!;
  assert.equal(canViewRecord(state, newUserId, existingSharedAccount), false);

  const summary = computeDashboardSummary(state, newUserId, { month: 11, year: 2026 });
  assert.equal(summary.total_balance, 0);
  assert.equal(summary.monthly_income, 0);
  assert.equal(summary.monthly_expense, 0);
  assert.equal(summary.total_business_balance, 0);
  assert.equal(summary.total_wealth, 0);
  assert.equal(summary.recent_transactions.length, 0);
  assert.equal(summary.budgets.length, 0);
  assert.equal(summary.savings_goals.length, 0);
  assert.equal(summary.upcoming_bills.length, 0);
});

test('POS QRIS order stays pending until confirmed, isolates cashflow from household, and updates Total Kekayaan', async () => {
  const {
    computeUserBusinessOverview,
    confirmPosOrderPayment,
    createBusiness,
    createBusinessLedgerEntry,
    createBusinessProduct,
    createPosOrder,
    hydrateBusiness,
    listBusinessAuditLogs,
    updateBusiness,
    updateBusinessProduct,
  } = await import('./business');

  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  const summaryBefore = computeDashboardSummary(state, 1, { month: 11, year: 2026 });
  assert.equal(summaryBefore.total_wealth, summaryBefore.total_net_worth + summaryBefore.total_business_balance);

  const biz = createBusiness(state, 1, {
    name: 'Warung Bakso Maju',
    category: 'Kuliner / F&B',
    initial_capital: 2000000,
    qris_merchant_name: 'WARUNG BAKSO MAJU',
  });
  const product = createBusinessProduct(state, 1, biz.id, {
    name: 'Bakso Spesial',
    category: 'Makanan',
    selling_price: 25000,
    cost_price: 12000,
    stock: 20,
    track_stock: true,
    image_url: 'https://example.com/bakso.jpg',
  });

  // Create pending QRIS order
  const { order: pendingOrder } = createPosOrder(state, 1, biz.id, {
    items: [{ product_id: product.id, quantity: 4 }],
    payment_method: 'qris',
    customer_name: 'Budi',
  });

  assert.equal(pendingOrder.payment_status, 'pending');
  assert.equal(pendingOrder.total_amount, 100000);
  assert.ok(pendingOrder.qris_payload && pendingOrder.qris_payload.includes('5406100000'));
  assert.equal(state.businesses.find((b) => b.id === biz.id)!.cash_balance, 2000000);
  assert.equal(state.business_products.find((p) => p.id === product.id)!.stock, 20);

  // Confirm QRIS payment -> updates business cash & stock, idempotent on repeat
  const firstConfirm = confirmPosOrderPayment(state, 1, biz.id, pendingOrder.id, 'Kasir QRIS');
  const secondConfirm = confirmPosOrderPayment(state, 1, biz.id, pendingOrder.id, 'Kasir QRIS');

  assert.equal(firstConfirm.already_paid, false);
  assert.equal(secondConfirm.already_paid, true);
  assert.equal(firstConfirm.order.payment_status, 'paid');
  assert.equal(state.businesses.find((b) => b.id === biz.id)!.cash_balance, 2100000);
  assert.equal(state.business_products.find((p) => p.id === product.id)!.stock, 16);

  // Household monthly income/expense must stay isolated from business sales, while Total Kekayaan increases!
  const summaryAfter = computeDashboardSummary(state, 1, { month: 11, year: 2026 });
  assert.equal(summaryAfter.monthly_income, summaryBefore.monthly_income);
  assert.equal(summaryAfter.monthly_expense, summaryBefore.monthly_expense);
  assert.equal(summaryAfter.total_business_balance, summaryBefore.total_business_balance + 2100000);
  assert.equal(summaryAfter.total_wealth, summaryAfter.total_net_worth + summaryAfter.total_business_balance);

  // Profit withdrawal to household bank account conserves Total Kekayaan
  const bcaBefore = state.accounts.find((a) => a.id === 1)!.current_balance;
  createBusinessLedgerEntry(state, 1, biz.id, {
    type: 'profit_withdrawal',
    amount: 500000,
    entry_date: '2026-11-18',
    category: 'Tarik Laba ke Keluarga',
    account_id: 1,
    notes: 'Ambil profit minggu pertama',
  });
  const summaryAfterTransfer = computeDashboardSummary(state, 1, { month: 11, year: 2026 });
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, bcaBefore + 500000);
  assert.equal(state.businesses.find((b) => b.id === biz.id)!.cash_balance, 1600000);
  assert.equal(summaryAfterTransfer.total_wealth, summaryAfter.total_wealth);

  // Resetting initial capital adjusts cash balance cleanly and rejects invalid negative cash
  const updatedBiz = updateBusiness(state, 1, biz.id, { initial_capital: 2500000 });
  assert.equal(updatedBiz.initial_capital, 2500000);
  assert.equal(updatedBiz.cash_balance, 2100000);
  assert.throws(
    () => updateBusiness(state, 1, biz.id, { initial_capital: 100000 }),
    (err: unknown) => err instanceof DomainError && err.status === 422
  );

  // Family collaboration: wife (user 2, admin in same family) CAN view, edit, and create products & audit logs
  const wifeProduct = createBusinessProduct(state, 2, biz.id, {
    name: 'Es Jeruk Segar',
    category: 'Minuman',
    selling_price: 8000,
    cost_price: 3000,
    stock: 15,
  });
  assert.equal(wifeProduct.name, 'Es Jeruk Segar');

  const wifeUpdatedProduct = updateBusinessProduct(state, 2, biz.id, wifeProduct.id, {
    selling_price: 9000,
    stock: 20,
  });
  assert.equal(wifeUpdatedProduct.selling_price, 9000);
  assert.equal(wifeUpdatedProduct.stock, 20);

  // Legacy business without explicit family_id also resolves via owner's primary family
  const rawBiz = state.businesses.find((b) => b.id === biz.id)!;
  rawBiz.family_id = null;
  const stockAdjust = updateBusinessProduct(state, 2, biz.id, wifeProduct.id, { stock: 25 });
  assert.equal(stockAdjust.stock, 25);

  // Dashboard business overview for wife includes family business balance
  const wifeOverview = computeUserBusinessOverview(state, 2, 11, 2026);
  assert.ok(wifeOverview.count >= 1);
  assert.ok(wifeOverview.total_cash_balance >= 2100000);

  // Audit logs & family notifications capture actor, action, and field diffs
  const auditLogs = listBusinessAuditLogs(state, 1, biz.id);
  const stockLog = auditLogs.find((l) => l.action === 'stock_adjusted' && l.user_id === 2);
  assert.ok(stockLog);
  assert.equal(stockLog.actor_name, 'Sari Lestari');
  assert.equal(stockLog.actor_relationship, 'Pasangan');
  assert.equal(stockLog.changes[0]?.from, '20');
  assert.equal(stockLog.changes[0]?.to, '25');

  const editLog = auditLogs.find((l) => l.action === 'product_updated' && l.user_id === 2);
  assert.ok(editLog);
  assert.ok(editLog.changes.some((c) => c.field === 'selling_price'));

  assert.ok(
    state.notifications.some(
      (n) => n.user_id === 1 && n.title.includes(biz.name) && n.message.includes('Sari Lestari')
    )
  );

  // Viewer member in same family can view & read audit logs, but gets 403 on writes
  const viewerId = 77;
  state.users.push({
    id: viewerId,
    name: 'Tamu Keluarga',
    email: 'viewer@familyfinance.id',
    password_hash: 'hash',
    avatar_url: null,
    currency: 'IDR',
    created_at: new Date().toISOString(),
  });
  state.family_members.push({
    id: 77,
    family_id: 1,
    user_id: viewerId,
    role: 'viewer',
    relationship: 'Keluarga',
    can_view_private: false,
    joined_at: new Date().toISOString(),
  });
  const viewerView = hydrateBusiness(state, biz.id, 11, 2026, viewerId)!;
  assert.equal(viewerView.can_edit, false);
  assert.ok(listBusinessAuditLogs(state, viewerId, biz.id).length > 0);
  assert.throws(
    () => createBusinessProduct(state, viewerId, biz.id, { name: 'Dilarang Viewer', selling_price: 5000 }),
    (err: unknown) => err instanceof DomainError && err.status === 403
  );

  // Outsider user in a separate family gets 403 on both view and write
  const outsiderId = 88;
  state.users.push({
    id: outsiderId,
    name: 'Orang Luar',
    email: 'luar@example.com',
    password_hash: 'hash',
    avatar_url: null,
    currency: 'IDR',
    created_at: new Date().toISOString(),
  });
  state.families.push({
    id: 88,
    name: 'Keluarga Lain',
    owner_id: outsiderId,
    description: null,
    created_at: new Date().toISOString(),
  });
  state.family_members.push({
    id: 88,
    family_id: 88,
    user_id: outsiderId,
    role: 'owner',
    relationship: 'Kepala Keluarga',
    can_view_private: false,
    joined_at: new Date().toISOString(),
  });
  assert.throws(
    () => listBusinessAuditLogs(state, outsiderId, biz.id),
    (err: unknown) => err instanceof DomainError && err.status === 403
  );
  assert.throws(
    () => createBusinessProduct(state, outsiderId, biz.id, { name: 'Ilegal', selling_price: 1000 }),
    (err: unknown) => err instanceof DomainError && err.status === 403
  );
});

test('Security guards reject foreign attachments, unauthorized savings source accounts, and mismatched QRIS webhook amounts', async () => {
  const { addSavingsContribution, createTransaction } = await import('./ledger');
  const { confirmPosOrderByReference, createBusiness, createBusinessProduct, createPosOrder } = await import('./business');

  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  // Create an isolated outsider user (not a member of family 1)
  const outsiderId = state.users.length + 10;
  state.users.push({
    id: outsiderId,
    name: 'Outsider',
    email: 'outsider@example.com',
    password_hash: 'hash',
    avatar_url: null,
    currency: 'IDR',
    created_at: '2026-11-18T00:00:00.000Z',
  });

  // 1) Cross-user attachment_id linking must be rejected (403)
  state.attachments.push({
    id: 999,
    user_id: outsiderId,
    file_name: 'rahasia.png',
    mime_type: 'image/png',
    size_bytes: 128,
    url: '/api/v1/attachments/999',
    created_at: '2026-11-18T00:00:00.000Z',
  });
  const expenseCatId = state.categories.find((c) => c.type === 'expense')!.id;
  assert.throws(
    () =>
      createTransaction(state, 1, {
        type: 'expense',
        category_id: expenseCatId,
        account_id: 1,
        amount: 10000,
        space: 'pribadi',
        transaction_date: '2026-11-18',
        attachment_id: 999,
      }),
    (err: unknown) => err instanceof DomainError && err.status === 403
  );

  // 2) Foreign source_account_id on an unlinked savings goal must be rejected (403)
  const outsiderFamilyId = 99;
  state.families.push({
    id: outsiderFamilyId,
    name: 'Keluarga Luar',
    owner_id: outsiderId,
    description: null,
    created_at: '2026-11-18T00:00:00.000Z',
  });
  state.accounts.push({
    id: 999,
    family_id: outsiderFamilyId,
    user_id: outsiderId,
    name: 'Rekening Outsider',
    type: 'bank',
    space: 'pribadi',
    currency: 'IDR',
    initial_balance: 5000000,
    current_balance: 5000000,
    description: null,
    is_active: true,
    deleted_at: null,
    created_at: '2026-11-18T00:00:00.000Z',
    updated_at: '2026-11-18T00:00:00.000Z',
  });
  state.savings_goals.push({
    id: 999,
    family_id: 1,
    user_id: 1,
    account_id: null,
    name: 'Target Tanpa Akun',
    target_amount: 1000000,
    current_amount: 0,
    start_date: '2026-11-01',
    target_date: '2027-01-01',
    space: 'keluarga',
    status: 'active',
    created_at: '2026-11-18T00:00:00.000Z',
  });
  assert.throws(
    () =>
      addSavingsContribution(state, 1, 999, {
        source_account_id: 999,
        amount: 250000,
        contribution_date: '2026-11-18',
      }),
    (err: unknown) => err instanceof DomainError && err.status === 403
  );

  // 3) QRIS webhook payment with tampered amount must be rejected (422)
  const biz = createBusiness(state, 1, {
    name: 'Kios Uji Keamanan',
    initial_capital: 500000,
  });
  const product = createBusinessProduct(state, 1, biz.id, {
    name: 'Es Teh',
    selling_price: 10000,
    stock: 10,
  });
  const { order } = createPosOrder(state, 1, biz.id, {
    items: [{ product_id: product.id, quantity: 3 }],
    payment_method: 'qris',
  });
  assert.throws(
    () => confirmPosOrderByReference(state, order.order_code, 'Webhook QRIS', 1000),
    (err: unknown) => err instanceof DomainError && err.status === 422
  );
  const validConfirm = confirmPosOrderByReference(state, order.order_code, 'Webhook QRIS', 30000);
  assert.equal(validConfirm.order.payment_status, 'paid');
});

test('updateBusinessProduct preserves uploaded image_data when internal business-media URL is submitted on edit', async () => {
  const { createBusiness, createBusinessProduct, updateBusinessProduct } = await import('./business');
  const state = createDemoSeedState();
  const biz = createBusiness(state, 1, { name: 'Toko Keripik', initial_capital: 500000 });

  // 1x1 transparent PNG base64
  const tinyPngBase64 =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const created = createBusinessProduct(state, 1, biz.id, {
    name: 'Keripik Singkong Pedas',
    selling_price: 10000,
    cost_price: 5000,
    stock: 49,
    image_base64: tinyPngBase64,
    image_mime: 'image/png',
  });

  assert.ok(created.image_url?.startsWith('/api/v1/business-media/products/'));

  const updated = updateBusinessProduct(state, 1, biz.id, created.id, {
    selling_price: 10001,
    image_url: `https://menkeu-app-production.up.railway.app${created.image_url}`,
  });

  assert.equal(updated.selling_price, 10001);
  assert.equal(updated.image_url, created.image_url);
  const stored = state.business_products.find((p) => p.id === created.id)!;
  assert.ok(stored.image_data && stored.image_token);
});

test('owner_loan and loan_repayment track outstanding kasbon without distorting profit or household wealth', async () => {
  const {
    createBusiness,
    createBusinessLedgerEntry,
    hydrateBusiness,
    listBusinessAuditLogs,
  } = await import('./business');

  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  const biz = createBusiness(state, 1, {
    name: 'Toko Kasbon Uji',
    initial_capital: 2000000,
  });

  // 1) Owner loan without account_id ("terpakai tunai"): cash drops, loan rises, monthly_expense/profit unaffected
  const loan1 = createBusinessLedgerEntry(state, 1, biz.id, {
    type: 'owner_loan',
    amount: 300000,
    entry_date: '2026-11-20',
    category: 'Kasbon Tunai',
    notes: 'Tidak sengaja pakai uang kas untuk beli makan',
  });
  assert.equal(loan1.business.cash_balance, 1700000);
  assert.equal(loan1.business.outstanding_loan_balance, 300000);
  assert.equal(loan1.business.monthly_expense, 0);
  assert.equal(loan1.business.monthly_profit, 0);

  // Reject borrowing more than remaining business cash
  assert.throws(
    () =>
      createBusinessLedgerEntry(state, 1, biz.id, {
        type: 'owner_loan',
        amount: 2000000,
        entry_date: '2026-11-20',
        category: 'Kasbon',
      }),
    (err: unknown) => err instanceof DomainError && err.status === 422
  );

  // 2) Owner loan transferred into household bank account conserves total_wealth
  const summaryBeforeLinkedLoan = computeDashboardSummary(state, 1, { month: 11, year: 2026 });
  const bcaBefore = state.accounts.find((a) => a.id === 1)!.current_balance;

  const loan2 = createBusinessLedgerEntry(state, 1, biz.id, {
    type: 'owner_loan',
    amount: 500000,
    entry_date: '2026-11-21',
    category: 'Pinjam ke Rekening BCA',
    account_id: 1,
    notes: 'Pinjam sementara masuk rekening rumah',
  });

  assert.equal(loan2.business.cash_balance, 1200000);
  assert.equal(loan2.business.outstanding_loan_balance, 800000);
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, bcaBefore + 500000);
  const summaryAfterLinkedLoan = computeDashboardSummary(state, 1, { month: 11, year: 2026 });
  assert.equal(summaryAfterLinkedLoan.total_wealth, summaryBeforeLinkedLoan.total_wealth);
  assert.equal(summaryAfterLinkedLoan.monthly_income, summaryBeforeLinkedLoan.monthly_income);

  // 3) Reject over-repayment (> 800000)
  assert.throws(
    () =>
      createBusinessLedgerEntry(state, 1, biz.id, {
        type: 'loan_repayment',
        amount: 900000,
        entry_date: '2026-11-22',
        category: 'Kembalikan Pinjaman',
      }),
    (err: unknown) => err instanceof DomainError && err.status === 422
  );

  // 4) Partial repayment without account (cash returned directly) + full repayment from household account
  const repay1 = createBusinessLedgerEntry(state, 1, biz.id, {
    type: 'loan_repayment',
    amount: 300000,
    entry_date: '2026-11-22',
    category: 'Kembalikan Tunai',
  });
  assert.equal(repay1.business.cash_balance, 1500000);
  assert.equal(repay1.business.outstanding_loan_balance, 500000);

  const repay2 = createBusinessLedgerEntry(state, 1, biz.id, {
    type: 'loan_repayment',
    amount: 500000,
    entry_date: '2026-11-23',
    category: 'Pelunasan Pinjaman',
    account_id: 1,
  });
  assert.equal(repay2.business.cash_balance, 2000000);
  assert.equal(repay2.business.outstanding_loan_balance, 0);
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, bcaBefore);

  const hydrated = hydrateBusiness(state, biz.id, 11, 2026, 1)!;
  assert.equal(hydrated.outstanding_loan_balance, 0);

  // Reject repayment once loan is already 0
  assert.throws(
    () =>
      createBusinessLedgerEntry(state, 1, biz.id, {
        type: 'loan_repayment',
        amount: 10000,
        entry_date: '2026-11-24',
        category: 'Kembalikan Pinjaman',
      }),
    (err: unknown) => err instanceof DomainError && err.status === 422
  );

  // Audit log captures outstanding_loan_balance & cash_balance diffs
  const logs = listBusinessAuditLogs(state, 1, biz.id);
  const loanLog = logs.find((l) => l.action === 'ledger_entry_created' && l.summary.includes('Pinjam / Kasbon'));
  assert.ok(loanLog);
  assert.ok(loanLog.changes.some((c) => c.field === 'outstanding_loan_balance'));
  assert.ok(loanLog.changes.some((c) => c.field === 'cash_balance'));
});

test('deleteBusiness enforces write permissions, cascades business entities, preserves linked household tx, and notifies family', async () => {
  const {
    createBusiness,
    createBusinessLedgerEntry,
    createBusinessProduct,
    createPosOrder,
    deleteBusiness,
  } = await import('./business');

  const state = createDemoSeedState();
  recalculateAllAccountBalances(state);

  const biz = createBusiness(state, 1, {
    name: 'Usaha Uji Hapus',
    initial_capital: 1000000,
    source_account_id: 1,
  });
  const product = createBusinessProduct(state, 1, biz.id, {
    name: 'Produk Uji',
    selling_price: 25000,
    stock: 10,
  });
  const { order } = createPosOrder(state, 1, biz.id, {
    items: [{ product_id: product.id, quantity: 2 }],
    payment_method: 'cash',
  });
  const bcaAfterCapital = state.accounts.find((a) => a.id === 1)!.current_balance;
  createBusinessLedgerEntry(state, 1, biz.id, {
    type: 'profit_withdrawal',
    amount: 50000,
    entry_date: '2026-11-25',
    category: 'Tarik Laba',
    account_id: 1,
  });
  const bcaAfterWithdraw = state.accounts.find((a) => a.id === 1)!.current_balance;
  assert.equal(bcaAfterWithdraw, bcaAfterCapital + 50000);

  // Add viewer in same family & outsider in another family
  const viewerId = 78;
  state.users.push({
    id: viewerId,
    name: 'Viewer Uji',
    email: 'viewer2@familyfinance.id',
    password_hash: 'hash',
    avatar_url: null,
    currency: 'IDR',
    created_at: new Date().toISOString(),
  });
  state.family_members.push({
    id: 78,
    family_id: 1,
    user_id: viewerId,
    role: 'viewer',
    relationship: 'Keluarga',
    can_view_private: false,
    joined_at: new Date().toISOString(),
  });

  const outsiderId = 89;
  state.users.push({
    id: outsiderId,
    name: 'Outsider Uji',
    email: 'outsider2@example.com',
    password_hash: 'hash',
    avatar_url: null,
    currency: 'IDR',
    created_at: new Date().toISOString(),
  });

  // Viewer & outsider must get 403
  assert.throws(
    () => deleteBusiness(state, viewerId, biz.id),
    (err: unknown) => err instanceof DomainError && err.status === 403
  );
  assert.throws(
    () => deleteBusiness(state, outsiderId, biz.id),
    (err: unknown) => err instanceof DomainError && err.status === 403
  );

  // Family member with write role (wife user 2) can delete permanently
  deleteBusiness(state, 2, biz.id);

  assert.equal(state.businesses.some((b) => b.id === biz.id), false);
  assert.equal(state.business_products.some((p) => p.business_id === biz.id), false);
  assert.equal(state.pos_orders.some((o) => o.business_id === biz.id), false);
  assert.equal(state.pos_order_items.some((i) => i.pos_order_id === order.id), false);
  assert.equal(state.business_ledger_entries.some((e) => e.business_id === biz.id), false);
  assert.equal(state.business_audit_logs.some((l) => l.business_id === biz.id), false);

  // Linked household bank balance/transactions remain intact
  recalculateAllAccountBalances(state);
  assert.equal(state.accounts.find((a) => a.id === 1)!.current_balance, bcaAfterWithdraw);

  // Other family members receive deletion warning notification
  assert.ok(
    state.notifications.some(
      (n) => n.user_id === 1 && n.type === 'warning' && n.title.includes('Usaha Uji Hapus')
    )
  );
});



