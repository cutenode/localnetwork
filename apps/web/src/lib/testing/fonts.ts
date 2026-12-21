/**
 * Loads every font the page's stylesheets declare, for a test or story to run before it draws what it measures. A
 * face that lands later redraws its text in place of the fallback's, a fraction of a pixel off: a layout-shift
 * observer reports it, and a box measured before it is off by that much. Under load, axe's target-size check once ran
 * with the fallback font, whose tracklist links sit 23px apart instead of 24. Not fonts.css's Fallback faces: they're
 * local fonts (Arial or a clone) that a machine may not have, so loading them can fail, and they're only drawn while
 * the real face is still coming.
 */
export const loadFonts = async () => {
	await Promise.all([...document.fonts].flatMap((face) => (face.family.endsWith(' Fallback') ? [] : [face.load()])));
	await document.fonts.ready;
};
