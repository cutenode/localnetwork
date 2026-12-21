import type { EventPicture } from '#lib/events.ts';

/** A flat picture of `width` by `height` in `color`, drawn in place, so a story needs no server or file. */
const drawn = (width: number, height: number, color: string) =>
	`data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="100%" height="100%" fill="${color}"/></svg>`)}`;

/** An event's pictures as a host might give them: a portrait flyer, a 3:2 header and a decorative square thumbnail. */
export const EVENT_PICTURES: EventPicture[] = [
	{
		cid: 'bafyflyer',
		src: drawn(1080, 1350, '#7c3aed'),
		role: 'flyer',
		alt: 'The flyer: Winter Opening in white on violet',
		width: 1080,
		height: 1350
	},
	{
		cid: 'bafyheader',
		src: drawn(1500, 1000, '#0f766e'),
		role: 'header',
		alt: 'The back room from the booth',
		width: 1500,
		height: 1000
	},
	{ cid: 'bafythumb', src: drawn(600, 600, '#b45309'), role: 'thumbnail', alt: '', width: 600, height: 600 }
];
