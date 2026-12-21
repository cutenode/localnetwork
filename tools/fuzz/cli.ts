// The command line of targets.ts and report.ts, which say what they do.
import { report } from '../outcome.ts';

const { run } = await (process.argv[2] === 'report' ? import('./report.ts') : import('./targets.ts'));

report(run(process.argv.slice(2)));
