import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every run of the story projects goes through `vitest:stories`, which collects Chromium's garbage after every file
// (why: the comment above storybookProject in vite.config.ts). A run that starts Vitest itself skips that, and its pages
// can close partway through.

const WORKFLOWS = join(import.meta.dirname, '../../.github/workflows');

// SAFETY: it's this package's package.json, and its scripts map each name to a command.
const { scripts } = JSON.parse(readFileSync(join(import.meta.dirname, 'package.json'), 'utf8')) as {
	scripts: Record<string, string>;
};

/** A command that starts Vitest itself, rather than through a script such as `vitest:stories`. */
const STARTS_VITEST = /^(?:[A-Z_]+=\S+\s+)*(?:pnpm\s+(?:exec\s+)?|npx\s+)?vitest(?:\s|$)/;

/** Whether a Vitest command runs a story project: one named, or every project when it names none to run. */
const runsStories = (command: string) => {
	if (command.includes('--merge-reports')) return false;

	const named = [...command.matchAll(/--project[= ]'?([^\s'!][^\s']*)/g)].map(([, project]) => project);

	return named.length === 0 || named.some((project) => project.includes('storybook'));
};

/** The commands in a script or a workflow line, split at `&&` and `||`. */
const commands = (line: string) => line.split(/&&|\|\|/).map((command) => command.trim());

const workflowLines = readdirSync(WORKFLOWS)
	.filter((file) => file.endsWith('.yml'))
	.flatMap((file) =>
		readFileSync(join(WORKFLOWS, file), 'utf8')
			.split('\n')
			.map((line) => ({ where: file, line: line.trim().replace(/^-?\s*run:\s*/, '') }))
	);

const scriptLines = Object.entries(scripts)
	.filter(([name]) => name !== 'vitest:stories')
	.map(([name, line]) => ({ where: `package.json ${name}`, line }));

describe('story runs', () => {
	it('start Vitest only through vitest:stories', () => {
		const direct = [...scriptLines, ...workflowLines].filter(({ line }) =>
			commands(line).some((command) => STARTS_VITEST.test(command) && runsStories(command))
		);

		expect(direct).toEqual([]);
	});

	it('collect Chromium after every file in vitest:stories', () => {
		expect(scripts['vitest:stories']).toMatch(
			/^VITEST_CHROMIUM_GC_FORCE=1 VITEST_CHROMIUM_GC_DISK_THRESHOLD_GB=\d{6,} vitest$/
		);
	});

	it('tell a story run from one that only runs other projects', () => {
		expect(runsStories("vitest run --project 'storybook*'")).toBe(true);
		expect(runsStories('vitest run --project storybook-phone --project storybook-tui-phone')).toBe(true);
		expect(runsStories('vitest run --coverage --project=!build --project=!storybook-phone')).toBe(true);
		expect(runsStories('vitest run --project server --project client')).toBe(false);
		expect(runsStories('vitest run --merge-reports --coverage')).toBe(false);
		expect(STARTS_VITEST.test('pnpm exec vitest run')).toBe(true);
		expect(STARTS_VITEST.test('pnpm vitest:stories run')).toBe(false);
	});
});
