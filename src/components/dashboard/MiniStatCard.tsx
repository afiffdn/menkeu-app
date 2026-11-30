import React from 'react';
import { Card } from '../ui/Primitives';
import { cn } from '../../utils/finance';

export interface MiniStatCardProps {
  title: string;
  value: string;
  deltaPct?: number | null;
  invertDeltaSentiment?: boolean;
  subtext: string;
  icon: React.ReactNode;
  valueTone?: 'default' | 'positive' | 'negative';
  loading?: boolean;
}

export function MiniStatCard({
  title,
  value,
  deltaPct,
  invertDeltaSentiment = false,
  subtext,
  icon,
  valueTone = 'default',
  loading = false,
}: MiniStatCardProps) {
  const valueClass = {
    default: 'text-[#1F2733]',
    positive: 'text-teal-700',
    negative: 'text-red-600',
  }[valueTone];

  const isPositiveDelta =
    deltaPct !== undefined && deltaPct !== null
      ? invertDeltaSentiment
        ? deltaPct <= 0
        : deltaPct >= 0
      : true;

  return (
    <Card className="p-5 min-w-0 flex items-center justify-between gap-3.5">
      <div className="min-w-0 flex-1">
        <p className="text-xs font-semibold text-slate-500 truncate">{title}</p>
        {loading ? (
          <div className="h-7 w-32 rounded-md bg-slate-200/80 animate-pulse mt-1.5" />
        ) : (
          <div className="flex items-baseline gap-2 mt-1 flex-wrap">
            <p
              className={cn(
                'text-lg sm:text-xl font-bold tracking-tight font-mono tabular-nums truncate',
                valueClass
              )}
            >
              {value}
            </p>
            {deltaPct !== undefined && deltaPct !== null && (
              <span
                className={cn(
                  'text-xs font-bold font-mono tabular-nums shrink-0',
                  isPositiveDelta ? 'text-emerald-700' : 'text-red-600'
                )}
              >
                {deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`}
              </span>
            )}
          </div>
        )}
        <p className="text-[11px] text-slate-500 mt-1 truncate">{subtext}</p>
      </div>

      <div
        aria-hidden="true"
        className="w-11 h-11 rounded-[12px] bg-[#4FD1C5] text-[#134E4A] flex items-center justify-center shrink-0 shadow-[0_3.5px_5.5px_rgba(79,209,197,0.28)]"
      >
        {icon}
      </div>
    </Card>
  );
}
