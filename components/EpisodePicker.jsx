'use client';

import React from 'react';
import { Layers, Play } from 'lucide-react';

export default function EpisodePicker({
  title,
  episodes,
  selectedIndex,
  onSelect,
  onDub,
  dubbing = false,
}) {
  if (!episodes || episodes.length === 0) return null;

  const selected = selectedIndex >= 0 ? episodes[selectedIndex] : null;

  return (
    <div className="bg-white dark:bg-[#1a1c24] border border-[#ebe7df] dark:border-[#2a2d39] rounded-2xl p-3 space-y-2.5 transition-colors duration-200">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200 flex items-center gap-1.5 shrink-0">
          <Layers className="w-3.5 h-3.5 text-dash-orange" />
          Episodes
        </span>
        <span className="text-[10px] font-mono text-zinc-400 truncate max-w-[150px]">
          {title}
        </span>
      </div>

      <select
        value={selectedIndex}
        onChange={(e) => onSelect(Number(e.target.value))}
        className="w-full text-xs font-medium bg-[#faf9f5] dark:bg-[#15161e] border border-[#e5e1d8] dark:border-[#2a2d39] rounded-xl px-2.5 py-2 outline-none focus:border-dash-orange text-zinc-800 dark:text-zinc-200 cursor-pointer"
      >
        <option value={-1}>Full video</option>
        {episodes.map((ep, i) => (
          <option key={i} value={i}>
            {ep.title} · {ep.duration_str}
          </option>
        ))}
      </select>

      {selected && (
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400">
            {selected.size_mb ? `${selected.size_mb} MB` : ''}
          </span>
          <button
            onClick={onDub}
            disabled={dubbing}
            className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold bg-dash-orange hover:bg-orange-600 text-white flex items-center gap-1 shadow-sm shadow-orange-500/25 transition-all disabled:opacity-60"
          >
            <Play className="w-3 h-3 fill-white" />
            {dubbing ? 'Starting...' : 'Dub this episode'}
          </button>
        </div>
      )}
    </div>
  );
}
