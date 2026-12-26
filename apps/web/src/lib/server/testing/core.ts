import { type ComAtprotoLabelDefs, XRPCError } from '@atproto/api';
import { type AccountStatus, AccountStatuses, withTakedowns } from '../atproto/account-status';
import type { JsonRecord } from '../atproto/repo-client';
import { parseSpaceUri, rootSpaces } from '../atproto/spaces';
import { takedownLookup } from '../atproto/takedown-labels';
import { AuditLog } from '../audit/log';
import { ensureRootSpaces } from '../bootstrap';
import type { Core } from '../core';
import { type Db, openDatabase } from '../db';
import { HappyViewClient } from '../happyview/client';
import { IndexedRepo } from '../happyview/indexed';
import { silentLogger } from '../logger';
import { Notifier } from '../notifications/notifier';
import type { PlyrClient } from '../plyr';
import { OsmPlaces } from '../osm-places';
import { RateLimiter } from '../rate-limit';
import { AccountService } from '../services/accounts';
import { BookingPerformers } from '../services/booking-performers';
import { BookingDetailsService } from '../services/booking-details';
import { BookingService } from '../services/bookings';
import { CityPoints } from '../services/city-points';
import { DjService } from '../services/dj';
import { DjListings } from '../services/dj-listings';
import { EpkService } from '../services/epk';
import { FollowService } from '../services/follows';
import { HeldRecords } from '../services/held-records';
import { performerListingSource } from '../services/performer-index';
import { partyListingSource } from '../services/party-index';
import { PartyService } from '../services/parties';
import { venueListingSource } from '../services/venue-index';
import { VenuePlaceSuggestions } from '../services/venue-place-suggestions';
import { VenueService } from '../services/venues';
import { UnclaimedDjs } from '../services/unclaimed-djs';
import { VenueRules } from '../services/venue-rules';
import { EventService } from '../services/events';
import { ManagerSpaces } from '../services/manager-spaces';
import { PerformerService } from '../services/performer-registry';
import { PerformerTeams } from '../services/performer-teams';
import { PerformerSearch } from '../services/performers';
import { PlannerService } from '../services/planner';
import { ProfileService, profileUri } from '../services/profiles';
import { ThemeService } from '../services/themes';
import { RsvpService } from '../services/rsvps';
import { RequestService } from '../services/requests';
import { SetService } from '../services/sets';
import { type ListingSource, ListingWriter } from '../services/listings';
import { SharedSpaces } from '../services/shared-spaces';
import { SpaceJoins } from '../services/space-joins';
import { ShowService } from '../services/shows';
import { FlagService } from '../services/flags';
import { StaffService } from '../services/staff';
import { SupportService } from '../services/supports';
import { TracklistService } from '../services/tracklists';
import { VerificationService } from '../services/verifications';
import { SpaceUnavailableError } from '../sync/space-reader';
import type { SpaceKind } from '#lib/capabilities.ts';
import { COLLECTION } from '#lib/nsid.ts';
import type { Viewer } from '#lib/types.ts';
import type { Section } from '../forms/profile';
import { FakeNetwork } from './fakes';
import { FakeHappyView } from './happyview';

export const ROOT = 'did:plc:root';

/** The site's address, as the route tests' config has it. */
export const PUBLIC_URL = 'https://localnetwork.test';

