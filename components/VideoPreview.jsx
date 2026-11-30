'use client';

import React, { useState, useEffect, useMemo } from 'react';
import {
  MonitorPlay,
  Play,
  Film,
  Maximize2,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  FolderOpen,
  Sparkles,
  RefreshCw,
  Radio,
  HardDrive,
  CheckCircle2,
  AlertCircle,
} from 'lucide-react';

export function extractYouTubeId(rawUrl) {
  const val = (rawUrl || '').trim();
  if (!val) return null;
  try {
    const parsed = new URL(val);
    const host = parsed.hostname.replace(/^www\./, '').toLowerCase();
    if (host === 'youtu.be') {
      const id = parsed.pathname.split('/').filter(Boolean)[0];
      return id && id.length >= 6 ? id : null;
    }
    if (host.endsWith('youtube.com') || host.endsWith('youtube-nocookie.com')) {
      const vParam = parsed.searchParams.get('v');
      if (vParam) return vParam;
      const parts = parsed.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && ['shorts', 'embed', 'live', 'v'].includes(parts[0])) {
        return parts[1];
      }
    }
  } catch {
    // Not a valid URL
  }
  return null;
}

export function isWebUrl(val) {
  const s = (val || '').trim().toLowerCase();
  return s.startsWith('http://') || s.startsWith('https://');
}

export function isDirectMediaUrl(val) {
  const s = (val || '').trim().split('?')[0].toLowerCase();
  return /\.(mp4|webm|mov|m4v|ogg)$/.test(s);
}

export function buildLocalPreviewUrl(filePath) {
  if (!filePath) return '';
  return `/api/preview_video?path=${encodeURIComponent(filePath)}`;
}

