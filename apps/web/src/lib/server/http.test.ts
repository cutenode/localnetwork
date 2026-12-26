import { redirect } from '@sveltejs/kit';
import * as fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import type { StaffRole, Viewer } from '#lib/types.ts';
import { RecordValidationError } from './atproto/lexicons';
import { FieldError, ReauthError, UserError } from './core';
import {
	act,
	all,
	cacheBriefly,
	clientAddressSeen,
	clientIp,
	guardArea,
	isUnlisted,
	keptSearch,
	limit,
	optionalCurrency,
	requireAdmin,
	requireStaff,
	requireViewer,
	safeNext,
	stringValues,
	withQuery,
	wholeNumber
} from './http';

function form(entries: [string, string | File][]): FormData {
	const data = new FormData();

	for (const [key, value] of entries) data.append(key, value);

	return data;
}

describe('form helpers', () => {
	it('echoes text values, keeping the last of a repeated field and skipping files', () => {
		expect(
			stringValues(
				form([
					['title', 'Echo'],
					['slot', 'a'],
					['slot', 'b'],
					['file', new File(['x'], 'x.txt')]
				])
			)
		).toEqual({ title: 'Echo', slot: 'b' });
	});

	it('parses currency codes and whole numbers, or says what is wrong', () => {
		expect(optionalCurrency(form([['currency', ' eur ']]), 'currency')).toBe('EUR');
		expect(optionalCurrency(form([['currency', '']]), 'currency')).toBeUndefined();
		expect(() => optionalCurrency(form([['currency', 'EURO']]), 'currency')).toThrow(/three-letter currency/);
		expect(wholeNumber('', 'year', 1950, 2100)).toBeUndefined();
		expect(wholeNumber('2024', 'year', 1950, 2100)).toBe(2024);
		expect(() => wholeNumber('20.5', 'year', 1950, 2100)).toThrow(/year must be a whole number from 1950 to 2100/);
	});

	it('counts graphemes, not code units, against a limit', () => {
		expect(limit('Name', '👩‍🎤'.repeat(3), 3)).toBe('👩‍🎤'.repeat(3));
		expect(limit('Name', undefined, 3)).toBeUndefined();
		expect(() => limit('Name', 'abcd', 3)).toThrow('Name can be at most 3 characters');
	});
});

describe('act', () => {
	it('turns user and record errors into failures that echo the values', async () => {
		const values = { title: 'Echo' };
		const failed = await act(() => Promise.reject(new UserError('Nope', 409)), values);
		expect(failed).toMatchObject({ status: 409, data: { error: 'Nope', values, reauth: false } });
		const lapsed = await act(() => Promise.reject(new ReauthError('Sign in again to follow DJs')));
		expect(lapsed).toMatchObject({ status: 401, data: { error: 'Sign in again to follow DJs', reauth: true } });
		const invalid = await act(() => Promise.reject(new RecordValidationError('x', 'too long')), values);
		const refused = await act(() => Promise.reject(new FieldError('Pick a fee tier', 'feeTier', 2)), values);
		expect(refused).toMatchObject({
			status: 400,
			data: { error: 'Pick a fee tier', field: { name: 'feeTier', row: 2 } }
		});
		expect(invalid).toMatchObject({ status: 400, data: { error: expect.stringMatching(/record format/), values } });
		expect(await act(() => Promise.resolve({ ok: true }))).toEqual({ ok: true });
	});

	it('lets redirects and unexpected errors through', async () => {
		await expect(act(() => Promise.reject(new Error('boom')))).rejects.toThrow('boom');
		await expect(
			act(async () => {
				redirect(303, '/elsewhere');
			})
		).rejects.toMatchObject({ status: 303, location: '/elsewhere' });
	});
});

