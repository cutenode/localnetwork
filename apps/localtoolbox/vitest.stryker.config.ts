// The suite as Stryker runs it (stryker.config.mjs): all of it, but for the
// two files that read the sources as text to check them against each other
// and the README, and the one that builds the extension and checks the bundle.
// In Stryker's sandbox those sources are its instrumented copies, which no
// longer say what the checks look for and build past the size budgets, and
// no mutant is anything those checks could kill: the build runs in a process of
// its own, where no mutant is ever switched on.
import { configDefaults, defineConfig, mergeConfig } from 'vitest/config';
import { BaseSequencer, type TestSpecification } from 'vitest/node';
import base from './vitest.config.ts';

// Stryker runs a mutant's tests one file at a time and stops at the first that
// fails. Vitest's own order puts the slowest files first, so a mutant a quick
// unit test kills sat behind every panel test that also reaches it. This runs
// the quickest first, by the time each file took in Stryker's first full run,
// which Vitest keeps on disk where every test runner reads it.
class QuickestFirst extends BaseSequencer {
	override async sort(files: TestSpecification[]) {
		const took = (file: TestSpecification) => this.ctx.cache.getTestSpecificationResult(file)?.duration ?? 0;

		return [...files].sort((a, b) => took(a) - took(b));
	}
}

export default mergeConfig(
	base,
	defineConfig({
		test: {
			exclude: [...configDefaults.exclude, 'test/build.test.ts', 'test/consistency.test.ts', 'test/docs.test.ts'],
			sequence: { sequencer: QuickestFirst }
		}
	})
);
