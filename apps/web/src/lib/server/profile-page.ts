import { isValidDid, isValidHandle } from '@atproto/syntax';
import { error, isRedirect, redirect } from '@sveltejs/kit';
import { accountLabel, profileHref, stageName } from '#lib/format.ts';
import type { AccountView, Viewer } from '#lib/types.ts';
import { hideUnlessActive } from './active-accounts';
import type { IdentityResolver } from './atproto/identity';
import { performerExtras } from './performer-extras';
import { takesInquiries } from './services/booking-performers';

const NOT_FOUND = 'No account goes by that name';

/**
 * The account a profile URL names (`/@<handle>` or `/@<did>`), redirecting to its canonical one: a DID with a
 * verified handle goes to the handle, and a handle goes to the one its DID document names, which also lowercases it.
 * A handle counts only when its DID document names it back (see IdentityResolver.resolve), so anything else is a 404.
 * `rest` is what the URL has after the account (a path under it, then the query), which the redirect keeps.
 */
async function canonicalAccount(
	identity: Pick<IdentityResolver, 'resolve' | 'resolveHandle'>,
	param: string,
	rest: string,
	miss: () => never
): Promise<AccountView> {
	if (param.startsWith('did:')) {
		const resolved = isValidDid(param) ? await identity.resolve(param).catch(() => null) : null;

		if (!resolved) miss();

		if (resolved.handle) redirect(302, `${profileHref(resolved)}${rest}`);

		return { did: param, handle: null };
	}

	const handle = param.toLowerCase();
	const did = isValidHandle(handle) ? await identity.resolveHandle(handle) : null;
	const resolved = did ? await identity.resolve(did).catch(() => null) : null;

	if (!resolved?.handle) miss();

	if (resolved.handle !== param) redirect(302, `${profileHref(resolved)}${rest}`);

	return { did: resolved.did, handle: resolved.handle };
}

/**
 * The account a page under `/@<handle>` is about, redirecting to its canonical address (see canonicalAccount). Each
 * address that names no account counts against `ip`, since resolving it may have meant asking a host the visitor
 * chose; past the limit, the page answers 429 without resolving anything. An account that isn't active answers 404,
 * and a deleted one 410, each saying so without saying why (ADR 0020).
 */
export async function pageAccount(locals: App.Locals, param: string, rest: string, ip: string): Promise<AccountView> {
	const misses = locals.app.limits.profileMisses;

	// Charged before resolving and given back when the address names an account, so requests made together can't all
	// get through before any is charged.
	if (!misses.take(ip)) error(429, 'Too many lookups. Try again in a few minutes.');
	let account: AccountView;

	try {
		account = await canonicalAccount(locals.app.identity, param, rest, () => error(404, NOT_FOUND));
	} catch (cause) {
		if (isRedirect(cause)) misses.refund(ip);
		throw cause;
	}

	misses.refund(ip);
	const who = account.handle ? `@${account.handle}` : 'This account';

	await hideInactiveAccount(locals.app, account.did, who, locals.viewer);

	return account;
}

/**
 * Hides a page about `did`'s account, its profile or one of its sets, once it isn't active (ADR 0020), telling staff
 * (`viewer`) why.
 */
export const hideInactiveAccount = (
	app: App.Locals['app'],
	did: string,
	who = 'This account',
	viewer: Viewer | null = null
) =>
	hideUnlessActive(
		app,
		[did],
		{
			deleted: { title: `${who} was deleted`, message: 'Their profile and sets are gone.' },
			inactive: { title: `${who} isn't active`, message: 'Their profile and sets come back when the account does.' }
		},
		viewer
	);

/**
 * A person's profile, the name their pages go by (the profile's stageName, else their Bluesky display name when the directory
 * keeps it, else their handle), and their pronouns: their Bluesky profile's, else the ones profiles kept before
 * pronouns came from there. Never asks their PDS.
 */
export async function personName(app: App.Locals['app'], account: AccountView) {
	const [profile, bluesky] = await Promise.all([app.profiles.get(account.did), app.profiles.bluesky(account.did)]);

	return {
		profile,
		name: profile ? stageName(profile.record) : (bluesky.name ?? accountLabel(account)),
		pronouns: bluesky.pronouns ?? profile?.record.basics.pronouns ?? null
	};
}

/**
 * What a person's public profile page loads: their profile, whether they take booking inquiries (a DJ Find DJs lists),
 * the DJ stats and sets they publish (streamed, unless they're fresh in the cache), and a DJ's press kits and next
 * shows (performerExtras), streamed too. A link that opens one of the page's tabs (`?tab=`) gets them with the page
 * instead, so the tab it names works without scripts. Every account has a profile page, named as personName says even
 * without a profile record.
 */
export async function loadProfilePage(locals: App.Locals, param: string, search: string, ip: string) {
	const { app } = locals;
	const account = await pageAccount(locals, param, search, ip);

	const [{ profile, name, pronouns }, listing] = await Promise.all([
		personName(app, account),
		app.djListings.get(account.did)
	]);

	const linked = (profile?.record.performer?.mixes ?? []).flatMap((mix) => mix.set ?? []);
	const opensTab = new URLSearchParams(search).has('tab');
	const dj = app.dj.fresh([account]) ?? app.dj.activity([account]);

	// Only a DJ has press kits and shows.
	const { pressKits, shows } = profile?.record.performer
		? performerExtras(locals, app.teams.forDj(account.did))
		: { pressKits: Promise.resolve([]), shows: Promise.resolve([]) };

	return {
		profile,
		name,
		pronouns,
		account,
		bookable: takesInquiries(listing, profile),
		dj: opensTab ? await dj : dj,
		sets: linked.length ? app.sets.linked(linked) : undefined,
		pressKits: opensTab ? await pressKits : pressKits,
		shows: opensTab ? await shows : shows
	};
}
