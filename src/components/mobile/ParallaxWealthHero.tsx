import React from 'react';
import { motion, useSpring, useTransform, type MotionValue } from 'motion/react';
import { ArrowDownLeft, ArrowUpRight, Eye, EyeOff, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import type { DashboardSummary, SpaceType } from '../../types/finance';
import { formatIDR, getMonthNameID } from '../../utils/finance';

interface ParallaxWealthHeroProps {
  scrollY: MotionValue<number>;
  summary: DashboardSummary | null;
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
}

const SPACES: Array<{ value: SpaceType | 'all'; label: string }> = [
  { value: 'all', label: 'Semua' },
  { value: 'keluarga', label: 'Keluarga' },
  { value: 'pribadi', label: 'Pribadi' },
  { value: 'anak', label: 'Anak' },
];

export function ParallaxWealthHero({
  scrollY,
  summary,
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
}: ParallaxWealthHeroProps) {
  const smoothScroll = useSpring(scrollY, { stiffness: 180, damping: 28, mass: 0.4 });
  const bgLayerY = useTransform(smoothScroll, [0, 260], [0, 44]);
  const bgLayerOpacity = useTransform(smoothScroll, [0, 220], [1, 0.28]);
  const cardLayerY = useTransform(smoothScroll, [0, 260], [0, -14]);
  const cardLayerScale = useTransform(smoothScroll, [0, 260], [1, 0.965]);

  const netWorth = summary?.total_net_worth ?? 0;
  const cashBalance = summary?.total_balance ?? 0;
  const income = summary?.monthly_income ?? 0;
  const expense = summary?.monthly_expense ?? 0;
  const maskText = (val: number) => (hideBalances ? 'Rp •••••••' : formatIDR(val));

  return (
    <section className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-[#0F172A] via-[#134E4A] to-[#0D9488] text-white p-5 sm:p-7 shadow-[0_14px_34px_rgba(15,23,42,0.16)]">
      {/* Parallax Layer 1: Architectural geometric arcs moving slower than scroll */}
      <motion.div
        aria-hidden="true"
        style={{ y: bgLayerY, opacity: bgLayerOpacity }}
        className="pointer-events-none absolute inset-0 overflow-hidden"
      >
        <svg
          className="absolute -right-12 -top-12 w-72 h-72 text-teal-300/15"
          viewBox="0 0 240 240"
          fill="none"
        >
          <circle cx="120" cy="120" r="108" stroke="currentColor" strokeWidth="1.5" />
          <circle cx="120" cy="120" r="78" stroke="currentColor" strokeWidth="1.5" strokeDasharray="6 6" />
          <circle cx="120" cy="120" r="46" fill="currentColor" fillOpacity="0.18" />
        </svg>
        <svg
          className="absolute -left-16 -bottom-16 w-64 h-64 text-white/10"
          viewBox="0 0 240 240"
          fill="none"
        >
          <circle cx="120" cy="120" r="96" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </motion.div>

      {/* Parallax Layer 2: Foreground Wealth Content */}
      <motion.div style={{ y: cardLayerY, scale: cardLayerScale }} className="relative z-10 space-y-5">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-teal-100/90 font-medium truncate">
              {userName || 'Keluarga'}
              {familyName ? ` · ${familyName}` : ''}
            </p>
            <h1 className="text-lg sm:text-2xl font-display font-bold tracking-tight mt-0.5 text-white">
              Ringkasan Kekayaan
            </h1>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <motion.button
              whileTap={{ scale: 0.92 }}
              type="button"
              onClick={onToggleHide}
              aria-label={hideBalances ? 'Tampilkan nominal saldo' : 'Sembunyikan nominal saldo'}
              className="min-h-[44px] min-w-[44px] rounded-xl bg-white/12 hover:bg-white/20 text-white inline-flex items-center justify-center transition-colors cursor-pointer"
            >
              {hideBalances ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
            </motion.button>
            <motion.button
              whileTap={{ scale: 0.92 }}
              type="button"
              onClick={onSync}
              disabled={syncing}
              aria-label="Sinkronkan data sekarang"
              className="min-h-[44px] px-3 rounded-xl bg-white/12 hover:bg-white/20 text-white text-xs font-semibold inline-flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-60"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span>{isOnline ? (pendingCount > 0 ? `Sync (${pendingCount})` : 'Sync') : 'Offline'}</span>
            </motion.button>
          </div>
        </div>

        {/* Segmented Space Selector */}
        <div
          role="group"
          aria-label="Filter ruang keuangan"
          className="flex items-center gap-1 p-1 rounded-xl bg-black/20 overflow-x-auto no-scrollbar"
        >
          {SPACES.map((item) => {
            const active = space === item.value;
            return (
              <button
                key={item.value}
                type="button"
                onClick={() => onChangeSpace(item.value)}
                className={`relative flex-1 min-h-[38px] px-3 py-1.5 rounded-lg text-xs font-semibold whitespace-nowrap transition-colors cursor-pointer ${
                  active ? 'text-slate-900' : 'text-teal-100 hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobileHeroSpaceTab"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute inset-0 bg-white rounded-lg shadow-sm"
                  />
                )}
                <span className="relative z-10">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Net Worth & Cash Breakdown */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-end">
          <div className="lg:col-span-6">
            <p className="text-xs text-teal-100/80">
              Total Aset Bersih · {getMonthNameID(month)} {year}
            </p>
            <p className="text-3xl sm:text-4xl font-display font-bold font-mono tabular-nums tracking-tight mt-1">
              {maskText(netWorth)}
            </p>
            <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-teal-100/90">
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <Wallet className="w-3.5 h-3.5 text-teal-200 shrink-0" />
                Kas Likuid: <strong className="font-mono tabular-nums text-white">{maskText(cashBalance)}</strong>
              </span>
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap">
                <ShieldCheck className="w-3.5 h-3.5 text-teal-200 shrink-0" />
                Darurat:{' '}
                <strong className="font-mono tabular-nums text-white">
                  {maskText(summary?.total_emergency_fund ?? 0)}
                </strong>
              </span>
            </div>
          </div>

          <div className="lg:col-span-6 grid grid-cols-2 gap-2.5">
            <div className="rounded-2xl bg-white/10 backdrop-blur-xs border border-white/10 px-3.5 py-3">
              <div className="flex items-center gap-1.5 text-[11px] text-teal-100/90">
                <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-300 shrink-0" />
                <span>Pemasukan</span>
              </div>
              <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-white truncate">
                {maskText(income)}
              </p>
            </div>
            <div className="rounded-2xl bg-white/10 backdrop-blur-xs border border-white/10 px-3.5 py-3">
              <div className="flex items-center gap-1.5 text-[11px] text-teal-100/90">
                <ArrowUpRight className="w-3.5 h-3.5 text-rose-300 shrink-0" />
                <span>Pengeluaran</span>
              </div>
              <p className="mt-1 text-sm sm:text-base font-bold font-mono tabular-nums text-white truncate">
                {maskText(expense)}
              </p>
            </div>
          </div>
        </div>
      </motion.div>
    </section>
  );
}
