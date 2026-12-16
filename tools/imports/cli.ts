// `node tools/imports/cli.ts reaching`, on a pull request, with the files it changes on stdin, one a
// line: prints `reached=true` when one under the web app's src/lib is a file its pages load
// (imports.ts), and `reached=false` when none is, which leaves the e2e tests, Lighthouse and Docker
// off for those files (ci.yml's scope step). A walk that can't follow an import says `reached=true`.
import { text } from 'node:stream/consumers';
import { checkout, pageFiles, reaching } from './imports.ts';

if (process.argv[2] !== 'reaching') throw new Error('usage: cli.ts reaching < <changed files>');

// Not `readFileSync(0, 'utf8')`: from Node 24.21 it overflows the heap when a pipe delivers over
// 64 KiB in short reads before a full one, as `gh api --paginate` can (nodejs/node#66341, LOC-1504).
const changed = (await text(process.stdin)).split('\n').filter(Boolean);

let reached: string[];

try {
	const tree = checkout();

	reached = reaching(tree, pageFiles(tree), changed);
} catch (error) {
	console.error(`::warning title=Pages run::${String(error)}, so e2e, Lighthouse and Docker run`);
	reached = ['(the walk)'];
}

if (reached.length > 0) console.error(`::notice title=Pages run::a page loads ${reached.join(', ')}`);

process.stdout.write(`reached=${reached.length > 0}\n`);
