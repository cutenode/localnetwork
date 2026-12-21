// What can be checked about the apps' Mermaid diagrams without drawing them: the Diagrams section of
// each README and the pages in its docs/diagrams/. A diagram's truth is the reader's to check against
// its sources, so each one has to name them. lychee checks that they and the index's headings are
// there, as it does for every link in the Markdown. mermaid.test.ts parses the blocks. A pull request that changes a source but
// not its diagram says why the diagram still holds, in a Diagrams checked row of its body's table
// (tools/pr-meta), which `drift` checks on each one in CI:
//
//   node tools/readmes/cli.ts drift <base-ref> [<body-file>]
//
// It compares the working tree with where it left <base-ref>, so uncommitted edits count too. With no
// body, it lists every diagram the body would have to name.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { posix, resolve } from 'node:path';
import GithubSlugger, { slug } from 'github-slugger';
import type { Outcome } from '../outcome.ts';
import { checkedDiagrams } from '../pr-meta/pr-meta.ts';

// GitHub draws a page's diagrams in a light theme and a dark one, so a set colour breaks one of them.
const STYLED = /^\s*(?:style|classDef|linkStyle)\s|%%\{/m;

// GitHub starts every diagram on a page at once, and shows "Unable to render rich display" for those
// it hasn't finished in time. 67 on a page all drew, 83 lost 34 and 116 lost 72, so a page stays well
// under that and a growing one is split.
const MOST_ON_A_PAGE = 40;

/** The Markdown files of the app in `folder` that hold diagrams, relative to it. */
export const diagramFiles = (folder: string) => {
	const pages = resolve(folder, 'docs/diagrams');

	return ['README.md', ...(existsSync(pages) ? readdirSync(pages) : []).map((file) => `docs/diagrams/${file}`)];
};

/** The body of each Mermaid block in `markdown`. */
export const mermaidBlocks = (markdown: string) =>
	[...markdown.matchAll(/^```mermaid\n([\s\S]*?)^```$/gm)].map((match) => match[1]);

/** What's wrong with a README's Diagrams section, or with a page that's all diagrams. */
export function diagramProblems(markdown: string): string[] {
	const section = /^## Diagrams\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(markdown)?.[1] ?? markdown;
	const titles = [...section.matchAll(/^#{2,3} (.+)$/gm)].map((match) => slug(match[1]));
	const targets = [...section.matchAll(/\]\(([^)]+)\)/g)].map((match) => match[1]);
	const indexed = new Set(targets.flatMap((target) => (target.startsWith('#') ? [target.slice(1)] : [])));
	const blocks = [...section.matchAll(/```mermaid\n([\s\S]*?)```\n+(.*)/g)];
	const charts = mermaidBlocks(markdown).length;

	return [
		...(charts > MOST_ON_A_PAGE ? [`${charts} diagrams on a page: GitHub draws about ${MOST_ON_A_PAGE}`] : []),
		...titles.flatMap((title) => (indexed.has(title) ? [] : [`${title}: not in the index`])),
		...blocks.flatMap(([, body, next]) => (next.startsWith('Source: ') ? [] : [`no Source: after ${body}`])),
		...blocks.flatMap(([, body]) => (STYLED.test(body) ? [`sets a colour: ${body}`] : []))
	];
}

/** A diagram: the file it's in, the anchor of the heading above it, and what its Source: line links to. */
export type Diagram = { file: string; heading: string; sources: string[] };

/** The diagrams in `markdown`, the file at `file`, with every path from the repository's root. */
export function diagramsIn(file: string, markdown: string): Diagram[] {
	const found: Diagram[] = [];
	// One for the file, so a repeated heading gets GitHub's `-1`.
	const slugger = new GithubSlugger();
	let heading = '';

	for (const [, title, next] of markdown.matchAll(/^#{1,6} (.+)$|^```mermaid\n[\s\S]*?^```\n+(.*)/gm)) {
		if (title !== undefined) {
			heading = slugger.slug(title);
			continue;
		}

		const links = next.startsWith('Source: ')
			? [...next.matchAll(/\]\(([^)#]+)[^)]*\)/g)].map((match) => match[1])
			: [];

		const local = links.filter((target) => !/^https?:/.test(target));
		// A link to a directory may end in a slash; a change anywhere under it changes it.
		const sources = local.map((target) => posix.join(posix.dirname(file), target).replace(/\/$/, ''));
		found.push({ file, heading, sources });
	}

	return found;
}

/**
 * A diagram, by `<file>#<heading>`, that one of its sources changed in: `updated` when its own file
 * changed too, `checked` when the table in the pull request's body has a Diagrams checked row for it
 * (or for its file), and `to check` otherwise.
 */
export type Touched = { name: string; sources: string[]; state: 'updated' | 'checked' | 'to check' };

/**
 * The diagrams a pull request that changes the files in `changed` reaches, by heading, which is what
 * a row names: diagrams under the same one share it. Saved story screenshots (`__screenshots__/`)
 * sit beside the code but aren't what a diagram describes, so they never count.
 */
export function touched(diagrams: Diagram[], changed: string[], body: string): Touched[] {
	const named = new Set(checkedDiagrams(body).map(({ name }) => name));
	const found = new Map<string, Touched>();
	const code = changed.filter((path) => !path.split('/').includes('__screenshots__'));

	for (const { file, heading, sources } of diagrams) {
		const name = `${file}#${heading}`;
		const isNamed = named.has(file) || named.has(name);
		const state = changed.includes(file) ? 'updated' : isNamed ? 'checked' : 'to check';

		for (const source of sources) {
			const isChanged = code.some((path) => path === source || path.startsWith(`${source}/`));
			const entry = found.get(name) ?? { name, sources: [], state };

			if (isChanged && !entry.sources.includes(source))
				found.set(name, { ...entry, sources: [...entry.sources, source] });
		}
	}

	return [...found.values()];
}

/**
 * The diagrams a pull request that changes the files in `changed` leaves unchecked, each as a line to
 * print: one of its sources changed, its own file didn't, and the table in the pull request's `body` has
 * no Diagrams checked row `<file>#<heading>: <why>` for it, or `<file>: <why>` for its file.
 */
export const unchecked = (diagrams: Diagram[], changed: string[], body: string): string[] =>
	touched(diagrams, changed, body).flatMap(({ name, sources, state }) => {
		const file = name.split('#')[0];

		return state !== 'to check'
			? []
			: [
					`${name}: ${sources.join(', ')} changed: update the diagram, or add the row \`| Diagrams checked | ${name}: <why> |\` (or \`| Diagrams checked | ${file}: <why> |\` for every diagram in the file) to the table in the pull request's body`
				];
	});

/** Every app's diagrams, from the files in the working tree. */
export function appDiagrams(): Diagram[] {
	const apps = readdirSync('apps', { withFileTypes: true }).filter((entry) => entry.isDirectory());
	const files = apps.flatMap(({ name }) => diagramFiles(`apps/${name}`).map((file) => `apps/${name}/${file}`));

	return files.flatMap((file) => diagramsIn(file, readFileSync(file, 'utf8')));
}

/** `unchecked` for every app's diagrams, the changes since `base`, and the body in `bodyFile`, if any. */
function drift(base: string, bodyFile?: string): string[] {
	const diagrams = appDiagrams();
	// Without renames, so a source moved away counts as changed under the path a diagram names.
	const diff = execFileSync('git', ['diff', '--name-only', '--no-renames', '--merge-base', base], { encoding: 'utf8' });
	const body = bodyFile === undefined ? '' : readFileSync(bodyFile, 'utf8');

	return unchecked(diagrams, diff.split('\n').filter(Boolean), body);
}

/** Runs a command and gives the lines to print and whether it passed. */
export function run([command, base, bodyFile, ...extra]: string[]): Outcome {
	if (command !== 'drift' || base === undefined || extra.length > 0) {
		return { lines: ['usage: cli.ts drift <base-ref> [<body-file>]'], ok: false };
	}

	const lines = drift(base, bodyFile);

	return { lines, ok: lines.length === 0 };
}
