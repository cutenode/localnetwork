import { error, redirect, type RequestEvent } from '@sveltejs/kit';
import type { KitPerformer } from '#lib/components/epk/PressKitPage.svelte';
import type { DjActivity } from '#lib/dj.ts';
import { kitLinks, type RequesterAbout } from '#lib/epk.ts';
import { profileHref } from '#lib/format.ts';
import type { AccountView, PerformerTeam, Viewer } from '#lib/types.ts';
import { ForbiddenError, UserError } from './core';
import {
	describeConflicts,
	editorPhotos,
	formFields,
	loadEditor,
	type Managing,
	managedKit,
	requireManaging,
	saveDraftForm
} from './epk-page';
import { epkFormValues, submittedValues } from './forms/epk';
import { act, clientIp, keptSearch, requireViewer, text } from './http';
import { imageResponse, PHOTO_TYPES } from './images';
import { listed, pressKitMeta } from './meta';
import { hideInactiveAccount, pageAccount } from './profile-page';
import type { PressKit } from './services/epk';
import { performerPage, type ShownPerformer } from './shown-performer';
import { pressKitProfile } from './structured-data';

/** The routes a DJ's press kits have, under `/@<handle>`: each finds the DJ's team and hands it here. */

/** Finds the team a press kit page is about, as the page finds it, so a 404 there is a 404 here. */
export type FindTeam<E> = (event: E) => Promise<PerformerTeam>;

/** What's after the performer's own address in `url`: the press kit part and the query, which a redirect keeps. */
const pressKitPart = (url: URL) => `${url.pathname.slice(url.pathname.indexOf('/press-kits'))}${keptSearch(url)}`;

/**
 * The DJ a press kit page under `/@<handle>` is about, as a team, redirecting to their canonical address with the rest
 * of the URL kept (see pageAccount). Their press kits' links go by that address.
 */
export async function djTeam(
	event: Pick<RequestEvent<{ handle: string }>, 'locals' | 'params' | 'url' | 'getClientAddress'>
): Promise<{ account: AccountView; team: PerformerTeam }> {
	const { locals, params, url } = event;
	const account = await pageAccount(locals, params.handle, pressKitPart(url), clientIp(event));

	return { account, team: { ...(await locals.app.teams.forDj(account.did)), href: profileHref(account) } };
}

/** The viewer and `team` when the viewer manages its press kits now (PerformerTeams.assertActs), else null. */
export async function managing(locals: App.Locals, team: PerformerTeam): Promise<Managing | null> {
	const { viewer } = locals;

	if (!viewer) return null;

	try {
		// The page's own address for the team stays, so its links go by the one the visitor used.
		return {
			viewer,
			team: { ...(await locals.app.teams.assertActs(viewer, team, 'presskits.manage')), href: team.href }
		};
	} catch (cause) {
		if (cause instanceof ForbiddenError) return null;
		throw cause;
	}
}

/** For a form action: the team `find` finds, when the signed-in viewer manages its press kits, and a 403 otherwise. */
export const managingFor =
	<E extends Pick<RequestEvent, 'locals' | 'url'>>(find: FindTeam<E>) =>
	async (event: E): Promise<Managing> => {
		const team = await find(event);
		const found = await requireManaging(event.locals, event.url, team);

		return { ...found, team: { ...found.team, href: team.href } };
	};

/**
 * What a press kit's public page loads for anyone: the press kit, where the viewer stands with the rest of it, and the
 * rest for someone let in (which leaves the team a receipt) or on the team. A 404 for a press kit of anyone else.
 */
export async function publishedKit(locals: App.Locals, team: PerformerTeam, rkey: string) {
	const { app, viewer } = locals;
	const kit = await app.epks.get(team, rkey);

	if (!kit) error(404, 'Press kit not found');
	const access = await app.epks.accessState(kit, viewer);
	const granted = access.kind === 'granted';

	if (granted && viewer) await app.epkViews.record(kit, viewer);

	const seesAll = access.kind === 'manager' || granted;

	return {
		epk: kit.epk,
		access,
		content: seesAll ? await app.epks.content(kit.epk) : null
	};
}

