// The command line of readmes.ts, which says what it does.
import { report } from '../outcome.ts';
import { run } from './readmes.ts';

report(run(process.argv.slice(2)));
