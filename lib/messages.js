/** The six pipeline steps, in order (backend stages 1-6). */
export const STEP_NAMES = ['Download', 'Get audio', 'Listen', 'Translate', 'Add voice', 'Save video'];

export function stepLabel(stage) {
  const name = STEP_NAMES[parseInt(stage, 10) - 1];
  return name ? `Step ${stage}: ${name}` : 'Working';
}

const ERRORS = [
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
  const match = ERRORS.find(([pattern]) => pattern.test(raw || ''));
  return match ? match[1] : 'Something went wrong. Try again, or open the Activity log for details.';
}
