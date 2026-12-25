import { readFileSync } from 'node:fs';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import {
	type Checked,
	FIELDS,
	type Raise,
	bodyRaises,
	checkedDiagrams,
	lineRaises,
	moved,
	namedIssues,
	rendered,
	rowsIn,
	withRows
} from './pr-meta.ts';

const table = (...lines: string[]) =>
	['<!-- pr-meta -->', '| Field | Value |', '| --- | --- |', ...lines, '<!-- /pr-meta -->'].join('\n');

describe('namedIssues', () => {
	it('reads closing and non-closing magic words in the description', () => {
		expect(namedIssues('Fixes LOC-12.\n\nPart of loc-3, and closes LOC-4', 'feature')).toEqual([
			'LOC-12',
			'LOC-3',
			'LOC-4'
		]);
	});

	it('reads a two-word magic word across a line break', () => {
		expect(namedIssues('This is part\nof LOC-7', 'feature')).toEqual(['LOC-7']);
	});

	it('reads an issue in a table cell', () => {
		expect(namedIssues(table('| Issue | Part of LOC-8 |'), 'feature')).toEqual(['LOC-8']);
	});

	it("reads the branch Linear's copy git branch name gives", () => {
		expect(namedIssues(null, 'bnb/loc-1386-linear-as-code')).toEqual(['LOC-1386']);
	});

	it('names each issue once, description first', () => {
		expect(namedIssues('Fixes LOC-9', 'bnb/loc-9-thing')).toEqual(['LOC-9']);
	});

	it("skips bare identifiers, relation words, words that only end in one, and the template's hints", () => {
		const body = 'See LOC-1. Related to LOC-2. Suffixes LOC-3. <!-- Fixes LOC-4 -->';

		expect(namedIssues(body, 'v10101a/green-mode')).toEqual([]);
	});

	it('reads what follows a comment, and nothing in one left open', () => {
		expect(namedIssues('<!-- Fixes LOC-1 --> Fixes LOC-2 <!-- Fixes LOC-3', 'feature')).toEqual(['LOC-2']);
	});

	it('ends a comment where GitHub does: at --!>, and at once for an empty one', () => {
		const body = '<!-- Fixes LOC-1 --!> Fixes LOC-2 <!--> Fixes LOC-3 <!---> Fixes LOC-4';

		expect(namedIssues(body, 'feature')).toEqual(['LOC-2', 'LOC-3', 'LOC-4']);
	});

	it('skips a branch where the identifier runs into more digits or letters', () => {
		expect(namedIssues('', 'bnb/aloc-12-x')).toEqual([]);
	});
});

describe('rowsIn', () => {
	it('reads each row after the header, with escaped pipes and backslashes and links kept', () => {
		const body = table(
			'| Issue | Fixes LOC-1 |',
			'| Diagrams checked | [`a.md#b`](https://x.test/a.md#b): a \\| b, and c:\\\\d |',
			'| Something new | kept |'
		);

		expect(rowsIn(`Text.\n\n${body}\n`)).toEqual([
			{ field: 'Issue', value: 'Fixes LOC-1' },
			{ field: 'Diagrams checked', value: '[`a.md#b`](https://x.test/a.md#b): a | b, and c:\\d' },
			{ field: 'Something new', value: 'kept' }
		]);
	});

	it('reads every block, gives a row with no value an empty one, and skips an empty row and a table outside the markers', () => {
		const body = `| Field | Value |\n| --- | --- |\n| Issue | Fixes LOC-9 |\n\n${table('| Issue |', '|')}\n${table('| A | b')}`;

		expect(rowsIn(body)).toEqual([
			{ field: 'Issue', value: '' },
			{ field: 'A', value: 'b' }
		]);
	});

	it('gives a body with no block no rows', () => {
		expect(rowsIn('Fixes LOC-1\n')).toEqual([]);
	});
});

describe('withRows', () => {
	const rows = [{ field: FIELDS.issue, value: 'Fixes LOC-2' }];

	it('adds the collapsed block at the end of a body without one', () => {
		expect(withRows('## What and why\n\nText.\n\n', rows)).toBe(
			[
				'## What and why',
				'',
				'Text.',
				'',
				'<details><summary>Checks and links</summary>',
				'',
				'<!-- pr-meta -->',
				'| Field | Value |',
				'| --- | --- |',
				'| Issue | Fixes LOC-2 |',
				'<!-- /pr-meta -->',
				'',
				'</details>',
				''
			].join('\n')
		);
	});

	it('replaces the block where it is, and nothing around it', () => {
		const body = `Before.\n\n${rendered([{ field: 'Old', value: 'x' }])}\n\nAfter $& $1.\n`;

		expect(withRows(body, rows)).toBe(`Before.\n\n${rendered(rows)}\n\nAfter $& $1.\n`);
	});

	it('replaces markers that lost their <details>, with the whole block', () => {
		expect(withRows(`Before.\n\n${table('| Old | x |')}\n`, rows)).toBe(`Before.\n\n${rendered(rows)}\n`);
	});
});

