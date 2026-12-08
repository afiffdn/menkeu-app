import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import {
  addEmergencyFundTransaction,
  addSavingsContribution,
  assertCanManageFamily,
  canUseAccount,
  canUseCategory,
  canViewRecord,
  canWriteRecord,
  computeAvailableYears,
  computeBudgets,
  computeCashFlowSeries,
  computeDashboardSummary,
  computeExpenseCategories,
  computeMultiYearSummary,
  createTransaction,
  deleteTransaction,
  DomainError,
  filterTransactions,
  generateAuthToken,
  getUserFamilyIds,
  getUserFamilyMembership,
  hydrateAccount,
  hydrateBill,
  hydrateEmergencyFund,
  hydrateFamily,
  hydrateInvestment,
  hydrateSavingsGoal,
  hydrateTransaction,
  nextId,
  payBill,
  recalculateAccountBalance,
  updateTransaction,
} from './server/ledger';
import {
  assertBusinessAccess,
  cancelPosOrder,
  canViewBusiness,
  confirmPosOrderByReference,
  confirmPosOrderPayment,
  createBusiness,
  createBusinessLedgerEntry,
  createBusinessProduct,
  createPosOrder,
  deleteBusiness,
  deleteBusinessProduct,
  hydrateBusiness,
  hydrateBusinessLedgerEntry,
  hydrateBusinessProduct,
  hydratePosOrder,
  listBusinessAuditLogs,
  updateBusiness,
  updateBusinessProduct,
} from './server/business';
import { hashPassword, verifyPassword } from './server/seed';
import { getDbState, mutateDb } from './server/store';
import type { DeviceType, TokenRecord } from './server/types';
import type { DashboardFilters, FamilyRole, SpaceType } from './src/types/finance';
import { parseFlexibleNumber, parseOptionalId, roundToPrecision } from './src/utils/formHelpers';

interface AuthedRequest extends Request {
  userId?: number;
  authToken?: string;
  tokenRecord?: TokenRecord;
  tokenAbilities?: string[];
  deviceType?: DeviceType;
}

const RATE_LIMIT_MAP = new Map<string, { count: number; resetAt: number }>();

export function clearRateLimitStateForTests(): void {
  RATE_LIMIT_MAP.clear();
}

function checkRateLimitKey(key: string, maxRequests: number, windowMs: number): boolean {
  const now = Date.now();
  const entry = RATE_LIMIT_MAP.get(key);
  if (!entry || entry.resetAt <= now) {
    RATE_LIMIT_MAP.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  if (entry.count >= maxRequests) {
    return false;
  }
  entry.count += 1;
  return true;
}

function rateLimit(maxRequests: number, windowMs: number) {
  return (req: Request, res: Response, next: NextFunction) => {
    const key = `${req.ip}:${req.path}`;
    if (!checkRateLimitKey(key, maxRequests, windowMs)) {
      return res.status(429).json({
        success: false,
        message: 'Terlalu banyak permintaan. Silakan coba beberapa saat lagi.',
      });
    }
    return next();
  };
}

function loginRateLimit(req: Request, res: Response, next: NextFunction) {
  const email = String(req.body?.email ?? '').trim().toLowerCase() || 'unknown';
  const ip = req.ip || 'unknown';
  const key = `login:${email}|${ip}`;
  if (!checkRateLimitKey(key, 5, 60_000)) {
    return res.status(429).json({
      success: false,
      message: 'Terlalu banyak percobaan login. Silakan coba lagi dalam 1 menit.',
    });
  }
  return next();
}

function sendSuccess<T>(res: Response, message: string, data: T, status = 200, meta?: unknown) {
  return res.status(status).json(
    meta ? { success: true, message, data, meta } : { success: true, message, data }
  );
}

function sendError(res: Response, message: string, status = 400, errors?: Record<string, string[]>) {
  return res.status(status).json(errors ? { success: false, message, errors } : { success: false, message });
}

function getTokenExpirationIso(): string {
  const rawStr = (process.env.SANCTUM_TOKEN_EXPIRATION ?? '').trim();
  const rawMinutes = rawStr === '' ? NaN : Number(rawStr);
  const minutes = Number.isFinite(rawMinutes) && rawMinutes >= 1 ? Math.floor(rawMinutes) : 10080;
  return new Date(Date.now() + minutes * 60_000).toISOString();
}

function parseDeviceType(raw: unknown): DeviceType | null {
  if (raw === undefined || raw === null || raw === '') return 'web';
  const val = String(raw).trim().toLowerCase();
  if (val === 'web' || val === 'mobile' || val === 'cashier') {
    return val;
  }
  return null;
}

function abilitiesForDeviceType(deviceType: DeviceType): string[] {
  return deviceType === 'cashier' ? ['pos'] : ['*'];
}

function tokenHasAbility(abilities: string[], ability: 'finance' | 'pos'): boolean {
  if (abilities.includes('*')) return true;
  return abilities.includes(ability);
}

function resolveFrontendResetUrl(): string | null {
  const raw = (process.env.FRONTEND_URL || '').trim().replace(/\/+$/, '');
  if (!raw || raw.includes('MY_APP_URL')) return null;
  if (!/^https?:\/\/[^/\s]+/i.test(raw)) return null;
  return raw;
}

function serializeUser(user: import('./server/types').UserRecord) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phone: user.phone ?? null,
    occupation: user.occupation ?? null,
    birth_date: user.birth_date ?? null,
    address: user.address ?? null,
    avatar_url: user.avatar_url,
    currency: user.currency,
    created_at: user.created_at,
  };
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const rawToken = header?.startsWith('Bearer ') ? header.slice(7).trim() : null;
  if (!rawToken) {
    return sendError(res, 'Unauthenticated.', 401);
  }

  const state = getDbState();
  const tokenRow = state.tokens.find((t) => t.token === rawToken);
  if (!tokenRow || new Date(tokenRow.expires_at).getTime() <= Date.now()) {
    return sendError(res, 'Sesi berakhir atau token tidak valid.', 401);
  }

  tokenRow.last_used_at = new Date().toISOString();
  req.userId = tokenRow.user_id;
  req.authToken = rawToken;
  req.tokenRecord = tokenRow;
  req.tokenAbilities = Array.isArray(tokenRow.abilities) && tokenRow.abilities.length > 0 ? tokenRow.abilities : ['*'];
  req.deviceType = tokenRow.device_type ?? 'web';
  return next();
}

function requireAbility(ability: 'finance' | 'pos') {
  return (req: AuthedRequest, res: Response, next: NextFunction) => {
    const abilities = req.tokenAbilities ?? [];
    if (!tokenHasAbility(abilities, ability)) {
      return sendError(res, 'Token perangkat ini tidak memiliki izin untuk mengakses fitur tersebut.', 403);
    }
    return next();
  };
}

