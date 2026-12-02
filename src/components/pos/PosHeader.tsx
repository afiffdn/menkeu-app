import React from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  LogOut,
  Plus,
  RefreshCw,
  Settings2,
  Store,
  Wifi,
  WifiOff,
} from 'lucide-react';
import type { Business } from '../../types/finance';

interface PosHeaderProps {
  businesses: Business[];
  selectedBusinessId: number | null;
  onSelectBusiness: (id: number) => void;
  onOpenCreateBusiness: () => void;
  onOpenEditBusiness: () => void;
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
  businesses,
  selectedBusinessId,
  onSelectBusiness,
  onOpenCreateBusiness,
  onOpenEditBusiness,
  isOnline,
  simulatedOffline,
  onToggleSimulatedOffline,
  pendingCount,
  syncing,
  onSync,
  isPosOnly,
  onLogout,
}: PosHeaderProps) {
  return (
    <header className="sticky top-0 z-30 h-14 bg-white/95 backdrop-blur-md border-b border-slate-200 px-3 sm:px-6">
      <div className="max-w-7xl mx-auto h-full flex items-center justify-between gap-2 sm:gap-4">
        {/* Left: Brand & Business Selector */}
        <div className="flex items-center gap-1.5 sm:gap-3 flex-1 min-w-0">
          <div className="w-8 h-8 rounded-[10px] bg-teal-600 text-white flex items-center justify-center shrink-0">
            <Store className="w-4 h-4" />
          </div>
          <span className="hidden md:inline font-display font-bold text-sm text-[#1F2733] whitespace-nowrap shrink-0">
            Kasir POS
          </span>

          {businesses.length > 0 && (
            <div className="flex items-center gap-1.5 flex-1 min-w-0 sm:flex-initial">
              <label htmlFor="pos-business-select" className="sr-only">
                Pilih unit usaha
              </label>
              <select
                id="pos-business-select"
                value={selectedBusinessId ?? ''}
                onChange={(e) => onSelectBusiness(Number(e.target.value))}
                className="h-9 min-w-0 flex-1 sm:flex-initial max-w-[140px] sm:max-w-[220px] px-2 sm:px-2.5 text-xs sm:text-sm font-semibold bg-slate-50 border border-slate-200 rounded-lg text-slate-900 truncate focus:outline-none focus:ring-2 focus:ring-teal-600/20 focus:border-teal-600 cursor-pointer"
              >
                {businesses.map((biz) => (
                  <option key={biz.id} value={biz.id}>
                    {biz.name}
                  </option>
                ))}
              </select>

              {selectedBusinessId && (
                <button
                  type="button"
                  onClick={onOpenEditBusiness}
                  disabled={!isOnline}
                  aria-label="Atur usaha terpilih"
                  title={isOnline ? 'Atur usaha terpilih' : 'Pengaturan usaha memerlukan koneksi online'}
                  className="h-9 w-9 inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 cursor-pointer shrink-0"
                >
                  <Settings2 className="w-4 h-4" />
                </button>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={onOpenCreateBusiness}
            disabled={!isOnline}
            aria-label="Tambah unit usaha"
            title={isOnline ? 'Tambah unit usaha' : 'Memerlukan koneksi online'}
            className="h-9 w-9 sm:w-auto sm:px-2.5 inline-flex items-center justify-center gap-1 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-40 cursor-pointer shrink-0 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Usaha</span>
          </button>
        </div>

        {/* Right: Sync / Offline Toggle / Navigation */}
        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <button
            type="button"
            onClick={onToggleSimulatedOffline}
            aria-pressed={simulatedOffline}
            aria-label={isOnline ? 'Mode Online' : 'Mode Offline'}
            title={simulatedOffline ? 'Matikan simulasi offline' : 'Uji mode kasir offline'}
            className={`h-9 w-9 sm:w-auto sm:px-2.5 rounded-lg border text-xs font-medium inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              isOnline
                ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800 hover:bg-emerald-100/70'
                : 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100'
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
            className="h-9 min-w-[36px] px-2 sm:px-3 rounded-lg border border-slate-200 bg-white text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
            <span className="hidden md:inline">Sinkron</span>
            {pendingCount > 0 && (
              <span className="font-mono tabular-nums text-amber-700 font-bold">
                ({pendingCount})
              </span>
            )}
          </button>

          {!isPosOnly && (
            <Link
              to="/"
              className="hidden sm:inline-flex h-9 px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Keuangan
            </Link>
          )}

          <button
            type="button"
            onClick={onLogout}
            aria-label="Keluar dari akun POS"
            className="h-9 w-9 sm:w-auto sm:px-3 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 inline-flex items-center justify-center gap-1.5 cursor-pointer whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Keluar</span>
          </button>
        </div>
      </div>
    </header>
  );
}
