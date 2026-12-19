import { strings } from '#lib/form-values.ts';
import { HEX } from '#lib/og/card-colors-schema.ts';
import type { CardColors } from '#lib/types.ts';
import { FieldError } from '../core';

/**
 * The card colors CardColorsField posted under `prefix`, or undefined when the owner left them to the name. Repeated
 * rows, like a profile's mixes, post one of each field, and `row` picks one.
 */
export function parseCardColors(form: FormData, prefix = 'card', row = 0): CardColors | undefined {
	const [choice, background, accent] = ['Colors', 'Background', 'Accent'].map(
		(field) => strings(form, `${prefix}${field}`)[row]?.trim() ?? ''
	);

	if (choice !== 'own') return undefined;

	if (!HEX.test(background) || !HEX.test(accent))
		throw new FieldError('Pick a background and an accent color', `${prefix}Background`, row);

	return { background: background.toLowerCase(), accent: accent.toLowerCase() };
}
