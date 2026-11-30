import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  ChevronLeft,
  ChevronRight,
  Scale,
  UserCheck,
  Wallet,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { usePeriod } from '../hooks/usePeriod';
import { accountsApi, dashboardApi, extractApiError } from '../services/api';
import type {
  Account,
  CashFlowPoint,
  DashboardSummary,
  ExpenseCategoryPoint,
  SpaceType,
} from '../types/finance';
import { computeDashboardMetrics } from '../utils/dashboardMetrics';
import {
  computeProfileCompleteness,
  formatIDR,
  getMonthNameID,
  getSpaceLabel,
} from '../utils/finance';
import { TransactionModal } from '../components/transactions/TransactionModal';
import { ActivityAndBillsRow } from '../components/dashboard/ActivityAndBillsRow';
import { AnalyticsChartsRow } from '../components/dashboard/AnalyticsChartsRow';
import { BudgetAndCategoryRow } from '../components/dashboard/BudgetAndCategoryRow';
import { MiniStatCard } from '../components/dashboard/MiniStatCard';
import { WealthShowcaseRow } from '../components/dashboard/WealthShowcaseRow';
import { Card, ErrorBanner } from '../components/ui/Primitives';

export function DashboardPage() {
  const { user, families } = useAuth();
  const {
    filters,
    availableYears,
    setMonth,
    setYear,
    stepYear,
    setSpace,
    setMemberId,
    setAccountId,
    dataVersion,
    triggerRefresh,
  } = usePeriod();
  const completeness = computeProfileCompleteness(user, families[0] ?? null);

  const [summary, setSummary] = useState<DashboardSummary | null>(null);
  const [cashFlow, setCashFlow] = useState<CashFlowPoint[]>([]);
  const [categories, setCategories] = useState<ExpenseCategoryPoint[]>([]);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);

  const members = families[0]?.members ?? [];

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [sumData, cfData, catData, accList] = await Promise.all([
        dashboardApi.summary(filters),
        dashboardApi.cashFlow({ ...filters, months: 6 }),
        dashboardApi.expenseCategories(filters),
        accountsApi.list('all'),
      ]);
      setSummary(sumData);
      setCashFlow(cfData);
      setCategories(catData);
      setAccounts(accList);
    } catch (err) {
      setError(extractApiError(err));
    } finally {
      setLoading(false);
    }
  }, [filters]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard, dataVersion]);

  const metrics = useMemo(
    () => computeDashboardMetrics(summary, cashFlow, accounts),
    [summary, cashFlow, accounts]
  );

  return (
    <div className="space-y-6">
      {/* Header & Multi-dimensional Filter Bar */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
        <div className="min-w-0">
          <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-[#1F2733]">
            Ringkasan Keuangan
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-0.5">
            <span className="font-semibold text-slate-700">
              {getMonthNameID(filters.month)} {filters.year}
            </span>
            <span aria-hidden="true"> · </span>
            Pantau kekayaan gabungan, arus kas bersih, anggaran kategori, dan tagihan keluarga.
          </p>
        </div>

        <div className="flex flex-col sm:flex-row sm:items-center gap-2 shrink-0">
          {/* Segmented Space Filter */}
          <div className="inline-flex items-center p-1 bg-white rounded-[12px] border border-slate-200/80 shadow-[0_2px_4px_rgba(0,0,0,0.02)] overflow-x-auto">
            {(['all', 'keluarga', 'pribadi', 'anak'] as const).map((sp) => (
              <button
                key={sp}
                type="button"
                onClick={() => setSpace(sp)}
                className={`px-3 py-1.5 text-xs font-semibold rounded-[8px] transition-colors duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                  filters.space === sp
                    ? 'bg-[#4FD1C5] text-[#134E4A]'
                    : 'text-slate-600 hover:text-[#1F2733]'
                }`}
              >
                {sp === 'all' ? 'Semua Ruang' : getSpaceLabel(sp as SpaceType)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:flex sm:items-center gap-2">
            <select
              aria-label="Filter anggota keluarga"
              value={filters.member_id ?? 'all'}
              onChange={(e) =>
                setMemberId(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="h-9 px-3 text-xs font-medium bg-white border border-slate-200/80 rounded-[10px] text-[#1F2733] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            >
              <option value="all">Semua Anggota</option>
              {members.map((m) => (
                <option key={m.user_id} value={m.user_id}>
                  {m.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter akun keuangan"
              value={filters.account_id ?? 'all'}
              onChange={(e) =>
                setAccountId(e.target.value === 'all' ? 'all' : Number(e.target.value))
              }
              className="h-9 px-3 text-xs font-medium bg-white border border-slate-200/80 rounded-[10px] text-[#1F2733] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
            >
              <option value="all">Semua Akun</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter bulan dashboard"
              value={filters.month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="md:hidden h-10 px-2.5 text-xs font-medium bg-white border border-slate-200/80 rounded-[10px] text-[#1F2733]"
            >
              {Array.from({ length: 12 }, (_, idx) => (
                <option key={idx + 1} value={idx + 1}>
                  {getMonthNameID(idx + 1)}
                </option>
              ))}
            </select>
            <div className="md:hidden inline-flex items-center rounded-[10px] border border-slate-200/80 bg-white overflow-hidden">
              <button
                type="button"
                onClick={() => stepYear(-1)}
                aria-label="Tahun dashboard sebelumnya"
                className="h-10 w-9 inline-flex items-center justify-center text-slate-500 hover:text-[#1F2733] border-r border-slate-200/80"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
              </button>
              <select
                aria-label="Filter tahun dashboard"
                value={filters.year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="h-10 flex-1 min-w-0 px-2 text-xs font-medium bg-white text-[#1F2733] font-mono tabular-nums focus:outline-none"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => stepYear(1)}
                aria-label="Tahun dashboard berikutnya"
                className="h-10 w-9 inline-flex items-center justify-center text-slate-500 hover:text-[#1F2733] border-l border-slate-200/80"
              >
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      </div>

      {error && <ErrorBanner message={error} onRetry={loadDashboard} />}

      {/* Row 1: 4 Purity UI MiniStatistics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-6">
        <MiniStatCard
          title="Total Saldo Akun"
          value={summary ? formatIDR(summary.total_balance) : 'Rp0'}
          subtext={`${metrics.activeAccountCount} akun aktif terpantau`}
          icon={<Wallet className="w-5 h-5" />}
          loading={loading || !summary}
        />
        <MiniStatCard
          title="Pemasukan Bulan Ini"
          value={summary ? formatIDR(summary.monthly_income) : 'Rp0'}
          deltaPct={metrics.incomeDeltaPct}
          subtext="Arus masuk di luar transfer"
          valueTone="positive"
          icon={<ArrowDownRight className="w-5 h-5" />}
          loading={loading || !summary}
        />
        <MiniStatCard
          title="Pengeluaran Bulan Ini"
          value={summary ? formatIDR(summary.monthly_expense) : 'Rp0'}
          deltaPct={metrics.expenseDeltaPct}
          invertDeltaSentiment
          subtext="Konsumsi & tagihan rutin"
          valueTone="negative"
          icon={<ArrowUpRight className="w-5 h-5" />}
          loading={loading || !summary}
        />
        <MiniStatCard
          title="Sisa Uang Bulan Ini"
          value={summary ? formatIDR(summary.monthly_net) : 'Rp0'}
          deltaPct={metrics.netDeltaPct}
          subtext={
            summary && summary.monthly_income > 0
              ? `Rasio simpan ${metrics.savingsRatePct}%`
              : summary && summary.monthly_net >= 0
              ? 'Surplus arus kas bulanan'
              : 'Defisit arus kas bulanan'
          }
          valueTone={summary && summary.monthly_net < 0 ? 'negative' : 'positive'}
          icon={<Scale className="w-5 h-5" />}
          loading={loading || !summary}
        />
      </div>

      {/* Row 2: Purity UI Asymmetric Showcase Row (Total Kekayaan + Kas Usaha POS) */}
      <WealthShowcaseRow summary={summary} metrics={metrics} loading={loading} />

      {/* Row 3: Purity UI Asymmetric Charts Row (Dark BarChart + Wide AreaChart) */}
      <AnalyticsChartsRow cashFlow={cashFlow} summary={summary} metrics={metrics} />

      {/* Row 4: Purity UI Budget Progress Table + Expense Category Breakdown */}
      <BudgetAndCategoryRow budgets={summary?.budgets ?? []} categories={categories} />

      {/* Row 5: Purity UI OrdersOverview-Style Transaction Timeline + Bills & Savings */}
      <ActivityAndBillsRow summary={summary} onAddTransaction={() => setAddModalOpen(true)} />

      {/* Quiet Profile Completeness Strip */}
      {completeness.percentage < 100 && (
        <Card className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0 flex-1">
            <div className="w-9 h-9 rounded-[10px] bg-[#4FD1C5] text-[#134E4A] flex items-center justify-center shrink-0">
              <UserCheck className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                <span className="font-bold text-[#1F2733]">Lengkapi Data Diri & Profil Keluarga</span>
                <span className="text-slate-300" aria-hidden="true">
                  ·
                </span>
                <span className="font-mono tabular-nums font-bold text-teal-700">
                  {completeness.filled}/{completeness.total} terisi ({completeness.percentage}%)
                </span>
              </div>
              <p className="text-xs text-slate-500 truncate mt-0.5">
                Belum dilengkapi: {completeness.missingLabels.slice(0, 4).join(', ')}
                {completeness.missingLabels.length > 4
                  ? `, dan ${completeness.missingLabels.length - 4} lainnya`
                  : ''}
              </p>
            </div>
          </div>
          <Link
            to="/settings"
            className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-[10px] border border-slate-200 bg-white hover:bg-slate-50 text-[#1F2733] text-xs font-semibold transition-colors whitespace-nowrap shrink-0"
          >
            Lengkapi Profil
            <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </Card>
      )}

      <TransactionModal
        open={addModalOpen}
        onClose={() => setAddModalOpen(false)}
        onSuccess={triggerRefresh}
      />
    </div>
  );
}
