'use client';

import React from 'react';
import { Check } from 'lucide-react';
import { STEP_NAMES } from '@/lib/messages';

export default function PipelineProgress({
  isRunning = false,
  currentStage = 0,
  stageBadge = 'Idle',
  stageHeadline = '',
  progressPct = 0,
}) {
  const pct = Math.min(100, Math.max(0, progressPct));

  return (
    <div className="shrink-0 bg-white dark:bg-[#15161e] border border-[#e5e1d8] dark:border-[#2a2d39] rounded-2xl shadow-sm px-3 py-2 space-y-2 font-mono">
      <div className="flex items-center gap-3 text-[11px]">
        <span className="shrink-0 font-bold text-dash-orange">{stageBadge}</span>
        <span className="flex-1 min-w-0 truncate text-zinc-600 dark:text-zinc-400" title={stageHeadline}>{stageHeadline}</span>
        <span className="shrink-0 text-sm font-bold text-dash-orange">{Math.round(pct)}%</span>
      </div>

      <div className="h-1 rounded-full bg-[#f4f1ea] dark:bg-[#1f212b] overflow-hidden">
        <div
          className="h-full rounded-full bg-gradient-to-r from-dash-orange to-orange-500 transition-all duration-300"
          style={{ width: `${pct}%` }}
        />
      </div>

      <ol className="grid grid-cols-6 gap-1.5 text-[10px]">
        {STEP_NAMES.map((name, i) => {
          const done = pct === 100 || currentStage > i + 1;
          const active = !done && isRunning && currentStage === i + 1;
          return (
            <li
              key={name}
              className={`flex items-center justify-center gap-1.5 rounded border py-1 ${
                active
                  ? 'border-dash-orange bg-dash-orange/10 text-dash-orange'
                  : done
                    ? 'border-emerald-500/40 text-emerald-700 dark:text-emerald-300'
                    : 'border-[#e5e1d8] dark:border-[#2a2d39] text-zinc-500 dark:text-zinc-400'
              }`}
            >
              {done && <Check className="w-3 h-3" />}
              {active && <span className="w-1.5 h-1.5 rounded-full bg-dash-orange animate-pulse" />}
              {name}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