describe('safeNext', () => {
	it('only allows same-site paths', () => {
		expect(safeNext('/djs?q=a')).toBe('/djs?q=a');
		expect(safeNext('//evil.test')).toBe('/dashboard');
		expect(safeNext('/\\evil.test')).toBe('/dashboard');
		expect(safeNext('https://evil.test', '/')).toBe('/');
		expect(safeNext(null)).toBe('/dashboard');
	});

	it('falls back for a value that names a host no URL can have', () => {
		for (const next of ['//', '///', '//@', '//:', '//['])
			expect([safeNext(next), withQuery(next, { email: 'declined' }, '/')]).toEqual(['/dashboard', '/']);
	});

	it('refuses paths a browser would read as another site', () => {
		// Browsers drop tabs and newlines from a URL and read a backslash as a slash, so each of
		// these becomes `//evil.test`.
		for (const next of ['/\t/evil.test', '/\n/evil.test', '/\r\n/evil.test', '/\\\\evil.test', '/x\\..\\\\evil.test']) {
			expect(safeNext(next)).toBe('/dashboard');
		}

		expect(safeNext('/ /evil.test')).toBe('/dashboard');
		expect(safeNext('/%09/evil.test')).toBe('/%09/evil.test');
	});

	it('hands back the path as a browser would resolve it, so building on it stays on the site', () => {
		// Each resolves to the path `//evil.test`, which a redirect built from the parsed URL would send off the site.
		for (const next of ['/.//evil.test', '/x/..//evil.test', '/%2e//evil.test']) {
			expect(safeNext(next)).toBe('/dashboard');
			expect(withQuery(next, { email: 'declined' })).toBe('/dashboard');
		}

		expect(safeNext('/x/../inbox?a=1#top')).toBe('/inbox?a=1#top');
		expect(safeNext('/%2F%2Fevil.test')).toBe('/%2F%2Fevil.test');
		expect(withQuery('/dashboard/account/notifications?tab=1', { email: 'declined' })).toBe(
			'/dashboard/account/notifications?tab=1&email=declined'
		);
	});
});

describe('keptSearch', () => {
	it('leaves a key with no value bare after SvelteKit takes its own params out', () => {
		// A client navigation's data request, as SvelteKit hands it to a load.
		const url = new URL('http://same.site/dj/k?edit&x-sveltekit-invalidated=01');

		url.searchParams.delete('x-sveltekit-invalidated');

		expect([url.search, keptSearch(url)]).toEqual(['?edit=', '?edit']);
		expect(keptSearch(new URL('http://same.site/@dj.test/press-kits/k?tab=press%20kits&edit'))).toBe(
			'?tab=press%20kits&edit'
		);
		expect(keptSearch(new URL('http://same.site/@dj.test/press-kits/k'))).toBe('');
	});

	it('keeps every param as sent', async () => {
		await fc.assert(
			fc.property(
				fc.array(fc.tuple(fc.string({ maxLength: 8 }), fc.string({ maxLength: 8 })), { maxLength: 5 }),
				(params) => {
					const url = new URL(`http://same.site/x?${new URLSearchParams(params)}`);

					expect([...new URL(`http://same.site/x${keptSearch(url)}`).searchParams]).toEqual([...url.searchParams]);
				}
			),
			{ numRuns: 50 }
		);
	});
});

describe('safeNext on any value', () => {
	// Pieces of redirect tricks: slashes and characters that pass for them, dots, schemes, hosts, and what browsers strip or rewrite.
	const piece = fc.constantFrom(
		'/',
		'//',
		'./',
		'../',
		'%2e/',
		'\\',
		'/\\',
		'.',
		'..',
		'%2e',
		'%2F',
		'%5C',
		'%09',
		'\t',
		'\n',
		'\r',
		' ',
		'\u0000',
		'\u00a0',
		'@',
		':',
		'?',
		'#',
		'evil.test',
		'javascript:',
		'https:',
		'HTTP:',
		'\uff0f',
		'\u2215',
		'\u3002',
		'é'
	);

	// Mostly starting with a slash, since anything else goes straight to the fallback, and sometimes with dot segments
	// that resolve to a path starting `//`, which on its own names another host.
	const next = fc
		.tuple(
			fc.constantFrom('/', '//', '', '/.//', '/a/..//', '/%2e//'),
			fc.oneof(
				fc.string(),
				fc.string({ unit: 'grapheme' }),
				fc.array(fc.oneof(piece, fc.string({ maxLength: 3 })), { maxLength: 8 }).map((pieces) => pieces.join(''))
			)
		)
		.map(([start, rest]) => start + rest);

	const SITE = 'https://localnetwork.example';

	/** A path that stays on the site wherever a page or a redirect resolves it. */
	const staysOnSite = (path: string) =>
		/^\/(?!\/)/.test(path) &&
		!/[\s\\\p{Cc}]/u.test(path) &&
		[SITE, `${SITE}/dashboard/inbox/`].every((base) => {
			const url = new URL(path, base);

			return url.origin === SITE && !url.pathname.startsWith('//');
		});

	it('only hands back a path on the site', async () => {
		await fc.assert(
			fc.property(next, (value) => {
				expect(safeNext(value)).toSatisfy(staysOnSite);
				expect(withQuery(value, { email: 'declined' })).toSatisfy(staysOnSite);
			})
		);
	});
});

