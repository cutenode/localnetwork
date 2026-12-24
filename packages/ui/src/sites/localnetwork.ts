import type { Site } from '../site.ts';

/** The network itself: the page about every site in it. Its mark is the one the others vary. */
export default {
	name: 'localnetwork',
	url: 'https://localnetwork.computer',
	blurb: 'Tools for DJs and the people who book them',
	bars: [8, 18, 12, 20, 10],
	accent: {
		dark: { accent: '#ffc857', ink: '#0a0a0f' },
		light: { accent: '#9a5b00', ink: '#ffffff' },
		green: { accent: '#ffd27a', ink: '#0a0a0f' }
	},
	order: 0
} satisfies Site;