/** A fully wired set of services over an in-memory database, a fake PDS network, and a stand-in HappyView. */
export async function createTestServices(
	options: {
		admins?: string[];
		capable?: string[];
		listingSources?: Partial<Record<SpaceKind, ListingSource>>;
		/** Flags forced on or off for every caller, as FLAG_OVERRIDES does. */
		flagOverrides?: Record<string, boolean>;
		/** The plyr.fm that saves ask about mixes' links; none is asked without it. */
		plyr?: PlyrClient;
	} = {}
) {
	const db: Db = await openDatabase(':memory:');
	const net = new FakeNetwork();
	const happyView = new FakeHappyView(ROOT);
	// HappyView hears of every public-repo write over Jetstream, and its record scripts keep what the site reads.
	net.onRecord = (event) => happyView.ingest(event);
	happyView.repo = (did, collection) => net.listed(did, collection);
	// With an API key, as the app runs, so its re-reads go through the record scripts.
	const directory = new HappyViewClient({ url: 'http://happyview.test', apiKey: 'hv_test', fetch: happyView.fetch });
	const spaces = rootSpaces(ROOT);
	const accounts = new AccountService(db, silentLogger);
	const capable = new Set(options.capable ?? []);

	const audit = new AuditLog({
		db,
		logger: silentLogger,
		auditSpace: () => spaces.audit,
		rootDid: () => ROOT,
		rootClient: async () => net.client(ROOT),
		userClient: async (did) => (capable.has(did) ? net.client(did) : null),
		spacesCapable: async (did) => capable.has(did),
		maxAttempts: 3
	});

	const notifications = new Notifier({ db, logger: silentLogger });

	/**
	 * Each account's status as its PDS would answer: active unless a test sets another. Statuses are never fresh, so
	 * `accountStatuses.refresh()` asks again and the directory's queries then leave the inactive ones out.
	 */
	const accountStatus = new Map<string, AccountStatus>();

	/**
	 * The moderation labeler's labels, as it would answer queryLabels about the subjects (accounts, records) asked: none
	 * unless a test adds them. Nothing keeps its answers, so a page asks again each time.
	 */
	const labels: ComAtprotoLabelDefs.Label[] = [];
	const takedowns = takedownLookup(async (subjects) => labels.filter((label) => subjects.includes(label.uri)));

	const accountStatuses = new AccountStatuses({
		lookup: withTakedowns(
			async (did) => accountStatus.get(did) ?? 'active',
			takedowns,
			(did) => [did, profileUri(did)]
		),
		accounts: async () => [...accountStatus.keys()],
		logger: silentLogger,
		freshMs: 0
	});

	/**
	 * The root reads a space only once it's a member, as the space host checks its credential, and only while its host
	 * is up.
	 */
	const assertRootReads = (space: string) => {
		const member = parseSpaceUri(space)?.authority === ROOT || net.spaces.get(space)?.members.get(ROOT)?.read;

		if (!member) throw new Error(`the root is not a member of ${space}`);

		if (net.spacesDown.has(space)) throw new SpaceUnavailableError(space, new XRPCError(502, 'UpstreamFailure'));
	};

	const core: Core = {
		db,
		logger: silentLogger,
		rootDid: ROOT,
		spaces,
		bootstrapAdmins: options.admins ?? [],
		root: async () => net.client(ROOT),
		userClient: async (did) => (capable.has(did) ? net.client(did) : null),
		audit,
		accounts,
		accountStatuses,
		takedowns,
		notify: notifications.notify.bind(notifications),
		watchSpace: async () => {},
		fetchSpaceBlob: async (_space, _repo, cid) => {
			const blob = net.blobs.get(cid);

			if (!blob) throw new Error('missing blob');

			return blob;
		},
		spaceReader: {
			list: async ({ space, collection }) => {
				assertRootReads(space);

				return net.spaceRecords
					.entries()
					.filter(([key]) => key.startsWith(`${space}|`) && key.split('|')[2] === collection)
					.map(([key, record]) => ({ ...record, repo: key.split('|')[1] }))
					.toArray();
			},
			get: async ({ space, repo, collection, rkey }) => {
				assertRootReads(space);

				return net.spaceRecords.get(`${space}|${repo}|${collection}|${rkey}`) ?? null;
			}
		},
		fetchBlob: async (_did, cid) => {
			const blob = net.blobs.get(cid);

			if (!blob) throw new Error('missing blob');

			return blob;
		}
	};

	const sets = new SetService(core, directory);
	const staff = new StaffService(core);
	const flags = new FlagService(core, staff, options.flagOverrides);
	const tracklists = new TracklistService(core);
	const supports = new SupportService(directory, core, silentLogger);

	// Writes are indexed in-process here, so a write that isn't served at once never will be.
	const indexedRepo = new IndexedRepo(directory, silentLogger, 0);

	const profiles = new ProfileService(core, indexedRepo, sets, options.plyr);
	const themes = new ThemeService(core, indexedRepo);
	const planner = new PlannerService(core, profiles);
	const djListings = new DjListings(core, indexedRepo);
	const performers = new PerformerSearch(core, directory, profiles);
	const follows = new FollowService(core, directory, 0);

	const listings = new ListingWriter(
		core,
		flags,
		{
			performer: performerListingSource(db),
			venue: venueListingSource(db),
			party: partyListingSource(db),
			...options.listingSources
		},
		indexedRepo
	);

	// A performer's press kit spaces and booking threads follow the people in its space, so a change to them reaches
	// those spaces too.
	const sharedSpaces: SharedSpaces = new SharedSpaces(core, listings, profiles, (live): Promise<void> =>
		teams.syncSpaces(live)
	);

	const performerRegistry = new PerformerService(core, sharedSpaces, profiles, djListings);

	const teams = new PerformerTeams(
		core,
		performerRegistry,
		sharedSpaces,
		profiles,
		new ManagerSpaces(core, indexedRepo)
	);

	const bookings = new BookingService(
		core,
		new BookingPerformers(core, performerRegistry, profiles, djListings),
		profiles
	);

	const epks = new EpkService(core, teams, indexedRepo, async (identifier) => {
		if (identifier.startsWith('did:')) return identifier;
		throw new Error(`no such handle ${identifier}`);
	});

	const shows = new ShowService(core, performerRegistry, directory, indexedRepo, 0);
	const bookingDetails = new BookingDetailsService(core, performerRegistry);

	/** Each account's handle, as the identity resolver would report it once checked both ways. */
	const handles = new Map<string, string>();

	const verifications = new VerificationService(core, indexedRepo, performerRegistry, {
		resolve: async (did) => ({ handle: handles.get(did) ?? null })
	});

	const spaceJoins = new SpaceJoins(core, sharedSpaces, new RateLimiter(30, 30 / 60));
	const parties = new PartyService(core, sharedSpaces);
	// No OpenStreetMap service: tests that pick places make their own, with a fixture for its answers.
	const osmPlaces = new OsmPlaces({ db, logger: silentLogger, userAgent: 'localnetwork/test' });
	const venues = new VenueService(core, sharedSpaces, new RateLimiter(30, 30 / 60), osmPlaces);
	const venuePlaces = new VenuePlaceSuggestions(core, venues, osmPlaces);

	const venueRules = new VenueRules(core);
	// Tests give a city a point with `points.record`, as the city search does.
	const points = new CityPoints(core, indexedRepo);

	const events = new EventService(
		core,
		sharedSpaces,
		venues,
		venueRules,
		performerRegistry,
		parties,
		profiles,
		points,
		indexedRepo,
		PUBLIC_URL
	);

	const rsvps = new RsvpService(core, directory, PUBLIC_URL, 0);
	const dj = new DjService(indexedRepo, silentLogger);

	/** The links each account proved with Keytrace, or the error reading its proofs fails with. */
	const keytrace = new Map<string, string[] | Error>();

	const unclaimedDjs = new UnclaimedDjs(
		core,
		sharedSpaces,
		indexedRepo,
		async (did, links) => {
			const proven = keytrace.get(did) ?? [];

			if (proven instanceof Error) throw proven;

			return links.filter((link) => proven.includes(link));
		},
		new RateLimiter(30, 30 / 60)
	);

	const requests = new RequestService(core, profiles, djListings, venues, sharedSpaces, unclaimedDjs);

	const heldRecords = new HeldRecords(core, requests, performerRegistry, new RateLimiter(30, 30 / 60));

	await ensureRootSpaces(core);
	await audit.idle();

	const viewer = async (did: string): Promise<Viewer> => {
		const roles = await staff.roles(did);

		return {
			did,
			handle: null,
			roles,
			isAdmin: roles.includes('admin'),
			isStaff: roles.length > 0,
			spacesCapable: capable.has(did)
		};
	};

	/**
	 * Turns `sections` on in `did`'s profile, written to their repo as the profile form would, making one with only a
	 * name when they have none: only a DJ is a performer space's member, and only a promoter sends inquiries or plans.
	 */
	const turnOn = async (did: string, ...sections: Section[]) => {
		const now = new Date().toISOString();

		const record: JsonRecord = net.records.get(`${did}|${COLLECTION.profile}|self`)?.value ?? {
			$type: COLLECTION.profile,
			basics: { name: did },
			createdAt: now,
			updatedAt: now
		};

		const turnedOn = Object.fromEntries(sections.map((section) => [section, record[section] ?? {}]));

		await net
			.client(did)
			.putRecord({ collection: COLLECTION.profile, rkey: 'self', record: { ...record, ...turnedOn } });
	};

	return {
		db,
		net,
		happyView,
		directory,
		core,
		audit,
		accounts,
		accountStatus,
		accountStatuses,
		labels,
		notifications,
		sets,
		requests,
		staff,
		flags,
		bookings,
		planner,
		tracklists,
		supports,
		epks,
		shows,
		bookingDetails,
		follows,
		verifications,
		sharedSpaces,
		spaceJoins,
		heldRecords,
		listings,
		handles,
		indexedRepo,
		profiles,
		themes,
		djListings,
		performers,
		performerRegistry,
		teams,
		venues,
		venuePlaces,
		venueRules,
		points,
		events,
		dj,
		unclaimedDjs,
		keytrace,
		rsvps,
		parties,
		viewer,
		turnOn,
		capable,
		spaces
	};
}
