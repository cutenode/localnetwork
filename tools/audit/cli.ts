// The command line of audit.ts, which says what it does.
import { report } from '../outcome.ts';
import { run } from './audit.ts';

report(run(process.argv.slice(2)));