/** What a performer's press kit pages show about them. */
export type KitOwner = {
	team: PerformerTeam;
	/** What their cards and structured data read of them; null for a DJ without a profile. */
	shown: ShownPerformer | null;
	performer: KitPerformer;
	/** The library stats and sets of the DJ, streamed. */
	dj: DjActivity[] | Promise<DjActivity[]>;
	/** Where an inquiry to them goes, when they take one from this viewer. */
	inquiryHref: string | null;
	/** Where the press kit editor sends someone to add mixes: the DJ's profile form, or their profile for anyone else. */
	mixesHref: string;
};

/**
 * One of a performer's press kits. With `?edit`, the people who manage their press kits get its editor in its place;
 * everyone else, and them without it, the press kit as published. The page builds its links from `href`, since
 * functions don't reach the browser.
 */
export async function kitPage(locals: App.Locals, url: URL, owner: KitOwner, rkey: string) {
	const { team } = owner;
	const { publicUrl } = locals.app.config;
	const links = kitLinks(team.href);
	const found = url.searchParams.has('edit') ? await managing(locals, team) : null;

	if (found) {
		const editor = await editorPage(locals, found, rkey, url);

		return {
			name: team.name,
			href: team.href,
			mixesHref: owner.mixesHref,
			editor,
			view: null,
			meta: pressKitMeta(publicUrl, team, { path: links.view(rkey), title: editor.title, editing: true })
		};
	}

	const view = await publishedKit(locals, team, rkey);
	const { record, cid } = view.epk;
	const photo = record.photos?.[0];

	return {
		name: team.name,
		href: team.href,
		mixesHref: owner.mixesHref,
		editor: null,
		view: { ...view, performer: owner.performer, dj: owner.dj, inquiryHref: owner.inquiryHref },
		meta: await listed(
			locals,
			pressKitMeta(
				publicUrl,
				team,
				{
					path: links.view(rkey),
					title: record.title,
					headline: record.headline,
					published: { rkey, cid, photo: photo && { alt: photo.alt } }
				},
				owner.shown
			),
			{
				records: () => ({ canonical: [view.epk.uri], alternate: [team.uri], author: [] }),
				// From the public part only, as everything in the head.
				jsonLd: owner.shown && pressKitProfile(performerPage(owner.shown, team.href), record)
			}
		)
	};
}

/** A new press kit's page, which only the people who manage the performer's press kits open: a 404 for anyone else. */
export async function newKitPage(locals: App.Locals, url: URL, owner: Pick<KitOwner, 'team' | 'mixesHref'>) {
	requireViewer(locals, url);
	const found = await managing(locals, owner.team);

	if (!found) error(404, 'Press kit not found');
	const links = kitLinks(owner.team.href);

	return {
		name: owner.team.name,
		href: owner.team.href,
		mixesHref: owner.mixesHref,
		values: epkFormValues(found.team.mixes),
		meta: pressKitMeta(locals.app.config.publicUrl, owner.team, {
			path: links.create,
			title: 'New press kit',
			editing: true
		})
	};
}

const NOTICES = {
	saved: 'Draft saved. Everyone who manages these press kits can see it.',
	published: 'Published.',
	discarded: 'Draft discarded.',
	unchanged: 'Nothing changed from the published press kit.'
} as const;

/** The editor's address (kitLinks' `edit`, which has `?edit` already) with what just happened for it to say. */
const withNotice = (editHref: string, notice: keyof typeof NOTICES) => `${editHref}&notice=${notice}`;

