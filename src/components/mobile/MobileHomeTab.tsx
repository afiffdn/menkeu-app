import React from 'react';
import { motion } from 'motion/react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronRight,
  CreditCard,
  PiggyBank,
  Plus,
  TrendingUp,
  Wallet,
} from 'lucide-react';
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from 'recharts';
import type { Bill, SpaceType, TransactionType } from '../../types/finance';
import { formatDateID, formatIDR } from '../../utils/finance';
import { toSafeNumber, type MobileDataSnapshot } from '../../utils/offlineQueue';
import { ParallaxWealthHero } from './ParallaxWealthHero';
import type { MotionValue } from 'motion/react';

export type MobileTabKey = 'home' | 'transactions' | 'assets' | 'planning' | 'family';

interface MobileHomeTabProps {
  scrollY: MotionValue<number>;
  snapshot: MobileDataSnapshot;
  month: number;
  year: number;
  space: SpaceType | 'all';
  onChangeSpace: (s: SpaceType | 'all') => void;
  hideBalances: boolean;
  onToggleHide: () => void;
  isOnline: boolean;
  pendingCount: number;
  syncing: boolean;
  onSync: () => void;
  userName?: string;
  familyName?: string | null;
  onOpenQuickTx: (type: TransactionType) => void;
  onNavigateTab: (tab: MobileTabKey, subSection?: string) => void;
  onPayBill: (bill: Bill) => void;
}

