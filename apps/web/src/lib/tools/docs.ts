import { slug } from 'github-slugger';
import type { ToolDoc } from './types.ts';

/**
 * Where `tool`'s changelog guide has `version`'s entry: its `## [version]` heading, by the id GitHub and the guide page
 * give it, or the guide's top while there's none yet (until a release renames Unreleased to it).
 */
export function changelogEntry(tool: string, docs: ToolDoc[], version: string): string {
	const changelog = docs.find((doc) => doc.slug === 'changelog');
	const page = `/tools/${tool}/docs/changelog`;
	const heading = changelog?.markdown.split('\n').find((line) => line.startsWith(`## [${version}]`));

	return heading ? `${page}#${slug(heading.slice('## '.length))}` : page;
}

/**
 * The body of the `## <heading>` section in `markdown` (its file at `from`), up to the next `## ` heading. Throws when
 * there's none, so a page built from it can't go out blank.
 */
export function docSection(markdown: string, heading: string, from: string): string {
	const body = new RegExp(String.raw`^## ${RegExp.escape(heading)}\n([\s\S]*?)(?=^## |(?![\s\S]))`, 'm').exec(
		markdown
	)?.[1];

	if (!body) throw new Error(`${from} has no ${heading} section`);

	return body;
}

/**
 * A tool's guides from its README, `docs/*.md` and CHANGELOG.md, given as an eager `?raw`
 * `import.meta.glob` of them and the tool's folder in the repo. The overview comes first, then the
 * guides in the order it first links them, then any it doesn't link, by title, then the changelog.
 * The overview is the README, or `docs/overview.md` for a tool whose glob leaves out a README
 * written for developers. Any file's `## Diagrams` section stays on GitHub: it's for developers,
 * and only GitHub draws Mermaid. So does the changelog's preamble, which tells maintainers how to
 * add to it.
 */
export function loadDocs(repoDir: string, files: Record<string, string>): ToolDoc[] {
	const docs = Object.entries(files).map(([file, contents]): ToolDoc => {
		const local = /(?:^|\/)(README\.md|CHANGELOG\.md|docs\/[^/]+\.md)$/.exec(file)?.[1];
		const source = contents.replace(/^## Diagrams\n[\s\S]*?(?=^## |(?![\s\S]))/m, '');

		if (!local) throw new Error(`${file} isn't a README, a CHANGELOG or a file in docs/`);
		const isReadme = local === 'README.md';
		const isChangelog = local === 'CHANGELOG.md';
		const heading = /^# (.+)\n/.exec(source);
		const markdown = heading ? source.slice(heading[0].length) : source;

		return {
			slug: isReadme ? 'readme' : isChangelog ? 'changelog' : local.slice('docs/'.length, -'.md'.length),
			path: `${repoDir}/${local}`,
			title: isReadme ? 'Overview' : (heading?.[1].trim() ?? local),
			markdown: isChangelog ? markdown.replace(/^[\s\S]*?(?=^## )/m, '') : markdown
		};
	});

	const overview = docs.find((doc) => doc.slug === 'readme') ?? docs.find((doc) => doc.slug === 'overview');

	// The README links `docs/<slug>.md`, docs/overview.md its neighbours as `<slug>.md`.
	const linked = [...(overview?.markdown ?? '').matchAll(/\]\((?:\.\/)?(?:docs\/)?([^/)#]+)\.md/g)].map(
		(match) => match[1]
	);

	const rank = (doc: ToolDoc) => {
		if (doc === overview) return -1;

		if (doc.slug === 'changelog') return linked.length + 1;

		return linked.includes(doc.slug) ? linked.indexOf(doc.slug) : linked.length;
	};

	return docs.toSorted((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}
