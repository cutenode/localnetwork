import { cdp } from 'vitest/browser';
import type { NavigationTarget, OnNavigate } from '$app/navigation';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadFonts } from '#lib/testing/fonts.ts';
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

	describe('interrupted by another navigation', () => {
		/** A box named on both pages, at `left`, styled with `css` too. */
		const box = (left: number, css = '') => {
			const element =
				document.querySelector<HTMLElement>('#box') ?? document.body.appendChild(document.createElement('div'));

			element.id = 'box';
			element.style.cssText = `position: absolute; top: 0; left: ${left}px; width: ${left ? 300 : 100}px; height: 40px; view-transition-name: box; ${css}`;
		};

		/** The running transition's animations, held still `at` ms in. */
		const holdAt = (at: number) =>
			document.getAnimations().forEach((animation) => {
				animation.pause();
				animation.currentTime = at;
			});

		const look = (pseudo: string) => {
			const { transform, width, opacity, clipPath } = getComputedStyle(document.documentElement, pseudo);

			return { x: new DOMMatrix(transform).e, width: parseFloat(width), opacity: Number(opacity), clipPath };
		};

		/** Goes from `/djs` to a profile, held `at` ms in, then back, held at its start. What was there and what is. */
		const backMidway = async (at: number, pseudo: { was: string; is: string }) => {
			box(0);
			await navigate('/djs', '/@halflight.test');
			box(400);
			finish();
			await document.activeViewTransition!.ready;
			holdAt(at);
			const was = look(pseudo.was);

			await navigate('/@halflight.test', '/djs');
			box(0);
			finish();
			await document.activeViewTransition!.ready;
			holdAt(0);

			return { was, is: look(pseudo.is) };
		};

		it('turns a moving part round from where it is, not from where it was heading', async () => {
			const { was, is } = await backMidway(120, {
				was: '::view-transition-group(box)',
				is: '::view-transition-group(box)'
			});

			expect(was.x).toBeGreaterThan(100);
			expect(was.x).toBeLessThan(400);
			expect(is.x).toBeCloseTo(was.x, 0);
			expect(is.width).toBeCloseTo(was.width, 0);
		});

		it('shows the parts where they are, not where they were heading, while the way back takes its picture', async () => {
			const group = '::view-transition-group(box)';
			const card = 'view-transition-class: card';

			await loadFonts();
			// A card inside the page, beside a player.
			document.querySelector('main')!.innerHTML = '<div id="box"></div><audio></audio>';
			box(0, card);
			await navigate('/djs', '/@halflight.test');
			box(400, card);
			finish();
			await document.activeViewTransition!.ready;
			holdAt(120);
			const was = look(group);

			// What's on the page as the next transition starts, which is what it captures on its first frame.
			let drawn: DOMRect[] = [];
			let players = 0;

			new MutationObserver(([{ addedNodes }], observer) => {
				observer.disconnect();
				players = document.querySelectorAll('audio').length;
				drawn = [...addedNodes]
					.flatMap((node) => (node instanceof Element ? [...node.querySelectorAll('*')] : []))
					.flatMap((part) =>
						part.checkVisibility({ visibilityProperty: true }) ? [part.getBoundingClientRect()] : []
					);
			}).observe(document.body, { childList: true });

			await navigate('/@halflight.test', '/djs');

			expect(drawn).toContainEqual(
				expect.objectContaining({ x: expect.closeTo(was.x, 0), width: expect.closeTo(was.width, 0) })
			);
			// Not where it was heading, inside the page's picture or out of it.
			expect(drawn).not.toContainEqual(expect.objectContaining({ x: 400 }));
			expect(players).toBe(1);

			box(0, card);
			finish();
			await document.activeViewTransition!.ready;

			// The cover is gone once the picture is taken, and isn't drawn in the transition.
			expect(document.body.children).toHaveLength(2);
			expect(getComputedStyle(document.documentElement, '::view-transition-group(frozen-frame)').display).toBe('none');
			expect(look(group).x).toBeCloseTo(was.x, 0);
		});

		it('turns a part round again when the way back is interrupted too', async () => {
			const group = '::view-transition-group(box)';

			await backMidway(120, { was: group, is: group });
			holdAt(60);
			const was = look(group);

			await navigate('/djs', '/@halflight.test');
			box(400);
			finish();
			await document.activeViewTransition!.ready;
			holdAt(0);

			expect(look(group).x).toBeCloseTo(was.x, 0);
		});

		it('turns a part round while the page has animations of its own, and leaves those alone', async () => {
			const spinner = document.body.appendChild(document.createElement('span'));

			const spin = new KeyframeEffect(
				spinner,
				{ rotate: ['0turn', '1turn'] },
				{ duration: 1000, iterations: Infinity }
			);

			new Animation(spin, document.timeline).play();

			const { was, is } = await backMidway(120, {
				was: '::view-transition-group(box)',
				is: '::view-transition-group(box)'
			});

			expect(is.x).toBeCloseTo(was.x, 0);
			expect(spin.getKeyframes().map(({ rotate }) => rotate)).toEqual(['0turn', '1turn']);
			expect(spin.composite).toBe('replace');
			spinner.remove();
		});

		it('lets go of the carried motion once the transition ends, so it moves nothing after', async () => {
			await backMidway(120, { was: '::view-transition-group(box)', is: '::view-transition-group(box)' });
			const transition = document.activeViewTransition!;

			transition.skipTransition();
			await transition.finished;

			await expect.poll(() => parts('box')).toEqual({});
		});

		it('fades the page it was heading to out from as far as it had come in', async () => {
			const { was, is } = await backMidway(250, {
				was: '::view-transition-new(page)',
				is: '::view-transition-old(page)'
			});

			expect(was.opacity).toBeGreaterThan(0);
			expect(was.opacity).toBeLessThan(1);
			expect(is.opacity).toBeCloseTo(was.opacity, 2);
		});

		it('lets a mode sweep end where it is going, rather than carry its circle into the page', async () => {
			const sweep = document.startViewTransition({ update: () => {}, types: ['theme'] });
			await sweep.ready;
			document.documentElement.animate(
				{ clipPath: ['circle(0px at 0px 0px)', 'circle(100px at 0px 0px)'] },
				{ duration: 550, pseudoElement: '::view-transition-new(root)' }
			);

			await navigate('/djs', '/about');
			finish();
			await document.activeViewTransition!.ready;

			expect(look('::view-transition-old(root)').clipPath).toBe('none');
		});

		it('ends the running transition when the next change swaps in place', async () => {
			await navigate('/djs', '/about');
			finish();
			await document.activeViewTransition!.ready;

			expect(navigate('/about?page=2', '/about?page=3')).toBeUndefined();
			expect(document.activeViewTransition).toBeNull();
		});
	});

	it('drops a navigation that fails or is cut short, without an error', async () => {
		const complete = Promise.withResolvers<void>();

		await transitionPages({
			from: target('/djs'),
			to: target('/about'),
			type: 'goto',
			willUnload: false,
			shallow: false,
			complete: complete.promise
		});
		const transition = document.activeViewTransition!;

		complete.reject(new Error('aborted'));
		await transition.finished;

		expect(document.activeViewTransition).toBeNull();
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
