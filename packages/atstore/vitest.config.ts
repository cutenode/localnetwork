import { defineConfig } from 'vitest/config';

export default defineConfig({
	test: {
		// The render tests start Chromium.
		testTimeout: 30_000,
		// Test files in a new order each run, so a file that leans on what an earlier one left behind fails on the
		// pull request that adds it. Vitest orders files with this config's sequencer only, so a project can't set
		// it. The run prints its seed, and `--sequence.seed <seed>` replays that order.
		sequence: { shuffle: { files: true } },
		// `pnpm test` runs `unit` and `pnpm test:drives` runs `drives`. The drives' tests make disk images
		// with hdiutil and diskutil, which can stop answering for hours, so the pre-push hook leaves them out.
		projects: [
			// `unit` also shuffles the tests inside each file, under the same seed.
			{
				extends: true,
				test: {
					name: 'unit',
					include: ['test/**/*.test.ts'],
					exclude: ['test/drives.test.ts'],
					sequence: { shuffle: true }
				}
			},
			{ extends: true, test: { name: 'drives', include: ['test/drives.test.ts'] } }
		],
		coverage: {
			provider: 'v8',
			// Vitest's defaults, and lcov for CI's patch coverage.
			reporter: ['text', 'html', 'clover', 'json', 'lcov'],
			include: ['src/**/*.ts'],
			// The CLI and the tools' recipes build and run the tools themselves, so `pnpm atstore` is
			// their test; the drives' tests need macOS, which CI isn't; the types are only types.
			exclude: ['src/cli.ts', 'src/drives.ts', 'src/types.ts', 'src/listings/{index,web,locallibrary,localtoolbox}.ts'],
			thresholds: { lines: 100, branches: 100, functions: 100, statements: 100 }
		}
	}
});
