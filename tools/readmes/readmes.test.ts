import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FIELDS, withRows } from '../pr-meta/pr-meta.ts';
import { diagramFiles, diagramProblems, diagramsIn, run, touched, unchecked } from './readmes.ts';

const repo = resolve(import.meta.dirname, '../..');

const block = (body = 'flowchart TD\n  A --> B\n', after = 'Source: [`a.ts`](a.ts)') =>
	`\`\`\`mermaid\n${body}\`\`\`\n\n${after}\n`;

const readme = (diagram = block()) =>
	`# app\n\n## Use\n\n## Diagrams\n\n- [One](#one)\n\n### One\n\nIt shows one.\n\n${diagram}\n## Credits\n`;

describe('diagramProblems', () => {
	it('passes a section whose index, sources and blocks all hold', () => {
		expect(diagramProblems(readme())).toEqual([]);
	});

	it('accepts a link to a line of a file, a web address, and an index entry for a heading elsewhere', () => {
		const links = block(undefined, 'Source: [`a.ts`](a.ts#L1), [spec](https://example.com), [Use](#use)');

		expect(diagramProblems(readme(links))).toEqual([]);
	});

	it('reads a page that is all diagrams, with no Diagrams section', () => {
		const page = `# app: one area\n\n- [One](#one)\n\n## One\n\n${block()}`;

		expect(diagramProblems(page)).toEqual([]);
		expect(diagramProblems(`# app: one area\n\n## One\n\n${block()}`)).toEqual(['one: not in the index']);
	});

	it('fails a page with more diagrams than GitHub finishes drawing', () => {
		const within = `- [One](#one)\n\n## One\n\n${block().repeat(40)}`;

		expect(diagramProblems(within)).toEqual([]);
		expect(diagramProblems(`${within}${block()}`)).toEqual(['41 diagrams on a page: GitHub draws about 40']);
	});

	it('fails a heading with no index entry, and leaves an entry with no heading to lychee', () => {
		const section = `## Diagrams\n\n- [Two](#two)\n\n### One\n\n${block()}`;

		expect(diagramProblems(section)).toEqual(['one: not in the index']);
	});

	it("indexes a heading by GitHub's anchor, letters with accents kept", () => {
		const section = `## Diagrams\n\n- [Café menu](#café-menu)\n\n### Café menu\n\n${block()}`;

		expect(diagramProblems(section)).toEqual([]);
	});

	it('fails a block with no sources after it', () => {
		expect(diagramProblems(readme(block(undefined, 'Nothing here.')))).toEqual([
			'no Source: after flowchart TD\n  A --> B\n'
		]);
	});

	it.each(['  style A fill:#fff\n', '  classDef a fill:#fff\n', '  linkStyle 0 stroke:#fff\n', '%%{init: {}}%%\n'])(
		'fails a block that sets a colour: %s',
		(line) => {
			const body = `flowchart TD\n${line}`;

			expect(diagramProblems(readme(block(body)))).toEqual([`sets a colour: ${body}`]);
		}
	);

	it.each(['locallibrary', 'localtoolbox', 'web'])("holds for apps/%s's README and diagram pages", (app) => {
		const folder = resolve(repo, 'apps', app);

		expect(readFileSync(resolve(folder, 'README.md'), 'utf8')).toContain('\n## Diagrams\n');

		for (const file of diagramFiles(folder)) {
			expect(diagramProblems(readFileSync(resolve(folder, file), 'utf8')), file).toEqual([]);
		}
	});
});

// A diagram page two levels into an app, as apps/*/docs/diagrams/*.md are.
const PAGE = 'apps/app/docs/diagrams/page.md';

const page = [
	'# app: one area',
	'## Sign in',
	block(undefined, 'Source: [`a.ts`](../../src/a.ts#L3), [`lib/`](../../src/lib/), [spec](https://example.com/a.ts)'),
	'## The store',
	block(undefined, 'Source: [`store.rs`](../../../../crates/core/src/store.rs)')
].join('\n\n');

const diagrams = diagramsIn(PAGE, page);

const reported = (file: string, heading: string, paths: string) =>
	`${file}#${heading}: ${paths} changed: update the diagram, or add the row \`| Diagrams checked | ${file}#${heading}: <why> |\` (or \`| Diagrams checked | ${file}: <why> |\` for every diagram in the file) to the table in the pull request's body`;

