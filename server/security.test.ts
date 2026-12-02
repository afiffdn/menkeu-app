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
});

test('3. Token expiration, device listing, individual device revocation, and global revocation on password change', async () => {
  const webSession = await loginAs('andi@familyfinance.id', 'web');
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

test('7. Businesses and all POS sub-resources are strictly owner-only (family co-members get 403)', async () => {
  const sari = await loginAs('sari@familyfinance.id', 'web');

  const list = await apiFetch('/api/v1/businesses', { token: sari.token });
  assert.equal(list.status, 200);
  assert.equal(list.json.data.length, 0);

  assert.equal((await apiFetch('/api/v1/businesses/1', { token: sari.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/products', { token: sari.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/orders', { token: sari.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/ledger', { token: sari.token })).status, 403);
  assert.equal((await apiFetch('/api/v1/businesses/1/audit-logs', { token: sari.token })).status, 403);
  assert.equal(
    (await apiFetch('/api/v1/businesses/1', { method: 'DELETE', token: sari.token })).status,
    403
  );
});

test('8. Client-supplied IDs validate ownership (account_id, category_id, product_id, attachment, notification)', async () => {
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

  // Foreign POS product_id when Sari creates her own business and orders Andi's product_id = 1
  const sari = await loginAs('sari@familyfinance.id', 'web');
  const sariBizRes = await apiFetch('/api/v1/businesses', {
    method: 'POST',
    token: sari.token,
    body: { name: 'Toko Sari', initial_capital: 500000 },
  });
  assert.equal(sariBizRes.status, 201);
  const sariBizId = sariBizRes.json.data.id;

  const foreignProductOrder = await apiFetch(`/api/v1/businesses/${sariBizId}/orders`, {
    method: 'POST',
    token: sari.token,
    body: {
      items: [{ product_id: 1, quantity: 1 }],
      payment_method: 'cash',
      paid_amount: 30000,
      idempotency_key: 'cross-product-test',
    },
  });
  assert.equal(foreignProductOrder.status, 403);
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
