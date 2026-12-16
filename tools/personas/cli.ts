// The command line of personas.ts, which says what it does.
import { report } from '../outcome.ts';
import { run } from './personas.ts';

report(run(process.argv.slice(2)));
