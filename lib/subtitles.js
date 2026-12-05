export const STATUS_GROUP = {
  transcribed: 'pending',
  translated: 'success',
  voiced: 'success',
  untranslated: 'failed',
  voice_failed: 'failed',
};

const pad = (n, len = 2) => String(n).padStart(len, '0');

function splitTime(seconds) {
  const ms = Math.max(0, Math.round((seconds || 0) * 1000));
  return {
    h: Math.floor(ms / 3600000),
    m: Math.floor(ms / 60000) % 60,
    s: Math.floor(ms / 1000) % 60,
    ms: ms % 1000,
  };
}

/** 83.4 -> "01:23" (or "1:01:23" past an hour); with tenths -> "01:23.4" */
export function formatClock(seconds, tenths = false) {
  const t = splitTime(seconds);
  const base = `${t.h ? `${t.h}:` : ''}${pad(t.m)}:${pad(t.s)}`;
  return tenths ? `${base}.${Math.floor(t.ms / 100)}` : base;
}

function srtTime(seconds) {
  const t = splitTime(seconds);
  return `${pad(t.h)}:${pad(t.m)}:${pad(t.s)},${pad(t.ms, 3)}`;
}

/** Lines that have a Khmer translation (a failed voiceover still has its text). */
export function translatedSegments(segments) {
  return segments.filter((s) => s.km_text && s.status !== 'untranslated');
}

export function toSrt(segments) {
  return translatedSegments(segments)
    .map((s, i) => `${i + 1}\n${srtTime(s.start)} --> ${srtTime(s.end)}\n${s.km_text}\n`)
    .join('\n');
}

/** Insert or replace one row, keeping rows in id order. */
export function upsertSegment(segments, row) {
  const idx = segments.findIndex((s) => s.id === row.id);
  if (idx === -1) return [...segments, row].sort((a, b) => a.id - b.id);
  const next = segments.slice();
  next[idx] = row;
  return next;
}
