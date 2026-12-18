import type { PageMeta } from './meta.ts';

/** Bluesky's post limit, counted in graphemes, as its composer counts. */
const POST_LIMIT = 300;

const graphemes = (text: string) =>
	Array.from(new Intl.Segmenter('en', { granularity: 'grapheme' }).segment(text), ({ segment }) => segment);

/**
 * Whether a page can be shared: it has metadata and isn't kept out of search. Every page only its people or a link token
 * open sets `noindex` (a draft, or a private event, ADR 0015), so their links never leave the site this way. A few public
 * pages kept out of search, like an unclaimed DJ's, go without too.
 */
export const isShareable = (meta: PageMeta | undefined): meta is PageMeta => !!meta && !meta.noindex;

/**
 * A post about a page: its title, then its canonical address on the next line, which Bluesky turns into a link card.
 * The address is built from the page's path alone, so a token in the visited address never gets in. A title too long
 * for the post is cut to fit with an ellipsis, and one with no room left at all is left out.
 */
export function shareText({ title, url }: Pick<PageMeta, 'title' | 'url'>): string {
	const room = POST_LIMIT - graphemes(url).length - 1;
	const letters = graphemes(title);

	if (letters.length <= room) return `${title}\n${url}`;

	if (room < 2) return url;

	const cut = letters
		.slice(0, room - 1)
		.join('')
		.trimEnd();

	return `${cut}…\n${url}`;
}

/** Bluesky's compose intent with `text` in its box, for the person to post or change (docs.bsky.app intent links). */
export const composeIntentUrl = (text: string) => `https://bsky.app/intent/compose?text=${encodeURIComponent(text)}`;