/** A body whose table has a Diagrams checked row for each of `values`. */
const checking = (...values: string[]) =>
	withRows(
		'## What and why\n',
		values.map((value) => ({ field: FIELDS.checked, value }))
	);

const signIn = (paths: string) => reported(PAGE, 'sign-in', paths);

describe('diagramsIn', () => {
	it('gives each diagram its heading and its sources from the repository root', () => {
		expect(diagrams).toEqual([
			{ file: PAGE, heading: 'sign-in', sources: ['apps/app/src/a.ts', 'apps/app/src/lib'] },
			{ file: PAGE, heading: 'the-store', sources: ['crates/core/src/store.rs'] }
		]);
	});

	it('gives a diagram with no Source: line no sources', () => {
		expect(diagramsIn(PAGE, `## One\n\n${block(undefined, 'Nothing here.')}`)).toEqual([
			{ file: PAGE, heading: 'one', sources: [] }
		]);
	});

	it("names a repeated heading's diagram by GitHub's anchor for it, and keeps accents", () => {
		const twice = `## Café\n\n${block()}\n## Café\n\n${block()}`;

		expect(diagramsIn(PAGE, twice).map(({ heading }) => heading)).toEqual(['café', 'café-1']);
	});
});

describe('unchecked', () => {
	it('reports a diagram whose source changed, with the sources that did', () => {
		expect(unchecked(diagrams, ['apps/app/src/a.ts', 'apps/app/src/lib/b.ts'], '')).toEqual([
			signIn('apps/app/src/a.ts, apps/app/src/lib')
		]);
	});

	it('takes a change under a source directory as a change to it, and not one beside it', () => {
		expect(unchecked(diagrams, ['apps/app/src/lib/deep/c.ts'], '')).toEqual([signIn('apps/app/src/lib')]);
		expect(unchecked(diagrams, ['apps/app/src/library.ts'], '')).toEqual([]);
	});

	it('leaves out saved story screenshots under a source, and not the code beside them', () => {
		const screenshot = 'apps/app/src/lib/__screenshots__/Card.stories.svelte/card-default.png';

		expect(unchecked(diagrams, [screenshot], '')).toEqual([]);
		expect(unchecked(diagrams, [screenshot, 'apps/app/src/lib/Card.svelte'], '')).toEqual([signIn('apps/app/src/lib')]);
	});

	it('resolves a source outside the app through ../', () => {
		expect(unchecked(diagrams, ['crates/core/src/store.rs'], '')).toEqual([
			reported(PAGE, 'the-store', 'crates/core/src/store.rs')
		]);
	});

	it('passes a diagram the body says why is still right, and only that one', () => {
		const changed = ['apps/app/src/a.ts', 'crates/core/src/store.rs'];
		const store = `${PAGE}#the-store: a rename inside the function`;

		expect(unchecked(diagrams, changed, checking(store))).toEqual([signIn('apps/app/src/a.ts')]);
		expect(unchecked(diagrams, changed, checking(store, `${PAGE}#sign-in: only a log line`))).toEqual([]);
	});

	it("passes every diagram in a file the body names, and no other file's", () => {
		const changed = ['apps/app/src/a.ts', 'crates/core/src/store.rs'];
		const other = { file: 'apps/app/README.md', heading: 'one', sources: ['apps/app/src/a.ts'] };

		const body = checking(
			`[\`${PAGE}\`](https://github.com/cutenode/localnetwork/blob/main/${PAGE}): the page only describes the exported names, which stayed`
		);

		expect(unchecked([...diagrams, other], changed, body)).toEqual([
			reported('apps/app/README.md', 'one', 'apps/app/src/a.ts')
		]);
		expect(unchecked(diagrams, changed, checking(`${PAGE}: `))).toHaveLength(2);
	});

	it('wants a reason after the diagram in the body', () => {
		expect(unchecked(diagrams, ['apps/app/src/a.ts'], checking(`${PAGE}#sign-in:`))).toEqual([
			signIn('apps/app/src/a.ts')
		]);
	});

	it("passes every diagram in a file the pull request changed, and one that touches none's sources", () => {
		expect(unchecked(diagrams, ['apps/app/src/a.ts', 'crates/core/src/store.rs', PAGE], '')).toEqual([]);
		expect(unchecked(diagrams, ['apps/app/src/b.ts', 'README.md'], '')).toEqual([]);
	});

	it('reports the diagrams under one heading as one, with each changed source once', () => {
		const second = { ...diagrams[0], sources: ['apps/app/src/a.ts', 'apps/app/src/c.ts'] };
		const changed = ['apps/app/src/a.ts', 'apps/app/src/c.ts'];

		expect(unchecked([diagrams[0], second], changed, '')).toEqual([signIn('apps/app/src/a.ts, apps/app/src/c.ts')]);
	});
});

