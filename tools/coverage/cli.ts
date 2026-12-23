// The command line of coverage.ts, which says what it does. `changed` is loaded only for its own
// command: it reads ci.yml through picomatch and yaml, and CI runs the others (totals, report,
// patch) in jobs that install no node_modules, so what they import stays Node's own.
import { report } from '../outcome.ts';
import { run } from './coverage.ts';

const args = process.argv.slice(2);

report(args[0] === 'changed' ? (await import('./changed.ts')).changed(args.slice(1)) : run(args));