describe('checkedDiagrams', () => {
	it('reads a name plain, in backticks or as a link, in any case of the field', () => {
		const body = table(
			'| Diagrams checked | apps/a/README.md#x: one |',
			'| diagrams checked | `apps/a/README.md`: two |',
			'| Diagrams checked | [`apps/b.md#y`](https://github.com/o/r/blob/main/apps/b.md#y): three |',
			'| Diagrams checked | [apps/c.md](c): four |'
		);

		expect(checkedDiagrams(body)).toEqual([
			{ name: 'apps/a/README.md#x', why: 'one' },
			{ name: 'apps/a/README.md', why: 'two' },
			{ name: 'apps/b.md#y', why: 'three' },
			{ name: 'apps/c.md', why: 'four' }
		]);
	});

	it('skips a row with no reason, and loose lines', () => {
		const body = `diagrams-checked: apps/a.md: loose\n\n${table('| Diagrams checked | apps/a.md: |', '| Diagrams checked | apps/a.md |')}`;

		expect(checkedDiagrams(body)).toEqual([]);
	});
});

describe('lineRaises', () => {
	it('reads trailers as git log prints them, in any case of the key', () => {
		const log = 'Budget-Raise: size/binary +100: a decoder\n\nbudget-raise: size/binary +20: its tables\r\n';

		expect(lineRaises(log)).toEqual([
			{ metric: 'size/binary', amount: 100, why: 'a decoder' },
			{ metric: 'size/binary', amount: 20, why: 'its tables' }
		]);
	});

	it('takes no line without an amount or a reason, and none in a hint or the block', () => {
		const text = [
			'Budget-Raise: size/binary: a decoder',
			'Budget-Raise: size/binary +5:',
			'Budget-Raise: size/binary 5: x',
			'<!--',
			'Budget-Raise: size/binary +5: a hint',
			'-->',
			table('| Field | Budget-Raise: size/binary +5: in a cell |')
		].join('\n');

		expect(lineRaises(text)).toEqual([]);
	});

	it('reads the lines after a hint that ends at --!>, and after an empty one', () => {
		const text = [
			'<!--',
			'Budget-Raise: a/b +1: a hint',
			'--!>',
			'Budget-Raise: a/b +2: after it',
			'<!-->',
			'Budget-Raise: a/b +3: after an empty one'
		].join('\n');

		expect(lineRaises(text)).toEqual([
			{ metric: 'a/b', amount: 2, why: 'after it' },
			{ metric: 'a/b', amount: 3, why: 'after an empty one' }
		]);
	});
});

describe('bodyRaises', () => {
	const body = `Budget-Raise: a/b +1: loose\n\n${table('| Budget raise | `c/d +2`: in the table |')}`;

	it("reads the table, and a loose line until merged bodies' loose lines are gone", () => {
		expect(bodyRaises(body, '2027-01-05')).toEqual([
			{ metric: 'c/d', amount: 2, why: 'in the table' },
			{ metric: 'a/b', amount: 1, why: 'loose' }
		]);
		expect(bodyRaises(body, '2027-01-06')).toEqual([{ metric: 'c/d', amount: 2, why: 'in the table' }]);
	});
});

describe('moved', () => {
	const body = [
		'## What and why',
		'',
		'Fixes LOC-1, part of LOC-2.',
		'Fixes LOC-3. For @bnb.',
		'',
		'Text.',
		'',
		'diagrams-checked: apps/a.md#x: only a log line',
		'Budget-Raise: web/js +10: a font',
		'diagrams-checked: apps/a.md',
		'',
		'<!-- diagrams-checked: apps/hint.md: a hint -->',
		'<!--',
		'Fixes LOC-9',
		'-->',
		'',
		'',
		'## How it was tested',
		''
	].join('\n');

	it('moves issue-only lines and the loose lines into rows, and keeps everything else', () => {
		expect(moved(body)).toBe(
			[
				'## What and why',
				'',
				'Fixes LOC-3. For @bnb.',
				'',
				'Text.',
				'',
				'diagrams-checked: apps/a.md',
				'',
				'<!-- diagrams-checked: apps/hint.md: a hint -->',
				'<!--',
				'Fixes LOC-9',
				'-->',
				'',
				'',
				'## How it was tested',
				'',
				rendered([
					{ field: 'Issue', value: 'Fixes LOC-1' },
					{ field: 'Issue', value: 'part of LOC-2' },
					{
						field: 'Diagrams checked',
						value: '[`apps/a.md#x`](https://github.com/cutenode/localnetwork/blob/main/apps/a.md#x): only a log line'
					},
					{ field: 'Budget raise', value: '`web/js +10`: a font' }
				]),
				''
			].join('\n')
		);
	});

	it('adds to the rows a block already has, and gives a body with nothing to move back as it was', () => {
		const once = moved(`Fixes #5\n\n${rendered([{ field: 'Kept', value: 'x' }])}\n`);

		expect(rowsIn(once)).toEqual([
			{ field: 'Kept', value: 'x' },
			{ field: 'Issue', value: 'Fixes #5' }
		]);
		expect(moved(once)).toBe(once);
	});
});

