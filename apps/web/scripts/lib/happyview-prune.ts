import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse, stringify } from 'smol-toml';
import { NS } from '#lib/nsid.ts';
import type { HappyViewClient } from '../../src/lib/server/happyview/client.ts';
import { deployedScripts } from '../../src/lib/server/happyview/deployed.ts';
import type { Hpy } from './happyview-deploy.ts';
import { projectLexicons, readCollections } from './happyview-project.ts';

/** Dashboard scripts and lexicons, by id. */
type DashboardCopies = { scripts: string[]; lexicons: string[] };

/**
 * What the prune deletes: the dashboard copies our project files shadow, and the `removed` ones, in our namespace, of
 * scripts and lexicons the project no longer has.
 */
export type PrunePlan = DashboardCopies & { removed: DashboardCopies };

/** Whether a script id (`record.index:<nsid>`, `xrpc.query:<nsid>`) or a lexicon id is in our namespace. */
const isOurs = (id: string) => id.slice(id.indexOf(':') + 1).startsWith(`${NS}.`);

/**
 * The dashboard copies of our scripts and lexicons that `project`, as deployed, shadows, and those in our namespace it no
 * longer has (the old Lua project queries, say). Refuses while HappyView serves any other script in Lua that no project
 * file covers (one of the other apps' record scripts not yet uploaded as TypeScript, say), since pruning happyview-lua
 * would leave it with no interpreter, and HappyView would then store every record of its collection unfiltered.
 */
export async function prunePlan(client: HappyViewClient, project: string): Promise<PrunePlan> {
	const [scripts, modules, lexicons] = await Promise.all([client.scripts(), client.modules(), client.lexicons()]);
	const { lua, shadowing } = deployedScripts(scripts, modules);
	const ownLexicons = new Set(projectLexicons(project));
	const removedScripts = lua.filter(isOurs);
	const othersLua = lua.filter((id) => !isOurs(id));

	if (othersLua.length)
		throw new Error(`HappyView still serves scripts in Lua, so happyview-lua stays: ${othersLua.join(', ')}`);

	return {
		scripts: shadowing,
		lexicons: lexicons.filter(({ shadowsStored }) => shadowsStored).map(({ id }) => id),
		removed: {
			scripts: removedScripts,
			lexicons: lexicons.flatMap(({ id }) => (isOurs(id) && !ownLexicons.has(id) ? [id] : []))
		}
	};
}

/**
 * A copy of `project` with no scripts or lexicons: its happyview.toml without the per-lexicon and per-script settings
 * (which have to name a file the project has), and its happyview.lock, so the plugins and the network lexicons stay as
 * they are. Deploying it takes the project's files off HappyView, which leaves the dashboard copies they shadowed free to
 * delete. Its src/ holds only a dotfile: hpy bundles files, not directories, so an empty src/ never reaches HappyView,
 * which then refuses the project for having none, and HappyView's build skips dotfiles. The caller removes the directory.
 */
export function emptyProject(project: string): string {
	const dir = mkdtempSync(join(tmpdir(), 'happyview-empty-'));
	const config = parse(readFileSync(join(project, 'happyview.toml'), 'utf8'));

	delete config.lexicons;
	delete config.scripts;
	writeFileSync(join(dir, 'happyview.toml'), stringify(config));
	copyFileSync(join(project, 'happyview.lock'), join(dir, 'happyview.lock'));
	mkdirSync(join(dir, 'src'));
	writeFileSync(join(dir, 'src', '.keep'), '');

	return dir;
}

/**
 * Deletes the dashboard copies of our Lua scripts and lexicons, the removed ones included, then deploys `project` again with `--prune-plugins`, so
 * happyview-lua (which happyview.lock doesn't list) goes. While the project is deployed, a delete of one of its ids
 * deletes the project's own file and keeps the copy, so it first deploys an empty project, which leaves the copies
 * answering, as they did before the TypeScript deploy. Lexicons go before scripts, so no record arrives for a
 * collection whose script is gone. A failure part way, the pruning deploy included, deploys `project` again without
 * pruning, so HappyView serves it either way. Between the empty deploy and the last one, our collections lose their
 * lexicons and HappyView drops the records that arrive for them, so once the prune is done it asks for each collection
 * the project stores to be re-read from `root`'s repo, which the hosted instance doesn't do, and no one else's records
 * are asked for. So it refuses, before changing anything, unless `acceptGap` says losing them is accepted. Checks after
 * that nothing is left in Lua or shadowed.
 */
export async function prune(
	client: HappyViewClient,
	hpy: Hpy,
	project: string,
	plan: PrunePlan,
	{ root, acceptGap }: { root: string; acceptGap: boolean }
): Promise<void> {
	if (!acceptGap)
		throw new Error(
			`HappyView drops every account's records of ${[...readCollections(project)].join(', ')} that arrive between the prune's two deploys, and the hosted instance won't re-read them. Pass --accept-gap to lose them.`
		);

	const empty = emptyProject(project);

	try {
		await hpy(['happyview', 'deploy', '--yes', '-C', empty]);

		for (const id of [...plan.lexicons, ...plan.removed.lexicons]) await client.deleteLexicon(id);

		for (const id of [...plan.scripts, ...plan.removed.scripts]) await client.deleteScript(id);

		await hpy(['happyview', 'deploy', '--yes', '--prune-plugins', '-C', project]);
	} catch (error) {
		await hpy(['happyview', 'deploy', '--yes', '-C', project]);
		throw error;
	} finally {
		rmSync(empty, { recursive: true, force: true });
	}

	for (const collection of readCollections(project)) await client.backfill(collection, [root]);

	const { lua, inert, shadowing } = deployedScripts(...(await Promise.all([client.scripts(), client.modules()])));
	const left = [...new Set([...lua, ...inert, ...shadowing])];

	if (left.length) throw new Error(`HappyView still serves Lua, inert or shadowing scripts: ${left.join(', ')}`);
}
