// The command line of coverage.ts, which says what it does.
import { report } from '../outcome.ts';
import { run } from './coverage.ts';

report(run(process.argv.slice(2)));
