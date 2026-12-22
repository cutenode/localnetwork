import { error } from '@sveltejs/kit';
import type { EditRole, EditSubject, FieldValues } from '#lib/components/edit/types.ts';
import { setPickerValue } from '#lib/format.ts';
import type { DjSetView, Mix, ProfileView, Viewer } from '#lib/types.ts';
import { profileWrites } from './profile-editor';
import { FieldError } from './core';
import { openEditor } from './edit-mode';
import { parseMixes } from './forms/sections';
import { nthMix } from './shown-performer';

/** What a mix page's data has for the DJ whose mix it is: edit mode's context, and while editing, what its fields start from. */
export type MixEditMode = {
	subject: EditSubject;
	can: ['page.edit'];
	role: EditRole;
	editing: boolean;
	/** The version (CID) of the profile the mix is in, which the form opens on. */
	version: string;
	/** Their sign-in can't write their profile, which the bar says before they start rather than on Save. */
	signedOut: boolean;
	/** Their account's server won't grant profile writes (profileWrites). */
	unsupported: boolean;
	editor: { values: FieldValues; sets: Promise<DjSetView[] | null> } | null;
};

/**
 * What a mix page's load adds for the DJ whose mix it is, who edits it in place: edit mode's context, whether it opened
 * at `?edit` (openEditor), and while it did, the mix's fields and their published sets for its set picker. A mix lives
 * in its DJ's profile, in their own repo, so like the profile nobody else gets an editor, staff included.
 */
export async function mixEditMode(
	locals: App.Locals,
	url: URL,
	profile: ProfileView,
	found: { mix: Mix; n: number }
): Promise<Partial<MixEditMode>> {
	const { app, viewer } = locals;

	if (viewer?.did !== profile.did) return {};

	// Its own address in the profile, so a draft of one mix isn't restored into another page's editor.
	const context: Pick<MixEditMode, 'subject' | 'can' | 'role'> = {
		subject: { kind: 'profile', uri: `${profile.uri}#mix-${found.n}` },
		can: ['page.edit'],
		role: 'owner'
	};

	const [editing, signIn] = await Promise.all([
		openEditor(locals, url, context, found.mix.title),
		app.accounts.get(viewer.did)
	]);

	return {
		...context,
		editing,
		version: profile.cid,
		...profileWrites(signIn, viewer.did, app.rootDid),
		// The sets are streamed, so the page shows while HappyView reads them.
		editor: editing ? { values: mixFieldValues(found.mix), sets: app.sets.published([viewer.did]) } : null
	};
}

/** A mix as its page's form has it, which a save that met a newer version also hands back (savePage). */
export const mixFieldValues = (mix: Mix): FieldValues => ({
	mixTitle: mix.title,
	mixUrl: mix.url,
	mixDuration: String(mix.durationMinutes ?? ''),
	mixYear: String(mix.year ?? ''),
	mixSet: setPickerValue(mix.set)
});

/**
 * Saves the `n`th mix of `viewer`'s profile from its page's form, on the profile version the form opened on, leaving
 * every other mix and field of the profile as it was. The mix keeps what its page doesn't edit (its tracklist and card
 * colors); its plyr.fm recording follows its link (withRecordings).
 */
export async function saveMix(
	app: App.Locals['app'],
	viewer: Viewer,
	n: string,
	form: FormData,
	version: string
): Promise<void> {
	const profile = await app.profiles.get(viewer.did);
	const performer = profile?.record.performer;
	const found = nthMix(performer?.mixes, n);

	if (!profile || !performer?.mixes || !found) error(404, 'No mix here');
	const [edited] = parseMixes(form);

	if (!edited) throw new FieldError('Add a link to the mix', 'mixUrl');

	if (performer.mixes.some((mix, index) => index !== found.n - 1 && mix.url === edited.url))
		throw new FieldError('Another of your mixes has this link', 'mixUrl');

	const { title: _title, url: _url, durationMinutes: _duration, year: _year, set: _set, ...kept } = found.mix;
	const mixes = performer.mixes.with(found.n - 1, { ...kept, ...edited });

	const {
		basics: { avatar: _avatar, ...basics },
		promoter,
		takesInquiries
	} = profile.record;

	await app.profiles.save(viewer, {
		basics,
		performer: { ...performer, mixes },
		promoter,
		takesInquiries,
		avatar: 'keep',
		swap: version
	});
}
