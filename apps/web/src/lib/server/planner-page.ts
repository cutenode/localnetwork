import { djSummary, type PerformerSummary } from '#lib/performers.ts';
import type { Viewer } from '#lib/types.ts';
import { UserError } from './core';
import type { Logger } from './logger';
import type { AccountService } from './services/accounts';
import { profileDid, takesInquiries } from './services/booking-performers';
import type { DjListings } from './services/dj-listings';
import type { PerformerService } from './services/performer-registry';
import type { PlannerService } from './services/planner';
import { type ProfileService, SectionOffError } from './services/profiles';

/**
 * A performer as the planner shows it: their card, what the inquiry form takes to reach them (null when nobody can be
 * asked), and when another on the page shares their name, what tells them apart.
 */
export type PlannedPerformer = PerformerSummary & { inquiry: string | null; detail?: string };

export type PlannerApp = {
	performerRegistry: Pick<PerformerService, 'withDetails'>;
	profiles: Pick<ProfileService, 'many'>;
	accounts: Pick<AccountService, 'views'>;
	djListings: Pick<DjListings, 'get'>;
};

type Locals = { app: PlannerApp & { planner: Pick<PlannerService, 'saves' | 'shows'> }; log: Pick<Logger, 'warn'> };

/** The inquiry form's query for the performer `uri` names. */
const inquiryFor = (uri: string) => `performer=${encodeURIComponent(uri)}`;

/**
 * The performers `uris` name, by URI: DJs by their profile. One the site doesn't know is left out. Only a DJ who takes
 * inquiries can be asked.
 */
export async function plannedPerformers(app: PlannerApp, uris: string[]): Promise<Record<string, PlannedPerformer>> {
	const dids = [...new Set(uris.flatMap((uri) => profileDid(uri) ?? []))];

	const [profiles, accounts, listings] = await Promise.all([
		app.profiles.many(dids),
		app.accounts.views(dids),
		Promise.all(dids.map((did) => app.djListings.get(did)))
	]);

	const djs = dids.flatMap((did, index): [string, PlannedPerformer][] => {
		const profile = profiles.get(did);

		if (!profile) return [];
		const genres = profile.record.performer?.genres ?? [];
		const summary = djSummary({ profile, handle: accounts.get(did).handle, genres });

		return [
			[profile.uri, { ...summary, inquiry: takesInquiries(listings[index], profile) ? inquiryFor(profile.uri) : null }]
		];
	});

	const performers = await app.performerRegistry.withDetails(djs.map(([, performer]) => performer));

	return Object.fromEntries(djs.map(([uri], index) => [uri, performers[index]]));
}

/**
 * The viewer's planner, for the planner page and a promoter's overview: saved performers and planned shows, with the
 * performers they name. Unavailable, with what went wrong, when the account's server has no spaces or doesn't answer,
 * or `promotersOnly` when their profile doesn't have the promoter sections on.
 */
export async function loadPlanner(locals: Locals, viewer: Viewer) {
	const none: Record<string, PlannedPerformer> = {};

	if (!viewer.spacesCapable) return { available: false as const, saves: [], shows: [], performers: none };

	try {
		const [saves, shows] = await Promise.all([locals.app.planner.saves(viewer), locals.app.planner.shows(viewer)]);

		const performers = await plannedPerformers(locals.app, [
			...new Set([...saves.map((s) => s.performer), ...shows.flatMap((s) => s.lineup.map((l) => l.performer))])
		]);

		return { available: true as const, saves, shows, performers };
	} catch (error) {
		const promotersOnly = error instanceof SectionOffError;

		if (!promotersOnly) locals.log.warn('planner unavailable', { err: error });

		return {
			available: false as const,
			saves: [],
			shows: [],
			performers: none,
			problem: error instanceof UserError ? error.message : 'Your PDS did not respond',
			promotersOnly
		};
	}
}
