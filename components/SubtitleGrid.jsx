'use client';

import React, { useEffect, useMemo, useRef } from 'react';
import { Captions, Download, Terminal, XCircle, Zap } from 'lucide-react';
import { STATUS_GROUP, formatClock, toSrt, translatedSegments } from '@/lib/subtitles';

const STATUS_LABEL = {
  transcribed: 'Pending',
  translated: 'Translated',
  untranslated: 'No translation',
  voiced: 'Voiced',
  voice_failed: 'Voice failed',
};

const STATUS_STYLE = {
  pending: 'text-amber-700 dark:text-amber-300 border-amber-400/30 bg-amber-400/10',
  success: 'text-emerald-700 dark:text-emerald-300 border-emerald-400/30 bg-emerald-400/10',
  failed: 'text-rose-700 dark:text-rose-300 border-rose-400/30 bg-rose-400/10',
};

const VOICES = [
  { id: 'km-KH-PisethNeural', label: 'Male', on: 'border-dash-orange bg-dash-orange/10 text-dash-orange' },
  { id: 'km-KH-SreymomNeural', label: 'Female', on: 'border-dash-orange bg-dash-orange/10 text-dash-orange' },
];

const COLUMNS = 'grid grid-cols-[32px_64px_minmax(0,1fr)_minmax(0,1.2fr)_108px] gap-3 px-3';

const Row = React.memo(function Row({ seg, isActive, onSeek }) {
  const group = STATUS_GROUP[seg.status] || 'pending';
  return (
    <button
      type="button"
      data-row={seg.id}
      onClick={() => onSeek(seg.start)}
      title="Jump to this line in the video"
      className={`${COLUMNS} w-full items-start py-2 text-left border-b border-b-[#ebe7df] dark:border-b-[#242630] border-l-2 hover:bg-dash-orange/5 ${
        isActive ? 'border-l-dash-orange bg-dash-orange/10' : 'border-l-transparent'
      }`}
    >
      <span className="font-mono text-[11px] leading-5 text-zinc-500 dark:text-zinc-400">{seg.id + 1}</span>
      <span className="font-mono text-[11px] leading-5 text-dash-orange/80">
        {formatClock(seg.start, true)}
        <span className="block text-zinc-500 dark:text-zinc-400">{formatClock(seg.end, true)}</span>
      </span>
      <span className="text-xs leading-5 text-zinc-600 dark:text-zinc-400 break-words">{seg.text}</span>
      <span className="text-[13px] leading-6 text-zinc-900 dark:text-zinc-100 break-words">
        {seg.status === 'untranslated' ? '' : seg.km_text}
      </span>
      <span className={`justify-self-start rounded border px-1.5 py-0.5 font-mono text-[10px] ${STATUS_STYLE[group]}`}>
        {STATUS_LABEL[seg.status] || seg.status}
      </span>
    </button>
  );
});

