import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { docSection, loadDocs } from './docs';
import { findTool, tools } from './index';

describe('loadDocs', () => {
	it('puts the README first, then the guides in the order it links them, then the rest by title', () => {
		const docs = loadDocs('apps/localthing', {
			'../../../../localthing/docs/untitled.md': 'No heading.\n',
			'../../../../localthing/docs/zebra.md': '# Zebra\n\nZ.\n',
			'../../../../localthing/docs/apple.md': '# Apple\n\nA.\n',
			'../../../../localthing/docs/mango.md': '# Mango\n\nM.\n',
			'../../../../localthing/README.md': '# localthing\n\nSee [Zebra](docs/zebra.md) and [Mango](./docs/mango.md#x).\n'
		});

		expect(docs.map((doc) => doc.slug)).toEqual(['readme', 'zebra', 'mango', 'apple', 'untitled']);
		expect(docs[0]).toMatchObject({ title: 'Overview', path: 'apps/localthing/README.md' });
		expect(docs[1]).toEqual({
			slug: 'zebra',
			path: 'apps/localthing/docs/zebra.md',
			title: 'Zebra',
			markdown: '\nZ.\n'
		});
		expect(docs[4]).toMatchObject({ title: 'docs/untitled.md', markdown: 'No heading.\n' });
	});

	it("leads with docs/overview.md when there's no README, in the order it links its neighbours", () => {
		const docs = loadDocs('apps/localthing', {
			'../../../../localthing/docs/zebra.md': '# Zebra\n\nZ.\n',
			'../../../../localthing/docs/apple.md': '# Apple\n\nA.\n',
			'../../../../localthing/docs/mango.md': '# Mango\n\nM.\n',
			'../../../../localthing/docs/overview.md': '# Overview\n\nSee [Mango](mango.md) and [Zebra](./zebra.md#x).\n'
		});

		expect(docs.map((doc) => doc.slug)).toEqual(['overview', 'mango', 'zebra', 'apple']);
		expect(docs[0]).toMatchObject({ title: 'Overview', path: 'apps/localthing/docs/overview.md' });
	});

	it("leaves a README's Diagrams section out of the guide, wherever it falls", () => {
		const diagrams = '## Diagrams\n\n```mermaid\nflowchart TD\n```\n\nSee [Zebra](docs/zebra.md).\n\n';

		const guide = (readme: string) =>
			loadDocs('apps/localthing', { '../../../../localthing/README.md': readme })[0].markdown;

		expect(guide(`# localthing\n\n## Use\n\nU.\n\n${diagrams}## Credits\n\nC.\n`)).toBe(
			'\n## Use\n\nU.\n\n## Credits\n\nC.\n'
		);
		expect(guide(`# localthing\n\n## Use\n\nU.\n\n${diagrams}`)).toBe('\n## Use\n\nU.\n\n');
	});

	it('puts the changelog last, starting at its first version', () => {
		const docs = loadDocs('apps/localthing', {
			'../../../../localthing/CHANGELOG.md': '# Changelog\n\nHow to add to it.\n\n## [Unreleased]\n\n- Z.\n',
			'../../../../localthing/docs/zebra.md': '# Zebra\n\nZ.\n',
			'../../../../localthing/README.md': '# localthing\n\nL.\n'
		});

		expect(docs.map((doc) => doc.slug)).toEqual(['readme', 'zebra', 'changelog']);
		expect(docs[2]).toEqual({
			slug: 'changelog',
			path: 'apps/localthing/CHANGELOG.md',
			title: 'Changelog',
			markdown: '## [Unreleased]\n\n- Z.\n'
		});
	});

	it('refuses files that are neither', () => {
		expect(() => loadDocs('apps/x', { '../x/src/notes.md': '' })).toThrow("isn't a README");
	});
});

