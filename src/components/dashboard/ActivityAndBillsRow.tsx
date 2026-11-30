import React from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
} from 'lucide-react';
import type { DashboardSummary } from '../../types/finance';
import { formatDateID, formatIDR, getSpaceLabel } from '../../utils/finance';
import { Card, EmptyState } from '../ui/Primitives';

interface ActivityAndBillsRowProps {
  summary: DashboardSummary | null;
  onAddTransaction: () => void;
}

export function ActivityAndBillsRow({ summary, onAddTransaction }: ActivityAndBillsRowProps) {
  const recentTx = summary?.recent_transactions ?? [];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1.4fr] gap-6 items-stretch">
      {/* Left: Purity OrdersOverview-inspired vertical timeline of recent transactions */}
      <Card className="p-6">
        <div className="flex items-center justify-between gap-2 mb-5">
          <div>
            <h2 className="text-base font-bold text-[#1F2733]">Transaksi Terbaru</h2>
            <p className="text-xs text-slate-500 mt-1">
              <span className="font-semibold text-teal-700">{recentTx.length} aktivitas</span> terbaru pada periode terpilih
            </p>
          </div>
          <Link
            to="/transactions"
            className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            Lihat Semua <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {recentTx.length === 0 ? (
          <EmptyState
            icon={<ArrowLeftRight className="w-5 h-5" />}
            title="Belum ada transaksi di periode ini"
            description="Catat pemasukan, pengeluaran, atau transfer antar-akun pertama Anda untuk melihat riwayat."
            actionLabel="Catat Transaksi Pertama"
            onAction={onAddTransaction}
          />
        ) : (
          <div className="space-y-0">
            {recentTx.map((tx, idx) => {
              const isIncome = tx.type === 'income';
              const isTransfer = tx.type === 'transfer';
              const isLast = idx === recentTx.length - 1;

              return (
                <div key={tx.id} className="relative flex items-start justify-between gap-4 pb-4 last:pb-0">
                  {!isLast && (
                    <span
                      aria-hidden="true"
                      className="absolute left-[15px] top-8 bottom-0 w-px bg-slate-200"
                    />
                  )}
                  <div className="flex items-start gap-3.5 min-w-0">
                    <div
                      className={`relative z-10 w-8 h-8 rounded-[10px] flex items-center justify-center shrink-0 ${
                        isIncome
                          ? 'bg-[#4FD1C5] text-[#134E4A]'
                          : isTransfer
                          ? 'bg-slate-200 text-slate-700'
                          : 'bg-red-50 text-red-600'
                      }`}
                    >
                      {isIncome ? (
                        <ArrowDownRight className="w-4 h-4" />
                      ) : isTransfer ? (
                        <ArrowLeftRight className="w-4 h-4" />
                      ) : (
                        <ArrowUpRight className="w-4 h-4" />
                      )}
                    </div>
                    <div className="min-w-0 pt-0.5">
                      <p className="text-sm font-semibold text-[#1F2733] truncate">
                        {tx.notes || tx.category_name || 'Transfer Antar-Akun'}
                      </p>
                      <p className="text-xs text-slate-500 truncate mt-0.5">
                        {formatDateID(tx.transaction_date)} · {tx.account_name}
                        {tx.to_account_name ? ` → ${tx.to_account_name}` : ''} · {getSpaceLabel(tx.space)}
                      </p>
                    </div>
                  </div>
                  <span
                    className={`text-sm font-bold font-mono tabular-nums shrink-0 pt-0.5 ${
                      isIncome ? 'text-teal-700' : isTransfer ? 'text-slate-700' : 'text-red-600'
                    }`}
                  >
                    {isIncome ? '+' : isTransfer ? '' : '-'}
                    {formatIDR(tx.amount)}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Right: Unified Upcoming Bills & Savings/Emergency Progress (hairline-separated, zero nested cards) */}
      <Card className="p-6 divide-y divide-slate-100 flex flex-col justify-between">
        <div className="pb-5">
          <div className="flex items-center justify-between mb-3">
            <h2 className="text-base font-bold text-[#1F2733]">Tagihan Mendatang</h2>
            <Link
              to="/bills"
              className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0"
            >
              Kelola
            </Link>
          </div>

          {!summary || summary.upcoming_bills.length === 0 ? (
            <p className="text-xs text-slate-500 py-3">Semua tagihan bulan ini telah lunas.</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {summary.upcoming_bills.map((bill) => (
                <div key={bill.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-[#1F2733] truncate">{bill.name}</p>
                    <p className="text-[11px] text-slate-500 flex items-center gap-1 mt-0.5">
                      <span>Jatuh tempo {formatDateID(bill.due_date)}</span>
                      <span aria-hidden="true">·</span>
                      {bill.status === 'overdue' ? (
                        <span className="text-red-600 font-semibold inline-flex items-center gap-1">
                          <AlertTriangle className="w-3 h-3" />
                          <span>Terlambat</span>
                        </span>
                      ) : (
                        <span>Belum dibayar</span>
                      )}
                    </p>
                  </div>
                  <span className="text-xs font-bold font-mono tabular-nums text-[#1F2733] shrink-0">
                    {formatIDR(bill.amount)}
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="pt-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#1F2733]">Tabungan & Dana Darurat</h2>
            <Link
              to="/savings"
              className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline whitespace-nowrap shrink-0"
            >
              Detail
            </Link>
          </div>

          {summary?.emergency_fund && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs gap-2">
                <span className="font-semibold text-[#1F2733] truncate">
                  {summary.emergency_fund.name}
                </span>
                <span className="font-mono tabular-nums text-teal-700 font-bold shrink-0">
                  {summary.emergency_fund.progress_percentage}%
                </span>
              </div>
              <div className="h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#4FD1C5] rounded-full"
                  style={{ width: `${Math.min(100, summary.emergency_fund.progress_percentage)}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                Terkumpul {formatIDR(summary.emergency_fund.current_amount)} dari{' '}
                {formatIDR(summary.emergency_fund.target_amount)}
              </p>
            </div>
          )}

          <div className="space-y-3">
            {summary?.savings_goals.slice(0, 3).map((goal) => (
              <div key={goal.id} className="space-y-1">
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="font-medium text-slate-700 truncate">{goal.name}</span>
                  <span className="font-mono tabular-nums text-slate-600 font-semibold shrink-0">
                    {goal.progress_percentage}%
                  </span>
                </div>
                <div className="h-1.5 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#2D3748] rounded-full"
                    style={{ width: `${Math.min(100, goal.progress_percentage)}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>
    </div>
  );
}
