import { IncludeScope } from '@atproto/oauth-scopes';
import { describe, expect, it, vi } from 'vitest';
import hostList from '#lib/hosts.json' with { type: 'json' };
import { PERMISSIONS } from '#lib/nsid.ts';
import { CAN } from '#lib/sign-in.ts';
import { permissionSetFor } from './atproto/lexicons';
import { SCOPES } from './atproto/oauth';
import { silentLogger } from './logger';
import { accountHosts, signInPurpose } from './sign-in';

const NEON = 'at://did:plc:neon/computer.localnetwork.profile/self';

const HIDDEN = 'at://did:plc:root/computer.localnetwork.listing/3khidden';

const names = new Map([[NEON, 'Neon Tide']]);

const deps = { performerName: async (uri: string) => names.get(uri) ?? null, log: silentLogger };

describe('signInPurpose', () => {
	it.each([
		[`/dashboard/bookings/new?performer=${encodeURIComponent(NEON)}`, 'book Neon Tide'],
		['/shows?view=following', 'see shows from DJs you follow'],
		['/@mara.test#follow', 'follow @mara.test'],
		['/@mara.test', null],
		['/@did:plc:mara#follow', null],
		['/@mara.test/sets/3k#follow', null],
		[`/dashboard/bookings/new?performer=${encodeURIComponent(HIDDEN)}`, null],
		['/dashboard/bookings/new', null],
		['/shows', null],
		['/dashboard', null]
	])('says %s is to %s', async (next, purpose) => {
		expect(await signInPurpose(next, deps)).toBe(purpose);
	});

	it("says nothing when the performer can't be named", async () => {
		const performerName = vi.fn<(uri: string) => Promise<string | null>>(async () => {
			throw new Error('offline');
		});

		expect(
			await signInPurpose(`/dashboard/bookings/new?performer=${encodeURIComponent(NEON)}`, {
				performerName,
				log: silentLogger
			})
		).toBeNull();
	});
});

describe('accountHosts', () => {
	it('offers hosts.json, and a dev network its own PDS first', () => {
		expect(
			accountHosts({ dev: false, root: { identifier: 'r', password: 'p', service: 'http://127.0.0.1:2583' } })
		).toEqual(hostList.hosts);
		expect(
			accountHosts({ dev: true, root: { identifier: 'r', password: 'p', service: 'https://pds.example' } })
		).toEqual(hostList.hosts);
		expect(accountHosts({ dev: true, root: { identifier: 'r', password: 'p' } })).toEqual(hostList.hosts);

		const [local, ...rest] = accountHosts({
			dev: true,
			root: { identifier: 'r', password: 'p', service: 'http://127.0.0.1:2583' }
		});

		expect(local).toMatchObject({ name: 'This dev network', service: 'http://127.0.0.1:2583' });
		expect(rest).toEqual(hostList.hosts);
	});

	// tools/schemas/schemas.test.ts holds this to hosts.schema.json; this keeps a bad edit from reaching the sign-up list.
	it('lists each host once, at an https origin', () => {
		const services = hostList.hosts.map((host) => host.service);

		expect(new Set(services).size).toBe(services.length);
		expect(
			services.filter((service) => new URL(service).origin !== service || !service.startsWith('https://'))
		).toEqual([]);
	});
});

describe('CAN', () => {
	/**
	 * What a person may be asked for. A group's shared session is approved by Local Network's own bot, never on anyone's
	 * consent screen.
	 */
	const resources = () => {
		const scopes = [
			...Object.entries(SCOPES).flatMap(([name, scope]) => (name === 'group' ? [] : scope.split(' '))),
			...new IncludeScope(PERMISSIONS).toScopes(permissionSetFor('did:plc:root'))
		];

		return scopes.flatMap((scope) =>
			scope === 'atproto' || scope.startsWith('include:')
				? []
				: [scope.match(/^(?:repo|space):([^?]+)/)?.[1] ?? scope.split('?')[0]]
		);
	};

	it('explains every collection, space and upload the app may ask for', () => {
		const covered = new Set(CAN.flatMap((line) => line.covers));

		expect(resources().length).toBeGreaterThan(5);
		expect(resources().filter((resource) => !covered.has(resource))).toEqual([]);
	});

	it('promises nothing the app never asks for', () => {
		const asked = new Set(resources());

		expect(CAN.flatMap((line) => line.covers).filter((resource) => !asked.has(resource))).toEqual([]);
	});
});
