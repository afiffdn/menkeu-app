import React, { useEffect, useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, CreditCard, PieChart, PiggyBank, ShieldAlert } from 'lucide-react';
import type { Bill, Budget, EmergencyFund, SavingsGoal } from '../../types/finance';
import { formatDateID, formatIDR } from '../../utils/finance';
import { toSafeNumber } from '../../utils/offlineQueue';

export type PlanningSubSection = 'budgets' | 'savings' | 'emergency' | 'bills';

interface MobilePlanningTabProps {
  budgets: Budget[];
  savingsGoals: SavingsGoal[];
  emergencyFunds: EmergencyFund[];
  bills: Bill[];
  initialSection?: PlanningSubSection;
  hideBalances: boolean;
  onContributeGoal: (goal: SavingsGoal) => void;
  onTransactEmergency: (fund: EmergencyFund) => void;
  onPayBill: (bill: Bill) => void;
}

export function MobilePlanningTab({
  budgets,
  savingsGoals,
  emergencyFunds,
  bills,
  initialSection = 'budgets',
  hideBalances,
  onContributeGoal,
  onTransactEmergency,
  onPayBill,
}: MobilePlanningTabProps) {
  const [section, setSection] = useState<PlanningSubSection>(initialSection);

  useEffect(() => {
    setSection(initialSection);
  }, [initialSection]);

  const safeBudgets = Array.isArray(budgets) ? budgets : [];
  const safeSavingsGoals = Array.isArray(savingsGoals) ? savingsGoals : [];
  const safeEmergencyFunds = Array.isArray(emergencyFunds) ? emergencyFunds : [];
  const safeBills = Array.isArray(bills) ? bills : [];
  const maskText = (val: unknown) => (hideBalances ? 'Rp •••••••' : formatIDR(toSafeNumber(val)));

  const tabs = [
    { value: 'budgets' as const, label: 'Anggaran', icon: PieChart },
    { value: 'savings' as const, label: 'Tabungan', icon: PiggyBank },
    { value: 'emergency' as const, label: 'Darurat', icon: ShieldAlert },
    { value: 'bills' as const, label: 'Tagihan', icon: CreditCard },
  ];

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-lg sm:text-xl font-display font-bold text-slate-900">Perencanaan Keluarga</h1>
        <p className="text-xs text-slate-500">Pantau anggaran, target tabungan, dana darurat, dan tagihan rutin.</p>
      </div>

      <div className="grid grid-cols-4 gap-1 p-1 rounded-xl bg-slate-200/70">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const active = section === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              onClick={() => setSection(tab.value)}
              className={`relative min-h-[44px] py-1.5 px-1 sm:px-2 rounded-lg text-[11px] sm:text-xs font-semibold flex flex-col sm:flex-row items-center justify-center gap-0.5 sm:gap-1.5 cursor-pointer transition-colors ${
                active ? 'text-slate-900' : 'text-slate-600'
              }`}
            >
              {active && (
                <motion.span
                  layoutId="mobilePlanSubTab"
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className="absolute inset-0 bg-white rounded-lg shadow-xs"
                />
              )}
              <Icon className="relative z-10 w-3.5 h-3.5 shrink-0" />
              <span className="relative z-10 leading-tight whitespace-nowrap">{tab.label}</span>
            </button>
          );
        })}
      </div>

      {section === 'budgets' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {safeBudgets.map((b) => {
            const usagePct = toSafeNumber(b.usage_percentage);
            return (
              <div
                key={b.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-2.5 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{b.category_name}</p>
                    <p className="text-[11px] text-slate-500 capitalize">
                      {b.space} · {b.period === 'yearly' ? 'Tahunan' : 'Bulanan'}
                    </p>
                  </div>
                  <span
                    className={`text-xs font-bold font-mono tabular-nums ${
                      b.status === 'exceeded'
                        ? 'text-rose-600'
                        : b.status === 'warning'
                        ? 'text-amber-600'
                        : 'text-teal-700'
                    }`}
                  >
                    {usagePct.toFixed(0)}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className={`h-full rounded-full ${
                      b.status === 'exceeded'
                        ? 'bg-rose-600'
                        : b.status === 'warning'
                        ? 'bg-amber-500'
                        : 'bg-teal-600'
                    }`}
                    style={{ width: `${Math.max(0, Math.min(100, usagePct))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500 font-mono tabular-nums">
                  <span>Terpakai: {maskText(b.spent_amount)}</span>
                  <span>Batas: {maskText(b.amount_limit)}</span>
                </div>
              </div>
            );
          })}
          {safeBudgets.length === 0 && (
            <div className="col-span-full bg-white rounded-2xl border border-slate-200/80 py-10 text-center text-xs text-slate-500">
              Belum ada anggaran untuk periode ini.
            </div>
          )}
        </div>
      )}

      {section === 'savings' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {safeSavingsGoals.map((goal) => {
            const progressPct = toSafeNumber(goal.progress_percentage);
            return (
              <div
                key={goal.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-sm font-bold text-slate-900 truncate">{goal.name}</p>
                    <p className="text-xs text-slate-500">
                      Target {formatDateID(goal.target_date)} · {goal.space}
                    </p>
                  </div>
                  <span className="text-xs font-bold font-mono tabular-nums text-teal-700">
                    {progressPct.toFixed(0)}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-teal-600 transition-all duration-300"
                    style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    {maskText(goal.current_amount)} / {maskText(goal.target_amount)}
                  </span>
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    onClick={() => onContributeGoal(goal)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 cursor-pointer"
                  >
                    Setor
                  </motion.button>
                </div>
              </div>
            );
          })}
          {safeSavingsGoals.length === 0 && (
            <div className="col-span-full bg-white rounded-2xl border border-slate-200/80 py-10 text-center text-xs text-slate-500">
              Belum ada target tabungan terdaftar.
            </div>
          )}
        </div>
      )}

      {section === 'emergency' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {safeEmergencyFunds.map((fund) => {
            const progressPct = toSafeNumber(fund.progress_percentage);
            return (
              <div
                key={fund.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 space-y-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
              >
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <p className="text-sm font-bold text-slate-900">{fund.name}</p>
                    <p className="text-xs text-slate-500 capitalize">
                      Ruang {fund.space} · Kurang {maskText(fund.shortfall_amount)}
                    </p>
                  </div>
                  <span className="text-xs font-bold font-mono tabular-nums text-teal-700">
                    {progressPct.toFixed(0)}%
                  </span>
                </div>
                <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
                  <div
                    className="h-full rounded-full bg-emerald-600"
                    style={{ width: `${Math.max(0, Math.min(100, progressPct))}%` }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs font-mono tabular-nums text-slate-600">
                    {maskText(fund.current_amount)} / {maskText(fund.target_amount)}
                  </span>
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    onClick={() => onTransactEmergency(fund)}
                    className="min-h-[38px] px-3.5 rounded-xl bg-slate-900 text-white text-xs font-semibold hover:bg-slate-800 cursor-pointer"
                  >
                    Setor / Pakai
                  </motion.button>
                </div>
              </div>
            );
          })}
          {safeEmergencyFunds.length === 0 && (
            <div className="col-span-full bg-white rounded-2xl border border-slate-200/80 py-10 text-center text-xs text-slate-500">
              Belum ada pos dana darurat.
            </div>
          )}
        </div>
      )}

      {section === 'bills' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {safeBills.map((bill) => {
            const isPaid = bill.status === 'paid';
            return (
              <div
                key={bill.id}
                className="bg-white rounded-2xl border border-slate-200/80 p-4 flex items-center justify-between gap-3 shadow-[0_2px_10px_rgba(15,23,42,0.03)]"
              >
                <div className="min-w-0">
                  <p className="text-sm font-bold text-slate-900 truncate">{bill.name}</p>
                  <p className="text-xs text-slate-500">
                    Jatuh tempo {formatDateID(bill.due_date)} · {maskText(bill.amount)}
                  </p>
                </div>
                {isPaid ? (
                  <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                    Lunas
                  </span>
                ) : (
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    type="button"
                    onClick={() => onPayBill(bill)}
                    className="min-h-[40px] px-3.5 rounded-xl bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 cursor-pointer shrink-0"
                  >
                    Bayar
                  </motion.button>
                )}
              </div>
            );
          })}
          {safeBills.length === 0 && (
            <div className="col-span-full bg-white rounded-2xl border border-slate-200/80 py-10 text-center text-xs text-slate-500">
              Belum ada jadwal tagihan.
            </div>
          )}
        </div>
      )}
    </div>
  );
}
