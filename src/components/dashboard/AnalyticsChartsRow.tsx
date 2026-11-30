import React from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { PiggyBank, ShieldAlert, TrendingUp, Wallet } from 'lucide-react';
import type { CashFlowPoint, DashboardSummary } from '../../types/finance';
import type { ComputedDashboardMetrics } from '../../utils/dashboardMetrics';
import { formatIDR, formatIDRCompact } from '../../utils/finance';
import { Card } from '../ui/Primitives';

interface AnalyticsChartsRowProps {
  cashFlow: CashFlowPoint[];
  summary: DashboardSummary | null;
  metrics: ComputedDashboardMetrics;
}

export function AnalyticsChartsRow({ cashFlow, summary, metrics }: AnalyticsChartsRowProps) {
  const emergencyPct = Math.min(100, summary?.emergency_fund?.progress_percentage ?? 0);
  const savingsPct = useMemoProgress(summary?.savings_goals ?? []);

  const portfolioCards = [
    {
      label: 'Tabungan',
      value: summary ? formatIDRCompact(summary.total_savings) : '—',
      pct: savingsPct,
      icon: <PiggyBank className="w-3.5 h-3.5" />,
    },
    {
      label: 'Dana Darurat',
      value: summary ? formatIDRCompact(summary.total_emergency_fund) : '—',
      pct: emergencyPct,
      icon: <ShieldAlert className="w-3.5 h-3.5" />,
    },
    {
      label: 'Investasi',
      value: summary ? formatIDRCompact(summary.total_investment_value) : '—',
      pct:
        summary && summary.total_net_worth > 0
          ? Math.min(100, Math.round((summary.total_investment_value / summary.total_net_worth) * 100))
          : 0,
      icon: <TrendingUp className="w-3.5 h-3.5" />,
    },
    {
      label: 'Aset Bersih',
      value: summary ? formatIDRCompact(summary.total_net_worth) : '—',
      pct: Math.min(100, metrics.householdSharePct),
      icon: <Wallet className="w-3.5 h-3.5" />,
    },
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1.25fr_1.75fr] gap-6 items-stretch">
      {/* Left 1.25fr: Purity ActiveUsers-inspired dark gradient BarChart + 4 sub-metrics */}
      <Card className="p-5 flex flex-col justify-between gap-5">
        <div className="rounded-[12px] bg-[linear-gradient(81.62deg,#313860_2.25%,#151928_79.87%)] p-4 h-[215px]">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={cashFlow} margin={{ top: 8, right: 6, left: -8, bottom: 0 }} barGap={5}>
              <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.10)" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 10, fill: '#CBD5E1' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => formatIDRCompact(Number(v))}
                tick={{ fontSize: 10, fill: '#CBD5E1' }}
                axisLine={false}
                tickLine={false}
                width={58}
              />
              <Tooltip
                formatter={(value) => formatIDR(Number(value ?? 0))}
                contentStyle={{
                  backgroundColor: '#151928',
                  borderColor: 'rgba(255,255,255,0.14)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: '#FFFFFF',
                }}
                labelStyle={{ color: '#CBD5E1', fontWeight: 600 }}
              />
              <Bar
                dataKey="income"
                name="Pemasukan"
                fill="#FFFFFF"
                radius={[4, 4, 0, 0]}
                barSize={10}
                isAnimationActive={false}
              />
              <Bar
                dataKey="expense"
                name="Pengeluaran"
                fill="#4FD1C5"
                radius={[4, 4, 0, 0]}
                barSize={10}
                isAnimationActive={false}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="space-y-4">
          <div>
            <h2 className="text-base font-bold text-[#1F2733]">Pemasukan vs Pengeluaran</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {summary && summary.monthly_income > 0 ? (
                <>
                  <span
                    className={`font-bold font-mono tabular-nums ${
                      metrics.savingsRatePct >= 0 ? 'text-emerald-700' : 'text-red-600'
                    }`}
                  >
                    {metrics.savingsRatePct >= 0 ? `+${metrics.savingsRatePct}%` : `${metrics.savingsRatePct}%`}
                  </span>{' '}
                  rasio simpan dari pemasukan bulan ini
                </>
              ) : (
                'Perbandingan arus kas riil 6 bulan terakhir'
              )}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-x-4 gap-y-3.5 pt-1">
            {portfolioCards.map((item) => (
              <div key={item.label} className="space-y-1.5 min-w-0">
                <div className="flex items-center gap-2">
                  <span className="w-6 h-6 rounded-[7px] bg-[#4FD1C5] text-[#134E4A] flex items-center justify-center shrink-0">
                    {item.icon}
                  </span>
                  <span className="text-xs font-semibold text-slate-600 truncate">{item.label}</span>
                </div>
                <p className="text-sm font-bold font-mono tabular-nums text-[#1F2733] truncate">
                  {item.value}
                </p>
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-[#4FD1C5] rounded-full"
                    style={{ width: `${Math.max(6, Math.min(100, item.pct))}%` }}
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* Right 1.75fr: Purity SalesOverview-inspired wide gradient AreaChart */}
      <Card className="p-6 flex flex-col justify-between">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 mb-5">
          <div>
            <h2 className="text-base font-bold text-[#1F2733]">Tren Arus Kas Bersih (6 Bulan)</h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {summary ? (
                <>
                  <span
                    className={`font-bold font-mono tabular-nums ${
                      summary.monthly_net >= 0 ? 'text-teal-700' : 'text-red-600'
                    }`}
                  >
                    {summary.monthly_net >= 0 ? '+' : ''}
                    {formatIDRCompact(summary.monthly_net)}
                  </span>{' '}
                  surplus bersih pada periode berjalan
                </>
              ) : (
                'Pergerakan pemasukan dan arus kas bersih bulanan'
              )}
            </p>
          </div>

          <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#4FD1C5]" aria-hidden="true" />
              Pemasukan
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2.5 h-2.5 rounded-sm bg-[#2D3748]" aria-hidden="true" />
              Arus Kas Bersih
            </span>
          </div>
        </div>

        <div className="h-[290px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={cashFlow} margin={{ top: 10, right: 12, left: 0, bottom: 0 }}>
              <defs>
                <linearGradient id="purityTealArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#4FD1C5" stopOpacity={0.42} />
                  <stop offset="95%" stopColor="#4FD1C5" stopOpacity={0.02} />
                </linearGradient>
                <linearGradient id="purityNavyArea" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#2D3748" stopOpacity={0.22} />
                  <stop offset="95%" stopColor="#2D3748" stopOpacity={0.01} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="5 5" stroke="#E2E8F0" vertical={false} />
              <XAxis
                dataKey="label"
                tick={{ fontSize: 11, fill: '#94A3B8' }}
                axisLine={false}
                tickLine={false}
              />
              <YAxis
                tickFormatter={(v) => formatIDRCompact(Number(v))}
                tick={{ fontSize: 11, fill: '#94A3B8' }}
                axisLine={false}
                tickLine={false}
                width={66}
              />
              <Tooltip
                formatter={(value) => formatIDR(Number(value ?? 0))}
                contentStyle={{
                  backgroundColor: '#151928',
                  borderColor: 'rgba(255,255,255,0.12)',
                  borderRadius: '10px',
                  fontSize: '12px',
                  color: '#FFFFFF',
                }}
                labelStyle={{ color: '#CBD5E1', fontWeight: 600 }}
              />
              <Area
                type="monotone"
                dataKey="income"
                name="Pemasukan"
                stroke="#319795"
                strokeWidth={2.5}
                fill="url(#purityTealArea)"
                isAnimationActive={false}
              />
              <Area
                type="monotone"
                dataKey="net"
                name="Arus Kas Bersih"
                stroke="#2D3748"
                strokeWidth={2.5}
                dot={{ r: 3, fill: '#2D3748', strokeWidth: 2, stroke: '#FFFFFF' }}
                activeDot={{ r: 5, fill: '#319795', strokeWidth: 2, stroke: '#FFFFFF' }}
                fill="url(#purityNavyArea)"
                isAnimationActive={false}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </Card>
    </div>
  );
}

function useMemoProgress(goals: DashboardSummary['savings_goals']): number {
  if (!goals.length) return 0;
  const totalTarget = goals.reduce((acc, g) => acc + Number(g.target_amount || 0), 0);
  const totalCurrent = goals.reduce((acc, g) => acc + Number(g.current_amount || 0), 0);
  if (totalTarget <= 0) return 0;
  return Math.round((totalCurrent / totalTarget) * 100);
}