export default function SubtitleGrid({
  segments,
  activeId,
  isRunning,
  voice,
  setVoice,
  view,
  setView,
  logPanel,
  onSeek,
  onStart,
  onCancel,
}) {
  const listRef = useRef(null);
  const hoveringRef = useRef(false);

  const counts = useMemo(() => {
    const c = { pending: 0, success: 0, failed: 0 };
    segments.forEach((s) => { c[STATUS_GROUP[s.status] || 'pending'] += 1; });
    return c;
  }, [segments]);

  // Follow the line being processed, unless the user is reading the list
  useEffect(() => {
    if (!isRunning || activeId === null || hoveringRef.current) return;
    listRef.current?.querySelector(`[data-row="${activeId}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [activeId, isRunning]);

  const handleExportSrt = () => {
    const href = URL.createObjectURL(new Blob([toSrt(segments)], { type: 'application/x-subrip' }));
    const link = document.createElement('a');
    link.href = href;
    link.download = 'khmer-subtitles.srt';
    link.click();
    setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const toolButton =
    'flex items-center gap-1.5 rounded border border-[#e5e1d8] dark:border-[#2a2d39] bg-white dark:bg-[#1a1c24] px-3 py-1.5 text-zinc-800 dark:text-zinc-200 enabled:hover:border-dash-orange/60 disabled:opacity-40 disabled:cursor-not-allowed';

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-white dark:bg-[#15161e] border border-[#e5e1d8] dark:border-[#2a2d39] rounded-2xl shadow-sm overflow-hidden">
      <div className="shrink-0 flex items-center gap-3 px-3 py-2 bg-[#faf9f5] dark:bg-[#121319] border-b border-[#e5e1d8] dark:border-[#2a2d39] font-mono text-[11px]">
        <h2 className="shrink-0 text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100">Subtitle Data Grid</h2>
        <div className="min-w-0 truncate rounded border border-[#e5e1d8] dark:border-[#2a2d39] px-2 py-1 text-[10px] uppercase text-zinc-600 dark:text-zinc-400">
          Total: <b className="text-dash-orange">{segments.length}</b>
          {' | '}Success: <b className="text-emerald-700 dark:text-emerald-300">{counts.success}</b>
          {' | '}Pending: <b className="text-amber-700 dark:text-amber-300">{counts.pending}</b>
          {counts.failed > 0 && <>{' | '}Failed: <b className="text-rose-700 dark:text-rose-300">{counts.failed}</b></>}
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          <span className="text-zinc-500 dark:text-zinc-400 uppercase">Voice:</span>
          {VOICES.map((v) => (
            <button
              key={v.id}
              type="button"
              disabled={isRunning}
              aria-pressed={voice === v.id}
              onClick={() => setVoice(v.id)}
              className={`rounded border px-2.5 py-1 font-bold uppercase disabled:cursor-not-allowed ${
                voice === v.id ? v.on : 'border-[#e5e1d8] dark:border-[#2a2d39] text-zinc-500 dark:text-zinc-400 enabled:hover:text-zinc-800 dark:enabled:hover:text-zinc-200'
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>
      </div>

      {view === 'log' ? (
        logPanel
      ) : segments.length === 0 ? (
        <div className="flex-1 min-h-0 flex flex-col items-center justify-center gap-3 p-4 text-center font-mono text-[11px] uppercase tracking-wide text-zinc-600 dark:text-zinc-400">
          <span className="grid h-11 w-11 place-items-center rounded-lg border border-[#e5e1d8] dark:border-[#2a2d39] bg-white dark:bg-[#1a1c24]">
            <Captions className="w-5 h-5 text-dash-orange" />
          </span>
          {isRunning
            ? 'Lines will show here soon. Please wait.'
            : 'No subtitle lines yet. Load a video and start dubbing.'}
        </div>
      ) : (
        <>
          <div className={`${COLUMNS} shrink-0 border-l-2 border-l-transparent py-1.5 border-b border-b-[#ebe7df] dark:border-b-[#242630] font-mono text-[10px] uppercase text-zinc-500 dark:text-zinc-400`}>
            <span>#</span><span>Time</span><span>Original</span><span>Khmer</span><span>Status</span>
          </div>
          <div
            ref={listRef}
            onMouseEnter={() => { hoveringRef.current = true; }}
            onMouseLeave={() => { hoveringRef.current = false; }}
            className="flex-1 min-h-0 overflow-y-auto"
          >
            {segments.map((seg) => (
              <Row key={seg.id} seg={seg} isActive={isRunning && seg.id === activeId} onSeek={onSeek} />
            ))}
          </div>
        </>
      )}

      <div className="shrink-0 flex items-center gap-2 px-3 py-2 bg-[#faf9f5] dark:bg-[#121319] border-t border-[#e5e1d8] dark:border-[#2a2d39] font-mono text-[11px] font-bold uppercase">
        <button type="button" className={toolButton} onClick={() => setView(view === 'log' ? 'grid' : 'log')}>
          {view === 'log' ? <Captions className="w-3.5 h-3.5 text-dash-orange" /> : <Terminal className="w-3.5 h-3.5 text-dash-orange" />}
          {view === 'log' ? 'Subtitles' : 'Activity log'}
        </button>
        <button
          type="button"
          className={toolButton}
          disabled={translatedSegments(segments).length === 0}
          onClick={handleExportSrt}
        >
          <Download className="w-3.5 h-3.5 text-dash-orange" />
          Export SRT
        </button>

        <div className="ml-auto flex items-center gap-2">
          {isRunning && (
            <button
              type="button"
              onClick={onCancel}
              className="flex items-center gap-1.5 rounded border border-rose-400/50 px-3 py-1.5 text-rose-700 dark:text-rose-300 hover:bg-rose-400/10"
            >
              <XCircle className="w-3.5 h-3.5" />
              Cancel
            </button>
          )}
          <button
            type="button"
            onClick={onStart}
            disabled={isRunning}
            className="flex items-center gap-1.5 rounded bg-dash-orange px-4 py-1.5 text-white shadow-md shadow-orange-500/30 enabled:hover:bg-orange-600 disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Zap className={`w-3.5 h-3.5 ${isRunning ? 'animate-pulse' : ''}`} />
            {isRunning ? 'Processing...' : 'Start dubbing'}
          </button>
        </div>
      </div>
    </div>
  );
}
