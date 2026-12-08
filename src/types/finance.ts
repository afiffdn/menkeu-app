export type SpaceType = 'pribadi' | 'keluarga' | 'anak';
export type FamilyRole = 'owner' | 'admin' | 'member' | 'viewer';
export type TransactionType = 'income' | 'expense' | 'transfer';
export type AccountType =
  | 'cash'
  | 'bank'
  | 'ewallet'
  | 'savings'
  | 'emergency'
  | 'investment'
  | 'gold';

export type InvestmentType =
  | 'digital_gold'
  | 'mutual_fund'
  | 'stock'
  | 'bond'
  | 'deposit'
  | 'other';

export type BillFrequency = 'once' | 'weekly' | 'monthly' | 'yearly';
export type BillStatus = 'unpaid' | 'paid' | 'overdue';
export type BudgetPeriod = 'monthly' | 'yearly';

export interface ApiSuccessResponse<T> {
  success: true;
  message: string;
  data: T;
  meta?: PaginationMeta;
}

export interface ApiErrorResponse {
  success: false;
  message: string;
  errors?: Record<string, string[]>;
}

export interface PaginationMeta {
  current_page: number;
  last_page: number;
  per_page: number;
  total: number;
}

export type DeviceType = 'web' | 'mobile' | 'cashier';

export interface DeviceSession {
  id: number;
  name: string;
  device_type: DeviceType;
  abilities: string[];
  last_used_at: string | null;
  expires_at: string;
  created_at: string;
  is_current: boolean;
}

export interface User {
  id: number;
  name: string;
  email: string;
  phone?: string | null;
  occupation?: string | null;
  birth_date?: string | null;
  address?: string | null;
  avatar_url?: string | null;
  currency: string;
  created_at: string;
}

export interface FamilyMember {
  id: number;
  family_id: number;
  user_id: number;
  name: string;
  email: string;
  avatar_url?: string | null;
  role: FamilyRole;
  relationship?: string | null;
  can_view_private: boolean;
  joined_at: string;
}

export interface Family {
  id: number;
  name: string;
  owner_id: number;
  description?: string | null;
  head_of_family?: string | null;
  city?: string | null;
  address?: string | null;
  phone?: string | null;
  members: FamilyMember[];
  created_at: string;
}

