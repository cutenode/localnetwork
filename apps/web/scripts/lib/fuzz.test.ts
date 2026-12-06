import { mkdtempSync, readdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, matchesGlob, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { bundleTargets, compareCoverage, fuzzTargets } from './fuzz.ts';

describe('compareCoverage', () => {
	it('shows each target with its change since the kept numbers', () => {
		const kept = { range: { lines: 90, branches: 80, functions: 100 } };
		const now = { range: { lines: 95.5, branches: 80, functions: 100 } };

		const { markdown } = compareCoverage(kept, now);

		expect(markdown).toContain('| range | 95.50% (+5.50) | 80.00% | 100.00% |');
	});

	it('marks a target the kept numbers lack as new', () => {
		const now = { image: { lines: 94.18, branches: 74.28, functions: 84.84 } };

		const { markdown, warnings } = compareCoverage({}, now);

		expect(markdown).toContain('| image | 94.18% (new) | 74.28% (new) | 84.84% (new) |');
		expect(warnings).toEqual([]);
	});

	it('warns for each figure that fell, and only those', () => {
		const kept = { range: { lines: 95.65, branches: 97.05, functions: 100 } };
		const now = { range: { lines: 96, branches: 94.11, functions: 100 } };

		const { markdown, warnings } = compareCoverage(kept, now);

		expect(warnings).toEqual(['::warning title=Fuzz coverage::range: branches fell from 97.05% to 94.11%']);
		expect(markdown).toContain('94.11% (-2.94)');
	});
});

describe('bundleTargets', () => {
	// A pull request replays the corpus only when it changes a file in ci.yml's web_fuzz filter, so that filter has to
	// name every file a target bundles and every seed folder it reads.
	it("only takes in files ci.yml's web_fuzz filter names", async () => {
		const filter = webFuzzFilter();
		const targets = fuzzTargets();

		const { inputs } = await bundleTargets(targets, mkdtempSync(join(tmpdir(), 'fuzz-build-')));

		const seeds = targets.map(seedFiles);

		const unlisted = [...Object.keys(inputs), ...seeds.flat()]
			.values()
			.map((path) => relative(ROOT, resolve(path)))
			.filter((path) => !filter.some((glob) => matchesGlob(path, glob)))
			.toArray();

		expect(unlisted).toEqual([]);
	});
});

// Helpers

const ROOT = resolve(import.meta.dirname, '../../../..');

/** The globs of ci.yml's web_fuzz paths filter, one `- '<glob>'` line each. */
function webFuzzFilter() {
	const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
	const block = /^ +web_fuzz:\n((?: +- '[^']+'\n)+)/m.exec(ci)?.[1] ?? '';

	return [...block.matchAll(/'([^']+)'/g)].map(([, glob]) => glob);
}

/**
 * Each target's seed folders, by its path from here. Vite loads the targets when it loads this file, outside the test's
 * 5s limit: the app code they import can take seconds to load while a full run is starting up.
 */
const SEEDS = import.meta.glob<string[]>('../../fuzz/*.fuzz.ts', { import: 'seeds', eager: true });

/** One file from each of a target's seed folders, as paths from apps/web. */
function seedFiles(target: string) {
	return SEEDS[`../../fuzz/${target}.fuzz.ts`].map((folder) => join(folder, readdirSync(folder)[0]));
}
