import type { Site } from '../site.ts';

/** The lexicon reference, for developers. Bars that rise, one step at a time. */
export default {
	name: 'prty.dev',
	url: 'https://prty.dev',
	blurb: "The lexicons localnetwork's tools write",
	bars: [8, 14, 20, 14, 20],
	logo: { tall: 'prty.dev', middle: 'localtoolkit', short: 'localnetwork' },
	accent: {
		dark: { accent: '#fb5c99', ink: '#0a0a0f' },
		light: { accent: '#bf0064', ink: '#ffffff' },
		green: { accent: '#ffa9c3', ink: '#0a0a0f' }
	},
	order: 4
} satisfies Site;
