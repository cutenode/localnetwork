import type { Site } from '../site.ts';

/** The events site, with the accents the website has today. */
export default {
	name: 'localparty',
	url: 'https://localparty.io',
	blurb: 'DJs, parties, venues and their shows',
	bars: [6, 12, 20, 14, 8],
	accent: {
		dark: { accent: '#00e1ff', ink: '#0a0a0f' },
		light: { accent: '#7c3aed', ink: '#ffffff' },
		green: { accent: '#ff9eca', ink: '#0a0a0f' }
	},
	order: 1
} satisfies Site;
