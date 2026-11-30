import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Clock, ShieldCheck, Store } from 'lucide-react';
import type { DashboardSummary } from '../../types/finance';
import type { ComputedDashboardMetrics } from '../../utils/dashboardMetrics';
import { formatIDR, formatIDRCompact } from '../../utils/finance';
import { Card } from '../ui/Primitives';

interface WealthShowcaseRowProps {
  summary: DashboardSummary | null;
  metrics: ComputedDashboardMetrics;
  loading: boolean;
}

export function WealthShowcaseRow({ summary, metrics, loading }: WealthShowcaseRowProps) {
  const pendingQrisCount = summary?.business_summary?.pending_qris_count ?? 0;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-[1.75fr_1.25fr] gap-6 items-stretch">
      {/* Left 1.75fr: Purity BuiltByDevelopers-inspired split wealth showcase */}
      <Card className="p-5 sm:p-6 flex flex-col lg:flex-row items-stretch justify-between gap-6">
        <div className="flex flex-col justify-between min-w-0 flex-1">
          <div className="space-y-1.5">
            <p className="text-xs font-semibold text-slate-500">Kekayaan Gabungan Keluarga & Usaha</p>
            <h2 className="text-2xl sm:text-3xl font-bold font-mono tabular-nums tracking-tight text-[#1F2733]">
              {loading || !summary ? '—' : formatIDR(metrics.totalWealth)}
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 leading-relaxed max-w-md pt-1">
              Akumulasi aset bersih rumah tangga dan kas usaha terpisah. Transaksi kasir POS usaha tetap terisolasi dari arus kas harian keluarga.
            </p>
          </div>

          <div className="pt-5 mt-5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div className="text-xs text-slate-500 font-mono tabular-nums">
              <span>Rumah Tangga {metrics.householdSharePct}%</span>
              <span aria-hidden="true" className="mx-1.5 text-slate-300">·</span>
              <span>Usaha {metrics.businessSharePct}%</span>
            </div>
            <Link
              to="/reports"
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#1F2733] hover:text-teal-700 transition-colors whitespace-nowrap shrink-0 group"
            >
              <span>Lihat Laporan Keuangan</span>
              <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
            </Link>
          </div>
        </div>

        {/* Right visual teal showcase panel (solid fill, no double card border) */}
        <div className="lg:w-[44%] rounded-[12px] bg-gradient-to-br from-[#0F766E] via-[#0D9488] to-[#115E59] text-white p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="text-xs font-medium text-teal-100">Aset Bersih Rumah Tangga</p>
              <p className="text-xl font-bold font-mono tabular-nums text-white mt-1">
                {loading || !summary ? '—' : formatIDR(summary.total_net_worth)}
              </p>
            </div>
            <div className="w-9 h-9 rounded-[10px] bg-white/15 flex items-center justify-center shrink-0">
              <ShieldCheck className="w-4 h-4 text-white" />
            </div>
          </div>

          <div className="space-y-1.5 text-xs text-teal-50/90 pt-3 border-t border-white/15">
            <div className="flex items-center justify-between gap-2">
              <span>Saldo Akun</span>
              <span className="font-mono tabular-nums font-semibold text-white">
                {loading || !summary ? '—' : formatIDRCompact(summary.total_balance)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Tabungan & Darurat</span>
              <span className="font-mono tabular-nums font-semibold text-white">
                {loading || !summary
                  ? '—'
                  : formatIDRCompact(summary.total_savings + summary.total_emergency_fund)}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Portofolio Investasi</span>
              <span className="font-mono tabular-nums font-semibold text-white">
                {loading || !summary ? '—' : formatIDRCompact(summary.total_investment_value)}
              </span>
            </div>
          </div>
        </div>
      </Card>

      {/* Right 1.25fr: Purity WorkWithTheRockets-inspired dark navy gradient card */}
      <div className="rounded-[15px] bg-[linear-gradient(125deg,#313860_0%,#151928_100%)] text-white p-6 flex flex-col justify-between shadow-[0_3.5px_5.5px_rgba(0,0,0,0.04)]">
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2 text-xs font-semibold text-[#4FD1C5]">
              <Store className="w-4 h-4" />
              <span>Kas Usaha Terpisah</span>
            </span>
            {summary && metrics.totalWealth > 0 && (
              <span className="text-xs font-mono tabular-nums text-slate-300">
                {metrics.businessSharePct}% porsi
              </span>
            )}
          </div>

          <p className="text-2xl sm:text-3xl font-bold font-mono tabular-nums text-white pt-1">
            {loading || !summary ? '—' : formatIDR(summary.total_business_balance ?? 0)}
          </p>

          <p className="text-xs text-slate-300 leading-relaxed">
            {summary?.business_summary?.count ?? 0} unit usaha aktif
            <span aria-hidden="true"> · </span>
            Omzet bulan ini{' '}
            <span className="font-mono tabular-nums font-semibold text-white">
              {summary ? formatIDRCompact(summary.business_summary?.monthly_revenue ?? 0) : 'Rp0'}
            </span>
          </p>

          {pendingQrisCount > 0 && (
            <p className="text-xs text-amber-300 inline-flex items-center gap-1.5 pt-1">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>{pendingQrisCount} transaksi QRIS menunggu konfirmasi</span>
            </p>
          )}
        </div>

        <div className="pt-5 mt-5 border-t border-white/10 flex items-center justify-between gap-3">
          <span className="text-xs text-slate-300 font-mono tabular-nums">
            Laba bln ini:{' '}
            <strong className="text-white">
              {summary ? formatIDRCompact(summary.business_summary?.monthly_profit ?? 0) : 'Rp0'}
            </strong>
          </span>
          <Link
            to="/businesses"
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#4FD1C5] hover:text-teal-200 transition-colors whitespace-nowrap shrink-0 group"
          >
            <span>Buka Kasir POS</span>
            <ArrowRight className="w-3.5 h-3.5 transition-transform duration-150 group-hover:translate-x-0.5" />
          </Link>
        </div>
      </div>
    </div>
  );
}
