import type { Site } from '../site.ts';

/**
 * The Chrome extension for SoundCloud. Tall bars at the ends with shorter ones between, like a comb's teeth.
 */
export default {
	name: 'localtoolkit',
	url: 'https://localtoolkit.io',
	blurb: 'SoundCloud tools for Chrome',
	bars: [20, 8, 14, 8, 20],
	logo: { tall: 'localtoolkit', middle: 'prty.dev', short: 'localnetwork' },
	accent: {
		dark: { accent: '#8d6eff', ink: '#0a0a0f' },
		light: { accent: '#692aff', ink: '#ffffff' },
		green: { accent: '#b8beff', ink: '#0a0a0f' }
	},
	order: 3
} satisfies Site;
