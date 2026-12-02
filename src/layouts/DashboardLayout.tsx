import React, { useEffect, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeftRight,
  BarChart3,
  Bell,
  ChevronLeft,
  ChevronRight,
  CreditCard,
  LayoutDashboard,
  LogOut,
  Menu,
  PieChart,
  PiggyBank,
  Plus,
  Settings,
  ShieldAlert,
  ShoppingBag,
  Smartphone,
  Store,
  TrendingUp,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { usePeriod } from '../hooks/usePeriod';
import { notificationsApi } from '../services/api';
import type { NotificationItem } from '../types/finance';
import { computeProfileCompleteness, formatDateTimeID, getMonthNameID } from '../utils/finance';
import { TransactionModal } from '../components/transactions/TransactionModal';
import { Button } from '../components/ui/Primitives';

const NAV_GROUPS = [
  {
    title: 'Ikhtisar & Kas',
    items: [
      { to: '/', label: 'Dashboard', icon: LayoutDashboard },
      { to: '/transactions', label: 'Transaksi', icon: ArrowLeftRight },
      { to: '/accounts', label: 'Akun Keuangan', icon: Wallet },
      { to: '/reports', label: 'Laporan', icon: BarChart3 },
    ],
  },
  {
    title: 'Perencanaan & Aset',
    items: [
      { to: '/budgets', label: 'Anggaran', icon: PieChart },
      { to: '/savings', label: 'Tabungan & Target', icon: PiggyBank },
      { to: '/emergency-fund', label: 'Dana Darurat', icon: ShieldAlert },
      { to: '/investments', label: 'Investasi', icon: TrendingUp },
      { to: '/bills', label: 'Tagihan & Cicilan', icon: CreditCard },
    ],
  },
  {
    title: 'Usaha & Pengaturan',
    items: [
      { to: '/businesses', label: 'Usaha & POS', icon: Store },
      { to: '/pos', label: 'Kasir POS', icon: ShoppingBag },
      { to: '/family', label: 'Anggota Keluarga', icon: Users },
      { to: '/mobile', label: 'Aplikasi Mobile', icon: Smartphone },
      { to: '/settings', label: 'Pengaturan', icon: Settings },
    ],
  },
];

const ALL_NAV_ITEMS = NAV_GROUPS.flatMap((g) => g.items);

export function DashboardLayout() {
  const { user, families, logout } = useAuth();
  const { filters, availableYears, setMonth, setYear, stepYear, triggerRefresh } = usePeriod();
  const location = useLocation();
  const navigate = useNavigate();

  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [quickTxOpen, setQuickTxOpen] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);
  const [notifications, setNotifications] = useState<NotificationItem[]>([]);

  useEffect(() => {
    notificationsApi.list().then(setNotifications).catch(() => {});
  }, []);

  useEffect(() => {
    if (!notifOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setNotifOpen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [notifOpen]);

  const unreadCount = notifications.filter((n) => !n.is_read).length;
  const completeness = computeProfileCompleteness(user, families[0] ?? null);

  const currentNav = ALL_NAV_ITEMS.find((item) => item.to === location.pathname) ?? ALL_NAV_ITEMS[0];

  const handleMarkRead = async (id: number) => {
    await notificationsApi.markRead(id);
    setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, is_read: true } : n)));
  };

  const handleLogout = async () => {
    setMobileMenuOpen(false);
    await logout();
    navigate('/login', { replace: true });
  };

  const sidebarContent = (
    <div className="flex flex-col h-full bg-[#F8F9FA] text-[#1F2733]">
      <div className="px-5 pt-6 pb-4 shrink-0">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-[10px] bg-[#4FD1C5] text-[#134E4A] flex items-center justify-center font-display font-bold text-sm shadow-[0_3.5px_5.5px_rgba(79,209,197,0.28)] shrink-0">
              FF
            </div>
            <span className="font-display font-bold text-[#1F2733] tracking-tight text-sm whitespace-nowrap truncate">
              Family Finance
            </span>
          </div>
          <button
            type="button"
            onClick={() => setMobileMenuOpen(false)}
            aria-label="Tutup navigasi"
            className="lg:hidden h-9 w-9 inline-flex items-center justify-center rounded-lg text-slate-500 hover:text-[#1F2733] hover:bg-white cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>
        <div
          aria-hidden="true"
          className="mt-4 h-px w-full bg-gradient-to-r from-transparent via-slate-200 to-transparent"
        />
      </div>

      <nav aria-label="Navigasi utama" className="flex-1 overflow-y-auto px-3.5 py-2 space-y-5">
        {NAV_GROUPS.map((group) => (
          <div key={group.title} className="space-y-1">
            <p className="px-3 pb-1 text-[11px] font-semibold text-slate-400">
              {group.title}
            </p>
            {group.items.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.to === '/'}
                  onClick={() => setMobileMenuOpen(false)}
                  className={({ isActive }) =>
                    `flex items-center gap-3 px-3 py-2.5 rounded-[15px] text-[13px] transition-all duration-150 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${
                      isActive
                        ? 'bg-white text-[#1F2733] font-bold shadow-[0_3.5px_5.5px_rgba(0,0,0,0.03)]'
                        : 'text-slate-500 font-medium hover:text-[#1F2733] hover:bg-white/70'
                    }`
                  }
                >
                  {({ isActive }) => (
                    <>
                      <span
                        className={`w-[30px] h-[30px] rounded-[11px] flex items-center justify-center shrink-0 transition-colors ${
                          isActive
                            ? 'bg-[#4FD1C5] text-[#134E4A]'
                            : 'bg-white text-teal-700 shadow-[0_2px_4px_rgba(0,0,0,0.04)]'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5" />
                      </span>
                      <span>{item.label}</span>
                    </>
                  )}
                </NavLink>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="p-3.5 shrink-0">
        <div className="bg-white rounded-[15px] p-3.5 border border-slate-200/70 shadow-[0_3.5px_5.5px_rgba(0,0,0,0.02)] space-y-2.5">
          <div className="flex items-center gap-2.5">
            {user?.avatar_url ? (
              <img
                src={user.avatar_url}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="w-9 h-9 rounded-[10px] object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-9 h-9 rounded-[10px] bg-[#4FD1C5] text-[#134E4A] flex items-center justify-center text-xs font-bold shrink-0">
                {user?.name?.slice(0, 2).toUpperCase() || 'FF'}
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-xs font-bold text-[#1F2733] truncate">
                {user?.name || 'Pengguna Utama'}
              </p>
              <p className="text-[11px] text-slate-500 truncate">
                {user?.occupation || families[0]?.name || user?.email}
              </p>
            </div>
          </div>

          <NavLink
            to="/settings"
            onClick={() => setMobileMenuOpen(false)}
            className="w-full flex items-center justify-between gap-2 px-2.5 py-2 rounded-[10px] text-xs font-medium text-slate-700 bg-slate-50 hover:bg-slate-100 transition-colors"
          >
            <span className="flex items-center gap-2 min-w-0">
              <UserCheck className="w-3.5 h-3.5 text-teal-700 shrink-0" />
              <span className="truncate">
                {completeness.percentage < 100 ? 'Lengkapi Profil' : 'Profil Lengkap'}
              </span>
            </span>
            <span className="font-mono tabular-nums text-[11px] font-bold text-teal-700 shrink-0">
              {completeness.percentage}%
            </span>
          </NavLink>

          <button
            type="button"
            onClick={handleLogout}
            className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-[10px] text-xs font-medium text-slate-500 hover:bg-red-50 hover:text-red-700 transition-colors cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5 shrink-0" />
            <span>Keluar</span>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen flex bg-[#F8F9FA]">
      {/* Desktop Light Sidebar (Purity UI style) */}
      <aside className="hidden lg:block w-64 shrink-0 sticky top-0 h-screen border-r border-slate-200/70">
        {sidebarContent}
      </aside>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-900/50 backdrop-blur-[1px]"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative w-64 max-w-[82vw] h-full z-10 shadow-xl">{sidebarContent}</aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="sticky top-0 z-30 h-16 bg-[#F8F9FA]/95 backdrop-blur border-b border-slate-200/70 px-4 lg:px-8 flex items-center justify-between gap-4 no-print">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Buka menu navigasi"
              className="lg:hidden h-10 w-10 inline-flex items-center justify-center rounded-[12px] bg-white border border-slate-200/80 text-[#1F2733] hover:bg-slate-50 cursor-pointer shadow-[0_2px_4px_rgba(0,0,0,0.02)]"
            >
              <Menu className="w-4 h-4" />
            </button>
            <nav aria-label="Breadcrumb" className="flex items-center gap-1.5 text-xs sm:text-sm min-w-0">
              <span className="hidden sm:inline text-slate-400 whitespace-nowrap">Halaman</span>
              <span className="hidden sm:inline text-slate-300" aria-hidden="true">
                /
              </span>
              <span className="font-bold text-[#1F2733] truncate">{currentNav.label}</span>
            </nav>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Period Picker */}
            <div className="hidden md:flex items-center gap-1.5">
              <select
                aria-label="Pilih Bulan"
                value={filters.month}
                onChange={(e) => setMonth(Number(e.target.value))}
                className="h-9 px-2.5 text-xs font-medium bg-white border border-slate-200/80 rounded-[10px] text-[#1F2733] focus:outline-none focus:ring-2 focus:ring-teal-600/20"
              >
                {Array.from({ length: 12 }, (_, idx) => (
                  <option key={idx + 1} value={idx + 1}>
                    {getMonthNameID(idx + 1)}
                  </option>
                ))}
              </select>
              <div className="inline-flex items-center rounded-[10px] border border-slate-200/80 bg-white overflow-hidden">
                <button
                  type="button"
                  onClick={() => stepYear(-1)}
                  aria-label="Tahun sebelumnya"
                  className="h-9 w-7 inline-flex items-center justify-center text-slate-500 hover:text-[#1F2733] hover:bg-slate-50 border-r border-slate-200/80 cursor-pointer"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <select
                  aria-label="Pilih Tahun"
                  value={filters.year}
                  onChange={(e) => setYear(Number(e.target.value))}
                  className="h-9 px-2.5 text-xs font-medium bg-white text-[#1F2733] font-mono tabular-nums focus:outline-none cursor-pointer"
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
                  aria-label="Tahun berikutnya"
                  className="h-9 w-7 inline-flex items-center justify-center text-slate-500 hover:text-[#1F2733] hover:bg-slate-50 border-l border-slate-200/80 cursor-pointer"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {/* Notifications */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((v) => !v)}
                aria-label={`Notifikasi (${unreadCount} belum dibaca)`}
                aria-expanded={notifOpen}
                className="relative h-10 w-10 sm:h-9 sm:w-9 inline-flex items-center justify-center rounded-[10px] bg-white border border-slate-200/80 text-slate-600 hover:text-[#1F2733] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded bg-red-600 text-white text-[10px] font-semibold flex items-center justify-center tabular-nums">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <>
                  <div
                    className="fixed inset-0 z-30"
                    onClick={() => setNotifOpen(false)}
                    aria-hidden="true"
                  />
                  <div className="absolute right-0 mt-2 w-80 max-w-[calc(100vw-2rem)] bg-white border border-slate-200 rounded-[15px] shadow-lg z-40 overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
                      <span className="text-xs font-bold text-[#1F2733]">Notifikasi Keuangan</span>
                      <button
                        type="button"
                        onClick={() => setNotifOpen(false)}
                        aria-label="Tutup notifikasi"
                        className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-400 hover:text-[#1F2733] hover:bg-slate-100 cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="max-h-80 overflow-y-auto divide-y divide-slate-100">
                      {notifications.length === 0 ? (
                        <p className="p-4 text-xs text-slate-500 text-center">Belum ada notifikasi.</p>
                      ) : (
                        notifications.map((n) => (
                          <div
                            key={n.id}
                            className={`p-3.5 text-xs ${n.is_read ? 'bg-white' : 'bg-teal-50/40'}`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <p className="font-semibold text-[#1F2733]">{n.title}</p>
                              {!n.is_read && (
                                <button
                                  type="button"
                                  onClick={() => handleMarkRead(n.id)}
                                  className="text-[11px] font-semibold text-teal-700 hover:underline shrink-0 cursor-pointer"
                                >
                                  Tandai dibaca
                                </button>
                              )}
                            </div>
                            <p className="text-slate-600 mt-1 leading-relaxed">{n.message}</p>
                            <p className="text-[11px] text-slate-400 mt-1.5">{formatDateTimeID(n.created_at)}</p>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* User Profile */}
            <NavLink
              to="/settings"
              aria-label={`Profil pengguna: ${user?.name || 'Akun'}`}
              className="hidden sm:flex items-center gap-2 h-9 px-2.5 rounded-[10px] border border-slate-200/80 bg-white hover:bg-slate-50 transition-colors"
            >
              {user?.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt={user.name}
                  referrerPolicy="no-referrer"
                  className="w-6 h-6 rounded-md object-cover shrink-0"
                />
              ) : (
                <span className="w-6 h-6 rounded-md bg-[#4FD1C5] text-[#134E4A] text-[10px] font-bold flex items-center justify-center shrink-0">
                  {user?.name?.slice(0, 2).toUpperCase() || 'FF'}
                </span>
              )}
              <span className="hidden xl:inline text-xs font-semibold text-[#1F2733] max-w-[130px] truncate">
                {user?.name}
              </span>
            </NavLink>

            {/* Quick Add Transaction (hidden on Usaha & POS page) */}
            {!location.pathname.startsWith('/businesses') && (
              <Button size="sm" onClick={() => setQuickTxOpen(true)} className="h-9 px-3.5 rounded-[10px]">
                <Plus className="w-4 h-4" />
                <span className="hidden sm:inline">Catat Transaksi</span>
                <span className="sm:hidden">Catat</span>
              </Button>
            )}
          </div>
        </header>

        <main className="flex-1 p-4 lg:p-8 max-w-[1440px] w-full mx-auto">
          <Outlet />
        </main>
      </div>

      {!location.pathname.startsWith('/businesses') && (
        <TransactionModal
          open={quickTxOpen}
          onClose={() => setQuickTxOpen(false)}
          onSuccess={triggerRefresh}
        />
      )}
    </div>
  );
}