function formatLocalDateISO(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function getNowTodayISO(): string {
  return formatLocalDateISO(new Date());
}

function getNowFutureDateISO(daysFromNow: number): string {
  const now = new Date();
  return formatLocalDateISO(new Date(now.getFullYear(), now.getMonth(), now.getDate() + daysFromNow));
}

function parseFilters(query: Request['query']): DashboardFilters {
  const now = new Date();
  const month = Number(query.month) || now.getMonth() + 1;
  const year = Number(query.year) || now.getFullYear();
  const space = typeof query.space === 'string' && ['pribadi', 'keluarga', 'anak', 'all'].includes(query.space)
    ? (query.space as SpaceType | 'all')
    : 'all';
  const member_id = query.member_id && query.member_id !== 'all' ? Number(query.member_id) : 'all';
  const account_id = query.account_id && query.account_id !== 'all' ? Number(query.account_id) : 'all';

  return { month, year, space, member_id, account_id };
}

function escapeHtml(val: unknown): string {
  return String(val ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function sanitizeSpreadsheetCell(val: string | number | null | undefined): string {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? String(val) : '0';
  }
  const str = String(val ?? '');
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

function buildCsvContent(rows: Array<Record<string, string | number | null | undefined>>, headers: string[]): string {
  const escapeCell = (val: string | number | null | undefined) => {
    const str = sanitizeSpreadsheetCell(val);
    if (str.includes(',') || str.includes('"') || str.includes('\n') || str.includes('\r')) {
      return `"${str.replaceAll('"', '""')}"`;
    }
    return str;
  };
  const lines = [
    headers.map((h) => escapeCell(h)).join(','),
    ...rows.map((r) => headers.map((h) => escapeCell(r[h])).join(',')),
  ];
  return `\uFEFF${lines.join('\r\n')}`;
}

function buildExcelHtml(title: string, rows: Array<Record<string, string | number | null | undefined>>, headers: string[]): string {
  const th = headers
    .map((h) => `<th style="background:#0f172a;color:#fff;padding:6px 10px;border:1px solid #cbd5e1;">${escapeHtml(h)}</th>`)
    .join('');
  const tr = rows
    .map(
      (r) =>
        `<tr>${headers
          .map((h) => `<td style="padding:6px 10px;border:1px solid #e2e8f0;">${escapeHtml(sanitizeSpreadsheetCell(r[h]))}</td>`)
          .join('')}</tr>`
    )
    .join('');
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><title>${escapeHtml(title)}</title></head><body><h3>${escapeHtml(title)}</h3><table><thead><tr>${th}</tr></thead><tbody>${tr}</tbody></table></body></html>`;
}

function getAllowedCorsOrigins(): Set<string> {
  const envOrigins = (process.env.CORS_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim().replace(/\/+$/, ''))
    .filter((s) => Boolean(s) && s !== '*');

  if (envOrigins.length > 0) {
    return new Set(envOrigins);
  }

  const fallback = new Set<string>();
  const frontendUrl = resolveFrontendResetUrl();
  if (frontendUrl) {
    fallback.add(frontendUrl);
  }
  if (process.env.NODE_ENV !== 'production') {
    fallback.add('http://localhost:3000');
    fallback.add('http://127.0.0.1:3000');
    if (process.env.APP_URL && /^https?:\/\//i.test(process.env.APP_URL) && !process.env.APP_URL.includes('MY_APP_URL')) {
      fallback.add(process.env.APP_URL.trim().replace(/\/+$/, ''));
    }
  }
  return fallback;
}

export function createApiApp(): express.Express {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '10mb' }));

  app.use('/api', (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    const origin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (origin) {
      res.setHeader('Vary', 'Origin');
      if (getAllowedCorsOrigins().has(origin)) {
        res.header('Access-Control-Allow-Origin', origin);
        res.header('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Idempotency-Key');
        res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
      } else if (req.method === 'OPTIONS') {
        return res.sendStatus(403);
      }
    }
    if (req.method === 'OPTIONS') {
      return res.sendStatus(204);
    }
    return next();
  });

  const api = express.Router();

  // ---------------- AUTH ----------------
  api.post('/auth/register', rateLimit(20, 60_000), (req, res) => {
    if (process.env.ALLOW_REGISTRATION !== 'true') {
      return sendError(res, 'Registrasi akun baru dinonaktifkan oleh administrator.', 403);
    }

    const { name, email, password, family_name, device_name, device_type } = req.body ?? {};
    const parsedDeviceType = parseDeviceType(device_type);
    const errors: Record<string, string[]> = {};
    if (!name || String(name).trim().length < 2) errors.name = ['Nama lengkap minimal 2 karakter.'];
    if (!email || !String(email).includes('@')) errors.email = ['Format email tidak valid.'];
    if (!password || String(password).length < 10) errors.password = ['Kata sandi minimal 10 karakter.'];
    if (!parsedDeviceType) errors.device_type = ['Jenis perangkat harus web, mobile, atau cashier.'];
    if (Object.keys(errors).length > 0) return sendError(res, 'Validasi gagal', 422, errors);

    try {
      const result = mutateDb((state) => {
        const normalizedEmail = String(email).trim().toLowerCase();
        if (state.users.some((u) => u.email.toLowerCase() === normalizedEmail)) {
          throw new DomainError('Email sudah terdaftar.', 422, { email: ['Email ini sudah digunakan.'] });
        }

        const now = new Date().toISOString();
        const userId = nextId(state, 'users');
        const user = {
          id: userId,
          name: String(name).trim(),
          email: normalizedEmail,
          password_hash: hashPassword(String(password)),
          avatar_url: null,
          currency: 'IDR',
          created_at: now,
        };
        state.users.push(user);

        if (family_name) {
          const familyId = nextId(state, 'families');
          state.families.push({
            id: familyId,
            name: String(family_name).trim(),
            owner_id: userId,
            description: 'Keluarga utama',
            created_at: now,
          });
          state.family_members.push({
            id: nextId(state, 'family_members'),
            family_id: familyId,
            user_id: userId,
            role: 'owner',
            can_view_private: false,
            joined_at: now,
          });
        }

        const token = generateAuthToken();
        const resolvedDeviceType = parsedDeviceType!;
        const abilities = abilitiesForDeviceType(resolvedDeviceType);
        const expiresAt = getTokenExpirationIso();
        state.tokens.push({
          id: nextId(state, 'tokens'),
          token,
          user_id: userId,
          device_name: typeof device_name === 'string' && device_name.trim() ? device_name.trim() : `${resolvedDeviceType}-client`,
          device_type: resolvedDeviceType,
          abilities,
          last_used_at: null,
          created_at: now,
          expires_at: expiresAt,
        });

        return {
          token,
          device_type: resolvedDeviceType,
          abilities,
          expires_at: expiresAt,
          user: serializeUser(user),
        };
      });

      return sendSuccess(res, 'Registrasi berhasil', result, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal melakukan registrasi.', 500);
    }
  });

  api.post('/auth/login', loginRateLimit, (req, res) => {
    const { email, password, device_name, device_type } = req.body ?? {};
    const parsedDeviceType = parseDeviceType(device_type);
    if (!email || !password || !parsedDeviceType) {
      return sendError(res, 'Validasi gagal', 422, {
        ...(email ? {} : { email: ['Email wajib diisi.'] }),
        ...(password ? {} : { password: ['Kata sandi wajib diisi.'] }),
        ...(parsedDeviceType ? {} : { device_type: ['Jenis perangkat harus web, mobile, atau cashier.'] }),
      });
    }

    const result = mutateDb((state) => {
      const normalizedEmail = String(email).trim().toLowerCase();
      const user = state.users.find((u) => u.email.toLowerCase() === normalizedEmail);
      if (!user || !verifyPassword(String(password), user.password_hash)) {
        return null;
      }
      const now = new Date().toISOString();
      const token = generateAuthToken();
      const abilities = abilitiesForDeviceType(parsedDeviceType);
      const expiresAt = getTokenExpirationIso();
      state.tokens.push({
        id: nextId(state, 'tokens'),
        token,
        user_id: user.id,
        device_name: typeof device_name === 'string' && device_name.trim() ? device_name.trim() : `${parsedDeviceType}-client`,
        device_type: parsedDeviceType,
        abilities,
        last_used_at: null,
        created_at: now,
        expires_at: expiresAt,
      });
      return {
        token,
        device_type: parsedDeviceType,
        abilities,
        expires_at: expiresAt,
        user: serializeUser(user),
      };
    });

    if (!result) {
      return sendError(res, 'Email atau kata sandi salah.', 401);
    }
    return sendSuccess(res, 'Login berhasil', result);
  });

  api.post('/auth/forgot-password', rateLimit(10, 60_000), (req, res) => {
    const emailRaw = String(req.body?.email ?? '').trim().toLowerCase();
    if (!emailRaw || !emailRaw.includes('@')) {
      return sendError(res, 'Validasi gagal', 422, {
        email: ['Format email tidak valid.'],
      });
    }

    const frontendBase = resolveFrontendResetUrl();
    if (!frontendBase) {
      return sendError(
        res,
        'Tautan atur ulang kata sandi belum dapat dibuat karena FRONTEND_URL belum dikonfigurasi.',
        503
      );
    }

    const genericMessage =
      'Jika email terdaftar, tautan konfirmasi atur ulang kata sandi telah dikirim ke email Anda.';

    const outboxInfo = mutateDb((state) => {
      const user = state.users.find((u) => u.email.toLowerCase() === emailRaw);
      if (!user) return null;

      const plainToken = crypto.randomBytes(32).toString('hex');
      const tokenHash = crypto.createHash('sha256').update(plainToken).digest('hex');
      const now = new Date();
      const expiresAt = new Date(now.getTime() + 60 * 60 * 1000).toISOString();

      state.password_resets = state.password_resets.filter((r) => r.email !== emailRaw);
      state.password_resets.push({
        email: emailRaw,
        token_hash: tokenHash,
        created_at: now.toISOString(),
        expires_at: expiresAt,
      });

      const resetUrl = `${frontendBase}/reset-password?token=${encodeURIComponent(plainToken)}&email=${encodeURIComponent(emailRaw)}`;

      return {
        email: emailRaw,
        name: user.name,
        resetUrl,
        expiresAt,
        sentAt: now.toISOString(),
      };
    });

    if (outboxInfo && process.env.FF_SKIP_DISK_PERSIST !== 'true') {
      try {
        const outboxDir = path.resolve(process.cwd(), '.data');
        if (!fs.existsSync(outboxDir)) {
          fs.mkdirSync(outboxDir, { recursive: true });
        }
        fs.writeFileSync(path.join(outboxDir, 'mail_outbox.json'), JSON.stringify(outboxInfo, null, 2), 'utf8');
      } catch {
        // Ignore outbox preview log write errors
      }
    }

    return sendSuccess(res, genericMessage, null);
  });

  api.post('/auth/reset-password', rateLimit(10, 60_000), (req, res) => {
    const emailRaw = String(req.body?.email ?? '').trim().toLowerCase();
    const tokenRaw = String(req.body?.token ?? '').trim();
    const password = String(req.body?.password ?? '');
    const passwordConfirmation = String(req.body?.password_confirmation ?? '');

    const errors: Record<string, string[]> = {};
    if (!emailRaw || !emailRaw.includes('@')) errors.email = ['Format email tidak valid.'];
    if (!tokenRaw || tokenRaw.length < 10) errors.token = ['Token konfirmasi wajib diisi.'];
    if (password.length < 10) errors.password = ['Kata sandi baru minimal 10 karakter.'];
    if (password !== passwordConfirmation) errors.password_confirmation = ['Konfirmasi kata sandi tidak cocok.'];
    if (Object.keys(errors).length > 0) return sendError(res, 'Validasi gagal', 422, errors);

    try {
      mutateDb((state) => {
        const record = state.password_resets.find((r) => r.email === emailRaw);
        const submittedHash = crypto.createHash('sha256').update(tokenRaw).digest('hex');
        const isExpired = !record || new Date(record.expires_at).getTime() <= Date.now();
        const isTokenMatch =
          record &&
          record.token_hash.length === submittedHash.length &&
          crypto.timingSafeEqual(Buffer.from(record.token_hash, 'utf8'), Buffer.from(submittedHash, 'utf8'));

        if (!record || isExpired || !isTokenMatch) {
          throw new DomainError('Tautan atau token konfirmasi tidak valid atau sudah kedaluwarsa.', 422, {
            token: ['Tautan atau token konfirmasi tidak valid atau sudah kedaluwarsa.'],
          });
        }

        const user = state.users.find((u) => u.email.toLowerCase() === emailRaw);
        if (!user) {
          state.password_resets = state.password_resets.filter((r) => r.email !== emailRaw);
          throw new DomainError('Akun pengguna tidak ditemukan.', 404);
        }

        user.password_hash = hashPassword(password);
        state.password_resets = state.password_resets.filter((r) => r.email !== emailRaw);
        state.tokens = state.tokens.filter((t) => t.user_id !== user.id);
      });

      return sendSuccess(res, 'Kata sandi berhasil diperbarui. Silakan masuk dengan kata sandi baru Anda.', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui kata sandi.', 500);
    }
  });

  api.put('/auth/password', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const currentPassword = String(req.body?.current_password ?? '');
    const password = String(req.body?.password ?? '');
    const passwordConfirmation = String(req.body?.password_confirmation ?? '');

    const errors: Record<string, string[]> = {};
    if (!currentPassword) errors.current_password = ['Kata sandi saat ini wajib diisi.'];
    if (password.length < 10) errors.password = ['Kata sandi baru minimal 10 karakter.'];
    if (password !== passwordConfirmation) errors.password_confirmation = ['Konfirmasi kata sandi tidak cocok.'];
    if (Object.keys(errors).length > 0) return sendError(res, 'Validasi gagal', 422, errors);

    try {
      mutateDb((state) => {
        const user = state.users.find((u) => u.id === req.userId);
        if (!user) throw new DomainError('Pengguna tidak ditemukan.', 404);
        if (!verifyPassword(currentPassword, user.password_hash)) {
          throw new DomainError('Kata sandi saat ini tidak sesuai.', 422, {
            current_password: ['Kata sandi saat ini tidak sesuai.'],
          });
        }
        user.password_hash = hashPassword(password);
        state.tokens = state.tokens.filter((t) => t.user_id !== user.id);
      });
      return sendSuccess(
        res,
        'Kata sandi berhasil diperbarui dan semua sesi perangkat telah dicabut. Silakan masuk kembali.',
        null
      );
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui kata sandi.', 500);
    }
  });

  api.get('/auth/devices', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const nowMs = Date.now();
    const devices = state.tokens
      .filter((t) => t.user_id === req.userId && new Date(t.expires_at).getTime() > nowMs)
      .sort((a, b) => b.created_at.localeCompare(a.created_at) || b.id - a.id)
      .map((t) => ({
        id: t.id,
        name: t.device_name,
        device_type: t.device_type ?? 'web',
        abilities: t.abilities ?? ['*'],
        last_used_at: t.last_used_at ?? null,
        expires_at: t.expires_at,
        created_at: t.created_at,
        is_current: t.token === req.authToken,
      }));
    return sendSuccess(res, 'Daftar perangkat aktif berhasil dimuat', devices);
  });

  api.delete('/auth/devices/:tokenId', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const tokenId = Number(req.params.tokenId);
    try {
      mutateDb((state) => {
        const target = state.tokens.find((t) => t.id === tokenId);
        if (!target) {
          throw new DomainError('Sesi perangkat tidak ditemukan.', 404);
        }
        if (target.user_id !== req.userId) {
          throw new DomainError('Anda tidak memiliki izin mencabut sesi perangkat ini.', 403);
        }
        state.tokens = state.tokens.filter((t) => t.id !== tokenId);
      });
      return sendSuccess(res, 'Akses perangkat berhasil dicabut.', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal mencabut akses perangkat.', 500);
    }
  });

  api.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    mutateDb((state) => {
      state.tokens = state.tokens.filter((t) => t.token !== req.authToken);
    });
    return sendSuccess(res, 'Logout berhasil', null);
  });

  api.post('/auth/refresh', requireAuth, (req: AuthedRequest, res) => {
    const refreshed = mutateDb((state) => {
      const existing = state.tokens.find((t) => t.token === req.authToken);
      const deviceName = existing?.device_name ?? 'web-client';
      const deviceType: DeviceType = existing?.device_type ?? 'web';
      const abilities = existing?.abilities?.length ? [...existing.abilities] : abilitiesForDeviceType(deviceType);

      state.tokens = state.tokens.filter((t) => t.token !== req.authToken);
      const token = generateAuthToken();
      const expiresAt = getTokenExpirationIso();
      state.tokens.push({
        id: nextId(state, 'tokens'),
        token,
        user_id: req.userId!,
        device_name: deviceName,
        device_type: deviceType,
        abilities,
        last_used_at: null,
        created_at: new Date().toISOString(),
        expires_at: expiresAt,
      });
      return {
        token,
        device_type: deviceType,
        abilities,
        expires_at: expiresAt,
      };
    });
    return sendSuccess(res, 'Token berhasil diperbarui', refreshed);
  });

  api.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const state = getDbState();
    const user = state.users.find((u) => u.id === req.userId);
    if (!user) return sendError(res, 'Pengguna tidak ditemukan.', 404);
    const canFinance = tokenHasAbility(req.tokenAbilities ?? [], 'finance');
    const memberships = canFinance ? state.family_members.filter((m) => m.user_id === user.id) : [];
    const families = memberships.map((m) => hydrateFamily(state, m.family_id)).filter(Boolean);
    return sendSuccess(res, 'Profil pengguna berhasil dimuat', {
      user: serializeUser(user),
      families,
      device_type: req.deviceType ?? 'web',
      abilities: req.tokenAbilities ?? ['*'],
    });
  });

  api.put('/auth/me', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { name, email, phone, occupation, birth_date, address, currency } = req.body ?? {};
    const errors: Record<string, string[]> = {};
    if (name !== undefined && String(name).trim().length < 2) {
      errors.name = ['Nama lengkap minimal 2 karakter.'];
    }
    if (email !== undefined && String(email).trim() !== '' && !String(email).includes('@')) {
      errors.email = ['Format email tidak valid.'];
    }
    if (Object.keys(errors).length > 0) {
      return sendError(res, 'Validasi gagal', 422, errors);
    }

    try {
      const updated = mutateDb((state) => {
        const user = state.users.find((u) => u.id === req.userId);
        if (!user) throw new DomainError('Pengguna tidak ditemukan.', 404);

        if (email !== undefined && String(email).trim() !== '') {
          const normalizedEmail = String(email).trim().toLowerCase();
          const duplicate = state.users.some(
            (u) => u.id !== user.id && u.email.toLowerCase() === normalizedEmail
          );
          if (duplicate) {
            throw new DomainError('Email sudah digunakan pengguna lain.', 422, {
              email: ['Email ini sudah terdaftar.'],
            });
          }
          user.email = normalizedEmail;
        }
        if (name !== undefined && String(name).trim().length >= 2) user.name = String(name).trim();
        if (phone !== undefined) user.phone = phone ? String(phone).trim() : null;
        if (occupation !== undefined) user.occupation = occupation ? String(occupation).trim() : null;
        if (birth_date !== undefined) user.birth_date = birth_date ? String(birth_date).trim() : null;
        if (address !== undefined) user.address = address ? String(address).trim() : null;
        if (currency) user.currency = String(currency).trim();

        return serializeUser(user);
      });
      return sendSuccess(res, 'Profil berhasil diperbarui', updated);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui profil.', 500);
    }
  });

  // ---------------- DASHBOARD ----------------
  api.get('/dashboard/summary', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const summary = computeDashboardSummary(state, req.userId!, filters);
    return sendSuccess(res, 'Ringkasan dashboard berhasil dimuat', summary);
  });

  api.get('/dashboard/cash-flow', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const months = Number(req.query.months) || 6;
    const data = computeCashFlowSeries(state, req.userId!, filters, months);
    return sendSuccess(res, 'Grafik arus kas berhasil dimuat', data);
  });

  api.get('/dashboard/expense-categories', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const data = computeExpenseCategories(state, req.userId!, filters);
    return sendSuccess(res, 'Kategori pengeluaran berhasil dimuat', data);
  });

  api.get('/dashboard/recent-transactions', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const txs = filterTransactions(state, req.userId!, filters)
      .slice(0, 8)
      .map((t) => hydrateTransaction(state, t));
    return sendSuccess(res, 'Transaksi terbaru berhasil dimuat', txs);
  });

  // ---------------- FAMILIES ----------------
  api.get('/families', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const famIds = getUserFamilyIds(state, req.userId!);
    const families = famIds.map((id) => hydrateFamily(state, id)).filter(Boolean);
    return sendSuccess(res, 'Daftar keluarga berhasil dimuat', families);
  });

  api.post('/families', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { name, description, head_of_family, city, address, phone } = req.body ?? {};
    if (!name || String(name).trim().length < 2) {
      return sendError(res, 'Validasi gagal', 422, { name: ['Nama keluarga minimal 2 karakter.'] });
    }
    const family = mutateDb((state) => {
      const now = new Date().toISOString();
      const id = nextId(state, 'families');
      state.families.push({
        id,
        name: String(name).trim(),
        owner_id: req.userId!,
        description: description ? String(description).trim() : null,
        head_of_family: head_of_family ? String(head_of_family).trim() : null,
        city: city ? String(city).trim() : null,
        address: address ? String(address).trim() : null,
        phone: phone ? String(phone).trim() : null,
        created_at: now,
      });
      state.family_members.push({
        id: nextId(state, 'family_members'),
        family_id: id,
        user_id: req.userId!,
        role: 'owner',
        relationship: 'Kepala Keluarga',
        can_view_private: false,
        joined_at: now,
      });
      return hydrateFamily(state, id);
    });
    return sendSuccess(res, 'Keluarga berhasil dibuat', family, 201);
  });

  api.get('/families/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const familyId = Number(req.params.id);
    const membership = getUserFamilyMembership(state, req.userId!, familyId);
    if (!membership) return sendError(res, 'Anda tidak memiliki akses ke keluarga ini.', 403);
    const fam = hydrateFamily(state, familyId);
    if (!fam) return sendError(res, 'Keluarga tidak ditemukan.', 404);
    return sendSuccess(res, 'Detail keluarga berhasil dimuat', fam);
  });

  api.put('/families/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const familyId = Number(req.params.id);
    const { name, description, head_of_family, city, address, phone } = req.body ?? {};
    if (name !== undefined && String(name).trim().length < 2) {
      return sendError(res, 'Validasi gagal', 422, { name: ['Nama keluarga minimal 2 karakter.'] });
    }
    try {
      const fam = mutateDb((state) => {
        assertCanManageFamily(state, req.userId!, familyId, ['owner', 'admin']);
        const target = state.families.find((f) => f.id === familyId);
        if (!target) throw new DomainError('Keluarga tidak ditemukan.', 404);
        if (name) target.name = String(name).trim();
        if (description !== undefined) target.description = description ? String(description).trim() : null;
        if (head_of_family !== undefined) target.head_of_family = head_of_family ? String(head_of_family).trim() : null;
        if (city !== undefined) target.city = city ? String(city).trim() : null;
        if (address !== undefined) target.address = address ? String(address).trim() : null;
        if (phone !== undefined) target.phone = phone ? String(phone).trim() : null;
        return hydrateFamily(state, familyId);
      });
      return sendSuccess(res, 'Profil keluarga berhasil diperbarui', fam);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui profil keluarga.', 500);
    }
  });

  api.post('/families/:id/members', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const familyId = Number(req.params.id);
    const { name, email, role, relationship, can_view_private, password } = req.body ?? {};
    const errors: Record<string, string[]> = {};
    if (!email || !String(email).includes('@')) {
      errors.email = ['Email anggota wajib valid.'];
    }
    const rawPassword = typeof password === 'string' && password.trim().length > 0 ? password : null;
    if (rawPassword !== null && rawPassword.length < 10) {
      errors.password = ['Password awal minimal 10 karakter.'];
    }
    if (Object.keys(errors).length > 0) {
      return sendError(res, 'Validasi gagal', 422, errors);
    }
    const validRoles: FamilyRole[] = ['admin', 'member', 'viewer'];
    const targetRole: FamilyRole = validRoles.includes(role) ? role : 'member';

    try {
      const outcome = mutateDb((state) => {
        assertCanManageFamily(state, req.userId!, familyId, ['owner', 'admin']);
        const normalizedEmail = String(email).trim().toLowerCase();
        let targetUser = state.users.find((u) => u.email.toLowerCase() === normalizedEmail);
        const now = new Date().toISOString();
        let createdNewUser = false;
        if (!targetUser) {
          const passwordToUse = rawPassword ?? crypto.randomBytes(16).toString('hex');
          targetUser = {
            id: nextId(state, 'users'),
            name: String(name || normalizedEmail.split('@')[0]).trim(),
            email: normalizedEmail,
            password_hash: hashPassword(passwordToUse),
            phone: null,
            occupation: null,
            birth_date: null,
            address: null,
            avatar_url: null,
            currency: 'IDR',
            created_at: now,
          };
          state.users.push(targetUser);
          createdNewUser = true;
        }
        if (state.family_members.some((m) => m.family_id === familyId && m.user_id === targetUser!.id)) {
          throw new DomainError('Pengguna sudah menjadi anggota keluarga ini.', 422, {
            email: ['Anggota sudah terdaftar di keluarga ini.'],
          });
        }
        state.family_members.push({
          id: nextId(state, 'family_members'),
          family_id: familyId,
          user_id: targetUser.id,
          role: targetRole,
          relationship: relationship ? String(relationship).trim() : null,
          can_view_private: Boolean(can_view_private),
          joined_at: now,
        });
        return {
          family: hydrateFamily(state, familyId),
          createdNewUser,
        };
      });
      const message = outcome.createdNewUser
        ? rawPassword
          ? 'Anggota keluarga baru berhasil ditambahkan dengan password awal yang ditentukan.'
          : 'Anggota keluarga baru berhasil ditambahkan. Anggota dapat menggunakan fitur Lupa Password untuk membuat kata sandi.'
        : 'Anggota keluarga berhasil ditambahkan (menggunakan akun yang sudah terdaftar).';
      return sendSuccess(res, message, outcome.family, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menambahkan anggota.', 500);
    }
  });

  api.patch('/families/:id/members/:memberId', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const familyId = Number(req.params.id);
    const memberId = Number(req.params.memberId);
    const { role, relationship, can_view_private } = req.body ?? {};
    try {
      const fam = mutateDb((state) => {
        assertCanManageFamily(state, req.userId!, familyId, ['owner', 'admin']);
        const member = state.family_members.find((m) => m.id === memberId && m.family_id === familyId);
        if (!member) throw new DomainError('Anggota tidak ditemukan.', 404);
        if (member.role === 'owner' && role && role !== 'owner') {
          throw new DomainError('Role Owner tidak dapat diturunkan.', 422);
        }
        if (role && ['admin', 'member', 'viewer'].includes(role)) {
          member.role = role;
        }
        if (relationship !== undefined) {
          member.relationship = relationship ? String(relationship).trim() : null;
        }
        if (typeof can_view_private === 'boolean') {
          member.can_view_private = can_view_private;
        }
        return hydrateFamily(state, familyId);
      });
      return sendSuccess(res, 'Izin anggota berhasil diperbarui', fam);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui anggota.', 500);
    }
  });

  api.delete('/families/:id/members/:memberId', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const familyId = Number(req.params.id);
    const memberId = Number(req.params.memberId);
    try {
      const fam = mutateDb((state) => {
        assertCanManageFamily(state, req.userId!, familyId, ['owner', 'admin']);
        const member = state.family_members.find((m) => m.id === memberId && m.family_id === familyId);
        if (!member) throw new DomainError('Anggota tidak ditemukan.', 404);
        if (member.role === 'owner') throw new DomainError('Pemilik keluarga tidak dapat dihapus.', 422);
        state.family_members = state.family_members.filter((m) => m.id !== memberId);
        return hydrateFamily(state, familyId);
      });
      return sendSuccess(res, 'Anggota keluarga berhasil dihapus', fam);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal menghapus anggota.', 500);
    }
  });

  // ---------------- ACCOUNTS ----------------
  api.get('/accounts', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const space = typeof req.query.space === 'string' ? req.query.space : 'all';
    const accounts = state.accounts
      .filter((a) => !a.deleted_at)
      .filter((a) => canViewRecord(state, req.userId!, a))
      .filter((a) => space === 'all' || a.space === space)
      .map((a) => hydrateAccount(state, a));
    return sendSuccess(res, 'Daftar akun keuangan berhasil dimuat', accounts);
  });

  api.post('/accounts', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { name, type, initial_balance, space, description, is_active } = req.body ?? {};
    const errors: Record<string, string[]> = {};
    if (!name || String(name).trim().length < 2) errors.name = ['Nama akun minimal 2 karakter.'];
    if (!type) errors.type = ['Jenis akun wajib dipilih.'];
    if (Number(initial_balance) < 0 || Number.isNaN(Number(initial_balance))) {
      errors.initial_balance = ['Saldo awal tidak boleh negatif.'];
    }
    if (Object.keys(errors).length > 0) return sendError(res, 'Validasi gagal', 422, errors);

    const account = mutateDb((state) => {
      const now = new Date().toISOString();
      const id = nextId(state, 'accounts');
      const famId = getUserFamilyIds(state, req.userId!)[0] ?? null;
      const rec = {
        id,
        user_id: req.userId!,
        family_id: famId,
        name: String(name).trim(),
        type,
        initial_balance: Number(initial_balance) || 0,
        current_balance: Number(initial_balance) || 0,
        currency: 'IDR',
        space: (space || 'pribadi') as SpaceType,
        description: description?.trim() || null,
        is_active: is_active !== false,
        deleted_at: null,
        created_at: now,
        updated_at: now,
      };
      state.accounts.push(rec);
      return hydrateAccount(state, rec);
    });

    return sendSuccess(res, 'Akun keuangan berhasil ditambahkan', account, 201);
  });

  api.get('/accounts/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const acc = state.accounts.find((a) => a.id === Number(req.params.id) && !a.deleted_at);
    if (!acc) return sendError(res, 'Akun tidak ditemukan.', 404);
    if (!canViewRecord(state, req.userId!, acc)) return sendError(res, 'Akses ditolak.', 403);
    return sendSuccess(res, 'Detail akun berhasil dimuat', hydrateAccount(state, acc));
  });

  api.put('/accounts/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { name, type, space, description, is_active, initial_balance } = req.body ?? {};
    try {
      const updated = mutateDb((state) => {
        const acc = state.accounts.find((a) => a.id === id && !a.deleted_at);
        if (!acc) throw new DomainError('Akun tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, acc)) throw new DomainError('Akses ditolak.', 403);
        if (name) acc.name = String(name).trim();
        if (type) acc.type = type;
        if (space) acc.space = space;
        if (description !== undefined) acc.description = description?.trim() || null;
        if (typeof is_active === 'boolean') acc.is_active = is_active;
        if (initial_balance !== undefined) acc.initial_balance = Number(initial_balance);
        acc.updated_at = new Date().toISOString();
        recalculateAccountBalance(state, acc.id);
        return hydrateAccount(state, acc);
      });
      return sendSuccess(res, 'Akun berhasil diperbarui', updated);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal memperbarui akun.', 500);
    }
  });

  api.delete('/accounts/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    try {
      mutateDb((state) => {
        const acc = state.accounts.find((a) => a.id === id && !a.deleted_at);
        if (!acc) throw new DomainError('Akun tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, acc)) throw new DomainError('Akses ditolak.', 403);
        const hasTx = state.transactions.some(
          (t) => !t.deleted_at && (t.account_id === id || t.to_account_id === id)
        );
        if (hasTx) {
          acc.is_active = false;
          acc.updated_at = new Date().toISOString();
        } else {
          acc.deleted_at = new Date().toISOString();
        }
      });
      return sendSuccess(res, 'Akun berhasil dinonaktifkan atau dihapus', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal menghapus akun.', 500);
    }
  });

  api.get('/accounts/:id/transactions', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const accountId = Number(req.params.id);
    const acc = state.accounts.find((a) => a.id === accountId && !a.deleted_at);
    if (!acc) return sendError(res, 'Akun tidak ditemukan.', 404);
    if (!canViewRecord(state, req.userId!, acc)) return sendError(res, 'Akses ditolak.', 403);

    const txs = filterTransactions(state, req.userId!, { account_id: accountId }).map((t) =>
      hydrateTransaction(state, t)
    );
    return sendSuccess(res, 'Riwayat transaksi akun berhasil dimuat', txs);
  });

  // ---------------- CATEGORIES ----------------
  api.get('/categories', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const famIds = getUserFamilyIds(state, req.userId!);
    const cats = state.categories.filter(
      (c) => c.is_system || c.user_id === req.userId || (c.family_id && famIds.includes(c.family_id))
    );
    return sendSuccess(res, 'Daftar kategori berhasil dimuat', cats);
  });

  api.post('/categories', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { name, type, color, icon } = req.body ?? {};
    if (!name || !['income', 'expense'].includes(type)) {
      return sendError(res, 'Validasi gagal', 422, { name: ['Nama dan jenis kategori wajib diisi.'] });
    }
    try {
      const cat = mutateDb((state) => {
        const famId = getUserFamilyIds(state, req.userId!)[0] ?? null;
        if (famId != null) {
          const membership = getUserFamilyMembership(state, req.userId!, famId);
          if (membership?.role === 'viewer') {
            throw new DomainError('Role Viewer tidak diizinkan menambahkan kategori.', 403);
          }
        }
        const item = {
          id: nextId(state, 'categories'),
          family_id: famId,
          user_id: req.userId!,
          name: String(name).trim(),
          type,
          icon: icon || 'Tag',
          color: color || (type === 'income' ? '#059669' : '#ef4444'),
          is_system: false,
        };
        state.categories.push(item);
        return item;
      });
      return sendSuccess(res, 'Kategori berhasil ditambahkan', cat, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menambahkan kategori.', 500);
    }
  });

  api.put('/categories/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { name, color } = req.body ?? {};
    try {
      const updated = mutateDb((state) => {
        const cat = state.categories.find((c) => c.id === id);
        if (!cat) throw new DomainError('Kategori tidak ditemukan.', 404);
        if (cat.is_system) throw new DomainError('Kategori bawaan sistem tidak dapat diubah.', 422);
        if (cat.family_id != null) {
          const membership = getUserFamilyMembership(state, req.userId!, cat.family_id);
          if (!membership || membership.role === 'viewer') {
            throw new DomainError('Akses ditolak.', 403);
          }
          if (cat.user_id !== req.userId && membership.role !== 'owner' && membership.role !== 'admin') {
            throw new DomainError('Akses ditolak.', 403);
          }
        } else if (cat.user_id !== req.userId) {
          throw new DomainError('Akses ditolak.', 403);
        }
        if (name) cat.name = String(name).trim();
        if (color) cat.color = color;
        return cat;
      });
      return sendSuccess(res, 'Kategori berhasil diperbarui', updated);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal memperbarui kategori.', 500);
    }
  });

  api.delete('/categories/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    try {
      mutateDb((state) => {
        const cat = state.categories.find((c) => c.id === id);
        if (!cat) throw new DomainError('Kategori tidak ditemukan.', 404);
        if (cat.is_system) throw new DomainError('Kategori bawaan sistem tidak dapat dihapus.', 422);
        if (cat.family_id != null) {
          const membership = getUserFamilyMembership(state, req.userId!, cat.family_id);
          if (!membership || membership.role === 'viewer') {
            throw new DomainError('Akses ditolak.', 403);
          }
          if (cat.user_id !== req.userId && membership.role !== 'owner' && membership.role !== 'admin') {
            throw new DomainError('Akses ditolak.', 403);
          }
        } else if (cat.user_id !== req.userId) {
          throw new DomainError('Akses ditolak.', 403);
        }
        state.categories = state.categories.filter((c) => c.id !== id);
      });
      return sendSuccess(res, 'Kategori berhasil dihapus', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal menghapus kategori.', 500);
    }
  });

  // ---------------- ATTACHMENTS ----------------
  api.post('/attachments', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { file_name, mime_type, content_base64 } = req.body ?? {};
    const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];
    const normalizedMime = String(mime_type || '').toLowerCase().trim();
    if (!file_name || !content_base64 || !allowedMimes.includes(normalizedMime)) {
      return sendError(res, 'Format lampiran harus JPG, PNG, WEBP, atau PDF.', 422);
    }

    const base64Data = String(content_base64).includes(',')
      ? String(content_base64).split(',', 2)[1]
      : String(content_base64);
    const buffer = Buffer.from(base64Data, 'base64');
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) {
      return sendError(res, 'Berkas lampiran tidak valid atau melebihi batas 5 MB.', 422);
    }

    try {
      const attachment = mutateDb((state) => {
        const id = nextId(state, 'attachments');
        const uploadDir = path.resolve(process.cwd(), '.data', 'uploads');
        if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir, { recursive: true });
        const rawBaseName = path.basename(String(file_name)).replace(/[^a-zA-Z0-9._-]/g, '_') || 'lampiran';
        const cleanName = rawBaseName.replace(/^\.+/, '') || 'lampiran';
        const storedName = `${id}_${cleanName}`;
        const targetPath = path.resolve(uploadDir, storedName);
        if (!targetPath.startsWith(uploadDir + path.sep)) {
          throw new DomainError('Nama file lampiran tidak valid.', 422);
        }
        fs.writeFileSync(targetPath, buffer);

        const rec = {
          id,
          user_id: req.userId!,
          file_name: cleanName,
          mime_type: normalizedMime,
          size_bytes: buffer.length,
          url: `/api/v1/attachments/${id}`,
          created_at: new Date().toISOString(),
        };
        state.attachments.push(rec);
        return rec;
      });
      return sendSuccess(res, 'Bukti transaksi berhasil diunggah', attachment, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal mengunggah lampiran.', 500);
    }
  });

  api.get('/attachments/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const state = getDbState();
    const att = state.attachments.find((a) => a.id === id);
    if (!att) return sendError(res, 'Lampiran tidak ditemukan.', 404);
    if (att.user_id !== req.userId) {
      const linkedTx = state.transactions.find((t) => t.attachment_id === att.id && !t.deleted_at);
      if (!linkedTx || !canViewRecord(state, req.userId!, linkedTx)) {
        return sendError(res, 'Akses ditolak.', 403);
      }
    }
    const uploadDir = path.resolve(process.cwd(), '.data', 'uploads');
    const filePath = path.resolve(uploadDir, `${att.id}_${path.basename(att.file_name)}`);
    if (!filePath.startsWith(uploadDir + path.sep) || !fs.existsSync(filePath)) {
      return sendError(res, 'File tidak ditemukan.', 404);
    }
    const safeDownloadName = path.basename(att.file_name).replace(/[^a-zA-Z0-9._-]/g, '_');
    res.setHeader('Content-Type', att.mime_type);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
    return res.sendFile(filePath);
  });

  // ---------------- TRANSACTIONS ----------------
  api.get('/transactions', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const page = Math.max(1, Number(req.query.page) || 1);
    const perPage = Math.min(100, Math.max(1, Number(req.query.per_page) || 15));

    const filtered = filterTransactions(state, req.userId!, {
      month: req.query.month ? Number(req.query.month) : undefined,
      year: req.query.year ? Number(req.query.year) : undefined,
      space: (req.query.space as SpaceType | 'all') || 'all',
      member_id: req.query.member_id && req.query.member_id !== 'all' ? Number(req.query.member_id) : 'all',
      account_id: req.query.account_id && req.query.account_id !== 'all' ? Number(req.query.account_id) : 'all',
      type: (req.query.type as 'income' | 'expense' | 'transfer' | 'all') || 'all',
      category_id: req.query.category_id && req.query.category_id !== 'all' ? Number(req.query.category_id) : 'all',
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      start_date: typeof req.query.start_date === 'string' ? req.query.start_date : undefined,
      end_date: typeof req.query.end_date === 'string' ? req.query.end_date : undefined,
    });

    const total = filtered.length;
    const lastPage = Math.max(1, Math.ceil(total / perPage));
    const slice = filtered.slice((page - 1) * perPage, page * perPage).map((t) => hydrateTransaction(state, t));

    return sendSuccess(res, 'Daftar transaksi berhasil dimuat', slice, 200, {
      current_page: page,
      last_page: lastPage,
      per_page: perPage,
      total,
    });
  });

  api.get('/transactions/export', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const format = req.query.format === 'excel' ? 'excel' : 'csv';
    const filtered = filterTransactions(state, req.userId!, {
      month: req.query.month ? Number(req.query.month) : undefined,
      year: req.query.year ? Number(req.query.year) : undefined,
      space: (req.query.space as SpaceType | 'all') || 'all',
      type: (req.query.type as 'income' | 'expense' | 'transfer' | 'all') || 'all',
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
    }).map((t) => hydrateTransaction(state, t));

    const rows = filtered.map((t) => ({
      Kode: t.reference_code,
      Tanggal: t.transaction_date,
      Jenis: t.type === 'income' ? 'Pemasukan' : t.type === 'expense' ? 'Pengeluaran' : 'Transfer',
      Kategori: t.category_name || '-',
      AkunAsal: t.account_name,
      AkunTujuan: t.to_account_name || '-',
      Nominal: t.amount,
      Ruang: t.space,
      Pencatat: t.recorder_name,
      Catatan: t.notes || '',
    }));

    const headers = ['Kode', 'Tanggal', 'Jenis', 'Kategori', 'AkunAsal', 'AkunTujuan', 'Nominal', 'Ruang', 'Pencatat', 'Catatan'];
    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (format === 'excel') {
      res.setHeader('Content-Type', 'application/vnd.ms-excel; charset=utf-8');
      res.setHeader('Content-Disposition', 'attachment; filename="transaksi-family-finance.xls"');
      return res.send(buildExcelHtml('Laporan Transaksi Family Finance', rows, headers));
    }

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="transaksi-family-finance.csv"');
    return res.send(buildCsvContent(rows, headers));
  });

  api.post('/transactions', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const idemHeader = req.headers['x-idempotency-key'];
    const idempotency_key =
      (typeof idemHeader === 'string' && idemHeader) || req.body?.idempotency_key || null;

    try {
      const { transaction, deduplicated } = mutateDb((state) =>
        createTransaction(state, req.userId!, {
          ...req.body,
          idempotency_key,
        })
      );
      return sendSuccess(
        res,
        deduplicated ? 'Transaksi sudah tercatat (idempotent)' : 'Transaksi berhasil disimpan',
        transaction,
        deduplicated ? 200 : 201
      );
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menyimpan transaksi.', 500);
    }
  });

  api.get('/transactions/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const tx = state.transactions.find((t) => t.id === Number(req.params.id) && !t.deleted_at);
    if (!tx) return sendError(res, 'Transaksi tidak ditemukan.', 404);
    if (!canViewRecord(state, req.userId!, tx)) return sendError(res, 'Akses ditolak.', 403);
    return sendSuccess(res, 'Detail transaksi berhasil dimuat', hydrateTransaction(state, tx));
  });

  api.put('/transactions/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    try {
      const updated = mutateDb((state) =>
        updateTransaction(state, req.userId!, Number(req.params.id), req.body ?? {})
      );
      return sendSuccess(res, 'Transaksi berhasil diperbarui', updated);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui transaksi.', 500);
    }
  });

  api.delete('/transactions/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    try {
      mutateDb((state) => deleteTransaction(state, req.userId!, Number(req.params.id)));
      return sendSuccess(res, 'Transaksi berhasil dihapus dan saldo diperbarui', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal menghapus transaksi.', 500);
    }
  });

  // ---------------- BUDGETS ----------------
  api.get('/budgets', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const data = computeBudgets(state, req.userId!, filters);
    return sendSuccess(res, 'Daftar anggaran berhasil dimuat', data);
  });

  api.post('/budgets', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { category_id, period, month, year, space, amount_limit } = req.body ?? {};
    if (!category_id || !amount_limit || Number(amount_limit) <= 0) {
      return sendError(res, 'Validasi gagal', 422, { amount_limit: ['Kategori dan batas anggaran wajib valid.'] });
    }
    try {
      const created = mutateDb((state) => {
        const cat = state.categories.find((c) => c.id === Number(category_id));
        if (!cat) {
          throw new DomainError('Kategori anggaran tidak ditemukan.', 404);
        }
        if (!canUseCategory(state, req.userId!, cat)) {
          throw new DomainError('Anda tidak memiliki akses ke kategori anggaran ini.', 403);
        }
        const famId = getUserFamilyIds(state, req.userId!)[0] ?? null;
        const now = new Date();
        const targetMonth = period === 'yearly' ? null : (Number(month) || now.getMonth() + 1);
        const targetYear = Number(year) || now.getFullYear();
        const id = nextId(state, 'budgets');
        state.budgets.push({
          id,
          user_id: req.userId!,
          family_id: famId,
          category_id: Number(category_id),
          period: period === 'yearly' ? 'yearly' : 'monthly',
          month: targetMonth,
          year: targetYear,
          space: (space || 'keluarga') as SpaceType,
          amount_limit: Number(amount_limit),
          created_at: new Date().toISOString(),
        });
        return computeBudgets(state, req.userId!, {
          month: targetMonth ?? now.getMonth() + 1,
          year: targetYear,
          space: 'all',
        }).find((b) => b.id === id);
      });
      return sendSuccess(res, 'Anggaran berhasil dibuat', created, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal membuat anggaran.', 500);
    }
  });

  api.get('/budgets/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const now = new Date();
    const b = computeBudgets(state, req.userId!, {
      month: now.getMonth() + 1,
      year: now.getFullYear(),
      space: 'all',
    }).find((item) => item.id === Number(req.params.id));
    if (!b) return sendError(res, 'Anggaran tidak ditemukan.', 404);
    return sendSuccess(res, 'Detail anggaran berhasil dimuat', b);
  });

  api.put('/budgets/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { amount_limit, space } = req.body ?? {};
    try {
      const updated = mutateDb((state) => {
        const b = state.budgets.find((item) => item.id === id);
        if (!b) throw new DomainError('Anggaran tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, b)) throw new DomainError('Akses ditolak.', 403);
        if (amount_limit !== undefined) b.amount_limit = Number(amount_limit);
        if (space) b.space = space;
        return computeBudgets(state, req.userId!, {
          month: b.month ?? new Date().getMonth() + 1,
          year: b.year,
          space: 'all',
        }).find((item) => item.id === id);
      });
      return sendSuccess(res, 'Anggaran berhasil diperbarui', updated);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal memperbarui anggaran.', 500);
    }
  });

  api.delete('/budgets/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    try {
      mutateDb((state) => {
        const b = state.budgets.find((item) => item.id === id);
        if (!b) throw new DomainError('Anggaran tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, b)) throw new DomainError('Akses ditolak.', 403);
        state.budgets = state.budgets.filter((item) => item.id !== id);
      });
      return sendSuccess(res, 'Anggaran berhasil dihapus', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal menghapus anggaran.', 500);
    }
  });

  // ---------------- SAVINGS GOALS ----------------
  api.get('/savings-goals', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const goals = state.savings_goals
      .filter((g) => canViewRecord(state, req.userId!, g))
      .map((g) => hydrateSavingsGoal(state, g.id)!)
      .filter(Boolean);
    return sendSuccess(res, 'Target tabungan berhasil dimuat', goals);
  });

  api.post('/savings-goals', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { name, target_amount, start_date, target_date, account_id, space } = req.body ?? {};
    if (!name || !target_amount || Number(target_amount) <= 0) {
      return sendError(res, 'Validasi gagal', 422, { name: ['Nama target dan nominal wajib valid.'] });
    }
    try {
      const goal = mutateDb((state) => {
        const linkedAccId = parseOptionalId(account_id);
        if (linkedAccId) {
          const acc = state.accounts.find((a) => a.id === linkedAccId && !a.deleted_at);
          if (!acc) throw new DomainError('Akun tabungan tidak ditemukan.', 404);
          if (!canUseAccount(state, req.userId!, acc)) {
            throw new DomainError('Akun tabungan tidak dapat diakses.', 403);
          }
        }
        const id = nextId(state, 'savings_goals');
        const famId = getUserFamilyIds(state, req.userId!)[0] ?? null;
        state.savings_goals.push({
          id,
          user_id: req.userId!,
          family_id: famId,
          account_id: linkedAccId,
          name: String(name).trim(),
          target_amount: Number(target_amount),
          current_amount: 0,
          start_date: start_date || getNowTodayISO(),
          target_date: target_date || getNowFutureDateISO(365),
          space: (space || 'keluarga') as SpaceType,
          status: 'active',
          created_at: new Date().toISOString(),
        });
        return hydrateSavingsGoal(state, id);
      });
      return sendSuccess(res, 'Target tabungan berhasil dibuat', goal, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal membuat target tabungan.', 500);
    }
  });

  api.post('/savings-goals/:id/contributions', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    try {
      const updated = mutateDb((state) =>
        addSavingsContribution(state, req.userId!, Number(req.params.id), {
          source_account_id: req.body?.source_account_id ? Number(req.body.source_account_id) : null,
          amount: Number(req.body?.amount),
          contribution_date: req.body?.contribution_date || getNowTodayISO(),
          notes: req.body?.notes,
        })
      );
      return sendSuccess(res, 'Setoran tabungan berhasil dicatat', updated, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal mencatat setoran tabungan.', 500);
    }
  });

  api.get('/savings-goals/:id/history', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const goal = hydrateSavingsGoal(state, Number(req.params.id));
    if (!goal) return sendError(res, 'Target tabungan tidak ditemukan.', 404);
    if (!canViewRecord(state, req.userId!, goal)) return sendError(res, 'Akses ditolak.', 403);
    return sendSuccess(res, 'Riwayat setoran tabungan berhasil dimuat', goal.contributions ?? []);
  });

  // ---------------- EMERGENCY FUNDS ----------------
  api.get('/emergency-funds', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const funds = state.emergency_funds
      .filter((f) => canViewRecord(state, req.userId!, f))
      .map((f) => hydrateEmergencyFund(state, f.id)!)
      .filter(Boolean);
    return sendSuccess(res, 'Data dana darurat berhasil dimuat', funds);
  });

  api.post('/emergency-funds', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { name, target_amount, space, account_ids } = req.body ?? {};
    if (!name || !target_amount || Number(target_amount) <= 0) {
      return sendError(res, 'Validasi gagal', 422, { target_amount: ['Target dana darurat wajib diisi.'] });
    }
    try {
      const fund = mutateDb((state) => {
        const requestedIds = Array.isArray(account_ids) ? account_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0) : [];
        for (const accId of requestedIds) {
          const acc = state.accounts.find((a) => a.id === accId && !a.deleted_at);
          if (!acc) throw new DomainError('Akun dana darurat tidak ditemukan.', 404);
          if (!canUseAccount(state, req.userId!, acc)) {
            throw new DomainError('Salah satu akun dana darurat tidak dapat diakses.', 403);
          }
        }
        const id = nextId(state, 'emergency_funds');
        const famId = getUserFamilyIds(state, req.userId!)[0] ?? null;
        state.emergency_funds.push({
          id,
          user_id: req.userId!,
          family_id: famId,
          name: String(name).trim(),
          target_amount: Number(target_amount),
          current_amount: 0,
          space: (space || 'keluarga') as SpaceType,
          account_ids: requestedIds,
          created_at: new Date().toISOString(),
        });
        return hydrateEmergencyFund(state, id);
      });
      return sendSuccess(res, 'Dana darurat berhasil dibuat', fund, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal membuat dana darurat.', 500);
    }
  });

  api.put('/emergency-funds/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { name, target_amount, account_ids } = req.body ?? {};
    try {
      const fund = mutateDb((state) => {
        const f = state.emergency_funds.find((item) => item.id === id);
        if (!f) throw new DomainError('Dana darurat tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, f)) throw new DomainError('Akses ditolak.', 403);
        if (Array.isArray(account_ids)) {
          const requestedIds = account_ids.map(Number).filter((n) => Number.isInteger(n) && n > 0);
          for (const accId of requestedIds) {
            const acc = state.accounts.find((a) => a.id === accId && !a.deleted_at);
            if (!acc) throw new DomainError('Akun dana darurat tidak ditemukan.', 404);
            if (!canUseAccount(state, req.userId!, acc)) {
              throw new DomainError('Salah satu akun dana darurat tidak dapat diakses.', 403);
            }
          }
          f.account_ids = requestedIds;
        }
        if (name) f.name = String(name).trim();
        if (target_amount !== undefined && Number(target_amount) > 0) f.target_amount = Number(target_amount);
        return hydrateEmergencyFund(state, id);
      });
      return sendSuccess(res, 'Target dana darurat berhasil diperbarui', fund);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal memperbarui dana darurat.', 500);
    }
  });

  api.post('/emergency-funds/:id/transactions', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    try {
      const updated = mutateDb((state) =>
        addEmergencyFundTransaction(state, req.userId!, Number(req.params.id), {
          type: req.body?.type === 'withdrawal' ? 'withdrawal' : 'deposit',
          account_id: req.body?.account_id ? Number(req.body.account_id) : null,
          amount: Number(req.body?.amount),
          transaction_date: req.body?.transaction_date || getNowTodayISO(),
          notes: req.body?.notes,
        })
      );
      return sendSuccess(res, 'Mutasi dana darurat berhasil dicatat', updated, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal mencatat mutasi dana darurat.', 500);
    }
  });

  // ---------------- INVESTMENTS ----------------
  api.get('/investments', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const list = state.investments
      .filter((i) => canViewRecord(state, req.userId!, i))
      .map((i) => hydrateInvestment(state, i.id)!)
      .filter(Boolean);
    return sendSuccess(res, 'Portofolio investasi berhasil dimuat', list);
  });

  api.post('/investments', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const {
      name,
      platform,
      asset_code,
      type,
      purchase_date,
      units,
      unit_label,
      buy_price_per_unit,
      current_market_price,
      space,
      source_account_id,
    } = req.body ?? {};
    const allowedTypes = ['digital_gold', 'mutual_fund', 'stock', 'bond', 'deposit', 'other'];
    const normalizedType = typeof type === 'string' && allowedTypes.includes(type) ? type : 'digital_gold';
    const normalizedCode =
      typeof asset_code === 'string' && asset_code.trim().length > 0
        ? asset_code.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 40)
        : null;
    const qty = roundToPrecision(parseFlexibleNumber(units), 8);
    const buyPrice = parseFlexibleNumber(buy_price_per_unit);
    const parsedMarketPrice = parseFlexibleNumber(current_market_price);
    const sourceAccountId = parseOptionalId(source_account_id);
    if (!name || !platform || !Number.isFinite(qty) || qty <= 0 || !Number.isFinite(buyPrice) || buyPrice <= 0) {
      return sendError(res, 'Validasi gagal', 422, { name: ['Lengkapi nama aset, platform, jumlah unit, dan harga beli.'] });
    }
    try {
      const created = mutateDb((state) => {
        const id = nextId(state, 'investments');
        const famId = getUserFamilyIds(state, req.userId!)[0] ?? null;
        const totalCost = Math.round(qty * buyPrice * 100) / 100;
        const now = new Date().toISOString();

        if (sourceAccountId) {
          const src = state.accounts.find((a) => a.id === sourceAccountId && !a.deleted_at);
          if (!src) {
            throw new DomainError('Akun sumber tidak ditemukan.', 404);
          }
          if (!canUseAccount(state, req.userId!, src)) {
            throw new DomainError('Anda tidak memiliki akses ke akun sumber ini.', 403);
          }
          if (src.current_balance < totalCost) {
            throw new DomainError('Saldo akun sumber tidak mencukupi untuk pembelian investasi.', 422);
          }
          createTransaction(state, req.userId!, {
            type: 'expense',
            category_id: 18,
            account_id: sourceAccountId,
            amount: totalCost,
            space: (space || 'keluarga') as SpaceType,
            transaction_date: purchase_date || getNowTodayISO(),
            notes: `Pembelian investasi (alokasi aset): ${name}`,
            is_asset_allocation: true,
          });
        }

        state.investments.push({
          id,
          user_id: req.userId!,
          family_id: famId,
          name: String(name).trim(),
          platform: String(platform).trim(),
          asset_code: normalizedCode,
          type: normalizedType as any,
          purchase_date: purchase_date || getNowTodayISO(),
          units: qty,
          unit_label: unit_label || (normalizedType === 'digital_gold' ? 'gram' : 'unit'),
          buy_price_per_unit: buyPrice,
          total_cost: totalCost,
          current_market_price: Number.isFinite(parsedMarketPrice) && parsedMarketPrice >= 0 ? parsedMarketPrice : buyPrice,
          space: (space || 'keluarga') as SpaceType,
          price_source: 'manual',
          updated_at: now,
        });

        state.investment_transactions.push({
          id: nextId(state, 'investment_transactions'),
          investment_id: id,
          user_id: req.userId!,
          type: 'buy',
          account_id: sourceAccountId,
          units: qty,
          price_per_unit: buyPrice,
          total_amount: totalCost,
          transaction_date: purchase_date || getNowTodayISO(),
          notes: 'Pembelian awal aset',
          created_at: now,
        });

        return hydrateInvestment(state, id);
      });
      return sendSuccess(res, 'Aset investasi berhasil ditambahkan', created, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal menambahkan investasi.', 500);
    }
  });

  api.get('/investments/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const inv = hydrateInvestment(state, Number(req.params.id));
    if (!inv) return sendError(res, 'Investasi tidak ditemukan.', 404);
    if (!canViewRecord(state, req.userId!, inv)) return sendError(res, 'Akses ditolak.', 403);
    return sendSuccess(res, 'Detail investasi berhasil dimuat', inv);
  });

  api.put('/investments/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { current_market_price, platform, name, asset_code } = req.body ?? {};
    try {
      const updated = mutateDb((state) => {
        const inv = state.investments.find((i) => i.id === id);
        if (!inv) throw new DomainError('Investasi tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, inv)) throw new DomainError('Akses ditolak.', 403);
        const parsedMarket = parseFlexibleNumber(current_market_price);
        if (current_market_price !== undefined && Number.isFinite(parsedMarket) && parsedMarket >= 0) {
          inv.current_market_price = parsedMarket;
          inv.price_source = 'manual';
        }
        if (platform) inv.platform = String(platform).trim();
        if (name) inv.name = String(name).trim();
        if (asset_code !== undefined) {
          inv.asset_code =
            typeof asset_code === 'string' && asset_code.trim().length > 0
              ? asset_code.trim().replace(/\s+/g, ' ').toUpperCase().slice(0, 40)
              : null;
        }
        inv.updated_at = new Date().toISOString();
        return hydrateInvestment(state, id);
      });
      return sendSuccess(res, 'Harga pasar investasi berhasil diperbarui', updated);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal memperbarui investasi.', 500);
    }
  });

  api.post('/investments/:id/transactions', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    const { type, units, price_per_unit, account_id, transaction_date, notes } = req.body ?? {};
    const qty = roundToPrecision(parseFlexibleNumber(units), 8);
    const price = parseFlexibleNumber(price_per_unit);
    const normalizedAccountId = parseOptionalId(account_id);
    if (!['buy', 'sell', 'dividend'].includes(type) || !Number.isFinite(qty) || qty < 0 || !Number.isFinite(price) || price <= 0) {
      return sendError(res, 'Validasi transaksi investasi gagal.', 422);
    }
    try {
      const updated = mutateDb((state) => {
        const inv = state.investments.find((i) => i.id === id);
        if (!inv) throw new DomainError('Investasi tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, inv)) throw new DomainError('Akses ditolak.', 403);

        const total = type === 'dividend' ? price : Math.round(qty * price * 100) / 100;

        if (type === 'buy') {
          if (normalizedAccountId) {
            createTransaction(state, req.userId!, {
              type: 'expense',
              category_id: 18,
              account_id: normalizedAccountId,
              amount: total,
              space: inv.space,
              transaction_date: transaction_date || getNowTodayISO(),
              notes: `Tambah unit ${inv.name}`,
              is_asset_allocation: true,
            });
          }
          inv.total_cost = Math.round((inv.total_cost + total) * 100) / 100;
          inv.units = roundToPrecision(inv.units + qty, 8);
          inv.buy_price_per_unit = inv.units > 0 ? Math.round((inv.total_cost / inv.units) * 100) / 100 : price;
          inv.current_market_price = price;
        } else if (type === 'sell') {
          if (qty > inv.units) throw new DomainError('Jumlah unit jual melebihi kepemilikan.', 422);
          const avgCost = inv.units > 0 ? inv.total_cost / inv.units : 0;
          inv.units = roundToPrecision(inv.units - qty, 8);
          inv.total_cost = Math.max(0, Math.round((inv.total_cost - avgCost * qty) * 100) / 100);
          if (normalizedAccountId) {
            createTransaction(state, req.userId!, {
              type: 'income',
              category_id: 6,
              account_id: normalizedAccountId,
              amount: total,
              space: inv.space,
              transaction_date: transaction_date || getNowTodayISO(),
              notes: `Penjualan unit ${inv.name}`,
              is_asset_allocation: true,
            });
          }
        } else if (type === 'dividend' && normalizedAccountId) {
          createTransaction(state, req.userId!, {
            type: 'income',
            category_id: 6,
            account_id: normalizedAccountId,
            amount: total,
            space: inv.space,
            transaction_date: transaction_date || getNowTodayISO(),
            notes: `Dividen/Imbal hasil ${inv.name}`,
          });
        }

        inv.updated_at = new Date().toISOString();
        state.investment_transactions.push({
          id: nextId(state, 'investment_transactions'),
          investment_id: inv.id,
          user_id: req.userId!,
          type,
          account_id: normalizedAccountId,
          units: qty,
          price_per_unit: price,
          total_amount: total,
          transaction_date: transaction_date || getNowTodayISO(),
          notes: notes?.trim() || null,
          created_at: inv.updated_at,
        });

        return hydrateInvestment(state, inv.id);
      });
      return sendSuccess(res, 'Transaksi investasi berhasil dicatat', updated, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal mencatat transaksi investasi.', 500);
    }
  });

  // ---------------- BILLS ----------------
  api.get('/bills', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const bills = state.bills
      .filter((b) => canViewRecord(state, req.userId!, b))
      .map((b) => hydrateBill(state, b.id)!)
      .sort((a, b) => a.due_date.localeCompare(b.due_date));
    return sendSuccess(res, 'Daftar tagihan berhasil dimuat', bills);
  });

  api.post('/bills', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { name, category_id, account_id, amount, due_date, frequency, space, reminder_days_before } = req.body ?? {};
    if (!name || !amount || Number(amount) <= 0 || !due_date) {
      return sendError(res, 'Validasi gagal', 422, { name: ['Nama, nominal, dan tanggal jatuh tempo wajib diisi.'] });
    }
    try {
      const bill = mutateDb((state) => {
        const linkedAccId = parseOptionalId(account_id);
        if (linkedAccId) {
          const acc = state.accounts.find((a) => a.id === linkedAccId && !a.deleted_at);
          if (!acc) throw new DomainError('Akun tagihan tidak ditemukan.', 404);
          if (!canUseAccount(state, req.userId!, acc)) {
            throw new DomainError('Akun tagihan tidak dapat diakses.', 403);
          }
        }
        const resolvedCatId = parseOptionalId(category_id) ?? 11;
        const cat = state.categories.find((c) => c.id === resolvedCatId);
        if (!cat) throw new DomainError('Kategori tagihan tidak ditemukan.', 404);
        if (!canUseCategory(state, req.userId!, cat)) {
          throw new DomainError('Kategori tagihan tidak dapat diakses.', 403);
        }
        const id = nextId(state, 'bills');
        const famId = getUserFamilyIds(state, req.userId!)[0] ?? null;
        state.bills.push({
          id,
          user_id: req.userId!,
          family_id: famId,
          category_id: resolvedCatId,
          account_id: linkedAccId,
          name: String(name).trim(),
          amount: Number(amount),
          due_date,
          frequency: frequency || 'monthly',
          space: (space || 'keluarga') as SpaceType,
          status: 'unpaid',
          reminder_days_before: Number(reminder_days_before) || 3,
          created_at: new Date().toISOString(),
        });
        return hydrateBill(state, id);
      });
      return sendSuccess(res, 'Tagihan berhasil ditambahkan', bill, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menambahkan tagihan.', 500);
    }
  });

  api.put('/bills/:id', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const id = Number(req.params.id);
    try {
      const updated = mutateDb((state) => {
        const bill = state.bills.find((b) => b.id === id);
        if (!bill) throw new DomainError('Tagihan tidak ditemukan.', 404);
        if (!canWriteRecord(state, req.userId!, bill)) throw new DomainError('Akses ditolak.', 403);
        const { name, amount, due_date, frequency, status, account_id, category_id } = req.body ?? {};
        if (account_id !== undefined) {
          const linkedAccId = parseOptionalId(account_id);
          if (linkedAccId) {
            const acc = state.accounts.find((a) => a.id === linkedAccId && !a.deleted_at);
            if (!acc) throw new DomainError('Akun tagihan tidak ditemukan.', 404);
            if (!canUseAccount(state, req.userId!, acc)) {
              throw new DomainError('Akun tagihan tidak dapat diakses.', 403);
            }
          }
          bill.account_id = linkedAccId;
        }
        if (category_id !== undefined) {
          const nextCatId = parseOptionalId(category_id);
          if (nextCatId) {
            const cat = state.categories.find((c) => c.id === nextCatId);
            if (!cat) throw new DomainError('Kategori tagihan tidak ditemukan.', 404);
            if (!canUseCategory(state, req.userId!, cat)) {
              throw new DomainError('Kategori tagihan tidak dapat diakses.', 403);
            }
          }
          bill.category_id = nextCatId;
        }
        if (name) bill.name = String(name).trim();
        if (amount !== undefined) bill.amount = Number(amount);
        if (due_date) bill.due_date = due_date;
        if (frequency) bill.frequency = frequency;
        if (status) bill.status = status;
        return hydrateBill(state, id);
      });
      return sendSuccess(res, 'Tagihan berhasil diperbarui', updated);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal memperbarui tagihan.', 500);
    }
  });

  api.post('/bills/:id/payments', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const { account_id, amount_paid, paid_date, notes } = req.body ?? {};
    if (!account_id || !amount_paid || Number(amount_paid) <= 0) {
      return sendError(res, 'Validasi pembayaran tagihan gagal.', 422);
    }
    try {
      const updated = mutateDb((state) =>
        payBill(state, req.userId!, Number(req.params.id), {
          account_id: Number(account_id),
          amount_paid: Number(amount_paid),
          paid_date: paid_date || getNowTodayISO(),
          notes,
        })
      );
      return sendSuccess(res, 'Pembayaran tagihan berhasil dicatat', updated, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal membayar tagihan.', 500);
    }
  });

  // ---------------- NOTIFICATIONS ----------------
  api.get('/notifications', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const list = state.notifications
      .filter((n) => n.user_id === req.userId)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
    return sendSuccess(res, 'Notifikasi berhasil dimuat', list);
  });

  api.post('/notifications/:id/read', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    try {
      mutateDb((state) => {
        const notif = state.notifications.find((n) => n.id === Number(req.params.id));
        if (!notif) {
          throw new DomainError('Notifikasi tidak ditemukan.', 404);
        }
        if (notif.user_id !== req.userId) {
          throw new DomainError('Anda tidak memiliki akses ke notifikasi ini.', 403);
        }
        notif.is_read = true;
      });
      return sendSuccess(res, 'Notifikasi ditandai sudah dibaca', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status);
      return sendError(res, 'Gagal memperbarui notifikasi.', 500);
    }
  });

  // ---------------- METADATA & REPORTS ----------------
  api.get('/meta/years', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const meta = computeAvailableYears(state, req.userId!);
    return sendSuccess(res, 'Rentang tahun tersedia berhasil dimuat', meta);
  });

  api.get('/reports/monthly', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const summary = computeDashboardSummary(state, req.userId!, filters);
    const expense_categories = computeExpenseCategories(state, req.userId!, filters);
    const txs = filterTransactions(state, req.userId!, filters).map((t) => hydrateTransaction(state, t));

    return sendSuccess(res, 'Laporan bulanan berhasil dimuat', {
      period: { month: filters.month, year: filters.year },
      summary,
      expense_categories,
      transactions: txs,
    });
  });

  api.get('/reports/yearly', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const year = Number(req.query.year) || new Date().getFullYear();
    const space = (req.query.space as SpaceType | 'all') || 'all';
    const months = Array.from({ length: 12 }, (_, idx) => {
      const m = idx + 1;
      const txs = filterTransactions(state, req.userId!, { month: m, year, space });
      const income = txs
        .filter((t) => t.type === 'income' && !t.is_asset_allocation)
        .reduce((s, t) => s + Number(t.amount), 0);
      const expense = txs
        .filter((t) => t.type === 'expense' && !t.is_asset_allocation)
        .reduce((s, t) => s + Number(t.amount), 0);
      return {
        month: m,
        year,
        income,
        expense,
        net: income - expense,
      };
    });

    const total_income = months.reduce((s, m) => s + m.income, 0);
    const total_expense = months.reduce((s, m) => s + m.expense, 0);
    return sendSuccess(res, 'Laporan tahunan berhasil dimuat', {
      year,
      total_income,
      total_expense,
      net_savings: total_income - total_expense,
      months,
    });
  });

  api.get('/reports/multi-year', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const nowYear = new Date().getFullYear();
    const yearsMeta = computeAvailableYears(state, req.userId!);
    const defaultStart = Math.min(nowYear - 4, ...(yearsMeta.data_years.length ? yearsMeta.data_years : [nowYear - 4]));
    const defaultEnd = Math.max(nowYear, ...(yearsMeta.data_years.length ? yearsMeta.data_years : [nowYear]));
    const rawStart = Number(req.query.start_year) || defaultStart;
    const rawEnd = Number(req.query.end_year) || defaultEnd;
    const start_year = Math.min(rawStart, rawEnd);
    const end_year = Math.max(rawStart, rawEnd);
    const space = typeof req.query.space === 'string' && ['pribadi', 'keluarga', 'anak', 'all'].includes(req.query.space)
      ? (req.query.space as SpaceType | 'all')
      : 'all';

    const series = computeMultiYearSummary(state, req.userId!, start_year, end_year, space);
    return sendSuccess(res, 'Laporan perbandingan multi-tahun berhasil dimuat', {
      start_year,
      end_year,
      series,
    });
  });

  api.get('/reports/cash-flow', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const months = Number(req.query.months) || 12;
    const data = computeCashFlowSeries(state, req.userId!, filters, months);
    return sendSuccess(res, 'Laporan arus kas berhasil dimuat', data);
  });

  api.get('/reports/expenses', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const categories = computeExpenseCategories(state, req.userId!, filters);
    const transactions = filterTransactions(state, req.userId!, {
      ...filters,
      type: 'expense',
    })
      .filter((t) => !t.is_asset_allocation)
      .map((t) => hydrateTransaction(state, t));
    return sendSuccess(res, 'Laporan pengeluaran berhasil dimuat', { categories, transactions });
  });

  api.get('/reports/income', requireAuth, requireAbility('finance'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const filters = parseFilters(req.query);
    const transactions = filterTransactions(state, req.userId!, {
      ...filters,
      type: 'income',
    })
      .filter((t) => !t.is_asset_allocation)
      .map((t) => hydrateTransaction(state, t));

    const grouped = new Map<number, { category_id: number; category_name: string; total: number }>();
    for (const tx of transactions) {
      if (!tx.category_id) continue;
      const existing = grouped.get(tx.category_id) ?? {
        category_id: tx.category_id,
        category_name: tx.category_name ?? 'Lainnya',
        total: 0,
      };
      existing.total += tx.amount;
      grouped.set(tx.category_id, existing);
    }

    return sendSuccess(res, 'Laporan pemasukan berhasil dimuat', {
      categories: Array.from(grouped.values()).sort((a, b) => b.total - a.total),
      transactions,
    });
  });

  // ---------------- BUSINESS & POS + QRIS ----------------
  api.get('/business-media/products/:productId/:token', (req, res) => {
    const state = getDbState();
    const product = state.business_products.find(
      (p) =>
        p.id === Number(req.params.productId) &&
        p.image_token &&
        p.image_token === String(req.params.token)
    );
    if (!product || !product.image_data || !product.image_mime) {
      return res.status(404).end();
    }
    const buf = Buffer.from(product.image_data, 'base64');
    res.setHeader('Content-Type', product.image_mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(buf);
  });

  api.get('/business-media/businesses/:businessId/qris/:token', (req, res) => {
    const state = getDbState();
    const biz = state.businesses.find(
      (b) =>
        b.id === Number(req.params.businessId) &&
        b.qris_image_token &&
        b.qris_image_token === String(req.params.token)
    );
    if (!biz || !biz.qris_image_data || !biz.qris_image_mime) {
      return res.status(404).end();
    }
    const buf = Buffer.from(biz.qris_image_data, 'base64');
    res.setHeader('Content-Type', biz.qris_image_mime);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    return res.send(buf);
  });

  api.post('/pos/qris/webhook', rateLimit(60, 60_000), (req, res) => {
    const payload = (req.body ?? {}) as Record<string, unknown>;
    const midtransKey = process.env.MIDTRANS_SERVER_KEY?.trim() || '';
    const xenditToken = process.env.XENDIT_CALLBACK_TOKEN?.trim() || '';
    const customSecret = process.env.QRIS_WEBHOOK_SECRET?.trim() || '';

    if (!midtransKey && !xenditToken && !customSecret) {
      return sendError(res, 'Webhook QRIS belum dikonfigurasi di server.', 503);
    }

    let verified = false;
    let reference = '';
    let providerLabel = 'Webhook QRIS';
    let isPaidEvent = false;
    let webhookAmount: number | null = null;

    const safeEquals = (a: string, b: string) => {
      const ba = Buffer.from(a);
      const bb = Buffer.from(b);
      return ba.length === bb.length && crypto.timingSafeEqual(ba, bb);
    };

    if (midtransKey && typeof payload.signature_key === 'string') {
      const orderId = String(payload.order_id ?? '');
      const statusCode = String(payload.status_code ?? '');
      const grossAmount = String(payload.gross_amount ?? '');
      const expectedSig = crypto
        .createHash('sha512')
        .update(`${orderId}${statusCode}${grossAmount}${midtransKey}`)
        .digest('hex');
      if (safeEquals(expectedSig, payload.signature_key)) {
        verified = true;
        reference = orderId;
        providerLabel = 'Webhook Midtrans';
        const txStatus = String(payload.transaction_status ?? '');
        isPaidEvent = txStatus === 'settlement' || txStatus === 'capture';
        const parsedGross = Number(grossAmount);
        if (Number.isFinite(parsedGross)) webhookAmount = parsedGross;
      }
    } else if (xenditToken && typeof req.headers['x-callback-token'] === 'string') {
      if (safeEquals(xenditToken, req.headers['x-callback-token'])) {
        verified = true;
        reference = String(payload.external_id ?? '');
        providerLabel = 'Webhook Xendit';
        isPaidEvent = ['SUCCEEDED', 'COMPLETED', 'PAID'].includes(String(payload.status ?? '').toUpperCase());
        if (payload.amount !== undefined || payload.paid_amount !== undefined) {
          const parsedAmt = Number(payload.paid_amount ?? payload.amount);
          if (Number.isFinite(parsedAmt)) webhookAmount = parsedAmt;
        }
      }
    } else if (customSecret && typeof req.headers['x-qris-webhook-secret'] === 'string') {
      if (safeEquals(customSecret, req.headers['x-qris-webhook-secret'])) {
        verified = true;
        reference = String(payload.order_code ?? payload.qris_reference ?? '');
        providerLabel = 'Webhook QRIS';
        isPaidEvent = String(payload.status ?? 'paid').toLowerCase() === 'paid';
        if (payload.amount !== undefined || payload.total_amount !== undefined) {
          const parsedAmt = Number(payload.amount ?? payload.total_amount);
          if (Number.isFinite(parsedAmt)) webhookAmount = parsedAmt;
        }
      }
    }

    if (!verified) {
      return sendError(res, 'Signature webhook tidak valid.', 401);
    }
    if (!isPaidEvent || !reference) {
      return sendSuccess(res, 'Notifikasi webhook diterima', { processed: false });
    }

    try {
      const result = mutateDb((state) =>
        confirmPosOrderByReference(state, reference, providerLabel, webhookAmount)
      );
      return sendSuccess(res, 'Pembayaran QRIS terkonfirmasi via webhook', result);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memproses webhook QRIS.', 500);
    }
  });

  api.get('/businesses', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const now = new Date();
    const month = Number(req.query.month) || now.getMonth() + 1;
    const year = Number(req.query.year) || now.getFullYear();

    const list = state.businesses
      .filter((b) => canViewBusiness(state, req.userId!, b))
      .sort((a, b) => b.id - a.id)
      .map((b) => hydrateBusiness(state, b.id, month, year, req.userId!)!)
      .filter(Boolean);

    return sendSuccess(res, 'Daftar usaha berhasil dimuat', list);
  });

  api.post('/businesses', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    try {
      const allowBankLink = tokenHasAbility(req.tokenAbilities ?? [], 'finance');
      const business = mutateDb((state) =>
        createBusiness(
          state,
          req.userId!,
          {
            name: String(body.name ?? ''),
            category: typeof body.category === 'string' ? body.category : undefined,
            description: typeof body.description === 'string' ? body.description : null,
            initial_capital: parseFlexibleNumber(body.initial_capital ?? 0) || 0,
            source_account_id: parseOptionalId(body.source_account_id),
            qris_merchant_name: typeof body.qris_merchant_name === 'string' ? body.qris_merchant_name : null,
            qris_static_payload: typeof body.qris_static_payload === 'string' ? body.qris_static_payload : null,
          },
          { allowBankAccountLink: allowBankLink }
        )
      );
      return sendSuccess(res, 'Usaha baru berhasil ditambahkan', business, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menambahkan usaha.', 500);
    }
  });

  api.get('/businesses/:id', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const state = getDbState();
    const now = new Date();
    const month = Number(req.query.month) || now.getMonth() + 1;
    const year = Number(req.query.year) || now.getFullYear();
    try {
      assertBusinessAccess(state, req.userId!, Number(req.params.id), 'view');
      const biz = hydrateBusiness(state, Number(req.params.id), month, year, req.userId!);
      return sendSuccess(res, 'Detail usaha berhasil dimuat', biz);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memuat detail usaha.', 500);
    }
  });

  api.put('/businesses/:id', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    try {
      const business = mutateDb((state) =>
        updateBusiness(state, req.userId!, Number(req.params.id), {
          name: typeof body.name === 'string' ? body.name : undefined,
          category: typeof body.category === 'string' ? body.category : undefined,
          description: body.description === null || typeof body.description === 'string' ? body.description : undefined,
          initial_capital:
            body.initial_capital !== undefined ? parseFlexibleNumber(body.initial_capital) : undefined,
          qris_merchant_name:
            body.qris_merchant_name === null || typeof body.qris_merchant_name === 'string'
              ? body.qris_merchant_name
              : undefined,
          qris_static_payload:
            body.qris_static_payload === null || typeof body.qris_static_payload === 'string'
              ? body.qris_static_payload
              : undefined,
          qris_image_url:
            body.qris_image_url === null || typeof body.qris_image_url === 'string'
              ? body.qris_image_url
              : undefined,
          qris_image_base64:
            body.qris_image_base64 === null || typeof body.qris_image_base64 === 'string'
              ? body.qris_image_base64
              : undefined,
          qris_image_mime:
            body.qris_image_mime === null || typeof body.qris_image_mime === 'string'
              ? body.qris_image_mime
              : undefined,
          clear_qris_image: typeof body.clear_qris_image === 'boolean' ? body.clear_qris_image : undefined,
          is_active: typeof body.is_active === 'boolean' ? body.is_active : undefined,
        })
      );
      return sendSuccess(res, 'Profil usaha & pengaturan modal berhasil diperbarui', business);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui usaha.', 500);
    }
  });

  api.delete('/businesses/:id', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    try {
      mutateDb((state) => {
        deleteBusiness(state, req.userId!, Number(req.params.id));
      });
      return sendSuccess(res, 'Usaha berhasil dihapus permanen', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menghapus usaha.', 500);
    }
  });

  api.get('/businesses/:id/products', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const state = getDbState();
    try {
      assertBusinessAccess(state, req.userId!, Number(req.params.id), 'view');
      const products = state.business_products
        .filter((p) => p.business_id === Number(req.params.id))
        .sort((a, b) => b.id - a.id)
        .map(hydrateBusinessProduct);
      return sendSuccess(res, 'Daftar produk POS berhasil dimuat', products);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memuat daftar produk.', 500);
    }
  });

  api.post('/businesses/:id/products', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    try {
      const product = mutateDb((state) =>
        createBusinessProduct(state, req.userId!, Number(req.params.id), {
          name: String(body.name ?? ''),
          sku: typeof body.sku === 'string' ? body.sku : null,
          category: typeof body.category === 'string' ? body.category : undefined,
          selling_price: parseFlexibleNumber(body.selling_price) || 0,
          cost_price: parseFlexibleNumber(body.cost_price ?? 0) || 0,
          stock: Number(body.stock ?? 0),
          low_stock_threshold: Number(body.low_stock_threshold ?? 5),
          track_stock: body.track_stock !== false,
          image_url: typeof body.image_url === 'string' ? body.image_url : null,
          image_base64: typeof body.image_base64 === 'string' ? body.image_base64 : null,
          image_mime: typeof body.image_mime === 'string' ? body.image_mime : null,
        })
      );
      return sendSuccess(res, 'Produk POS berhasil ditambahkan', product, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menambahkan produk.', 500);
    }
  });

  api.put('/businesses/:id/products/:productId', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    try {
      const product = mutateDb((state) =>
        updateBusinessProduct(state, req.userId!, Number(req.params.id), Number(req.params.productId), {
          name: typeof body.name === 'string' ? body.name : undefined,
          sku: body.sku === null || typeof body.sku === 'string' ? body.sku : undefined,
          category: typeof body.category === 'string' ? body.category : undefined,
          selling_price:
            body.selling_price !== undefined ? parseFlexibleNumber(body.selling_price) : undefined,
          cost_price:
            body.cost_price !== undefined ? parseFlexibleNumber(body.cost_price) : undefined,
          stock: body.stock !== undefined ? Number(body.stock) : undefined,
          low_stock_threshold:
            body.low_stock_threshold !== undefined ? Number(body.low_stock_threshold) : undefined,
          track_stock: typeof body.track_stock === 'boolean' ? body.track_stock : undefined,
          image_url: body.image_url === null || typeof body.image_url === 'string' ? body.image_url : undefined,
          image_base64:
            body.image_base64 === null || typeof body.image_base64 === 'string' ? body.image_base64 : undefined,
          image_mime:
            body.image_mime === null || typeof body.image_mime === 'string' ? body.image_mime : undefined,
          clear_image: typeof body.clear_image === 'boolean' ? body.clear_image : undefined,
          is_active: typeof body.is_active === 'boolean' ? body.is_active : undefined,
        })
      );
      return sendSuccess(res, 'Produk POS berhasil diperbarui', product);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memperbarui produk.', 500);
    }
  });

  api.delete('/businesses/:id/products/:productId', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    try {
      mutateDb((state) =>
        deleteBusinessProduct(state, req.userId!, Number(req.params.id), Number(req.params.productId))
      );
      return sendSuccess(res, 'Produk POS berhasil dihapus', null);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menghapus produk.', 500);
    }
  });

  api.get('/businesses/:id/orders', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const state = getDbState();
    try {
      assertBusinessAccess(state, req.userId!, Number(req.params.id), 'view');
      const statusFilter = typeof req.query.status === 'string' ? req.query.status : 'all';
      const orders = state.pos_orders
        .filter((o) => o.business_id === Number(req.params.id))
        .filter((o) => statusFilter === 'all' || o.payment_status === statusFilter)
        .sort((a, b) => b.id - a.id)
        .map((o) => hydratePosOrder(state, o.id)!)
        .filter(Boolean);
      return sendSuccess(res, 'Riwayat order POS berhasil dimuat', orders);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memuat riwayat order POS.', 500);
    }
  });

  api.post('/businesses/:id/orders', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const idemKey =
      (typeof req.headers['x-idempotency-key'] === 'string' ? req.headers['x-idempotency-key'] : null) ||
      (typeof body.idempotency_key === 'string' ? body.idempotency_key : null);
    try {
      const result = mutateDb((state) =>
        createPosOrder(state, req.userId!, Number(req.params.id), {
          items: Array.isArray(body.items) ? body.items : [],
          payment_method: body.payment_method,
          customer_name: typeof body.customer_name === 'string' ? body.customer_name : null,
          discount_amount: parseFlexibleNumber(body.discount_amount ?? 0) || 0,
          tax_percent: parseFlexibleNumber(body.tax_percent ?? 0) || 0,
          paid_amount: body.paid_amount !== undefined ? parseFlexibleNumber(body.paid_amount) : undefined,
          notes: typeof body.notes === 'string' ? body.notes : null,
          idempotency_key: idemKey,
        })
      );
      return sendSuccess(
        res,
        result.order.payment_status === 'pending'
          ? 'Tagihan QRIS berhasil dibuat. Silakan scan & konfirmasi pembayaran.'
          : 'Transaksi POS berhasil diselesaikan.',
        result.order,
        result.deduplicated ? 200 : 201
      );
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal membuat order POS.', 500);
    }
  });

  api.get('/businesses/:id/orders/:orderId', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const state = getDbState();
    try {
      assertBusinessAccess(state, req.userId!, Number(req.params.id), 'view');
      const order = hydratePosOrder(state, Number(req.params.orderId));
      if (!order) {
        return sendError(res, 'Order POS tidak ditemukan.', 404);
      }
      if (order.business_id !== Number(req.params.id)) {
        return sendError(res, 'Order POS tidak dimiliki oleh usaha ini.', 403);
      }
      return sendSuccess(res, 'Detail order POS berhasil dimuat', order);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memuat detail order POS.', 500);
    }
  });

  api.post('/businesses/:id/orders/:orderId/confirm-payment', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const confirmedBy =
      typeof req.body?.confirmed_by === 'string' && req.body.confirmed_by.trim()
        ? req.body.confirmed_by.trim()
        : 'Konfirmasi Kasir QRIS';
    try {
      const result = mutateDb((state) =>
        confirmPosOrderPayment(
          state,
          req.userId!,
          Number(req.params.id),
          Number(req.params.orderId),
          confirmedBy
        )
      );
      return sendSuccess(
        res,
        result.already_paid
          ? 'Pembayaran order ini sudah terkonfirmasi sebelumnya.'
          : 'Pembayaran QRIS berhasil dikonfirmasi dan saldo usaha diperbarui.',
        result.order
      );
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal mengonfirmasi pembayaran.', 500);
    }
  });

  api.post('/businesses/:id/orders/:orderId/cancel', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    try {
      const order = mutateDb((state) =>
        cancelPosOrder(state, req.userId!, Number(req.params.id), Number(req.params.orderId))
      );
      return sendSuccess(res, 'Order POS dibatalkan.', order);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal membatalkan order POS.', 500);
    }
  });

  api.get('/businesses/:id/ledger', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const state = getDbState();
    try {
      assertBusinessAccess(state, req.userId!, Number(req.params.id), 'view');
      const entries = state.business_ledger_entries
        .filter((e) => e.business_id === Number(req.params.id))
        .sort((a, b) => b.entry_date.localeCompare(a.entry_date) || b.id - a.id)
        .map((e) => hydrateBusinessLedgerEntry(state, e));
      return sendSuccess(res, 'Buku kas usaha berhasil dimuat', entries);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memuat buku kas usaha.', 500);
    }
  });

  api.post('/businesses/:id/ledger', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    try {
      const allowBankLink = tokenHasAbility(req.tokenAbilities ?? [], 'finance');
      const result = mutateDb((state) =>
        createBusinessLedgerEntry(
          state,
          req.userId!,
          Number(req.params.id),
          {
            type: body.type,
            amount: parseFlexibleNumber(body.amount) || 0,
            entry_date: String(body.entry_date || getNowTodayISO()),
            category: String(body.category || ''),
            notes: typeof body.notes === 'string' ? body.notes : null,
            account_id: parseOptionalId(body.account_id),
          },
          { allowBankAccountLink: allowBankLink }
        )
      );
      return sendSuccess(res, 'Catatan kas usaha berhasil disimpan', result, 201);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal menyimpan catatan kas usaha.', 500);
    }
  });

  api.get('/businesses/:id/audit-logs', requireAuth, requireAbility('pos'), (req: AuthedRequest, res) => {
    const state = getDbState();
    try {
      const logs = listBusinessAuditLogs(state, req.userId!, Number(req.params.id));
      return sendSuccess(res, 'Catatan perubahan sistem berhasil dimuat', logs);
    } catch (err) {
      if (err instanceof DomainError) return sendError(res, err.message, err.status, err.errors);
      return sendError(res, 'Gagal memuat catatan perubahan sistem.', 500);
    }
  });

  // Default deny for any other route inside /api/v1
  api.use(requireAuth, requireAbility('finance'), (_req, res) => {
    return sendError(res, 'Endpoint tidak ditemukan.', 404);
  });

  app.use('/api/v1', api);

  app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof DomainError) {
      return sendError(res, err.message, err.status, err.errors);
    }
    const showDetails = process.env.APP_DEBUG === 'true' && process.env.NODE_ENV !== 'production';
    const message = showDetails && err instanceof Error ? err.message : 'Terjadi kesalahan pada server.';
    return sendError(res, message, 500);
  });

  return app;
}

async function bootstrapServer() {
  const app = createApiApp();
  const httpServer = http.createServer(app);

  // Vite middleware in dev, static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (isProd && fs.existsSync(path.resolve(process.cwd(), 'dist'))) {
    app.use(express.static(path.resolve(process.cwd(), 'dist')));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(process.cwd(), 'dist', 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  const PORT = Number(process.env.PORT) || 3000;
  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Family Finance server running at http://localhost:${PORT}`);
  });
}

const isMainModule =
  typeof process !== 'undefined' &&
  Boolean(process.argv[1]) &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule) {
  void bootstrapServer();
}
