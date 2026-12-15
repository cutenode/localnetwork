import type { EditRole, EditSubject } from '#lib/components/edit/types.ts';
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
	/** Where a DJ stands with Find DJs, which the edit bar's menu shows; null for a profile without the DJ section. */
	findDjs: Awaited<ReturnType<typeof findDjs>> | null;
	editor: Awaited<ReturnType<typeof editorFields>> | null;
};

/**
 * What a profile page's load adds for the person it's about, who edits it in place: edit mode's context, whether it
 * opened at `?edit` (openEditor), and the fields' values while it did. Profiles live in the person's own repo and are
 * written with their sign-in, so nobody else gets an editor, staff included.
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

	const [editing, signIn, listing] = await Promise.all([
		openEditor(locals, url, context, profile?.record.basics.name ?? ''),
		app.accounts.get(viewer.did),
		profile?.record.performer ? findDjs(app, viewer) : null
	]);

	return {
		...context,
		editing,
		version: profile?.cid ?? '',
		signedOut: !grantsProfile(signIn?.grantedScope, viewer.did, app.rootDid),
		findDjs: listing,
		editor: editing ? await editorFields(app, viewer, profile, signIn?.grantedScope) : null
	};
}

/** Whether staff list `viewer` in Find DJs, or are looking at their request to be. */
async function findDjs(app: App.Locals['app'], viewer: Viewer) {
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
	// Someone without a profile starts from their Bluesky one.
	const values = profile ? profileFormValues(profile.record) : { name: bluesky?.name, bio: bluesky?.bio };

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
