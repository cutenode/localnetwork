import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright';
import { describe, expect, it } from 'vitest';
import { pick, save, screenshots, STILL } from '../src/captures.ts';
import { screenshot } from '../src/render.ts';
import type { Capture, Listing } from '../src/types.ts';

const capture = (file: string): Capture => ({ file, bytes: Buffer.from(file) });

const captures = ['player.png', 'library.png', 'drives.png', 'demo-track.json'].map(capture);

const listing: Listing = {
	id: 'test',
	name: 'test',
	eyebrow: 'test',
	icon: 'icon.svg',
	glow: '#ffffff',
	hero: { shots: ['player'], frame: { kind: 'panel' } },
	screenshots: ['library', 'player'],
	page: true,
	capture: async () => captures
};

describe('pick', () => {
	it('picks screenshots by name, in the order asked', () => {
		expect(pick(captures, ['library', 'player']).map(String)).toEqual(['library.png', 'player.png']);
	});

	it('names a screenshot that was not made, and what was', () => {
		expect(() => pick(captures, ['report'])).toThrow(
			'no report.png among player.png, library.png, drives.png, demo-track.json'
		);
	});
});

describe('screenshots', () => {
	it("is the listing's screenshots alone, numbered in its order", () => {
		expect(screenshots(listing, captures)).toEqual([
			{ file: 'screenshot-1-library.png', field: 'screenshots', png: Buffer.from('library.png') },
			{ file: 'screenshot-2-player.png', field: 'screenshots', png: Buffer.from('player.png') }
		]);
	});
});

describe('STILL', () => {
	it('takes a page partway through an animation as it is once the animation is over', async () => {
		const browser = await chromium.launch();

		try {
			const page = await browser.newPage({ viewport: { width: 40, height: 20 } });

			const body = (style: string) =>
				page.setContent(
					`<style>@keyframes fade { from { background: #000 } }</style><body style="margin: 0; ${style}">`
				);

			await body('background: #fff');
			const over = await screenshot(page, STILL);

			// A minute's fade from black to white, a moment in.
			await body('background: #fff; animation: fade 60s linear');

			expect(await screenshot(page, STILL)).toEqual(over);
		} finally {
			await browser.close();
		}
	});
});

describe('save', () => {
	it('leaves the folder holding the files and nothing else', () => {
		const folder = join(mkdtempSync(join(tmpdir(), 'atstore-save-')), 'captures');
		save(folder, [capture('old.png')]);
		writeFileSync(join(folder, 'stray.txt'), 'left over');

		save(folder, captures);

		expect(readdirSync(folder).toSorted()).toEqual(['demo-track.json', 'drives.png', 'library.png', 'player.png']);
		expect(readFileSync(join(folder, 'drives.png'), 'utf8')).toBe('drives.png');
	});
});
