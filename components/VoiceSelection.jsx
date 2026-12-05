'use client';

import React from 'react';
import { Mic, Radio } from 'lucide-react';

export default function VoiceSelection({
  voiceEngine,
  setVoiceEngine,
  hasGoogleKey,
  vocalEnhancer,
  setVocalEnhancer
}) {
  return (
    <div className="bg-white dark:bg-[#15161e] border border-[#ebe7df] dark:border-[#242630] rounded-2xl p-3 space-y-3 shadow-sm transition-colors">
      <div className="space-y-1.5">
        <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200 flex items-center gap-1">
          <Mic className="w-3 h-3 text-dash-orange" />
          Voice Type
        </span>
        <select
          value={voiceEngine}
          onChange={(e) => setVoiceEngine(e.target.value)}
          className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2c38] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-white rounded-xl px-3 py-2 outline-none font-mono"
        >
          <option value="edge">Standard (no key)</option>
          <option value="gemini">Natural AI (Gemini)</option>
        </select>
        {voiceEngine === 'gemini' && !hasGoogleKey && (
          <p className="text-[11px] text-amber-700 dark:text-amber-300">
            Needs a Google Gemini key. Paste it under AI Drama Translation below.
          </p>
        )}
      </div>

      {/* Real Human Studio Warmth & Vocal Enhancer */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-bold text-zinc-800 dark:text-zinc-200 flex items-center gap-1">
            <Radio className="w-3 h-3 text-dash-orange" />
            Audio Profile
          </span>
        </div>
        <select
          value={vocalEnhancer}
          onChange={(e) => setVocalEnhancer(e.target.value)}
          className="w-full bg-[#faf9f5] dark:bg-[#1a1c24] border border-[#e5e1d8] dark:border-[#2a2c38] focus:border-dash-orange focus:bg-white dark:focus:bg-[#15161e] text-xs text-zinc-900 dark:text-white rounded-xl px-3 py-2 outline-none font-mono"
        >
          <option value="studio_human">🎙️ Studio Human (Warm + Breathing)</option>
          <option value="dramatic_movie">🎬 Cinema Narrator (Deep Tone)</option>
          <option value="warm_storyteller">📖 Storyteller (Smooth)</option>
          <option value="raw">🤖 Raw Voice</option>
        </select>
      </div>
    </div>
  );
}
