/** A story's `beforeEach` that puts a mode's class on the root, so the story's accessibility check measures it too. */
const mode = (name: 'light' | 'green') => () => {
	document.documentElement.classList.add(name);

	return () => document.documentElement.classList.remove(name);
};

/** The light palette (packages/tokens/theme.css). */
export const light = mode('light');

/** Green (packages/ui/src/theme.css). */
export const green = mode('green');
