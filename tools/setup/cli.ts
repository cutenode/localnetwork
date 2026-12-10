// `node tools/setup/cli.ts [app...]`, which the root's bootstrap scripts are: setup.ts says what it does.
import { join, resolve } from 'node:path';
import { report } from '../outcome.ts';
import { apps, setup } from './setup.ts';

const root = resolve(import.meta.dirname, '../..');

report(setup(process.argv.slice(2), apps(join(import.meta.dirname, 'apps')), root));
