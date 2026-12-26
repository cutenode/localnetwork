import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { MAX_LENGTH, parseThemeCode, printThemeCode, readColor, tidyName, type Note } from './code.ts';
import { CORNERS, DISPLAY_FONTS, SCHEMES, SITE_PALETTES, type Look, type Palette } from './theme.ts';

const NIGHT_SHIFT = `/* Night Shift */
--name: "Night Shift";
--font: dela-gothic-one;
--corners: soft;
--default: dark;

@dark {
  --background: #14061f;
  --text: #f5f7fb;
  --accent: #f0509a;
  --on-accent: #0a0a0f;
}

@light {
  --background: #fff4f8;
  --text: #1a0a14;
  --accent: #b0125b;
  --on-accent: #ffffff;
}
`;

const reasons = (notes: Note[]) => notes.map((n) => `${n.kind} ${n.reason} ${n.line} ${n.subject}`);

describe('parseThemeCode', () => {
	test("reads the proposal's example", () => {
		const { look, notes } = parseThemeCode(NIGHT_SHIFT);

		expect(notes).toEqual([]);
		expect(look).toEqual({
			name: 'Night Shift',
			defaultScheme: 'dark',
			displayFont: 'dela-gothic-one',
			corners: 'soft',
			dark: { background: '#14061f', text: '#f5f7fb', accent: '#f0509a', onAccent: '#0a0a0f' },
			light: { background: '#fff4f8', text: '#1a0a14', accent: '#b0125b', onAccent: '#ffffff' }
		});
	});

	test('two lines make a whole look, with the other required colors worked out', () => {
		const { look, notes } = parseThemeCode('--background: #003b6f;\n--accent: #ff8a00;');

		expect(notes).toEqual([]);
		expect(look).toEqual({
			name: '',
			defaultScheme: 'dark',
			dark: { background: '#003b6f', accent: '#ff8a00', text: '#f5f7fb', onAccent: '#0a0a0f' }
		});
	});

	test('top-level colors on a light background make the light palette', () => {
		const { look } = parseThemeCode('--background: #ffffff;');

		expect(look.defaultScheme).toBe('light');
		expect(look.light).toEqual({ background: '#ffffff', text: '#0d0e11', accent: '#7c3aed', onAccent: '#ffffff' });
	});

	test("top-level colors go to the default scheme, and a block's own values win", () => {
		const { look } = parseThemeCode(
			'--default: light; --background: #eeeeee; --accent: #000000; @light { --accent: #222222 }'
		);

		expect(look.light).toMatchObject({ background: '#eeeeee', accent: '#222222' });
		expect(look.dark).toBeUndefined();
	});

	test('a look with only a light block defaults to light, and a default without a palette moves to one that has', () => {
		expect(parseThemeCode('@light { --background: #fafafa }').look.defaultScheme).toBe('light');
		expect(parseThemeCode('--default: light; @dark { --background: #000000 }').look.defaultScheme).toBe('dark');
		expect(parseThemeCode('--default: dark; @light { --background: #ffffff }').look.defaultScheme).toBe('light');
	});

	test("nothing at all starts from the site's colors", () => {
		expect(parseThemeCode('').look).toEqual({ name: '', defaultScheme: 'dark', dark: SITE_PALETTES.dark });
		expect(parseThemeCode('--default: light').look).toEqual({
			name: '',
			defaultScheme: 'light',
			light: SITE_PALETTES.light
		});
	});

	test('a palette without its background is an error, and the site palette stands in', () => {
		const { look, notes } = parseThemeCode('@dark { --accent: #ff0000 }');

		expect(reasons(notes)).toEqual(['error no-background null dark']);
		expect(look.dark).toEqual(SITE_PALETTES.dark);
	});

	test('an empty block is no palette, and no error', () => {
		const { look, notes } = parseThemeCode('@light {} @dark { --background: #000000 }');

		expect(notes).toEqual([]);
		expect(look.light).toBeUndefined();
	});

	test('names keep their quotes optional, lose their own double quotes and stop at 64 graphemes or 640 bytes', () => {
		expect(parseThemeCode("--name: 'Deep sea'").look.name).toBe('Deep sea');
		expect(parseThemeCode('--name: Deep sea').look.name).toBe('Deep sea');
		expect(parseThemeCode('--name: "a; b { c } /* d */"').look.name).toBe('a; b { c } /* d */');
		expect(parseThemeCode(`--name: "${'é'.repeat(70)}"`).look.name).toBe('é'.repeat(64));
		// A rainbow flag is 14 bytes, so 45 fit in 640 and the 46th isn't cut in half.
		expect(parseThemeCode(`--name: "${'🏳️‍🌈'.repeat(70)}"`).look.name).toBe('🏳️‍🌈'.repeat(45));
	});

	test('a name is only text, so url( in it is fine and !important after it is noted', () => {
		expect(parseThemeCode('--name: "url(x)"').look.name).toBe('url(x)');
		expect(reasons(parseThemeCode('--name: "A" !important').notes)).toEqual(['ignored important 1 --name']);
		expect(parseThemeCode('--name: A !important').look.name).toBe('A');
		expect(parseThemeCode('--name: "A !important"').look.name).toBe('A !important');
	});

	test('`--font: base` means the site font, and the last of a repeated setting wins', () => {
		expect(parseThemeCode('--font: anton; --font: base').look.displayFont).toBeUndefined();
		expect(parseThemeCode('--corners: round; --corners: SQUARE').look.corners).toBe('square');
	});

	test('values that fit no setting are errors, and the rest of the code still counts', () => {
		const { look, notes } = parseThemeCode(
			[
				'--font: comic-sans;',
				'--corners: wobbly;',
				'--default: green;',
				'--accent: #12345;',
				'--text: blurple;',
				'--background: #102030;'
			].join('\n')
		);

		expect(reasons(notes)).toEqual([
			'error bad-font 1 comic-sans',
			'error bad-corners 2 wobbly',
			'error bad-default 3 green',
			'error not-a-color 4 --accent',
			'error not-a-color 5 --text'
		]);
		expect(look.dark?.background).toBe('#102030');
	});

	test('settings that belong to the whole look are ignored inside a block', () => {
		const { look, notes } = parseThemeCode('@dark { --name: "x"; --font: anton; --background: #000000 }');

		expect(reasons(notes)).toEqual(['ignored outside-blocks-only 1 --name', 'ignored outside-blocks-only 1 --font']);
		expect(look.name).toBe('');
	});

	test('!important is noted and the value kept', () => {
		const { look, notes } = parseThemeCode('--background: #000000 !important;');

		expect(reasons(notes)).toEqual(['ignored important 1 --background']);
		expect(look.dark?.background).toBe('#000000');
	});
});

