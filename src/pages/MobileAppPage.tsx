import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion, useScroll, useTransform } from 'motion/react';
import {
  ArrowLeftRight,
  Calendar,
  Cloud,
  CloudOff,
  Home,
  Monitor,
  Plus,
  RefreshCw,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { useOfflineSync } from '../hooks/useOfflineSync';
import { usePeriod } from '../hooks/usePeriod';
import { accountsApi, extractApiError, investmentsApi, transactionsApi } from '../services/api';
import type {
  AccountType,
  Bill,
  EmergencyFund,
  Investment,
  InvestmentType,
  SavingsGoal,
  SpaceType,
  TransactionType,
} from '../types/finance';
import { formatIDR, getMonthNameID, getTodayISO } from '../utils/finance';
import {
  BillPaySheet,
  EmergencyTxSheet,
  InvestmentTxSheet,
  SavingsContributeSheet,
} from '../components/mobile/MobileActionSheets';
import { MobileBottomSheet } from '../components/mobile/MobileBottomSheet';
import { MobileAssetsTab } from '../components/mobile/MobileAssetsTab';
import { MobileFamilySyncTab } from '../components/mobile/MobileFamilySyncTab';
import { MobileHomeTab, type MobileTabKey } from '../components/mobile/MobileHomeTab';
import { MobilePlanningTab, type PlanningSubSection } from '../components/mobile/MobilePlanningTab';
import { MobileQuickTxSheet } from '../components/mobile/MobileQuickTxSheet';
import { MobileTransactionsTab } from '../components/mobile/MobileTransactionsTab';
import { ErrorBoundary } from '../components/ui/ErrorBoundary';

function makeIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `mobile-${crypto.randomUUID()}`;
  }
  return `mobile-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
}

export function MobileAppPage() {
  const { user, families } = useAuth();
  const { filters, setMonth, setYear, setSpace, availableYears } = usePeriod();
  const {
    isOnline,
    simulatedOffline,
    setSimulatedOffline,
    snapshot,
    pendingOps,
    loading,
    syncing,
    syncMessage,
    setSyncMessage,
    syncError,
    setSyncError,
    syncNow,
    queueMutation,
    retryFailedOp,
    discardQueuedOp,
    pullFromServer,
  } = useOfflineSync(filters);

  const [activeTab, setActiveTab] = useState<MobileTabKey>('home');
  const [assetSection, setAssetSection] = useState<'accounts' | 'investments'>('accounts');
  const [planSection, setPlanSection] = useState<PlanningSubSection>('budgets');
  const [hideBalances, setHideBalances] = useState(false);

  // Action Sheets
  const [quickTxOpen, setQuickTxOpen] = useState(false);
  const [quickTxDefaultType, setQuickTxDefaultType] = useState<TransactionType>('expense');
  const [goalSheet, setGoalSheet] = useState<SavingsGoal | null>(null);
  const [emergencySheet, setEmergencySheet] = useState<EmergencyFund | null>(null);
  const [billSheet, setBillSheet] = useState<Bill | null>(null);
  const [investmentSheet, setInvestmentSheet] = useState<Investment | null>(null);

  // Online Creation Sheets
  const [addAccountOpen, setAddAccountOpen] = useState(false);
  const [newAccName, setNewAccName] = useState('');
  const [newAccType, setNewAccType] = useState<AccountType>('bank');
  const [newAccSpace, setNewAccSpace] = useState<SpaceType>('keluarga');
  const [newAccBalance, setNewAccBalance] = useState('0');
  const [creatingAcc, setCreatingAcc] = useState(false);

  const [addInvOpen, setAddInvOpen] = useState(false);
  const [newInvName, setNewInvName] = useState('');
  const [newInvPlatform, setNewInvPlatform] = useState('');
  const [newInvType, setNewInvType] = useState<InvestmentType>('mutual_fund');
  const [newInvUnits, setNewInvUnits] = useState('');
  const [newInvPrice, setNewInvPrice] = useState('');
  const [newInvSourceAcc, setNewInvSourceAcc] = useState('');
  const [creatingInv, setCreatingInv] = useState(false);

  const { scrollY } = useScroll();
  const compactHeaderOpacity = useTransform(scrollY, [80, 180], [0, 1]);

  const handleOpenQuickTx = (type: TransactionType) => {
    setQuickTxDefaultType(type);
    setQuickTxOpen(true);
  };

  const handleNavigateTab = (tab: MobileTabKey, subSection?: string) => {
    setActiveTab(tab);
    if (tab === 'assets' && (subSection === 'accounts' || subSection === 'investments')) {
      setAssetSection(subSection);
    }
    if (
      tab === 'planning' &&
      (subSection === 'budgets' ||
        subSection === 'savings' ||
        subSection === 'emergency' ||
        subSection === 'bills')
    ) {
      setPlanSection(subSection);
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const navItems: Array<{
    key: MobileTabKey;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: 'home', label: 'Beranda', icon: Home },
    { key: 'transactions', label: 'Transaksi', icon: ArrowLeftRight },
    { key: 'assets', label: 'Aset', icon: Wallet },
    { key: 'planning', label: 'Rencana', icon: Calendar },
    { key: 'family', label: 'Keluarga', icon: Users },
  ];

  const handleCreateAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAccName.trim()) return;
    setCreatingAcc(true);
    try {
      await accountsApi.create({
        name: newAccName.trim(),
        type: newAccType,
        space: newAccSpace,
        initial_balance: Number(newAccBalance) || 0,
      });
      setAddAccountOpen(false);
      setNewAccName('');
      setNewAccBalance('0');
      await pullFromServer(filters);
      setSyncMessage('Rekening baru berhasil ditambahkan.');
    } catch (err) {
      setSyncError(extractApiError(err));
    } finally {
      setCreatingAcc(false);
    }
  };

  const handleCreateInvestment = async (e: React.FormEvent) => {
    e.preventDefault();
    const u = Number(newInvUnits);
    const p = Number(newInvPrice);
    if (!newInvName.trim() || !newInvPlatform.trim() || !Number.isFinite(u) || u <= 0 || !Number.isFinite(p) || p <= 0) return;
    setCreatingInv(true);
    try {
      await investmentsApi.create({
        name: newInvName.trim(),
        platform: newInvPlatform.trim(),
        type: newInvType,
        purchase_date: getTodayISO(),
        units: u,
        unit_label: newInvType === 'mutual_fund' ? 'unit' : newInvType === 'digital_gold' ? 'gram' : 'lembar',
        buy_price_per_unit: p,
        current_market_price: p,
        space: 'keluarga',
        source_account_id: newInvSourceAcc ? Number(newInvSourceAcc) : null,
      });
      setAddInvOpen(false);
      setNewInvName('');
      setNewInvPlatform('');
      setNewInvUnits('');
      setNewInvPrice('');
      await pullFromServer(filters);
      setSyncMessage('Aset investasi baru berhasil ditambahkan.');
    } catch (err) {
      setSyncError(extractApiError(err));
    } finally {
      setCreatingInv(false);
    }
  };

  const primaryFamilyName = families[0]?.name ?? snapshot.families[0]?.name ?? null;
  const activeSpace: SpaceType | 'all' = filters.space ?? 'all';

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-[#0F172A] flex flex-col">
      {/* Compact Sticky Top App Bar (<= 52px to obey <= 15% sticky height cap) */}
      <header className="sticky top-0 z-30 bg-[#F8FAFC]/90 backdrop-blur-md border-b border-slate-200/70 pt-safe">
        <div className="max-w-7xl mx-auto h-[52px] px-4 lg:px-8 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img src="/icon.svg" alt="Family Finance" className="w-7 h-7 rounded-lg shrink-0" />
            <span className="font-display font-bold text-sm text-slate-900 whitespace-nowrap shrink-0">
              Family Finance
            </span>
            {activeTab === 'home' && snapshot.summary && (
              <motion.span
                style={{ opacity: compactHeaderOpacity }}
                className="inline text-xs font-mono font-semibold text-teal-700 truncate"
              >
                · {hideBalances ? 'Rp •••••' : formatIDR(snapshot.summary.total_net_worth)}
              </motion.span>
            )}
          </div>

          {/* Desktop Horizontal Navigation Tabs */}
          <nav
            aria-label="Navigasi aplikasi mobile"
            className="hidden lg:flex items-center gap-1 p-1 rounded-xl bg-slate-200/60"
          >
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => handleNavigateTab(item.key)}
                  className={`relative min-h-[36px] px-3.5 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer whitespace-nowrap transition-colors ${
                    active ? 'text-slate-900' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {active && (
                    <motion.span
                      layoutId="desktopMobileNavTab"
                      transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                      className="absolute inset-0 bg-white rounded-lg shadow-xs"
                    />
                  )}
                  <Icon className="relative z-10 w-3.5 h-3.5" />
                  <span className="relative z-10">{item.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Right Controls: Sync status, Quick Add, Period, Desktop Switch */}
          <div className="flex items-center gap-1.5 shrink-0">
            <div className="hidden md:flex items-center gap-1">
              <select
                aria-label="Pilih bulan"
                value={filters.month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className="h-9 px-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800"
              >
                {Array.from({ length: 12 }, (_, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {getMonthNameID(idx + 1)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Pilih tahun"
                value={filters.year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="h-9 px-2 rounded-lg border border-slate-200 bg-white text-xs font-mono font-medium text-slate-800"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>

            <button
              type="button"
              onClick={() => void syncNow(false)}
              title={isOnline ? 'Terhubung ke server — klik untuk sinkronkan' : 'Mode Offline'}
              aria-label={isOnline ? 'Status online, sinkronkan data' : 'Mode offline'}
              className={`min-h-[40px] px-2.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                isOnline
                  ? 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                  : 'border-amber-300 bg-amber-50 text-amber-900'
              }`}
            >
              {isOnline ? (
                <Cloud className="w-3.5 h-3.5 text-emerald-600" />
              ) : (
                <CloudOff className="w-3.5 h-3.5 text-amber-700" />
              )}
              <span className="hidden sm:inline">{isOnline ? 'Online' : 'Offline'}</span>
              {pendingOps.length > 0 && (
                <span className="font-mono tabular-nums text-[11px] text-amber-700">
                  ({pendingOps.length})
                </span>
              )}
              {syncing && <RefreshCw className="w-3 h-3 animate-spin text-teal-700" />}
            </button>

            <motion.button
              whileTap={{ scale: 0.94 }}
              type="button"
              onClick={() => handleOpenQuickTx('expense')}
              aria-label="Catat transaksi baru"
              className="min-h-[40px] px-3 rounded-xl bg-teal-600 text-white text-xs font-bold inline-flex items-center gap-1 hover:bg-teal-700 cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span className="hidden sm:inline">Catat</span>
            </motion.button>

            <Link
              to="/pos"
              aria-label="Buka Aplikasi Kasir POS"
              className="inline-flex min-h-[40px] px-2.5 items-center justify-center rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:text-slate-900 hover:bg-slate-50 whitespace-nowrap"
            >
              POS
            </Link>

            <Link
              to="/"
              aria-label="Buka tampilan Web Desktop"
              className="hidden sm:inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-600 hover:text-slate-900 hover:bg-slate-50"
            >
              <Monitor className="w-4 h-4" />
            </Link>
          </div>
        </div>
      </header>

      {/* Main Content Canvas */}
      <main className="flex-1 w-full max-w-7xl mx-auto px-4 lg:px-8 pt-3.5 pb-24 lg:pb-10 space-y-4">
        {/* Mobile Period Selector (non-sticky so chrome remains <= 52px) */}
        {(activeTab === 'home' || activeTab === 'transactions' || activeTab === 'planning') && (
          <div className="md:hidden flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-500">Periode aktif</span>
            <div className="flex items-center gap-1.5">
              <select
                aria-label="Pilih bulan mobile"
                value={filters.month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800"
              >
                {Array.from({ length: 12 }, (_, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {getMonthNameID(idx + 1)}
                  </option>
                ))}
              </select>
              <select
                aria-label="Pilih tahun mobile"
                value={filters.year}
                onChange={(e) => setYear(Number(e.target.value))}
                className="h-9 px-2.5 rounded-xl border border-slate-200 bg-white text-xs font-mono font-semibold text-slate-800"
              >
                {availableYears.map((y) => (
                  <option key={y} value={y}>
                    {y}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}

        {/* Sync Feedback Banners */}
        <AnimatePresence>
          {(syncMessage || syncError) && (
            <motion.div
              initial={{ opacity: 0, y: -8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.18 }}
              role="status"
              className={`rounded-2xl border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
                syncError
                  ? 'bg-rose-50 border-rose-200 text-rose-800'
                  : 'bg-teal-50 border-teal-200 text-teal-900'
              }`}
            >
              <span className="font-medium">{syncError || syncMessage}</span>
              <button
                type="button"
                onClick={() => {
                  setSyncMessage(null);
                  setSyncError(null);
                }}
                aria-label="Tutup pesan status"
                className="min-h-[32px] min-w-[32px] inline-flex items-center justify-center rounded-lg hover:bg-black/5 cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </motion.div>
          )}
        </AnimatePresence>

        {loading && !snapshot.summary ? (
          <div className="bg-white rounded-2xl border border-slate-200/80 p-8 text-center text-xs text-slate-500">
            Menyiapkan ruang kerja Family Finance Mobile...
          </div>
        ) : (
          <ErrorBoundary resetKey={activeTab} title="Tampilan halaman gagal dimuat">
            <motion.div
              key={activeTab}
              initial={{ opacity: 0.92, y: 4 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.14, ease: [0.16, 1, 0.3, 1] }}
            >
              {activeTab === 'home' && (
                <MobileHomeTab
                  scrollY={scrollY}
                  snapshot={snapshot}
                  month={filters.month}
                  year={filters.year}
                  space={activeSpace}
                  onChangeSpace={(s) => setSpace(s)}
                  hideBalances={hideBalances}
                  onToggleHide={() => setHideBalances((v) => !v)}
                  isOnline={isOnline}
                  pendingCount={pendingOps.length}
                  syncing={syncing}
                  onSync={() => void syncNow(false)}
                  userName={user?.name}
                  familyName={primaryFamilyName}
                  onOpenQuickTx={handleOpenQuickTx}
                  onNavigateTab={handleNavigateTab}
                  onPayBill={(bill) => setBillSheet(bill)}
                />
              )}

              {activeTab === 'transactions' && (
                <MobileTransactionsTab
                  transactions={snapshot.transactions}
                  pendingCount={pendingOps.length}
                  isOnline={isOnline}
                  syncing={syncing}
                  hideBalances={hideBalances}
                  onSync={() => void syncNow(false)}
                  onOpenQuickTx={handleOpenQuickTx}
                  onDeleteOnlineTx={async (id) => {
                    await transactionsApi.remove(id);
                    await pullFromServer(filters);
                    setSyncMessage('Transaksi berhasil dihapus.');
                  }}
                />
              )}

              {activeTab === 'assets' && (
                <MobileAssetsTab
                  accounts={snapshot.accounts}
                  investments={snapshot.investments}
                  initialSection={assetSection}
                  hideBalances={hideBalances}
                  isOnline={isOnline}
                  onOpenInvestmentTx={(inv) => setInvestmentSheet(inv)}
                  onOpenAddAccount={() => setAddAccountOpen(true)}
                  onOpenAddInvestment={() => setAddInvOpen(true)}
                />
              )}

              {activeTab === 'planning' && (
                <MobilePlanningTab
                  budgets={snapshot.budgets}
                  savingsGoals={snapshot.savingsGoals}
                  emergencyFunds={snapshot.emergencyFunds}
                  bills={snapshot.bills}
                  initialSection={planSection}
                  hideBalances={hideBalances}
                  onContributeGoal={(goal) => setGoalSheet(goal)}
                  onTransactEmergency={(fund) => setEmergencySheet(fund)}
                  onPayBill={(bill) => setBillSheet(bill)}
                />
              )}

              {activeTab === 'family' && (
                <MobileFamilySyncTab
                  families={snapshot.families.length > 0 ? snapshot.families : families}
                  isOnline={isOnline}
                  simulatedOffline={simulatedOffline}
                  onToggleSimulatedOffline={setSimulatedOffline}
                  lastSyncedAt={snapshot.lastSyncedAt}
                  pendingOps={pendingOps}
                  syncing={syncing}
                  onSyncNow={() => void syncNow(false)}
                  onRetryOp={(id) => void retryFailedOp(id)}
                  onDiscardOp={(id) => void discardQueuedOp(id)}
                />
              )}
            </motion.div>
          </ErrorBoundary>
        )}
      </main>

      {/* Mobile Fixed Bottom Tab Bar (Thumb Zone, 64px + safe-area-bottom) */}
      <nav
        aria-label="Menu bawah aplikasi mobile"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-200/80 pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => handleNavigateTab(item.key)}
                className={`relative h-full min-h-[44px] flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  active ? 'text-teal-700' : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobileBottomTabBar"
                    transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                    className="absolute top-0 w-8 h-0.5 rounded-full bg-teal-600"
                  />
                )}
                <Icon className="w-[22px] h-[22px]" />
                <span className="text-[10px] font-semibold tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Bottom Sheets (Work Online & Offline) */}
      <MobileQuickTxSheet
        open={quickTxOpen}
        onClose={() => setQuickTxOpen(false)}
        accounts={snapshot.accounts}
        categories={snapshot.categories}
        defaultType={quickTxDefaultType}
        defaultSpace={activeSpace === 'all' ? 'keluarga' : activeSpace}
        isOnline={isOnline}
        onSubmitTx={async (payload) => {
          const catName =
            payload.type === 'transfer'
              ? 'Transfer Rekening'
              : snapshot.categories.find((c) => c.id === payload.category_id)?.name ?? 'Transaksi';
          await queueMutation(catName, payload.amount, {
            kind: 'tx_create',
            data: {
              ...payload,
              idempotency_key: makeIdempotencyKey(),
            },
          });
        }}
      />

      <SavingsContributeSheet
        goal={goalSheet}
        accounts={snapshot.accounts}
        isOnline={isOnline}
        onClose={() => setGoalSheet(null)}
        onSubmit={async (goal, payload) => {
          await queueMutation(`Setor ${goal.name}`, payload.amount, {
            kind: 'savings_contribute',
            goalId: goal.id,
            goalName: goal.name,
            data: payload,
          });
        }}
      />

      <EmergencyTxSheet
        fund={emergencySheet}
        accounts={snapshot.accounts}
        isOnline={isOnline}
        onClose={() => setEmergencySheet(null)}
        onSubmit={async (fund, payload) => {
          await queueMutation(
            `${payload.type === 'deposit' ? 'Setor' : 'Pakai'} ${fund.name}`,
            payload.amount,
            {
              kind: 'emergency_transact',
              fundId: fund.id,
              fundName: fund.name,
              data: payload,
            }
          );
        }}
      />

      <BillPaySheet
        bill={billSheet}
        accounts={snapshot.accounts}
        isOnline={isOnline}
        onClose={() => setBillSheet(null)}
        onSubmit={async (bill, payload) => {
          await queueMutation(`Bayar ${bill.name}`, payload.amount_paid, {
            kind: 'bill_pay',
            billId: bill.id,
            billName: bill.name,
            data: payload,
          });
        }}
      />

      <InvestmentTxSheet
        investment={investmentSheet}
        accounts={snapshot.accounts}
        isOnline={isOnline}
        onClose={() => setInvestmentSheet(null)}
        onSubmit={async (inv, payload) => {
          await queueMutation(
            `${payload.type === 'buy' ? 'Top Up' : payload.type === 'sell' ? 'Jual' : 'Dividen'} ${inv.name}`,
            Math.round(payload.units * payload.price_per_unit),
            {
              kind: 'investment_transact',
              investmentId: inv.id,
              investmentName: inv.name,
              data: payload,
            }
          );
        }}
      />

      {/* Online-Only Creation Bottom Sheets */}
      <MobileBottomSheet
        open={addAccountOpen}
        onClose={() => setAddAccountOpen(false)}
        title="Tambah Rekening / Dompet"
        subtitle="Tambahkan akun kas baru untuk pencatatan keluarga."
      >
        <form onSubmit={handleCreateAccount} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Rekening / Dompet</label>
            <input
              type="text"
              required
              value={newAccName}
              onChange={(e) => setNewAccName(e.target.value)}
              placeholder="Contoh: Bank Jago Keluarga"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis</label>
              <select
                value={newAccType}
                onChange={(e) => setNewAccType(e.target.value as AccountType)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                <option value="bank">Bank</option>
                <option value="ewallet">E-Wallet</option>
                <option value="cash">Tunai</option>
                <option value="savings">Tabungan</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Ruang</label>
              <select
                value={newAccSpace}
                onChange={(e) => setNewAccSpace(e.target.value as SpaceType)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                <option value="keluarga">Keluarga</option>
                <option value="pribadi">Pribadi</option>
                <option value="anak">Anak</option>
              </select>
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Saldo Awal (Rp)</label>
            <input
              type="number"
              min={0}
              value={newAccBalance}
              onChange={(e) => setNewAccBalance(e.target.value)}
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 font-mono text-sm"
            />
          </div>
          <button
            type="submit"
            disabled={creatingAcc}
            className="w-full min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 cursor-pointer"
          >
            {creatingAcc ? 'Menyimpan...' : 'Simpan Rekening'}
          </button>
        </form>
      </MobileBottomSheet>

      <MobileBottomSheet
        open={addInvOpen}
        onClose={() => setAddInvOpen(false)}
        title="Tambah Aset Investasi"
        subtitle="Catat reksa dana, emas digital, saham, atau deposito."
      >
        <form onSubmit={handleCreateInvestment} className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Nama Produk Investasi</label>
            <input
              type="text"
              required
              value={newInvName}
              onChange={(e) => setNewInvName(e.target.value)}
              placeholder="Contoh: Bahana Likuid Syariah Kelas G"
              className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Platform / Aplikasi</label>
              <input
                type="text"
                required
                value={newInvPlatform}
                onChange={(e) => setNewInvPlatform(e.target.value)}
                placeholder="Bibit / Bareksa"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jenis</label>
              <select
                value={newInvType}
                onChange={(e) => setNewInvType(e.target.value as InvestmentType)}
                className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
              >
                <option value="mutual_fund">Reksa Dana</option>
                <option value="digital_gold">Emas Digital</option>
                <option value="stock">Saham</option>
                <option value="bond">Obligasi / SBN</option>
                <option value="deposit">Deposito</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Jumlah Unit / Gram</label>
              <input
                type="number"
                step="any"
                min="0.0001"
                required
                value={newInvUnits}
                onChange={(e) => setNewInvUnits(e.target.value)}
                placeholder="15.1392"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 font-mono text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Harga Beli / Unit (Rp)</label>
              <input
                type="number"
                step="any"
                min="1"
                required
                value={newInvPrice}
                onChange={(e) => setNewInvPrice(e.target.value)}
                placeholder="1321.07"
                className="w-full min-h-[44px] px-3.5 rounded-xl border border-slate-200 font-mono text-sm"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Sumber Rekening (Opsional)</label>
            <select
              value={newInvSourceAcc}
              onChange={(e) => setNewInvSourceAcc(e.target.value)}
              className="w-full min-h-[44px] px-3 rounded-xl border border-slate-200 bg-white text-sm"
            >
              <option value="">Catat portofolio saja</option>
              {snapshot.accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} ({formatIDR(a.current_balance)})
                </option>
              ))}
            </select>
          </div>
          <button
            type="submit"
            disabled={creatingInv}
            className="w-full min-h-[48px] rounded-xl bg-teal-600 text-white text-sm font-bold hover:bg-teal-700 cursor-pointer"
          >
            {creatingInv ? 'Menyimpan...' : 'Simpan Investasi'}
          </button>
        </form>
      </MobileBottomSheet>
    </div>
  );
}
