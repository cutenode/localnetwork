import { cdp } from 'vitest/browser';
import type { NavigationTarget, OnNavigate } from '$app/navigation';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { morphName, transitionPages } from './page-transitions.ts';
// How long each part fades is down to the site's stylesheet, so the test runs with it.
import '../routes/layout.css';

const reducedMotion = () =>
	cdp().send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });

const target = (path: string): NavigationTarget => ({
	params: {},
	route: { id: null },
	url: new URL(path, location.origin),
	scroll: null
});

/** Ends the navigation the last `navigate` started, as SvelteKit does once the new page is drawn. */
let finish = () => {};

/** A goto from `from` to `to`, as onNavigate gets it. */
const navigate = (from: string, to: string) =>
	transitionPages({
		from: target(from),
		to: target(to),
		type: 'goto',
		willUnload: false,
		shallow: false,
		complete: new Promise<void>((resolve) => (finish = resolve))
	} satisfies OnNavigate);

/** The running animations of the view transition's parts named `name`, by part. */
const parts = (name: string) =>
	Object.fromEntries(
		document
			.getAnimations()
			.flatMap(({ effect }) =>
				effect instanceof KeyframeEffect && effect.pseudoElement?.endsWith(`(${name})`) ? [effect] : []
			)
			.map((effect) => [effect.pseudoElement?.replace(/^::view-transition-|\(.*$/g, ''), effect.getTiming()])
	);

/** Waits two frames, long enough for a view transition to start its animations. */
const nextFrames = () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));

beforeEach(() => {
	document.body.innerHTML = `
		<header style="view-transition-name: site-header; view-transition-class: still">Local Network</header>
		<main style="view-transition-name: page"><h1>Find DJs</h1></main>`;
});

afterEach(async () => {
	finish();

	for (const animation of document.getAnimations()) animation.finish();
	// A finished transition lets go of the page on a later frame.
	await nextFrames();
	await cdp().send('Emulation.setEmulatedMedia', { features: [] });
	document.body.innerHTML = '';
});

describe('transitionPages', () => {
	it('fades the old page out, then raises the new one in, while the header holds still', async () => {
		await navigate('/djs', '/about');
		document.querySelector('h1')!.textContent = 'How it works';
		finish();
		await nextFrames();

		expect(parts('page')).toMatchObject({ old: { duration: 120 }, new: { duration: 360, delay: 150 } });
		expect(parts('site-header')).toMatchObject({ old: { duration: 0 }, new: { duration: 0 } });
		// The rest cross-fades: the mode sweep's still root (theme.css) is its own.
		expect(parts('root')).toMatchObject({ old: { duration: 120 }, new: { duration: 300, delay: 150 } });
	});

	it('opens only the card for the page it leads to, and the rest of its list leaves with the page', async () => {
		document.querySelector('main')!.innerHTML = ['/@halflight.test', '/@glasshouse.test']
			.map(
				(href, index) =>
					`<article data-morph="${href}" style="view-transition-name: card-${index}; view-transition-class: card"></article>`
			)
			.join('');

		await navigate('/djs', '/@halflight.test');
		finish();
		await nextFrames();

		// Its box grows on the glide while its contents trade places.
		expect(parts('card-0')).toMatchObject({
			group: { duration: 480 },
			'image-pair': { duration: 480 },
			old: { duration: 60 },
			new: { duration: 240, delay: 120 }
		});
		expect(parts('card-1')).toEqual({});
	});

	it('waits for a named photo on the new page to load before it captures the page', async () => {
		let loaded = () => {};

		const photo = document.createElement('img');
		photo.style.viewTransitionName = 'photo';
		photo.decode = () => new Promise<void>((resolve) => (loaded = resolve));

		await navigate('/djs', '/@halflight.test');
		document.querySelector('main')!.append(photo);
		finish();
		await new Promise((resolve) => setTimeout(resolve, 100));

		expect(parts('page')).toEqual({});
		loaded();
		await expect.poll(() => parts('page')).toHaveProperty('new');
	});

	it('stops waiting for a photo that takes too long to load', async () => {
		const photo = document.createElement('img');
		photo.style.viewTransitionName = 'photo';
		photo.decode = () => new Promise<void>(() => {});

		await navigate('/djs', '/@halflight.test');
		document.querySelector('main')!.append(photo);
		finish();

		await expect.poll(() => parts('page'), { timeout: 1000 }).toHaveProperty('new');
	});

	it('names nothing between transitions, so the page draws as if it had no names', () => {
		expect(getComputedStyle(document.querySelector('main')!).viewTransitionName).toBe('none');
	});

	it('swaps a page in place when only its query changes', () => {
		expect(navigate('/djs?genre=techno', '/djs?genre=house')).toBeUndefined();
	});

	it('swaps pages in place under reduced motion', async () => {
		await reducedMotion();
		expect(navigate('/djs', '/about')).toBeUndefined();
	});

	it('swaps pages in place in a browser without view transitions', () => {
		Object.defineProperty(document, 'startViewTransition', { value: undefined, configurable: true });

		try {
			expect(navigate('/djs', '/about')).toBeUndefined();
		} finally {
			Reflect.deleteProperty(document, 'startViewTransition');
		}
	});
});

describe('morphName', () => {
	it('makes a name CSS takes from any key', () => {
		const name = morphName('photo', 'at://did:plc:neon/computer.localnetwork.profile/self');

		expect(CSS.supports('view-transition-name', name)).toBe(true);
	});

	it('gives different keys different names', () => {
		expect(morphName('name', 'a:b')).not.toBe(morphName('name', 'a_3a_b'));
	});
});
