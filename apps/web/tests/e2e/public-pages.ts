/**
 * Where the end-to-end network has each public page (src/routes/heads.test.ts holds this to every one there is): an
 * address, a link on another page to follow to it, when the seed makes its key at start, or why the seed has none.
 */
export type PublicPage = { path: string } | { linkedFrom: string; link: RegExp } | { skip: string };

/** An editor, which only its people may open, kept out of search. */
const EDITOR = { skip: 'an editor only its people may open' };

/** Behind spacePages, which the end-to-end network leaves off. routes/og/space-cards.test.ts draws their cards. */
const SPACE = { skip: 'behind spacePages, off on the end-to-end network' };

export const PUBLIC_PAGES = {
	'': { path: '/' },
	about: { path: '/about' },
	for: { path: '/for' },
	'for/djs': { path: '/for/djs' },
	'for/promoters': { path: '/for/promoters' },
	privacy: { path: '/privacy' },
	match: { path: '/match' },
	djs: { path: '/djs' },
	shows: { path: '/shows' },
	charts: { path: '/charts' },
	artists: { path: '/artists' },
	'artists/[id]': { path: '/artists/7d0b9c12-5e64-4f3a-8b21-c4e9a6f05d72' },
	'artists/name/[[name]]': { path: '/artists/name/Kestrel%20Unit' },
	tools: { path: '/tools' },
	'tools/[tool]': { path: '/tools/locallibrary' },
	'tools/[tool]/docs/[page]': { path: '/tools/locallibrary/docs/readme' },
	'@[handle]': { path: '/@neon.test' },
	// The seed's first mix has a tracklist.
	'@[handle]/mixes/[n]': { path: '/@neon.test/mixes/1' },
	'@[handle]/sets/[rkey]': { linkedFrom: '/@neon.test?tab=sets', link: /\/@neon\.test\/sets\/[^/"?]+/ },
	'@[handle]/press-kits/[rkey]': {
		linkedFrom: '/@neon.test?tab=press-kits',
		link: /\/@neon\.test\/press-kits\/[^/"?]+/
	},
	'@[handle]/press-kits/new': EDITOR,
	'party/new': EDITOR,
	'party/[key]/new': EDITOR,
	'party/[key]/[...rest]': SPACE,
	'venue/[key]/[[name]]': SPACE,
	'dj/[rkey]/[[name]]': { skip: "a DJ a lineup names before they're here, which the seed has none of" }
} satisfies Record<string, PublicPage>;
