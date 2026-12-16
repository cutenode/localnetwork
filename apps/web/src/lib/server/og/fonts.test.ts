import { describe, expect, it } from 'vitest';
import { cjkFonts, ranges } from './fonts';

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
