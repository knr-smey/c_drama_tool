/** The six pipeline steps, in order (backend stages 1-6). */
export const STEP_NAMES = ['Download', 'Get audio', 'Listen', 'Translate', 'Add voice', 'Save video'];

export function stepLabel(stage) {
  const name = STEP_NAMES[parseInt(stage, 10) - 1];
  return name ? `Step ${stage}: ${name}` : 'Working';
}

// Messages the backend already wrote for people: show them as they are.
const KEEP_AS_IS = /^(YouTube bot check:|This video is (age-restricted|private or members-only|blocked in your region|DRM-protected)|This website isn't supported)/;

const ERRORS = [
  [/confirm you.{0,3}re not a bot|bot check/i, 'YouTube bot check: set up Chrome cookies (see .env) and try again.'],
  [/drm/i, 'This video is DRM-protected (paid/VIP). It cannot be downloaded.'],
  [/403|forbidden/i, 'The website blocked the download. Try another video, or use a video file from your computer.'],
  [/429|too many requests/i, 'Too many tries. Wait a few minutes, then try again.'],
  [/sign in|log ?in|private video|members-only/i, 'This video is private or needs a login. Try another video.'],
  [/404|not found|unavailable|removed/i, 'Video not found. It may be deleted. Check the link or try another video.'],
  [/unsupported url|not a valid url/i, 'This link does not work here. Check it or try another one.'],
  [/no space left/i, 'Your disk is full. Delete some files and try again.'],
  [/timed? ?out|getaddrinfo|connection|network|resolve host/i, 'Internet problem. Check your connection and try again.'],
  [/ffmpeg/i, 'Could not process this video. Try another video file.'],
];

/** Turn a technical error into one short, plain sentence. */
export function friendlyError(raw) {
  const text = (raw || '').trim();
  if (KEEP_AS_IS.test(text)) return text;
  const match = ERRORS.find(([pattern]) => pattern.test(raw || ''));
  return match ? match[1] : 'Something went wrong. Try again, or open the Activity log for details.';
}
