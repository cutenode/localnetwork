// `node tools/dist-repack/cli.ts settings <dist-workspace.toml>` prints the Windows signing settings
// as `name=value` lines, for $GITHUB_OUTPUT (settings.ts).
// `node tools/dist-repack/cli.ts repack <target>-dist-manifest.json <signed folder>` puts the signed
// Windows binaries back into their archives and rehashes them (repack.ts, rehash.ts).
import { readFileSync } from 'node:fs';
import { repack } from './repack.ts';
import { signingSettings } from './settings.ts';

const [command, ...args] = process.argv.slice(2);

if (command === 'settings' && args.length === 1) {
	for (const [name, value] of Object.entries(signingSettings(readFileSync(args[0], 'utf8'))))
		process.stdout.write(`${name}=${value}\n`);
} else if (command === 'repack' && args.length === 2) {
	for (const { name, from, to } of repack(args[0], args[1])) process.stdout.write(`${name}: ${from} -> ${to}\n`);
} else {
	throw new Error(
		'Usage: node tools/dist-repack/cli.ts settings <dist-workspace.toml> | repack <target>-dist-manifest.json <signed folder>'
	);
}
