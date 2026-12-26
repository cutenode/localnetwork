import type { Site } from '../site.ts';

/** The desktop app for a DJ's library, and its plugins. Mostly tall bars, like books on a shelf. */
export default {
	name: 'locallibrary',
	url: 'https://locallibrary.io',
	blurb: 'Your DJ library, on your computer',
	bars: [20, 14, 20, 8, 20],
	logo: { tall: 'locallibrary', middle: 'localtoolkit', short: 'prty.dev' },
	accent: {
		dark: { accent: '#00b7e5', ink: '#0a0a0f' },
		light: { accent: '#005ae8', ink: '#ffffff' },
		green: { accent: '#00d5ef', ink: '#0a0a0f' }
	},
	order: 2
} satisfies Site;