/** What a press kit's editor loads: the form's values, the drafts, how many people wait, and what just happened. */
export async function editorPage(locals: App.Locals, found: Managing, rkey: string, url: URL) {
	const { epks } = locals.app;
	const editor = await loadEditor(epks, found, rkey);
	const { epk, draft } = editor;
	const requests = epk ? await epks.requests(epk) : [];

	return {
		epk,
		title: epk?.record.title ?? draft?.changes.title ?? 'New press kit',
		draft: draft && { status: draft.status, updatedAt: draft.updatedAt },
		others: editor.others.map((other) => ({ author: other.author, updatedAt: other.updatedAt })),
		values: epkFormValues(found.team.mixes, editor.fields, epk?.cid),
		waiting: requests.filter((request) => request.status === 'pending').length,
		notice: Object.entries(NOTICES).find(([key]) => url.searchParams.get('notice') === key)?.[1] ?? null
	};
}

/** What a press kit's editor posts from. */
type KitEvent = Pick<RequestEvent<{ rkey: string }>, 'request' | 'locals' | 'url' | 'params'>;

/**
 * A press kit editor's actions, for the team `manage` finds the viewer managing: saving a draft, publishing it (a new
 * press kit moves to the key the root gives it), settling conflicts, discarding the draft, and deleting the press kit.
 */
export function editorActions<E extends KitEvent>(manage: (event: E) => Promise<Managing>) {
	const open = async (event: E) => {
		const found = await manage(event);
		const editor = await loadEditor(event.locals.app.epks, found, event.params.rkey);
		const links = kitLinks(found.team.href);

		return {
			found,
			editor,
			links,
			back: (notice: keyof typeof NOTICES) => withNotice(links.edit(event.params.rkey), notice)
		};
	};

	const publishResult = (published: Awaited<ReturnType<App.Locals['app']['epks']['drafts']['publish']>>) =>
		published.kind === 'conflict'
			? { conflicts: describeConflicts(published.conflicts) }
			: { published: published.epk.rkey };

	return {
		save: async (event: E) => {
			const { found, editor, back } = await open(event);
			const form = await event.request.formData();

			const result = await act(
				() => saveDraftForm(event.locals.app.epks, found, form, editorPhotos(editor), event.params.rkey),
				submittedValues(form, found.team.mixes)
			);

			if (result === null) redirect(303, back('unchanged'));

			if ('uri' in result) redirect(303, back('saved'));

			return result;
		},
		publish: async (event: E) => {
			const { found, editor, links, back } = await open(event);
			const form = await event.request.formData();
			const { epks } = event.locals.app;

			const result = await act(
				async () => {
					const draft = await saveDraftForm(epks, found, form, editorPhotos(editor), event.params.rkey);

					if (!draft) return { unchanged: true };

					return publishResult(await epks.drafts.publish(found.viewer, found.team, draft.rkey));
				},
				submittedValues(form, found.team.mixes)
			);

			if ('unchanged' in result) redirect(303, back('unchanged'));

			if ('published' in result && result.published)
				redirect(303, withNotice(links.edit(result.published), 'published'));

			return result;
		},
		resolve: async (event: E) => {
			const { found, links } = await open(event);
			const form = await event.request.formData();
			const overwrite = formFields(form, 'overwrite');
			// The fields left unticked keep the published version.
			const keep = formFields(form, 'conflict').filter((field) => !overwrite.includes(field));

			const result = await act(async () =>
				publishResult(
					await event.locals.app.epks.drafts.publish(found.viewer, found.team, event.params.rkey, { overwrite, keep })
				)
			);

			if ('published' in result && result.published)
				redirect(303, withNotice(links.edit(result.published), 'published'));

			return result;
		},
		discard: async (event: E) => {
			const { found, editor, links, back } = await open(event);
			const result = await act(() => event.locals.app.epks.drafts.discard(found.viewer, found.team, event.params.rkey));

			if (result !== undefined) return result;

			redirect(303, editor.epk ? back('discarded') : links.list);
		},
		delete: async (event: E) => {
			const found = await manage(event);
			const kit = await managedKit(event.locals.app.epks, found, event.params.rkey);
			const result = await act(() => event.locals.app.epks.remove(found.viewer, kit));

			if (result === undefined) redirect(303, `${kitLinks(found.team.href).list}?deleted=1`);

			return result;
		}
	};
}

/**
 * A new press kit's actions: the form saved as the viewer's draft, and published with `publish`, then on to its editor
 * (under the key the root gave it, once published). The form comes back on an error.
 */
