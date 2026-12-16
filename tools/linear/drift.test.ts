// Keeps tools/linear's config in step with what the repository says about the same things: the
// PR issue check's magic words, the labeler's shared look rule, labels.yml, CONTRIBUTING, the
// pinned document's text and the workflow that runs the event rules.
import { readFileSync } from 'node:fs';
import picomatch from 'picomatch';
import { describe, expect, it } from 'vitest';
import { BOT, DOCUMENT, GIT_AUTOMATION, LABELS, SHARED_LOOK, TEMPLATES, VIEWS } from './config.ts';
import { MAGIC_WORDS } from '../pr-meta/pr-meta.ts';
import { repoLabels } from './labels.ts';

const read = (path: string) => readFileSync(new URL(`../../${path}`, import.meta.url), 'utf8');

const document = readFileSync(DOCUMENT.file, 'utf8');

describe('tools/linear and the rest of the repository', () => {
	it("uses the PR issue check's magic words", () => {
		const workflow = read('.github/workflows/pr-issue.yml');

		const words = [...workflow.matchAll(/words\+?='\|?([^']+)'/g)].flatMap((match) => match[1].split('|'));

		expect(words).toEqual(MAGIC_WORDS);
	});

	it("matches the files the labeler's shared look rule matches", () => {
		const rule = read('.github/labeler/shared-look.yml');

		const globs = [...rule.matchAll(/^ {10}- "([^"]+)"$/gm)].map((match) => match[1]);

		expect(globs).toHaveLength(3);

		const labeler = (path: string) =>
			globs.every((glob) => picomatch(glob.replace(/^!/, ''))(path) !== glob.startsWith('!'));

		const ours = (path: string) => SHARED_LOOK.in.test(path) && !SHARED_LOOK.out.test(path);

		const paths = [
			'packages/tokens/theme.css',
			'apps/web/src/lib/ui/Button.svelte',
			'apps/web/src/lib/ui/forms/Field.svelte',
			'apps/web/src/lib/ui/Button.stories.svelte',
			'apps/web/src/lib/ui/contrast.test.ts',
			'apps/web/src/lib/ui/__screenshots__/Button.png',
			'apps/web/src/lib/server/db.ts',
			'packages/atstore/x.ts'
		];

		expect(paths.map(ours)).toEqual(paths.map(labeler));
	});

	it('has every label it sets in labels.yml', () => {
		const names = repoLabels().map(({ name }) => name);

		expect(names).toEqual(expect.arrayContaining(Object.values(LABELS)));
	});

	it('is named in CONTRIBUTING, with the In Progress, In Review and Done the Git automation moves to', () => {
		const contributing = read('.github/CONTRIBUTING.md');

		expect(contributing).toContain('[`tools/linear/`](../tools/linear/config.ts)');
		expect(contributing).toContain(`["${DOCUMENT.title}"](${DOCUMENT.url})`);

		for (const { name } of VIEWS) expect(contributing).toContain(`["${name}" view](`);

		const automation = contributing.match(/A linked branch or draft pull request [^.]+\./)?.[0];

		for (const state of new Set(Object.values(GIT_AUTOMATION))) expect(automation).toContain(`to ${state}`);
	});

	it("names in the document the views, the bot and the shared look's folders that config.ts has", () => {
		for (const { name } of VIEWS) expect(document).toContain(`**${name}** view`);

		expect(document).toContain(BOT.name);
		expect(document).toContain(`${DOCUMENT.stacks}\n`);

		const [, hint] = TEMPLATES[0].sections.find(([heading]) => heading === 'Shared look') ?? [];

		for (const folder of ['packages/tokens/', 'apps/web/src/lib/ui/']) {
			expect(document).toContain(`\`${folder}`);
			expect(hint).toContain(folder);
		}
	});

	it('runs the event rules from the workflow', () => {
		expect(read('.github/workflows/linear.yml')).toContain('run: node tools/linear/cli.ts event');
	});
});
