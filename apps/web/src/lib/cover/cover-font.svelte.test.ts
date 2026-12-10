import { cdp } from 'vitest/browser';
import { afterEach, expect, it } from 'vitest';
import { render } from 'vitest-browser-svelte';
import Cover from './Cover.svelte';
// The site's faces, so the Text style's has a font file to load. A file of its own, so its page starts without it loaded.
import '../../routes/layout.css';

const cover = { style: 'text', seed: 11 } as const;

const drawn = async () => (await render(Cover, { cover, class: 'w-80' })).container.querySelector('canvas')!;

const read = (canvas: HTMLCanvasElement) =>
	Array.from(canvas.getContext('2d')!.getImageData(0, 0, canvas.width, canvas.height).data);

const frames = (n: number) =>
	new Promise<void>((done) => {
		const next = (left: number) => (left ? requestAnimationFrame(() => next(left - 1)) : done());
		next(n);
	});

// A font file that takes a while to arrive, as over a real network, so the cover has painted and settled before it's in.
const slowNetwork = async (latency: number) => {
	await cdp().send('Network.enable');
	await cdp().send('Network.setCacheDisabled', { cacheDisabled: latency > 0 });
	await cdp().send('Network.emulateNetworkConditions', {
		offline: false,
		latency,
		downloadThroughput: -1,
		uploadThroughput: -1
	});
};

afterEach(() => slowNetwork(0));

it("draws the Text style again in the site's mono once that face has loaded", async () => {
	const mono = `500 12px ${getComputedStyle(document.documentElement).getPropertyValue('--font-mono')}`;
	await slowNetwork(1000);
	const early = await drawn();
	await frames(2);
	// Nothing else on this page sets text in the mono, so this cover first paints in a fallback face.
	expect(document.fonts.check(mono)).toBe(false);

	await document.fonts.ready;
	expect(document.fonts.check(mono)).toBe(true);
	const late = await drawn();
	await frames(2);

	expect(read(early)).toEqual(read(late));
});