describe('hostile theme code', () => {
	const hostile = `/* ~*~ my page ~*~ */
body { background: url(http://tracker.example/glitter.gif) repeat; }
.profile { position: fixed; top: 0; z-index: 999; }
@import url(http://tracker.example/x.css);
@media (max-width: 1px) { body { display: none } }
@font-face { font-family: x; src: url(x.woff) }
--background: url(http://tracker.example/bg.png);
--accent: expression(alert(1));
--text: #fff\\000;
position: fixed;
--glitter: on;
color: red
`;

	test('gives only notes, line by line, and nothing outside the settings reaches the look', () => {
		const { look, notes } = parseThemeCode(hostile);

		expect(reasons(notes)).toEqual([
			'ignored rule 2 body',
			'ignored rule 3 .profile',
			'ignored at-rule 4 @import',
			'ignored at-rule 5 @media',
			'ignored at-rule 6 @font-face',
			'ignored unsafe-value 7 --background',
			'ignored unsafe-value 8 --accent',
			'ignored unsafe-value 9 --text',
			'ignored css-property 10 position',
			'ignored unknown-setting 11 --glitter',
			'ignored css-property 12 color'
		]);
		expect(look).toEqual({ name: '', defaultScheme: 'dark', dark: SITE_PALETTES.dark });
	});

	test('a comment hiding a closing brace hides it', () => {
		const { look, notes } = parseThemeCode('@dark { --background: #000000; /* } */ --accent: #ff0000 }');

		expect(notes).toEqual([]);
		expect(look.dark?.accent).toBe('#ff0000');
	});

	test('a block nested in a block is skipped as a whole', () => {
		const { look, notes } = parseThemeCode('@dark { @light { --background: #ffffff } --background: #000000 }');

		expect(reasons(notes)).toEqual(['ignored at-rule 1 @light']);
		expect(look).toMatchObject({ defaultScheme: 'dark', dark: { background: '#000000' } });
		expect(look.light).toBeUndefined();
	});

	test('a rule left open swallows the rest, and an open comment or quote ends the code or the line', () => {
		expect(parseThemeCode('body { --background: #ffffff;').look.dark).toEqual(SITE_PALETTES.dark);
		expect(parseThemeCode('--background: #ffffff; /* --background: #000000;').look.light?.background).toBe('#ffffff');
		// The open quote stops at the end of its line, so the statement runs on to the next `;` and no further.
		const open = parseThemeCode('--name: "open\n--accent: #000000;\n--background: #ffffff;').look;

		expect(open.name).toBe("'open --accent: #000000");
		expect(open.light?.background).toBe('#ffffff');
	});

	test('text that is not a declaration is noted', () => {
		expect(reasons(parseThemeCode('hello there;\n\n  }').notes)).toEqual(['ignored not-a-setting 1 hello there']);
	});

	test('code over 4 KB is read up to the limit', () => {
		const { look, notes } = parseThemeCode(`--background: #ffffff;${' '.repeat(MAX_LENGTH)}--accent: #000000;`);

		expect(reasons(notes)).toEqual([`ignored too-long null ${MAX_LENGTH}`]);
		expect(look.light?.accent).toBe('#7c3aed');
	});

	test('any text at all reads without throwing, into a look the record would take', async () => {
		await fc.assert(
			fc.property(
				fc.oneof(
					fc.string(),
					fc.string({
						unit: fc.constantFrom('{', '}', ':', ';', '/', '*', '"', "'", '@', '-', '#', '\n', ' ', 'a', '!', '(')
					}),
					fc.string({ unit: 'grapheme', maxLength: 300 }),
					fc.string({ unit: 'grapheme', maxLength: 300 }).map((name) => `--name: "${name}"`)
				),
				(source) => {
					const { look } = parseThemeCode(source);

					expect(SCHEMES).toContain(look.defaultScheme);
					expect(look[look.defaultScheme]).toBeDefined();
					expect(new TextEncoder().encode(look.name).length).toBeLessThanOrEqual(640);
					expect([...new Intl.Segmenter().segment(look.name)].length).toBeLessThanOrEqual(64);

					for (const scheme of SCHEMES) {
						for (const value of Object.values(look[scheme] ?? {})) expect(value).toMatch(/^#[0-9a-f]{6}$/);
					}
				}
			)
		);
	});
});

describe('readColor', () => {
	test.each([
		['#ABC', '#aabbcc'],
		['#a1b2c3', '#a1b2c3'],
		['#abcf', '#aabbcc'],
		['#a1b2c3ff', '#a1b2c3'],
		['HotPink', '#ff69b4'],
		['rgb(255 105 180)', '#ff69b4'],
		['rgb(255, 105, 180)', '#ff69b4'],
		['rgb(100% 0% 50%)', '#ff0080'],
		['rgb(300 .5 0)', '#ff0100'],
		['rgba(1, 2, 3, 1)', '#010203'],
		['rgb(1 2 3 / 100%)', '#010203']
	])('reads %s', (raw, hex) => {
		expect(readColor(raw)).toEqual({ hex });
	});

	test.each(['transparent', '#abc8', '#a1b2c380', 'rgba(1, 2, 3, 0.5)', 'rgb(1 2 3 / 50%)'])(
		'refuses %s as see-through',
		(raw) => {
			expect(readColor(raw)).toEqual({ error: 'see-through' });
		}
	);

	test.each([
		'#12345',
		'blurple',
		'rgb(1 2)',
		'rgb(1 2 3 / 1 / 1)',
		'rgb(a b c)',
		'rgb(1 2 3 / x)',
		'hsl(0 0% 0%)',
		''
	])('refuses %s as not a color', (raw) => {
		expect(readColor(raw)).toEqual({ error: 'not-a-color' });
	});
});

describe('tidyName', () => {
	test('keeps one line with no double quotes or backslashes', () => {
		expect(tidyName('  "Night"\tShift\\\n ')).toBe("'Night' Shift");
	});
});

const hex = fc
	.tuple(fc.nat(255), fc.nat(255), fc.nat(255))
	.map((rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`);

const palette: fc.Arbitrary<Palette> = fc.record(
	{
		background: hex,
		text: hex,
		accent: hex,
		onAccent: hex,
		surface: hex,
		border: hex,
		textMuted: hex,
		accentSoft: hex,
		art: hex
	},
	{ requiredKeys: ['background', 'text', 'accent', 'onAccent'] }
);

const look: fc.Arbitrary<Look> = fc.record(
	{
		name: fc.string({ unit: 'grapheme', maxLength: 80 }),
		defaultScheme: fc.constantFrom(...SCHEMES),
		dark: palette,
		light: palette,
		displayFont: fc.constantFrom(...DISPLAY_FONTS),
		corners: fc.constantFrom(...CORNERS)
	},
	{ requiredKeys: ['name', 'defaultScheme'] }
);

describe('printThemeCode', () => {
	test("prints the proposal's example in its tidy form", () => {
		expect(printThemeCode(parseThemeCode(NIGHT_SHIFT).look)).toBe(NIGHT_SHIFT.replace('/* Night Shift */\n', ''));
	});

	test('prints one palette at the top level, as the default', () => {
		expect(
			printThemeCode({
				name: '',
				defaultScheme: 'dark',
				light: { background: '#ffffff', text: '#000000', accent: '#0000ff', onAccent: '#ffffff' }
			})
		).toBe(
			'--default: light;\n\n--background: #ffffff;\n--text: #000000;\n--accent: #0000ff;\n--on-accent: #ffffff;\n'
		);
	});

	test("prints the site's colors for a look with no palette", () => {
		expect(printThemeCode({ name: '', defaultScheme: 'light' })).toContain('--background: #f4f4f1;');
	});

	test('reading what it printed gives back the same code, for any look', async () => {
		await fc.assert(
			fc.property(look, (l) => {
				const code = printThemeCode(l);
				const { look: read, notes } = parseThemeCode(code);

				expect(notes).toEqual([]);
				expect(printThemeCode(read)).toBe(code);
			})
		);
	});
});
