import type { Site } from '../site.ts';

/** The lexicon reference, for developers. Rising bars, one step at a time. */
export default {
	name: 'prty.dev',
	url: 'https://prty.dev',
	blurb: "The lexicons localnetwork's tools write",
	bars: [4, 8, 12, 16, 20],
	accent: {
		dark: { accent: '#f78fd1', ink: '#0a0a0f' },
		light: { accent: '#b4237a', ink: '#ffffff' },
		green: { accent: '#ffc2e6', ink: '#0a0a0f' }
	},
	order: 4
} satisfies Site;
