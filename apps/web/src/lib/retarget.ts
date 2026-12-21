/**
 * Lets a view transition pick up from wherever the one it interrupts has got to. On its own the browser skips the
 * running transition to its end and starts the next from there, so a box halfway across the page jumps to where it was
 * heading before it turns back.
 *
 * The technique is Bramus Van Damme's startRetargetableViewTransition (view-transitions-toolkit, Apache-2.0,
 * https://www.bram.us/2026/12/20/retargetable-view-transitions/): a box keeps the motion it had, replayed as an
 * additive animation relative to where it was heading, and the new transition's motion adds onto that, so the box
 * swings round instead of stopping dead. The toolkit moves elements that stay on the page and draws every animation
 * itself. A page change swaps whole elements, and layout.css draws the motion, so this works from the parts' names and
 * the animations the stylesheet already runs.
 */

/** A box's motion still to come, relative to where it was heading. */
type Motion = { keyframes: Keyframe[]; timing: KeyframeAnimationOptions };

/** How a part of a running view transition looked, and for a box, the motion it had left. */
type Part = { style: Keyframe; motion: Motion[] };

/** What the running view transition's parts looked like when it was interrupted, by pseudo-element. */
export type Snapshot = Map<string, Part>;

/** One of the view transition's animations, and the pseudo-element it runs on (`::view-transition-group(page)`). */
type Running = { animation: Animation; effect: KeyframeEffect; pseudo: string };

/** The keys of a keyframe that aren't CSS properties. */
const NOT_STYLE = new Set(['offset', 'computedOffset', 'easing', 'composite']);

const kebab = (property: string) => property.replace(/[A-Z]/g, (char) => `-${char.toLowerCase()}`);

/** The view transition's running animations, by the pseudo-element they run on. */
const partAnimations = () =>
	Map.groupBy(
		document.getAnimations().flatMap((animation): Running[] => {
			// SAFETY: document.getAnimations() only lists animations with an effect on this document, and every effect a
			// browser makes (CSS, a transition, animate()) is a KeyframeEffect.
			const effect = animation.effect as KeyframeEffect;
			const pseudo = effect.pseudoElement;

			return pseudo?.startsWith('::view-transition-') ? [{ animation, effect, pseudo }] : [];
		}),
		({ pseudo }) => pseudo
	);

/**
 * The move an animation of a box has left, as an additive animation that ends at nothing: the browser's own goes from
 * one place to another, so it's taken relative to the last (one carried over from an earlier interruption already ends
 * at nothing, so it stays as it is). Only the move carries: a size can't be added, since a width below zero isn't one.
 */
function motionLeft({ animation, effect }: Running): Motion[] {
	const frames = effect.getKeyframes();
	const end = frames.at(-1);

	if (!end?.transform) return [];

	const toEnd = new DOMMatrix(String(end.transform)).inverse();

	const keyframes = frames.map(({ offset, easing, transform }) => ({
		offset,
		easing,
		transform: toEnd.multiply(new DOMMatrix(String(transform))).toString()
	}));

	const { delay = 0, duration } = effect.getTiming();

	return [{ keyframes, timing: { duration, delay: delay - Number(animation.currentTime), composite: 'add' } }];
}

/**
 * Reads every part of the running view transition: how it looks now, and for a box, the move it has left, which
 * stands in for where it is.
 */
export function snapshot(): Snapshot {
	const root = document.documentElement;

	return new Map(
		[...partAnimations()].map(([pseudo, running]) => {
			const computed = getComputedStyle(root, pseudo);
			const motion = running.flatMap(motionLeft);
			const properties = new Set(running.flatMap(({ effect }) => effect.getKeyframes().flatMap(Object.keys)));

			const style = Object.fromEntries(
				[...properties].flatMap((key) =>
					NOT_STYLE.has(key) || (motion.length > 0 && key === 'transform')
						? []
						: [[key, computed.getPropertyValue(kebab(key))]]
				)
			);

			return [pseudo, { style, motion }];
		})
	);
}

/** The part the frozen frame is drawn in, which layout.css keeps out of the transition that captures it. */
const FROZEN = 'frozen-frame';

/** What a copy of a part mustn't load or play again. */
const MEDIA = 'iframe, video, audio';

