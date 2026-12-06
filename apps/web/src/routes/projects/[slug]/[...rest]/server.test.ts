import { afterEach, beforeEach, expect, it } from 'vitest';
import { COLLECTION } from '#lib/nsid.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import { createTestServices, ROOT } from '#lib/server/testing/core.ts';
import { callRoute } from '#lib/testing/route-event.ts';
import { GET } from './+server.ts';

const DJ = 'did:plc:dj';

let t: Awaited<ReturnType<typeof createTestServices>>;

beforeEach(async () => {
	t = await createTestServices({ capable: [DJ] });
	await t.accounts.recordLogin({
		did: DJ,
		handle: 'neon.test',
		pdsUrl: null,
		grantedScope: 'atproto',
		spacesCapable: true,
		publicWrites: true
	});
});

afterEach(async () => {
	await t.audit.idle();
	await t.db.destroy();
});

/** The root's public record that the project at `/projects/<slug>` became `performer`, as the move script writes it. */
const moved = (slug: string, performer: string, by = ROOT) =>
	t.net.client(by).putRecord({
		collection: COLLECTION.performerFormerly,
		rkey: slug,
		record: {
			$type: COLLECTION.performerFormerly,
			project: `at://${ROOT}/computer.localnetwork.project/3kold`,
			performer,
			createdAt: '2026-11-22T00:00:00.000Z'
		}
	});

/** What visiting `path` does: where it redirects, or the error it answers with. */
const visit = async (path: string) => {
	const url = new URL(path, 'https://localnetwork.test');
	const [, , slug, ...rest] = url.pathname.split('/');

	return callRoute(GET, { app: { ...t, rootDid: ROOT }, url: path, params: { slug, rest: rest.join('/') } }).catch(
		(thrown: { status: number; location?: string }) => ({ status: thrown.status, location: thrown.location })
	);
};

it("sends an old project page, and any page under it, to the DJ's profile, and a press kit to theirs, keeping the query", async () => {
	await moved('neon-tide', performerUri(ROOT, { kind: 'dj', did: DJ }));

	expect(await visit('/projects/neon-tide')).toEqual({ status: 308, location: '/@neon.test' });
	expect(await visit('/projects/neon-tide/mixes/1?ref=mail')).toEqual({
		status: 308,
		location: '/@neon.test?ref=mail'
	});
	// The move keeps each press kit's key, so an old link to one reaches it.
	expect(await visit('/projects/neon-tide/press-kits/3kkit?ref=mail')).toEqual({
		status: 308,
		location: '/@neon.test/press-kits/3kkit?ref=mail'
	});
	expect(await visit('/projects/neon-tide/press-kits/not%20a%20key')).toEqual({ status: 308, location: '/@neon.test' });
	expect(await visit('/projects/neon-tide/press-kits/3kkit/edit')).toEqual({ status: 308, location: '/@neon.test' });
});

it('answers 404 for a record written before HappyView had its script, which is never read again, so the move runs after', async () => {
	const dj = performerUri(ROOT, { kind: 'dj', did: DJ });
	t.happyView.undeployed.add(COLLECTION.performerFormerly);
	await moved('neon-tide', dj);
	t.happyView.undeployed.clear();

	expect(await visit('/projects/neon-tide')).toEqual({ status: 404, location: undefined });

	await moved('neon-crew', dj);
	expect(await visit('/projects/neon-crew')).toEqual({ status: 308, location: '/@neon.test' });
});

it('answers 404 for an address nothing moved from, a record anyone but the root wrote, or one naming no performer', async () => {
	await moved('copycat', performerUri(ROOT, { kind: 'dj', did: DJ }), DJ);
	await moved('nobody', `at://${ROOT}/${COLLECTION.show}/3kshow`);

	for (const path of ['/projects/never-was', '/projects/copycat', '/projects/nobody', '/projects/not%20a%20key'])
		expect(await visit(path), path).toEqual({ status: 404, location: undefined });
});
