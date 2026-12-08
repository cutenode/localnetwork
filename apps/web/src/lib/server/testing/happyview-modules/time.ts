// `internal.time` for the TypeScript scripts FakeHappyView runs (vite.config.ts points the specifier here), as
// happyview-quickjs's builtins.rs answers it.

/** What chrono's `parse_from_rfc3339` takes: a date, `T`, `t` or a space, a time, and `Z` or an offset. */
const RFC_3339 = /^\d{4}-\d{2}-\d{2}[Tt ]\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:[Zz]|[+-]\d{2}:\d{2})$/;

export default {
	/** Unix milliseconds. */
	now: () => Date.now(),
	to_iso8601(ms: number): string {
		const at = new Date(Math.trunc(ms));

		if (Number.isNaN(at.getTime())) throw new Error(`timestamp out of range: ${ms}`);

		return at.toISOString();
	},
	/** Unix milliseconds, or null for text that doesn't parse. */
	from_iso8601(text: string): number | null {
		const ms = RFC_3339.test(text) ? Date.parse(text.toUpperCase().replace(' ', 'T')) : Number.NaN;

		return Number.isNaN(ms) ? null : ms;
	}
};