describe('touched', () => {
	it('marks each diagram a change reaches as updated (even with a row), checked or to check, and leaves the rest out', () => {
		const other = { file: 'apps/app/README.md', heading: 'one', sources: ['apps/app/src/a.ts'] };
		const changed = ['apps/app/src/a.ts', 'crates/core/src/store.rs', 'apps/app/README.md'];
		const unreached = { file: 'apps/app/README.md', heading: 'two', sources: ['apps/app/src/z.ts'] };
		const body = checking(`${PAGE}#the-store: a rename`, 'apps/app/README.md#one: redrawn anyway');

		expect(touched([...diagrams, other, unreached], changed, body)).toEqual([
			{ name: `${PAGE}#sign-in`, sources: ['apps/app/src/a.ts'], state: 'to check' },
			{ name: `${PAGE}#the-store`, sources: ['crates/core/src/store.rs'], state: 'checked' },
			{ name: 'apps/app/README.md#one', sources: ['apps/app/src/a.ts'], state: 'updated' }
		]);
	});
});

describe('run', () => {
	const start = process.cwd();
	let dir: string;

	const git = (...args: string[]) =>
		execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'user.name=t', '-c', 'user.email=t@t', ...args]);

	const commit = (message: string) => {
		git('add', '.');
		git('commit', '-qm', message);
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), 'readmes-'));
		process.chdir(dir);
		mkdirSync('apps/app/docs/diagrams', { recursive: true });
		mkdirSync('apps/app/src');
		mkdirSync('apps/other');
		writeFileSync('apps/app/docs/diagrams/page.md', page);
		writeFileSync('apps/app/README.md', readme(block(undefined, 'Source: [`a.ts`](src/a.ts)')));
		writeFileSync('apps/app/src/a.ts', '');
		// An app with a README and no diagram pages, and a file beside the apps.
		writeFileSync('apps/other/README.md', '# other\n');
		writeFileSync('apps/.keep', '');
		writeFileSync('body.md', '');
		git('init', '-q');
		commit('base');
	});
	afterEach(() => {
		process.chdir(start);
		rmSync(dir, { recursive: true });
	});

	it('reports the diagrams whose sources changed since the base', () => {
		writeFileSync('apps/app/src/a.ts', 'export {};\n');
		commit('change');

		expect(run(['drift', 'HEAD~1', 'body.md'])).toEqual({
			lines: [reported('apps/app/README.md', 'one', 'apps/app/src/a.ts'), signIn('apps/app/src/a.ts')],
			ok: false
		});
	});

	it('passes once each diagram is updated or checked in the body', () => {
		writeFileSync('apps/app/src/a.ts', 'export {};\n');
		writeFileSync('apps/app/README.md', readme(block('flowchart TD\n  A --> C\n', 'Source: [`a.ts`](src/a.ts)')));
		commit('change');
		writeFileSync('body.md', checking(`${PAGE}#sign-in: a.ts only exports now`));

		expect(run(['drift', 'HEAD~1', 'body.md'])).toEqual({ lines: [], ok: true });
	});

	it("counts the working tree's edits, and with no body lists each diagram the body would name", () => {
		writeFileSync('apps/app/src/a.ts', 'export {};\n');

		expect(run(['drift', 'HEAD'])).toEqual({
			lines: [reported('apps/app/README.md', 'one', 'apps/app/src/a.ts'), signIn('apps/app/src/a.ts')],
			ok: false
		});
	});

	it.each([[[]], [['drift']], [['check', 'HEAD', 'body.md']], [['drift', 'HEAD', 'body.md', 'extra']]])(
		'prints its usage for %j',
		(args) => {
			expect(run(args)).toEqual({ lines: ['usage: cli.ts drift <base-ref> [<body-file>]'], ok: false });
		}
	);
});
