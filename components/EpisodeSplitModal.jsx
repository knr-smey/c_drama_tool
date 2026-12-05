'use client';

import React from 'react';
import { Layers, Film, X, Loader2 } from 'lucide-react';

export default function EpisodeSplitModal({
  isOpen,
  title = '',
  duration = 0,
  loading = false,
  onSplit,
  onKeepWhole,
  onClose,
}) {
  if (!isOpen) return null;

  const minutes = Math.max(1, Math.round((duration || 0) / 60));

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-lg bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-3xl shadow-2xl overflow-hidden transition-colors duration-200">
        <div className="px-5 py-4 border-b border-[#ebe7df] dark:border-[#2b2d35] flex items-center justify-between bg-white dark:bg-[#1e1f25]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-dash-orange text-white flex items-center justify-center font-bold">
              <Layers className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white">
                Split into episodes?
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                The video finished downloading
              </p>
            </div>
          </div>
          <button
            onClick={onClose}
            disabled={loading}
            className="p-1.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors disabled:opacity-40"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div className="p-3 rounded-2xl bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39]">
            <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
              {title || 'Downloaded video'}
            </p>
            <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5">
              {minutes} min total
            </p>
          </div>

          <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
            This video is long. Split it into balanced episodes of about 5–12 minutes each,
            then pick which episode to translate and dub from the video panel.
          </p>

          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={onSplit}
              disabled={loading}
              className="px-4 py-2.5 rounded-xl text-xs font-bold bg-dash-orange hover:bg-orange-600 text-white flex items-center justify-center gap-1.5 shadow-sm shadow-orange-500/25 transition-all disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Layers className="w-3.5 h-3.5" />
              )}
              {loading ? 'Splitting...' : 'Split into episodes'}
            </button>
            <button
              onClick={onKeepWhole}
              disabled={loading}
              className="px-4 py-2.5 rounded-xl text-xs font-bold bg-zinc-100 dark:bg-[#1f212b] hover:bg-zinc-200 dark:hover:bg-[#282a36] text-zinc-800 dark:text-zinc-200 border border-zinc-200 dark:border-[#2a2d39] flex items-center justify-center gap-1.5 transition-all disabled:opacity-60"
            >
              <Film className="w-3.5 h-3.5 text-dash-orange" />
              Dub as one video
            </button>
          </div>

          {loading && (
            <p className="text-[11px] text-center text-zinc-500 dark:text-zinc-400 animate-pulse font-mono">
              Cutting the video into episodes. This can take a moment...
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
