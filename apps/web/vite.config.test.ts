import { globSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { loadConfigFromFile } from 'vite';
import { it } from 'vitest';
import type { TestProjectInlineConfiguration } from 'vitest/config';
import { createVitest } from 'vitest/node';
import config from './vite.config.ts';

// The web app's Docker image runs `vite build`, which loads this config, in a build context of only what .dockerignore
// sends, which has no tools/. When the config imported tools/docker/pull.ts (through .storybook/screens-browser.ts),
// the image didn't build (LOC-1706). Its packages come from the image's own install, so only this repo's files count.
it('loads no file of this repo from outside apps/web', async ({ expect }) => {
	const loaded = await loadConfigFromFile(
		{ command: 'build', mode: 'production' },
		join(import.meta.dirname, 'vite.config.ts'),
		import.meta.dirname,
		'silent'
	);

	expect(loaded?.dependencies.length).toBeGreaterThan(0);
	expect(
		loaded?.dependencies
			.map((file) => relative(import.meta.dirname, file))
			.filter((file) => file.startsWith('..') && !file.split(sep).includes('node_modules'))
	).toEqual([]);
});

// The test's own `expect`: the config calls Storybook's plugin, whose presets (from Storybook 11) load
// `storybook/test`, which swaps Vitest's global `expect` for its own, so Vitest would count none of the global one's
// assertions. Importing the config inside the test instead put its seconds of loading under the test's time limit.
it("bundles every browser test project's dependencies from a fresh scan of its tests", ({ expect }) => {
	const browserProjects = (config.test?.projects ?? []).filter(
		(project): project is TestProjectInlineConfiguration =>
			project instanceof Object && 'test' in project && !!project.test?.browser?.enabled
	);

	expect(browserProjects.length).toBeGreaterThan(0);
	expect(
		browserProjects.filter((project) => !project.optimizeDeps?.force).map((project) => project.test?.name)
	).toEqual([]);
});

// A stories file a project collects but runs no story of still costs that run a frame and its imports (LOC-1581), so
// each file is collected only by the projects its tags pick: the two TUI projects for one tagged `tui`, the other two
// for the rest. Vitest finds the files as a run would, without starting a browser, after loading the config for some
// seconds (hence `large`).
it(
	'collects each stories file only in the story projects that run its stories',
	{ tags: ['large'] },
	async ({ expect }) => {
		const vitest = await createVitest('test', { project: ['storybook*'], watch: false });

		try {
			const collected = new Map<string, string[]>();

			for (const { moduleId, project } of await vitest.globTestSpecifications()) {
				const file = relative(import.meta.dirname, moduleId);

				collected.set(file, [...(collected.get(file) ?? []), project.name.replace(/ \(.*\)$/, '')].sort());
			}

			// Files only: each stories file's saved screenshots sit in a folder named like it.
			const files = globSync('src/**/*.stories.svelte', { cwd: import.meta.dirname, withFileTypes: true })
				.filter((entry) => entry.isFile())
				.map((entry) => relative(import.meta.dirname, join(entry.parentPath, entry.name)));

			const expected = new Map(
				files.map((file) => [
					file,
					/tags:\s*\[[^\]]*'tui'/.test(readFileSync(join(import.meta.dirname, file), 'utf8'))
						? ['storybook-tui', 'storybook-tui-phone']
						: ['storybook', 'storybook-phone']
				])
			);

			expect(expected.size).toBeGreaterThan(0);
			expect(Object.fromEntries(collected)).toEqual(Object.fromEntries(expected));
		} finally {
			await vitest.close();
		}
	}
);
