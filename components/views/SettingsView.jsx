'use client';

import React, { useState } from 'react';
import { Settings, Sparkles, Sliders, Globe, Folder, ShieldCheck, FileText, Upload, X, Loader2 } from 'lucide-react';

export default function SettingsView({
  geminiKey,
  setGeminiKey,
  whisperModel,
  setWhisperModel,
  speechRate,
  setSpeechRate,
  audioDelay,
  setAudioDelay,
  voice,
  setVoice,
  vocalEnhancer,
  setVocalEnhancer,
  proxy,
  setProxy,
  cookiesFile,
  setCookiesFile,
  onOpenFolder
}) {
  const [showKey, setShowKey] = useState(false);
  const [savedSuccess, setSavedSuccess] = useState(false);
  const [uploadingCookies, setUploadingCookies] = useState(false);

  const handlePickCookies = async () => {
    try {
      if (typeof window !== 'undefined' && window.electronAPI?.selectCookiesFile) {
        const path = await window.electronAPI.selectCookiesFile();
        if (path) setCookiesFile(path);
      } else if (typeof document !== 'undefined') {
        document.getElementById('cookies-file-input')?.click();
      }
    } catch (err) {
      console.error('Cookie file selection failed:', err);
    }
  };

  const handleCookiesUpload = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCookies(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const res = await fetch('/api/upload_cookies', { method: 'POST', body: form });
      const data = await res.json();
      if (data?.path) setCookiesFile(data.path);
    } catch (err) {
      console.error('Cookie upload failed:', err);
    } finally {
      setUploadingCookies(false);
      e.target.value = '';
    }
  };

  const handleSave = () => {
    if (typeof window !== 'undefined') {
      localStorage.setItem('gemini_api_key', geminiKey.trim());
    }
    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 2000);
  };

  return (
    <div className="flex-1 flex flex-col overflow-hidden bg-[#f6f5f0] dark:bg-[#0c0d12] p-6 space-y-5 transition-colors duration-200">
      {/* Header */}
      <div className="flex items-center justify-between pb-3 border-b border-[#ebe7df] dark:border-[#242630]">
        <h2 className="text-sm font-bold text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
          <Settings className="w-4 h-4 text-dash-orange" />
          Settings & Preferences
        </h2>

        {savedSuccess && (
          <span className="flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800">
            <ShieldCheck className="w-3.5 h-3.5" />
            Saved
          </span>
        )}
      </div>

      <div className="flex-1 overflow-y-auto max-w-4xl space-y-4 pb-6">
        {/* 1. AI Drama Translation Engine */}
        <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-5 space-y-3.5 shadow-sm transition-colors duration-200">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Sparkles className="w-3.5 h-3.5 text-dash-orange" />
              AI Drama Translation Key (OpenRouter or Gemini)
            </h3>
            {geminiKey ? (
              <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800/40">
                Cinema Quality Active
              </span>
            ) : (
              <span className="text-[10px] font-mono text-zinc-400">
                Drama Lexicon + Google Fallback
              </span>
            )}
          </div>

          <div className="relative">
            <input
              type={showKey ? 'text' : 'password'}
              value={geminiKey}
              onChange={(e) => setGeminiKey(e.target.value)}
              placeholder="Paste OpenRouter (sk-or-...) or Gemini API key"
              className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 rounded-xl px-3 py-2.5 pr-16 outline-none font-mono"
            />
            <button
              type="button"
              onClick={() => setShowKey(!showKey)}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 px-2.5 py-1 rounded-lg bg-white dark:bg-[#252836] border border-[#e5e1d8] dark:border-[#323647] font-mono shadow-2xs"
            >
              {showKey ? 'Hide' : 'Show'}
            </button>
          </div>

          <div className="flex items-center justify-between pt-1">
            <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-2">
              <span>Get free cinema-grade AI keys:</span>
              <a
                href="https://aistudio.google.com/app/apikey"
                target="_blank"
                rel="noreferrer"
                className="text-dash-orange hover:underline font-bold"
              >
                Google AI Studio
              </a>
              <span>•</span>
              <a
                href="https://openrouter.ai/keys"
                target="_blank"
                rel="noreferrer"
                className="text-dash-orange hover:underline font-bold"
              >
                OpenRouter
              </a>
            </div>

            <button
              onClick={handleSave}
              className="px-4 py-2 rounded-xl text-xs font-bold bg-dash-orange hover:bg-orange-600 text-white shadow-sm shadow-orange-500/20 transition-all"
            >
              Save Key
            </button>
          </div>
        </div>

        {/* 2. Default Voice & Vocal Realism */}
        <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-5 space-y-3.5 shadow-sm transition-colors duration-200">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-dash-orange" />
            Voice & Audio Profile
          </h3>

          <div className="grid grid-cols-2 gap-3.5">
            <div>
              <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">Default Speaker</span>
              <select
                value={voice}
                onChange={(e) => setVoice(e.target.value)}
                className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 rounded-xl px-3 py-2 outline-none font-mono"
              >
                <option value="km-KH-PisethNeural">Piseth (Male Narrator)</option>
                <option value="km-KH-SreymomNeural">Sreymom (Female Dialogue)</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">Vocal Realism Engine</span>
              <select
                value={vocalEnhancer}
                onChange={(e) => setVocalEnhancer(e.target.value)}
                className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 rounded-xl px-3 py-2 outline-none font-mono"
              >
                <option value="studio_human">Studio Human (Warm + Breathing)</option>
                <option value="dramatic_movie">Cinema Narrator (Deep Tone)</option>
                <option value="warm_storyteller">Storyteller (Smooth)</option>
                <option value="raw">Raw Voice</option>
              </select>
            </div>
          </div>
        </div>

        {/* 3. Audio & Speech Parameters */}
        <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-5 space-y-3.5 shadow-sm transition-colors duration-200">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
            <Sliders className="w-3.5 h-3.5 text-dash-orange" />
            Speech Engine Parameters
          </h3>

          <div className="grid grid-cols-3 gap-3.5">
            <div>
              <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">Whisper Model</span>
              <select
                value={whisperModel}
                onChange={(e) => setWhisperModel(e.target.value)}
                className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 rounded-xl px-3 py-2 outline-none font-mono"
              >
                <option value="base">base</option>
                <option value="small">small</option>
                <option value="medium">medium</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">Dub Speed</span>
              <select
                value={speechRate}
                onChange={(e) => setSpeechRate(e.target.value)}
                className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 rounded-xl px-3 py-2 outline-none font-mono"
              >
                <option value="+0%">1.0x</option>
                <option value="+10%">1.1x</option>
                <option value="+20%">1.2x</option>
                <option value="-10%">0.9x</option>
              </select>
            </div>

            <div>
              <span className="block text-xs font-semibold text-zinc-700 dark:text-zinc-300 mb-1.5">Lip-Sync Offset</span>
              <select
                value={audioDelay}
                onChange={(e) => setAudioDelay(Number(e.target.value))}
                className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 rounded-xl px-3 py-2 outline-none font-mono"
              >
                <option value={250}>+250ms</option>
                <option value={350}>+350ms</option>
                <option value={150}>+150ms</option>
                <option value={0}>0ms</option>
              </select>
            </div>
          </div>
        </div>

        {/* 4. YouTube Cookies (cookies.txt) */}
        <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-5 space-y-3 shadow-sm transition-colors duration-200">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <FileText className="w-3.5 h-3.5 text-dash-orange" />
              YouTube Cookies (cookies.txt)
            </h3>
            {cookiesFile ? (
              <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400 font-bold bg-emerald-50 dark:bg-emerald-950/40 px-2.5 py-0.5 rounded-full border border-emerald-200 dark:border-emerald-800/40">
                Set
              </span>
            ) : (
              <span className="text-[10px] font-mono text-zinc-400">
                Using Chrome cookies
              </span>
            )}
          </div>

          <p className="text-[11px] text-zinc-500 dark:text-zinc-400 leading-relaxed">
            Select an exported <span className="font-mono">cookies.txt</span> to skip the macOS
            Keychain password and YouTube bot checks. Export one with the
            “Get cookies.txt LOCALLY” browser extension while signed in to YouTube.
          </p>

          <div className="flex items-center gap-2">
            <div className="flex-1 min-w-0 bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] rounded-xl px-3 py-2.5 font-mono text-[11px] text-zinc-700 dark:text-zinc-300 truncate">
              {cookiesFile || 'No cookies.txt selected'}
            </div>
            <button
              type="button"
              onClick={handlePickCookies}
              disabled={uploadingCookies}
              className="px-3 py-2.5 rounded-xl text-xs font-bold bg-dash-orange hover:bg-orange-600 text-white flex items-center gap-1.5 shadow-sm shadow-orange-500/20 transition-all disabled:opacity-60 shrink-0"
            >
              {uploadingCookies ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Upload className="w-3.5 h-3.5" />
              )}
              {uploadingCookies ? 'Uploading...' : 'Choose file'}
            </button>
            {cookiesFile && (
              <button
                type="button"
                onClick={() => setCookiesFile('')}
                title="Clear cookies file"
                className="p-2.5 rounded-xl text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100 bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          <input
            type="file"
            id="cookies-file-input"
            accept=".txt,text/plain"
            className="hidden"
            onChange={handleCookiesUpload}
          />
        </div>

        {/* 5. Network Proxy Configuration */}
        <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-5 space-y-2.5 shadow-sm transition-colors duration-200">
          <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
            <Globe className="w-3.5 h-3.5 text-dash-orange" />
            Network Proxy
          </h3>
          <input
            type="text"
            value={proxy}
            onChange={(e) => setProxy(e.target.value)}
            placeholder="127.0.0.1:7890 (optional for VPN/proxy)"
            className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2d39] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-zinc-100 rounded-xl px-3 py-2 outline-none font-mono"
          />
        </div>

        {/* 5. Storage Directory */}
        <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-5 flex items-center justify-between shadow-sm transition-colors duration-200">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-900 dark:text-zinc-100 flex items-center gap-1.5">
              <Folder className="w-3.5 h-3.5 text-dash-orange" />
              Output Directory
            </h3>
            <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 font-mono">./output</p>
          </div>
          <button
            onClick={onOpenFolder}
            className="px-4 py-2 text-xs font-bold bg-[#faf9f5] dark:bg-[#1a1c24] hover:bg-zinc-100 dark:hover:bg-[#252836] text-zinc-800 dark:text-zinc-200 border border-[#e5e1d8] dark:border-[#2a2d39] rounded-xl transition-colors shadow-2xs"
          >
            Open in Finder
          </button>
        </div>
      </div>
    </div>
  );
}
