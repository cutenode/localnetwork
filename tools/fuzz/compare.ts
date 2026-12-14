// How each fuzz target's coverage moved since the numbers kept from an earlier run, for both fuzzers: the Rust
// targets' corpus replay (report.ts, from llvm-cov) and the website's Jazzer.js replay (apps/web/scripts/fuzz.ts,
// from istanbul). They measure different things, so each passes its own metrics. A drop is a warning and never a
// failure: a smaller corpus, or new code the corpus hasn't reached yet, lowers the numbers without a bug.

/** Each target's percentages on `metrics`, as coverage.json keeps them. */
export type Numbers<Metric extends string> = Record<string, Record<Metric, number>>;

// How far a percentage has to fall to warn: a replay of the same corpus over the same code can
// still move by a region or two (onelibrary encrypts each input under a salt drawn for the process).
const DROP = 0.1;

/** How many points `now` is from `before`, to the hundredth both are kept to. */
const points = (now: number, before: number) => Math.round((now - before) * 100) / 100;

/** Each target of `now` that fell on some metric since `last`, as a line saying how far. */
export function drops<Metric extends string>(
	metrics: readonly Metric[],
	now: Numbers<Metric>,
	last: Numbers<Metric>
): string[] {
	return Object.entries(now).flatMap(([target, percents]) => {
		const before = last[target];

		if (before === undefined) return [];

		const fell = metrics.filter((metric) => points(percents[metric], before[metric]) <= -DROP);

		if (fell.length === 0) return [];

		return [`${target}: ${fell.map((metric) => `${metric} ${percents[metric]}% (was ${before[metric]}%)`).join(', ')}`];
	});
}

/** The GitHub warning for a line of `drops`. */
export const warning = (line: string) => `::warning title=Fuzz coverage dropped::${line}`;

const change = (now: number, before: number | undefined) => {
	if (before === undefined) return '';

	const moved = points(now, before);

	return moved === 0 ? ' (same)' : ` (${moved > 0 ? '+' : ''}${moved})`;
};

/** The Markdown table of `now` under `intro`, each percentage with its change since `last`. */
export function table<Metric extends string>(
	metrics: readonly Metric[],
	now: Numbers<Metric>,
	last: Numbers<Metric> | undefined,
	intro: string
): string[] {
	const rows = Object.entries(now).map(([target, percents]) => {
		const cells = metrics.map((metric) => `${percents[metric]}%${change(percents[metric], last?.[target]?.[metric])}`);

		return `| ${target} | ${cells.join(' | ')} |`;
	});

	const headings = metrics.map((metric) => metric[0].toUpperCase() + metric.slice(1));

	return [
		'## Fuzz coverage',
		'',
		intro,
		'',
		`| Target | ${headings.join(' | ')} |`,
		`| --- |${' ---: |'.repeat(metrics.length)}`,
		...rows
	];
}
