import { expect, it } from 'vitest';
import type { TestProjectInlineConfiguration } from 'vitest/config';

it("bundles every browser test project's dependencies from a fresh scan of its tests", async () => {
	// Imported inside the test: imported at the top, the config sets up Storybook's Vitest plugin before the test
	// starts, and Vitest then counts none of the test's assertions.
	const { default: config } = await import('./vite.config.ts');

	const browserProjects = (config.test?.projects ?? []).filter(
		(project): project is TestProjectInlineConfiguration =>
			project instanceof Object && 'test' in project && !!project.test?.browser?.enabled
	);

	expect(browserProjects.length).toBeGreaterThan(0);
	expect(
		browserProjects.filter((project) => !project.optimizeDeps?.force).map((project) => project.test?.name)
	).toEqual([]);
});
