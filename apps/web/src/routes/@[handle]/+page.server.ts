import { error, fail, redirect, type RequestEvent } from '@sveltejs/kit';
import { profileHref } from '#lib/format.ts';
import { emWidth } from '#lib/og/fit.ts';
import { requestHref } from '#lib/requests.ts';
import { OptionalScopeUnsupported } from '#lib/server/atproto/oauth.ts';
import { savePage } from '#lib/server/edit-mode.ts';
import { parseProfileForm, profileFieldValues } from '#lib/server/forms/profile.ts';
import { unlessOffline } from '#lib/server/happyview/offline.ts';
import { act, clientIp, limit, optionalText, requireViewer, text } from '#lib/server/http.ts';
import { listed, profileMeta } from '#lib/server/meta.ts';
import { profileRecords } from '#lib/server/meta-records.ts';
import { profileEditMode } from '#lib/server/profile-editor.ts';
import { loadProfilePage, pageAccount } from '#lib/server/profile-page.ts';
import { djShown, performerPage } from '#lib/server/shown-performer.ts';
import { performerProfile, personProfile } from '#lib/server/structured-data.ts';
import type { Actions, PageServerLoad } from './$types';

/** `/@me` is the viewer's own profile, its query kept (`/@me?edit` opens their editor). */
const ME = 'me';

export const load: PageServerLoad = async (event) => {
	const { app, viewer } = event.locals;

	if (event.params.handle === ME)
		redirect(303, `${profileHref(requireViewer(event.locals, event.url))}${event.url.search}`);
	// Untracked, so switching tabs (`?tab=`), which the page reads from the URL, doesn't load the profile again.
	const search = event.untrack(() => event.url.search);
	const page = await loadProfilePage(event.locals, event.params.handle, search, clientIp(event));
	const { profile } = page;
	// Only a DJ can be saved to a planner, and not to their own.
	const savable = profile?.record.performer !== undefined && profile.did !== viewer?.did;
	let saved: boolean | null = null;

	if (savable && viewer?.spacesCapable) {
		try {
			saved = (await app.planner.saves(viewer)).some((save) => save.performer === profile.uri);
		} catch (cause) {
			event.locals.log.debug('could not load planner', { err: cause });
		}
	}

	return {
		...page,
		// How wide the name is in the title face, so a phone draws it at its fitted size before it's measured. Here, so the
		// face's width table stays off the client.
		nameEm: emWidth(page.name),
		// Streamed like the rest. Only a profile record can be followed, and not by its own account.
		follow:
			profile && profile.did !== viewer?.did
				? unlessOffline(event.locals.log, () => app.follows.state(profile, viewer?.did))
				: undefined,
		saved,
		...(await profileEditMode(event.locals, event.url, page.account, profile)),
		meta: await listed(event.locals, profileMeta(app.config.publicUrl, page.account, page.profile, page.name), {
			records: () => profileRecords(page.profile),
			// A DJ (a profile with the performer section) as a performer, anyone else as a person.
			jsonLd:
				page.profile &&
				(page.profile.record.performer
					? performerProfile(performerPage(djShown(page.profile), profileHref(page.account)), page.profile.record)
					: personProfile(page.profile, page.name))
		})
	};
};

/** The signed-in viewer, and the profile the page is about. A thrown 404 when the account has no profile. */
async function target(event: RequestEvent<{ handle: string }>) {
	const viewer = requireViewer(event.locals, event.url);
	const account = await pageAccount(event.locals, event.params.handle, '', clientIp(event));
	const profile = await event.locals.app.profiles.get(account.did);

	if (!profile) error(404, 'Profile not found');

	return { viewer, profile };
}

