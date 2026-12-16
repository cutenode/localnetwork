// The command line of commands.ts, which says what each command does.
import { report } from '../outcome.ts';
import { run } from './commands.ts';

report(run(process.argv.slice(2)));
