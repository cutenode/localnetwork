import { sampleReport } from '#lib/mix/sample.ts';
import type { PerformerCardProps } from './PerformerCard.svelte';
import type { SetCardProps } from './SetCard.svelte';

/**
 * A made-up picture, `width`×`height`, in place of the JPEG the server makes from a stored one. In flat colors: a
 * gradient's shades are worked out in floating point, which Chromium rounds differently on a CPU with AVX2 (CI's) and
 * one without (an emulated one on a Mac), so a card over a gradient came out a pixel off in CI.
 */
const picture = (width: number, height: number, from: string, to: string) =>
	`data:image/svg+xml;base64,${btoa(
		`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${from}"/><path d="M${width} 0V${height}H0z" fill="${to}"/><circle cx="${width * 0.7}" cy="${height * 0.35}" r="${height * 0.22}" fill="#ece9df" opacity="0.5"/></svg>`
	)}`;

export const avatar = picture(360, 360, '#3987e5', '#d95926');

export const photo = picture(1200, 630, '#5a5a70', '#d95926');

export const performer: PerformerCardProps = {
	name: 'Neon Tide',
	kind: 'Solo DJ',
	city: 'Berlin',
	tags: ['techno', 'electro', 'ambient', 'dub techno'],
	avatar
};

/** A name too long for two lines at any size, to show where it's cut. */
export const longName = 'The Extremely Long Named Collective of Late Night Selectors and Friends';

/** Names in each script the cards have a font for, and with emoji, as people write them. */
export const scripts = {
	emoji: 'Neon Tide 🌊🔥',
	japanese: '夜明けのサウンドシステム',
	korean: '네온 타이드',
	chinese: '霓虹潮汐',
	cyrillic: 'Неоновый Прилив',
	greek: 'Νέον Παλίρροια'
} as const;

/** A name only in a script written right to left, which gets the site's card (LOC-1549). */
export const rightToLeftName = 'نيون تايد';

export const { waveform } = sampleReport;

/** A DJ's next gig, as their card writes it. */
export const nextGig = { night: 'Sat 14 Nov', place: 'Tidal Hours · Halle Nord, Berlin' };

/** A set as its card shows it. */
export const set: SetCardProps = {
	title: 'Closing at Halle Nord',
	dj: 'Neon Tide',
	avatar,
	night: 'Sat 12 Sept 2026',
	place: 'Halle Nord, Berlin',
	count: 31,
	tracks: [
		{ n: 1, title: 'Night Bus', artist: 'Ferrule' },
		{ n: 2, title: 'Low Tide (Dub) with a remix credit too long for one line of the card', artist: 'Mira Okonkwo' },
		{ n: 4, title: 'Signal Path', artist: 'Kiln, Ferrule and a collective of selectors' }
	]
};
