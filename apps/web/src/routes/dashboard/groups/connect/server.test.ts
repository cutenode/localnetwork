import { expect, it } from 'vitest';
import { ForbiddenError } from '#lib/server/core.ts';
import type { Viewer } from '#lib/types.ts';
import { routeEvent } from '#lib/testing/route-event.ts';
import { POST } from './+server.ts';

const ADA = 'did:plc:ada';

const GROUP = 'did:plc:actgroup';

const HELD = 'did:plc:heldgroup';

const viewer: Viewer = { did: ADA, handle: null, roles: [], isAdmin: false, isStaff: false, spacesCapable: true };

/** A group host that starts a sign-in for the one group it knows. */
class FakeOAuth {
	readonly started: { group: string; state: unknown }[] = [];

	async authorizeGroup(group: string, state: string): Promise<URL> {
		this.started.push({ group, state: JSON.parse(state) });

		return new URL('https://groups.test/oauth/authorize?request_uri=urn:request:1');
	}
}

/** Posts `form` as `who`, with groups on unless `flagged` is false. */
const post = (
	form: Record<string, string>,
	{ who = viewer, flagged = true }: { who?: Viewer | null; flagged?: boolean } = {}
) => {
	const oauth = new FakeOAuth();

	const app = {
		oauth,
		// Another group's session is held, and Ada doesn't manage its people.
		groups: {
			assertMayConnect: async (_actor: Viewer, group: string) => {
				if (group === HELD) throw new ForbiddenError();
			}
		},
		identity: {
			resolveIdentifier: async (identifier: string) => {
				if (identifier === 'act.groups.test' || identifier === GROUP) return GROUP;

				if (identifier === HELD) return HELD;
				throw new Error(`no such handle ${identifier}`);
			}
		}
	};

	const event = routeEvent({
		app,
		viewer: who,
		url: '/dashboard/groups/connect',
		form,
		flags: { atmosphereGroups: flagged }
	});

	return { done: event.call(POST), oauth };
};

it("sends a member to the group's host, with who they are and where to come back in the state", async () => {
	const { done, oauth } = post({ group: 'act.groups.test', kind: 'performer', next: '/dashboard/shows' });

	await expect(done).rejects.toMatchObject({
		status: 303,
		location: 'https://groups.test/oauth/authorize?request_uri=urn:request:1'
	});
	expect(oauth.started).toEqual([
		{ group: GROUP, state: { next: '/dashboard/shows', group: { did: GROUP, kind: 'performer', by: ADA } } }
	]);
});

it('sends them back saying why when the group is missing, of no kind, not found, or held by someone they may not replace', async () => {
	for (const [form, why] of [
		[{ kind: 'performer' }, 'invalid'],
		[{ group: GROUP, kind: 'band' }, 'invalid'],
		[{ group: 'nobody.test', kind: 'party' }, 'unreachable'],
		[{ group: HELD, kind: 'party' }, 'forbidden']
	] as const) {
		const { done, oauth } = post({ ...form, next: '/dashboard' });

		await expect(done).rejects.toMatchObject({ status: 303, location: `/dashboard?group=${why}` });
		expect(oauth.started).toEqual([]);
	}
});

it('is not there while groups are off, and asks anyone signed out to sign in', async () => {
	await expect(post({ group: GROUP, kind: 'performer' }, { flagged: false }).done).rejects.toMatchObject({
		status: 404
	});
	await expect(post({ group: GROUP, kind: 'performer' }, { who: null }).done).rejects.toMatchObject({
		status: 303,
		location: '/login?next=%2Fdashboard%2Fgroups%2Fconnect'
	});
});
