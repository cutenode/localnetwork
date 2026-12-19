import { chmod, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sampleReport } from '#lib/mix/sample.ts';
import type { Core } from '#lib/server/core.ts';
import { type Logger, silentLogger } from '#lib/server/logger.ts';
import { createClipStore } from '#lib/server/og/clips.ts';
import { clipPaths } from '#lib/server/og/paths.ts';
import { mixPageServices } from '#lib/server/testing/mixes.ts';
import { DJ } from '#lib/server/testing/press-kits.ts';
import { callRoute, loadRoute } from '#lib/testing/route-event.ts';
import type { Flags, ProfileView } from '#lib/types.ts';
import { load } from '../@[handle]/mixes/[n]/+page.server.ts';
import { GET as mixClip } from './dj/[did]/mixes/[n]/[version].mp4/+server.ts';

/** Link-preview clips of a DJ's mixes: made in the background when a mix's page is viewed, then served. */
describe("a mix's link-preview clip", () => {
	let f: Awaited<ReturnType<typeof mixPageServices>>;
	let dir: string;
	let clips: ReturnType<typeof createClipStore>;
	let warnings: unknown[];

	const profile = async (): Promise<ProfileView> => (await f.t.profiles.get(DJ))!;

	beforeEach(async () => {
		f = await mixPageServices();
		dir = await mkdtemp(join(tmpdir(), 'og-clips-'));
		// ffmpeg's stand-in, which CI's runners don't have: it writes the list of frames it was given as the clip.
		await writeFile(join(dir, 'ffmpeg'), '#!/bin/sh\nfor last; do :; done\ncp frames.txt "$last"\n');
		await chmod(join(dir, 'ffmpeg'), 0o755);
		warnings = [];
		const logger: Logger = { ...silentLogger, warn: (message, fields) => warnings.push({ message, ...fields }) };
		clips = createClipStore({ dir: join(dir, 'clips'), budget: 1_000_000, logger, ffmpeg: join(dir, 'ffmpeg') });
	});

	afterEach(async () => {
		await clips.idle();
		await f.t.audit.idle();
		await f.t.db.destroy();
		await rm(dir, { recursive: true, force: true });
	});

	/** The app the mix pages read, with the test's clips, and maybe a core of its own. */
	const app = (overrides: { core?: Core } = {}) => ({ ...f.app(), clips, ...overrides });

	/** DJ's `n`th mix's page, as a crawler views it. */
	const view = async (n = '1', flags: Partial<Flags> = {}, overrides: { core?: Core } = {}) =>
		loadRoute(load, { app: app(overrides), flags, params: { handle: 'dj.test', n }, url: `/@dj.test/mixes/${n}` });

	/** What the clip route answers for DJ's `n`th mix at `version`, asked for `range`. */
	const serve = async (n: string, version: string, range?: string, did = DJ) =>
		callRoute(mixClip, {
			app: app(),
			params: { did, n, version },
			request: new Request(`https://localnetwork.test/og/dj/${did}/mixes/${n}/${version}.mp4`, {
				headers: range ? { range } : {}
			})
		});

	/** The error or redirect the clip route throws for DJ's `n`th mix at `version`. */
	const get = async (n: string, version: string, did = DJ) =>
		serve(n, version, undefined, did).catch((cause: unknown) => cause);

	/** The version part of a clip's address. */
	const versionOf = (path: string) => path.slice(path.lastIndexOf('/') + 1, -'.mp4'.length);

	it('is made in the background the first time its page is viewed, then served whole and in ranges', async () => {
		const path = clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid);
		expect(await get('1', versionOf(path))).toMatchObject({ status: 404 });

		await view('1');
		await clips.idle();

		const response = await serve('1', versionOf(path));
		expect(response.status).toBe(200);
		expect(response.headers.get('content-type')).toBe('video/mp4');
		// A frame for each change of what's playing, Low Tide taking the short stretch before it's place, and no hold on the card.
		const list = await response.text();
		expect(list.match(/^file /gm)).toHaveLength(6);

		const part = await serve('1', versionOf(path), 'bytes=0-15');
		expect(part.status).toBe(206);
		expect(part.headers.get('content-type')).toBe('video/mp4');
		expect(await part.text()).toBe('ffconcat version');
		expect(warnings).toEqual([]);
	});

	it('is made once, and not while pauseOgClips is on', async () => {
		await view('1', { pauseOgClips: true });
		await clips.idle();
		expect(await clips.stored(clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid))).toBe(false);

		await view('1');
		await clips.idle();
		const stored = await clips.file(clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid));
		const made = await readFile(stored!.file, 'utf8');
		await view('1');
		await clips.idle();
		expect(await readFile(stored!.file, 'utf8')).toBe(made);
	});

	it('gets a new address when the mix report changes, and sends the old one on to it', async () => {
		const before = clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid);
		const report = { ...sampleReport, mix: { ...sampleReport.mix, title: 'Sunday Warm-up, again' } };

		await f.t.profiles.save(await f.t.viewer(DJ), {
			basics: (await profile()).record.basics,
			performer: (await profile()).record.performer,
			takesInquiries: true,
			avatar: 'keep',
			// The first mix's, by its place; the others keep theirs.
			tracklists: [{ bytes: new TextEncoder().encode(JSON.stringify(report)), mimeType: 'application/json' }],
			swap: (await profile()).cid
		});
		const after = clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid);

		expect(after).not.toBe(before);
		expect(await get('1', versionOf(before))).toMatchObject({ status: 302, location: after });
	});

	it("is left for the next view when the DJ's picture doesn't load, since its address keeps it for good", async () => {
		await f.t.profiles.save(await f.t.viewer(DJ), {
			basics: (await profile()).record.basics,
			performer: (await profile()).record.performer,
			avatar: { upload: { bytes: new Uint8Array([1, 2, 3]), mimeType: 'image/png' } },
			swap: (await profile()).cid
		});
		const failing = new Error('the PDS is down');
		const core = { ...f.t.core, fetchBlob: async () => Promise.reject(failing) };

		await view('1', {}, { core });
		await clips.idle();

		expect(await clips.stored(clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid))).toBe(false);
		expect(warnings).toContainEqual({
			message: 'could not make a clip',
			err: new Error("the performer's picture didn't load")
		});
	});

	it("isn't made for a DJ whose name the card's fonts can't draw, who has no card", async () => {
		await f.t.profiles.save(await f.t.viewer(DJ), {
			basics: { ...(await profile()).record.basics, name: 'נאון' },
			performer: (await profile()).record.performer,
			avatar: 'keep',
			swap: (await profile()).cid
		});

		await view('1');
		await clips.idle();

		expect(await clips.stored(clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid))).toBe(false);
		// Not even tried.
		expect(warnings).toEqual([]);
	});

	it("is a 404 for a mix that isn't there or has no tracklist, a DJ who isn't, and an account that isn't active", async () => {
		const version = versionOf(clipPaths.mix({ kind: 'dj', did: DJ }, 1, (await profile()).cid));
		await view('1');
		await clips.idle();

		for (const n of ['0', '3', '4']) expect(await get(n, version)).toMatchObject({ status: 404 });
		expect(await get('1', version, 'did:plc:nobody')).toMatchObject({ status: 404 });

		await f.managersAre('deactivated', 'active');
		expect(await get('1', version)).toMatchObject({ status: 404 });
		await f.managersAre('deleted', 'active');
		expect(await get('1', version)).toMatchObject({ status: 410 });
	});
});
