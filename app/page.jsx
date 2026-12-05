'use client';

import React, { useState, useEffect, useCallback } from 'react';
import Sidebar from '@/components/Sidebar';
import Header from '@/components/Header';
import VoiceSelection from '@/components/VoiceSelection';
import EngineParameters from '@/components/EngineParameters';
import PipelineProgress from '@/components/PipelineProgress';
import SubtitleGrid from '@/components/SubtitleGrid';
import SubtitleTimeline from '@/components/SubtitleTimeline';
import TerminalMonitor from '@/components/TerminalMonitor';
import SuccessBanner from '@/components/SuccessBanner';
import MovieSearchModal from '@/components/MovieSearchModal';
import VideoPreview, { buildLocalPreviewUrl, extractYouTubeId } from '@/components/VideoPreview';
import VideoTheaterModal from '@/components/VideoTheaterModal';
import EpisodeSplitModal from '@/components/EpisodeSplitModal';
import EpisodePicker from '@/components/EpisodePicker';

// Views
import MovieExplorerView from '@/components/views/MovieExplorerView';
import MediaLibraryView from '@/components/views/MediaLibraryView';
import EpisodesView from '@/components/views/EpisodesView';
import SettingsView from '@/components/views/SettingsView';

import { upsertSegment } from '@/lib/subtitles';
import { friendlyError, stepLabel } from '@/lib/messages';

