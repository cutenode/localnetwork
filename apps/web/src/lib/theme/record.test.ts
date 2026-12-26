import * as fc from 'fast-check';
import { describe, expect, test } from 'vitest';
import { fromRgb, inheritTheme, lookFromTheme, themeFromLook, toRgb, type Theme } from './record.ts';
import { SITE_PALETTES, type Look } from './theme.ts';

const hex = fc
	.tuple(fc.nat(255), fc.nat(255), fc.nat(255))
	.map((rgb) => `#${rgb.map((v) => v.toString(16).padStart(2, '0')).join('')}`);

const basedOn = {
	uri: 'at://did:plc:neon/computer.localnetwork.profile/self',
	cid: 'bafyreie5737gdxlw5i64vzichcalba3z2v5n6icifvx5xytvske7mr3hpm'
};

const required = {
	background: { r: 7, g: 8, b: 13 },
	text: { r: 245, g: 247, b: 251 },
	accent: { r: 0, g: 225, b: 255 },
	onAccent: { r: 10, g: 10, b: 15 }
};

describe('toRgb and fromRgb', () => {
	test('turn #rrggbb into channels and back', () => {
		expect(toRgb('#07080d')).toEqual({ r: 7, g: 8, b: 13 });
		expect(fromRgb({ r: 0, g: 225, b: 255 })).toBe('#00e1ff');
	});

	test('round-trip every color', async () => {
		await fc.assert(
			fc.property(hex, (color) => {
				expect(fromRgb(toRgb(color))).toBe(color);
			})
		);
	});
});

describe('themeFromLook and lookFromTheme', () => {
	const look: Look = {
		name: 'Night Shift',
		defaultScheme: 'light',
		dark: SITE_PALETTES.dark,
		light: { background: '#fff4f8', text: '#1a0a14', accent: '#b0125b', onAccent: '#ffffff' },
		displayFont: 'dela-gothic-one',
		corners: 'soft'
	};

	test('keep every color as rgb in the record', () => {
		const theme = themeFromLook(look, basedOn);

		expect(theme.light).toEqual({
			background: { r: 255, g: 244, b: 248 },
			text: { r: 26, g: 10, b: 20 },
			accent: { r: 176, g: 18, b: 91 },
			onAccent: { r: 255, g: 255, b: 255 }
		});
		expect(theme.dark?.art).toEqual({ r: 5, g: 6, b: 10 });
		expect(theme).toMatchObject({ name: 'Night Shift', defaultScheme: 'light', corners: 'soft', basedOn });
	});

	test('give back the look they were given', () => {
		expect(lookFromTheme(themeFromLook(look))).toEqual(look);
	});

	test('leave out an empty name and a basedOn nobody gave', () => {
		const theme = themeFromLook({ name: '', defaultScheme: 'dark' });

		expect(theme).toEqual({ defaultScheme: 'dark' });
	});

	test("drop a font, corner style or scheme the site doesn't know", () => {
		expect(lookFromTheme({ displayFont: 'comic-neue', corners: 'wobbly', defaultScheme: 'dim' })).toEqual({
			name: '',
			defaultScheme: 'dark'
		});
	});

	test('default to the palette the theme has when the one asked for is missing', () => {
		expect(lookFromTheme({ defaultScheme: 'dark', light: required }).defaultScheme).toBe('light');
		expect(lookFromTheme({ light: required }).defaultScheme).toBe('light');
		expect(lookFromTheme({ defaultScheme: 'light' }).defaultScheme).toBe('light');
		expect(lookFromTheme({ dark: required, light: required }).defaultScheme).toBe('dark');
	});
});

describe('inheritTheme', () => {
	const party: Theme = {
		name: 'Warehouse',
		defaultScheme: 'dark',
		dark: { ...required, surface: { r: 18, g: 20, b: 28 } },
		displayFont: 'anton',
		corners: 'square',
		basedOn
	};

	test('takes each field the event leaves out from its party', () => {
		expect(inheritTheme({ corners: 'round' }, party)).toEqual({
			name: 'Warehouse',
			defaultScheme: 'dark',
			dark: party.dark,
			displayFont: 'anton',
			corners: 'round'
		});
	});

	test("replaces the party's palette whole, without its other roles", () => {
		const dark = { ...required, background: { r: 0, g: 0, b: 0 } };

		expect(inheritTheme({ dark }, party).dark).toEqual(dark);
	});

	test("never carries over the party's basedOn, and keeps the event's own", () => {
		const own = { uri: 'at://did:plc:other/computer.localnetwork.event/3mevent', cid: basedOn.cid };

		expect(inheritTheme({}, party)).not.toHaveProperty('basedOn');
		expect(inheritTheme({ basedOn: own }, party).basedOn).toEqual(own);
	});
});