describe('docSection', () => {
	const README = 'apps/localthing/README.md';

	it('takes a section up to the next one, or to the end when it comes last', () => {
		expect(
			docSection('# localthing\n\n## Privacy\n\nNothing leaves.\n\n## Build\n\npnpm build\n', 'Privacy', README)
		).toBe('\nNothing leaves.\n\n');
		expect(docSection('# localthing\n\n## Privacy\n\nNothing leaves.\n', 'Privacy', README)).toBe(
			'\nNothing leaves.\n'
		);
	});

	it('finds a heading by its exact text, punctuation and all', () => {
		const readme = '# localthing\n\n## Is it safe\n\nMaybe.\n\n## Is it safe?\n\n- Yes.\n';

		expect(docSection(readme, 'Is it safe?', README)).toBe('\n- Yes.\n');
	});

	it("names the file that's lost the section, so a page built from it can't go out blank", () => {
		expect(() => docSection('# localthing\n\n## Build\n\npnpm build\n', 'Privacy', README)).toThrow(
			'apps/localthing/README.md has no Privacy section'
		);
	});
});

describe('the registry', () => {
	it("bundles each tool's guides, but not the generated RPC contract", () => {
		const locallibrary = findTool('locallibrary')!;
		const slugs = locallibrary.docs.map((doc) => doc.slug);
		// The install guide's "Previous" is the README, which the e2e tests follow.
		expect(slugs.slice(0, 2)).toEqual(['readme', 'install']);
		expect(slugs).toEqual(expect.arrayContaining(['install', 'commands', 'account', 'sidecar']));
		expect(locallibrary.docs.find((doc) => doc.slug === 'install')).toMatchObject({
			title: 'Installing locallibrary',
			path: 'apps/locallibrary/docs/install.md'
		});
		expect(locallibrary.docs.some((doc) => doc.path.includes('/rpc/'))).toBe(false);
		expect(locallibrary.docs[0].markdown).not.toContain('```mermaid');
		expect(locallibrary.docs[0].markdown).toContain('## Credits');
		// localtoolbox's README is its developers' spec, so its guides are its docs alone.
		expect(findTool('localtoolbox')?.docs.map((doc) => doc.slug)).toEqual([
			'overview',
			'install',
			'marks',
			'downloads',
			'playlist-to-text',
			'artists',
			'saving'
		]);
		expect(findTool('nope')).toBeUndefined();
	});

	it('gives every tool a unique id and a guide', () => {
		expect(new Set(tools.map((tool) => tool.id)).size).toBe(tools.length);

		for (const tool of tools) expect(tool.docs.length).toBeGreaterThan(0);
	});

	it('has a tool for every app but the site, and an app for every tool', () => {
		const apps = readdirSync(new URL('../../../../', import.meta.url), { withFileTypes: true })
			.filter((entry) => entry.isDirectory() && entry.name !== 'web')
			.map((entry) => entry.name);

		expect(tools.map((tool) => tool.id).sort()).toEqual(apps.sort());
	});

	it('lists every tool where the docs name the tools', () => {
		const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');
		const readme = read('../../../../../README.md');
		const contributing = read('../../../../../.github/CONTRIBUTING.md');

		const supported =
			read('../../../../../.github/SECURITY.md')
				.split(/\n(?=## )/)
				.find((section) => section.startsWith("## What's supported")) ?? '';

		const webTools = read('../../../docs/features/tools/tools.md');

		const toolsLabel =
			read('../../../../../.github/labels.yml').match(/name: "web: tools"\n.*\n\s*description: (.*)/)?.[1] ?? '';

		for (const { id } of tools) {
			expect(readme, `README.md links apps/${id}`).toContain(`](apps/${id})`);
			expect(contributing, `.github/CONTRIBUTING.md links ../apps/${id}/`).toContain(`](../apps/${id}/`);
			expect(supported, `.github/SECURITY.md supports ${id}`).toMatch(new RegExp(`^- ${id}:`, 'm'));
			expect(webTools, `apps/web/docs/features/tools/tools.md links ${id}`).toContain(`[${id}](../../../../${id})`);
			expect(toolsLabel.split(/\W+/), `.github/labels.yml's "web: tools" label names ${id}`).toContain(id);
		}
	});
});
