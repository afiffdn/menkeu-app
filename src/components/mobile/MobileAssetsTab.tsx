import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { Banknote, Coins, Landmark, Plus, Smartphone, TrendingUp, Wallet } from 'lucide-react';
import type { Account, Investment } from '../../types/finance';
import { formatIDR } from '../../utils/finance';
import { toSafeNumber } from '../../utils/offlineQueue';

interface MobileAssetsTabProps {
  accounts: Account[];
  investments: Investment[];
  initialSection?: 'accounts' | 'investments';
  hideBalances: boolean;
  isOnline: boolean;
  onOpenInvestmentTx: (inv: Investment) => void;
  onOpenAddAccount: () => void;
  onOpenAddInvestment: () => void;
}

const ACCOUNT_ICON: Record<string, React.ComponentType<{ className?: string }>> = {
  bank: Landmark,
  ewallet: Smartphone,
  cash: Banknote,
  gold: Coins,
  investment: TrendingUp,
  savings: Wallet,
  emergency: Wallet,
};

export function MobileAssetsTab({
  accounts,
  investments,
  initialSection = 'accounts',
  hideBalances,
  isOnline,
  onOpenInvestmentTx,
  onOpenAddAccount,
  onOpenAddInvestment,
}: MobileAssetsTabProps) {
  const [section, setSection] = useState<'accounts' | 'investments'>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const safeAccounts = Array.isArray(accounts) ? accounts : [];
  const safeInvestments = Array.isArray(investments) ? investments : [];
  const totalAccounts = safeAccounts.reduce((s, a) => s + toSafeNumber(a.current_balance), 0);
  const totalInvValue = safeInvestments.reduce((s, i) => s + toSafeNumber(i.current_value), 0);
  const totalInvCost = safeInvestments.reduce((s, i) => s + toSafeNumber(i.total_cost), 0);
  const totalProfit = totalInvValue - totalInvCost;
  const maskText = (val: unknown) => (hideBalances ? 'Rp •••••••' : formatIDR(toSafeNumber(val)));

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-lg sm:text-xl font-display font-bold text-slate-900">Dompet & Investasi</h1>
          <p className="text-xs text-slate-500">
            Total Kas {maskText(totalAccounts)} · Investasi {maskText(totalInvValue)}
          </p>
        </div>
        {isOnline && (
          <motion.button
            whileTap={{ scale: 0.96 }}
            type="button"
            onClick={section === 'accounts' ? onOpenAddAccount : onOpenAddInvestment}
            className="min-h-[44px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-teal-700 cursor-pointer shrink-0"
          >
            <Plus className="w-4 h-4" />
            <span>{section === 'accounts' ? 'Rekening' : 'Investasi'}</span>
          </motion.button>
        )}
      </div>

      {/* Segmented Switcher */}
      <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-200/70">
        {[
          { value: 'accounts' as const, label: `Rekening & Dompet (${safeAccounts.length})` },
          { value: 'investments' as const, label: `Investasi (${safeInvestments.length})` },
        ].map((opt) => {
          const active = section === opt.value;
          return (
            <button
              key={opt.value}
              type="button"
              onClick={() => setSection(opt.value)}
              className={`relative min-h-[42px] rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                active ? 'text-slate-900' : 'text-slate-600'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="mobileAssetSectionTab"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 bg-white rounded-lg shadow-xs"
                />
              )}
              <span className="relative z-10">{opt.label}</span>
            </button>
          );
        })}
      </div>

      {section === 'accounts' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {safeAccounts.map((acc) => {
            const Icon = ACCOUNT_ICON[acc.type] ?? Wallet;
            return (
              <motion.div
                key={acc.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 flex items-center justify-between gap-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <span className="w-11 h-11 rounded-2xl bg-teal-50 text-teal-700 flex items-center justify-center shrink-0">
                    <Icon className="w-5 h-5" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{acc.name}</p>
                    <p className="text-xs text-slate-500 capitalize">
                      {acc.space} · {acc.owner_name}
                    </p>
                  </div>
                </div>
                <p className="text-sm sm:text-base font-bold font-mono tabular-nums text-slate-900 shrink-0">
                  {maskText(acc.current_balance)}
                </p>
              </motion.div>
            );
          })}
          {safeAccounts.length === 0 && (
            <div className="col-span-full bg-white rounded-2xl border border-slate-200/80 py-10 text-center text-xs text-slate-500">
              Belum ada rekening keuangan terdaftar.
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          <div className="bg-white rounded-2xl border border-slate-200/80 p-4 grid grid-cols-3 gap-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]">
            <div>
              <p className="text-[11px] text-slate-500">Modal</p>
              <p className="text-xs sm:text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5 truncate">
                {maskText(totalInvCost)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Nilai Sekarang</p>
              <p className="text-xs sm:text-sm font-bold font-mono tabular-nums text-slate-900 mt-0.5 truncate">
                {maskText(totalInvValue)}
              </p>
            </div>
            <div>
              <p className="text-[11px] text-slate-500">Keuntungan</p>
              <p
                className={`text-xs sm:text-sm font-bold font-mono tabular-nums mt-0.5 truncate ${
                  totalProfit >= 0 ? 'text-emerald-700' : 'text-rose-600'
                }`}
              >
                {totalProfit >= 0 ? '+' : ''}
                {maskText(totalProfit)}
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {safeInvestments.map((inv) => {
              const unitsNum = toSafeNumber(inv.units);
              const profitLossNum = toSafeNumber(inv.profit_loss);
              const profitLossPctNum = toSafeNumber(inv.profit_loss_percentage);
              const marketPriceNum = toSafeNumber(inv.current_market_price);
              const positive = profitLossNum >= 0;
              return (
                <div
                  key={inv.id}
                  className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-slate-900 truncate">{inv.name}</p>
                      <p className="text-xs text-slate-500 truncate">
                        {inv.platform} · {unitsNum.toFixed(4)} {inv.unit_label || 'unit'}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="text-sm font-bold font-mono tabular-nums text-slate-900">
                        {maskText(inv.current_value)}
                      </p>
                      <p className={`text-[11px] font-semibold font-mono tabular-nums ${positive ? 'text-emerald-700' : 'text-rose-600'}`}>
                        {positive ? '+' : ''}
                        {profitLossPctNum.toFixed(2)}%
                      </p>
                    </div>
                  </div>
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                    <span className="text-slate-500 font-mono tabular-nums">
                      NAB/Unit: {formatIDR(marketPriceNum)}
                    </span>
                    <motion.button
                      whileTap={{ scale: 0.95 }}
                      type="button"
                      onClick={() => onOpenInvestmentTx(inv)}
                      className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 cursor-pointer"
                    >
                      Top Up / Jual
                    </motion.button>
                  </div>
                </div>
              );
            })}
            {safeInvestments.length === 0 && (
              <div className="col-span-full bg-white rounded-2xl border border-slate-200/80 py-10 text-center text-xs text-slate-500">
                Belum ada portofolio investasi tercatat.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
