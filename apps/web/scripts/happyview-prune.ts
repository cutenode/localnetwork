/**
 * Retires Lua on HappyView, once the TypeScript deploy has run on main and a parity run came back clean: deletes the
 * dashboard copies of our old Lua scripts and lexicons that the project shadows, and those in our namespace it no longer
 * has, then deploys the project again with `--prune-plugins`, which uninstalls happyview-lua, and asks HappyView to
 * re-read the root's records of our collections (the hosted instance refuses, and the prune goes on).
 * Refuses while HappyView serves any other script in Lua, and without `--accept-gap`, since records that arrive between
 * its two deploys can be lost. `--dry-run` only lists what it would delete.
 *
 *   HPY_HV_URL=https://happyview.localnetwork.computer HPY_HV_API_KEY=… pnpm happyview:prune --dry-run | --accept-gap
 *
 * The key needs project:deploy, plugins:read, plugins:create, plugins:delete, scripts:read, scripts:manage,
 * lexicons:read, lexicons:delete and backfill:create. CI's deploy key has no delete permissions, so this takes a key of its own.
 */
import { parseArgs } from 'node:util';
import { HappyViewClient } from '../src/lib/server/happyview/client.ts';
import { hpy } from './lib/happyview-deploy.ts';
import { PRODUCTION_ROOT, PROJECT, writeProject } from './lib/happyview-project.ts';
import { prune, prunePlan } from './lib/happyview-prune.ts';

const url = process.env.HPY_HV_URL;

const apiKey = process.env.HPY_HV_API_KEY;

const { values: options } = parseArgs({
	options: { 'dry-run': { type: 'boolean', default: false }, 'accept-gap': { type: 'boolean', default: false } }
});

if (!url || !apiKey || !(options['dry-run'] || options['accept-gap'])) {
	console.error('Usage: HPY_HV_URL=… HPY_HV_API_KEY=… pnpm happyview:prune --dry-run | --accept-gap');
	process.exit(1);
}

const client = new HappyViewClient({ url: url.replace(/\/$/, ''), apiKey });

writeProject(PROJECT, PRODUCTION_ROOT);

const plan = await prunePlan(client, PROJECT);

console.log(`Dashboard copies to delete: ${plan.lexicons.length} lexicons, ${plan.scripts.length} scripts`);

for (const id of [...plan.lexicons, ...plan.scripts]) console.log(`  ${id}`);

console.log(
	`Removed from the project, to delete: ${plan.removed.lexicons.length} lexicons, ${plan.removed.scripts.length} scripts`
);

for (const id of [...plan.removed.lexicons, ...plan.removed.scripts]) console.log(`  ${id}`);

if (!options['dry-run']) {
	await prune(client, hpy, PROJECT, plan, { root: PRODUCTION_ROOT, acceptGap: options['accept-gap'] });
	console.log(
		"Pruned: no script is left in Lua, happyview-lua is uninstalled, and HappyView was asked to re-read the root's records"
	);
}
