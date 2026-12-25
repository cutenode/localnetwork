import { existsSync } from 'node:fs';
import { mockNetworkUtilities, TestPds, TestPlc } from '@atproto/dev-env';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { docker, startHappyView } from '../../scripts/lib/happyview.ts';

/** Where a HappyView container reads its project's happyview.toml. */
const CONFIG_MOUNT = '/project/happyview.toml';

let plc: TestPlc;

let pds: TestPds;

beforeAll(async () => {
	plc = await TestPlc.create({});
	pds = await TestPds.create({ didPlcUrl: plc.url, inviteRequired: false });
	mockNetworkUtilities([pds]);
});

afterAll(async () => {
	await pds?.close();
	await plc?.close();
});

/**
 * The host file each running HappyView on this test's PLC mounts as its happyview.toml, one per container. Other
 * processes' HappyViews run on PLCs of their own.
 */
async function mountedConfigs(): Promise<string[]> {
	const ids = (await docker('ps', '--quiet', '--filter', `volume=${CONFIG_MOUNT}`)).split(/\s+/).filter(Boolean);
	const config = `{{range $.Mounts}}{{if eq .Destination "${CONFIG_MOUNT}"}}{{.Source}}{{end}}{{end}}`;
	const format = `{{range .Config.Env}}{{if eq . "PLC_URL=${plc.url}"}}${config}{{end}}{{end}}`;

	// One at a time: another process's container can be gone by the time it's inspected, and isn't one of these.
	const sources = await Promise.all(ids.map((id) => docker('inspect', '--format', format, id).catch(() => '')));

	return sources.flatMap((source) => source.split(/\s+/).filter(Boolean));
}

it('gives each of two HappyViews started at once a config file of its own, removed when it stops', async () => {
	const start = () => startHappyView({ plcUrl: plc.url, pdsUrl: pds.url, rootDid: 'did:plc:root' });
	const started = await Promise.allSettled([start(), start()]);
	const happyViews = started.flatMap((result) => (result.status === 'fulfilled' ? [result.value] : []));
	let configs: string[] = [];

	try {
		expect(started.map(({ status }) => status)).toEqual(['fulfilled', 'fulfilled']);

		for (const { url } of happyViews) expect((await fetch(`${url}/health`)).ok).toBe(true);

		configs = await mountedConfigs();
	} finally {
		await Promise.all(happyViews.map((happyView) => happyView.stop()));
	}

	// One file renamed over for every start is what Docker once failed to mount while it was being replaced.
	expect(configs).toHaveLength(2);
	expect(new Set(configs).size).toBe(2);
	expect(await mountedConfigs()).toEqual([]);
	expect(configs.filter((config) => existsSync(config))).toEqual([]);
});
