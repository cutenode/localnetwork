import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import publishing from '../../../../../../lexicons/computer/localnetwork/locallibraryPublishing.json' with { type: 'json' };
import { tools } from '#lib/tools/index.ts';
import shown from '#lib/tools/locallibrary/version.json' with { type: 'json' };
import { chromeWebStoreUrl } from '#lib/tools/localtoolbox.ts';
import type { InstallGuide, InstallShown } from '#lib/tools/types.ts';
import type { Flags } from '#lib/types.ts';
import { PAT } from '#lib/testing/link-matrix.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { PageServerData } from './$types';
import { load } from './+page.server.ts';

const app = { config: { publicUrl: 'https://localnetwork.computer' } };

it("opens a tool's page with its cues, guides and the other tools", async () => {
	const tool = tools.find((candidate) => candidate.id === 'locallibrary')!;

	const data = await loadRoute<PageServerData>(load, {
		app,
		url: '/tools/locallibrary',
		params: { tool: 'locallibrary' }
	});

	expect(data.tool).toMatchObject({ id: 'locallibrary', name: tool.name, tagline: tool.tagline });
	expect(data.tool.cues).toHaveLength(tool.cues.length);
	expect(data.guides).toEqual(tool.docs.map(({ slug, title }) => ({ slug, title })));
	expect(data.others).toEqual([{ id: 'localtoolbox', name: expect.any(String), tagline: expect.any(String) }]);
	expect(data.meta).toMatchObject({ title: tool.name, url: 'https://localnetwork.computer/tools/locallibrary' });
});

describe("a tool's clip", () => {
	const page = (tool: string) => loadRoute<PageServerData>(load, { app, url: `/tools/${tool}`, params: { tool } });

	/** The file a clip's address names, in this app's source as Vite serves it in tests. */
	const fileOf = (url: string) => join(import.meta.dirname, '../../../..', new URL(url).pathname);

	it("gives locallibrary's page the clip of its player, at the cards' size, over the site's card", async () => {
		const { meta } = await page('locallibrary');

		expect(meta.type).toBe('video.other');
		expect(meta.video).toEqual({
			url: expect.stringMatching(/^https:\/\/localnetwork\.computer\/.+\.mp4$/),
			width: 1200,
			height: 630
		});
		expect(existsSync(fileOf(meta.video!.url))).toBe(true);
		expect(meta.image?.url).toBe('https://localnetwork.computer/og/site.png');
	});

	it.skipIf(spawnSync('ffprobe', ['-version']).status !== 0)(
		'points at an H.264 MP4 of that size with no sound',
		async () => {
			const { meta } = await page('locallibrary');

			const probe = execFileSync(
				'ffprobe',
				[
					'-v',
					'error',
					'-show_entries',
					'stream=codec_type,codec_name,width,height',
					'-of',
					'csv=p=0',
					fileOf(meta.video!.url)
				],
				{ encoding: 'utf8' }
			);

			expect(probe.trim()).toBe('h264,video,1200,630');
		}
	);

	it('leaves a tool without a clip a plain page', async () => {
		const { meta } = await page('localtoolbox');

		expect(meta.type).toBe('website');
		expect(meta.video).toBeUndefined();
	});
});

it("answers 404 for a tool that doesn't exist", async () => {
	await expect(callRoute(load, { app, url: '/tools/nope', params: { tool: 'nope' } })).rejects.toMatchObject({
		status: 404
	});
});

const locallibraryPage = (viewer: typeof PAT | null = null) =>
	loadRoute<PageServerData>(load, { app, viewer, url: '/tools/locallibrary', params: { tool: 'locallibrary' } });

const publishingHtml = (data: PageServerData) => data.sections.find((section) => section.title === 'Publishing')!.html;

