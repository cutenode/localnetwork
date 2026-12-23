// `node tools/verify/cli.ts <script> [--package <crate>] [--body <file>] [--all]`, which the root's
// verify scripts are: run.ts, changed.ts and crate.ts say what they do. --all runs the steps that
// passed earlier on the same inputs too, in the verify scripts a step runs as well.
//
// `node tools/verify/cli.ts unchanged <filter>...` passes when none of ci.yml's paths filters it names
// selects a changed file, for lefthook.yml's `skip`.
import { parseArgs } from 'node:util';
import { changedFiles, unchanged, verifyChanged } from './changed.ts';
import { verifyCrate } from './crate.ts';
import { type Outcome, report } from '../outcome.ts';
import { verify } from './run.ts';

const result = (): Outcome => {
	let parsed;

	try {
		parsed = parseArgs({
			options: { package: { type: 'string', short: 'p' }, body: { type: 'string' }, all: { type: 'boolean' } },
			allowPositionals: true
		});
	} catch (error) {
		return { lines: [error instanceof Error ? error.message : String(error)], ok: false };
	}

	const {
		positionals: [script = '', ...filters],
		values
	} = parsed;

	if (script === 'unchanged')
		return filters.length === 0
			? { lines: ['usage: cli.ts unchanged <filter>...'], ok: false }
			: unchanged(changedFiles(process.cwd()), filters);

	// Through the environment, so the verify scripts its steps run see it too.
	if (values.all === true) process.env.VERIFY_ALL = '1';

	if (values.package !== undefined)
		return script === 'verify:rust'
			? verifyCrate(values.package)
			: { lines: [`--package goes with verify:rust, not ${script}`], ok: false };

	if (script === 'verify:changed') return verifyChanged(changedFiles(process.cwd()), values.body);

	if (values.body !== undefined) return { lines: [`--body goes with verify:changed, not ${script}`], ok: false };

	return verify(script);
};

report(result());
