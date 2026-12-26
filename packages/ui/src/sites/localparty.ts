import type { Site } from '../site.ts';

/**
 * The events site, made of the tools: locallibrary's color in Dark, localtoolkit's in Light and prty.dev's in Green,
 * close to the website's colors today. Its mark rises to a peak, short to tall in those three colors.
 */
export default {
	name: 'localparty',
	url: 'https://localparty.io',
	blurb: 'DJs, parties, venues and their shows',
	bars: [8, 14, 20, 14, 8],
	logo: { tall: 'prty.dev', middle: 'localtoolkit', short: 'locallibrary' },
	accent: {
		dark: { accent: '#00b7e5', ink: '#0a0a0f' },
		light: { accent: '#692aff', ink: '#ffffff' },
		green: { accent: '#ffa9c3', ink: '#0a0a0f' }
	},
	order: 1
} satisfies Site;
