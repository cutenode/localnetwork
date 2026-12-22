// What the record scripts and the queries both check or normalize, so what a record script stores and what a query
// compares it with can't drift apart. Text works byte by byte, as the SQL compares under COLLATE "C": lowercasing is
// ASCII only, so "Ä" and "ä" stay two names.

/** `value` with A to Z lowered and every other character as it is. */
export function asciiLower(value: string): string {
	// Escaping leaves nothing but ASCII to lower, and the escapes' hex digits read the same lowered, so this is three
	// calls however the text runs: QuickJS counts each call against the instruction limit, and a callback per run of
	// capitals could be 256 calls for one name (A and an accent, over and over). encodeURIComponent throws only on a lone
	// surrogate, which text from HappyView can't hold, since it comes from Rust strings.
	return decodeURIComponent(encodeURIComponent(value).toLowerCase());
}

/** `value` with a to z raised and every other character as it is, so its UTF-8 length stays the same. */
export function asciiUpper(value: string): string {
	// As asciiLower: escaping leaves only ASCII to raise, and the escapes' hex digits are already uppercase.
	return decodeURIComponent(encodeURIComponent(value).toUpperCase());
}

/** How many bytes `value` takes as UTF-8, which is what a lexicon's maxLength counts. */
export function byteLength(value: string): number {
	// An escape is %XX for each byte of a character it escapes, and what's left unescaped is ASCII, a byte each. Native
	// calls, where counting characters with a global regex costs a call per match against the instruction limit.
	const escaped = encodeURIComponent(value);

	return escaped.length - 2 * (escaped.length - escaped.replaceAll('%', '').length);
}

const SURROGATE = /[\ud800-\udfff]/;

/** -1, 0 or 1 as `a` sorts before, with or after `b` byte by byte as UTF-8, the order COLLATE "C" sorts in. */
export function compareBytes(a: string, b: string): number {
	if (a === b) return 0;

	// Code point order is UTF-8 byte order. UTF-16 code units agree, and JavaScript's own comparison (one call, where a
	// loop costs a check per character against the instruction limit) does, unless a surrogate pair is involved.
	if (!SURROGATE.test(a) && !SURROGATE.test(b)) return a < b ? -1 : 1;

	const left = a[Symbol.iterator]();
	const right = b[Symbol.iterator]();

	for (;;) {
		const x = left.next();
		const y = right.next();

		if (x.done || y.done) return x.done ? (y.done ? 0 : -1) : 1;

		const difference = (x.value.codePointAt(0) ?? 0) - (y.value.codePointAt(0) ?? 0);

		if (difference !== 0) return difference < 0 ? -1 : 1;
	}
}

/** Whitespace besides the space. */
const BREAKS = ['\t', '\n', '\v', '\f', '\r'];

/**
 * A name as the support queries key it: lowercased, with each run of whitespace as one space and none at the ends, so
 * "Ferrule " and "ferrule" credit one artist.
 */
export function normalizeName(name: string): string {
	// replaceAll, where a regex costs a call per run of whitespace against the instruction limit: breaks become spaces,
	// then each pass halves every run of them.
	let spaced = BREAKS.reduce((folded, space) => folded.replaceAll(space, ' '), asciiLower(name));

	while (spaced.includes('  ')) spaced = spaced.replaceAll('  ', ' ');

	return spaced.slice(spaced.startsWith(' ') ? 1 : 0, spaced.endsWith(' ') ? -1 : undefined);
}

/**
 * A UUID, maybe after `mbid:`, in any case. Without the u flag a case-insensitive match only folds ASCII letters into
 * each other, so it's the same as lowering A to Z first, in one pass.
 */
const MBID = /^(?:mbid:)?([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i;

/**
 * A MusicBrainz ID as a bare lowercase UUID, or undefined when it isn't one. Writers send `mbid:<uuid>` (teal.fm's
 * form) or the bare UUID, and both have to count as one recording or artist.
 */
export function musicBrainzId(value: string): string | undefined {
	return MBID.exec(value)?.[1].toLowerCase();
}
