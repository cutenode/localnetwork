import type { RequestEvent } from '@sveltejs/kit';
import { djTeam, type KitOwner } from './press-kit-pages';
import { takesInquiries } from './services/booking-performers';
import { djShown } from './shown-performer';

/** Where an inquiry to the performer `uri` starts. */
const inquiryHref = (uri: string) => `/dashboard/bookings/new?performer=${encodeURIComponent(uri)}`;

/**
 * The DJ a press kit page under `/@<handle>` is about: their profile's sections, their playing stats and sets, and an
 * inquiry when they take one and the viewer isn't them.
 */
export async function djOwner(
	event: Pick<RequestEvent<{ handle: string }>, 'locals' | 'params' | 'url' | 'getClientAddress'>
): Promise<KitOwner> {
	const { app, viewer } = event.locals;
	const { account, team } = await djTeam(event);
	const [profile, listing] = await Promise.all([app.profiles.get(account.did), app.djListings.get(account.did)]);
	const isThem = viewer?.did === account.did;

	return {
		team,
		shown: profile && djShown(profile),
		performer: {
			...profile?.record.basics,
			...profile?.record.performer,
			name: team.name,
			kind: 'DJ',
			avatarUrl: team.avatarUrl
		},
		dj: app.dj.fresh([account]) ?? app.dj.activity([account]),
		inquiryHref: takesInquiries(listing, profile) && !isThem ? inquiryHref(team.uri) : null,
		mixesHref: isThem ? '/dashboard/profile' : team.href
	};
}
