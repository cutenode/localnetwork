// The command line of survivors.ts, which says what it does.
import { report } from '../outcome.ts';
import { run } from './survivors.ts';

report(run(process.argv.slice(2)));
