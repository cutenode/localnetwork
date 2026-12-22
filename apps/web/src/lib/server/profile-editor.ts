import type { EditRole, EditSubject } from '#lib/components/edit/types.ts';
import type { FindDjsStanding } from '#lib/find-djs.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { AccountView, ProfileView, Viewer } from '#lib/types.ts';
import { grantsAll, grantsProfile, SCOPES } from './atproto/oauth';
import { openEditor } from './edit-mode';
import { profileFormValues, sectionsOf } from './forms/profile';
import { performerUri } from './performer-uri';

/** What a profile page's data has for its owner: edit mode's context, and while editing, what its fields start from. */
export type ProfileEditMode = {
	subject: EditSubject;
	can: ['page.edit'];
	role: EditRole;
	editing: boolean;
	/** The version (CID) the form opens on, empty before their first profile. */
	version: string;
	/** Their sign-in can't write their profile, which the bar says before they start rather than on Save. */
	signedOut: boolean;
	/** Their account's server didn't grant profile writes at their last sign-in, so signing in again wouldn't help. */
	unsupported: boolean;
	/** The profile has the DJ section, which Find DJs lists, so the edit bar's menu says where they stand there. */
	listable: boolean;
	/**
	 * That standing, loaded with the page only while a DJ edits it, where it also shows without scripts. Otherwise null,
	 * and the menu asks `/api/find-djs` once it opens, so nobody else's view of the page reads it.
	 */
	findDjs: FindDjsStanding | null;
	editor: Awaited<ReturnType<typeof editorFields>> | null;
};

/**
 * What a profile page's load adds for the person it's about, who edits it in place: edit mode's context, whether it
 * opened at `?edit` (openEditor), and the fields' values and a DJ's Find DJs standing while it did. Profiles live in
 * the person's own repo and are written with their sign-in, so nobody else gets an editor, staff included.
 */
export async function profileEditMode(
	locals: App.Locals,
	url: URL,
	account: AccountView,
	profile: ProfileView | null
): Promise<Partial<ProfileEditMode>> {
	const { app, viewer } = locals;

	if (viewer?.did !== account.did) return {};

	const context: Pick<ProfileEditMode, 'subject' | 'can' | 'role'> = {
		subject: { kind: 'profile', uri: profile?.uri ?? `at://${viewer.did}/${COLLECTION.profile}/self` },
		can: ['page.edit'],
		role: 'owner'
	};

	const [editing, signIn] = await Promise.all([
		openEditor(locals, url, context, profile?.record.basics.name ?? ''),
		app.accounts.get(viewer.did)
	]);

	const listable = profile?.record.performer !== undefined;

	const [standing, editor] = editing
		? await Promise.all([
				listable ? findDjs(app, viewer) : null,
				editorFields(app, viewer, profile, signIn?.grantedScope)
			])
		: [null, null];

	return {
		...context,
		editing,
		version: profile?.cid ?? '',
		...profileWrites(signIn, viewer.did, app.rootDid),
		listable,
		findDjs: standing,
		editor
	};
}

/**
 * Whether `did`'s last sign-in can write their profile. One that can't is `signedOut`, so the bar offers to sign in
 * again, unless that sign-in already asked for the public writes and their server refused them (as writeOwn reads it),
 * where signing in again would only come back to the same grant.
 */
export function profileWrites(
	account: { grantedScope: string | null; publicWrites: number | null } | undefined,
	did: string,
	rootDid: string
): Pick<ProfileEditMode, 'signedOut' | 'unsupported'> {
	if (grantsProfile(account?.grantedScope, did, rootDid)) return { signedOut: false, unsupported: false };

	return account?.publicWrites === 0
		? { signedOut: false, unsupported: true }
		: { signedOut: true, unsupported: false };
}

/** Whether staff list `viewer` in Find DJs, or are looking at their request to be. */
export async function findDjs(app: App.Locals['app'], viewer: Viewer): Promise<FindDjsStanding> {
	const [listing, [request]] = await Promise.all([
		app.djListings.get(viewer.did),
		app.requests.list({
			kind: 'list',
			requester: viewer.did,
			subject: performerUri(app.core.rootDid, { kind: 'dj', did: viewer.did }),
			status: 'open',
			limit: 1
		})
	]);

	return {
		listedAt: listing?.createdAt ?? null,
		request: request ? { repoDid: request.repoDid, rkey: request.rkey, status: request.status } : null
	};
}

/** What the profile's fields start from, beside the page's own data: the dashboard profile form's load, moved here. */
async function editorFields(
	app: App.Locals['app'],
	viewer: Viewer,
	profile: ProfileView | null,
	grantedScope: string | null | undefined
) {
	const bluesky = await app.profiles.blueskyPrefill(viewer.did);
	// What their profile page shows (see personName).
	const pronouns = bluesky?.pronouns ?? profile?.record.basics.pronouns ?? '';
	// The form changes the pronouns on their Bluesky profile once they allow it, and can't make them one.
	const allowed = grantsAll(grantedScope, SCOPES.bskyProfile, viewer.did, app.rootDid);
	const pronounsEdit = bluesky ? (allowed ? 'field' : 'allow') : null;
	// The place picker says distance search works once their city has a point, which is where distances come from.
	const point = await app.points.pointOf(profile?.record.basics.location);

	// Someone without a profile starts from their Bluesky one.
	const values = profile
		? { ...profileFormValues(profile.record), ...point }
		: { name: bluesky?.name, bio: bluesky?.bio };

	return {
		values: pronounsEdit === 'field' ? { ...values, pronouns } : values,
		pronouns,
		pronounsEdit,
		sectionsOn: sectionsOf(profile?.record),
		geocoder: app.geocoder.enabled,
		// Streamed, so the page shows while HappyView reads their sets.
		sets: app.sets.published([viewer.did])
	};
}
