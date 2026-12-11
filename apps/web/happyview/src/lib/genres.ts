// How alike genres are, by the taxonomy's families, for the searches' genre filter and matchPerformers' genre fit.
import { asciiLower, byteLength } from './checks';
import { list } from './directory';
import { GENRE_ALIASES, GENRE_FAMILIES, type GenreFamily } from './taxonomy';

/**
 * Family by genre, then by family id, so a family's id (like 'bass') finds it even when it isn't one of its genres; and
 * the pairs of families that share audiences, keyed both ways round. Built on first use: HappyView runs a module's top
 * level when it checks the project, with stand-ins for what it imports.
 */
let lookups: { family: Map<string, GenreFamily>; near: Set<string> } | undefined;

function families() {
	if (lookups) return lookups;

	const family = new Map<string, GenreFamily>();

	for (const each of GENRE_FAMILIES) for (const genre of each.genres) family.set(genre, each);

	for (const each of GENRE_FAMILIES) if (!family.has(each.id)) family.set(each.id, each);

	const near = new Set(
		GENRE_FAMILIES.flatMap((each) => each.near.flatMap((id) => [`${each.id}|${id}`, `${id}|${each.id}`]))
	);

	lookups = { family, near };

	return lookups;
}

/** Each genre as normalizeGenres made it, or null for one that normalizes to nothing usable. */
const normalized = new Map<string, string | null>();

/**
 * Normalized genres without blanks, duplicates, or anything over 48 bytes, at most `max` of them. Normalizing works like
 * normalizeGenre in src/lib/taxonomy/genres.ts minus NFKC and non-ASCII lowercasing; callers normalize with the app's
 * first, so this only has to agree on what that produces. Memoized per input, since performers share genres.
 */
export function normalizeGenres(inputs: readonly string[] | undefined, max: number): string[] {
	const out: string[] = [];
	const seen = new Set<string>();

	for (const input of list(inputs)) {
		let genre = normalized.get(input);

		if (genre === undefined) {
			const spaced = asciiLower(input)
				.replace(/[ \t\n\v\f\r_]+/g, ' ')
				.replace(/^ /, '')
				.replace(/ $/, '');

			const aliased = Object.hasOwn(GENRE_ALIASES, spaced) ? GENRE_ALIASES[spaced] : spaced;

			genre = aliased === '' || byteLength(aliased) > 48 ? null : aliased;
			normalized.set(input, genre);
		}

		if (genre === null || seen.has(genre)) continue;

		seen.add(genre);
		out.push(genre);

		if (out.length === max) break;
	}

	return out;
}

/**
 * How alike two normalized genres are: 1 when equal, 0.75 for a family's headline genre (or id) against another of its
 * genres, 0.6 for two other genres of one family, 0.3 across neighbouring families, otherwise 0.
 */
function similarity(left: string, right: string): number {
	if (left === right) return 1;

	const { family, near } = families();
	const a = family.get(left);
	const b = family.get(right);

	if (!a || !b) return 0;

	if (a === b) {
		const head = a.genres[0];

		return left === a.id || right === a.id || left === head || right === head ? 0.75 : 0.6;
	}

	return near.has(`${a.id}|${b.id}`) ? 0.3 : 0;
}

/** Every genre's similarity to `wanted`, leaving out zeros, so comparing a performer's genres is a lookup each. */
export function similarities(wanted: string): Map<string, number> {
	const out = new Map([[wanted, 1]]);

	for (const genre of families().family.keys()) {
		const value = similarity(wanted, genre);

		if (value > 0) out.set(genre, value);
	}

	return out;
}
