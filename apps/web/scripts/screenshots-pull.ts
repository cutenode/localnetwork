/**
 * Puts the story screenshots a run of web-screenshots.yml drew in place of the ones here, and commits them:
 *
 *   gh workflow run web-screenshots.yml --ref <branch>
 *   pnpm screenshots:pull <run id> [--no-commit]
 */
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { pullScreenshots } from './lib/screenshots-pull.ts';

const {
	positionals: [run],
	values
} = parseArgs({ allowPositionals: true, options: { 'no-commit': { type: 'boolean', default: false } } });

if (!run || !/^\d+$/.test(run)) {
	console.error('Usage: pnpm screenshots:pull <run id> [--no-commit], from `gh run list -w web-screenshots.yml`');
	process.exit(1);
}

try {
	pullScreenshots({
		app: join(import.meta.dirname, '..'),
		run,
		gh: (args) => execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }),
		commit: !values['no-commit']
	});
} catch (error) {
	console.error(error instanceof Error ? error.message : error);
	process.exitCode = 1;
}
