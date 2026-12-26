import type { Site } from '../site.ts';

/**
 * The network itself: the page about every site in it. Its tall bars are its own green, with locallibrary's and
 * localtoolkit's colors between.
 */
export default {
	name: 'localnetwork',
	url: 'https://localnetwork.computer',
	blurb: 'Tools for DJs and the people who book them',
	bars: [8, 20, 14, 20, 8],
	logo: { tall: 'localnetwork', middle: 'locallibrary', short: 'localtoolkit' },
	accent: {
		dark: { accent: '#00d066', ink: '#0a0a0f' },
		light: { accent: '#007838', ink: '#ffffff' },
		green: { accent: '#94efb5', ink: '#0a0a0f' }
	},
	order: 0
} satisfies Site;
