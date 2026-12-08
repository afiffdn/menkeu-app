import axios from 'axios';
import type {
  Account,
  ApiSuccessResponse,
  Attachment,
  AvailableYearsMeta,
  Bill,
  Budget,
  Business,
  BusinessAuditLog,
  BusinessCashierDevice,
  BusinessLedgerEntry,
  BusinessLedgerType,
  BusinessProduct,
  CashFlowPoint,
  Category,
  DashboardFilters,
  DashboardSummary,
  DeviceSession,
  DeviceType,
  EmergencyFund,
  ExpenseCategoryPoint,
  Family,
  FamilyRole,
  Investment,
  MultiYearPoint,
  NotificationItem,
  PaginationMeta,
  PosBatchSaleInput,
  PosBatchSalesResponse,
  PosOrder,
  PosPaymentMethod,
  PosPaymentStatus,
  PosReviewStatus,
  PosSyncResponse,
  SavingsContribution,
  SavingsGoal,
  SpaceType,
  Transaction,
  User,
} from '../types/finance';

function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL;
  if (typeof window !== 'undefined') {
    const { port } = window.location;
    if (
      port !== '8000' &&
      (!configured || configured.includes('127.0.0.1:8000') || configured.includes('localhost:8000'))
    ) {
      return '/api/v1';
    }
  }
  return configured || '/api/v1';
}

const API_BASE_URL = resolveApiBaseUrl();
const TOKEN_STORAGE_KEY = 'ff_auth_token';

export function resolveApiMediaUrl(url?: string | null): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/v1/business-media/')) {
    if (/^https?:\/\//i.test(API_BASE_URL)) {
      const base = API_BASE_URL.replace(/\/+$/, '');
      const suffix = trimmed.replace(/^\/api\/v1/, '');
      return `${base}${suffix}`;
    }
    return trimmed;
  }
  if (trimmed.startsWith('/src/assets/')) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    if (
      typeof window !== 'undefined' &&
      window.location.protocol === 'https:' &&
      trimmed.startsWith('http://') &&
      !trimmed.includes('localhost') &&
      !trimmed.includes('127.0.0.1')
    ) {
      return `https://${trimmed.slice('http://'.length)}`;
    }
    return trimmed;
  }
  return null;
}

export function getStoredToken(): string | null {
  try {
    return localStorage.getItem(TOKEN_STORAGE_KEY) || sessionStorage.getItem(TOKEN_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredToken(token: string | null): void {
  try {
    if (token) {
      localStorage.setItem(TOKEN_STORAGE_KEY, token);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    } else {
      localStorage.removeItem(TOKEN_STORAGE_KEY);
      sessionStorage.removeItem(TOKEN_STORAGE_KEY);
    }
  } catch {
    // ignore storage restriction
  }
}

export const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  },
});

