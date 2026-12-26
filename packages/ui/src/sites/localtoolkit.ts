import type { Site } from '../site.ts';

/** The Chrome extension for SoundCloud. Alternating bars, like a comb's teeth. */
export default {
	name: 'localtoolkit',
	url: 'https://localtoolkit.io',
	blurb: 'SoundCloud tools for Chrome',
	bars: [20, 10, 20, 10, 20],
	accent: {
		dark: { accent: '#ff8a5c', ink: '#0a0a0f' },
		light: { accent: '#b53a0a', ink: '#ffffff' },
		green: { accent: '#ffb08f', ink: '#0a0a0f' }
	},
	order: 3
} satisfies Site;
