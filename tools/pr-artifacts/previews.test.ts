import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from './page.ts';
import { LINK_PREVIEWS, type Run } from './plan.ts';
import { collect } from './previews.ts';

const run: Run = {
	id: 77,
	name: 'CI',
	event: 'pull_request',
	conclusion: 'success',
	head_sha: 'abcdef1234567890abcdef1234567890abcdef12',
	html_url: 'https://github.com/cutenode/localnetwork/actions/runs/77'
};

let scratch = '';

beforeEach(() => {
	scratch = mkdtempSync(join(tmpdir(), 'pr-artifacts-previews-'));
});

afterEach(() => rmSync(scratch, { recursive: true, force: true }));

/** Draws `cards` (name to bytes) to `side`. */
const draw = (side: string, cards: Record<string, string>) => {
	mkdirSync(join(scratch, side), { recursive: true });

	for (const [name, bytes] of Object.entries(cards)) writeFileSync(join(scratch, side, `${name}.png`), bytes);
};

const out = () => join(scratch, 'artifacts/link-previews');

const saved = { 'the site': 'site', 'a set': 'set', 'an artist': 'artist' };

describe('collect', () => {
	it('keeps exactly the one card a pull request changed, before and after, and the page shows only it', () => {
		draw('base', saved);
		draw('head', { ...saved, 'a set': 'set, laid out again' });

		expect(collect(join(scratch, 'head'), join(scratch, 'base'), out())).toEqual(['a set.png']);
		expect(readFileSync(join(out(), 'before/a set.png'), 'utf8')).toBe('set');
		expect(readFileSync(join(out(), 'after/a set.png'), 'utf8')).toBe('set, laid out again');
		expect(readdirSync(join(out(), 'before'))).toEqual(['a set.png']);

		const html = page(LINK_PREVIEWS, join(scratch, 'artifacts'), run) ?? '';

		expect([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(([, title]) => title)).toEqual(['a set']);
		expect([...html.matchAll(/<figcaption>(.*?)<\/figcaption>/g)].map(([, caption]) => caption)).toEqual([
			'Before in Discord',
			'Before in iMessage',
			'Before in Bluesky',
			'After in Discord',
			'After in iMessage',
			'After in Bluesky'
		]);
		expect(html).toContain('1 share card drew differently at the head than at its base');
		// Each picture goes in once, however many frames show it.
		expect(html.split(Buffer.from('set, laid out again').toString('base64'))).toHaveLength(2);
	});

	it('keeps a card the head drops with only its before, and a new one with only its after', () => {
		draw('base', saved);
		draw('head', { 'the site': 'site', 'a set': 'set', 'a venue': 'venue' });

		expect(collect(join(scratch, 'head'), join(scratch, 'base'), out())).toEqual(['a venue.png', 'an artist.png']);
		expect(existsSync(join(out(), 'after/an artist.png'))).toBe(false);
		expect(existsSync(join(out(), 'before/a venue.png'))).toBe(false);
		expect(page(LINK_PREVIEWS, join(scratch, 'artifacts'), run)).toContain('<h2>an artist</h2><p>is gone</p>');
	});

	it('keeps nothing when the base drew no cards, as before the gallery existed', () => {
		draw('head', saved);

		expect(collect(join(scratch, 'head'), join(scratch, 'base'), out())).toEqual([]);
		expect(existsSync(out())).toBe(false);
	});
});
