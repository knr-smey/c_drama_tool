'use client';

import React, { useState, useRef } from 'react';
import { Search, Sparkles, X, Film, AlertCircle, AlertTriangle, User, Check, BadgeCheck } from 'lucide-react';
import { DRAMA_CATEGORIES, OFFICIAL_CHANNELS, zhLabel, isOfficialUploader, officialFirst } from '@/lib/dramaSearch';

// Compact set of presets for the modal (full list lives in the Drama Explorer).
const TRENDING = DRAMA_CATEGORIES.slice(0, 6);

export default function MovieSearchModal({
  isOpen,
  onClose,
  onSelectMovie,
  proxy = '',
  cookiesFile = ''
}) {
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError] = useState(null);
  const abortRef = useRef(null);
  const cacheRef = useRef(new Map());
  const searchIdRef = useRef(0);
  // English meaning of the Chinese preset that filled the search box.
  const [presetHint, setPresetHint] = useState('');

  if (!isOpen) return null;

  const handleSearch = async (searchQuery) => {
    const q = (searchQuery || query).trim();
    if (!q) return;

    if (abortRef.current) abortRef.current.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    const searchId = ++searchIdRef.current;

    const cacheKey = `${q.toLowerCase()}::${proxy}::${cookiesFile}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      setError(null);
      setLoading(false);
      setResults(cached);
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch('/api/search_movies', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ query: q, limit: 12, proxy, cookies_file: cookiesFile }),
        signal: controller.signal,
      });
      const data = await res.json();
      if (searchId !== searchIdRef.current) return;
      if (data && data.error) {
        setError(data.error);
        setResults([]);
      } else {
        const list = officialFirst((data && data.results) || []);
        setResults(list);
        cacheRef.current.set(cacheKey, list);
      }
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (searchId !== searchIdRef.current) return;
      setError(err.message || 'Failed to search online videos');
      setResults([]);
    } finally {
      if (searchId === searchIdRef.current) {
        setLoading(false);
      }
    }
  };

  const handleQuick = (preset) => {
    setQuery(preset.query);
    setPresetHint(`${preset.zh} (${preset.en})`);
    handleSearch(preset.query);
  };

  return (
    <div className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex items-center justify-center p-4 select-none">
      <div className="w-full max-w-3xl bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh] transition-colors duration-200">
        {/* Header */}
        <div className="px-5 py-4 border-b border-[#ebe7df] dark:border-[#2b2d35] flex items-center justify-between bg-white dark:bg-[#1e1f25]">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-dash-orange text-white flex items-center justify-center font-bold">
              <Search className="w-4 h-4 stroke-[2.5]" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white flex items-center gap-2">
                Search Online Dramas & Movies
              </h3>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400">Discover and import drama clips to dub with 1 click</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Search Input & Chips */}
        <div className="p-4 border-b border-[#ebe7df] dark:border-[#242630] bg-[#faf9f5] dark:bg-[#121319] space-y-3">
          <div className="flex items-center gap-2">
            <div className="relative flex-1">
              <input
                type="text"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setPresetHint('');
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSearch();
                }}
                placeholder="Search drama title or keywords..."
                className="w-full bg-white dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 rounded-xl pl-9 pr-4 py-2.5 outline-none font-mono"
              />
              <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
            </div>
            <button
              onClick={() => handleSearch()}
              className="px-4 py-2.5 bg-dash-orange hover:bg-orange-600 text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 shrink-0 shadow-sm shadow-orange-500/25"
            >
              <Sparkles className="w-3.5 h-3.5 fill-white" />
              <span>{loading ? 'Searching...' : 'Search'}</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <span className="text-zinc-400 dark:text-zinc-500 font-mono text-[10px]">Trending:</span>
            {TRENDING.map((t) => (
              <button
                key={t.query}
                onClick={() => handleQuick(t)}
                className="px-2.5 py-1 rounded-xl bg-white dark:bg-[#1a1c24] hover:bg-orange-50 dark:hover:bg-orange-950/40 text-zinc-700 dark:text-zinc-300 hover:text-dash-orange border border-[#e5e1d8] dark:border-[#2a2d39] transition-colors font-mono text-[11px] shadow-2xs"
              >
                {zhLabel(t)}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 flex-wrap text-[11px]">
            <span className="text-zinc-400 dark:text-zinc-500 font-mono text-[10px] flex items-center gap-1">
              <BadgeCheck className="w-3 h-3 text-emerald-500" />
              Official (free):
            </span>
            {OFFICIAL_CHANNELS.map((ch) => (
              <button
                key={ch.en}
                onClick={() => handleQuick(ch)}
                className="px-2.5 py-1 rounded-xl bg-white dark:bg-[#1a1c24] hover:bg-orange-50 dark:hover:bg-orange-950/40 text-zinc-700 dark:text-zinc-300 hover:text-dash-orange border border-[#e5e1d8] dark:border-[#2a2d39] transition-colors font-mono text-[11px] shadow-2xs"
              >
                {ch.zh} ({ch.en})
              </button>
            ))}
          </div>

          {presetHint && (
            <div className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
              Searching: <span className="text-dash-orange font-bold">{presetHint}</span>
            </div>
          )}
        </div>

        {/* Results Container */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3 min-h-[280px] bg-white dark:bg-[#0f1016]">
          {loading ? (
            <div className="h-52 flex flex-col items-center justify-center text-center space-y-3">
              <div className="w-8 h-8 rounded-full border-2 border-dash-orange border-t-transparent animate-spin" />
              <div className="text-xs font-mono text-zinc-700 dark:text-zinc-300">
                Searching online videos for <span className="text-dash-orange font-bold">"{query}"</span>...
              </div>
            </div>
          ) : error ? (
            <div className="h-44 flex flex-col items-center justify-center text-center text-zinc-500 space-y-2 p-4">
              <AlertTriangle className="w-8 h-8 text-dash-orange stroke-[1.5]" />
              <div className="text-xs text-zinc-800 dark:text-zinc-200 font-semibold">Search encountered an error</div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 max-w-md font-mono">{error}</div>
            </div>
          ) : results.length === 0 ? (
            <div className="h-48 flex flex-col items-center justify-center text-center text-zinc-400 dark:text-zinc-500 space-y-2">
              <Film className="w-8 h-8 text-zinc-300 dark:text-zinc-600 stroke-[1.5]" />
              <div className="text-xs">Enter keywords or click a trending drama chip to search.</div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {results.map((item) => (
                <div
                  key={item.id}
                  className="p-3 rounded-2xl border border-[#ebe7df] dark:border-[#242630] bg-white dark:bg-[#15161e] hover:border-orange-300 dark:hover:border-dash-orange transition-all flex flex-col justify-between space-y-2.5 group shadow-xs hover:shadow-md"
                >
                  <div className="flex gap-3">
                    <div className="relative w-32 h-20 bg-zinc-100 dark:bg-zinc-800 rounded-xl overflow-hidden shrink-0 border border-[#ebe7df] dark:border-[#242630]">
                      <img
                        src={item.thumbnail || `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`}
                        alt={item.title}
                        className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                        onError={(e) => {
                          e.target.src = 'https://placehold.co/320x180/f4f1ea/ff6b00?text=Drama';
                        }}
                      />
                      <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-black/80 text-[9px] font-mono font-bold text-white">
                        {item.duration}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col justify-between">
                      <div>
                        <h4
                          className="text-xs font-bold text-zinc-900 dark:text-zinc-100 line-clamp-2 leading-snug group-hover:text-dash-orange transition-colors"
                          title={item.title}
                        >
                          {item.title}
                        </h4>
                        <div className="text-[10px] text-zinc-500 dark:text-zinc-400 mt-1 flex items-center gap-1 font-mono">
                          {isOfficialUploader(item.uploader) ? (
                            <BadgeCheck className="w-2.5 h-2.5 text-emerald-500 shrink-0" />
                          ) : (
                            <User className="w-2.5 h-2.5 text-dash-orange shrink-0" />
                          )}
                          <span className="truncate">{item.uploader}</span>
                          {isOfficialUploader(item.uploader) && (
                            <span className="shrink-0 px-1 rounded bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 text-[9px] font-bold">
                              OFFICIAL
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                  </div>

                  <div className="pt-2 border-t border-[#f0ece4] dark:border-[#242630] flex items-center justify-between">
                    <span className="text-[10px] font-mono text-zinc-400 truncate max-w-[150px]">{item.id}</span>
                    <button
                      onClick={() => onSelectMovie(item)}
                      className="px-3 py-1.5 rounded-xl text-xs font-bold bg-dash-orange hover:bg-orange-600 text-white transition-all flex items-center gap-1 shadow-sm shadow-orange-500/20"
                    >
                      <Check className="w-3.5 h-3.5 stroke-[3]" />
                      <span>Use Video</span>
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-[#ebe7df] dark:border-[#242630] bg-[#faf9f5] dark:bg-[#121319] flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
          <span>Click "Use Video" to load directly into the editor</span>
          <button
            onClick={onClose}
            className="px-3 py-1 rounded-xl bg-white dark:bg-[#1a1c24] hover:bg-zinc-100 dark:hover:bg-[#252836] text-zinc-700 dark:text-zinc-300 border border-[#e5e1d8] dark:border-[#2a2d39] transition-colors"
          >
            Close
          </button>
        </div>
      </div>
    </div>
  );
}
