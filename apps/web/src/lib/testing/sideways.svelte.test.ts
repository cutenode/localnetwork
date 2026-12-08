import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { page } from 'vitest/browser';
import { sticksOut } from './sideways.ts';

// A screen-reader-only label, as Tailwind's `sr-only` draws it.
const SR_ONLY =
	'position: absolute; width: 1px; height: 1px; overflow: hidden; clip: rect(0, 0, 0, 0); white-space: nowrap';

const draw = (html: string) => {
	document.body.innerHTML = html;
};

beforeEach(() => page.viewport(390, 844));

afterEach(() => document.body.replaceChildren());

describe('sticksOut', () => {
	it('passes a page that fits a phone', () => {
		draw('<main><h1>Neon Tide</h1><p>Hypnotic, rolling techno for late rooms.</p></main>');

		expect(sticksOut()).toBeUndefined();
	});

	it('names an element wider than a phone, and how far it reaches', () => {
		draw('<main><p>Fits</p><div id="poster" class="card wide" style="width: 600px">Too wide</div></main>');

		expect(sticksOut()).toBe('<div#poster.card.wide> reaches 600px: the page is 600px wide in a 390px viewport');
	});

	it('names the overlong title, not each box it stretched', () => {
		draw(
			'<ul style="display: grid"><li><span class="title" style="white-space: nowrap">Low Tide (Dub) with a remix credit far too long for one line of a phone</span></li></ul>'
		);

		expect(sticksOut()).toMatch(/^<span\.title> reaches/);
	});

	it('passes a wide row that scrolls in a box of its own', () => {
		draw('<div style="overflow-x: auto"><div style="width: 900px">A wide table</div></div>');

		expect(sticksOut()).toBeUndefined();
	});

	it("names a screen-reader-only label in a scrolling row that isn't positioned, which the row doesn't clip", () => {
		draw(
			`<div style="overflow-x: auto; white-space: nowrap"><span style="display: inline-block; width: 600px">Tracks</span><span class="label" style="${SR_ONLY}">Sort by tempo</span></div>`
		);

		expect(sticksOut()).toMatch(/^<span\.label> reaches/);
	});

	it('passes the same label once the row is positioned, so the row clips it', () => {
		draw(
			`<div style="position: relative; overflow-x: auto; white-space: nowrap"><span style="display: inline-block; width: 600px">Tracks</span><span style="${SR_ONLY}">Sort by tempo</span></div>`
		);

		expect(sticksOut()).toBeUndefined();
	});
});
