import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  ChevronDown,
  Coffee,
  LogOut,
  Plus,
  RefreshCw,
  Settings2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { Business } from '../../types/finance';
import { formatIDR } from '../../utils/finance';

interface PosHeaderProps {
  userName?: string;
  businesses: Business[];
  selectedBusiness: Business | null;
  onOpenBusinessPicker: () => void;
  onOpenCreateBusiness: () => void;
  onOpenEditBusiness: () => void;
  onOpenPendingQris?: () => void;
  isOnline: boolean;
  simulatedOffline: boolean;
  onToggleSimulatedOffline: () => void;
  pendingCount: number;
  syncing: boolean;
  onSync: () => void;
  isPosOnly: boolean;
  onLogout: () => void;
}

export function PosHeader({
  userName,
  businesses,
  selectedBusiness,
  onOpenBusinessPicker,
  onOpenCreateBusiness,
  onOpenEditBusiness,
  onOpenPendingQris,
  isOnline,
  simulatedOffline,
  onToggleSimulatedOffline,
  pendingCount,
  syncing,
  onSync,
  isPosOnly,
  onLogout,
}: PosHeaderProps) {
  const firstName = userName?.trim().split(/\s+/)[0] || 'Pemilik';

  return (
    <header className="relative overflow-hidden bg-gradient-to-br from-[#382015] via-[#472A1C] to-[#2B170E] text-[#FFFDF9] px-4 sm:px-6 pt-3.5 pb-10">
      {/* Subtle roasted coffee bean background motif inspired by editorial cafe UI */}
      <svg
        aria-hidden="true"
        className="pointer-events-none select-none absolute -right-4 -top-4 w-56 h-56 text-[#F5D0B5] opacity-[0.07]"
        viewBox="0 0 200 200"
        fill="none"
      >
        <ellipse cx="140" cy="52" rx="28" ry="19" transform="rotate(-28 140 52)" stroke="currentColor" strokeWidth="4" />
        <path d="M120 64C135 58 146 49 160 40" stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" />
        <ellipse cx="78" cy="36" rx="20" ry="14" transform="rotate(18 78 36)" stroke="currentColor" strokeWidth="3.5" />
        <path d="M62 31C74 37 83 38 94 41" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
        <ellipse cx="158" cy="116" rx="24" ry="16" transform="rotate(24 158 116)" stroke="currentColor" strokeWidth="3.5" />
        <path d="M140 107C152 115 164 118 176 125" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
      </svg>

      <div className="max-w-7xl mx-auto relative z-10 space-y-3.5">
        {/* Top Row: Brand & Compact Controls */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#D95D24] text-white flex items-center justify-center shadow-sm shrink-0">
              <Coffee className="w-4.5 h-4.5" />
            </div>
            <div className="min-w-0">
              <span className="font-pos-serif font-bold text-lg tracking-tight text-[#FFFDF9] block leading-none">
                Kasir POS
              </span>
              <span className="text-[11px] text-[#E6CEBD]/80 block mt-0.5 truncate">
                Halo, {firstName}
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={onToggleSimulatedOffline}
              aria-pressed={simulatedOffline}
              aria-label={isOnline ? 'Mode Online' : 'Mode Offline'}
              title={simulatedOffline ? 'Matikan simulasi offline' : 'Uji mode kasir offline'}
              className={`h-9 px-2.5 sm:px-3 rounded-xl border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                isOnline
                  ? 'bg-[#2E7D4F]/25 border-[#6EE7B7]/30 text-[#D1FAE5] hover:bg-[#2E7D4F]/40'
                  : 'bg-[#D95D24]/25 border-[#FDBA74]/50 text-[#FFEDD5] hover:bg-[#D95D24]/40'
              }`}
            >
              {isOnline ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isOnline ? 'Online' : 'Offline'}</span>
            </button>

            <button
              type="button"
              onClick={onSync}
              disabled={syncing || !isOnline}
              aria-label="Sinkronkan data POS"
              className="h-9 min-w-[36px] px-2.5 sm:px-3 rounded-xl border border-white/15 bg-white/10 text-xs font-medium text-[#FFFDF9] hover:bg-white/18 disabled:opacity-45 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden md:inline">Sinkron</span>
              {pendingCount > 0 && (
                <span className="font-mono tabular-nums text-[#FDBA74] font-bold">
                  ({pendingCount})
                </span>
              )}
            </button>

            {!isPosOnly && (
              <Link
                to="/"
                className="hidden sm:inline-flex h-9 px-3 rounded-xl border border-white/15 bg-white/10 text-xs font-medium text-[#FFFDF9] hover:bg-white/18 items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Keuangan
              </Link>
            )}

            <button
              type="button"
              onClick={onLogout}
              aria-label="Keluar dari akun POS"
              className="h-9 px-2.5 sm:px-3 rounded-xl border border-white/15 bg-white/10 text-xs font-medium text-[#FFFDF9] hover:bg-white/18 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Keluar</span>
            </button>
          </div>
        </div>

        {/* Bottom Row: Cafe/Unit Switcher + Live Cash Balance */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-0.5">
          <div className="flex items-center gap-2 min-w-0">
            {businesses.length > 0 ? (
              <button
                type="button"
                onClick={onOpenBusinessPicker}
                aria-label="Pilih unit usaha"
                className="h-10 pl-3 pr-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 inline-flex items-center gap-2 min-w-0 max-w-full cursor-pointer transition-colors"
              >
                <span className="text-xs sm:text-sm font-semibold text-[#FFFDF9] truncate">
                  {selectedBusiness?.name || 'Pilih Unit Usaha'}
                </span>
                <ChevronDown className="w-4 h-4 text-[#F5D0B5] shrink-0" />
              </button>
            ) : (
              <span className="text-xs text-[#E6CEBD]">Belum ada unit usaha</span>
            )}

            {selectedBusiness && (
              <button
                type="button"
                onClick={onOpenEditBusiness}
                disabled={!isOnline}
                aria-label="Atur usaha terpilih"
                title={isOnline ? 'Atur usaha terpilih' : 'Memerlukan koneksi online'}
                className="h-10 w-10 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-[#F5D0B5] hover:text-white disabled:opacity-40 inline-flex items-center justify-center cursor-pointer shrink-0 transition-colors"
              >
                <Settings2 className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              onClick={onOpenCreateBusiness}
              disabled={!isOnline}
              aria-label="Tambah unit usaha"
              title={isOnline ? 'Tambah unit usaha' : 'Memerlukan koneksi online'}
              className="h-10 px-3 rounded-xl bg-[#D95D24] hover:bg-[#C04B15] text-white text-xs font-semibold disabled:opacity-45 inline-flex items-center justify-center gap-1 cursor-pointer shrink-0 whitespace-nowrap transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Usaha</span>
            </button>
          </div>

          {selectedBusiness && (
            <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[#E6CEBD]">
              <span className="font-mono tabular-nums">
                Kas Usaha:{' '}
                <strong className="text-[#FFFDF9] font-semibold">
                  {formatIDR(selectedBusiness.cash_balance)}
                </strong>
              </span>
              {selectedBusiness.pending_qris_count > 0 && onOpenPendingQris && (
                <button
                  type="button"
                  onClick={onOpenPendingQris}
                  className="font-semibold text-[#FDBA74] hover:text-white underline underline-offset-2 cursor-pointer"
                >
                  {selectedBusiness.pending_qris_count} QRIS menunggu konfirmasi
                </button>
              )}
            </div>
          )}
        </div>
      </div>
    </header>
  );
}
