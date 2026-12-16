import { type StartOptions, type Virtual, virtual } from '@guidepup/virtual-screen-reader';

/**
 * What a screen reader user hears, from Guidepup's Virtual Screen Reader: the spoken phrases ("combobox, Your handle,
 * invalid, required") rather than the accessibility tree they come from. It runs on any DOM, so the web app's browser
 * tests and localtoolbox's jsdom tests both import it from here.
 */
type Options = Omit<StartOptions, 'container'>;

// A read-through that never comes back to its first item has lost its way, and fails with the last things it said.
const MOST_ITEMS = 1000;

/**
 * Starts the reader on `container`, hands it to `use` (to move it, or to act while it follows focus and live regions),
 * and returns what it said while `use` ran, stopping it however `use` ends.
 */
export async function listen(container: Node, use: (reader: Virtual) => Promise<void>, options: Options = {}) {
	await virtual.start({ container, ...options });

	try {
		// Starting says the container's first item, which is where the reader is, not anything `use` did.
		const before = (await virtual.spokenPhraseLog()).length;
		await use(virtual);

		return (await virtual.spokenPhraseLog()).slice(before);
	} finally {
		await virtual.stop();
	}
}

/**
 * What the reader says moving through `container` item by item from the top, its first item included, up to where it
 * wraps to the first again.
 */
export async function readThrough(container: Node, options?: Options) {
	let phrases: string[] = [];

	await listen(
		container,
		async (reader) => {
			const first = { node: reader.activeNode, phrase: await reader.lastSpokenPhrase() };

			for (let item = 0; item < MOST_ITEMS; item++) {
				await reader.next();
				const log = await reader.spokenPhraseLog();

				if (reader.activeNode === first.node && log.at(-1) === first.phrase) {
					phrases = log.slice(0, -1);

					return;
				}
			}

			throw new Error(
				`Read ${MOST_ITEMS} items without wrapping to the first, ending: ${(await reader.spokenPhraseLog()).slice(-5).join(' | ')}`
			);
		},
		options
	);

	return phrases;
}
