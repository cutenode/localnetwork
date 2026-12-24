/**
 * Measuring for a profile's header (LOC-1697): how big its name can be, and how many genres fit. Both need the page's
 * fonts and width, so they run in the browser, after the header is drawn at its defaults.
 */

/**
 * How many lines `el`'s text takes now, all of it: by its scroll height, so a line clamp that cuts it short (as `split`
 * does to the tagline) doesn't hide the lines it cut.
 */
export function lineCount(el: HTMLElement): number {
	const style = getComputedStyle(el);
	const line = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;

	return Math.max(1, Math.round(el.scrollHeight / line));
}

/** A name's fitted size in pixels, and whether it still takes more than one line at it. */
export type NameFit = { size: number; wraps: boolean };

/**
 * The largest size, from `max` down to `min` pixels, for a name in `el`: on one line, as big as fills its box, or, when
 * it can't fit on one line even at `min`, as big as keeps it to the lines it takes at `min`. It leaves `el` at that size
 * and says whether it wraps.
 */
export function fitName(el: HTMLElement, max: number, min: number): NameFit {
	const at = (size: number) => {
		el.style.fontSize = `${size}px`;

		return lineCount(el);
	};

	if (at(max) === 1) return { size: max, wraps: false };

	// What one line needs at `max`, so the size that just fits is a ratio away.
	el.style.whiteSpace = 'nowrap';
	const ratio = el.clientWidth / el.scrollWidth;
	el.style.whiteSpace = '';

	for (let size = Math.floor(max * ratio); size >= min; size--) if (at(size) === 1) return { size, wraps: false };

	const lines = at(min);
	let low = min;
	let high = max;

	while (high - low > 1) {
		const mid = Math.floor((low + high) / 2);

		if (at(mid) <= lines) low = mid;
		else high = mid;
	}

	at(low);

	return { size: low, wraps: true };
}

/**
 * How many of `items` fit in `rows` rows with `more` (a "+N genres" chip, the list's last item, whose label goes in its
 * first child) after them, when they
 * don't all fit. It shows and hides them as it goes, and leaves them as it found the answer: all shown and `more`
 * hidden when they fit.
 */
export function fitRows(
	items: HTMLElement[],
	more: HTMLElement,
	rows: number,
	label: (hidden: number) => string
): number {
	const rowsNow = (shown: HTMLElement[]) => new Set(shown.map((item) => item.offsetTop)).size;

	items.forEach((item) => (item.hidden = false));
	more.hidden = true;

	if (rowsNow(items) <= rows) return items.length;
	more.hidden = false;

	for (let count = items.length - 1; count > 0; count--) {
		items.forEach((item, index) => (item.hidden = index >= count));
		(more.firstElementChild ?? more).textContent = label(items.length - count);

		if (rowsNow([...items.slice(0, count), more]) <= rows) return count;
	}

	return 1;
}
