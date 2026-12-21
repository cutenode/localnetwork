/**
 * Deploys HappyView: uploads the dashboard's record scripts, sends the project (written by `pnpm happyview:project`) with
 * `hpy happyview deploy`, then checks what HappyView serves, our lexicons' publishing, and that the queries read the
 * root's data. Prints what it found as GitHub annotations, and exits non-zero on an error. CI's HappyView deploy job
 * runs it on main with a key:
 *
 *   HPY_HV_URL=https://happyview.localnetwork.computer HPY_HV_API_KEY=… pnpm happyview:deploy
 *
 * The key needs scripts:read and scripts:manage, and lexicons:read, beside what `hpy happyview deploy` needs: project:deploy,
 * plugins:read and plugins:create. Run by hand without the key, it signs in through the browser as an admin
 * (`--handle <handle>`, or asked), and hpy uses the session `hpy happyview login` saved.
 */
import { parseArgs } from 'node:util';
import { dashboardScripts } from './lib/happyview-dashboard-scripts.ts';
import { deploy, hpy } from './lib/happyview-deploy.ts';
import { adminLogin } from './lib/happyview-login.ts';
import { PROJECT } from './lib/happyview-project.ts';

const url = process.env.HPY_HV_URL;

const { values: options } = parseArgs({ options: { handle: { type: 'string' } } });

if (!url) {
	console.error('Usage: HPY_HV_URL=… [HPY_HV_API_KEY=…] pnpm happyview:deploy [--handle <handle>]');
	process.exit(1);
}

const { client, signOut } = await adminLogin(url.replace(/\/$/, ''), { handle: options.handle });

try {
	const findings = await deploy(client, hpy, PROJECT, await dashboardScripts());

	// One line each: an annotation ends at the first newline.
	for (const { level, message } of findings)
		console.log(`::${level} title=HappyView::${message.replaceAll('\n', ' ')}`);

	process.exitCode = findings.some(({ level }) => level === 'error') ? 1 : 0;
} finally {
	await signOut();
}
