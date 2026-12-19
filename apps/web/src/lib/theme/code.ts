import colorNames from './color-names.json' with { type: 'json' };
import {
	CORNERS,
	DISPLAY_FONTS,
	isDark,
	requiredRoles,
	ROLES,
	SCHEMES,
	SITE_PALETTES,
	type Corners,
	type DisplayFont,
	type Look,
	type Palette,
	type Role,
	type Scheme
} from './theme.ts';

/*
 * Theme code: a look written as text that reads like CSS, so owners can copy it, trade it and tweak it by hand. It is
 * not CSS. The reader takes a fixed list of settings and ignores everything else, so a page only ever gets colours,
 * a font from the site's list and a corner style (the theme code proposal on LOC-1195).
 */

/** The most theme code the reader looks at, in characters. */
export const MAX_LENGTH = 4096;

/** The most graphemes a name keeps, as the record allows. */
const MAX_NAME = 64;

/** The most UTF-8 bytes a name keeps, as the record allows (its maxLength). */
const MAX_NAME_BYTES = 640;

const UTF8 = new TextEncoder();

const PROPERTY: Record<Role, string> = {
	background: '--background',
	text: '--text',
	accent: '--accent',
	onAccent: '--on-accent',
	surface: '--surface',
	border: '--border',
	textMuted: '--text-muted',
	accentSoft: '--accent-soft',
	art: '--art'
};

/** Settings for the whole look, never one palette. */
const WHOLE_LOOK = new Set(['--font', '--corners', '--default']);

const ROLE_OF = new Map(ROLES.map((role) => [PROPERTY[role], role]));

/** Why a line was ignored (the rest of the code still counts) or is an error (it can't be saved as written). */
export type NoteReason =
	| 'too-long'
	| 'not-a-setting'
	| 'css-property'
	| 'unknown-setting'
	| 'unsafe-value'
	| 'important'
	| 'outside-blocks-only'
	| 'rule'
	| 'at-rule'
	| 'bad-font'
	| 'bad-corners'
	| 'bad-default'
	| 'not-a-colour'
	| 'see-through'
	| 'no-background';

const ERRORS = new Set<NoteReason>([
	'bad-font',
	'bad-corners',
	'bad-default',
	'not-a-colour',
	'see-through',
	'no-background'
]);

/** One thing the reader skipped or refused. `subject` is the setting, selector or value it's about. */
export type Note = { kind: 'ignored' | 'error'; reason: NoteReason; line: number | null; subject: string };

export type Parsed = { look: Look; notes: Note[] };

type Colour = { hex: string } | { error: 'not-a-colour' | 'see-through' };

const NAMED = new Map(Object.entries(colorNames));

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/;

const RGB = /^rgba?\((.*)\)$/;

/** A colour as `#rgb`, `#rrggbb`, `rgb()` or a CSS name, as lowercase #rrggbb. Anything see-through is refused. */
export function readColour(raw: string): Colour {
	const value = raw.trim().toLowerCase();

	if (value === 'transparent') return { error: 'see-through' };

	const named = NAMED.get(value);

	if (named) return { hex: named };

	const hex = HEX.exec(value)?.[1];

	if (hex) {
		const digits = hex.length > 4 ? hex : hex.replace(/./g, '$&$&');

		if (digits.length === 8 && !digits.endsWith('ff')) return { error: 'see-through' };

		return { hex: `#${digits.slice(0, 6)}` };
	}

	const args = RGB.exec(value)?.[1];

	return args === undefined ? { error: 'not-a-colour' } : readRgb(args);
}

/** The inside of `rgb()`: three channels as numbers or percentages, then an optional alpha that must be opaque. */
function readRgb(args: string): Colour {
	const [rgb, slashAlpha, ...rest] = args.split('/');
	const parts = rgb.includes(',') ? rgb.split(',') : rgb.trim().split(/\s+/);
	const alpha = slashAlpha ?? (parts.length === 4 ? parts.pop() : undefined);

	if (rest.length || parts.length !== 3) return { error: 'not-a-colour' };

	const channels: number[] = [];

	for (const part of parts) {
		const channel = amount(part, 255);

		if (channel === null) return { error: 'not-a-colour' };

		channels.push(channel);
	}

	if (alpha !== undefined) {
		const opacity = amount(alpha, 1);

		if (opacity === null) return { error: 'not-a-colour' };

		if (opacity < 1) return { error: 'see-through' };
	}

	return {
		hex: `#${channels.map((c) => Math.round(c).toString(16).padStart(2, '0')).join('')}`
	};
}

/** A number, or a percentage of `full`, held to 0 to `full`. */
function amount(raw: string, full: number): number | null {
	const match = /^(\d+(?:\.\d+)?|\.\d+)(%?)$/.exec(raw.trim());

	if (!match) return null;

	const n = match[2] ? (Number(match[1]) * full) / 100 : Number(match[1]);

	return Math.min(full, n);
}

