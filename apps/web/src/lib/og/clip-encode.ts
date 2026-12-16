import { CARD } from './style.ts';

/**
 * How every share clip is encoded, so they all play wherever link previews play video: H.264 High in yuv420p with the
 * index first (`+faststart`, so a player starts before the end arrives), no audio track, at the cards' size and
 * 24 fps, about 1.5 Mbps. `args` are ffmpeg's output options; scaling to the size is the caller's.
 */
export const CLIP_ENCODE = {
	...CARD,
	args: [
		'-c:v',
		'libx264',
		'-profile:v',
		'high',
		'-preset',
		'veryfast',
		'-pix_fmt',
		'yuv420p',
		'-r',
		'24',
		'-b:v',
		'1500k',
		'-maxrate',
		'2000k',
		'-bufsize',
		'3000k',
		'-movflags',
		'+faststart',
		'-an'
	]
} as const;
