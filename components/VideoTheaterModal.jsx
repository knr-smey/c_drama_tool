'use client';

import React, { useEffect, useState } from 'react';
import { X, MonitorPlay, ExternalLink, Folder, AlertCircle } from 'lucide-react';

export default function VideoTheaterModal({
  media,
  onClose,
  onOpenExternal,
  onRevealPath,
}) {
  const [videoError, setVideoError] = useState('');

  useEffect(() => {
    setVideoError('');
  }, [media]);

  useEffect(() => {
    if (!media) return;
    const handleKey = (e) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [media, onClose]);

  if (!media) return null;

  return (
    <div
      className="fixed inset-0 bg-black/75 backdrop-blur-xs z-50 flex items-center justify-center p-4 sm:p-6 select-none"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-3xl shadow-2xl overflow-hidden flex flex-col transition-colors duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-3.5 border-b border-[#ebe7df] dark:border-[#242630] bg-[#faf9f5] dark:bg-[#121319] flex items-center justify-between gap-4">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-dash-orange text-white flex items-center justify-center shrink-0 shadow-sm shadow-orange-500/25">
              <MonitorPlay className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-zinc-900 dark:text-white truncate">
                {media.title || 'Video Preview'}
              </h3>
              {media.subtitle && (
                <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
                  {media.subtitle}
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {media.externalPath && onRevealPath && (
              <button
                type="button"
                onClick={() => onRevealPath(media.externalPath)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#1a1c24] hover:bg-zinc-100 dark:hover:bg-[#252836] text-zinc-700 dark:text-zinc-300 border border-[#e5e1d8] dark:border-[#2a2d39] flex items-center gap-1.5 transition-colors"
              >
                <Folder className="w-3.5 h-3.5 text-dash-orange" />
                <span>Reveal</span>
              </button>
            )}

            {(media.externalPath || media.externalUrl || media.downloadUrl) && (
              <button
                type="button"
                onClick={() => {
                  if (media.externalPath && onOpenExternal) {
                    onOpenExternal(media.externalPath, media.downloadUrl);
                  } else if (media.externalUrl) {
                    window.open(media.externalUrl, '_blank');
                  } else if (media.downloadUrl) {
                    window.open(media.downloadUrl, '_blank');
                  }
                }}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-white dark:bg-[#1a1c24] hover:bg-zinc-100 dark:hover:bg-[#252836] text-zinc-700 dark:text-zinc-300 border border-[#e5e1d8] dark:border-[#2a2d39] flex items-center gap-1.5 transition-colors"
              >
                <ExternalLink className="w-3.5 h-3.5 text-dash-orange" />
                <span>Open External</span>
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="p-1.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-xl hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
              title="Close (Esc)"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Stage */}
        <div className="relative aspect-video w-full bg-black flex items-center justify-center">
          {media.kind === 'youtube' && media.ytId ? (
            <iframe
              src={`https://www.youtube-nocookie.com/embed/${media.ytId}?autoplay=1&rel=0&modestbranding=1`}
              title={media.title || 'YouTube Preview'}
              className="w-full h-full border-0"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
            />
          ) : (
            <video
              key={media.src}
              src={media.src}
              poster={media.poster || undefined}
              controls
              autoPlay
              playsInline
              onError={() =>
                setVideoError('Embedded player could not decode this video format. Use "Open External" to play in your system media player.')
              }
              className="w-full h-full object-contain bg-black"
            />
          )}

          {videoError && (
            <div className="absolute bottom-4 inset-x-4 max-w-xl mx-auto bg-red-950/90 border border-red-500/40 text-red-200 text-xs px-4 py-2.5 rounded-xl flex items-center gap-2">
              <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
              <span>{videoError}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