export default function Home() {
  // Theme State ('light' | 'dark')
  const [theme, setTheme] = useState('dark');

  // Navigation State
  const [activeTab, setActiveTab] = useState('editor'); // 'editor' | 'search' | 'library' | 'settings'

  // Parameters State
  const [url, setUrl] = useState('');
  const [voice, setVoice] = useState('km-KH-PisethNeural');
  const [vocalEnhancer, setVocalEnhancer] = useState('studio_human');
  const [voiceEngine, setVoiceEngine] = useState('edge'); // 'edge' | 'gemini'
  const [whisperModel, setWhisperModel] = useState('base');
  const [speechRate, setSpeechRate] = useState('+0%');
  const [audioDelay, setAudioDelay] = useState(250);
  const [geminiKey, setGeminiKey] = useState('');
  const [remuxMode, setRemuxMode] = useState('duck');
  const [proxy, setProxy] = useState('');
  const [cookiesFile, setCookiesFile] = useState('');
  const [selectedVideoMeta, setSelectedVideoMeta] = useState(null);

  // Two-phase flow: download -> split modal -> pick episode -> dub
  const [preparedSource, setPreparedSource] = useState(null);
  const [episodes, setEpisodes] = useState([]);
  const [selectedEpisodeIndex, setSelectedEpisodeIndex] = useState(-1);
  const [splitModalOpen, setSplitModalOpen] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [isSplitting, setIsSplitting] = useState(false);
  const [libraryRefreshKey, setLibraryRefreshKey] = useState(0);

  // Runtime Pipeline State
  const [isRunning, setIsRunning] = useState(false);
  const [systemStatus, setSystemStatus] = useState('Ready');
  const [currentStage, setCurrentStage] = useState(0);
  const [stageBadge, setStageBadge] = useState('Ready');
  const [stageHeadline, setStageHeadline] = useState('Add a video to start.');
  const [progressPct, setProgressPct] = useState(0);
  const [completedData, setCompletedData] = useState(null);
  const [ingestedSourcePath, setIngestedSourcePath] = useState('');
  const [previewTab, setPreviewTab] = useState('source');
  const [theaterMedia, setTheaterMedia] = useState(null);
  const [logs, setLogs] = useState([]);
  const [autoScroll, setAutoScroll] = useState(true);

  // Subtitle Workspace State
  const [segments, setSegments] = useState([]);
  const [activeSegmentId, setActiveSegmentId] = useState(null);
  const [gridView, setGridView] = useState('grid'); // 'grid' | 'log'
  const [videoEl, setVideoEl] = useState(null); // the preview's <video>, when it has one

  // Quick Modal State
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Load saved theme on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const savedTheme = localStorage.getItem('somraiylg_theme') || 'dark';
      setTheme(savedTheme);
      if (savedTheme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    }
  }, []);

  const handleToggleTheme = () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    if (typeof window !== 'undefined') {
      localStorage.setItem('somraiylg_theme', nextTheme);
      if (nextTheme === 'dark') {
        document.documentElement.classList.add('dark');
      } else {
        document.documentElement.classList.remove('dark');
      }
    }
  };

  // Load saved AI Key from localStorage on mount
  useEffect(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('gemini_api_key');
      if (saved) setGeminiKey(saved);
      setVoiceEngine(localStorage.getItem('voice_engine') || 'edge');
      const savedCookies = localStorage.getItem('ytdlp_cookies_file') || '';
      if (savedCookies) setCookiesFile(savedCookies);
    }
  }, []);

  // Persist the chosen YouTube cookies.txt path
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('ytdlp_cookies_file', cookiesFile.trim());
    }
  }, [cookiesFile]);

  // Save AI Key whenever it changes
  useEffect(() => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('gemini_api_key', geminiKey.trim());
    }
  }, [geminiKey]);

  // OpenRouter, OpenAI (sk-) and Groq (gsk_) keys work for translation but not for the Gemini voice
  const hasGoogleKey = Boolean(geminiKey.trim()) && !/^(sk-|gsk_)/.test(geminiKey.trim());

  const handleVoiceEngineChange = (engine) => {
    setVoiceEngine(engine);
    localStorage.setItem('voice_engine', engine);
  };

  // Connect to SSE event stream
  useEffect(() => {
    if (typeof window === 'undefined') return;

    let eventSource = null;
    try {
      eventSource = new EventSource('/api/events');

      eventSource.addEventListener('onEngineUpdate', (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data.progress !== undefined) {
            setProgressPct(Math.min(100, Math.max(0, Math.round(data.progress))));
          }
          if (data.stage) {
            setCurrentStage(parseInt(data.stage, 10));
          }
          if (data.stage_name === 'Error') {
            setStageBadge('Error');
            setStageHeadline(friendlyError(data.message));
          } else if (data.stage_name === 'Cancelled') {
            setStageBadge('Cancelled');
            setStageHeadline('You stopped the dubbing.');
          } else {
            if (data.stage) setStageBadge(stepLabel(data.stage));
            if (data.message) setStageHeadline(data.message);
          }
          if (data.segment) {
            setSegments((prev) => upsertSegment(prev, data.segment));
            setActiveSegmentId(data.segment.id);
          }
          if (data.log) {
            appendLog(data.log.level || 'INFO', data.log.text || '', data.log.khmer || null, false);
          }
        } catch (err) {
          console.error('Error handling SSE onEngineUpdate:', err);
        }
      });

      eventSource.addEventListener('onSourceReady', (e) => {
        try {
          const data = JSON.parse(e.data);
          if (data && data.source_path) {
            setIngestedSourcePath(data.source_path);
          }
        } catch (err) {
          console.error('Error handling SSE onSourceReady:', err);
        }
      });

      eventSource.addEventListener('onSourcePrepared', (e) => {
        try {
          const data = JSON.parse(e.data);
          setIsPreparing(false);
          setIsRunning(false);
          setSystemStatus('Ready');
          setProgressPct(0);
          setCurrentStage(1);
          setStageBadge('Ready');
          setPreparedSource(data);
          setEpisodes([]);
          setSelectedEpisodeIndex(-1);
          setIngestedSourcePath(data.source_path || '');
          if (data.source_path) setUrl(data.source_path);
          appendLog('SUCCESS', `Video downloaded: ${data.title || data.source_path}`);
          setSplitModalOpen(true);
          setStageHeadline('Download complete. Split it into episodes?');
        } catch (err) {
          console.error('Error handling SSE onSourcePrepared:', err);
        }
      });

      eventSource.addEventListener('onPrepareError', (e) => {
        try {
          const data = JSON.parse(e.data);
          setIsPreparing(false);
          setIsRunning(false);
          setSystemStatus('Ready');
          setStageBadge('Error');
          setStageHeadline(friendlyError(data.error));
          appendLog('ERROR', friendlyError(data.error));
          // Keep the technical reason in the log so failures can be diagnosed.
          if (data.error && friendlyError(data.error) !== data.error) {
            appendLog('INFO', `Details: ${String(data.error).split('\n')[0].slice(0, 400)}`, null, false);
          }
        } catch (err) {
          console.error('Error handling SSE onPrepareError:', err);
        }
      });

      eventSource.addEventListener('onJobComplete', (e) => {
        try {
          const data = JSON.parse(e.data);
          const episodeList = Array.isArray(data.outputs)
            ? data.outputs.map((o) => ({
                outputPath: o.output_path || '',
                downloadUrl: o.download_url || '',
                fileSize: o.file_size || 'N/A',
                duration: o.duration || 'N/A',
                title: o.title || o.filename || 'Episode',
              }))
            : [];

          setProgressPct(100);
          setCurrentStage(6);
          setStageBadge('Done');
          setStageHeadline(
            episodeList.length > 1
              ? `Your ${episodeList.length} Khmer episodes are ready! ${data.note || ''}`
              : `Your Khmer video is ready! ${data.note || ''}`
          );
          setIsRunning(false);
          setSystemStatus('Ready');

          const completed = {
            outputPath: data.output_path || '',
            downloadUrl: data.download_url || '',
            fileSize: data.file_size || 'N/A',
            duration: data.duration || 'N/A',
            time: new Date().toLocaleTimeString(),
            outputs: episodeList,
          };
          setCompletedData(completed);
          setPreviewTab('dubbed');
          if (episodeList.length > 1) {
            appendLog('SUCCESS', `Dubbing complete! ${episodeList.length} episodes saved to the output folder.`);
          } else {
            appendLog('SUCCESS', `Dubbing complete! File saved at: ${completed.outputPath}`);
          }

          // Fill in any lines missed while the event stream was disconnected
          fetch('/api/status')
            .then((res) => (res.ok ? res.json() : null))
            .then((status) => {
              if (status?.segments?.length) setSegments(status.segments);
            })
            .catch(() => {});
        } catch (err) {
          console.error('Error handling SSE onJobComplete:', err);
        }
      });

      eventSource.addEventListener('onJobError', (e) => {
        try {
          const data = JSON.parse(e.data);
          setIsRunning(false);
          setSystemStatus('Ready');
          setStageBadge('Error');
          setStageHeadline(friendlyError(data.error));
          appendLog('ERROR', friendlyError(data.error), null, false);
          if (data.error && friendlyError(data.error) !== data.error) {
            appendLog('INFO', `Details: ${String(data.error).split('\n')[0].slice(0, 400)}`, null, false);
          }
        } catch (err) {
          console.error('Error handling SSE onJobError:', err);
        }
      });

      eventSource.addEventListener('onJobCancelled', (e) => {
        try {
          const data = JSON.parse(e.data);
          setIsRunning(false);
          setSystemStatus('Ready');
          setStageBadge('Cancelled');
          setProgressPct(0);
          setCurrentStage(0);
          setStageHeadline('You stopped the dubbing.');
        } catch (err) {
          console.error('Error handling SSE onJobCancelled:', err);
        }
      });
    } catch (err) {
      console.warn('SSE connection unavailable:', err);
    }

    // Sync active backend job status on mount / HMR reload
    fetch('/api/status')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (data && data.is_running) {
          setIsRunning(true);
          setSystemStatus('Processing');
          if (data.stage) setCurrentStage(parseInt(data.stage, 10));
          if (data.stage) setStageBadge(stepLabel(data.stage));
          if (data.message) setStageHeadline(data.message);
          if (data.progress !== undefined) {
            setProgressPct(Math.min(100, Math.max(0, Math.round(data.progress))));
          }
          if (data.source_path) setIngestedSourcePath(data.source_path);
          if (data.segments) setSegments(data.segments);
        }
      })
      .catch(() => {});

    return () => {
      if (eventSource) eventSource.close();
    };
  }, []);

  // Reset source preview state when user loads a new input source
  useEffect(() => {
    setIngestedSourcePath('');
    setPreviewTab('source');
    if (!isRunning) setSegments([]);
  }, [url]);

  const appendLog = (level, message, khmerText = null, openOnError = true) => {
    const now = new Date();
    const time = now.toTimeString().split(' ')[0];
    setLogs((prev) => [...prev, { time, level, message, khmerText }]);
    // Pipeline errors already show in the progress panel; open the log for the rest
    if (level === 'ERROR' && openOnError) setGridView('log');
  };

  const handleSeek = useCallback((seconds) => {
    if (videoEl) videoEl.currentTime = seconds;
  }, [videoEl]);

  // Pipeline Actions
  const resetPreparedFlow = () => {
    setPreparedSource(null);
    setEpisodes([]);
    setSelectedEpisodeIndex(-1);
    setSplitModalOpen(false);
    setIsPreparing(false);
    setIsSplitting(false);
  };

  // Phase 1: download the selected video so it can be reviewed / split.
  const handlePrepare = async (sourceUrl) => {
    const target = (sourceUrl ?? url).trim();
    if (!target) {
      appendLog('ERROR', 'Please choose a video first.');
      return;
    }

    resetPreparedFlow();
    setIsPreparing(true);
    setIsRunning(true);
    setSystemStatus('Processing');
    setProgressPct(0);
    setCurrentStage(1);
    setStageBadge('Downloading');
    setStageHeadline('Downloading video...');
    setCompletedData(null);
    setSegments([]);
    setActiveSegmentId(null);
    setGridView('grid');
    setPreviewTab('source');
    appendLog('INFO', `Downloading for review: ${target}`);

    try {
      const res = await fetch('/api/prepare_source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: target, proxy: proxy.trim(), cookies_file: cookiesFile.trim() }),
      });
      const data = await res.json();
      if (data && data.error) {
        appendLog('ERROR', data.error);
        setIsPreparing(false);
        setIsRunning(false);
        setSystemStatus('Ready');
      }
    } catch (err) {
      appendLog('ERROR', `Download failed: ${err.message || err}`);
      setIsPreparing(false);
      setIsRunning(false);
      setSystemStatus('Ready');
    }
  };

  // Phase 2: dub a specific local source (full movie or one episode).
  const startDub = async (sourcePath, title = '') => {
    if (!sourcePath) {
      appendLog('ERROR', 'Please choose a video first.');
      return;
    }
    if (voiceEngine === 'gemini' && !hasGoogleKey) {
      appendLog('ERROR', 'The natural voice needs a Google Gemini key. Add the key, or change Voice Type to Standard.');
      return;
    }

    const payload = {
      url: sourcePath,
      title,
      voice_engine: voiceEngine,
      voice,
      whisper_model: whisperModel,
      speech_rate: speechRate,
      remux_mode: remuxMode,
      proxy: proxy.trim(),
      cookies_file: cookiesFile.trim(),
      gemini_api_key: geminiKey.trim(),
      audio_delay_ms: audioDelay,
      production_mode: 'direct',
      vocal_enhancer: vocalEnhancer,
      split_episodes: false,
    };

    setSplitModalOpen(false);
    setIsSplitting(false);
    setIsRunning(true);
    setSystemStatus('Processing');
    setProgressPct(0);
    setCurrentStage(1);
    setStageBadge('Starting');
    setStageHeadline('Please wait...');
    setCompletedData(null);
    setSegments([]);
    setActiveSegmentId(null);
    setGridView('grid');
    setIngestedSourcePath('');
    setPreviewTab('source');

    appendLog('INFO', `Starting dubbing for: ${title || payload.url}`);
    appendLog('INFO', `Voice: ${voice} [${vocalEnhancer}] | Model: ${whisperModel}`);

    try {
      const res = await fetch('/api/start_pipeline', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data && data.error) {
        appendLog('ERROR', data.error);
        if (data.already_running || String(data.error).toLowerCase().includes('already in progress')) {
          setIsRunning(true);
          setSystemStatus('Processing');
        } else {
          setIsRunning(false);
          setSystemStatus('Ready');
        }
      }
    } catch (err) {
      appendLog('ERROR', `API dispatch failed: ${err.message || err}`);
      setIsRunning(false);
      setSystemStatus('Ready');
    }
  };

  const handleSplitEpisodes = async () => {
    if (!preparedSource?.source_path) {
      appendLog('ERROR', 'Download the video first before splitting.');
      return;
    }
    setIsSplitting(true);
    setIsRunning(true);
    setSystemStatus('Processing');
    setStageBadge('Splitting');
    setStageHeadline('Splitting into episodes...');
    setProgressPct(0);
    appendLog('INFO', 'Splitting video into 5–12 minute episodes...');

    try {
      const res = await fetch('/api/split_episodes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          source_path: preparedSource.source_path,
          title: preparedSource.title || '',
          item_dir: preparedSource.item_dir || '',
          min_minutes: 5,
          max_minutes: 12,
        }),
      });
      const data = await res.json();
      if (data && data.error) {
        appendLog('ERROR', data.error);
        return;
      }
      setEpisodes(data.episodes || []);
      setSelectedEpisodeIndex(-1);
      setSplitModalOpen(false);
      setLibraryRefreshKey((k) => k + 1);
      setSystemStatus('Ready');
      setStageBadge('Ready');
      setProgressPct(0);
      setStageHeadline(`${(data.episodes || []).length} episodes ready — pick one in the video panel.`);
      appendLog('SUCCESS', `Split complete: ${(data.episodes || []).length} episodes ready.`);
    } catch (err) {
      appendLog('ERROR', `Split failed: ${err.message || err}`);
      setStageBadge('Error');
      setStageHeadline('Could not split the video.');
    } finally {
      setIsSplitting(false);
      setIsRunning(false);
    }
  };

  const handleKeepWhole = () => {
    setSplitModalOpen(false);
    setEpisodes([]);
    setSelectedEpisodeIndex(-1);
    setStageHeadline('Video ready. Press Start to dub the full video.');
  };

  const handleSelectEpisode = (index) => {
    setSelectedEpisodeIndex(index);
    if (index >= 0 && episodes[index]) {
      setUrl(episodes[index].path);
      setStageHeadline(`${episodes[index].title} selected. Press Start to dub this episode.`);
      appendLog('INFO', `Selected ${episodes[index].title} (${episodes[index].duration_str}).`);
    } else if (preparedSource?.source_path) {
      setUrl(preparedSource.source_path);
      setStageHeadline('Full video selected. Press Start to dub.');
      appendLog('INFO', 'Selected full video.');
    }
  };

  const handleSelectEpisodeFromLibrary = (movie, ep, index) => {
    setPreparedSource({
      id: movie.id,
      title: movie.title,
      source_path: movie.source_path,
      duration: movie.duration,
      item_dir: movie.item_dir,
    });
    setEpisodes(movie.episodes || []);
    setSelectedEpisodeIndex(index);
    setSelectedVideoMeta({
      title: movie.title,
      duration: movie.duration,
      thumbnail: '',
      uploader: '',
    });
    setCompletedData(null);
    setActiveTab('editor');
    if (ep?.path) setUrl(ep.path);
    setSystemStatus('Ready');
    setStageBadge('Ready');
    setStageHeadline(`${ep?.title || 'Episode'} ready. Press Start to dub.`);
    appendLog('SUCCESS', `Loaded ${ep?.title || 'episode'} of "${movie.title}".`);
  };

  const handleStartPipeline = () => {
    if (episodes.length > 0 && selectedEpisodeIndex >= 0 && episodes[selectedEpisodeIndex]) {
      const ep = episodes[selectedEpisodeIndex];
      const label = `${preparedSource?.title || selectedVideoMeta?.title || 'Video'} - ${ep.title}`;
      return startDub(ep.path, label);
    }
    if (preparedSource?.source_path) {
      return startDub(preparedSource.source_path, preparedSource.title || selectedVideoMeta?.title || '');
    }
    return handlePrepare();
  };

  const handleCancelPipeline = async () => {
    try {
      appendLog('WARN', 'Cancellation requested by user...');
      await fetch('/api/cancel_pipeline', { method: 'POST' });
      setIsRunning(false);
      setSystemStatus('Ready');
      setStageBadge('Cancelled');
      setProgressPct(0);
      setCurrentStage(0);
      setStageHeadline('You stopped the dubbing.');
    } catch (err) {
      appendLog('ERROR', `Cancellation failed: ${err.message || err}`);
    }
  };

  const handleSelectLocalFile = async () => {
    if (typeof window !== 'undefined' && window.electronAPI && window.electronAPI.selectFile) {
      try {
        const filePath = await window.electronAPI.selectFile();
        if (filePath) {
          resetPreparedFlow();
          setUrl(filePath);
          setSelectedVideoMeta(null);
          appendLog('INFO', `Selected local file: ${filePath}`);
        }
      } catch (err) {
        appendLog('ERROR', `File dialog error: ${err.message || err}`);
      }
    } else {
      const fileInput = document.getElementById('nextjs-file-input');
      if (fileInput) fileInput.click();
    }
  };

  const handleFileUpload = async (e) => {
    const file = e.target.files && e.target.files[0];
    e.target.value = '';
    if (!file) return;

    appendLog('INFO', `Uploading file: ${file.name}...`);
    const form = new FormData();
    form.append('file', file);

    try {
      const res = await fetch('/api/upload', { method: 'POST', body: form });
      const data = await res.json();
      if (data && data.path) {
        resetPreparedFlow();
        setUrl(data.path);
        setSelectedVideoMeta(null);
        appendLog('SUCCESS', `Uploaded to server: ${data.path}`);
      }
    } catch (err) {
      appendLog('ERROR', `Upload error: ${err.message || err}`);
    }
  };

  const handleOpenOutputDir = async () => {
    try {
      await fetch('/api/open_output_folder', { method: 'POST' });
      appendLog('INFO', 'Opened output directory.');
    } catch (err) {
      appendLog('INFO', 'Output folder path: ./output/');
    }
  };

  const handleQuit = async () => {
    if (typeof window !== 'undefined' && window.electronAPI && window.electronAPI.closeApp) {
      await window.electronAPI.closeApp();
    } else {
      try {
        await fetch('/api/close_app', { method: 'POST' });
      } catch (err) {}
      window.close();
    }
  };

  const handleOpenExternalVideo = async (filePath, downloadUrl) => {
    if (typeof window !== 'undefined' && window.electronAPI && window.electronAPI.openPath && filePath) {
      try {
        await window.electronAPI.openPath(filePath);
        return;
      } catch (err) {
        console.warn('Electron openPath failed:', err);
      }
    }
    if (filePath) {
      try {
        await fetch('/api/open_video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_path: filePath }),
        });
        return;
      } catch (err) {
        appendLog('ERROR', `Playback error: ${err.message || err}`);
      }
    }
    if (downloadUrl) {
      window.open(downloadUrl, '_blank');
    }
  };

  const handlePlayVideoPath = async (filePath, downloadUrl) => {
    const src = filePath
      ? buildLocalPreviewUrl(filePath)
      : downloadUrl
        ? `${downloadUrl}${downloadUrl.includes('?') ? '&' : '?'}inline=1`
        : '';
    if (src) {
      const title = filePath ? filePath.split(/[/\\]/).pop() : 'Dubbed Video Preview';
      setTheaterMedia({
        title,
        subtitle: filePath || 'Exported Dubbed Video',
        kind: 'video',
        src,
        externalPath: filePath || '',
        downloadUrl: downloadUrl || '',
      });
      return;
    }
    await handleOpenExternalVideo(filePath, downloadUrl);
  };

  const handleRevealPath = async (filePath) => {
    if (filePath) {
      try {
        await fetch('/api/reveal_in_folder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ file_path: filePath }),
        });
      } catch (err) {
        appendLog('ERROR', `Reveal error: ${err.message || err}`);
      }
    }
  };

  // Called from MovieSearchModal
  const handleSelectMovieForDubbing = (movie) => {
    resetPreparedFlow();
    setUrl(movie.url);
    setSelectedVideoMeta({
      title: movie.title,
      duration: movie.duration,
      thumbnail: movie.thumbnail || '',
      uploader: movie.uploader || '',
    });
    setIsSearchOpen(false);
    setActiveTab('editor'); // Switch seamlessly to Editor workspace
    appendLog('SUCCESS', `Loaded "${movie.title}" [${movie.duration}] into Editor.`);
  };

  // Called from MovieExplorerView: download right away, then prompt to split.
  const handleDownloadMovie = (movie) => {
    setUrl(movie.url);
    setSelectedVideoMeta({
      title: movie.title,
      duration: movie.duration,
      thumbnail: movie.thumbnail || '',
      uploader: movie.uploader || '',
    });
    setIsSearchOpen(false);
    setActiveTab('editor');
    appendLog('INFO', `Download request for "${movie.title}" [${movie.duration}].`);
    handlePrepare(movie.url);
  };

  const handlePreviewOnlineMovie = (movie) => {
    const ytId = extractYouTubeId(movie?.url);
    if (ytId) {
      setTheaterMedia({
        title: movie.title,
        subtitle: `${movie.uploader || 'Online'} • ${movie.duration || ''}`,
        kind: 'youtube',
        ytId,
        externalUrl: movie.url,
      });
    } else if (movie?.url) {
      window.open(movie.url, '_blank');
    }
  };

  return (
    <div className="h-screen flex overflow-hidden bg-[#f6f5f0] dark:bg-[#0c0d12] select-none font-sans text-zinc-900 dark:text-zinc-100 transition-colors duration-200">
      {/* 1. Sidebar Navigation Menu */}
      <Sidebar
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        systemStatus={systemStatus}
        onOpenOutputDir={handleOpenOutputDir}
        onQuit={handleQuit}
      />

      {/* 2. Main Dynamic Content Area */}
      <div className="flex-1 min-w-0 flex flex-col overflow-hidden bg-[#f6f5f0] dark:bg-[#0c0d12]">
        {/* Top Header Bar */}
        <Header
          systemStatus={systemStatus}
          engineInfo="Whisper + Edge TTS (km-KH)"
          theme={theme}
          onToggleTheme={handleToggleTheme}
          onOpenSearch={() => setIsSearchOpen(true)}
          onOpenOutputDir={handleOpenOutputDir}
          onClearLogs={() => setLogs([])}
          onQuit={handleQuit}
        />

        {/* View Switcher (keep Editor & Search mounted so video preview and search results persist across tabs) */}
        <main className={activeTab === 'editor' ? 'flex-1 min-h-0 flex gap-2 p-2 overflow-hidden bg-[#f6f5f0] dark:bg-[#0c0d12]' : 'hidden'}>
          {/* Left: video and dubbing settings */}
          <aside className="w-[300px] shrink-0 overflow-y-auto space-y-2">
            <VideoPreview
              url={url}
              proxy={proxy}
              cookiesFile={cookiesFile}
              selectedVideoMeta={selectedVideoMeta}
              ingestedSourcePath={ingestedSourcePath}
              completedData={completedData}
              isRunning={isRunning}
              previewTab={previewTab}
              setPreviewTab={setPreviewTab}
              onSelectLocalFile={handleSelectLocalFile}
              onOpenSearch={() => setIsSearchOpen(true)}
              onOpenTheater={(media) => setTheaterMedia(media)}
              onOpenExternal={handleOpenExternalVideo}
              videoRef={setVideoEl}
              onClearVideo={() => {
                resetPreparedFlow();
                setUrl('');
                setSelectedVideoMeta(null);
                setCompletedData(null);
              }}
            />
            <EpisodePicker
              title={preparedSource?.title || selectedVideoMeta?.title || ''}
              episodes={episodes}
              selectedIndex={selectedEpisodeIndex}
              onSelect={handleSelectEpisode}
              onDub={handleStartPipeline}
              dubbing={isRunning}
            />
            <VoiceSelection
              voiceEngine={voiceEngine}
              setVoiceEngine={handleVoiceEngineChange}
              hasGoogleKey={hasGoogleKey}
              vocalEnhancer={vocalEnhancer}
              setVocalEnhancer={setVocalEnhancer}
            />
            <EngineParameters
              whisperModel={whisperModel}
              setWhisperModel={setWhisperModel}
              speechRate={speechRate}
              setSpeechRate={setSpeechRate}
              audioDelay={audioDelay}
              setAudioDelay={setAudioDelay}
              geminiKey={geminiKey}
              setGeminiKey={setGeminiKey}
              remuxMode={remuxMode}
              setRemuxMode={setRemuxMode}
              proxy={proxy}
              setProxy={setProxy}
            />
          </aside>

          {/* Right: subtitle grid, progress and timeline */}
          <section className="flex-1 min-w-0 flex flex-col gap-2">
            <SubtitleGrid
              segments={segments}
              activeId={activeSegmentId}
              isRunning={isRunning}
              voice={voice}
              setVoice={setVoice}
              view={gridView}
              setView={setGridView}
              onSeek={handleSeek}
              onStart={handleStartPipeline}
              onCancel={handleCancelPipeline}
              logPanel={
                <TerminalMonitor
                  logs={logs}
                  autoScroll={autoScroll}
                  setAutoScroll={setAutoScroll}
                  onCopyLogs={() => {
                    const text = logs.map((l) => `[${l.time}] [${l.level}] ${l.message}`).join('\n');
                    navigator.clipboard.writeText(text);
                    appendLog('INFO', 'Logs copied to clipboard.');
                  }}
                />
              }
            />
            <SuccessBanner
              completedData={completedData}
              onPlayVideo={() => handlePlayVideoPath(completedData?.outputPath, completedData?.downloadUrl)}
              onPlayEpisode={(ep) => handlePlayVideoPath(ep?.outputPath, ep?.downloadUrl)}
              onRevealFile={() => handleRevealPath(completedData?.outputPath)}
            />
            <PipelineProgress
              isRunning={isRunning}
              currentStage={currentStage}
              stageBadge={stageBadge}
              stageHeadline={stageHeadline}
              progressPct={progressPct}
            />
            <SubtitleTimeline segments={segments} videoEl={videoEl} onSeek={handleSeek} />
          </section>
        </main>

        {/* Keep MovieExplorerView mounted so search results & scroll position persist across tab switches */}
        <div className={activeTab === 'search' ? 'flex-1 flex flex-col overflow-hidden' : 'hidden'}>
          <MovieExplorerView
            onDownloadMovie={handleDownloadMovie}
            onPreviewMovie={handlePreviewOnlineMovie}
            proxy={proxy}
            cookiesFile={cookiesFile}
          />
        </div>

        {activeTab === 'library' && (
          <MediaLibraryView
            onPlayVideoPath={handlePlayVideoPath}
            onRevealPath={handleRevealPath}
            onOpenFolder={handleOpenOutputDir}
          />
        )}

        {activeTab === 'episodes' && (
          <EpisodesView
            refreshKey={libraryRefreshKey}
            onSelectEpisode={handleSelectEpisodeFromLibrary}
            onPlayEpisode={(path) => handlePlayVideoPath(path)}
            onOpenFolder={handleOpenOutputDir}
          />
        )}

        {activeTab === 'settings' && (
          <SettingsView
            geminiKey={geminiKey}
            setGeminiKey={setGeminiKey}
            whisperModel={whisperModel}
            setWhisperModel={setWhisperModel}
            speechRate={speechRate}
            setSpeechRate={setSpeechRate}
            audioDelay={audioDelay}
            setAudioDelay={setAudioDelay}
            voice={voice}
            setVoice={setVoice}
            vocalEnhancer={vocalEnhancer}
            setVocalEnhancer={setVocalEnhancer}
            proxy={proxy}
            setProxy={setProxy}
            cookiesFile={cookiesFile}
            setCookiesFile={setCookiesFile}
            onOpenFolder={handleOpenOutputDir}
          />
        )}
      </div>

      {/* Quick Search Modal */}
      <MovieSearchModal
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onSelectMovie={(movie) => handleSelectMovieForDubbing(movie)}
        proxy={proxy}
        cookiesFile={cookiesFile}
      />

      {/* Theater Video Preview Modal */}
      <VideoTheaterModal
        media={theaterMedia}
        onClose={() => setTheaterMedia(null)}
        onOpenExternal={handleOpenExternalVideo}
        onRevealPath={handleRevealPath}
      />

      {/* Episode split prompt after download */}
      <EpisodeSplitModal
        isOpen={splitModalOpen}
        title={preparedSource?.title || selectedVideoMeta?.title || ''}
        duration={preparedSource?.duration || 0}
        loading={isSplitting}
        onSplit={handleSplitEpisodes}
        onKeepWhole={handleKeepWhole}
        onClose={() => setSplitModalOpen(false)}
      />

      {/* Hidden file input for file upload fallback */}
      <input
        type="file"
        id="nextjs-file-input"
        accept="video/*,.mkv,.mov,.webm,.avi"
        className="hidden"
        onChange={handleFileUpload}
      />
    </div>
  );
}
