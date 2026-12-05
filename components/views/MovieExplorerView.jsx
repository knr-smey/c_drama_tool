'use client';

import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Search, Sparkles, Film, User, Check, Play, Download, ExternalLink, AlertTriangle, BadgeCheck } from 'lucide-react';
import {
  DRAMA_CATEGORIES,
  OFFICIAL_CHANNELS,
  FULL_SERIES_LABEL,
  zhLabel,
  isOfficialUploader,
  withFullSeries,
  officialFirst,
} from '@/lib/dramaSearch';

const PAGE_SIZE = 12;

export default function MovieExplorerView({
  onDownloadMovie,
  onPreviewMovie,
  proxy = '',
  cookiesFile = ''
}) {
  const [query, setQuery] = useState('chinese drama short');
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [results, setResults] = useState([]);
  const [error, setError] = useState(null);
  const [moreError, setMoreError] = useState(null);
  const [hasMore, setHasMore] = useState(false);
  // "Full series only" appends 全集 (full series) to every search.
  const [fullSeriesOnly, setFullSeriesOnly] = useState(false);
  // English meaning of the preset that filled the search box, shown under it.
  const [presetHint, setPresetHint] = useState('');

  // The query the current results belong to (the input box may have been edited since).
  const activeQueryRef = useRef('');
  // Bumped on every new search so stale "load more" responses are discarded.
  const searchIdRef = useRef(0);
  const abortRef = useRef(null);
  const cacheRef = useRef(new Map());
  const busyRef = useRef(false);
  // Next server-side offset & continuation token for fast pagination.
  const nextOffsetRef = useRef(0);
  const continuationRef = useRef('');
  const [pageCount, setPageCount] = useState(0);
  const scrollRef = useRef(null);
  const sentinelRef = useRef(null);

  useEffect(() => {
    // Initial fetch on mount (only once; state persists across tab switches)
    handleSearch('chinese drama short');
    return () => {
      if (abortRef.current) abortRef.current.abort();
    };
  }, []);

  const fetchPage = async (q, offset, continuation = '', signal = undefined) => {
    const res = await fetch('/api/search_movies', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ query: q, limit: PAGE_SIZE, offset, continuation, proxy, cookies_file: cookiesFile }),
      signal,
    });
    const data = await res.json();
    if (data && data.error) throw new Error(data.error);
    return data || {};
  };

  const handleSearch = async (searchQuery, fullOnly = fullSeriesOnly) => {
    const q = withFullSeries(searchQuery || query, fullOnly);
    if (!q) return;

    // Cancel any previous in-flight search so new queries start immediately
    if (abortRef.current) {
      abortRef.current.abort();
    }
    const controller = new AbortController();
    abortRef.current = controller;

    const searchId = ++searchIdRef.current;
    activeQueryRef.current = q;
    setError(null);
    setMoreError(null);
    if (scrollRef.current) scrollRef.current.scrollTop = 0;

    // Serve immediately from client memory cache if available
        const cacheKey = `${q.toLowerCase()}::${proxy}::${cookiesFile}`;
    const cached = cacheRef.current.get(cacheKey);
    if (cached) {
      busyRef.current = false;
      setLoading(false);
      setLoadingMore(false);
      setResults(cached.results);
      nextOffsetRef.current = cached.nextOffset;
      continuationRef.current = cached.continuation;
      setHasMore(cached.hasMore);
      setPageCount(cached.pageCount);
      return;
    }

    busyRef.current = true;
    setLoading(true);
    setLoadingMore(false);
    setHasMore(false);

    try {
      const data = await fetchPage(q, 0, '', controller.signal);
      if (searchId !== searchIdRef.current) return;
      const page = officialFirst(data.results || []);
      const nextCont = data.continuation || '';
      const more = Boolean(data.has_more ?? (nextCont || page.length >= PAGE_SIZE));
      nextOffsetRef.current = page.length || PAGE_SIZE;
      continuationRef.current = nextCont;
      setPageCount(1);
      setResults(page);
      setHasMore(more);
      cacheRef.current.set(cacheKey, {
        results: page,
        nextOffset: nextOffsetRef.current,
        continuation: nextCont,
        hasMore: more,
        pageCount: 1,
      });
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      if (searchId !== searchIdRef.current) return;
      setError(err.message || 'Failed to search online videos');
      setResults([]);
    } finally {
      if (searchId === searchIdRef.current) {
        busyRef.current = false;
        setLoading(false);
      }
    }
  };

  const loadMore = useCallback(async () => {
    if (busyRef.current || !hasMore || moreError) return;
    const q = activeQueryRef.current;
    if (!q) return;

    const searchId = searchIdRef.current;
    busyRef.current = true;
    setLoadingMore(true);

    try {
      const data = await fetchPage(q, nextOffsetRef.current, continuationRef.current);
      if (searchId !== searchIdRef.current) return;
      const page = officialFirst(data.results || []);
      const nextCont = data.continuation || '';
      nextOffsetRef.current += page.length || PAGE_SIZE;
      continuationRef.current = nextCont;
      const more = Boolean(data.has_more ?? (nextCont || page.length >= PAGE_SIZE)) && page.length > 0;
      setPageCount((n) => n + 1);
      setResults((prev) => {
        const seen = new Set(prev.map((r) => r.id));
        const merged = prev.concat(page.filter((r) => r.id && !seen.has(r.id)));
    const cacheKey = `${q.toLowerCase()}::${proxy}::${cookiesFile}`;
        cacheRef.current.set(cacheKey, {
          results: merged,
          nextOffset: nextOffsetRef.current,
          continuation: nextCont,
          hasMore: more,
          pageCount: pageCount + 1,
        });
        return merged;
      });
      setHasMore(more);
    } catch (err) {
      if (searchId !== searchIdRef.current) return;
      setMoreError(err.message || 'Failed to load more videos');
    } finally {
      if (searchId === searchIdRef.current) {
        busyRef.current = false;
        setLoadingMore(false);
      }
    }
  }, [hasMore, moreError, pageCount, proxy, cookiesFile]);

  // Load the next page when the bottom sentinel scrolls into view.
  useEffect(() => {
    const root = scrollRef.current;
    const target = sentinelRef.current;
    if (!root || !target || !hasMore) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) loadMore();
      },
      { root, rootMargin: '300px' }
    );
    observer.observe(target);
    return () => observer.disconnect();
  }, [loadMore, hasMore, loading]);

  const handleQuick = (preset) => {
    setQuery(preset.query);
    setPresetHint(`${preset.zh} (${preset.en})`);
    handleSearch(preset.query);
  };

  const toggleFullSeries = () => {
    const next = !fullSeriesOnly;
    setFullSeriesOnly(next);
    if (query.trim()) handleSearch(query, next);
  };

  const chipClass =
    'px-3 py-1 rounded-xl bg-[#faf9f5] dark:bg-[#1a1c24] hover:bg-orange-50 dark:hover:bg-orange-950/40 hover:border-orange-300 dark:hover:border-dash-orange text-zinc-700 dark:text-zinc-300 hover:text-dash-orange border border-[#e5e1d8] dark:border-[#2a2d39] transition-colors text-[11px] font-mono shadow-2xs';

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#f6f5f0] dark:bg-[#0c0d12] p-6 space-y-5 transition-colors duration-200">
      {/* View Header */}
      <div className="flex items-center justify-between pb-3 border-b border-[#ebe7df] dark:border-[#242630]">
        <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
          <Search className="w-4 h-4 text-dash-orange" />
          Drama Explorer
        </h2>

        {results.length > 0 && (
          <span className="text-xs font-mono text-zinc-600 dark:text-zinc-400 bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] px-2.5 py-0.5 rounded-full shadow-2xs">
            Found <span className="text-dash-orange font-bold">{results.length}</span> results
          </span>
        )}
      </div>

      {/* Search Input Box & Trending Chips */}
      <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-4 space-y-3 shadow-sm transition-colors duration-200">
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
              placeholder="Search by drama title, keywords, or actor name..."
              className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 placeholder-zinc-400 rounded-xl pl-9 pr-4 py-2.5 outline-none font-mono"
            />
            <Search className="w-4 h-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
          </div>

          <button
            onClick={() => handleSearch()}
            className="px-5 py-2.5 bg-dash-orange hover:bg-orange-600 text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 shrink-0 shadow-md shadow-orange-500/25"
          >
            <Sparkles className="w-3.5 h-3.5 fill-white" />
            <span>{loading ? 'Searching...' : 'Search'}</span>
          </button>
        </div>

        {/* English meaning of a Chinese preset + full-series toggle */}
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <span className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 min-h-[1rem]">
            {presetHint && (
              <>Searching: <span className="text-dash-orange font-bold">{presetHint}</span></>
            )}
          </span>
          <label className="flex items-center gap-2 text-[11px] font-mono text-zinc-600 dark:text-zinc-300 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={fullSeriesOnly}
              onChange={toggleFullSeries}
              className="accent-[#ff6b00]"
            />
            {FULL_SERIES_LABEL}
          </label>
        </div>

        {/* Chinese drama categories */}
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <span className="text-zinc-400 dark:text-zinc-500 font-mono text-[11px] mr-1">Categories:</span>
          {DRAMA_CATEGORIES.map((preset) => (
            <button key={preset.query} onClick={() => handleQuick(preset)} className={chipClass}>
              {zhLabel(preset)}
            </button>
          ))}
        </div>

        {/* Official channels (free, licensed full episodes) */}
        <div className="flex items-center gap-1.5 flex-wrap text-xs">
          <span className="text-zinc-400 dark:text-zinc-500 font-mono text-[11px] mr-1 flex items-center gap-1">
            <BadgeCheck className="w-3.5 h-3.5 text-emerald-500" />
            Official channels (free):
          </span>
          {OFFICIAL_CHANNELS.map((ch) => (
            <button key={ch.en} onClick={() => handleQuick(ch)} className={chipClass}>
              {ch.zh} ({ch.en})
            </button>
          ))}
        </div>
      </div>

      {/* Results Workspace */}
      <div ref={scrollRef} className="flex-1 overflow-y-auto">
        {loading ? (
          <div className="h-72 flex flex-col items-center justify-center text-center space-y-3">
            <div className="w-9 h-9 rounded-full border-2 border-dash-orange border-t-transparent animate-spin" />
            <div className="text-xs font-mono text-zinc-700 dark:text-zinc-300">
              Scraping video streams and metadata for <span className="text-dash-orange font-bold">"{query}"</span>...
            </div>
          </div>
        ) : error ? (
          <div className="h-60 flex flex-col items-center justify-center text-center text-zinc-500 dark:text-zinc-400 space-y-2 p-4">
            <AlertTriangle className="w-8 h-8 text-dash-orange stroke-[1.5]" />
            <div className="text-xs text-zinc-800 dark:text-zinc-200 font-semibold">Search encountered an error</div>
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 max-w-md font-mono">{error}</div>
          </div>
        ) : results.length === 0 ? (
          <div className="h-60 flex flex-col items-center justify-center text-center text-zinc-400 dark:text-zinc-500 space-y-2">
            <Film className="w-8 h-8 text-zinc-300 dark:text-zinc-600 stroke-[1.5]" />
            <div className="text-xs">No drama clips found. Try a different keyword or trending chip.</div>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4 pb-6">
            {results.map((item) => (
              <div
                key={item.id}
                className="p-3.5 rounded-2xl border border-[#ebe7df] dark:border-[#242630] bg-white dark:bg-[#15161e] hover:border-orange-300 dark:hover:border-dash-orange transition-all flex flex-col justify-between space-y-3 group shadow-sm hover:shadow-md"
              >
                {/* Thumbnail with overlay duration & preview button */}
                <div className="relative aspect-video w-full bg-zinc-100 dark:bg-zinc-800 rounded-xl overflow-hidden border border-[#ebe7df] dark:border-[#242630]">
                  <img
                    src={item.thumbnail || `https://i.ytimg.com/vi/${item.id}/hqdefault.jpg`}
                    alt={item.title}
                    loading="lazy"
                    className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-300"
                    onError={(e) => {
                      e.target.src = 'https://placehold.co/320x180/f4f1ea/ff6b00?text=Drama';
                    }}
                  />
                  {onPreviewMovie && (
                    <button
                      type="button"
                      onClick={() => onPreviewMovie(item)}
                      className="absolute inset-0 bg-black/0 group-hover:bg-black/35 flex items-center justify-center opacity-0 group-hover:opacity-100 transition-all"
                      title="Preview Video"
                    >
                      <span className="px-3 py-1.5 rounded-full bg-black/80 text-white text-[11px] font-bold flex items-center gap-1.5 border border-white/20 shadow-lg backdrop-blur-xs">
                        <Play className="w-3 h-3 fill-white" />
                        Preview
                      </span>
                    </button>
                  )}
                  <span className="absolute bottom-1.5 right-1.5 px-2 py-0.5 rounded-md bg-black/80 text-[10px] font-mono font-bold text-white backdrop-blur-xs">
                    {item.duration}
                  </span>
                </div>

                {/* Details */}
                <div className="space-y-1.5">
                  <h4
                    className="text-xs font-bold text-zinc-900 dark:text-zinc-100 line-clamp-2 leading-snug group-hover:text-dash-orange transition-colors"
                    title={item.title}
                  >
                    {item.title}
                  </h4>
                  <div className="flex items-center justify-between text-[11px] text-zinc-500 dark:text-zinc-400 font-mono">
                    <span className="truncate flex items-center gap-1">
                      {isOfficialUploader(item.uploader) ? (
                        <BadgeCheck className="w-3 h-3 text-emerald-500 shrink-0" title="Official channel" />
                      ) : (
                        <User className="w-3 h-3 text-dash-orange shrink-0" />
                      )}
                      <span className="truncate">{item.uploader}</span>
                      {isOfficialUploader(item.uploader) && (
                        <span className="shrink-0 px-1.5 py-px rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 text-[9px] font-bold">
                          OFFICIAL
                        </span>
                      )}
                    </span>
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      className="text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 transition-colors"
                      title="Open on YouTube"
                    >
                      <ExternalLink className="w-3 h-3" />
                    </a>
                  </div>
                </div>

                {/* Action Button */}
                <div className="pt-2 border-t border-[#f0ece4] dark:border-[#242630]">
                  <button
                    onClick={() => onDownloadMovie(item)}
                    className="w-full py-2 px-3 rounded-xl text-xs font-bold bg-dash-orange hover:bg-orange-600 text-white transition-all flex items-center justify-center gap-1.5 shadow-sm shadow-orange-500/20"
                  >
                    <Download className="w-3 h-3" />
                    <span>Download Video</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Infinite scroll footer */}
        {!loading && !error && results.length > 0 && (
          <div className="pb-6">
            {hasMore && <div ref={sentinelRef} className="h-1" />}
            {loadingMore ? (
              <div className="flex items-center justify-center gap-2 py-4 text-xs font-mono text-zinc-500 dark:text-zinc-400">
                <div className="w-4 h-4 rounded-full border-2 border-dash-orange border-t-transparent animate-spin" />
                Loading more dramas...
              </div>
            ) : moreError ? (
              <div className="flex flex-col items-center gap-2 py-4 text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                <span>{moreError}</span>
                <button
                  onClick={() => setMoreError(null)}
                  className="px-3 py-1 rounded-xl border border-[#e5e1d8] dark:border-[#2a2d39] hover:text-dash-orange hover:border-orange-300 transition-colors"
                >
                  Retry
                </button>
              </div>
            ) : !hasMore ? (
              <div className="py-4 text-center text-[11px] font-mono text-zinc-400 dark:text-zinc-500">
                No more results
              </div>
            ) : null}
          </div>
        )}
      </div>
    </div>
  );
}
