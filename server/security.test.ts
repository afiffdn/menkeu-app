import test, { after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { clearRateLimitStateForTests, createApiApp } from '../server';
import { createDemoSeedState } from './seed';
import { setInMemoryDbStateForTests } from './store';
import type { DatabaseState } from './types';

let server: http.Server;
let baseUrl = '';
let currentState: DatabaseState;

function resetSeed(): void {
  process.env.FF_SKIP_DISK_PERSIST = 'true';
  clearRateLimitStateForTests();
  currentState = createDemoSeedState();
  // Add an attachment owned by user 2 and a custom category owned by user 2 for ownership tests
  currentState.attachments.push({
    id: 99,
    user_id: 2,
    file_name: 'sari-receipt.pdf',
    mime_type: 'application/pdf',
    size_bytes: 128,
    url: '/api/v1/attachments/99',
    created_at: '2026-11-17T10:00:00.000Z',
  });
  currentState.categories.push({
    id: 99,
    family_id: null,
    user_id: 2,
    name: 'Kategori Privat Sari',
    type: 'expense',
    icon: null,
    color: '#ef4444',
    is_system: false,
  });
  currentState.notifications.push({
    id: 99,
    user_id: 2,
    title: 'Notifikasi Sari',
    message: 'Hanya untuk Sari',
    type: 'info',
    is_read: false,
    created_at: '2026-11-17T10:00:00.000Z',
  });
  setInMemoryDbStateForTests(currentState);
}

test.before(async () => {
  process.env.FF_SKIP_DISK_PERSIST = 'true';
  resetSeed();
  const app = createApiApp();
  server = http.createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, '127.0.0.1', () => resolve());
  });
  const addr = server.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${addr.port}`;
});

after(async () => {
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
  setInMemoryDbStateForTests(null);
});

beforeEach(() => {
  delete process.env.ALLOW_REGISTRATION;
  delete process.env.WORKSPACE_NO_LOGIN;
  delete process.env.CORS_ALLOWED_ORIGINS;
  delete process.env.FRONTEND_URL;
  delete process.env.SANCTUM_TOKEN_EXPIRATION;
  resetSeed();
});

async function apiFetch(
  path: string,
  options: {
    method?: string;
    token?: string | null;
    body?: unknown;
    headers?: Record<string, string>;
  } = {}
): Promise<{ status: number; headers: Headers; json: any; text: string }> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...(options.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    ...(options.headers ?? {}),
  };
  if (options.token) {
    headers.Authorization = `Bearer ${options.token}`;
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const text = await res.text();
  let json: any = null;
  try {
    json = JSON.parse(text);
  } catch {
    // non-json (CSV etc)
  }
  return { status: res.status, headers: res.headers, json, text };
}

async function loginAs(email: string, deviceType: 'web' | 'mobile' | 'cashier' = 'web', password = 'Demo1234!') {
  const res = await apiFetch('/api/v1/auth/login', {
    method: 'POST',
    body: { email, password, device_type: deviceType, device_name: `${deviceType}-test` },
  });
  assert.equal(res.status, 200, `Login gagal untuk ${email}: ${res.text}`);
  return res.json.data as { token: string; device_type: string; abilities: string[]; expires_at: string; user: { id: number } };
}

test('1. Unauthenticated requests always return 401 even if WORKSPACE_NO_LOGIN is set', async () => {
  process.env.WORKSPACE_NO_LOGIN = 'true';
  const accountsRes = await apiFetch('/api/v1/accounts');
  assert.equal(accountsRes.status, 401);

  const exportRes = await apiFetch('/api/v1/transactions/export');
  assert.equal(exportRes.status, 401);

  const attachRes = await apiFetch('/api/v1/attachments/99');
  assert.equal(attachRes.status, 401);
});

test('2. Public registration is disabled by default (403) and enforces 10-char password when enabled', async () => {
  const blocked = await apiFetch('/api/v1/auth/register', {
    method: 'POST',
    body: {
      name: 'Pengguna Baru',
      email: 'baru@example.com',
      password: 'PasswordKuat123!',
    },
  });
  assert.equal(blocked.status, 403);

  process.env.ALLOW_REGISTRATION = 'true';
  const weak = await apiFetch('/api/v1/auth/register', {
    method: 'POST',
    body: {
      name: 'Pengguna Baru',
      email: 'baru@example.com',
      password: 'Short123',
    },
  });
  assert.equal(weak.status, 422);

  const created = await apiFetch('/api/v1/auth/register', {
    method: 'POST',
    body: {
      name: 'Pengguna Baru',
      email: 'baru@example.com',
      password: 'PasswordKuat123!',
    },
  });
  assert.equal(created.status, 201);
  assert.ok(created.json.data.token);
  assert.equal(created.json.data.device_type, 'web');

  // Owner can invite/create family member even when ALLOW_REGISTRATION=false
  delete process.env.ALLOW_REGISTRATION;
  const owner = await loginAs('andi@familyfinance.id', 'web');
  const invited = await apiFetch('/api/v1/families/1/members', {
    method: 'POST',
    token: owner.token,
    body: {
      name: 'Adik Kasir',
      email: 'adik@familyfinance.id',
      role: 'member',
      relationship: 'Adik',
      password: 'AdikPassword123!',
    },
  });
  assert.equal(invited.status, 201);

  const memberLogin = await loginAs('adik@familyfinance.id', 'web', 'AdikPassword123!');
  assert.ok(memberLogin.token);
  // New member cannot invite other members or enable public registration
  assert.equal(
    (
      await apiFetch('/api/v1/families/1/members', {
        method: 'POST',
        token: memberLogin.token,
        body: { name: 'Teman', email: 'teman@example.com', role: 'member', password: 'Password1234!' },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiFetch('/api/v1/auth/register', {
        method: 'POST',
        body: { name: 'Publik', email: 'publik@example.com', password: 'Password1234!' },
      })
    ).status,
    403
  );
});

test('3. Token expiration reads SANCTUM_TOKEN_EXPIRATION in minutes, device listing, individual device revocation, and global revocation on password change', async () => {
  process.env.SANCTUM_TOKEN_EXPIRATION = '30';
  const beforeMs = Date.now();
  const webSession = await loginAs('andi@familyfinance.id', 'web');
  const diffMin = (new Date(webSession.expires_at).getTime() - beforeMs) / 60_000;
  assert.ok(diffMin >= 29 && diffMin <= 31, `Expected ~30 mins expiration, got ${diffMin}`);
  const posSession = await loginAs('andi@familyfinance.id', 'cashier');

  // List active devices
  const devicesRes = await apiFetch('/api/v1/auth/devices', { token: webSession.token });
  assert.equal(devicesRes.status, 200);
  const devices = devicesRes.json.data as Array<{ id: number; device_type: string; is_current: boolean }>;
  assert.equal(devices.length, 2);
  const cashierDevice = devices.find((d) => d.device_type === 'cashier')!;
  assert.ok(cashierDevice);

  // User 2 cannot revoke User 1's device
  const user2Session = await loginAs('sari@familyfinance.id', 'web');
  const crossRevoke = await apiFetch(`/api/v1/auth/devices/${cashierDevice.id}`, {
    method: 'DELETE',
    token: user2Session.token,
  });
  assert.equal(crossRevoke.status, 403);

  // User 1 revokes cashier device
  const revokeOk = await apiFetch(`/api/v1/auth/devices/${cashierDevice.id}`, {
    method: 'DELETE',
    token: webSession.token,
  });
  assert.equal(revokeOk.status, 200);

  const afterRevokePos = await apiFetch('/api/v1/businesses', { token: posSession.token });
  assert.equal(afterRevokePos.status, 401);

  // Expired token check
  const tokenRow = currentState.tokens.find((t) => t.token === webSession.token)!;
  tokenRow.expires_at = new Date(Date.now() - 60_000).toISOString();
  const expiredRes = await apiFetch('/api/v1/accounts', { token: webSession.token });
  assert.equal(expiredRes.status, 401);

  // Password change requires 10 chars and revokes all user tokens
  const web2 = await loginAs('andi@familyfinance.id', 'web');
  const mobile2 = await loginAs('andi@familyfinance.id', 'mobile');

  const shortPwd = await apiFetch('/api/v1/auth/password', {
    method: 'PUT',
    token: web2.token,
    body: {
      current_password: 'Demo1234!',
      password: 'Short99!',
      password_confirmation: 'Short99!',
    },
  });
  assert.equal(shortPwd.status, 422);

  const changeOk = await apiFetch('/api/v1/auth/password', {
    method: 'PUT',
    token: web2.token,
    body: {
      current_password: 'Demo1234!',
      password: 'NewStrongPassword2026!',
      password_confirmation: 'NewStrongPassword2026!',
    },
  });
  assert.equal(changeOk.status, 200);

  // Both web2 and mobile2 tokens are revoked
  assert.equal((await apiFetch('/api/v1/accounts', { token: web2.token })).status, 401);
  assert.equal((await apiFetch('/api/v1/accounts', { token: mobile2.token })).status, 401);

  // Can log in with new password
  const reLogin = await loginAs('andi@familyfinance.id', 'web', 'NewStrongPassword2026!');
  assert.ok(reLogin.token);
});

test('4. Login rate limit rejects 6th attempt within 1 minute per email and IP with 429', async () => {
  for (let i = 0; i < 5; i += 1) {
    const attempt = await apiFetch('/api/v1/auth/login', {
      method: 'POST',
      body: { email: 'andi@familyfinance.id', password: 'WrongPassword!' },
    });
    assert.equal(attempt.status, 401);
  }

  const sixth = await apiFetch('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'andi@familyfinance.id', password: 'Demo1234!' },
  });
  assert.equal(sixth.status, 429);

  // Different email can still attempt login
  const otherEmail = await apiFetch('/api/v1/auth/login', {
    method: 'POST',
    body: { email: 'sari@familyfinance.id', password: 'Demo1234!' },
  });
  assert.equal(otherEmail.status, 200);
});

test('5 & 6. Cashier device_type gets pos ability only: full POS access, 403 default deny on finance, export, attachment & bank linking', async () => {
  const cashier = await loginAs('andi@familyfinance.id', 'cashier');
  assert.equal(cashier.device_type, 'cashier');
  assert.deepEqual(cashier.abilities, ['pos']);

  // Allowed POS endpoints
  const bizList = await apiFetch('/api/v1/businesses', { token: cashier.token });
  assert.equal(bizList.status, 200);
  assert.equal(bizList.json.data.length, 1);

  const products = await apiFetch('/api/v1/businesses/1/products', { token: cashier.token });
  assert.equal(products.status, 200);

  const posSale = await apiFetch('/api/v1/businesses/1/orders', {
    method: 'POST',
    token: cashier.token,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'cash',
      paid_amount: 25000,
      idempotency_key: 'cashier-pos-sale-1',
    },
  });
  assert.equal(posSale.status, 201);

  // Cashbook entry WITHOUT personal bank linking works on POS token
  const posExpense = await apiFetch('/api/v1/businesses/1/ledger', {
    method: 'POST',
    token: cashier.token,
    body: {
      type: 'expense',
      amount: 15000,
      entry_date: '2026-11-17',
      category: 'Operasional',
      notes: 'Beli es batu',
    },
  });
  assert.equal(posExpense.status, 201);

  // Cashbook entry WITH personal bank account_id is rejected with 403
  const posBankLink = await apiFetch('/api/v1/businesses/1/ledger', {
    method: 'POST',
    token: cashier.token,
    body: {
      type: 'profit_withdrawal',
      amount: 50000,
      entry_date: '2026-11-17',
      category: 'Tarik Laba',
      account_id: 1,
    },
  });
  assert.equal(posBankLink.status, 403);

  // Personal & family routes denied with 403 (default deny)
  assert.equal((await apiFetch('/api/v1/dashboard/summary', { token: cashier.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/accounts', { token: cashier.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/transactions', { token: cashier.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/transactions/export', { token: cashier.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/attachments/99', { token: cashier.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/families', { token: cashier.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/auth/devices', { token: cashier.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/unknown-route', { token: cashier.token })).status, 403);

  // Refreshing cashier token preserves abilities ['pos']
  const refreshed = await apiFetch('/api/v1/auth/refresh', {
    method: 'POST',
    token: cashier.token,
  });
  assert.equal(refreshed.status, 200);
  assert.equal(refreshed.json.data.device_type, 'cashier');
  assert.deepEqual(refreshed.json.data.abilities, ['pos']);
  assert.equal((await apiFetch('/api/v1/accounts', { token: refreshed.json.data.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses', { token: refreshed.json.data.token })).status, 200);

  // Web token CAN access finance export
  const web = await loginAs('andi@familyfinance.id', 'web');
  const exportOk = await apiFetch('/api/v1/transactions/export', { token: web.token });
  assert.equal(exportOk.status, 200);
});

test('7. Businesses allow owner & registered family members (non-viewer full edit, viewer read-only, outsider 403)', async () => {
  // Add a viewer in family 1 and an outsider not in family 1
  const andi = await loginAs('andi@familyfinance.id', 'web');
  const viewerInvite = await apiFetch('/api/v1/families/1/members', {
    method: 'POST',
    token: andi.token,
    body: {
      name: 'Viewer Keluarga',
      email: 'viewer.bisnis@familyfinance.id',
      role: 'viewer',
      relationship: 'Keluarga',
      password: 'ViewerPass123!',
    },
  });
  assert.equal(viewerInvite.status, 201);

  process.env.ALLOW_REGISTRATION = 'true';
  const outsiderReg = await apiFetch('/api/v1/auth/register', {
    method: 'POST',
    body: {
      name: 'Orang Luar',
      email: 'outsider@example.com',
      password: 'OutsiderPass123!',
      family_name: 'Keluarga Lain',
    },
  });
  assert.equal(outsiderReg.status, 201);
  const outsiderToken = outsiderReg.json.data.token as string;
  delete process.env.ALLOW_REGISTRATION;

  // Sari (registered family admin/member in family 1) can view & edit all business data including cost_price & cancel
  const sari = await loginAs('sari@familyfinance.id', 'web');
  const sariList = await apiFetch('/api/v1/businesses', { token: sari.token });
  assert.equal(sariList.status, 200);
  assert.equal(sariList.json.data.length, 1);
  assert.equal(sariList.json.data[0].can_edit, true);

  assert.equal((await apiFetch('/api/v1/businesses/1', { token: sari.token })).status, 200);
  const editBiz = await apiFetch('/api/v1/businesses/1', {
    method: 'PUT',
    token: sari.token,
    body: { name: 'Warung Sari & Andi' },
  });
  assert.equal(editBiz.status, 200);

  const editProd = await apiFetch('/api/v1/businesses/1/products/1', {
    method: 'PUT',
    token: sari.token,
    body: { cost_price: 11000, stock: 45 },
  });
  assert.equal(editProd.status, 200);
  assert.equal(editProd.json.data.cost_price, 11000);

  const qrisOrder = await apiFetch('/api/v1/businesses/1/orders', {
    method: 'POST',
    token: sari.token,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'qris',
    },
  });
  assert.equal(qrisOrder.status, 201);
  const orderId = qrisOrder.json.data.id;

  const cancelOrder = await apiFetch(`/api/v1/businesses/1/orders/${orderId}/cancel`, {
    method: 'POST',
    token: sari.token,
  });
  assert.equal(cancelOrder.status, 200);
  assert.equal(cancelOrder.json.data.payment_status, 'cancelled');

  // Viewer in family 1 can read (200) with can_edit=false, but all writes return 403
  const viewer = await loginAs('viewer.bisnis@familyfinance.id', 'web', 'ViewerPass123!');
  const viewerList = await apiFetch('/api/v1/businesses', { token: viewer.token });
  assert.equal(viewerList.status, 200);
  assert.equal(viewerList.json.data.length, 1);
  assert.equal(viewerList.json.data[0].can_edit, false);

  assert.equal((await apiFetch('/api/v1/businesses/1', { token: viewer.token })).status, 200);
  assert.equal((await apiFetch('/api/v1/businesses/1/products', { token: viewer.token })).status, 200);
  assert.equal((await apiFetch('/api/v1/businesses/1/orders', { token: viewer.token })).status, 200);
  assert.equal((await apiFetch('/api/v1/businesses/1/ledger', { token: viewer.token })).status, 200);
  assert.equal((await apiFetch('/api/v1/businesses/1/audit-logs', { token: viewer.token })).status, 200);

  assert.equal((await apiFetch('/api/v1/businesses', { method: 'POST', token: viewer.token, body: { name: 'Dilarang' } })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1', { method: 'PUT', token: viewer.token, body: { name: 'Dilarang' } })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1', { method: 'DELETE', token: viewer.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/products', { method: 'POST', token: viewer.token, body: { name: 'X', selling_price: 5000 } })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/products/1', { method: 'PUT', token: viewer.token, body: { cost_price: 1000 } })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/products/1', { method: 'DELETE', token: viewer.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/orders', { method: 'POST', token: viewer.token, body: { items: [{ product_id: 1, quantity: 1 }], payment_method: 'cash' } })).status, 403);
  assert.equal((await apiFetch(`/api/v1/businesses/1/orders/${orderId}/confirm-payment`, { method: 'POST', token: viewer.token })).status, 403);
  assert.equal((await apiFetch(`/api/v1/businesses/1/orders/${orderId}/cancel`, { method: 'POST', token: viewer.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/ledger', { method: 'POST', token: viewer.token, body: { type: 'expense', amount: 10000, entry_date: '2026-11-17', category: 'Kas' } })).status, 403);

  // Outsider gets 403 on all business endpoints and sees 0 in list
  const outsiderList = await apiFetch('/api/v1/businesses', { token: outsiderToken });
  assert.equal(outsiderList.status, 200);
  assert.equal(outsiderList.json.data.length, 0);
  assert.equal((await apiFetch('/api/v1/businesses/1', { token: outsiderToken })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1', { method: 'PUT', token: outsiderToken, body: { name: 'Hack' } })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1', { method: 'DELETE', token: outsiderToken })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/products', { token: outsiderToken })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/orders', { token: outsiderToken })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/ledger', { token: outsiderToken })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/audit-logs', { token: outsiderToken })).status, 403);
});

test('8. Client-supplied IDs validate ownership (account_id, category_id, product_id, order_id, attachment, notification)', async () => {
  const andi = await loginAs('andi@familyfinance.id', 'web');

  // Foreign private account_id = 6 (owned by Sari)
  const foreignTxAcc = await apiFetch('/api/v1/transactions', {
    method: 'POST',
    token: andi.token,
    body: {
      type: 'expense',
      account_id: 6,
      category_id: 8,
      amount: 50000,
      transaction_date: '2026-11-17',
    },
  });
  assert.equal(foreignTxAcc.status, 403);

  // Foreign category_id = 99 (owned by Sari)
  const foreignTxCat = await apiFetch('/api/v1/transactions', {
    method: 'POST',
    token: andi.token,
    body: {
      type: 'expense',
      account_id: 1,
      category_id: 99,
      amount: 50000,
      transaction_date: '2026-11-17',
    },
  });
  assert.equal(foreignTxCat.status, 403);

  // Foreign budget category_id = 99
  const foreignBudget = await apiFetch('/api/v1/budgets', {
    method: 'POST',
    token: andi.token,
    body: {
      category_id: 99,
      amount_limit: 100000,
      year: 2026,
      month: 11,
    },
  });
  assert.equal(foreignBudget.status, 403);

  // Foreign attachment id = 99
  const foreignAttachment = await apiFetch('/api/v1/attachments/99', { token: andi.token });
  assert.equal(foreignAttachment.status, 403);

  // Foreign notification id = 99
  const foreignNotif = await apiFetch('/api/v1/notifications/99/read', {
    method: 'POST',
    token: andi.token,
  });
  assert.equal(foreignNotif.status, 403);

  // Cross-business product_id & order_id when outsider creates her own business and targets business 1's product/order
  process.env.ALLOW_REGISTRATION = 'true';
  const outsiderReg = await apiFetch('/api/v1/auth/register', {
    method: 'POST',
    body: {
      name: 'Pemilik Lain',
      email: 'otherowner@example.com',
      password: 'OtherOwnerPass123!',
      family_name: 'Keluarga Lain 2',
    },
  });
  assert.equal(outsiderReg.status, 201);
  const outsiderToken = outsiderReg.json.data.token as string;
  delete process.env.ALLOW_REGISTRATION;

  const otherBizRes = await apiFetch('/api/v1/businesses', {
    method: 'POST',
    token: outsiderToken,
    body: { name: 'Toko Lain', initial_capital: 500000 },
  });
  assert.equal(otherBizRes.status, 201);
  const otherBizId = otherBizRes.json.data.id;

  const foreignProductOrder = await apiFetch(`/api/v1/businesses/${otherBizId}/orders`, {
    method: 'POST',
    token: outsiderToken,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'cash',
      paid_amount: 30000,
      idempotency_key: 'cross-product-test',
    },
  });
  assert.equal(foreignProductOrder.status, 403);

  // Cross-business product edit/delete & order access/cancel return 403
  assert.equal(
    (
      await apiFetch(`/api/v1/businesses/${otherBizId}/products/1`, {
        method: 'PUT',
        token: outsiderToken,
        body: { stock: 99 },
      })
    ).status,
    403
  );
  assert.equal(
    (
      await apiFetch(`/api/v1/businesses/${otherBizId}/products/1`, {
        method: 'DELETE',
        token: outsiderToken,
      })
    ).status,
    403
  );
  const orderOnBiz1 = await apiFetch('/api/v1/businesses/1/orders', {
    method: 'POST',
    token: andi.token,
    body: { items: [{ product_id: 1, quantity: 1 }], payment_method: 'qris' },
  });
  assert.equal(orderOnBiz1.status, 201);
  const order1Id = orderOnBiz1.json.data.id;

  assert.equal((await apiFetch(`/api/v1/businesses/${otherBizId}/orders/${order1Id}`, { token: outsiderToken })).status, 403);
  assert.equal((await apiFetch(`/api/v1/businesses/${otherBizId}/orders/${order1Id}/confirm-payment`, { method: 'POST', token: outsiderToken })).status, 403);
  assert.equal((await apiFetch(`/api/v1/businesses/${otherBizId}/orders/${order1Id}/cancel`, { method: 'POST', token: outsiderToken })).status, 403);
});

test('9. CORS restricts origins to CORS_ALLOWED_ORIGINS and forgot-password requires FRONTEND_URL', async () => {
  process.env.CORS_ALLOWED_ORIGINS = 'https://app.contoh.id';

  const allowedPreflight = await apiFetch('/api/v1/auth/login', {
    method: 'OPTIONS',
    headers: { Origin: 'https://app.contoh.id' },
  });
  assert.equal(allowedPreflight.status, 204);
  assert.equal(allowedPreflight.headers.get('access-control-allow-origin'), 'https://app.contoh.id');

  const blockedPreflight = await apiFetch('/api/v1/auth/login', {
    method: 'OPTIONS',
    headers: { Origin: 'https://evil.example.com' },
  });
  assert.equal(blockedPreflight.status, 403);
  assert.equal(blockedPreflight.headers.get('access-control-allow-origin'), null);

  // Without FRONTEND_URL, forgot-password returns 503
  const missingFrontendUrl = await apiFetch('/api/v1/auth/forgot-password', {
    method: 'POST',
    body: { email: 'andi@familyfinance.id' },
  });
  assert.equal(missingFrontendUrl.status, 503);

  // With FRONTEND_URL configured, returns 200
  process.env.FRONTEND_URL = 'https://app.contoh.id';
  const validForgot = await apiFetch('/api/v1/auth/forgot-password', {
    method: 'POST',
    body: { email: 'andi@familyfinance.id' },
  });
  assert.equal(validForgot.status, 200);
});
