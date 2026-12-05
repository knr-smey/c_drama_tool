'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Mic, Type, ZoomIn, ZoomOut } from 'lucide-react';
import { formatClock } from '@/lib/subtitles';

const TICK_STEPS = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 1200, 1800];
const MAX_ZOOM = 64;

const Track = React.memo(function Track({ segments, duration, color, showText }) {
  return (
    <div className="relative h-9 border-t border-[#e5e1d8] dark:border-[#2a2d39]">
      {segments.map((s) => (
        <div
          key={s.id}
          title={s.km_text || s.text}
          className={`absolute inset-y-1 overflow-hidden whitespace-nowrap rounded-sm border text-[10px] leading-6 ${color}`}
          style={{ left: `${(s.start / duration) * 100}%`, width: `${((s.end - s.start) / duration) * 100}%` }}
        >
          {showText && <span className="px-1">{s.km_text || s.text}</span>}
        </div>
      ))}
    </div>
  );
});

export default function SubtitleTimeline({ segments, videoEl, onSeek }) {
  const scrollRef = useRef(null);
  const [time, setTime] = useState(0);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [zoom, setZoom] = useState(1);

  useEffect(() => {
    const sync = () => {
      setTime(videoEl?.currentTime || 0);
      setMediaDuration(Number.isFinite(videoEl?.duration) ? videoEl.duration : 0);
    };
    sync();
    if (!videoEl) return undefined;
    const events = ['timeupdate', 'seeked', 'durationchange'];
    events.forEach((name) => videoEl.addEventListener(name, sync));
    return () => events.forEach((name) => videoEl.removeEventListener(name, sync));
  }, [videoEl]);

  const lastEnd = segments.length ? segments[segments.length - 1].end : 0;
  const duration = Math.max(mediaDuration, lastEnd) || 60;

  const ticks = useMemo(() => {
    const target = duration / (10 * zoom);
    const step = TICK_STEPS.find((s) => s >= target) || Math.ceil(target / 3600) * 3600;
    return Array.from({ length: Math.ceil(duration / step) }, (_, i) => i * step);
  }, [duration, zoom]);

  const voiced = useMemo(() => segments.filter((s) => s.status === 'voiced'), [segments]);

  // Keep the playhead visible when zoomed in
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || zoom === 1) return;
    const x = (time / duration) * el.scrollWidth;
    if (x < el.scrollLeft || x > el.scrollLeft + el.clientWidth) el.scrollLeft = x - el.clientWidth / 4;
  }, [time, duration, zoom]);

  const handleClick = (e) => {
    const rect = e.currentTarget.getBoundingClientRect();
    onSeek(((e.clientX - rect.left) / rect.width) * duration);
  };

  const zoomButton = 'p-1 rounded text-zinc-600 dark:text-zinc-400 hover:text-dash-orange disabled:opacity-30';

  return (
    <div className="shrink-0 bg-white dark:bg-[#15161e] border border-[#e5e1d8] dark:border-[#2a2d39] rounded-2xl shadow-sm overflow-hidden font-mono">
      <div className="flex items-center gap-3 px-3 py-1.5 bg-[#faf9f5] dark:bg-[#121319] border-b border-[#e5e1d8] dark:border-[#2a2d39] text-[11px]">
        <h2 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">Timeline</h2>
        <span className="rounded border border-[#e5e1d8] dark:border-[#2a2d39] px-2 py-0.5 text-zinc-700 dark:text-zinc-300">
          {formatClock(time, true)} / {formatClock(Math.max(mediaDuration, lastEnd), true)}
        </span>
        <div className="ml-auto flex items-center gap-1">
          <button type="button" aria-label="Zoom out" className={zoomButton} disabled={zoom === 1} onClick={() => setZoom(zoom / 2)}>
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <button type="button" className="px-1.5 font-bold text-dash-orange" onClick={() => setZoom(1)}>FIT</button>
          <button type="button" aria-label="Zoom in" className={zoomButton} disabled={zoom === MAX_ZOOM} onClick={() => setZoom(zoom * 2)}>
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="flex">
        <div className="w-9 shrink-0 border-r border-[#e5e1d8] dark:border-[#2a2d39] pt-5">
          <div className="grid h-9 place-items-center" title="Subtitles"><Type className="w-3.5 h-3.5 text-dash-orange" /></div>
          <div className="grid h-9 place-items-center" title="Khmer voiceover"><Mic className="w-3.5 h-3.5 text-emerald-500" /></div>
        </div>
        <div ref={scrollRef} className="flex-1 min-w-0 overflow-x-auto overflow-y-hidden">
          <div
            onClick={handleClick}
            className={`relative overflow-hidden ${videoEl ? 'cursor-pointer' : ''}`}
            style={{ width: `${zoom * 100}%` }}
          >
            <div className="relative h-5">
              {ticks.map((t) => (
                <span
                  key={t}
                  className="absolute inset-y-0 border-l border-[#e5e1d8] dark:border-[#2a2d39] pl-1 text-[9px] leading-5 text-zinc-500 dark:text-zinc-400"
                  style={{ left: `${(t / duration) * 100}%` }}
                >
                  {formatClock(t, t % 1 !== 0)}
                </span>
              ))}
            </div>
            <Track segments={segments} duration={duration} showText color="border-dash-orange/50 bg-dash-orange/15 text-zinc-800 dark:text-orange-100 font-sans" />
            <Track segments={voiced} duration={duration} color="border-emerald-500/50 bg-emerald-500/25" />
            <div
              className="pointer-events-none absolute inset-y-0 w-0.5 bg-rose-500"
              style={{ left: `${Math.min(100, (time / duration) * 100)}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