it('says what publishing asks for: the record types the permission set lets it write and delete', async () => {
	const repo = publishing.defs.main.permissions.filter((permission) => permission.resource === 'repo');
	const numbers = ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight'];

	const undeletable = repo
		.filter((permission) => !permission.action?.includes('delete'))
		.map(({ collection }) => collection![0]);

	const html = publishingHtml(await locallibraryPage());

	expect(undeletable).toEqual([]);
	expect(html).toContain(`create, replace and delete ${numbers[repo.length]} kinds of record`);
	expect(html).toContain('to upload a set&#39;s recording');
	expect(html).toContain('href="/tools/locallibrary/docs/account#publishing"');
});

it('links the mix preview, and the profile records are published to', async () => {
	const signedOut = publishingHtml(await locallibraryPage());
	const signedIn = publishingHtml(await locallibraryPage(PAT));

	expect(signedOut).toContain('<a href="/mixes/preview">');
	expect(signedOut).toContain('<a href="/for/djs">your Local Network profile</a>');
	expect(signedIn).toContain('<a href="/@pat.test">your Local Network profile</a>');
	expect(signedIn).not.toContain('/@me');
});

it('answers "is it safe?" above signing in, from the README\'s list as it stands', async () => {
	const readme = readFileSync(new URL('../../../../../locallibrary/README.md', import.meta.url), 'utf8');
	const items = /^## Is it safe\?\n([\s\S]*?)^## /m.exec(readme)![1].match(/^- /gm)!;
	const { sections } = await locallibraryPage();
	const safety = sections.find((section) => section.title === 'Is it safe?')!;

	expect(sections.map((section) => section.title).slice(0, 2)).toEqual(['Is it safe?', 'Signing in']);
	expect(safety.html.match(/<li>/g) ?? []).toHaveLength(items.length);
	expect(safety.html).toContain('waits for the write to finish (esc to stay)');
	expect(safety.html).toContain('says &quot;can&#39;t stop now&quot; instead of offering esc');
	expect(safety.html).toContain('href="/tools/locallibrary/docs/drives#speed"');
	expect(safety.html).toContain('href="/tools/locallibrary/docs/how-it-works#safety"');
});

const toolPage = (tool: string, flags: Partial<Flags> = {}, headers: Record<string, string> = {}) =>
	loadRoute<PageServerData>(load, { app, flags, headers, url: `/tools/${tool}`, params: { tool } });

const commands = (guide: InstallGuide | undefined) =>
	(guide?.steps ?? [])
		.flatMap((step) => [step.command ?? '', ...(step.choices ?? []).map((choice) => choice.command)])
		.join('\n');

const links = ({ ready, source }: InstallShown['install']) =>
	[ready, source].flatMap((guide) => guide?.steps ?? []).flatMap((step) => (step.link ? [step.link] : []));