export interface Account {
  id: number;
  user_id: number;
  owner_name: string;
  family_id: number | null;
  name: string;
  type: AccountType;
  initial_balance: number;
  current_balance: number;
  currency: string;
  space: SpaceType;
  description?: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface Category {
  id: number;
  family_id: number | null;
  user_id: number | null;
  name: string;
  type: 'income' | 'expense';
  icon?: string | null;
  color?: string | null;
  is_system: boolean;
}

export interface Attachment {
  id: number;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  url: string;
  created_at: string;
}

export interface Transaction {
  id: number;
  reference_code: string;
  user_id: number;
  recorder_name: string;
  family_id: number | null;
  type: TransactionType;
  category_id: number | null;
  category_name: string | null;
  account_id: number;
  account_name: string;
  to_account_id: number | null;
  to_account_name: string | null;
  amount: number;
  space: SpaceType;
  transaction_date: string;
  notes?: string | null;
  idempotency_key?: string | null;
  attachment?: Attachment | null;
  is_asset_allocation?: boolean;
  created_at: string;
  updated_at: string;
}

export interface Budget {
  id: number;
  user_id: number;
  owner_name: string;
  family_id: number | null;
  category_id: number;
  category_name: string;
  period: BudgetPeriod;
  month: number | null;
  year: number;
  space: SpaceType;
  amount_limit: number;
  spent_amount: number;
  remaining_amount: number;
  usage_percentage: number;
  status: 'safe' | 'warning' | 'exceeded';
  created_at: string;
}

export interface SavingsContribution {
  id: number;
  savings_goal_id: number;
  user_id: number;
  contributor_name: string;
  source_account_id: number | null;
  source_account_name: string | null;
  amount: number;
  contribution_date: string;
  notes?: string | null;
  created_at: string;
}

export interface SavingsGoal {
  id: number;
  user_id: number;
  owner_name: string;
  family_id: number | null;
  account_id: number | null;
  account_name: string | null;
  name: string;
  target_amount: number;
  current_amount: number;
  progress_percentage: number;
  start_date: string;
  target_date: string;
  space: SpaceType;
  status: 'active' | 'completed' | 'paused';
  contributions?: SavingsContribution[];
  created_at: string;
}

export interface EmergencyFundTransaction {
  id: number;
  emergency_fund_id: number;
  user_id: number;
  actor_name: string;
  type: 'deposit' | 'withdrawal';
  account_id: number | null;
  account_name: string | null;
  amount: number;
  transaction_date: string;
  notes?: string | null;
  created_at: string;
}

export interface EmergencyFund {
  id: number;
  user_id: number;
  owner_name: string;
  family_id: number | null;
  name: string;
  target_amount: number;
  current_amount: number;
  shortfall_amount: number;
  progress_percentage: number;
  space: SpaceType;
  account_ids: number[];
  accounts?: Account[];
  transactions?: EmergencyFundTransaction[];
  history_series?: Array<{ month: string; balance: number }>;
  created_at: string;
}

export interface InvestmentTransaction {
  id: number;
  investment_id: number;
  user_id: number;
  type: 'buy' | 'sell' | 'dividend';
  account_id: number | null;
  account_name: string | null;
  units: number;
  price_per_unit: number;
  total_amount: number;
  transaction_date: string;
  notes?: string | null;
  created_at: string;
}

export interface Investment {
  id: number;
  user_id: number;
  owner_name: string;
  family_id: number | null;
  name: string;
  platform: string;
  asset_code?: string | null;
  type: InvestmentType;
  purchase_date: string;
  units: number;
  unit_label: string;
  buy_price_per_unit: number;
  total_cost: number;
  current_market_price: number;
  current_value: number;
  profit_loss: number;
  profit_loss_percentage: number;
  space: SpaceType;
  price_source: 'manual' | 'provider';
  transactions?: InvestmentTransaction[];
  updated_at: string;
}

export interface BillPayment {
  id: number;
  bill_id: number;
  user_id: number;
  payer_name: string;
  account_id: number;
  account_name: string;
  amount_paid: number;
  paid_date: string;
  notes?: string | null;
  created_at: string;
}

export interface Bill {
  id: number;
  user_id: number;
  owner_name: string;
  family_id: number | null;
  category_id: number | null;
  category_name: string | null;
  account_id: number | null;
  account_name: string | null;
  name: string;
  amount: number;
  due_date: string;
  frequency: BillFrequency;
  space: SpaceType;
  status: BillStatus;
  reminder_days_before: number;
  days_until_due: number;
  payments?: BillPayment[];
  created_at: string;
}

export interface NotificationItem {
  id: number;
  title: string;
  message: string;
  type: 'info' | 'warning' | 'danger' | 'success';
  is_read: boolean;
  created_at: string;
}

export interface BusinessSummaryOverview {
  count: number;
  total_cash_balance: number;
  total_inventory_value: number;
  monthly_revenue: number;
  monthly_profit: number;
  pending_qris_count: number;
}

export interface DashboardSummary {
  total_balance: number;
  monthly_income: number;
  monthly_expense: number;
  monthly_net: number;
  total_savings: number;
  total_emergency_fund: number;
  total_investment_value: number;
  total_net_worth: number;
  total_business_balance: number;
  total_wealth: number;
  business_summary: BusinessSummaryOverview;
  budgets: Budget[];
  recent_transactions: Transaction[];
  upcoming_bills: Bill[];
  savings_goals: SavingsGoal[];
  emergency_fund: EmergencyFund | null;
}

export interface CashFlowPoint {
  label: string;
  month: number;
  year: number;
  income: number;
  expense: number;
  net: number;
}

export interface ExpenseCategoryPoint {
  category_id: number;
  category_name: string;
  color: string;
  total: number;
  percentage: number;
}

export interface DashboardFilters {
  month: number;
  year: number;
  space?: SpaceType | 'all';
  member_id?: number | 'all';
  account_id?: number | 'all';
}

export interface AvailableYearsMeta {
  years: number[];
  data_years: number[];
  current_year: number;
  current_month: number;
}

export interface MultiYearPoint {
  year: number;
  income: number;
  expense: number;
  net: number;
  savings_rate: number;
}

export type PosPaymentMethod = 'cash' | 'qris' | 'transfer';
export type PosPaymentStatus = 'pending' | 'paid' | 'cancelled' | 'expired';
export type PosReviewStatus = 'none' | 'pending' | 'approved' | 'cancelled';
export type BusinessLedgerType =
  | 'sale'
  | 'capital_in'
  | 'expense'
  | 'profit_withdrawal'
  | 'owner_loan'
  | 'loan_repayment';

export interface BusinessCategoryItem {
  id: number;
  business_id: number;
  name: string;
  sync_version?: number;
  deleted_at?: string | null;
}

export interface BusinessUnitItem {
  id: number;
  business_id: number;
  name: string;
  allow_decimal: boolean;
  sync_version?: number;
  deleted_at?: string | null;
}

export interface BusinessProductVariantItem {
  id: number;
  business_id: number;
  product_id: number;
  name: string;
  sku?: string | null;
  barcode?: string | null;
  selling_price: number;
  cost_price: number;
  stock: number;
  low_stock_threshold: number;
  is_active: boolean;
  sync_version?: number;
  deleted_at?: string | null;
}

export interface Business {
  id: number;
  user_id: number;
  family_id?: number | null;
  owner_name: string;
  can_edit?: boolean;
  name: string;
  category: string;
  description?: string | null;
  currency: string;
  initial_capital: number;
  cash_balance: number;
  outstanding_loan_balance: number;
  qris_merchant_name?: string | null;
  qris_static_payload?: string | null;
  qris_image_url?: string | null;
  is_active: boolean;
  tax_enabled?: boolean;
  tax_rate?: number;
  tax_inclusive?: boolean;
  active_cashier_device_id?: string | null;
  active_cashier_device_name?: string | null;
  active_cashier_activated_at?: string | null;
  categories?: BusinessCategoryItem[];
  units?: BusinessUnitItem[];
  products_count: number;
  inventory_value: number;
  monthly_revenue: number;
  monthly_expense: number;
  monthly_profit: number;
  pending_qris_count: number;
  sync_version?: number;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface BusinessProduct {
  id: number;
  business_id: number;
  user_id: number;
  product_type?: 'barang' | 'jasa';
  sku?: string | null;
  barcode?: string | null;
  name: string;
  category: string;
  business_category_id?: number | null;
  business_unit_id?: number | null;
  unit_name?: string | null;
  unit_allow_decimal?: boolean;
  selling_price: number;
  cost_price: number;
  stock: number;
  low_stock_threshold: number;
  track_stock: boolean;
  image_url?: string | null;
  is_active: boolean;
  variants?: BusinessProductVariantItem[];
  sync_version?: number;
  deleted_at?: string | null;
  created_at: string;
  updated_at: string;
}

export interface PosOrderItem {
  id: number;
  pos_order_id: number;
  product_id: number | null;
  variant_id?: number | null;
  product_name: string;
  variant_name?: string | null;
  unit_price: number;
  selling_price?: number;
  cost_price: number;
  quantity: number;
  line_total: number;
  line_cost: number;
}

export interface PosReviewReason {
  type: 'insufficient_stock' | 'price_changed' | 'amount_mismatch' | 'product_unavailable' | 'business_inactive';
  message: string;
  product_id?: number;
  variant_id?: number | null;
  product_name?: string;
  [key: string]: unknown;
}

export interface PosOrder {
  id: number;
  order_code: string;
  business_id: number;
  business_name?: string;
  user_id: number;
  cashier_name: string;
  customer_name?: string | null;
  payment_method: PosPaymentMethod;
  payment_status: PosPaymentStatus;
  subtotal: number;
  discount_amount: number;
  tax_enabled?: boolean;
  tax_rate?: number;
  tax_inclusive?: boolean;
  tax_amount: number;
  total_amount: number;
  paid_amount: number;
  change_amount: number;
  qris_reference?: string | null;
  qris_payload?: string | null;
  qris_image_url?: string | null;
  qris_merchant_name?: string | null;
  qris_expires_at?: string | null;
  paid_at?: string | null;
  confirmed_by?: string | null;
  cancelled_at?: string | null;
  cancelled_by?: number | null;
  cancel_reason?: string | null;
  client_uuid?: string | null;
  device_id?: string | null;
  sold_at?: string | null;
  is_offline_sync?: boolean;
  needs_review?: boolean;
  review_status?: PosReviewStatus;
  review_reasons?: PosReviewReason[];
  reviewed_at?: string | null;
  reviewed_by?: number | null;
  review_note?: string | null;
  client_subtotal?: number | null;
  client_tax_amount?: number | null;
  client_total_amount?: number | null;
  notes?: string | null;
  items: PosOrderItem[];
  created_at: string;
  updated_at: string;
}

export interface PosBatchSaleItemInput {
  product_id: number;
  variant_id?: number | null;
  product_name: string;
  variant_name?: string | null;
  selling_price: number;
  cost_price: number;
  quantity: number | string;
}

export interface PosBatchSaleInput {
  client_uuid: string;
  device_id?: string | null;
  business_id: number;
  sold_at: string;
  payment_method: 'tunai' | 'cash' | 'qris' | string;
  customer_name?: string | null;
  discount_amount?: number;
  paid_amount?: number | null;
  client_subtotal?: number | null;
  client_tax_amount?: number | null;
  client_total_amount?: number | null;
  notes?: string | null;
  items: PosBatchSaleItemInput[];
}

export interface PosBatchSaleResult {
  client_uuid: string | null;
  business_id?: number | null;
  status: 'diterima' | 'sudah_ada' | 'ditolak';
  reason: string | null;
  error_code?: string | null;
  retryable?: boolean;
  order_id?: number | null;
  order_code?: string | null;
  needs_review?: boolean;
  review_status?: PosReviewStatus;
  review_reasons?: PosReviewReason[];
  server_subtotal?: number;
  server_tax_amount?: number;
  server_total_amount?: number;
  order?: PosOrder;
}

export interface PosBatchSalesResponse {
  results: PosBatchSaleResult[];
  summary: {
    total: number;
    diterima: number;
    sudah_ada: number;
    ditolak: number;
    flagged: number;
  };
}

export interface PosSyncStockBalance {
  business_id: number;
  product_id: number;
  variant_id: number | null;
  product_type: 'barang' | 'jasa';
  track_stock: boolean;
  stock: number;
  sync_version: number;
  deleted_at: string | null;
  updated_at: string | null;
}

export interface PosSyncResponse {
  cursor: string;
  next_cursor: string;
  has_more: boolean;
  per_page: number;
  server_time: string;
  businesses: Business[];
  categories: BusinessCategoryItem[];
  units: BusinessUnitItem[];
  products: BusinessProduct[];
  variants: BusinessProductVariantItem[];
  stock_balances: PosSyncStockBalance[];
}

export interface BusinessCashierDevice {
  id: number;
  business_id: number;
  user_id: number | null;
  user_name?: string | null;
  device_id: string;
  device_name?: string | null;
  is_active: boolean;
  activated_at: string | null;
  last_seen_at: string | null;
  taken_over_at: string | null;
  taken_over_by_device_id: string | null;
}

export interface BusinessLedgerEntry {
  id: number;
  business_id: number;
  user_id: number;
  actor_name: string;
  type: BusinessLedgerType;
  amount: number;
  entry_date: string;
  category: string;
  notes?: string | null;
  pos_order_id?: number | null;
  target_account_id?: number | null;
  target_account_name?: string | null;
  linked_transaction_id?: number | null;
  created_at: string;
}

export type BusinessAuditLogAction =
  | 'business_created'
  | 'business_updated'
  | 'business_deactivated'
  | 'product_created'
  | 'product_updated'
  | 'product_deleted'
  | 'stock_adjusted'
  | 'pos_order_created'
  | 'pos_order_paid'
  | 'pos_order_cancelled'
  | 'ledger_entry_created';

export interface BusinessAuditChangeItem {
  field: string;
  label: string;
  from: string | null;
  to: string | null;
}

export interface BusinessAuditLog {
  id: number;
  business_id: number;
  user_id: number;
  actor_name: string;
  actor_relationship?: string | null;
  action: BusinessAuditLogAction;
  entity_type: 'business' | 'product' | 'order' | 'ledger';
  entity_id?: number | null;
  summary: string;
  changes: BusinessAuditChangeItem[];
  created_at: string;
}


