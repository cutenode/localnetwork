/** A story's `beforeEach` that sets the page's text at 200%, as a reader who enlarges it sees it (WCAG 1.4.4). */
export const largeText = () => {
	document.documentElement.style.fontSize = '200%';

	return () => {
		document.documentElement.style.fontSize = '';
	};
};