describe('installing locallibrary', () => {
	it('leads with the installers for each platform and the version once its flag is on', async () => {
		const { tool } = await toolPage('locallibrary', { locallibraryInstallers: true });
		const releases = 'https://github.com/cutenode/localnetwork/releases/latest/download';

		expect(commands(tool.install.ready)).toContain(
			`curl --proto '=https' --tlsv1.2 -LsSf ${releases}/locallibrary-installer.sh | sh`
		);
		expect(commands(tool.install.ready)).toContain('brew install cutenode/tap/locallibrary');
		expect(commands(tool.install.ready)).toContain(
			`powershell -ExecutionPolicy Bypass -c "irm ${releases}/locallibrary-installer.ps1 | iex"`
		);
		// The version shows once, by the status above the steps.
		expect(tool.release?.label).toBe(`Version ${shown.version}`);
		expect(tool.status).toBe('Free, with installers for macOS, Linux and Windows.');
		expect(tool.install.ready?.note).toBe('Linux and Windows are experimental.');
		expect(commands(tool.install.source)).toContain('cargo install --path localnetwork/apps/locallibrary --locked');
	});

	it('links every download, the latest release, under the installers only while its flag is on', async () => {
		const on = await toolPage('locallibrary', { locallibraryInstallers: true });
		const off = await toolPage('locallibrary');
		const allDownloads = { href: 'https://github.com/cutenode/localnetwork/releases/latest', label: 'All downloads' };

		expect(commands(on.tool.install.ready)).toContain('brew install');
		expect(on.tool.install.ready?.steps[0]?.link).toEqual(allDownloads);
		expect(links(off.tool.install)).toEqual([]);
	});

	it('offers building from source alone while its flag is off', async () => {
		const { tool } = await toolPage('locallibrary', { localtoolboxInChromeWebStore: true });

		expect(tool.install.ready).toBeUndefined();
		expect(commands(tool.install.source)).toContain('cargo install --path localnetwork/apps/locallibrary --locked');
		expect(tool.status).toBe('Free. No download yet: you build it from source on a Mac.');
		expect(tool.release).toBeUndefined();
	});

	it('gives each kind of computer one command of its own, a line to paste and run', async () => {
		const { tool } = await toolPage('locallibrary', { locallibraryInstallers: true });
		const choices = tool.install.ready?.steps[0]?.choices ?? [];

		expect(choices.map(({ label, for: systems }) => [label, systems])).toEqual([
			['macOS and Linux', ['macos', 'linux']],
			['Homebrew', undefined],
			['Windows', ['windows']]
		]);
		expect(choices.filter(({ command }) => command.includes('\n') || command.startsWith('#'))).toEqual([]);
		expect(tool.install.ready?.steps[1]?.command).toBe('locallibrary setup');
	});

	it('says which system the browser runs on, for the install steps to start on, and nothing for any other', async () => {
		const osOf = async (userAgent?: string) =>
			(await toolPage('locallibrary', {}, userAgent ? { 'user-agent': userAgent } : {})).os;

		expect(
			await osOf(
				'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Safari/537.36'
			)
		).toBe('windows');
		expect(
			await osOf(
				'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15'
			)
		).toBe('macos');
		expect(await osOf('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('linux');
		expect(
			await osOf(
				'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0 Mobile Safari/537.36'
			)
		).toBeUndefined();
		expect(await osOf('curl/8.7.1')).toBeUndefined();
		expect(await osOf()).toBeUndefined();
	});

	it('shows a version that is a release, with no prerelease suffix', () => {
		expect(shown.version).toMatch(/^\d+\.\d+\.\d+$/);
	});
});

describe('installing localtoolbox', () => {
	it('leads with its Chrome Web Store link once its flag is on', async () => {
		const { tool } = await toolPage('localtoolbox', { localtoolboxInChromeWebStore: true });

		expect(tool.install.ready?.steps.map((step) => step.link)).toEqual([
			{ href: chromeWebStoreUrl, label: 'Open the Chrome Web Store' }
		]);
		expect(tool.status).toBe('Free, in the Chrome Web Store.');
		expect(commands(tool.install.source)).toContain('pnpm -C apps/localtoolbox build');
	});

	it('offers building it and loading it unpacked alone while its flag is off', async () => {
		const { tool } = await toolPage('localtoolbox', { locallibraryInstallers: true });

		expect(tool.install.ready).toBeUndefined();
		expect(tool.install.source.steps.map((step) => step.text)).toContain(
			'Click Load unpacked and pick the apps/localtoolbox/dist folder.'
		);
		expect(tool.status).toBe('Free. Not in the Chrome Web Store yet: you build it and load it into Chrome.');
	});

	// The Chrome Web Store names an item's page for the 32-letter ID it gives on upload. Until that ID is in, the link
	// is a placeholder and this fails, as `it.fails` expects. Putting the ID in fails this until `.fails` goes, so the
	// placeholder can't be forgotten when localtoolboxInChromeWebStore goes on.
	it.fails("links the listing's own page, named for its item ID", () => {
		expect(chromeWebStoreUrl).toMatch(/^https:\/\/chromewebstore\.google\.com\/detail\/(?:[a-z0-9-]+\/)?[a-p]{32}$/);
	});
});

it('lists the changelog last among the guides', async () => {
	const { guides } = await locallibraryPage();

	expect(guides.at(-1)).toEqual({ slug: 'changelog', title: 'Changelog' });
});