export function MobileHomeTab({
  scrollY,
  snapshot,
  month,
  year,
  space,
  onChangeSpace,
  hideBalances,
  onToggleHide,
  isOnline,
  pendingCount,
  syncing,
  onSync,
  userName,
  familyName,
  onOpenQuickTx,
  onNavigateTab,
  onPayBill,
}: MobileHomeTabProps) {
  const { summary, cashFlow = [], budgets = [], bills = [], transactions = [] } = snapshot;
  const recentTx = Array.isArray(transactions) ? transactions.slice(0, 5) : [];
  const activeBills = Array.isArray(bills) ? bills.filter((b) => b.status !== 'paid').slice(0, 3) : [];
  const topBudgets = Array.isArray(budgets) ? budgets.slice(0, 3) : [];
  const maskText = (val: unknown) => (hideBalances ? 'Rp •••••••' : formatIDR(toSafeNumber(val)));

  const quickActions = [
    {
      label: 'Keluar',
      icon: ArrowUpRight,
      accent: 'bg-rose-50 text-rose-700',
      onClick: () => onOpenQuickTx('expense'),
    },
    {
      label: 'Masuk',
      icon: ArrowDownLeft,
      accent: 'bg-emerald-50 text-emerald-700',
      onClick: () => onOpenQuickTx('income'),
    },
    {
      label: 'Transfer',
      icon: ArrowLeftRight,
      accent: 'bg-sky-50 text-sky-700',
      onClick: () => onOpenQuickTx('transfer'),
    },
    {
      label: 'Investasi',
      icon: TrendingUp,
      accent: 'bg-teal-50 text-teal-700',
      onClick: () => onNavigateTab('assets', 'investments'),
    },
    {
      label: 'Tabungan',
      icon: PiggyBank,
      accent: 'bg-amber-50 text-amber-700',
      onClick: () => onNavigateTab('planning', 'savings'),
    },
  ];

  return (
    <div className="space-y-5">
      <ParallaxWealthHero
        scrollY={scrollY}
        summary={summary}
        month={month}
        year={year}
        space={space}
        onChangeSpace={onChangeSpace}
        hideBalances={hideBalances}
        onToggleHide={onToggleHide}
        isOnline={isOnline}
        pendingCount={pendingCount}
        syncing={syncing}
        onSync={onSync}
        userName={userName}
        familyName={familyName}
      />

      {/* Horizontal Quick Actions */}
      <section aria-label="Aksi cepat">
        <div className="grid grid-cols-5 gap-2 sm:gap-3">
          {quickActions.map((act, idx) => {
            const Icon = act.icon;
            return (
              <motion.button
                key={act.label}
                type="button"
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.22, delay: idx * 0.03 }}
                whileTap={{ scale: 0.94 }}
                onClick={act.onClick}
                className="flex flex-col items-center justify-center gap-1.5 min-h-[76px] p-2 rounded-2xl bg-white border border-slate-200/80 shadow-[0_2px_8px_rgba(15,23,42,0.03)] hover:border-teal-300 transition-colors cursor-pointer"
              >
                <span className={`w-10 h-10 rounded-xl flex items-center justify-center ${act.accent}`}>
                  <Icon className="w-4 h-4" />
                </span>
                <span className="text-[11px] font-semibold text-slate-700 text-center leading-tight line-clamp-1">
                  {act.label}
                </span>
              </motion.button>
            );
          })}
        </div>
      </section>

      {/* Responsive 2-column grid on tablet/desktop */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        <div className="lg:col-span-7 space-y-5">
          {/* Cash Flow Chart */}
          <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-sm font-bold text-slate-900">Arus Kas 6 Bulan</h2>
                <p className="text-xs text-slate-500">Perbandingan pemasukan dan pengeluaran keluarga</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigateTab('transactions')}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-teal-700 hover:bg-teal-50 inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
              >
                <span>Mutasi</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {cashFlow.length > 0 ? (
              <div className="h-44 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={cashFlow} margin={{ top: 6, right: 6, left: 6, bottom: 0 }}>
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#64748B' }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(val: unknown) => formatIDR(Number(val) || 0)}
                      contentStyle={{
                        borderRadius: '12px',
                        border: '1px solid #E2E8F0',
                        fontSize: '12px',
                      }}
                    />
                    <Bar dataKey="income" name="Masuk" fill="#0D9488" radius={[6, 6, 0, 0]} />
                    <Bar dataKey="expense" name="Keluar" fill="#F43F5E" radius={[6, 6, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            ) : (
              <p className="py-8 text-center text-xs text-slate-400">Belum ada data arus kas tersimpan.</p>
            )}
          </section>

          {/* Recent Transactions */}
          <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="text-sm font-bold text-slate-900">Transaksi Terbaru</h2>
              <button
                type="button"
                onClick={() => onNavigateTab('transactions')}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-teal-700 hover:bg-teal-50 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Lihat Semua</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {recentTx.length === 0 ? (
              <div className="py-8 text-center space-y-2">
                <p className="text-xs text-slate-500">Belum ada transaksi di periode ini.</p>
                <button
                  type="button"
                  onClick={() => onOpenQuickTx('expense')}
                  className="min-h-[40px] px-4 rounded-xl bg-teal-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Catat Transaksi Pertama
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {recentTx.map((tx) => {
                  const isOfflineQueued = tx.reference_code.startsWith('OFFLINE-');
                  const isIncome = tx.type === 'income';
                  const isTransfer = tx.type === 'transfer';
                  return (
                    <div key={tx.id} className="py-3 flex items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isIncome
                              ? 'bg-emerald-50 text-emerald-700'
                              : isTransfer
                              ? 'bg-sky-50 text-sky-700'
                              : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {isIncome ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : isTransfer ? (
                            <ArrowLeftRight className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs sm:text-sm font-semibold text-slate-900 truncate">
                            {tx.category_name || (isTransfer ? 'Transfer' : 'Transaksi')}
                          </p>
                          <p className="text-[11px] text-slate-500 truncate">
                            {formatDateID(tx.transaction_date)} · {tx.account_name}
                            {tx.notes ? ` · ${tx.notes}` : ''}
                            {isOfflineQueued ? ' · Menunggu sinkron' : ''}
                          </p>
                        </div>
                      </div>
                      <span
                        className={`text-xs sm:text-sm font-bold font-mono tabular-nums shrink-0 ${
                          isIncome ? 'text-emerald-700' : isTransfer ? 'text-slate-700' : 'text-rose-600'
                        }`}
                      >
                        {isIncome ? '+' : isTransfer ? '' : '-'}
                        {maskText(tx.amount)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Asset Snapshot, Budgets, Bills */}
        <div className="lg:col-span-5 space-y-5">
          {/* Asset Composition Summary */}
          <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-bold text-slate-900">Distribusi Aset</h2>
              <button
                type="button"
                onClick={() => onNavigateTab('assets')}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-teal-700 hover:bg-teal-50 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Detail Aset</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => onNavigateTab('assets', 'accounts')}
                className="text-left p-3 rounded-xl bg-slate-50 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Wallet className="w-3.5 h-3.5 text-teal-700" />
                  <span>Rekening & Dompet</span>
                </div>
                <p className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 truncate">
                  {maskText(summary?.total_balance ?? 0)}
                </p>
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('assets', 'investments')}
                className="text-left p-3 rounded-xl bg-slate-50 hover:bg-slate-100 transition-colors cursor-pointer"
              >
                <div className="flex items-center gap-1.5 text-[11px] text-slate-500">
                  <TrendingUp className="w-3.5 h-3.5 text-teal-700" />
                  <span>Portofolio Investasi</span>
                </div>
                <p className="mt-1 text-sm font-bold font-mono tabular-nums text-slate-900 truncate">
                  {maskText(summary?.total_investment_value ?? 0)}
                </p>
              </button>
            </div>
          </section>

          {/* Upcoming Bills */}
          <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
            <div className="flex items-center justify-between gap-2 mb-2">
              <h2 className="text-sm font-bold text-slate-900">Tagihan Mendekati Jatuh Tempo</h2>
              <button
                type="button"
                onClick={() => onNavigateTab('planning', 'bills')}
                className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-teal-700 hover:bg-teal-50 inline-flex items-center gap-1 cursor-pointer"
              >
                <span>Semua</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
            {activeBills.length === 0 ? (
              <p className="py-4 text-xs text-slate-500">Semua tagihan siklus ini sudah lunas.</p>
            ) : (
              <div className="divide-y divide-slate-100">
                {activeBills.map((bill) => (
                  <div key={bill.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="w-9 h-9 rounded-xl bg-amber-50 text-amber-700 flex items-center justify-center shrink-0">
                        <CreditCard className="w-4 h-4" />
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">{bill.name}</p>
                        <p className="text-[11px] text-slate-500 truncate">
                          Jatuh tempo {formatDateID(bill.due_date)} · {maskText(bill.amount)}
                        </p>
                      </div>
                    </div>
                    <motion.button
                      whileTap={{ scale: 0.95 }}
                      type="button"
                      onClick={() => onPayBill(bill)}
                      className="min-h-[38px] px-3 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer shrink-0"
                    >
                      Bayar
                    </motion.button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Top Budgets */}
          {topBudgets.length > 0 && (
            <section className="bg-white rounded-2xl border border-slate-200/80 p-4 sm:p-5 shadow-[0_2px_10px_rgba(15,23,42,0.03)] space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-sm font-bold text-slate-900">Pemantauan Anggaran</h2>
                <button
                  type="button"
                  onClick={() => onNavigateTab('planning', 'budgets')}
                  className="min-h-[36px] px-2.5 rounded-lg text-xs font-semibold text-teal-700 hover:bg-teal-50 inline-flex items-center gap-1 cursor-pointer"
                >
                  <span>Kelola</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="space-y-3">
                {topBudgets.map((b) => (
                  <div key={b.id} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-semibold text-slate-800 truncate">{b.category_name}</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {maskText(b.spent_amount)} / {maskText(b.amount_limit)}
                      </span>
                    </div>
                    <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${
                          b.status === 'exceeded'
                            ? 'bg-rose-600'
                            : b.status === 'warning'
                            ? 'bg-amber-500'
                            : 'bg-teal-600'
                        }`}
                        style={{ width: `${Math.max(0, Math.min(100, toSafeNumber(b.usage_percentage)))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
