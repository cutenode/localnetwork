// `node tools/setup/cli.ts [app...]`, which the root's bootstrap scripts are: setup.ts says what it does.
import { join, resolve } from 'node:path';
import { apps, setup } from './setup.ts';

const root = resolve(import.meta.dirname, '../..');

const { lines, ok } = setup(process.argv.slice(2), apps(join(import.meta.dirname, 'apps')), root);

for (const line of lines) console.log(line);

process.exitCode = ok ? 0 : 1;
