// What a pull request's body says to the checks. Every field a check or workflow reads sits in one
// collapsed table at the end of the body, one row per value:
//
//   <details><summary>Checks and links</summary>
//
//   <!-- pr-meta -->
//   | Field | Value |
//   | --- | --- |
//   | Issue | Fixes LOC-123 |
//   | Diagrams checked | [`apps/web/README.md#sign-in`](https://github.com/...): only a log line changed |
//   | Budget raise | `web/initial_js +3560`: the new font |
//   <!-- /pr-meta -->
//
//   </details>
//
// Linear's GitHub integration and GitHub's closing keywords both read an issue in a table cell inside
// <details> (LOC-1542's check on #1136). Bodies written before the table had these as loose lines:
// `diagrams-checked: <name>: <why>` and `Budget-Raise: <metric> +<amount>: <why>`, which `moved`
// turns into rows.

/** Linear's closing and non-closing magic words (https://linear.app/docs/github#magic-words). */
const MAGIC_WORDS = [
	'close',
	'closes',
	'closed',
	'closing',
	'fix',
	'fixes',
	'fixed',
	'fixing',
	'resolve',
	'resolves',
	'resolved',
	'resolving',
	'complete',
	'completes',
	'completed',
	'completing',
	'implement',
	'implements',
	'implemented',
	'implementing',
	'linear issue',
	'ref',
	'refs',
	'references',
	'part of',
	'contributes to',
	'toward',
	'towards'
];

/** The rows people write. Any other row is a workflow's, or unknown, and the checks skip it. */
export const FIELDS = { issue: 'Issue', checked: 'Diagrams checked', raise: 'Budget raise' } as const;

/** A table row: its field and its value, as Markdown. */
export type Row = { field: string; value: string };

/** A diagram a body says still holds, by `<file>#<heading>` or by `<file>` for all of its diagrams. */
export type Checked = { name: string; why: string };

/** A budget raise: how much `metric` may grow on top of its allowance. */
export type Raise = { metric: string; amount: number; why: string };

const OPEN = '<!-- pr-meta -->';

const CLOSE = '<!-- /pr-meta -->';

const SUMMARY = '<details><summary>Checks and links</summary>';

const words = MAGIC_WORDS.map((word) => word.replace(' ', '\\s+')).join('|');

// Where an HTML comment ends, as GitHub shows a body: at `-->` or `--!>`, and `<!-->` and `<!--->`
// are whole, empty comments.
const EMPTY_COMMENT = '<!---?>';

const COMMENT_END = '--!?>';

// The template's hints are HTML comments, and their example references would count, so a comment
// (up to its end, or the end of the text) is matched first and named nothing.
const inBody = new RegExp(
	`${EMPTY_COMMENT}|<!--[\\s\\S]*?(?:${COMMENT_END}|$)|(?:^|[^\\p{L}\\p{N}_])(?:${words})\\s+(loc-\\d+)`,
	'giu'
);

// A comment's start or end, or an empty comment, which ends any comment it's in.
const commentMark = new RegExp(`${EMPTY_COMMENT}|<!--|${COMMENT_END}`, 'g');

const inBranch = /(?:^|[^a-z0-9])(loc-\d+)(?![0-9])/gi;

/**
 * The LOC issues a pull request names, the way Linear's GitHub integration links them: a magic word
 * before `LOC-123` anywhere in the body, table or not, or the identifier in the branch name
 * (`bnb/loc-123-...`, from "Copy git branch name"). Each once, as `LOC-123`, in the order they appear.
 */
export const namedIssues = (body: string | null, branch: string): string[] => {
	const found = [...(body ?? '').matchAll(inBody), ...branch.matchAll(inBranch)].flatMap(([, id]) =>
		id === undefined ? [] : [id.toUpperCase()]
	);

	return [...new Set(found)];
};

const block = /<!-- pr-meta -->\r?\n([\s\S]*?)<!-- \/pr-meta -->/g;

/** A cell's text: `|` and `\` escaped, so any value round-trips, and a line break as a space. */
const cell = (text: string) => text.replace(/[\\|]/g, '\\$&').replace(/\s*\r?\n\s*/g, ' ');

/** The cells of a table line, split at each unescaped `|` and unescaped. */
function cells(line: string): string[] {
	const found: string[] = [];
	let current = '';

	for (const part of line
		.trim()
		.replace(/^\|/, '')
		.matchAll(/\\[\\|]|\||[^\\|]+|\\/g)) {
		const [token] = part;

		if (token !== '|') {
			current += token.length === 2 && token.startsWith('\\') ? token[1] : token;
			continue;
		}

		found.push(current.trim());
		current = '';
	}

	return current.trim() === '' ? found : [...found, current.trim()];
}

/** Every row of every table between the markers in `text`, the header and its rule left out. */
export function rowsIn(text: string): Row[] {
	return [...text.matchAll(block)].flatMap(([, table]) =>
		table
			.split(/\r?\n/)
			.filter((line) => line.trim().startsWith('|'))
			.slice(2)
			.flatMap((line) => {
				const [field, value = ''] = cells(line);

				return field === undefined ? [] : [{ field, value }];
			})
	);
}

/** `rows` as the collapsed block, ready to end a body. */
export function rendered(rows: Row[]): string {
	const lines = rows.map(({ field, value }) => `| ${cell(field)} | ${cell(value)} |`);

	return [SUMMARY, '', OPEN, '| Field | Value |', '| --- | --- |', ...lines, CLOSE, '', '</details>'].join('\n');
}

// The first block, with the <details> around it when it has one.
const wrapped =
	/(?:<details><summary>Checks and links<\/summary>\s*)?<!-- pr-meta -->[\s\S]*?<!-- \/pr-meta -->(?:\s*<\/details>)?/;