export default function VideoPreview({
  url = '',
  proxy = '',
  selectedVideoMeta = null,
  ingestedSourcePath = '',
  completedData = null,
  isRunning = false,
  previewTab = 'source',
  setPreviewTab,
  onSelectLocalFile,
  onOpenSearch,
  onOpenTheater,
  onOpenExternal,
}) {
  const [isCollapsed, setIsCollapsed] = useState(false);
  // 'auto' | 'embed' | 'stream' | 'local'
  const [sourceMode, setSourceMode] = useState('auto');
  const [resolvingStream, setResolvingStream] = useState(false);
  const [resolvedStream, setResolvedStream] = useState(null);
  const [resolveError, setResolveError] = useState('');
  const [videoError, setVideoError] = useState('');

  const trimmedUrl = (url || '').trim();
  const ytId = useMemo(() => extractYouTubeId(trimmedUrl), [trimmedUrl]);
  const hasWebUrl = useMemo(() => isWebUrl(trimmedUrl), [trimmedUrl]);
  const hasDirectUrl = useMemo(() => isDirectMediaUrl(trimmedUrl), [trimmedUrl]);
  const hasLocalSource = Boolean(trimmedUrl && !hasWebUrl);
  const hasDubbed = Boolean(completedData?.outputPath || completedData?.downloadUrl);

  // Reset per-URL stream resolution when the input URL changes
  useEffect(() => {
    setResolvedStream(null);
    setResolveError('');
    setVideoError('');
    setSourceMode('auto');
  }, [trimmedUrl]);

  // Clear video error when switching tabs or modes
  useEffect(() => {
    setVideoError('');
  }, [previewTab, sourceMode, ingestedSourcePath]);

  const activeMode = useMemo(() => {
    if (previewTab === 'dubbed' && hasDubbed) return 'dubbed';
    if (sourceMode !== 'auto') return sourceMode;
    if (hasLocalSource) return 'local';
    if (hasDirectUrl) return 'stream';
    if (ytId) return 'embed';
    if (resolvedStream?.streamUrl) return 'stream';
    if (ingestedSourcePath) return 'local';
    return hasWebUrl ? 'web' : 'empty';
  }, [previewTab, hasDubbed, sourceMode, hasLocalSource, hasDirectUrl, ytId, resolvedStream, ingestedSourcePath, hasWebUrl]);

  const handleResolveStream = async () => {
    if (!trimmedUrl || resolvingStream) return;
    setResolvingStream(true);
    setResolveError('');
    setVideoError('');
    try {
      const res = await fetch('/api/resolve_preview', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: trimmedUrl, proxy: (proxy || '').trim() }),
      });
      const data = await res.json();
      if (data && data.stream_url) {
        setResolvedStream({
          streamUrl: data.stream_url,
          title: data.title || '',
          duration: data.duration || '',
          thumbnail: data.thumbnail || '',
        });
        setSourceMode('stream');
      } else {
        setResolveError((data && data.error) || 'Could not extract direct video stream.');
      }
    } catch (err) {
      setResolveError(err.message || 'Failed to resolve stream preview.');
    } finally {
      setResolvingStream(false);
    }
  };

  const dubbedSrc = useMemo(() => {
    if (!completedData) return '';
    if (completedData.outputPath) return buildLocalPreviewUrl(completedData.outputPath);
    if (completedData.downloadUrl) {
      const sep = completedData.downloadUrl.includes('?') ? '&' : '?';
      return `${completedData.downloadUrl}${sep}inline=1`;
    }
    return '';
  }, [completedData]);

  const localSourcePath = hasLocalSource ? trimmedUrl : ingestedSourcePath;
  const localSourceSrc = useMemo(() => buildLocalPreviewUrl(localSourcePath), [localSourcePath]);

  const displayTitle = useMemo(() => {
    if (activeMode === 'dubbed') {
      const name = completedData?.outputPath?.split(/[/\\]/).pop() || 'Dubbed Video';
      return name;
    }
    if (selectedVideoMeta?.title) return selectedVideoMeta.title;
    if (resolvedStream?.title) return resolvedStream.title;
    if (hasLocalSource) return trimmedUrl.split(/[/\\]/).pop() || trimmedUrl;
    if (trimmedUrl) return trimmedUrl;
    return 'No media selected';
  }, [activeMode, completedData, selectedVideoMeta, resolvedStream, hasLocalSource, trimmedUrl]);

  const displayDuration = useMemo(() => {
    if (activeMode === 'dubbed') return completedData?.duration || '';
    return selectedVideoMeta?.duration || resolvedStream?.duration || '';
  }, [activeMode, completedData, selectedVideoMeta, resolvedStream]);

  const posterUrl = selectedVideoMeta?.thumbnail || resolvedStream?.thumbnail || (ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : '');

  // Build theater payload for the active preview
  const handleOpenTheaterClick = () => {
    if (!onOpenTheater) return;
    if (activeMode === 'dubbed' && dubbedSrc) {
      onOpenTheater({
        title: displayTitle,
        subtitle: `Dubbed Output • ${completedData?.fileSize || ''}`,
        kind: 'video',
        src: dubbedSrc,
        externalPath: completedData?.outputPath,
        downloadUrl: completedData?.downloadUrl,
      });
      return;
    }
    if (activeMode === 'local' && localSourceSrc) {
      onOpenTheater({
        title: displayTitle,
        subtitle: 'Original Source Video (Local)',
        kind: 'video',
        src: localSourceSrc,
        poster: posterUrl,
        externalPath: localSourcePath,
      });
      return;
    }
    if (activeMode === 'stream' && (resolvedStream?.streamUrl || hasDirectUrl)) {
      onOpenTheater({
        title: displayTitle,
        subtitle: 'Online Direct Stream',
        kind: 'video',
        src: resolvedStream?.streamUrl || trimmedUrl,
        poster: posterUrl,
        externalUrl: trimmedUrl,
      });
      return;
    }
    if (activeMode === 'embed' && ytId) {
      onOpenTheater({
        title: displayTitle,
        subtitle: 'YouTube Source Preview',
        kind: 'youtube',
        ytId,
        externalUrl: trimmedUrl,
      });
    }
  };

  const canExpandTheater =
    (activeMode === 'dubbed' && Boolean(dubbedSrc)) ||
    (activeMode === 'local' && Boolean(localSourceSrc)) ||
    (activeMode === 'stream' && Boolean(resolvedStream?.streamUrl || hasDirectUrl)) ||
    (activeMode === 'embed' && Boolean(ytId));

  return (
    <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl shadow-sm overflow-hidden shrink-0 transition-colors duration-200">
      {/* Header Bar */}
      <div className="px-4 py-2.5 bg-[#faf9f5] dark:bg-[#121319] border-b border-[#ebe7df] dark:border-[#242630] flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-2.5 h-2.5 rounded-full bg-dash-orange shrink-0" />
          <span className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 whitespace-nowrap flex items-center gap-1.5">
            <MonitorPlay className="w-3.5 h-3.5 text-dash-orange" />
            Video Preview
          </span>

          {/* Source vs Dubbed Tabs */}
          <div className="flex items-center bg-white dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] rounded-xl p-0.5 text-[11px] font-semibold">
            <button
              type="button"
              onClick={() => setPreviewTab && setPreviewTab('source')}
              className={`px-2.5 py-0.5 rounded-lg transition-all ${
                previewTab !== 'dubbed' || !hasDubbed
                  ? 'bg-dash-orange text-white shadow-2xs'
                  : 'text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
              }`}
            >
              Source
            </button>
            <button
              type="button"
              disabled={!hasDubbed}
              onClick={() => setPreviewTab && setPreviewTab('dubbed')}
              className={`px-2.5 py-0.5 rounded-lg transition-all flex items-center gap-1 ${
                previewTab === 'dubbed' && hasDubbed
                  ? 'bg-emerald-500 text-white shadow-2xs'
                  : hasDubbed
                    ? 'text-zinc-600 dark:text-zinc-300 hover:text-emerald-600'
                    : 'text-zinc-300 dark:text-zinc-600 cursor-not-allowed'
              }`}
            >
              <span>Dubbed</span>
              {hasDubbed && <span className="w-1.5 h-1.5 rounded-full bg-current" />}
            </button>
          </div>

          {displayDuration && (
            <span className="hidden sm:inline-block px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-orange-50 dark:bg-orange-950/40 text-dash-orange border border-orange-200 dark:border-orange-900/50">
              {displayDuration}
            </span>
          )}
        </div>

        {/* Right Header Controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          {canExpandTheater && (
            <button
              type="button"
              onClick={handleOpenTheaterClick}
              className="px-2.5 py-1 rounded-xl text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 hover:text-zinc-900 dark:hover:text-white bg-white dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] hover:border-orange-300 transition-all flex items-center gap-1"
              title="Open Theater Preview"
            >
              <Maximize2 className="w-3 h-3 text-dash-orange" />
              <span className="hidden sm:inline">Theater</span>
            </button>
          )}

          {(trimmedUrl || completedData?.outputPath) && (
            <button
              type="button"
              onClick={() => {
                if (activeMode === 'dubbed' && completedData?.outputPath) {
                  onOpenExternal && onOpenExternal(completedData.outputPath, completedData.downloadUrl, false);
                } else if (hasWebUrl) {
                  window.open(trimmedUrl, '_blank');
                } else if (localSourcePath) {
                  onOpenExternal && onOpenExternal(localSourcePath, null, false);
                }
              }}
              className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white bg-white dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] transition-all"
              title="Open in External Player / Browser"
            >
              <ExternalLink className="w-3.5 h-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={() => setIsCollapsed((v) => !v)}
            className="p-1.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white bg-white dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] transition-all"
            title={isCollapsed ? 'Expand Preview' : 'Minimize Preview'}
          >
            {isCollapsed ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Body */}
      {!isCollapsed && (
        <div className="p-4 flex flex-col lg:flex-row gap-4 items-stretch">
          {/* Left: 16:9 Cinema Screen */}
          <div className="w-full lg:w-[400px] xl:w-[430px] aspect-video bg-[#0b0c10] rounded-xl overflow-hidden border border-[#242630] relative shrink-0 flex items-center justify-center shadow-inner">
            {activeMode === 'dubbed' && dubbedSrc ? (
              <video
                key={`dubbed-${dubbedSrc}`}
                src={dubbedSrc}
                controls
                playsInline
                preload="metadata"
                onError={() => setVideoError('Unable to decode dubbed video in embedded player. Try Open External.')}
                className="w-full h-full object-contain bg-black"
              />
            ) : activeMode === 'local' && localSourceSrc ? (
              <video
                key={`local-${localSourceSrc}`}
                src={localSourceSrc}
                controls
                playsInline
                preload="metadata"
                poster={posterUrl || undefined}
                onError={() => setVideoError('This local video codec may not be supported in Chromium. Try Open External.')}
                className="w-full h-full object-contain bg-black"
              />
            ) : activeMode === 'stream' && (resolvedStream?.streamUrl || hasDirectUrl) ? (
              <video
                key={`stream-${resolvedStream?.streamUrl || trimmedUrl}`}
                src={resolvedStream?.streamUrl || trimmedUrl}
                controls
                playsInline
                preload="metadata"
                poster={posterUrl || undefined}
                onError={() => setVideoError('Stream playback failed or expired. Click Refresh Stream or use Embed.')}
                className="w-full h-full object-contain bg-black"
              />
            ) : activeMode === 'embed' && ytId ? (
              <iframe
                key={`yt-${ytId}`}
                src={`https://www.youtube-nocookie.com/embed/${ytId}?rel=0&modestbranding=1`}
                title={displayTitle}
                className="w-full h-full border-0"
                allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                allowFullScreen
              />
            ) : activeMode === 'web' ? (
              <div className="relative w-full h-full flex flex-col items-center justify-center p-4 text-center">
                {posterUrl && (
                  <img
                    src={posterUrl}
                    alt={displayTitle}
                    className="absolute inset-0 w-full h-full object-cover opacity-30"
                  />
                )}
                <div className="relative z-10 space-y-2.5">
                  <div className="w-11 h-11 rounded-2xl bg-dash-orange/20 border border-dash-orange/40 text-dash-orange flex items-center justify-center mx-auto">
                    <Radio className="w-5 h-5" />
                  </div>
                  <div className="text-xs font-bold text-white">Online Stream Ready</div>
                  <button
                    type="button"
                    onClick={handleResolveStream}
                    disabled={resolvingStream}
                    className="px-3.5 py-1.5 rounded-xl text-xs font-bold bg-dash-orange hover:bg-orange-600 disabled:opacity-60 text-white inline-flex items-center gap-1.5 shadow-md shadow-orange-500/30 transition-all"
                  >
                    {resolvingStream ? (
                      <>
                        <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                        <span>Loading Stream...</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-3.5 h-3.5 fill-white" />
                        <span>Load Video Preview</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            ) : (
              /* Empty State */
              <div className="flex flex-col items-center justify-center text-center p-5 space-y-3">
                <div className="w-11 h-11 rounded-2xl bg-white/5 border border-white/10 text-dash-orange flex items-center justify-center">
                  <Film className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs font-bold text-zinc-200">No Video Loaded</div>
                  <p className="text-[11px] text-zinc-400 mt-0.5 max-w-[240px]">
                    Select a local video file, paste a link, or pick a drama to preview here.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onSelectLocalFile}
                    className="px-3 py-1.5 rounded-xl text-[11px] font-semibold bg-white/10 hover:bg-white/15 text-zinc-100 border border-white/10 flex items-center gap-1.5 transition-all"
                  >
                    <FolderOpen className="w-3.5 h-3.5 text-dash-orange" />
                    Browse File
                  </button>
                  <button
                    type="button"
                    onClick={onOpenSearch}
                    className="px-3 py-1.5 rounded-xl text-[11px] font-bold bg-dash-orange hover:bg-orange-600 text-white flex items-center gap-1.5 shadow-sm shadow-orange-500/25 transition-all"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    Find Drama
                  </button>
                </div>
              </div>
            )}

            {/* Video Error Overlay */}
            {videoError && (
              <div className="absolute inset-x-3 bottom-3 bg-red-950/90 border border-red-500/40 text-red-200 text-[11px] px-3 py-2 rounded-xl flex items-center gap-2 backdrop-blur-xs">
                <AlertCircle className="w-4 h-4 text-red-400 shrink-0" />
                <span className="flex-1">{videoError}</span>
              </div>
            )}
          </div>

          {/* Right: Metadata & Preview Source Switcher */}
          <div className="flex-1 min-w-0 flex flex-col justify-between space-y-3 py-0.5">
            <div className="space-y-2">
              <div className="flex items-center gap-2 flex-wrap">
                {activeMode === 'dubbed' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60">
                    <CheckCircle2 className="w-3 h-3" />
                    DUBBED KHMER OUTPUT
                  </span>
                ) : activeMode === 'local' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/50">
                    <HardDrive className="w-3 h-3" />
                    LOCAL MP4 PREVIEW
                  </span>
                ) : activeMode === 'embed' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-orange-50 dark:bg-orange-950/40 text-dash-orange border border-orange-200 dark:border-orange-900/50">
                    <Radio className="w-3 h-3" />
                    YOUTUBE EMBED
                  </span>
                ) : activeMode === 'stream' ? (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-orange-50 dark:bg-orange-950/40 text-dash-orange border border-orange-200 dark:border-orange-900/50">
                    <Radio className="w-3 h-3" />
                    DIRECT STREAM
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-zinc-100 dark:bg-zinc-800 text-zinc-500 dark:text-zinc-400">
                    STANDBY
                  </span>
                )}

                {isRunning && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-orange-50 dark:bg-orange-950/40 text-dash-orange border border-orange-200 dark:border-orange-900/50">
                    <span className="w-1.5 h-1.5 rounded-full bg-dash-orange animate-pulse" />
                    PIPELINE ACTIVE
                  </span>
                )}
              </div>

              <h3
                className="text-sm font-bold text-zinc-900 dark:text-white line-clamp-2 leading-snug"
                title={displayTitle}
              >
                {displayTitle}
              </h3>

              {(trimmedUrl || completedData?.outputPath) && (
                <p className="text-[11px] font-mono text-zinc-500 dark:text-zinc-400 truncate">
                  {activeMode === 'dubbed' ? completedData.outputPath : trimmedUrl}
                </p>
              )}

              {resolveError && (
                <div className="text-[11px] text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/50 rounded-xl px-2.5 py-1.5 font-mono">
                  {resolveError}
                </div>
              )}
            </div>

            {/* Playback Mode Controls for Source */}
            {previewTab !== 'dubbed' && trimmedUrl && (
              <div className="pt-2 border-t border-[#f0ece4] dark:border-[#242630] flex flex-wrap items-center gap-2">
                {ytId && (
                  <button
                    type="button"
                    onClick={() => setSourceMode('embed')}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-all ${
                      activeMode === 'embed'
                        ? 'bg-orange-50 dark:bg-orange-950/40 text-dash-orange border-orange-300 dark:border-orange-800'
                        : 'bg-[#faf9f5] dark:bg-[#1a1c24] text-zinc-600 dark:text-zinc-300 border-[#e5e1d8] dark:border-[#2a2d39] hover:text-zinc-900 dark:hover:text-white'
                    }`}
                  >
                    YouTube Embed
                  </button>
                )}

                {hasWebUrl && !hasDirectUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      if (resolvedStream?.streamUrl) {
                        setSourceMode('stream');
                      } else {
                        handleResolveStream();
                      }
                    }}
                    disabled={resolvingStream}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-all flex items-center gap-1 ${
                      activeMode === 'stream'
                        ? 'bg-orange-50 dark:bg-orange-950/40 text-dash-orange border-orange-300 dark:border-orange-800'
                        : 'bg-[#faf9f5] dark:bg-[#1a1c24] text-zinc-600 dark:text-zinc-300 border-[#e5e1d8] dark:border-[#2a2d39] hover:text-zinc-900 dark:hover:text-white'
                    }`}
                    title="Use direct MP4 stream if embed is blocked"
                  >
                    {resolvingStream && <RefreshCw className="w-3 h-3 animate-spin" />}
                    <span>Direct Stream</span>
                  </button>
                )}

                {ingestedSourcePath && hasWebUrl && (
                  <button
                    type="button"
                    onClick={() => setSourceMode('local')}
                    className={`px-2.5 py-1 rounded-xl text-[11px] font-semibold border transition-all flex items-center gap-1 ${
                      activeMode === 'local'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-300 dark:border-emerald-800'
                        : 'bg-[#faf9f5] dark:bg-[#1a1c24] text-zinc-600 dark:text-zinc-300 border-[#e5e1d8] dark:border-[#2a2d39] hover:text-zinc-900 dark:hover:text-white'
                    }`}
                    title="Play downloaded local copy from Stage 1"
                  >
                    <HardDrive className="w-3 h-3" />
                    <span>Downloaded File</span>
                  </button>
                )}
              </div>
            )}

            {/* Dubbed Output Info Footer */}
            {activeMode === 'dubbed' && completedData && (
              <div className="pt-2 border-t border-[#f0ece4] dark:border-[#242630] flex items-center justify-between text-[11px] font-mono text-zinc-500 dark:text-zinc-400">
                <span>Size: <strong className="text-zinc-800 dark:text-zinc-200">{completedData.fileSize}</strong></span>
                <span>Exported: <strong className="text-zinc-800 dark:text-zinc-200">{completedData.time}</strong></span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
