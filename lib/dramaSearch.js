// Chinese-drama search presets shared by the Drama Explorer and the search modal.
// Rule: any Chinese text shown in the UI is followed by its English meaning in ( ).

// Genre / type shortcuts. `query` is what is sent to YouTube (Chinese keywords
// return far more full-length uploads than English ones).
export const DRAMA_CATEGORIES = [
  { emoji: '🎬', zh: '短剧 全集', en: 'Short Drama – Full Series', query: '短剧 全集' },
  { emoji: '👑', zh: '霸道总裁', en: 'CEO Romance', query: '霸道总裁 短剧 全集' },
  { emoji: '⚡', zh: '逆袭短剧', en: 'Revenge / Comeback Drama', query: '逆袭 短剧 全集' },
  { emoji: '🏯', zh: '古装剧', en: 'Historical Costume Drama', query: '古装剧 全集' },
  { emoji: '🥋', zh: '武侠', en: 'Wuxia Martial Arts', query: '武侠剧 全集' },
  { emoji: '✨', zh: '仙侠', en: 'Fantasy Immortals', query: '仙侠剧 全集' },
  { emoji: '💕', zh: '甜宠剧', en: 'Sweet Romance', query: '甜宠剧 全集' },
  { emoji: '🏠', zh: '家庭剧', en: 'Family Drama', query: '家庭剧 全集' },
  { emoji: '🕵️', zh: '悬疑剧', en: 'Mystery / Thriller', query: '悬疑剧 全集' },
  { emoji: '⚔️', zh: '一代名剑', en: 'Master Sword', query: '一代名剑' },
];

// Official channels that post free, licensed full episodes on YouTube.
// `match` is lower-case text that identifies the channel in the uploader name.
export const OFFICIAL_CHANNELS = [
  { zh: '爱奇艺', en: 'iQIYI', query: 'iQIYI 爱奇艺 全集', match: ['iqiyi', '爱奇艺'] },
  { zh: '腾讯视频', en: 'WeTV / Tencent Video', query: 'WeTV 腾讯视频 全集', match: ['wetv', '腾讯视频', 'tencent video'] },
  { zh: '优酷', en: 'Youku', query: 'Youku 优酷 全集', match: ['youku', '优酷'] },
  { zh: '芒果TV', en: 'Mango TV', query: 'MangoTV 芒果TV 全集', match: ['mango tv', 'mangotv', '芒果'] },
  { zh: '华策', en: 'Huace Croton TV', query: 'Huace Croton 华策 全集', match: ['huace', 'croton', '华策'] },
  { zh: '中国剧场', en: 'China Zone', query: 'China Zone 中国电视剧 全集', match: ['china zone'] },
];

// "全集" means "full series / all episodes".
export const FULL_SERIES_KEYWORD = '全集';
export const FULL_SERIES_LABEL = '全集 (Full Series only)';

export function zhLabel(item) {
  return `${item.emoji ? `${item.emoji} ` : ''}${item.zh} (${item.en})`;
}

export function isOfficialUploader(uploader) {
  const u = (uploader || '').toLowerCase();
  if (!u) return false;
  return OFFICIAL_CHANNELS.some((ch) => ch.match.some((m) => u.includes(m)));
}

// Adds 全集 to a query when "full series only" is on and it isn't there yet.
export function withFullSeries(query, enabled) {
  const q = (query || '').trim();
  if (!enabled || !q || q.includes(FULL_SERIES_KEYWORD)) return q;
  return `${q} ${FULL_SERIES_KEYWORD}`;
}

// Stable sort: official channels first, original order otherwise.
export function officialFirst(results) {
  return (results || [])
    .map((r, i) => ({ r, i, o: isOfficialUploader(r.uploader) ? 0 : 1 }))
    .sort((a, b) => a.o - b.o || a.i - b.i)
    .map((x) => x.r);
}
