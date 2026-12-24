import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, test } from 'vitest';
import { siteStyle, sites } from '@localnetwork/ui/site.ts';
import localparty from '@localnetwork/ui/sites/localparty.ts';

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
			'--site-accent-dark: #00e1ff; --site-ink-dark: #0a0a0f; --site-accent-light: #7c3aed; --site-ink-light: #ffffff; --site-accent-green: #ff9eca; --site-ink-green: #0a0a0f;'
		);
	});
});
