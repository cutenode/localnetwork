import { fail, redirect } from '@sveltejs/kit';
import { requestHref } from '#lib/requests.ts';
import { formValues } from '#lib/form-values.ts';
import { grantsAll, grantsProfile, OptionalScopeUnsupported, SCOPES } from '#lib/server/atproto/oauth.ts';
import { performerUri } from '#lib/server/performer-uri.ts';
import { parseProfileForm, profileFormValues, sectionsOf } from '#lib/server/forms/profile.ts';
import { act, limit, optionalText, requireViewer, text } from '#lib/server/http.ts';
import type { Actions, PageServerLoad } from './$types';

export const load: PageServerLoad = async ({ locals, url }) => {
	const viewer = requireViewer(locals, url);
	const { app } = locals;

	const [profile, account, listing, [listRequest], bluesky] = await Promise.all([
		app.profiles.get(viewer.did),
		app.accounts.get(viewer.did),
		app.djListings.get(viewer.did),
		app.requests.list({
			kind: 'list',
			requester: viewer.did,
			subject: performerUri(app.core.rootDid, { kind: 'dj', did: viewer.did }),
			status: 'open',
			limit: 1
		}),
		app.profiles.blueskyPrefill(viewer.did)
	]);

	// What their profile page shows (see personName).
	const pronouns = bluesky?.pronouns ?? profile?.record.basics.pronouns ?? '';
	// The form changes the pronouns on their Bluesky profile once they allow it, and can't make them one.
	const allowed = grantsAll(account?.grantedScope, SCOPES.bskyProfile, viewer.did, app.rootDid);
	const pronounsEdit = bluesky ? (allowed ? 'field' : 'allow') : null;
	// Someone without a profile starts from their Bluesky one.
	const values = profile ? profileFormValues(profile.record) : { name: bluesky?.name, bio: bluesky?.bio };

	return {
		profile,
		values: pronounsEdit === 'field' ? { ...values, pronouns } : values,
		pronouns,
		pronounsEdit,
		sectionsOn: sectionsOf(profile?.record),
		// Whether staff list them in Find DJs, or are looking at their request to be.
		listing: listing ? { listedAt: listing.createdAt } : null,
		listRequest: listRequest
			? { repoDid: listRequest.repoDid, rkey: listRequest.rkey, status: listRequest.status }
			: null,
		// A session from before profiles can't save one, so it signs in again before filling the form in, not after.
		needsSignIn: !grantsProfile(account?.grantedScope, viewer.did, app.rootDid),
		geocoder: app.geocoder.enabled,
		// Streamed, so the form shows while HappyView reads their sets.
		sets: app.sets.published([viewer.did])
	};
};

export const actions: Actions = {
	save: async ({ request, locals, url }) => {
		const viewer = requireViewer(locals, url);
		const form = await request.formData();
		const { app } = locals;

		const result = await act(
			async () => {
				const swap = text(form, 'cid', 200) || null;
				const previous = await app.profiles.get(viewer.did);
				const profile = await parseProfileForm(form, previous?.record);
				// Only a form that can change them has the field; Bluesky takes up to 20.
				const pronouns = form.has('pronouns') ? limit('Pronouns', optionalText(form, 'pronouns', 200), 20) : null;
				const bluesky = pronouns === null ? null : await app.profiles.blueskyPrefill(viewer.did);
				await app.profiles.save(viewer, { ...profile, swap });

				if (bluesky && pronouns !== bluesky.pronouns) await app.profiles.saveBlueskyPronouns(viewer.did, pronouns);

				// Turning the promoter section on adds the dashboard's Promoter section, which the saved page points to.
				return { saved: true, promoting: !!profile.promoter && !previous?.record.promoter };
			},
			{ ...formValues(form), takesInquiries: form.get('takesInquiries') === 'on' }
		);

		if ('saved' in result) redirect(303, `/dashboard/profile?saved=1${result.promoting ? '&promoting=1' : ''}`);

		return result;
	},

	/** Sends the viewer through sign-in to let the form change the pronouns on their Bluesky profile, then back here. */
	allowPronouns: async ({ locals, url }) => {
		const viewer = requireViewer(locals, url);
		const { app } = locals;
		const account = await app.accounts.get(viewer.did);
		let to: URL;

		try {
			to = await app.oauth.authorize(viewer.did, JSON.stringify({ next: '/dashboard/profile' }), {
				account,
				optional: 'bskyProfile'
			});
		} catch (error) {
			locals.log.info('could not ask to change Bluesky pronouns', { err: error });

			if (error instanceof OptionalScopeUnsupported) {
				return fail(400, { error: "Your account's server doesn't let apps change your pronouns." });
			}

			return fail(502, { error: "We couldn't reach your account's server. Try again in a minute." });
		}

		redirect(303, to, { external: true });
	},

	/** Asks staff to list the account's profile in Find DJs. */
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

	/** The dashboard's first-run card: a profile from a name, and the Bluesky picture when asked for. */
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

		if ('created' in result) redirect(303, '/dashboard/profile?created=1');

		return result;
	}
};
