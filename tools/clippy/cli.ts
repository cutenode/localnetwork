// The command line of clippy.ts, which says what it does. It compares with origin/main, as
// `pnpm verify:changed` does.
import { spawnSync } from 'node:child_process';
import { branchLines, missingBase } from '../coverage/patch.ts';
import { report } from '../outcome.ts';
import { changedFiles } from '../verify/changed.ts';
import { clippy } from './clippy.ts';

const changed = changedFiles(process.cwd());

const lines = branchLines('origin/main');

report(
	'problem' in changed || lines === undefined
		? { lines: [missingBase('origin/main')], ok: false }
		: clippy(process.argv.slice(2), { files: changed.files, lines }, (args) =>
				spawnSync('cargo', args, { encoding: 'utf8', stdio: ['inherit', 'pipe', 'inherit'], maxBuffer: 1 << 30 })
			)
);
