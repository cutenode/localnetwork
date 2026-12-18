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
	await cdp().send('Emulation.setEmulatedMedia', { features: [] });
	document.body.innerHTML = '';
});

describe('transitionPages', () => {
	it('fades one page into the next while the header holds still', async () => {
		await navigate('/djs', '/about');
		document.querySelector('h1')!.textContent = 'How it works';
		finish();
		await nextFrames();

		expect(parts('page')).toMatchObject({ old: { duration: 150 }, new: { duration: 260, delay: 130 } });
		expect(parts('site-header')).toMatchObject({ old: { duration: 0 }, new: { duration: 0 } });
		// The rest cross-fades: the mode sweep's still root (theme.css) is its own.
		expect(parts('root')).toMatchObject({ old: { duration: 400 }, new: { duration: 400 } });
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
