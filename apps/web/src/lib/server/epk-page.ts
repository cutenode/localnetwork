import { error } from '@sveltejs/kit';
import {
	type EpkConflict,
	type EpkConflictView,
	type EpkDraftView,
	type EpkField,
	type EpkFields,
	type EpkFieldValue,
	type EpkPhoto,
	type EpkView,
	presetFor
} from '#lib/epk.ts';
import type { PerformerTeam, Viewer } from '#lib/types.ts';
import { ForbiddenError } from './core';
import { parseEpkForm } from './forms/epk';
import { requireViewer } from './http';
import type { EpkService, PressKit } from './services/epk';
import { applyChanges, EPK_FIELDS, fieldsFrom, fieldsOf, photosOf } from './services/epk-fields';
import type { PerformerTeams } from './services/performer-teams';

/** Who changes a performer's press kits on a page: the signed-in viewer, and the performer they manage them for. */
export type Managing = { viewer: Viewer; team: PerformerTeam };

/**
 * The viewer and `team` as it is now, when the viewer manages its press kits (PerformerTeams.assertActs): sign-in for
 * nobody, and a 403 for anyone else, staff included.
 */
export async function requireManaging(
	locals: { viewer: Viewer | null; app: { teams: Pick<PerformerTeams, 'assertActs'> } },
	url: URL,
	team: PerformerTeam
): Promise<Managing> {
	const viewer = requireViewer(locals, url);

	try {
		return { viewer, team: await locals.app.teams.assertActs(viewer, team, 'presskits.manage') };
	} catch (cause) {
		if (cause instanceof ForbiddenError) error(403, 'Only their team can do that');
		throw cause;
	}
}

/** A press kit of the performer someone manages, for its dashboard pages: a 404 for any other. */
export async function managedKit(epks: EpkService, { team }: Managing, rkey: string): Promise<PressKit> {
	return (await epks.get(team, rkey)) ?? error(404, 'Press kit not found');
}

/**
 * What the editor shows for the press kit `rkey`: the viewer's draft if they have one, laid over the published press
 * kit, and the others' drafts of it. A draft of a press kit that isn't published yet opens only for its author.
 */
export async function loadEditor(
	epks: EpkService,
	{ viewer, team }: Managing,
	rkey: string
): Promise<{
	epk: EpkView | null;
	draft: EpkDraftView | null;
	others: EpkDraftView[];
	published: EpkFields;
	fields: EpkFields;
}> {
	const { kits, drafts } = await epks.dashboard(team);
	const kit = kits.find((entry) => entry.epk.rkey === rkey);
	const epk = kit?.epk ?? null;
	const mine = kit?.drafts ?? drafts.filter((item) => item.rkey === rkey);
	const draft = mine.find((item) => item.author.did === viewer.did) ?? null;

	if (!epk && !draft) error(404, 'Press kit not found');
	const published = epk ? fieldsOf(epk.record, await epks.content(epk)) : {};

	return {
		epk,
		draft,
		others: mine.filter((item) => item.author.did !== viewer.did),
		published,
		fields: draft ? applyChanges(published, draft.changes) : published
	};
}

/** The photos the form can keep, looked up by CID: the published press kit's and the viewer's draft's. */
export const editorPhotos = (editor: { published: EpkFields; draft: EpkDraftView | null }): EpkPhoto[] => [
	...photosOf(editor.published),
	...photosOf(editor.draft?.changes ?? {})
];

/** Saves the press kit form as the viewer's draft: new photos go to the repo the draft is written to first. */
export async function saveDraftForm(
	epks: EpkService,
	{ viewer, team }: Managing,
	form: FormData,
	existingPhotos: EpkPhoto[],
	rkey?: string
): Promise<EpkDraftView | null> {
	const parsed = await parseEpkForm(form, team.mixes, existingPhotos);
	const publicPhotos = [...parsed.publicPhotos];
	const privatePhotos = [...parsed.privatePhotos];

	for (const upload of parsed.uploads) {
		const photo: EpkPhoto = {
			image: await epks.drafts.uploadPhoto(viewer, upload.bytes, upload.mimeType),
			alt: `${team.name}, press photo`
		};

		if (upload.credit) photo.credit = upload.credit;

		if (upload.aspectRatio) photo.aspectRatio = upload.aspectRatio;
		(upload.visibility === 'public' ? publicPhotos : privatePhotos).push(photo);
	}

	const values = {
		title: parsed.title,
		headline: parsed.headline,
		bio: parsed.bio,
		access: parsed.access,
		cardColors: parsed.cardColors,
		mixes: parsed.publicMixes,
		photos: publicPhotos,
		content: { ...parsed.content, mixes: parsed.privateMixes, photos: privatePhotos }
	};

	return epks.drafts.save(viewer, team, { rkey, cid: parsed.cid, values });
}

const FIELD_LABELS: Record<EpkField, string> = {
	title: 'Name',
	headline: 'Headline',
	bio: 'Short bio',
	mixes: 'Mixes for everyone',
	photos: 'Photos for everyone',
	access: 'Who can ask',
	cardColors: 'Card colors',
	'content.bio': 'Full bio',
	'content.mixes': 'Mixes on request',
	'content.photos': 'Photos on request',
	'content.quotes': 'Press quotes',
	'content.contact': 'Contact',
	'content.techRider': 'Tech rider'
};

const count = (items: { length: number } | undefined, noun: string) =>
	items?.length ? `${items.length} ${noun}${items.length === 1 ? '' : 's'}` : '';

/** A field's value in words, for comparing versions side by side. */
function describe(field: EpkField, value: EpkFieldValue | undefined): string {
	const fields = fieldsFrom([[field, value]]);
	const { content } = fields;

	const words: Record<EpkField, string | undefined> = {
		title: fields.title,
		headline: fields.headline,
		bio: fields.bio,
		mixes: fields.mixes?.map((mix) => mix.title).join(', '),
		photos: count(fields.photos, 'photo'),
		access: fields.access && (presetFor(fields.access)?.label ?? 'Your own mix'),
		cardColors:
			fields.cardColors && 'background' in fields.cardColors
				? `${fields.cardColors.background} / ${fields.cardColors.accent}`
				: undefined,
		'content.bio': content?.bio,
		'content.mixes': content?.mixes?.map((mix) => mix.title).join(', '),
		'content.photos': count(content?.photos, 'photo'),
		'content.quotes': count(content?.quotes, 'quote'),
		'content.contact': [content?.contact?.email, content?.contact?.phone, content?.contact?.note]
			.filter(Boolean)
			.join(' · '),
		'content.techRider': content?.techRider
	};

	return words[field] || 'Empty';
}

/** Conflicts written out for the dashboard. */
export const describeConflicts = (conflicts: EpkConflict[]): EpkConflictView[] =>
	conflicts.map((conflict) => ({
		field: conflict.field,
		label: FIELD_LABELS[conflict.field],
		published: describe(conflict.field, conflict.published),
		previous: describe(conflict.field, conflict.previous),
		draft: describe(conflict.field, conflict.draft)
	}));

/** The fields a submitted conflict form lists, keeping only ones a draft can change. */
export const formFields = (form: FormData, name: string): EpkField[] =>
	form.getAll(name).flatMap((value) => EPK_FIELDS.find((field) => field === value) ?? []);
