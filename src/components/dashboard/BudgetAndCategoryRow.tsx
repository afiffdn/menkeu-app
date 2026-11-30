import React from 'react';
import { Link } from 'react-router-dom';
import { AlertCircle, AlertTriangle, ArrowRight, CheckCircle2, Wallet } from 'lucide-react';
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import type { Budget, ExpenseCategoryPoint } from '../../types/finance';
import { formatIDR, formatIDRCompact, getSpaceLabel } from '../../utils/finance';
import { Card, EmptyState } from '../ui/Primitives';

interface BudgetAndCategoryRowProps {
  budgets: Budget[];
  categories: ExpenseCategoryPoint[];
}

export function BudgetAndCategoryRow({ budgets, categories }: BudgetAndCategoryRowProps) {
  const totalCategoryExpense = categories.reduce((sum, item) => sum + Number(item.total || 0), 0);
  const safeCount = budgets.filter((b) => b.status === 'safe').length;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1.6fr_1.4fr] gap-6 items-stretch">
      {/* Left: Purity Projects-inspired clean budget progress table */}
      <Card className="p-6 flex flex-col">
        <div className="flex items-start justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-bold text-[#1F2733]">Ringkasan Anggaran</h2>
            <p className="text-xs text-slate-500 mt-1 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
              <span>
                <strong className="text-slate-700 font-semibold">{safeCount} aman</strong> dari {budgets.length} pos anggaran bulan ini
              </span>
            </p>
          </div>
          <Link
            to="/budgets"
            className="text-xs font-semibold text-teal-700 hover:text-teal-800 hover:underline inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            Kelola <ArrowRight className="w-3.5 h-3.5" />
          </Link>
        </div>

        {budgets.length === 0 ? (
          <EmptyState
            icon={<Wallet className="w-5 h-5" />}
            title="Belum ada anggaran"
            description="Atur batas pengeluaran bulanan agar kondisi kas keluarga tetap terkendali."
          />
        ) : (
          <div className="overflow-x-auto -mx-2 px-2">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-100 text-[11px] font-semibold text-slate-400">
                  <th className="pb-3 pr-3">Kategori</th>
                  <th className="pb-3 px-2">Ruang</th>
                  <th className="pb-3 px-2 text-right">Realisasi</th>
                  <th className="pb-3 pl-3 w-36">Progres</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {budgets.slice(0, 6).map((b) => {
                  const barWidth = Math.min(100, b.usage_percentage);
                  const barColor =
                    b.status === 'exceeded'
                      ? 'bg-red-600'
                      : b.status === 'warning'
                      ? 'bg-amber-500'
                      : 'bg-[#4FD1C5]';
                  const statusTone =
                    b.status === 'exceeded'
                      ? 'text-red-600'
                      : b.status === 'warning'
                      ? 'text-amber-700'
                      : 'text-teal-700';

                  return (
                    <tr key={b.id} className="hover:bg-slate-50/70 transition-colors">
                      <td className="py-3.5 pr-3 font-semibold text-[#1F2733]">
                        <div className="flex items-center gap-1.5 min-w-0">
                          {b.status === 'exceeded' ? (
                            <AlertCircle className="w-3.5 h-3.5 text-red-600 shrink-0" />
                          ) : b.status === 'warning' ? (
                            <AlertTriangle className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                          ) : (
                            <CheckCircle2 className="w-3.5 h-3.5 text-teal-600 shrink-0" />
                          )}
                          <span className="truncate">{b.category_name}</span>
                        </div>
                      </td>
                      <td className="py-3.5 px-2 text-slate-500 whitespace-nowrap">
                        {getSpaceLabel(b.space)}
                      </td>
                      <td className="py-3.5 px-2 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                        <span className="font-semibold text-[#1F2733]">{formatIDRCompact(b.spent_amount)}</span>
                        <span className="text-slate-400"> / {formatIDRCompact(b.amount_limit)}</span>
                      </td>
                      <td className="py-3.5 pl-3">
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-mono tabular-nums">
                            <span className={`font-bold ${statusTone}`}>{b.usage_percentage}%</span>
                            <span className="text-slate-400">
                              {b.status === 'exceeded' ? 'Melebihi' : b.status === 'warning' ? 'Waspada' : 'Aman'}
                            </span>
                          </div>
                          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barColor}`}
                              style={{ width: `${barWidth}%` }}
                            />
                          </div>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Right: Category Breakdown Donut & Clean Tabular List */}
      <Card className="p-6 flex flex-col">
        <div className="flex items-start justify-between gap-2 mb-4">
          <div>
            <h2 className="text-base font-bold text-[#1F2733]">Pengeluaran per Kategori</h2>
            <p className="text-xs text-slate-500 mt-1">Distribusi pengeluaran konsumtif bulan berjalan</p>
          </div>
          {categories.length > 0 && (
            <span className="text-xs font-bold font-mono tabular-nums text-[#1F2733] shrink-0">
              {formatIDRCompact(totalCategoryExpense)}
            </span>
          )}
        </div>

        {categories.length === 0 ? (
          <EmptyState
            icon={<Wallet className="w-5 h-5" />}
            title="Belum ada pengeluaran"
            description="Pengeluaran berdasarkan kategori akan muncul di sini setelah transaksi dicatat."
          />
        ) : (
          <div className="space-y-4 flex-1 flex flex-col justify-between">
            <div className="h-44 relative">
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={categories}
                    dataKey="total"
                    nameKey="category_name"
                    innerRadius={50}
                    outerRadius={74}
                    paddingAngle={2}
                    isAnimationActive={false}
                  >
                    {categories.map((entry) => (
                      <Cell key={entry.category_id} fill={entry.color} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(v) => formatIDR(Number(v ?? 0))} />
                </PieChart>
              </ResponsiveContainer>
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
                <span className="text-[11px] text-slate-500">Total Keluar</span>
                <span className="text-xs font-bold font-mono tabular-nums text-[#1F2733] mt-0.5">
                  {formatIDRCompact(totalCategoryExpense)}
                </span>
              </div>
            </div>

            <div className="divide-y divide-slate-100">
              {categories.slice(0, 5).map((cat) => (
                <div key={cat.category_id} className="py-2.5 flex items-center justify-between text-xs gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="w-2.5 h-2.5 rounded-sm shrink-0"
                      style={{ backgroundColor: cat.color }}
                    />
                    <span className="text-slate-700 font-medium truncate">{cat.category_name}</span>
                  </div>
                  <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                    <span className="text-slate-500 w-11 text-right">{cat.percentage}%</span>
                    <span className="font-semibold text-[#1F2733] w-28 text-right">
                      {formatIDR(cat.total)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </Card>
    </div>
  );
}
