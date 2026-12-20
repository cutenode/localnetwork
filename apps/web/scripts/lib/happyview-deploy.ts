import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { pluralize } from '#lib/format.ts';
import { type HappyViewClient, HappyViewError, type HappyViewScript } from '../../src/lib/server/happyview/client.ts';
import { deployedScripts } from '../../src/lib/server/happyview/deployed.ts';

/** Something a check found: an `error` fails the deploy, a `warning` is shown, a `notice` is for the record. */
export type Finding = { level: 'error' | 'warning' | 'notice'; message: string };

/** Runs `hpy` with these arguments, and rejects when it fails. */
export type Hpy = (args: string[]) => Promise<void>;

const execHpy = promisify(execFile);

/**
 * The installed `hpy`, with the environment's HPY_HV_URL and HPY_HV_API_KEY, printing the command and its output.
 * Without the key, hpy uses the session `hpy happyview login` saved for that URL.
 */
export const hpy: Hpy = async (args) => {
	console.log(`hpy ${args.join(' ')}`);
	const { stdout, stderr } = await execHpy('hpy', args, { env: process.env });
	process.stdout.write(stdout + stderr);
};

/**
 * Saves the dashboard's record scripts (dashboardScripts) on HappyView as TypeScript, each replacing the one with its id.
 * They import libraries a project deploy installs, so a new instance takes them only after its first project, which is
 * when the local HappyView in scripts/lib/happyview.ts uploads them.
 */
export async function uploadDashboardScripts(client: HappyViewClient, scripts: HappyViewScript[]): Promise<void> {
	for (const script of scripts) await client.putScript(script);
}

const list = (ids: string[]) => ids.join(', ');

/**
 * What HappyView serves after a deploy. Scripts no interpreter runs fail it: once `happyview-lua` is pruned, a script
 * left in Lua is one, and HappyView then stores every record of its collection unfiltered. Until then, scripts left in
 * Lua and the dashboard copies project files shadow are warnings, for the prune step (scripts/happyview-prune.ts).
 */
async function checkScripts(client: HappyViewClient): Promise<Finding[]> {
	const [scripts, modules] = await Promise.all([client.scripts(), client.modules()]);
	const { project, dashboard, lua, inert, shadowing, version } = deployedScripts(scripts, modules);
	const runnableLua = lua.filter((id) => !inert.includes(id));

	return [
		{
			level: 'notice',
			message: `HappyView serves ${pluralize(project, 'project script')} and ${pluralize(dashboard, 'dashboard script')}, version ${version}`
		},
		...(inert.length ? [{ level: 'error' as const, message: `No installed interpreter runs ${list(inert)}` }] : []),
		...(runnableLua.length
			? [
					{
						level: 'warning' as const,
						message: `${pluralize(runnableLua.length, 'script is', 'scripts are')} still in Lua: ${list(runnableLua)}`
					}
				]
			: []),
		...(shadowing.length
			? [
					{
						level: 'warning' as const,
						message: `${pluralize(shadowing.length, 'project script shadows', 'project scripts shadow')} a dashboard copy, which answers again if the file goes: ${list(shadowing)}`
					}
				]
			: [])
	];
}

/**
 * Where our lexicons stand with publishing. A lexicon a rule publishes automatically has to be `current` after a deploy,
 * or the deploy fails. The rest are reported: publishing is switched on with the rule, from the dashboard.
 */
async function checkPublishing(client: HappyViewClient): Promise<Finding[]> {
	const lexicons = await client.lexiconPublishing();
	const stale = lexicons.filter(({ status, autoPublish }) => autoPublish && status !== 'current');
	const statuses = Map.groupBy(lexicons, ({ status }) => status);

	return [
		{
			level: 'notice',
			message: `Lexicon publishing: ${[...statuses].map(([status, all]) => `${all.length} ${status}`).join(', ') || 'none'}`
		},
		...stale.map(({ nsid, status }) => ({
			level: 'error' as const,
			message: `${nsid} is published automatically but is ${status}`
		}))
	];
}

/**
 * Whether the queries answer with the root's data, which they read from the ROOT_DID script variable. Every handler that
 * reads it throws when it's unset, so getStats fails then. It answers no performers when ROOT_DID names another account.
 */
async function checkRoot(client: HappyViewClient): Promise<Finding[]> {
	const help = 'set ROOT_DID to the root account with hpy happyview env push';

	try {
		const { total } = await client.query('getStats');

		return total > 0
			? [{ level: 'notice', message: `getStats answers with the root's ${pluralize(total, 'listed performer')}` }]
			: [{ level: 'error', message: `getStats answers no performers, so ROOT_DID names the wrong account: ${help}` }];
	} catch (error) {
		const reason = error instanceof HappyViewError ? error.message : String(error);

		return [{ level: 'error', message: `getStats failed, as it does while ROOT_DID is unset (${help}): ${reason}` }];
	}
}

/**
 * Uploads the dashboard's record scripts, deploys `project` with `hpy happyview deploy`, then checks what HappyView
 * serves, our lexicons' publishing, and that the queries read the root's data. The scripts go first, so an upload that
 * fails stops the deploy before the project changes; the libraries they import are already installed on production. A
 * check HappyView refuses (the key lacks its permission, say) is an error of its own.
 */
export async function deploy(
	client: HappyViewClient,
	run: Hpy,
	project: string,
	scripts: HappyViewScript[]
): Promise<Finding[]> {
	await uploadDashboardScripts(client, scripts);
	await run(['happyview', 'deploy', '--yes', '-C', project]);

	const checks = (
		[
			['the scripts', checkScripts],
			['lexicon publishing', checkPublishing],
			['the root', checkRoot]
		] as const
	).map(([what, check]) =>
		check(client).catch((error): Finding[] => [
			{ level: 'error', message: `Couldn't check ${what}: ${error instanceof Error ? error.message : String(error)}` }
		])
	);

	return (await Promise.all(checks)).flat();
}