export function newKitActions<E extends Omit<KitEvent, 'params'>>(manage: (event: E) => Promise<Managing>) {
	const fromForm = async (event: E, publish: boolean) => {
		const found = await manage(event);
		const form = await event.request.formData();
		const { epks } = event.locals.app;

		const result = await act(
			async () => {
				// parseEpkForm requires a title, so a new press kit always differs from nothing and save never returns null.
				const draft = (await saveDraftForm(epks, found, form, []))!;

				if (!publish) return { rkey: draft.rkey };
				const published = await epks.drafts.publish(found.viewer, found.team, draft.rkey);

				// A new press kit gets a key of the root's choosing, not its draft's.
				return { rkey: published.kind === 'published' ? published.epk.rkey : draft.rkey };
			},
			submittedValues(form, found.team.mixes)
		);

		if ('rkey' in result)
			redirect(303, withNotice(kitLinks(found.team.href).edit(result.rkey), publish ? 'published' : 'saved'));

		return result;
	};

	return { save: (event: E) => fromForm(event, false), publish: (event: E) => fromForm(event, true) };
}

/** A press kit's photo for its editor: from the viewer's draft, or from the published press kit, public or not. */
export async function editorPhoto(locals: App.Locals, found: Managing, rkey: string, cid: string) {
	const { epks } = locals.app;
	const { draft, epk } = await loadEditor(epks, found, rkey);

	return (draft && (await epks.drafts.photo(found.team, draft, cid))) ?? (epk && (await epks.photo(epk, cid, true)));
}

/**
 * A press kit photo's bytes: the team gets their drafts' photos too, for the editor; anyone else a public photo, or a
 * private one once let in. Null for a photo they can't see.
 */
export async function kitPhoto(locals: App.Locals, team: PerformerTeam, rkey: string, cid: string) {
	const { app, viewer } = locals;
	const found = viewer && team.managers.includes(viewer.did) ? await managing(locals, team) : null;

	if (found) {
		const photo = await editorPhoto(locals, found, rkey, cid);

		return photo && { ...photo, isPublic: false };
	}

	const kit = await app.epks.get(team, rkey);
	const access = kit && viewer ? await app.epks.accessState(kit, viewer) : null;

	return kit && app.epks.photo(kit.epk, cid, access?.kind === 'granted');
}

/** A press kit photo's response (kitPhoto): public ones cached by anyone for a day, the rest privately for an hour. */
export async function kitPhotoResponse(
	{ locals, url }: Pick<RequestEvent, 'locals' | 'url'>,
	team: PerformerTeam,
	rkey: string,
	cid: string
): Promise<Response> {
	const photo = await kitPhoto(locals, team, rkey, cid);

	if (!photo) error(404, 'Photo not found');

	return imageResponse(new Uint8Array(photo.bytes), photo.mimeType, PHOTO_TYPES, {
		cacheControl: photo.isPublic ? 'public, max-age=86400, immutable' : 'private, max-age=3600',
		download: url.searchParams.has('download'),
		log: locals.log
	});
}

/** A press kit by its key alone, with the team it belongs to: a 404 for none. */
export async function kitByKey(locals: App.Locals, rkey: string): Promise<PressKit> {
	return (await locals.app.epks.byKey(rkey)) ?? error(404, 'Press kit not found');
}

/** The team of the press kit `rkey`, for its access page, when the viewer manages it: sign-in, then a 403 for others. */
export async function kitManaging(locals: App.Locals, url: URL, rkey: string): Promise<Managing> {
	requireViewer(locals, url);
	const { owner } = await kitByKey(locals, rkey);

	return requireManaging(locals, url, owner);
}

