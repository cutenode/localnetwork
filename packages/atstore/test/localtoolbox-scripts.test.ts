import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { contentScripts, type Manifest } from '../src/listings/localtoolbox-scripts.ts';
import { ROOT } from '../src/run.ts';

const manifest: Manifest = JSON.parse(readFileSync(join(ROOT, 'apps/localtoolbox/src/manifest.json'), 'utf8'));

describe('contentScripts', () => {
	it("loads page-data before SoundCloud's own scripts, and the marks once the page has loaded", () => {
		expect(contentScripts(manifest, 'https://soundcloud.com/halflight/sets/warm-up-october')).toEqual({
			start: ['page-data.js'],
			css: ['content.css'],
			js: ['downloaded-store.js', 'content.js']
		});
	});

	it('loads only the gate page script on a gate, which has no stylesheet', () => {
		expect(contentScripts(manifest, 'https://droploud.com/lowtidefm/polaroid-summer')).toEqual({
			start: [],
			css: [],
			js: ['downloaded-store.js', 'gate-page.js']
		});
	});

	it('loads nothing on a page no entry matches', () => {
		expect(contentScripts(manifest, 'https://example.com/')).toEqual({ start: [], css: [], js: [] });
	});

	it('runs an entry that says no time once the page has loaded, as Chrome does', () => {
		const entry = { matches: ['<all_urls>'], js: ['late.js'] };

		expect(contentScripts({ content_scripts: [entry] }, 'https://example.com/')).toEqual({
			start: [],
			css: [],
			js: ['late.js']
		});
	});

	it('takes the stylesheets of an entry that runs early, and of one with no scripts', () => {
		const early = { matches: ['<all_urls>'], css: ['early.css'], run_at: 'document_start' as const };
		const styles = { matches: ['<all_urls>'], css: ['plain.css'] };

		expect(contentScripts({ content_scripts: [early, styles] }, 'https://example.com/')).toEqual({
			start: [],
			css: ['early.css', 'plain.css'],
			js: []
		});
	});
});
