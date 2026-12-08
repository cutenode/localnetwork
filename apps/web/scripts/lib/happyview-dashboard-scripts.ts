import { readdirSync } from 'node:fs';
import { basename, join } from 'node:path';
import { build } from 'esbuild';
import type { HappyViewScript } from '../../src/lib/server/happyview/client.ts';
import { PROJECT } from './happyview-project.ts';

/**
 * The record scripts for other apps' collections, one `<nsid>.ts` each. They can't sit in the project beside a lexicon
 * without copying other authorities' lexicons into it (LOC-717), so the deploy uploads them from the dashboard instead.
 */
const DASHBOARD = join(PROJECT, 'dashboard');

/**
 * The dashboard's record scripts, ready to upload with `script_type: "typescript"`: each `dashboard/<nsid>.ts` as the
 * `record.index:<nsid>` script, with the project modules it imports inlined, since HappyView refuses relative imports in
 * a script saved from the dashboard. HappyView's own modules (`internal.*`, and the libraries happyview.lock pins) stay
 * imports, and the types the scripts import are erased.
 */
export async function dashboardScripts(): Promise<HappyViewScript[]> {
	const entryPoints = Object.fromEntries(
		readdirSync(DASHBOARD)
			.filter((file) => file.endsWith('.ts'))
			.map((file) => [basename(file, '.ts'), join(DASHBOARD, file)])
	);

	const { outputFiles } = await build({
		entryPoints,
		outdir: 'dashboard',
		bundle: true,
		write: false,
		format: 'esm',
		platform: 'neutral',
		target: 'es2022',
		external: ['internal.*', 'happyview.*'],
		logLevel: 'warning'
	});

	return outputFiles
		.map((file) => ({ id: `record.index:${basename(file.path, '.js')}`, body: file.text }))
		.toSorted((a, b) => a.id.localeCompare(b.id));
}