/** Who asked to see a press kit, with what their own profile says about them, and who can, for its access page. */
export async function kitAccessPage(locals: App.Locals, found: Managing, rkey: string) {
	const { epks, profiles, venues } = locals.app;
	const { epk } = await managedKit(epks, found, rkey);
	const [requests, grants] = await Promise.all([epks.requests(epk), epks.grants(epk)]);
	const askers = requests.map((request) => request.requester.did);
	const [records, venuesRun] = await Promise.all([profiles.many(askers), venues.runBy(askers)]);

	const about = (did: string): RequesterAbout => {
		const record = records.get(did)?.record;

		return {
			promoter: record?.promoter ?? null,
			performer: record?.performer ?? null,
			venues: venuesRun.get(did) ?? []
		};
	};

	return {
		epk,
		name: found.team.name,
		editHref: kitLinks(found.team.href).edit(rkey),
		requests: requests.map((request) => ({ ...request, about: about(request.requester.did) })),
		grants
	};
}

/** A press kit access page's actions, for the team `manage` finds the viewer managing: answering, adding, removing. */
export function kitAccessActions<E extends KitEvent>(manage: (event: E) => Promise<Managing>) {
	const kitAndForm = async (event: E) => {
		const found = await manage(event);
		const kit = await managedKit(event.locals.app.epks, found, event.params.rkey);

		return { viewer: found.viewer, kit, form: await event.request.formData(), epks: event.locals.app.epks };
	};

	return {
		approve: async (event: E) => {
			const { viewer, kit, form, epks } = await kitAndForm(event);

			return act(async () => {
				await epks.decide(viewer, kit, text(form, 'request', 2000), 'approve');

				return { success: 'Approved. They can see the whole press kit now.' };
			});
		},
		decline: async (event: E) => {
			const { viewer, kit, form, epks } = await kitAndForm(event);

			return act(async () => {
				await epks.decide(viewer, kit, text(form, 'request', 2000), 'decline');

				return { success: 'Declined.' };
			});
		},
		revoke: async (event: E) => {
			const { viewer, kit, form, epks } = await kitAndForm(event);

			return act(async () => {
				await epks.revoke(viewer, kit, text(form, 'subject', 2000));

				return { success: 'Access removed.' };
			});
		},
		invite: async (event: E) => {
			const { viewer, kit, form, epks } = await kitAndForm(event);
			const handle = text(form, 'handle', 300);

			return act(
				async () => {
					if (!handle) throw new UserError('Enter a handle');
					await epks.invite(viewer, kit, handle);

					return { success: `Added @${handle.replace(/^@/, '')}.` };
				},
				{ handle }
			);
		}
	};
}

/** Hides where someone asks for a press kit once its DJ's account isn't active, as their pages are. */
const hideInactiveOwner = (app: App.Locals['app'], { ref, name }: PerformerTeam) =>
	hideInactiveAccount(app, ref.did, name);

/**
 * What the page where someone asks to see a press kit loads: the press kit, who it's for, and where they stand. Its
 * team answers on its access page, so they go there instead.
 */
export async function askPage(locals: App.Locals, viewer: Viewer, kit: PressKit) {
	const access = await locals.app.epks.accessState(kit, viewer);
	const { name, href, avatarUrl } = kit.owner;

	if (access.kind === 'manager') redirect(303, kitLinks(href).access(kit.epk.rkey));
	await hideInactiveOwner(locals.app, kit.owner);

	return { epk: kit.epk, performer: { name, avatarUrl }, kitHref: kitLinks(href).view(kit.epk.rkey), access };
}

/** The ask page's action: asking to see the press kit, and on to all of it when its rules let them in at once. */
export async function askForKit(event: Pick<RequestEvent<{ rkey: string }>, 'request' | 'locals' | 'url' | 'params'>) {
	const viewer = requireViewer(event.locals, event.url);
	const kit = await kitByKey(event.locals, event.params.rkey);
	await hideInactiveOwner(event.locals.app, kit.owner);
	const form = await event.request.formData();

	const result = await act(async () => {
		const state = await event.locals.app.epks.request(viewer, kit, {
			message: text(form, 'message', 1000) || undefined
		});

		return { requested: state.kind };
	});

	if ('requested' in result && result.requested === 'granted')
		redirect(303, kitLinks(kit.owner.href).view(kit.epk.rkey));

	return result;
}
