import { cdp } from 'vitest/browser';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import '../../routes/layout.css';
import Cover from './Cover.svelte';
import RowCover from './RowCover.svelte';
import { COVER_STYLES, coverStill, defaultCover, drawCover, groundOf, seedFor, type CoverSpec } from './render.ts';

beforeEach(loadFonts);

/** `spec` drawn at 300 by 200, as its pixels. */
function pixels(spec: CoverSpec) {
	const c = document.createElement('canvas');
	c.width = 300;
	c.height = 200;
	const g = c.getContext('2d', { willReadFrequently: true })!;
	drawCover(g, 300, 200, spec);

	return Array.from(g.getImageData(0, 0, 300, 200).data);
}

const read = (canvas: HTMLCanvasElement) => {
	const g = canvas.getContext('2d', { willReadFrequently: true })!;

	return Array.from(g.getImageData(0, 0, canvas.width, canvas.height).data);
};

const frames = (n: number) =>
	new Promise<void>((done) => {
		const next = (left: number) => (left ? requestAnimationFrame(() => next(left - 1)) : done());
		next(n);
	});

/**
 * From here on the cover's animation frames run only when the test steps them, so a test takes the same frames in a
 * few milliseconds however busy the machine is; real ones slow to a crawl under load (LOC-1566).
 */
function stepFrames() {
	vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
	onTestFinished(() => {
		vi.useRealTimers();
	});

	return (n: number) => {
		for (let left = n; left > 0; left--) vi.advanceTimersToNextFrame();
	};
}

describe('drawCover', () => {
	it.each(COVER_STYLES)('draws %s the same twice from the same seed, and differently from another', (style) => {
		expect(pixels({ style, seed: 42 })).toEqual(pixels({ style, seed: 42 }));
		expect(pixels({ style, seed: 42 })).not.toEqual(pixels({ style, seed: 43 }));
	});

	it('takes its colors from the rekordbox names it is given', () => {
		expect(pixels({ style: 'dither', seed: 7, colors: ['pink', 'aqua'] })).not.toEqual(
			pixels({ style: 'dither', seed: 7, colors: ['red', 'blue'] })
		);
		expect(pixels({ style: 'dither', seed: 7, colors: ['pink', 'aqua'] })).toEqual(
			pixels({ style: 'dither', seed: 7, colors: ['pink', 'aqua'] })
		);
	});
});

describe('defaultCover', () => {
	it('is Dither, seeded the same from the same record key, with at most two colors', () => {
		expect(defaultCover('3lbq2w7a2xk2c')).toEqual({ style: 'dither', seed: seedFor('3lbq2w7a2xk2c') });
		expect(defaultCover('3lbq2w7a2xk2c').seed).not.toBe(defaultCover('3lbq2w7a2xk2d').seed);
		expect(defaultCover('x', ['pink', 'aqua', 'red']).colors).toEqual(['pink', 'aqua']);
	});
});

describe('coverStill', () => {
	it('saves a thumbnail at exactly 1:1 and a header at exactly 3:2', () => {
		const thumbnail = coverStill({ style: 'glow', seed: 1 }, 'thumbnail', 600);
		const header = coverStill({ style: 'glow', seed: 1 }, 'header', 600);

		expect([thumbnail.width, thumbnail.height]).toEqual([600, 600]);
		expect([header.width, header.height]).toEqual([600, 400]);
	});
});

