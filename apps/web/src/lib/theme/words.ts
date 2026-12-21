import type { Note, NoteReason } from './code.ts';
import type { ContrastProblem, Role, Scheme } from './theme.ts';

/** What each color role is called in the editor. */
export const ROLE_NAMES: Record<Role, string> = {
	background: 'Background',
	text: 'Text',
	accent: 'Accent',
	onAccent: 'Text on accent',
	surface: 'Cards',
	border: 'Lines',
	textMuted: 'Quiet text',
	accentSoft: 'Accent wash',
	art: 'Behind covers'
};

export const SCHEME_NAMES: Record<Scheme, string> = { dark: 'Dark', light: 'Light' };

const ratio = (value: number) => `${(Math.floor(value * 10) / 10).toFixed(1)}:1`;

/**
 * A pair that fails, as the editor and a refused publish say it: "Quiet text on cards is 3.1:1 and needs 4.5:1". The
 * palette is named only when the look has both.
 */
export function problemSentence(problem: ContrastProblem, bothPalettes: boolean): string {
	const where = bothPalettes ? ` in ${SCHEME_NAMES[problem.scheme]}` : '';

	// Text on accent already says what it sits on.
	const pair =
		problem.fg === 'onAccent'
			? ROLE_NAMES.onAccent
			: `${ROLE_NAMES[problem.fg]} on ${ROLE_NAMES[problem.bg].toLowerCase()}`;

	return `${pair}${where} is ${ratio(problem.ratio)} and needs ${problem.min}:1`;
}

const REASONS: Record<NoteReason, string> = {
	'too-long': 'theme code stops at 4,096 characters',
	'not-a-setting': 'not a setting',
	'css-property': 'a CSS property, and theme code only has its own settings',
	'unknown-setting': 'not one of the settings',
	'unsafe-value': 'links, expressions and escapes aren’t allowed',
	important: '!important isn’t needed',
	'outside-blocks-only': 'goes outside @dark and @light',
	rule: 'selectors aren’t part of theme code',
	'at-rule': 'only @dark and @light blocks are read',
	'bad-font': 'not one of the fonts',
	'bad-corners': 'corners are square, soft or round',
	'bad-default': 'the default is dark or light',
	'not-a-color': 'not a color',
	'see-through': 'colors can’t be see-through',
	'no-background': 'a palette needs a background'
};

/** A note from the reader as one line under the code: "Line 4: position, a CSS property …". */
export function noteSentence(note: Note): string {
	const line = note.line === null ? '' : `Line ${note.line}: `;
	const subject = note.subject ? `${note.subject}, ` : '';

	return `${line}${subject}${REASONS[note.reason]}`;
}

/**
 * Why a color field put its value back, said under it: "blurple, not a color. Accent stays #f0509a", or "Background
 * can't be empty, so it stays #07080d".
 */
export function refusalSentence(
	role: Role,
	refused: { value: string; reason: 'not-a-color' | 'see-through' } | 'empty',
	kept: string
): string {
	if (refused === 'empty') return `${ROLE_NAMES[role]} can’t be empty, so it stays ${kept}`;

	return `${refused.value}, ${REASONS[refused.reason]}. ${ROLE_NAMES[role]} stays ${kept}`;
}
