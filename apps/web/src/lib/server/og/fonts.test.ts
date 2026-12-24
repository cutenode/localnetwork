import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { describe, expect, it } from 'vitest';
import web from '../../../../package.json' with { type: 'json' };
import { baseFonts, cardFiles, cjkFonts, ranges } from './fonts';

it('reads a unicode-range as inclusive ranges', () => {
	expect(ranges('U+0000-00FF, U+0131,U+1EA0-1EF9')).toEqual([
		[0x00, 0xff],
		[0x131, 0x131],
		[0x1ea0, 0x1ef9]
	]);
});

describe('cjkFonts', () => {
	const families = async (text: string) => (await cjkFonts(text)).map(({ name, weight }) => `${name} ${weight}`);

	it('loads nothing for text with no CJK in it', async () => {
		expect(await cjkFonts('Неоновый Прилив, Νέον 🌊')).toEqual([]);
	});

	it("loads the one file each character is in, at the words' weight and the titles'", async () => {
		expect(await families('ネオン')).toEqual(['Noto Sans jp 119 400', 'Noto Sans jp 119 900']);
	});

	it('looks in Japanese first, then Korean, then Simplified and Traditional Chinese', async () => {
		// 夜 is in Chinese too, and 们 only there.
		expect(await families('夜')).toEqual(['Noto Sans jp 108 400', 'Noto Sans jp 108 900']);
		expect(await families('네')).toEqual(['Noto Sans kr 117 400', 'Noto Sans kr 117 900']);
		expect(await families('们')).toEqual(['Noto Sans sc 118 400', 'Noto Sans sc 118 900']);
	});

	it('leaves a character none of the families has to Satori', async () => {
		// The first of CJK Extension A, which Fontsource's files leave out.
		expect(await cjkFonts('㐀')).toEqual([]);
	});
});

describe('cardFiles', () => {
	const resolve = createRequire(import.meta.url).resolve;

	it('names installed files, each once', async () => {
		const files = await cardFiles();

		expect(new Set(files).size).toBe(files.length);
		expect(() => files.map((file) => resolve(file))).not.toThrow();
	});

	// The Docker image ships only the website's own dependencies (`pnpm deploy`), so a file from a package the site gets
	// through another workspace package, like packages/ui's fonts, resolves here but is missing there.
	it("names files only from the website's own dependencies", async () => {
		const packages = new Set((await cardFiles()).map((file) => file.split('/').slice(0, 2).join('/')));

		expect([...packages].filter((name) => !(name in web.dependencies))).toEqual([]);
	});

	it('names the file of every font a card is drawn with, and what picks the fonts', async () => {
		const files = await cardFiles();
		const fonts = (pattern: RegExp) => files.filter((file) => pattern.test(file)).length;
		const cjk = /noto-sans-(jp|kr|sc|tc)\/files\//;

		expect(fonts(/\.woff2?$/) - fonts(cjk)).toBe((await baseFonts()).length);

		// Each numbered file Fontsource splits a CJK family into, at the words' weight and the titles'.
		const chunks = files
			.filter((file) => file.endsWith('/unicode.json') && cjk.test(file.replace('unicode.json', 'files/')))
			.flatMap((file) => Object.keys(JSON.parse(readFileSync(resolve(file), 'utf8'))))
			.filter((subset) => /^\[\d+\]$/.test(subset));

		expect(chunks.length).toBeGreaterThan(400);
		expect(fonts(cjk)).toBe(chunks.length * 2);
		expect(files).toEqual(
			expect.arrayContaining([
				'@fontsource/dela-gothic-one/files/dela-gothic-one-latin-400-normal.woff',
				'@fontsource-variable/archivo/unicode.json',
				'@iconify-json/noto/chars.json',
				'@iconify-json/noto/icons.json'
			])
		);
	});
});