export const actions: Actions = {
	plan: async (event) => {
		const { viewer, profile } = await target(event);

		return act(async () => {
			await event.locals.app.planner.save(viewer, profile.uri);

			return { success: 'Saved to your planner' };
		});
	},
	unplan: async (event) => {
		const { viewer, profile } = await target(event);

		return act(async () => {
			await event.locals.app.planner.unsave(viewer, profile.uri);

			return { success: 'Removed from your planner' };
		});
	},
	follow: async (event) => {
		const { viewer, profile } = await target(event);

		return act(async () => {
			await event.locals.app.follows.follow(viewer, profile);

			return { followed: true };
		});
	},
	unfollow: async (event) => {
		const { viewer, profile } = await target(event);

		return act(async () => {
			await event.locals.app.follows.unfollow(viewer, profile);

			return { followed: false };
		});
	},

	/**
	 * Edit mode's save (savePage): the viewer's own profile, and their Bluesky pronouns when the form can change them. A
	 * save that turns promoting on says so (`?saved=promoting`), since it adds a Promoter section to their dashboard.
	 */
	save: async (event) => {
		const { locals, request, url } = event;
		const viewer = requireViewer(locals, url);
		const { app } = locals;
		const form = await request.formData();

		return savePage(
			event,
			form,
			async (version) => {
				const previous = await app.profiles.get(viewer.did);
				const profile = await parseProfileForm(form, previous?.record);
				// Only a form that can change them has the field; Bluesky takes up to 20.
				const pronouns = limit('Pronouns', optionalText(form, 'pronouns', 200), 20);
				const bluesky = form.has('pronouns') ? await app.profiles.blueskyPrefill(viewer.did) : null;
				await app.profiles.save(viewer, { ...profile, swap: version || null });

				if (bluesky && pronouns !== bluesky.pronouns) await app.profiles.saveBlueskyPronouns(viewer.did, pronouns);

				if (profile.promoter && !previous?.record.promoter) return 'promoting';
			},
			async () => {
				// SAFETY: a stale save read the profile before refusing, so there's one.
				const latest = (await app.profiles.get(viewer.did))!;

				return { version: latest.cid, values: profileFieldValues(latest.record) };
			}
		);
	},

	/** Sends the viewer through sign-in to let the form change the pronouns on their Bluesky profile, then back here. */
	allowPronouns: async ({ locals, url }) => {
		const viewer = requireViewer(locals, url);
		const { app } = locals;
		const account = await app.accounts.get(viewer.did);
		let to: URL;

		try {
			to = await app.oauth.authorize(viewer.did, JSON.stringify({ next: `${profileHref(viewer)}?edit` }), {
				account,
				optional: 'bskyProfile'
			});
		} catch (cause) {
			locals.log.info('could not ask to change Bluesky pronouns', { err: cause });

			if (cause instanceof OptionalScopeUnsupported) {
				return fail(400, { error: "Your account's server doesn't let apps change your pronouns." });
			}

			return fail(502, { error: "We couldn't reach your account's server. Try again in a minute." });
		}

		redirect(303, to, { external: true });
	},

	/** Asks staff to list the viewer's profile in Find DJs. */
	requestListing: async ({ request, locals, url }) => {
		const viewer = requireViewer(locals, url);
		const form = await request.formData();
		const { app } = locals;

		const result = await act(async () => {
			const profile = await app.profiles.get(viewer.did);

			const submitted = await app.requests.submit({
				actor: viewer,
				kind: 'list',
				listing: profile ? { subject: profile.uri, cid: profile.cid } : undefined,
				message: text(form, 'message', 20_000) || undefined
			});

			return { submitted: requestHref(submitted) };
		});

		if ('submitted' in result) redirect(303, `${result.submitted}?submitted=1`);

		return result;
	},

	/** The dashboard's first-run card (at `/@me?/create`): a profile from a name, and the Bluesky picture when asked for. */
	create: async ({ request, locals, url }) => {
		const viewer = requireViewer(locals, url);
		const form = await request.formData();
		const { app } = locals;

		const result = await act(async () => {
			const name = limit('Name', text(form, 'name', 640), 64) || undefined;
			const prefill = await app.profiles.blueskyPrefill(viewer.did);
			const avatar = form.get('blueskyAvatar') === 'on' && prefill?.avatar ? { blob: prefill.avatar } : 'remove';

			await app.profiles.save(viewer, {
				basics: {
					name: name ?? prefill?.name ?? viewer.handle ?? viewer.did,
					...(prefill?.bio && { bio: prefill.bio })
				},
				avatar,
				swap: null
			});

			return { created: true };
		});

		if ('created' in result) redirect(303, `${profileHref(viewer)}?edit`);

		return result;
	}
};
