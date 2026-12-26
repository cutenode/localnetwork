import colors from '../../tokens/colors.json' with { type: 'json' };
import { onColour, type Swatch } from './contrast.ts';

/** Up to two letters for a name: the first two of one word, or the first of each of the first two. */
export function initials(name: string): string {
	const parts = name
		.replace(/[^\p{L}\p{N}\s]/gu, ' ')
		.trim()
		.split(/\s+/)
		.filter(Boolean);

	if (parts.length === 0) return '?';

	return (parts.length === 1 ? parts[0].slice(0, 2) : parts[0][0] + parts[1][0]).toUpperCase();
}

/** A stable hue per string, for avatar fallbacks. */
export function hueFor(value: string): number {
	let hash = 0;

	for (const char of value) hash = (hash * 31 + char.codePointAt(0)!) % 360;

	return hash;
}

const palette = Object.values(colors.trackColors);

/** A name's monogram colours: one of the track colours, chosen by the name so a performer keeps it everywhere. */
export const monogramSwatch = (name: string): Swatch => onColour(palette[hueFor(name) % palette.length]);