describe('the docs', () => {
	const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

	it('give the template a block to fill, which names no issue and has nothing to move', () => {
		const template = read('.github/pull_request_template.md');

		expect(rowsIn(template)).toEqual([{ field: FIELDS.issue, value: '' }]);
		expect(namedIssues(template, 'feature')).toEqual([]);
		expect(moved(template)).toBe(template);
	});

	it('show a Diagrams checked row the drift check reads', () => {
		const [row = ''] = read('.github/CONTRIBUTING.md').match(/^\| Diagrams checked \|.*$/m) ?? [];

		expect(checkedDiagrams(table(row))).toEqual([
			{ name: 'apps/web/docs/diagrams/accounts.md#scope-fallback', why: 'only the log message changed' }
		]);
	});
});

// A name as the drift check prints them: a path, maybe with a heading anchor.
const name = fc.stringMatching(/^[a-z0-9_-]+(?:\/[a-zA-Z0-9_.-]+)*(?:#[a-z0-9-]+)?$/);

// Free text on one line, pipes, backslashes and links among it, but no HTML comment.
const why = fc
	.string({ unit: fc.constantFrom('a', ' ', '|', '\\', '`', '[x](y)', ':', '#', 'é', '<', '>', '-', '!') })
	.map((text) => text.trim())
	.filter((text) => text !== '' && !/<!--|--!?>/.test(text));

const metric = fc.stringMatching(/^[a-z0-9-]+\/[a-z0-9_.-]+$/);

const checks = fc.array(fc.record({ name, why }), { maxLength: 5 });

const raises = fc.array(fc.record({ metric, amount: fc.nat(), why }), { maxLength: 5 });

const linesOf = (checked: Checked[], raised: Raise[]) =>
	[
		...checked.map((c) => `diagrams-checked: ${c.name}: ${c.why}`),
		...raised.map((r) => `Budget-Raise: ${r.metric} +${r.amount}: ${r.why}`)
	].join('\n');

const rowsOf = (checked: Checked[], raised: Raise[]) => [
	...checked.map((c) => ({ field: FIELDS.checked, value: `\`${c.name}\`: ${c.why}` })),
	...raised.map((r) => ({ field: FIELDS.raise, value: `${r.metric} +${r.amount}: ${r.why}` }))
];

describe('the table and the loose lines', () => {
	it('give the same fields', async () => {
		await fc.assert(
			fc.property(checks, raises, (checked, raised) => {
				const lines = `## What and why\n\n${linesOf(checked, raised)}\n`;
				const tabled = withRows('## What and why\n', rowsOf(checked, raised));

				expect(lineRaises(lines)).toEqual(raised);
				expect(bodyRaises(tabled)).toEqual(raised);
				expect(checkedDiagrams(tabled)).toEqual(checked);
				expect(checkedDiagrams(moved(lines))).toEqual(checked);
				expect(bodyRaises(moved(lines), '2099-01-01')).toEqual(raised);
			})
		);
	});

	it('round-trip any row through the table, unknown ones too', async () => {
		const text = fc.string().filter((value) => !/[\r\n]|<!--|--!?>/.test(value) && value.trim() === value);

		await fc.assert(
			fc.property(fc.array(fc.record({ field: text.filter((f) => f !== ''), value: text })), (rows) => {
				expect(rowsIn(withRows('Body.', rows))).toEqual(rows);
			})
		);
	});

	it('move once, whatever else the body holds', async () => {
		const line = fc.oneof(
			why,
			name.map((n) => `Fixes LOC-${n.length}`),
			fc.constant(''),
			fc.constant('<!-- a hint'),
			fc.constant('-->'),
			fc.constant('--!>')
		);

		await fc.assert(
			fc.property(fc.array(line), checks, raises, (prose, checked, raised) => {
				const once = moved(`${prose.join('\n')}\n${linesOf(checked, raised)}`);

				expect(moved(once)).toBe(once);
			})
		);
	});
});