/**
 * A name as the record and the printer keep it: one line, no quotes or backslashes, at most 64 graphemes and 640 UTF-8
 * bytes, cut between graphemes.
 */
export function tidyName(raw: string): string {
	const flat = raw
		.replace(/[\\"\p{Cc}]/gu, (c) => (c === '"' ? "'" : c === '\\' ? '' : ' '))
		.replace(/\s+/g, ' ')
		.trim();

	let bytes = 0;
	const kept: string[] = [];

	for (const { segment } of new Intl.Segmenter().segment(flat)) {
		bytes += UTF8.encode(segment).length;

		if (kept.length === MAX_NAME || bytes > MAX_NAME_BYTES) break;

		kept.push(segment);
	}

	return kept.join('').trim();
}

/** A statement: the text up to `;`, `{` or `}`, with comments blanked out, and the line it starts on. */
type Statement = { text: string; line: number; end: string };

/**
 * Splits theme code into statements. Comments become spaces, and `;`, `{` and `}` inside quotes don't count, so a name
 * can hold any of them. A quote left open ends at the end of its line, as in CSS.
 */
function* statements(source: string): Generator<Statement> {
	let text = '';
	let line = 1;
	let start: number | null = null;
	let i = 0;

	while (i < source.length) {
		const ch = source[i];

		if (ch === '/' && source[i + 1] === '*') {
			const close = source.indexOf('*/', i + 2);
			const end = close < 0 ? source.length : close + 2;

			line += countLines(source.slice(i, end));
			text += ' ';
			i = end;
			continue;
		}

		if (ch === '"' || ch === "'") {
			let j = i + 1;

			while (j < source.length && source[j] !== ch && source[j] !== '\n') j++;

			const close = source[j] === ch ? j + 1 : j;

			start ??= line;
			text += source.slice(i, close);
			i = close;
			continue;
		}

		if (ch === ';' || ch === '{' || ch === '}') {
			yield { text, line: start ?? line, end: ch };
			text = '';
			start = null;
		} else {
			if (start === null && /\S/.test(ch)) start = line;

			if (ch === '\n') line++;
			text += ch;
		}

		i++;
	}

	if (start !== null) yield { text, line: start, end: '' };
}

const countLines = (s: string) => s.split('\n').length - 1;

/** What the reader collects before it settles the look: top-level colours, each block's, and the other settings. */
type Draft = {
	name?: string;
	displayFont?: DisplayFont;
	corners?: Corners;
	defaultScheme?: Scheme;
	top: Partial<Palette>;
	blocks: Partial<Record<Scheme, Partial<Palette>>>;
};

/** Reads theme code into a look, with a note for everything it skipped or refused. It never throws. */
export function parseThemeCode(source: string): Parsed {
	const notes: Note[] = [];

	const note = (reason: NoteReason, line: number | null, subject: string) =>
		notes.push({ kind: ERRORS.has(reason) ? 'error' : 'ignored', reason, line, subject });

	if (source.length > MAX_LENGTH) note('too-long', null, String(MAX_LENGTH));

	const draft: Draft = { top: {}, blocks: {} };
	let scheme: Scheme | null = null;
	/** How deep inside a skipped rule the reader is. */
	let skipping = 0;

	for (const { text, line, end } of statements(source.slice(0, MAX_LENGTH))) {
		const said = text.trim();

		if (skipping) {
			skipping += end === '{' ? 1 : end === '}' ? -1 : 0;
			continue;
		}

		if (end === '{') {
			const block = said.toLowerCase();

			if (!scheme && (block === '@dark' || block === '@light')) {
				scheme = block === '@dark' ? 'dark' : 'light';
				draft.blocks[scheme] ??= {};
			} else {
				skipping = 1;

				if (said.startsWith('@')) note('at-rule', line, said.split(/\s/)[0]);
				else note('rule', line, said.slice(0, 40));
			}

			continue;
		}

		if (said) declare(said, line, scheme, draft, note);

		if (end === '}') scheme = null;
	}

	return { look: settle(draft, notes), notes };
}

type NoteFn = (reason: NoteReason, line: number | null, subject: string) => void;

/** One `property: value` statement, into the draft or a note. */
function declare(said: string, line: number, scheme: Scheme | null, draft: Draft, note: NoteFn) {
	if (said.startsWith('@')) return note('at-rule', line, said.split(/\s/)[0]);

	const colon = said.indexOf(':');

	if (colon < 0) return note('not-a-setting', line, said.slice(0, 40));

	const property = said.slice(0, colon).trim().toLowerCase();
	let value = said.slice(colon + 1).trim();

	if (!property.startsWith('--')) return note('css-property', line, property);

	if (property === '--name') return readName(value, line, scheme, draft, note);

	if (/url\s*\(|expression\s*\(|\\/i.test(value)) return note('unsafe-value', line, property);

	if (/!\s*important/i.test(value)) {
		value = value.replace(/!\s*important/gi, '').trim();
		note('important', line, property);
	}

	const lower = value.toLowerCase();

	if (scheme && WHOLE_LOOK.has(property)) return note('outside-blocks-only', line, property);

	switch (property) {
		case '--font':
			if (lower === 'base') delete draft.displayFont;
			else if (isOneOf(DISPLAY_FONTS, lower)) draft.displayFont = lower;
			else note('bad-font', line, value);

			return;
		case '--corners':
			if (isOneOf(CORNERS, lower)) draft.corners = lower;
			else note('bad-corners', line, value);

			return;
		case '--default':
			if (isOneOf(SCHEMES, lower)) draft.defaultScheme = lower;
			else note('bad-default', line, value);

			return;
	}

	const role = ROLE_OF.get(property);

	if (!role) return note('unknown-setting', line, property);

	const colour = readColour(value);

	if ('error' in colour) return note(colour.error, line, property);

	const palette = scheme ? (draft.blocks[scheme] ??= {}) : draft.top;

	palette[role] = colour.hex;
}

/** A name is only ever text, so only `!important` after it is worth a note. Quotes are optional. */
function readName(value: string, line: number, scheme: Scheme | null, draft: Draft, note: NoteFn) {
	if (scheme) return note('outside-blocks-only', line, '--name');

	const quoted = /^(["'])(.*?)\1(.*)$/s.exec(value);
	let [text, after] = quoted ? [quoted[2], quoted[3]] : [value, ''];

	if (!quoted && /!\s*important\s*$/i.test(text))
		[text, after] = [text.replace(/!\s*important\s*$/i, ''), '!important'];

	if (/!\s*important/i.test(after)) note('important', line, '--name');

	draft.name = tidyName(text);
}

const isOneOf = <T extends string>(list: readonly T[], value: string): value is T =>
	list.some((item) => item === value);

/**
 * The look the draft describes. Top-level colours belong to the default scheme's palette, and a block's own values win
 * over them. A palette needs its background; the other required roles are worked out when left out. With no palette at
 * all, the look starts from the site's colours.
 */
function settle(draft: Draft, notes: Note[]): Look {
	const blocks = { ...draft.blocks };
	const defaultScheme = draft.defaultScheme ?? guessDefault(draft);

	if (Object.keys(draft.top).length) blocks[defaultScheme] = { ...draft.top, ...blocks[defaultScheme] };

	const look: Look = { name: draft.name ?? '', defaultScheme };

	for (const scheme of SCHEMES) {
		const palette = blocks[scheme];

		if (!palette) continue;

		if (palette.background) look[scheme] = requiredRoles({ ...palette, background: palette.background });
		else if (Object.keys(palette).length)
			notes.push({ kind: 'error', reason: 'no-background', line: null, subject: scheme });
	}

	if (!SCHEMES.some((scheme) => look[scheme])) look[defaultScheme] = { ...SITE_PALETTES[defaultScheme] };

	if (!look[defaultScheme]) look.defaultScheme = look.dark ? 'dark' : 'light';

	if (draft.displayFont) look.displayFont = draft.displayFont;

	if (draft.corners) look.corners = draft.corners;

	return look;
}

/** The default when the code doesn't say: the block it has (dark if both), else what its top-level background suits. */
function guessDefault({ blocks, top }: Draft): Scheme {
	if (blocks.dark) return 'dark';

	if (blocks.light) return 'light';

	return top.background && !isDark(top.background) ? 'light' : 'dark';
}

function printPalette(palette: Palette, indent: string): string {
	return ROLES.filter((role) => palette[role])
		.map((role) => `${indent}${PROPERTY[role]}: ${palette[role]};\n`)
		.join('');
}

/**
 * The look as tidy theme code, always in the same order, so two people with the same look have the same code and
 * printing what the reader read gives the same text back. One palette prints without a block.
 */
export function printThemeCode(look: Look): string {
	const name = tidyName(look.name);

	const settings = [
		name && `--name: "${name}";\n`,
		look.displayFont && `--font: ${look.displayFont};\n`,
		look.corners && `--corners: ${look.corners};\n`
	].join('');

	const { dark, light } = look;

	if (dark && light)
		return `${settings}--default: ${look.defaultScheme};\n\n@dark {\n${printPalette(dark, '  ')}}\n\n@light {\n${printPalette(light, '  ')}}\n`;

	// One palette prints at the top level, which the reader gives to the default scheme, so the default is that one.
	const scheme: Scheme = dark ? 'dark' : light ? 'light' : look.defaultScheme;

	return `${settings}--default: ${scheme};\n\n${printPalette(look[scheme] ?? SITE_PALETTES[scheme], '')}`;
}
