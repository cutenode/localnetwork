import type { Site } from '../site.ts';

/** The desktop app for a DJ's library, and its plugins. Even bars, like books on a shelf. */
export default {
	name: 'locallibrary',
	url: 'https://locallibrary.io',
	blurb: 'Your DJ library, on your computer',
	bars: [16, 18, 14, 18, 16],
	accent: {
		dark: { accent: '#6ee7a0', ink: '#0a0a0f' },
		light: { accent: '#18794e', ink: '#ffffff' },
		green: { accent: '#b6f5cf', ink: '#0a0a0f' }
	},
	order: 2
} satisfies Site;
