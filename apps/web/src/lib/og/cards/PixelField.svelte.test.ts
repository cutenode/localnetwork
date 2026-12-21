import { beforeEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import { loadFonts } from '#lib/testing/fonts.ts';
import { CLEAR, type Field, LIFT, type Paint } from '../pixels.ts';
import PixelField from './PixelField.svelte';

beforeEach(loadFonts);

const everywhere: Paint = () => ['#28c8dc', 1];

const field = (container: HTMLElement) => container.querySelector('svg[data-backdrop]');

it('paints squares across the card, over its ground when given one', async () => {
	const { container } = await render(PixelField, { paint: everywhere, ground: '#14061f' });

	expect(field(container)?.getBoundingClientRect().width).toBe(1200);
	expect(field(container)?.querySelector('path')?.getAttribute('fill')).toBe('#28c8dc');
	expect(getComputedStyle(container.querySelector('div')!).backgroundColor).toBe('rgb(20, 6, 31)');
});

it('leaves the canvas showing without a ground', async () => {
	const { container } = await render(PixelField, { paint: everywhere });

	expect(container.querySelector('div')).toBeNull();
	expect(field(container)?.querySelectorAll('path')).toHaveLength(1);
});

it("keeps clear of the card's words", async () => {
	const words = { left: 0, top: 0, width: 1200, height: 630 };

	const { container } = await render(PixelField, {
		props: { paint: everywhere },
		context: new Map([[CLEAR, [words]]])
	});

	expect(field(container)?.querySelectorAll('path')).toHaveLength(0);
});

it("hands its backdrop to a clip's renderer, which draws it instead", async () => {
	const lifted: Field[] = [];

	const { container } = await render(PixelField, {
		props: { paint: everywhere, ground: '#14061f' },
		context: new Map([[LIFT, (backdrop: Field) => lifted.push(backdrop)]])
	});

	expect(lifted).toEqual([{ paint: everywhere, ground: '#14061f', square: undefined, loop: undefined }]);
	expect(field(container)).toBeNull();
	expect(container.querySelector('div')).toBeNull();
});
