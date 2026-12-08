/** Whether a box stays inside one of its own containers, which clips it or scrolls it, so it can't widen the page. */
function contained(element: Element) {
	let box = getComputedStyle(element);

	if (box.position === 'fixed') return true;

	for (let parent = element.parentElement; parent && parent !== document.body; parent = parent.parentElement) {
		const style = getComputedStyle(parent);

		// An absolutely positioned box is clipped only by the box it's positioned against and that box's own containers,
		// so a scrolling row that isn't positioned lets a screen-reader-only label in it out.
		if (box.position === 'absolute' && style.position === 'static') continue;

		if (style.overflowX !== 'visible' || style.position === 'fixed') return true;

		box = style;
	}

	return false;
}

/**
 * What makes the page wider than its viewport, so it scrolls sideways: the innermost element that reaches past the
 * right edge, as its tag, id and classes, with how far it reaches. Undefined when the page fits.
 */
export function sticksOut(): string | undefined {
	const { clientWidth, scrollWidth } = document.documentElement;

	if (scrollWidth <= clientWidth) return undefined;

	const past = [...document.body.querySelectorAll('*')].filter(
		(element) => element.getBoundingClientRect().right > clientWidth && !contained(element)
	);

	// Each box an overlong one stretched reaches past the edge too; the one at the bottom is what to fix.
	const culprit = past.find((element) => !past.some((other) => other !== element && element.contains(other)));
	const reach = `the page is ${scrollWidth}px wide in a ${clientWidth}px viewport`;

	if (!culprit) return reach;

	const id = culprit.id ? `#${culprit.id}` : '';
	const classes = [...culprit.classList].map((name) => `.${name}`).join('');

	return `<${culprit.localName}${id}${classes}> reaches ${Math.ceil(culprit.getBoundingClientRect().right)}px: ${reach}`;
}