/**
 * Covers the page with the running view transition's parts as they look now, and returns what takes the cover off.
 * The next transition's first frame is the picture it takes of the page, which is the page the running one was
 * heading to, fully drawn, so without the cover that frame flashes the end of the move it turns round from. Each part
 * is a copy of its element, drawn where its box is and as faded in as its new picture is. The cover is a part of its
 * own, so the other parts' pictures leave it out.
 */
export function freeze() {
	const root = document.documentElement;
	const frame = document.createElement('div');

	const named = new Set(
		[...document.body.querySelectorAll<HTMLElement>('*')].filter(
			(element) => getComputedStyle(element).viewTransitionName !== 'none'
		)
	);

	frame.style.cssText = `position: fixed; inset: 0; z-index: 2147483647; pointer-events: none; overflow: clip; background: ${getComputedStyle(root).backgroundColor}; view-transition-name: ${FROZEN}`;

	for (const element of named) {
		const own = getComputedStyle(element);

		const [group, pair, image] = ['group', 'image-pair', 'new'].map((part) =>
			getComputedStyle(root, `::view-transition-${part}(${own.viewTransitionName})`)
		);

		const box = frame.appendChild(document.createElement('div'));
		// SAFETY: a copy of an HTMLElement is one.
		const copy = box.appendChild(element.cloneNode(true) as HTMLElement);
		const originals = [element, ...element.querySelectorAll<HTMLElement>('*')];

		box.style.cssText = `position: absolute; top: 0; left: 0; width: ${group.width}; height: ${group.height}; transform: ${group.transform}; transform-origin: ${group.transformOrigin}; z-index: ${group.zIndex}; overflow: ${pair.overflow}; border-radius: ${pair.borderRadius}; background-color: ${pair.backgroundColor}; box-shadow: ${pair.boxShadow}`;

		// A picture that isn't cropped (object-fit: none, top left in layout.css) is stretched to its size.
		const [scaleX, scaleY] =
			image.objectFit === 'none'
				? [1, 1]
				: [parseFloat(image.width) / element.offsetWidth, parseFloat(image.height) / element.offsetHeight];

		copy.style.cssText += `; position: absolute; top: 0; left: 0; margin: 0; box-sizing: border-box; width: ${element.offsetWidth}px; height: ${element.offsetHeight}px; font: ${own.font}; color: ${own.color}; opacity: ${image.opacity}; translate: ${image.translate}; transform: scale(${scaleX}, ${scaleY}); transform-origin: 0 0`;

		// The copies take no names (a name used twice skips the transition) and no ids or form names, and a part
		// inside this one is drawn by its own copy.
		[copy, ...copy.querySelectorAll<HTMLElement | SVGElement>('*')].forEach((node, index) => {
			node.removeAttribute('id');
			node.removeAttribute('name');
			node.style.viewTransitionName = 'none';

			if (index > 0 && named.has(originals[index])) node.style.visibility = 'hidden';
		});

		for (const media of copy.querySelectorAll(MEDIA)) media.remove();
	}

	document.body.append(frame);

	return () => frame.remove();
}

/**
 * Starts each part of `transition`, once it is ready, from `before`: a box goes on with the move it had while the new
 * one adds on top, and everything else animated (its size, a fade, corners) starts from where it was. The new
 * transition's old picture of a part is the page the interrupted one was heading to, so it takes over from that one's
 * new picture.
 */
export function retarget(transition: ViewTransition, before: Snapshot) {
	const root = document.documentElement;

	for (const [pseudo, running] of partAnimations()) {
		const was = before.get(pseudo.replace('::view-transition-old(', '::view-transition-new('));

		if (!was || pseudo.startsWith('::view-transition-new(')) continue;

		for (const { effect } of running) {
			// A CSS animation lists its from keyframe even where the stylesheet leaves it out.
			const [start, ...rest] = effect.getKeyframes();

			effect.setKeyframes([{ ...start, ...was.style }, ...rest]);
		}

		for (const { keyframes, timing } of was.motion) {
			const carried = root.animate(keyframes, { ...timing, pseudoElement: pseudo });
			const cancel = () => carried.cancel();

			// It would outlive a skipped transition and move the next one's part of the same name.
			void transition.finished.then(cancel, cancel);
		}
	}
}