/** `body` with its block holding `rows`: the first block replaced where it is, or one added at the end. */
export function withRows(body: string, rows: Row[]): string {
	if (!wrapped.test(body)) return `${body.trimEnd()}\n\n${rendered(rows)}\n`;

	return body.replace(wrapped, () => rendered(rows));
}

const named = /^(?:\[`?([^\]`]+)`?\]\([^)]*\)|`([^`]+)`|(\S+?)):\s+(\S.*)$/;

const raised = /^`?(\S+) \+(\d+)`?:\s+(\S.*)$/;

/** A `Diagrams checked` value: its name, plain, in backticks or as a link's text, then `: <why>`. */
function checkedIn(value: string): Checked[] {
	const [, link, code, plain, why] = named.exec(value) ?? [];
	const name = link ?? code ?? plain;

	return name === undefined || why === undefined ? [] : [{ name, why }];
}

/** A `Budget raise` value or trailer: `<metric> +<amount>: <why>`, the first two maybe in backticks. */
function raiseIn(value: string): Raise[] {
	const [, metric, amount, why] = raised.exec(value) ?? [];

	return metric === undefined || why === undefined ? [] : [{ metric, amount: Number(amount), why }];
}

/** Each line of `text`, and whether it's read as a loose line: not in a hint (an HTML comment) or the block. */
function scanned(text: string): { line: string; read: boolean }[] {
	let inComment = false;
	let inBlock = false;

	return text.split(/\r?\n/).map((line) => {
		const trimmed = line.trim();

		inBlock ||= trimmed === OPEN;
		const read = !inComment && !inBlock && !trimmed.startsWith('<!--');

		inBlock &&= trimmed !== CLOSE;

		for (const [mark] of line.matchAll(commentMark)) inComment = mark === '<!--';

		return { line, read };
	});
}

// The loose lines bodies had before the table, each with the key that starts it.
const LINES = { checked: /^diagrams-checked:\s+(.*)$/, raise: /^budget-raise:\s+(.*)$/i };

// A line that names issues and nothing else, such as `Fixes LOC-1, part of LOC-2.`
const issueLine = new RegExp(`^(?:(?:${words})\\s+(?:loc-\\d+|#\\d+)[.,;]?\\s*)+$`, 'iu');

const issueRef = new RegExp(`(${words})\\s+(loc-\\d+|#\\d+)`, 'giu');

/** `name`'s link to its file on main, so a reader can open the diagram from the table. */
export const linked = (name: string) => `[\`${name}\`](https://github.com/cutenode/localnetwork/blob/main/${name})`;

/** The rows a loose line becomes: none for a line that isn't one, or doesn't parse. */
function rowsOf(line: string): Row[] {
	const trimmed = line.trim();
	const checked = checkedIn(LINES.checked.exec(trimmed)?.[1] ?? '');
	const raises = raiseIn(LINES.raise.exec(trimmed)?.[1] ?? '');
	const issues = issueLine.test(trimmed) ? [...trimmed.matchAll(issueRef)] : [];

	return [
		...issues.map(([, word, id]) => ({ field: FIELDS.issue, value: `${word.replace(/\s+/g, ' ')} ${id}` })),
		...checked.map(({ name, why }) => ({ field: FIELDS.checked, value: `${linked(name)}: ${why}` })),
		...raises.map(({ metric, amount, why }) => ({ field: FIELDS.raise, value: `\`${metric} +${amount}\`: ${why}` }))
	];
}

/** The rows `text`'s loose lines would become. */
const looseRows = (text: string) => scanned(text).flatMap(({ line, read }) => (read ? rowsOf(line) : []));

const valuesOf = <T>(rows: Row[], field: string, read: (value: string) => T[]) =>
	rows.flatMap((row) => (row.field.toLowerCase() === field.toLowerCase() ? read(row.value) : []));

/** The diagrams the table in `body` says still hold. */
export const checkedDiagrams = (body: string): Checked[] => valuesOf(rowsIn(body), FIELDS.checked, checkedIn);

/** The raises in loose `Budget-Raise: <metric> +<amount>: <why>` lines, as commit trailers are. */
export const lineRaises = (text: string): Raise[] => valuesOf(looseRows(text), FIELDS.raise, raiseIn);

// Merged pull requests' bodies from before the table still have loose Budget-Raise lines, and the
// budgets read back a week of them (creep.ts). Two weeks after the table landed, none are left to read.
const LOOSE_BODY_LINES_UNTIL = '2027-01-05';

/** The raises a pull request's `body` declares: its table's, and its loose lines' until they're gone. */
export const bodyRaises = (body: string, today = new Date().toISOString().slice(0, 10)): Raise[] => [
	...valuesOf(rowsIn(body), FIELDS.raise, raiseIn),
	...(today <= LOOSE_BODY_LINES_UNTIL ? lineRaises(body) : [])
];

/**
 * `body` with its loose lines moved into the block, after any rows it had: a line that only names
 * issues becomes Issue rows, and `diagrams-checked:` and `Budget-Raise:` lines a row each. Hints
 * stay as they are, and a body with nothing to move comes back unchanged, so moving twice is moving once.
 */
export function moved(body: string): string {
	const kept: string[] = [];
	const rows = rowsIn(body);
	const before = rows.length;
	let justMoved = false;

	for (const { line, read } of scanned(body)) {
		const found = read ? rowsOf(line) : [];

		rows.push(...found);

		// A blank line that a moved line leaves next to another goes too.
		const isDoubled: boolean = justMoved && line.trim() === '' && kept.at(-1)?.trim() === '';

		justMoved = found.length > 0 || (justMoved && isDoubled);

		if (found.length === 0 && !isDoubled) kept.push(line);
	}

	return rows.length > before ? withRows(kept.join('\n'), rows) : body;
}
