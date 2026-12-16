import { it } from 'vitest';
import type { TestProjectInlineConfiguration } from 'vitest/config';
import config from './vite.config.ts';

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
