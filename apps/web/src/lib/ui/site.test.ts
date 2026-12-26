import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { markColors, modes, siteStyle, type Site } from '@localnetwork/ui/site.ts';
import { sites } from '@localnetwork/ui/sites.ts';
import locallibrary from '@localnetwork/ui/sites/locallibrary.ts';
import localparty from '@localnetwork/ui/sites/localparty.ts';
import localtoolkit from '@localnetwork/ui/sites/localtoolkit.ts';
import prty from '@localnetwork/ui/sites/prty.ts';

describe('sites', () => {
	test("holds every file in sites/, in the switcher's order", () => {
		expect(sites.map(({ name }) => name)).toEqual([
			'localnetwork',
			'localparty',
			'locallibrary',
			'localtoolkit',
			'prty.dev'
		]);
	});

	test("each has a story of its own in the network frame's stories", () => {
		const stories = readFileSync(join(import.meta.dirname, 'NetworkFrame.stories.svelte'), 'utf8');

		for (const { name } of sites) expect(stories, name).toContain(`<Story name="${name}"`);
	});
});

describe('siteStyle', () => {
	test("sets the site's accent and ink for every mode", () => {
		expect(siteStyle(localparty)).toBe(
			'--site-accent-dark: #00b7e5; --site-ink-dark: #0a0a0f; --site-accent-light: #692aff; --site-ink-light: #ffffff; --site-accent-green: #ffa9c3; --site-ink-green: #0a0a0f;'
		);
	});
});

describe("a site's mark", () => {
	test('has bars of all three lengths and no others', () => {
		for (const { name, bars } of sites) {
			expect(new Set(bars), name).toEqual(new Set([8, 14, 20]));
		}
	});

	test("draws its tall bars in its own accent, and its other lengths in two other sites'", () => {
		const names = sites.map(({ name }) => name);

		for (const { name, logo } of sites) {
			expect(names, name).toEqual(expect.arrayContaining(Object.values(logo)));
			expect(new Set(Object.values(logo)).size, name).toBe(3);
		}

		// localparty has no color of its own, so its tall bars are prty.dev's (its Green).
		const own = sites.filter(({ name }) => name !== 'localparty');

		expect(own.map(({ logo }) => logo.tall)).toEqual(own.map(({ name }) => name));
		expect(localparty.logo.tall).toBe('prty.dev');
	});

	test('colors each bar by its length, in every mode', () => {
		const accent = (site: Site, mode: (typeof modes)[number]) => site.accent[mode].accent;

		for (const mode of modes) {
			const [short, middle, tall] = [locallibrary, localtoolkit, prty].map((site) => accent(site, mode));

			expect(markColors(localparty, sites)[mode]).toEqual([short, middle, tall, middle, short]);
		}
	});

	test("throws on a site that isn't in sites/", () => {
		expect(() => markColors({ ...localparty, logo: { ...localparty.logo, tall: 'nowhere' } }, sites)).toThrow(
			'No site is named nowhere'
		);
	});
});

describe("localparty's accent", () => {
	test("is locallibrary's in Dark, localtoolkit's in Light and prty.dev's in Green", () => {
		expect(localparty.accent.dark).toEqual(locallibrary.accent.dark);
		expect(localparty.accent.light).toEqual(localtoolkit.accent.light);
		expect(localparty.accent.green).toEqual(prty.accent.green);
	});
});