describe('guards', () => {
	const viewer = (...roles: StaffRole[]): Viewer => ({
		did: 'did:plc:a',
		handle: null,
		roles,
		isAdmin: roles.includes('admin'),
		isStaff: roles.length > 0,
		spacesCapable: true
	});

	const thrown = (run: () => void) => {
		try {
			run();
		} catch (cause) {
			return cause;
		}
	};

	const url = new URL('https://x.test/admin?tab=1');

	it('sends signed-out people to sign in and refuses the wrong role', () => {
		expect(thrown(() => requireViewer({ viewer: null }, url))).toMatchObject({
			status: 303,
			location: '/login?next=%2Fadmin%3Ftab%3D1'
		});
		expect(thrown(() => requireStaff({ viewer: viewer() }, url))).toMatchObject({ status: 403 });
		expect(thrown(() => requireAdmin({ viewer: viewer('moderator') }, url))).toMatchObject({ status: 403 });
		expect(requireStaff({ viewer: viewer('moderator') }, url).did).toBe('did:plc:a');
		expect(requireAdmin({ viewer: viewer('admin') }, url).isAdmin).toBe(true);
	});

	it('guards the dashboard and the staff console by the route matched, and nothing else', () => {
		const guard = (who: Viewer | null, path: string, route: string | null) =>
			thrown(() => guardArea({ viewer: who }, new URL(path, 'https://x.test'), route));

		expect(guard(null, '/dashboard/bookings?x=1', '/dashboard/bookings')).toMatchObject({
			status: 303,
			location: '/login?next=%2Fdashboard%2Fbookings%3Fx%3D1'
		});
		expect(guard(null, '/dashboard', '/dashboard')).toMatchObject({ status: 303 });
		expect(guard(viewer(), '/dashboard/planner', '/dashboard/planner')).toBeUndefined();
		expect(guard(null, '/admin/requests', '/admin/requests')).toMatchObject({
			status: 303,
			location: '/login?next=%2Fadmin%2Frequests'
		});
		expect(guard(viewer(), '/admin', '/admin')).toMatchObject({ status: 403 });
		expect(guard(viewer(), '/admin/audit/export', '/admin/audit/export')).toMatchObject({ status: 403 });
		expect(guard(viewer('moderator'), '/admin/requests', '/admin/requests')).toBeUndefined();
		// SvelteKit matches routes on the decoded path, so an encoded one still reaches the area, and the
		// sign-in link keeps the path as it came.
		expect(guard(viewer(), '/%61dmin/requests', '/admin/requests')).toMatchObject({ status: 403 });
		expect(guard(null, '/%64ashboard/bookings', '/dashboard/bookings')).toMatchObject({
			status: 303,
			location: '/login?next=%2F%2564ashboard%2Fbookings'
		});
		// Only whole route segments count, and public pages and unmatched paths stay open.
		expect(guard(null, '/dashboards', null)).toBeUndefined();
		expect(guard(viewer(), '/party/3kparty/night-shift', '/party/[key]/[...rest]')).toBeUndefined();
		expect(guard(viewer(), '/administer', null)).toBeUndefined();
	});

	it('keeps signed-in areas and one-off pages out of search, by whole route segments', () => {
		expect(isUnlisted('/dashboard/bookings/[skey]')).toBe(true);
		expect(isUnlisted('/admin')).toBe(true);
		expect(isUnlisted('/login')).toBe(true);
		expect(isUnlisted('/notifications/unsubscribe')).toBe(true);
		expect(isUnlisted('/mixes/preview')).toBe(true);
		expect(isUnlisted('/party/[key]/[...rest]')).toBe(false);
		expect(isUnlisted('/@[handle]')).toBe(false);
		expect(isUnlisted('/reports')).toBe(false);
		expect(isUnlisted(null)).toBe(false);
	});

	it('reads repeated fields and the client address', () => {
		expect(
			all(
				form([
					['g', ' a '],
					['g', ''],
					['g', 'b'],
					['g', 'c']
				]),
				'g',
				2
			)
		).toEqual(['a', 'b']);
		expect(clientIp({ getClientAddress: () => '10.0.0.1' })).toBe('10.0.0.1');
		expect(
			clientIp({
				getClientAddress: () => {
					throw new Error('no address');
				}
			})
		).toBe('unknown');
	});
});