apiClient.interceptors.request.use((config) => {
  const token = getStoredToken();
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

apiClient.interceptors.response.use(
  (response) => response,
  (error) => {
    if (axios.isAxiosError(error) && error.response?.status === 401) {
      const reqUrl = String(error.config?.url || '');
      const isAuthAction = reqUrl.includes('/auth/login') || reqUrl.includes('/auth/register');
      if (!isAuthAction && getStoredToken()) {
        setStoredToken(null);
        if (typeof window !== 'undefined') {
          window.dispatchEvent(new CustomEvent('ff:unauthorized'));
        }
      }
    }
    return Promise.reject(error);
  }
);

export function extractApiError(err: unknown): string {
  if (axios.isAxiosError(err)) {
    const data = err.response?.data as { message?: string; errors?: Record<string, string[]> } | undefined;
    if (data?.errors) {
      const firstErr = Object.values(data.errors).flat()[0];
      if (firstErr) return firstErr;
    }
    if (data?.message) return data.message;
  }
  if (err instanceof Error) return err.message;
  return 'Terjadi kesalahan saat menghubungi server.';
}

export const authApi = {
  async login(payload: {
    email: string;
    password: string;
    device_name?: string;
    device_type?: DeviceType;
  }) {
    const res = await apiClient.post<
      ApiSuccessResponse<{
        token: string;
        user: User;
        device_type: DeviceType;
        abilities: string[];
        expires_at: string;
      }>
    >('/auth/login', payload);
    return res.data.data;
  },
  async register(payload: {
    name: string;
    email: string;
    password: string;
    family_name?: string;
    device_name?: string;
    device_type?: DeviceType;
  }) {
    const res = await apiClient.post<
      ApiSuccessResponse<{
        token: string;
        user: User;
        device_type: DeviceType;
        abilities: string[];
        expires_at: string;
      }>
    >('/auth/register', payload);
    return res.data.data;
  },
  async logout() {
    await apiClient.post('/auth/logout');
  },
  async me() {
    const res = await apiClient.get<
      ApiSuccessResponse<{
        user: User;
        families: Family[];
        device_type?: DeviceType;
        abilities?: string[];
      }>
    >('/auth/me');
    return res.data.data;
  },
  async updateProfile(payload: {
    name: string;
    email?: string;
    phone?: string | null;
    occupation?: string | null;
    birth_date?: string | null;
    address?: string | null;
    currency?: string;
  }) {
    const res = await apiClient.put<ApiSuccessResponse<User>>('/auth/me', payload);
    return res.data.data;
  },
  async changePassword(payload: {
    current_password: string;
    password: string;
    password_confirmation: string;
  }) {
    const res = await apiClient.put<ApiSuccessResponse<null>>('/auth/password', payload);
    return res.data.message;
  },
  async devices() {
    const res = await apiClient.get<ApiSuccessResponse<DeviceSession[]>>('/auth/devices');
    return res.data.data;
  },
  async revokeDevice(tokenId: number) {
    const res = await apiClient.delete<ApiSuccessResponse<null>>(`/auth/devices/${tokenId}`);
    return res.data.message;
  },
  async forgotPassword(payload: { email: string }) {
    const res = await apiClient.post<ApiSuccessResponse<null>>('/auth/forgot-password', payload);
    return res.data.message;
  },
  async resetPassword(payload: {
    email: string;
    token: string;
    password: string;
    password_confirmation: string;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<null>>('/auth/reset-password', payload);
    return res.data.message;
  },
};

export const dashboardApi = {
  async summary(filters: DashboardFilters) {
    const res = await apiClient.get<ApiSuccessResponse<DashboardSummary>>('/dashboard/summary', { params: filters });
    return res.data.data;
  },
  async cashFlow(filters: DashboardFilters & { months?: number }) {
    const res = await apiClient.get<ApiSuccessResponse<CashFlowPoint[]>>('/dashboard/cash-flow', { params: filters });
    return res.data.data;
  },
  async expenseCategories(filters: DashboardFilters) {
    const res = await apiClient.get<ApiSuccessResponse<ExpenseCategoryPoint[]>>('/dashboard/expense-categories', {
      params: filters,
    });
    return res.data.data;
  },
};

export const accountsApi = {
  async list(space?: SpaceType | 'all') {
    const res = await apiClient.get<ApiSuccessResponse<Account[]>>('/accounts', { params: { space } });
    return res.data.data;
  },
  async create(payload: Partial<Account>) {
    const res = await apiClient.post<ApiSuccessResponse<Account>>('/accounts', payload);
    return res.data.data;
  },
  async update(id: number, payload: Partial<Account>) {
    const res = await apiClient.put<ApiSuccessResponse<Account>>(`/accounts/${id}`, payload);
    return res.data.data;
  },
  async remove(id: number) {
    await apiClient.delete(`/accounts/${id}`);
  },
  async transactions(id: number) {
    const res = await apiClient.get<ApiSuccessResponse<Transaction[]>>(`/accounts/${id}/transactions`);
    return res.data.data;
  },
};

export const categoriesApi = {
  async list() {
    const res = await apiClient.get<ApiSuccessResponse<Category[]>>('/categories');
    return res.data.data;
  },
  async create(payload: { name: string; type: 'income' | 'expense'; color?: string }) {
    const res = await apiClient.post<ApiSuccessResponse<Category>>('/categories', payload);
    return res.data.data;
  },
  async remove(id: number) {
    await apiClient.delete(`/categories/${id}`);
  },
};

function triggerBlobDownload(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export const transactionsApi = {
  async list(params: Record<string, string | number | undefined>) {
    const res = await apiClient.get<ApiSuccessResponse<Transaction[]> & { meta: PaginationMeta }>('/transactions', {
      params,
    });
    return { items: res.data.data, meta: res.data.meta! };
  },
  async create(payload: {
    type: 'income' | 'expense' | 'transfer';
    category_id?: number | null;
    account_id: number;
    to_account_id?: number | null;
    amount: number;
    space: SpaceType;
    transaction_date: string;
    notes?: string | null;
    idempotency_key: string;
    attachment_id?: number | null;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<Transaction>>('/transactions', payload, {
      headers: { 'X-Idempotency-Key': payload.idempotency_key },
    });
    return res.data;
  },
  async update(id: number, payload: Record<string, unknown>) {
    const res = await apiClient.put<ApiSuccessResponse<Transaction>>(`/transactions/${id}`, payload);
    return res.data.data;
  },
  async remove(id: number) {
    await apiClient.delete(`/transactions/${id}`);
  },
  async uploadAttachment(file: File): Promise<Attachment> {
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('Gagal membaca file lampiran.'));
      reader.readAsDataURL(file);
    });
    const res = await apiClient.post<ApiSuccessResponse<Attachment>>('/attachments', {
      file_name: file.name,
      mime_type: file.type || 'application/octet-stream',
      content_base64: base64,
    });
    return res.data.data;
  },
  async downloadExport(
    format: 'csv' | 'excel',
    params: Record<string, string | number | undefined>,
    filename?: string
  ): Promise<void> {
    const queryParams: Record<string, string> = { format };
    for (const [k, v] of Object.entries(params)) {
      if (v !== undefined && v !== '' && v !== 'all') queryParams[k] = String(v);
    }
    const res = await apiClient.get<Blob>('/transactions/export', {
      params: queryParams,
      responseType: 'blob',
    });
    triggerBlobDownload(
      res.data,
      filename || `transaksi-family-finance.${format === 'excel' ? 'xls' : 'csv'}`
    );
  },
  async downloadAttachment(attachment: Attachment): Promise<void> {
    const res = await apiClient.get<Blob>(`/attachments/${attachment.id}`, {
      responseType: 'blob',
    });
    triggerBlobDownload(res.data, attachment.file_name || `lampiran-${attachment.id}`);
  },
};

export const budgetsApi = {
  async list(params: { month?: number; year?: number; space?: SpaceType | 'all' }) {
    const res = await apiClient.get<ApiSuccessResponse<Budget[]>>('/budgets', { params });
    return res.data.data;
  },
  async create(payload: {
    category_id: number;
    period: 'monthly' | 'yearly';
    month?: number | null;
    year: number;
    space: SpaceType;
    amount_limit: number;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<Budget>>('/budgets', payload);
    return res.data.data;
  },
  async update(id: number, payload: { amount_limit?: number; space?: SpaceType }) {
    const res = await apiClient.put<ApiSuccessResponse<Budget>>(`/budgets/${id}`, payload);
    return res.data.data;
  },
  async remove(id: number) {
    await apiClient.delete(`/budgets/${id}`);
  },
};

export const savingsApi = {
  async list() {
    const res = await apiClient.get<ApiSuccessResponse<SavingsGoal[]>>('/savings-goals');
    return res.data.data;
  },
  async create(payload: {
    name: string;
    target_amount: number;
    start_date: string;
    target_date: string;
    account_id?: number | null;
    space: SpaceType;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<SavingsGoal>>('/savings-goals', payload);
    return res.data.data;
  },
  async contribute(
    id: number,
    payload: { source_account_id?: number | null; amount: number; contribution_date: string; notes?: string }
  ) {
    const res = await apiClient.post<ApiSuccessResponse<SavingsGoal>>(`/savings-goals/${id}/contributions`, payload);
    return res.data.data;
  },
  async history(id: number) {
    const res = await apiClient.get<ApiSuccessResponse<SavingsContribution[]>>(`/savings-goals/${id}/history`);
    return res.data.data;
  },
};

export const emergencyFundApi = {
  async list() {
    const res = await apiClient.get<ApiSuccessResponse<EmergencyFund[]>>('/emergency-funds');
    return res.data.data;
  },
  async create(payload: { name: string; target_amount: number; space: SpaceType; account_ids: number[] }) {
    const res = await apiClient.post<ApiSuccessResponse<EmergencyFund>>('/emergency-funds', payload);
    return res.data.data;
  },
  async update(id: number, payload: { name?: string; target_amount?: number; account_ids?: number[] }) {
    const res = await apiClient.put<ApiSuccessResponse<EmergencyFund>>(`/emergency-funds/${id}`, payload);
    return res.data.data;
  },
  async transact(
    id: number,
    payload: {
      type: 'deposit' | 'withdrawal';
      account_id?: number | null;
      amount: number;
      transaction_date: string;
      notes?: string;
    }
  ) {
    const res = await apiClient.post<ApiSuccessResponse<EmergencyFund>>(`/emergency-funds/${id}/transactions`, payload);
    return res.data.data;
  },
};

export const investmentsApi = {
  async list() {
    const res = await apiClient.get<ApiSuccessResponse<Investment[]>>('/investments');
    return res.data.data;
  },
  async create(payload: {
    name: string;
    platform: string;
    asset_code?: string | null;
    type: string;
    purchase_date: string;
    units: number;
    unit_label: string;
    buy_price_per_unit: number;
    current_market_price: number;
    space: SpaceType;
    source_account_id?: number | null;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<Investment>>('/investments', payload);
    return res.data.data;
  },
  async updatePrice(id: number, payload: { current_market_price: number; asset_code?: string | null }) {
    const res = await apiClient.put<ApiSuccessResponse<Investment>>(`/investments/${id}`, payload);
    return res.data.data;
  },
  async transact(
    id: number,
    payload: {
      type: 'buy' | 'sell' | 'dividend';
      units: number;
      price_per_unit: number;
      account_id?: number | null;
      transaction_date: string;
      notes?: string;
    }
  ) {
    const res = await apiClient.post<ApiSuccessResponse<Investment>>(`/investments/${id}/transactions`, payload);
    return res.data.data;
  },
};

export const billsApi = {
  async list() {
    const res = await apiClient.get<ApiSuccessResponse<Bill[]>>('/bills');
    return res.data.data;
  },
  async create(payload: {
    name: string;
    category_id?: number | null;
    account_id?: number | null;
    amount: number;
    due_date: string;
    frequency: string;
    space: SpaceType;
    reminder_days_before?: number;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<Bill>>('/bills', payload);
    return res.data.data;
  },
  async pay(id: number, payload: { account_id: number; amount_paid: number; paid_date: string; notes?: string }) {
    const res = await apiClient.post<ApiSuccessResponse<Bill>>(`/bills/${id}/payments`, payload);
    return res.data.data;
  },
};

export const familyApi = {
  async list() {
    const res = await apiClient.get<ApiSuccessResponse<Family[]>>('/families');
    return res.data.data;
  },
  async create(payload: {
    name: string;
    description?: string;
    head_of_family?: string | null;
    city?: string | null;
    address?: string | null;
    phone?: string | null;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<Family>>('/families', payload);
    return res.data.data;
  },
  async update(
    familyId: number,
    payload: {
      name: string;
      description?: string | null;
      head_of_family?: string | null;
      city?: string | null;
      address?: string | null;
      phone?: string | null;
    }
  ) {
    const res = await apiClient.put<ApiSuccessResponse<Family>>(`/families/${familyId}`, payload);
    return res.data.data;
  },
  async inviteMember(
    familyId: number,
    payload: {
      name: string;
      email: string;
      role: FamilyRole;
      relationship?: string | null;
      can_view_private?: boolean;
      password?: string;
    }
  ) {
    const res = await apiClient.post<ApiSuccessResponse<Family>>(`/families/${familyId}/members`, payload);
    return {
      family: res.data.data,
      message: res.data.message,
    };
  },
  async updateMember(
    familyId: number,
    memberId: number,
    payload: { role?: FamilyRole; relationship?: string | null; can_view_private?: boolean }
  ) {
    const res = await apiClient.patch<ApiSuccessResponse<Family>>(`/families/${familyId}/members/${memberId}`, payload);
    return res.data.data;
  },
  async removeMember(familyId: number, memberId: number) {
    const res = await apiClient.delete<ApiSuccessResponse<Family>>(`/families/${familyId}/members/${memberId}`);
    return res.data.data;
  },
};

export const notificationsApi = {
  async list() {
    const res = await apiClient.get<ApiSuccessResponse<NotificationItem[]>>('/notifications');
    return res.data.data;
  },
  async markRead(id: number) {
    await apiClient.post(`/notifications/${id}/read`);
  },
};

export const metaApi = {
  async years() {
    const res = await apiClient.get<ApiSuccessResponse<AvailableYearsMeta>>('/meta/years');
    return res.data.data;
  },
};

export const reportsApi = {
  async monthly(params: DashboardFilters) {
    const res = await apiClient.get<
      ApiSuccessResponse<{
        period: { month: number; year: number };
        summary: DashboardSummary;
        expense_categories: ExpenseCategoryPoint[];
        transactions: Transaction[];
      }>
    >('/reports/monthly', { params });
    return res.data.data;
  },
  async yearly(params: { year: number; space?: SpaceType | 'all' }) {
    const res = await apiClient.get<
      ApiSuccessResponse<{
        year: number;
        total_income: number;
        total_expense: number;
        net_savings: number;
        months: Array<{ month: number; year: number; income: number; expense: number; net: number }>;
      }>
    >('/reports/yearly', { params });
    return res.data.data;
  },
  async multiYear(params?: { start_year?: number; end_year?: number; space?: SpaceType | 'all' }) {
    const res = await apiClient.get<
      ApiSuccessResponse<{
        start_year: number;
        end_year: number;
        series: MultiYearPoint[];
      }>
    >('/reports/multi-year', { params });
    return res.data.data;
  },
  async cashFlow(params: DashboardFilters & { months?: number }) {
    const res = await apiClient.get<ApiSuccessResponse<CashFlowPoint[]>>('/reports/cash-flow', { params });
    return res.data.data;
  },
  async expenses(params: DashboardFilters & { start_date?: string; end_date?: string }) {
    const res = await apiClient.get<
      ApiSuccessResponse<{ categories: ExpenseCategoryPoint[]; transactions: Transaction[] }>
    >('/reports/expenses', { params });
    return res.data.data;
  },
  async income(params: DashboardFilters & { start_date?: string; end_date?: string }) {
    const res = await apiClient.get<
      ApiSuccessResponse<{
        categories: Array<{ category_id: number; category_name: string; total: number }>;
        transactions: Transaction[];
      }>
    >('/reports/income', { params });
    return res.data.data;
  },
};

export const businessesApi = {
  async list(params?: { month?: number; year?: number }) {
    const res = await apiClient.get<ApiSuccessResponse<Business[]>>('/businesses', { params });
    return res.data.data;
  },
  async get(id: number, params?: { month?: number; year?: number }) {
    const res = await apiClient.get<ApiSuccessResponse<Business>>(`/businesses/${id}`, { params });
    return res.data.data;
  },
  async create(payload: {
    name: string;
    category?: string;
    description?: string | null;
    initial_capital?: number;
    source_account_id?: number | null;
    qris_merchant_name?: string | null;
    qris_static_payload?: string | null;
  }) {
    const res = await apiClient.post<ApiSuccessResponse<Business>>('/businesses', payload);
    return res.data.data;
  },
  async update(
    id: number,
    payload: {
      name?: string;
      category?: string;
      description?: string | null;
      initial_capital?: number;
      qris_merchant_name?: string | null;
      qris_static_payload?: string | null;
      qris_image_url?: string | null;
      qris_image_base64?: string | null;
      qris_image_mime?: string | null;
      clear_qris_image?: boolean;
      is_active?: boolean;
    }
  ) {
    const res = await apiClient.put<ApiSuccessResponse<Business>>(`/businesses/${id}`, payload);
    return res.data.data;
  },
  async remove(id: number) {
    await apiClient.delete(`/businesses/${id}`);
  },
  async products(businessId: number) {
    const res = await apiClient.get<ApiSuccessResponse<BusinessProduct[]>>(`/businesses/${businessId}/products`);
    return res.data.data;
  },
  async createProduct(
    businessId: number,
    payload: {
      name: string;
      sku?: string | null;
      category?: string;
      selling_price: number;
      cost_price?: number;
      stock?: number;
      low_stock_threshold?: number;
      track_stock?: boolean;
      image_url?: string | null;
      image_base64?: string | null;
      image_mime?: string | null;
    }
  ) {
    const res = await apiClient.post<ApiSuccessResponse<BusinessProduct>>(
      `/businesses/${businessId}/products`,
      payload
    );
    return res.data.data;
  },
  async updateProduct(
    businessId: number,
    productId: number,
    payload: {
      name?: string;
      sku?: string | null;
      category?: string;
      selling_price?: number;
      cost_price?: number;
      stock?: number;
      low_stock_threshold?: number;
      track_stock?: boolean;
      image_url?: string | null;
      image_base64?: string | null;
      image_mime?: string | null;
      clear_image?: boolean;
      is_active?: boolean;
    }
  ) {
    const res = await apiClient.put<ApiSuccessResponse<BusinessProduct>>(
      `/businesses/${businessId}/products/${productId}`,
      payload
    );
    return res.data.data;
  },
  async deleteProduct(businessId: number, productId: number) {
    await apiClient.delete(`/businesses/${businessId}/products/${productId}`);
  },
  async orders(businessId: number, status?: PosPaymentStatus | 'all') {
    const res = await apiClient.get<ApiSuccessResponse<PosOrder[]>>(`/businesses/${businessId}/orders`, {
      params: status && status !== 'all' ? { status } : undefined,
    });
    return res.data.data;
  },
  async createOrder(
    businessId: number,
    payload: {
      items: Array<{ product_id: number; quantity: number }>;
      payment_method: PosPaymentMethod;
      customer_name?: string | null;
      discount_amount?: number;
      tax_percent?: number;
      paid_amount?: number;
      notes?: string | null;
      idempotency_key: string;
    }
  ) {
    const res = await apiClient.post<ApiSuccessResponse<PosOrder>>(
      `/businesses/${businessId}/orders`,
      payload,
      {
        headers: { 'X-Idempotency-Key': payload.idempotency_key },
      }
    );
    return res.data.data;
  },
  async confirmOrderPayment(businessId: number, orderId: number, confirmedBy?: string) {
    const res = await apiClient.post<ApiSuccessResponse<PosOrder>>(
      `/businesses/${businessId}/orders/${orderId}/confirm-payment`,
      { confirmed_by: confirmedBy }
    );
    return res.data.data;
  },
  async cancelOrder(businessId: number, orderId: number) {
    const res = await apiClient.post<ApiSuccessResponse<PosOrder>>(
      `/businesses/${businessId}/orders/${orderId}/cancel`
    );
    return res.data.data;
  },
  async ledger(businessId: number) {
    const res = await apiClient.get<ApiSuccessResponse<BusinessLedgerEntry[]>>(
      `/businesses/${businessId}/ledger`
    );
    return res.data.data;
  },
  async createLedgerEntry(
    businessId: number,
    payload: {
      type: Exclude<BusinessLedgerType, 'sale'>;
      amount: number;
      entry_date: string;
      category: string;
      notes?: string | null;
      account_id?: number | null;
    }
  ) {
    const res = await apiClient.post<
      ApiSuccessResponse<{ entry: BusinessLedgerEntry; business: Business }>
    >(`/businesses/${businessId}/ledger`, payload);
    return res.data.data;
  },
  async auditLogs(businessId: number) {
    const res = await apiClient.get<ApiSuccessResponse<BusinessAuditLog[]>>(
      `/businesses/${businessId}/audit-logs`
    );
    return res.data.data;
  },
  async posSync(params?: { cursor?: string | null; per_page?: number; business_id?: number }) {
    const res = await apiClient.get<ApiSuccessResponse<PosSyncResponse>>('/pos/sync', { params });
    return res.data.data;
  },
  async syncSalesBatch(payload: { device_id?: string | null; sales: PosBatchSaleInput[] }) {
    const res = await apiClient.post<ApiSuccessResponse<PosBatchSalesResponse>>('/pos/sales/batch', payload);
    return res.data.data;
  },
  async recordStockMovement(
    businessId: number,
    payload: {
      product_id: number;
      variant_id?: number | null;
      reason: 'masuk' | 'penyesuaian';
      quantity?: number;
      quantity_delta?: number;
      actual_stock?: number;
      notes?: string | null;
    }
  ) {
    const res = await apiClient.post<ApiSuccessResponse<{ movement: unknown; product: BusinessProduct }>>(
      `/businesses/${businessId}/stock-movements`,
      payload
    );
    return res.data.data;
  },
  async activeCashierDevice(businessId: number) {
    const res = await apiClient.get<ApiSuccessResponse<BusinessCashierDevice | null>>(
      `/businesses/${businessId}/cashier-device`
    );
    return res.data.data;
  },
  async activateCashierDevice(
    businessId: number,
    payload: { device_id: string; device_name?: string | null; force_takeover?: boolean }
  ) {
    const res = await apiClient.post<
      ApiSuccessResponse<{
        conflict: boolean;
        taken_over: boolean;
        previous_device_id: string | null;
        active_device: BusinessCashierDevice;
      }>
    >(`/businesses/${businessId}/cashier-device/activate`, payload);
    return res.data.data;
  },
  async takeoverCashierDevice(
    businessId: number,
    payload: { device_id: string; device_name?: string | null }
  ) {
    const res = await apiClient.post<
      ApiSuccessResponse<{
        conflict: boolean;
        taken_over: boolean;
        previous_device_id: string | null;
        active_device: BusinessCashierDevice;
      }>
    >(`/businesses/${businessId}/cashier-device/takeover`, payload);
    return res.data.data;
  },
  async flaggedOrders(businessId: number, reviewStatus: PosReviewStatus | 'all' = 'pending') {
    const res = await apiClient.get<ApiSuccessResponse<PosOrder[]>>(
      `/businesses/${businessId}/orders/flagged`,
      { params: { review_status: reviewStatus } }
    );
    return res.data.data;
  },
  async approveFlaggedOrder(businessId: number, orderId: number, note?: string | null) {
    const res = await apiClient.post<ApiSuccessResponse<PosOrder>>(
      `/businesses/${businessId}/orders/${orderId}/approve`,
      { note }
    );
    return res.data.data;
  },
};
