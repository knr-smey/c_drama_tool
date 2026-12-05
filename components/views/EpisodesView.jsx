'use client';

import React, { useState, useEffect } from 'react';
import { Layers, Play, RefreshCw, Clock, Film, Folder, Loader2 } from 'lucide-react';

export default function EpisodesView({ onSelectEpisode, onPlayEpisode, onOpenFolder, refreshKey = 0 }) {
  const [movies, setMovies] = useState([]);
  const [loading, setLoading] = useState(true);

  const fetchLibrary = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/episode_library');
      const data = await res.json();
      setMovies((data && data.movies) || []);
    } catch (e) {
      console.warn('Failed to load episode library:', e);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLibrary();
  }, [refreshKey]);

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#f6f5f0] dark:bg-[#0c0d12] p-6 space-y-5 transition-colors duration-200">
      <div className="flex items-center justify-between pb-3 border-b border-[#ebe7df] dark:border-[#242630]">
        <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
          <Layers className="w-4 h-4 text-dash-orange" />
          Episodes
          <span className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] px-2 py-0.5 rounded-full shadow-2xs">
            ./output/library
          </span>
        </h2>

        <div className="flex items-center gap-2">
          <button
            onClick={fetchLibrary}
            disabled={loading}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white bg-white dark:bg-[#15161e] hover:bg-zinc-50 dark:hover:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#242630] rounded-xl transition-all shadow-2xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 text-dash-orange ${loading ? 'animate-spin' : ''}`} />
            <span>Refresh</span>
          </button>
          {onOpenFolder && (
            <button
              onClick={onOpenFolder}
              className="flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-dash-orange hover:bg-orange-600 rounded-xl transition-all shadow-sm shadow-orange-500/25"
            >
              <Folder className="w-3.5 h-3.5 stroke-[2.5]" />
              <span>Open in Finder</span>
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto space-y-4">
        {loading ? (
          <div className="h-64 flex flex-col items-center justify-center space-y-2">
            <Loader2 className="w-7 h-7 text-dash-orange animate-spin" />
            <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono">
              Loading split movies...
            </div>
          </div>
        ) : movies.length === 0 ? (
          <div className="h-72 flex flex-col items-center justify-center text-center space-y-3 bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-8 shadow-sm transition-colors duration-200">
            <div className="w-12 h-12 rounded-2xl bg-orange-50 dark:bg-orange-950/30 border border-orange-200 dark:border-orange-900/50 flex items-center justify-center text-dash-orange">
              <Layers className="w-6 h-6" />
            </div>
            <div className="text-xs font-bold text-zinc-700 dark:text-zinc-200">
              No split episodes yet
            </div>
            <p className="text-[11px] text-zinc-500 dark:text-zinc-400 max-w-xs leading-relaxed">
              Download a long video, choose “Split into episodes”, and the episodes will show up here.
            </p>
          </div>
        ) : (
          movies.map((movie) => (
            <div
              key={movie.id || movie.item_dir}
              className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-4 shadow-sm space-y-3 transition-colors duration-200"
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-xs font-bold text-zinc-900 dark:text-zinc-100 truncate">
                    {movie.title}
                  </p>
                  <p className="text-[10px] font-mono text-zinc-500 dark:text-zinc-400 mt-0.5 flex items-center gap-2">
                    <Clock className="w-3 h-3" />
                    {Math.max(1, Math.round((movie.duration || 0) / 60))} min total ·{' '}
                    {movie.episodes?.length || 0} episodes
                  </p>
                </div>
                <span className="text-[9px] font-mono text-zinc-400 shrink-0">
                  {movie.created_at}
                </span>
              </div>

              <div className="grid gap-1.5">
                {(movie.episodes || []).map((ep, i) => (
                  <div
                    key={ep.path || i}
                    className="flex items-center justify-between gap-2 px-2.5 py-2 rounded-xl bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39]"
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span className="w-6 h-6 rounded-lg bg-white dark:bg-[#15161e] border border-[#e5e1d8] dark:border-[#2a2d39] flex items-center justify-center text-[9px] font-mono font-bold text-dash-orange shrink-0">
                        {String(ep.index ?? i + 1).padStart(2, '0')}
                      </span>
                      <div className="min-w-0">
                        <p className="text-[11px] font-semibold text-zinc-800 dark:text-zinc-200 truncate">
                          {ep.title}
                        </p>
                        <p className="text-[9px] font-mono text-zinc-500 dark:text-zinc-400">
                          {ep.duration_str} · {ep.size_mb} MB
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {onPlayEpisode && (
                        <button
                          onClick={() => onPlayEpisode(ep.path)}
                          title="Preview episode"
                          className="p-1.5 rounded-lg bg-white dark:bg-[#15161e] border border-[#e5e1d8] dark:border-[#2a2d39] text-zinc-600 dark:text-zinc-300 hover:text-dash-orange transition-colors"
                        >
                          <Play className="w-3 h-3" />
                        </button>
                      )}
                      {onSelectEpisode && (
                        <button
                          onClick={() => onSelectEpisode(movie, ep, i)}
                          className="px-2.5 py-1.5 rounded-lg text-[10px] font-bold text-white bg-dash-orange hover:bg-orange-600 flex items-center gap-1 shadow-sm shadow-orange-500/25 transition-all"
                        >
                          <Film className="w-3 h-3" />
                          Dub
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}