describe('clientIp', () => {
	const ip = (address: string) => clientIp({ getClientAddress: () => address });

	it('keys an IPv6 caller by its /64, so one network gets one bucket', () => {
		expect(ip('2001:db8:1:2:aaaa:bbbb:cccc:dddd')).toBe('2001:db8:1:2::/64');
		expect(ip('2001:db8:1:2::1')).toBe(ip('2001:db8:1:2:ffff:ffff:ffff:ffff'));
		expect(ip('2001:db8:1:3::1')).not.toBe(ip('2001:db8:1:2::1'));
		expect(ip('fe80::1%eth0')).toBe('fe80::/64');
	});

	it('keys an IPv4 caller by its address, written one way', () => {
		expect(ip('203.0.113.7')).toBe('203.0.113.7');
		expect(ip('::ffff:203.0.113.7')).toBe('203.0.113.7');
		expect(ip('203.0.113.7')).not.toBe(ip('203.0.113.8'));
	});

	it.each(['1.2.3.4:80', '[2001:db8::1]', '1.2.3.4, 5.6.7.8', '1.2.3.999', '', 'not-an-address'])(
		'keys %j, which is no address, as unknown, so every such caller shares one bucket',
		(value) => {
			expect(ip(value)).toBe('unknown');
		}
	);
});

describe('clientAddressSeen', () => {
	const seen = (headers: Record<string, string>, address: () => string) =>
		clientAddressSeen({ request: new Request('https://localnetwork.test/', { headers }), getClientAddress: address });

	it('names each header that agrees with the key and counts the X-Forwarded-For entries, without any address', () => {
		const fields = seen(
			{
				'x-forwarded-for': '198.51.100.1, 203.0.113.7',
				'x-real-ip': '198.51.100.1',
				'cf-connecting-ip': '198.51.100.1'
			},
			() => '198.51.100.1'
		);

		expect(fields).toEqual({
			keyedBy: 'ipv4',
			sameAs: ['x-real-ip', 'cf-connecting-ip', 'x-forwarded-for first'],
			forwardedHops: 2
		});
		expect(JSON.stringify(fields)).not.toMatch(/198\.51|203\.0/);
	});

	it("shows a key that names a proxy rather than the visitor: Cloudflare's header disagrees", () => {
		expect(
			seen(
				{
					'x-forwarded-for': '198.51.100.1, 162.158.0.1',
					'x-real-ip': '162.158.0.1',
					'cf-connecting-ip': '198.51.100.1'
				},
				() => '162.158.0.1'
			)
		).toEqual({ keyedBy: 'ipv4', sameAs: ['x-real-ip', 'x-forwarded-for last'], forwardedHops: 2 });
	});

	it('compares IPv6 addresses by their /64', () => {
		expect(seen({ 'x-real-ip': '2001:db8::2' }, () => '2001:db8::1')).toEqual({
			keyedBy: 'ipv6 /64',
			sameAs: ['x-real-ip'],
			forwardedHops: 0
		});
	});

	it('says when the proxy sent none of the headers and nothing could be keyed', () => {
		expect(
			seen({}, () => {
				throw new Error('Address header was specified but is absent from request');
			})
		).toEqual({ keyedBy: 'nothing', sameAs: [], forwardedHops: 0 });
	});

	it.each(['1.2.3.4:80', '[2001:db8::1]', '1.2.3.4, 5.6.7.8', '1.2.3.999', ''])(
		'says the key was unparsed when the header held %j, and no header agrees with it',
		(value) => {
			expect(seen({ 'x-real-ip': value, 'x-forwarded-for': 'junk, 1.2.3.999' }, () => value)).toEqual({
				keyedBy: 'unparsed',
				sameAs: [],
				forwardedHops: 2
			});
		}
	);
});

describe('cacheBriefly', () => {
	it('lets anyone cache a page for a minute, but only the browser when the request has a session', () => {
		const headers = (viewer: Viewer | null, sessionToken?: string, can?: string[]) => {
			let set: Record<string, string> = {};
			cacheBriefly({ locals: { viewer, sessionToken }, setHeaders: (value) => (set = value) }, 60, can);

			return set;
		};

		const signedIn: Viewer = {
			did: 'did:plc:pat',
			handle: 'pat.test',
			roles: [],
			isAdmin: false,
			isStaff: false,
			spacesCapable: true
		};

		expect(headers(null)).toEqual({ 'cache-control': 'public, max-age=60', vary: 'Cookie' });
		expect(headers(signedIn, 'token')).toEqual({ 'cache-control': 'private, max-age=60', vary: 'Cookie' });
		// A session that ended: no viewer, but the cookie is there (to be cleared, or to ask to sign in again).
		expect(headers(null, 'ended')).toEqual({ 'cache-control': 'private, max-age=60', vary: 'Cookie' });
		// Someone who can change the page sees it fresh after every save.
		expect(headers(signedIn, 'token', ['page.edit'])).toEqual({ 'cache-control': 'no-store', vary: 'Cookie' });
		expect(headers(signedIn, 'token', [])).toEqual({ 'cache-control': 'private, max-age=60', vary: 'Cookie' });
	});
});