describe('Cover', () => {
	it('is hidden from screen readers and drawn at its kind of ratio', async () => {
		const { container } = await render(Cover, {
			cover: { style: 'dither', seed: 3 },
			kind: 'thumbnail',
			class: 'w-40'
		});

		const canvas = container.querySelector('canvas')!;
		await frames(2);

		expect(canvas).toHaveAttribute('aria-hidden', 'true');
		expect(canvas).toHaveClass('aspect-square');
		expect(read(canvas).some((v, i) => i % 4 !== 3 && v > 0)).toBe(true);
	});

	it("waits on the first seed's ground, not the page's color", async () => {
		const { container } = await render(Cover, { cover: { style: 'glow', seed: 0 }, class: 'w-40' });
		const probe = document.createElement('div');
		probe.style.color = groundOf({ style: 'glow', seed: 0 });
		document.body.append(probe);
		onTestFinished(() => probe.remove());

		expect(getComputedStyle(container.querySelector('canvas')!).backgroundColor).toBe(getComputedStyle(probe).color);
	});

	it("draws the Text style in whatever face the theme's --font-mono names", async () => {
		onTestFinished(() => {
			document.documentElement.style.removeProperty('--font-mono');
		});

		const inFace = async (family: string) => {
			document.documentElement.style.setProperty('--font-mono', family);
			const { container } = await render(Cover, { cover: { style: 'text', seed: 11 }, class: 'w-80' });
			await frames(2);

			return read(container.querySelector('canvas')!);
		};

		expect(await inFace('serif')).not.toEqual(await inFace('monospace'));
		expect(await inFace('monospace')).toEqual(await inFace('monospace'));
	});

	it('holds still under the pointer when `still` is set', async () => {
		const { container } = await render(Cover, { cover: { style: 'spectrum', seed: 3 }, still: true, class: 'w-80' });
		const canvas = container.querySelector('canvas')!;
		await frames(2);
		const before = read(canvas);
		const box = canvas.getBoundingClientRect();
		const step = stepFrames();
		canvas.dispatchEvent(
			new PointerEvent('pointermove', { clientX: box.left + box.width * 0.2, clientY: box.top + 10, bubbles: true })
		);
		step(20);

		expect(read(canvas)).toEqual(before);
	});

	it('leans toward the pointer when it may move', async () => {
		const { container } = await render(Cover, { cover: { style: 'spectrum', seed: 3 }, class: 'w-80' });
		const canvas = container.querySelector('canvas')!;
		await frames(2);
		const before = read(canvas);
		const box = canvas.getBoundingClientRect();
		const step = stepFrames();
		canvas.dispatchEvent(
			new PointerEvent('pointermove', { clientX: box.left + box.width * 0.2, clientY: box.top + 10, bubbles: true })
		);
		step(20);

		expect(read(canvas)).not.toEqual(before);
	});
});

describe('Cover in motion', () => {
	const reducedMotion = (value: 'reduce' | 'no-preference') =>
		cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });

	afterEach(() => reducedMotion('no-preference'));

	/** A spectrum cover, drawn, with what it looks like at rest, a way to point at it, and its frames to step. */
	async function spectrum() {
		const { container } = await render(Cover, { cover: { style: 'spectrum', seed: 3 }, class: 'w-80' });
		const canvas = container.querySelector('canvas')!;
		await frames(2);
		const box = canvas.getBoundingClientRect();

		const point = () =>
			canvas.dispatchEvent(
				new PointerEvent('pointermove', { clientX: box.left + box.width * 0.2, clientY: box.top + 10, bubbles: true })
			);

		return { canvas, rest: read(canvas), point, step: stepFrames() };
	}

	it('eases back to how it looks at rest once the pointer leaves', async () => {
		const { canvas, rest, point, step } = await spectrum();
		point();
		step(20);
		expect(read(canvas)).not.toEqual(rest);

		canvas.dispatchEvent(new PointerEvent('pointerleave'));
		// Each frame closes 12% of the gap, so it's within 1% of rest, and settles there, in under 40.
		step(60);

		expect(read(canvas)).toEqual(rest);
	});

	it('stops drawing once it has settled under a pointer that stopped', async () => {
		const { canvas, point, step } = await spectrum();
		point();
		// Each frame closes 12% of the gap to the pointer's lean, so it's within 0.1% of it in under 60.
		step(90);
		// A mark of the test's own, which the cover would paint over if it were still drawing.
		const g = canvas.getContext('2d')!;
		g.fillStyle = '#00ff00';
		g.fillRect(0, 0, 4, 4);
		const marked = read(canvas);
		step(10);

		expect(read(canvas)).toEqual(marked);
	});

	it('eases back to rest when the pointer leaves after it has settled', async () => {
		const { canvas, rest, point, step } = await spectrum();
		point();
		// Settled under the pointer, as above, so no frame is pending when it leaves.
		step(90);
		expect(read(canvas)).not.toEqual(rest);

		canvas.dispatchEvent(new PointerEvent('pointerleave'));
		step(60);

		expect(read(canvas)).toEqual(rest);
	});

	it('holds still under the pointer with reduced motion', async () => {
		await reducedMotion('reduce');
		const { canvas, rest, point, step } = await spectrum();
		point();
		step(20);

		expect(read(canvas)).toEqual(rest);
	});
});

describe('RowCover', () => {
	/** The 1:1 cover a row draws for `record`, as its pixels. */
	const drawn = async (record: string) => {
		const { container } = await render(RowCover, { record });
		const canvas = container.querySelector('canvas')!;
		await frames(2);

		expect(canvas).toHaveClass('aspect-square');

		return read(canvas);
	};

	it('draws the cover its page opens on, from its record key or the key at the end of its at:// URI', async () => {
		const fromUri = await drawn('at://did:plc:root/community.lexicon.calendar.event/3mwinter');

		expect(fromUri).toEqual(await drawn('3mwinter'));
		expect(fromUri).not.toEqual(await drawn('at://did:plc:root/community.lexicon.calendar.event/3mspring'));
	});
});
