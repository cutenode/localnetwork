/**
 * A story's `beforeEach` for Green (src/lib/ui/theme.css), which applies under a `green` class on the root, so the
 * story's accessibility check measures contrast in it too.
 */
export const green = () => {
	document.documentElement.classList.add('green');

	return () => document.documentElement.classList.remove('green');
};
