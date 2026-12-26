import { dirname, join } from 'node:path';
import type { SpaceKind } from '#lib/capabilities.ts';
import type { NotificationChannel, Viewer } from '#lib/types.ts';
import pkg from '../../../package.json' with { type: 'json' };
import { ActorSearch } from './actor-search';
import { AccountStatuses, repoStatusLookup, withTakedowns } from './atproto/account-status';
import { getBlob } from './atproto/blob';
import { type NotifyRegistration, SpaceCredentialManager } from './atproto/credentials';
import { IdentityResolver } from './atproto/identity';
import { grantsSpaces, OAuthService } from './atproto/oauth';
import type { RepoClient } from './atproto/repo-client';
import { RootAccount } from './atproto/root';
import { rootSpaces } from './atproto/spaces';
import { cachedTakedowns, labelerQuery, type TakedownLookup, takedownLookup } from './atproto/takedown-labels';
import { AuditLog } from './audit/log';
import { WebSessions } from './auth/session';
import { dailyBackups } from './backup/backups';
import { ensureRootSpaces } from './bootstrap';
import { type Config, getConfig } from './config';
import type { Core } from './core';
import { type Db, nowIso, openDatabase } from './db';
import { Geocoder } from './geocode';
import { OsmPlaces } from './osm-places';
import { Backfills } from './happyview/backfills';
import { HappyViewClient } from './happyview/client';
import { recordScriptVersions } from './happyview/deployed';
import { INDEX_WAIT_MS, IndexedRepo } from './happyview/indexed';
import { DJ_COLLECTIONS, refreshForScript, refreshTargets } from './happyview/refresh';
import { syncHappyView } from './happyview/sync';
import { provenLinks } from './keytrace/proofs';
import { createLogger, type Logger } from './logger';
import { NotificationChannels } from './notifications/channels';
import { confirmationSender, emailChannel, LogEmailSender, ResendEmailSender } from './notifications/email';
import { Notifier } from './notifications/notifier';
import { dmChannel, LogDmSender, RootDmSender } from './notifications/dm';
import { type ChannelSender, Outbox } from './notifications/outbox';
import { CLIP_BYTES, createClipStore } from './og/clips';
import { PlyrClient } from './plyr';
import { RateLimiter } from './rate-limit';
import { AccountService } from './services/accounts';
import { BookingPerformers } from './services/booking-performers';
import { BookingDetailsService } from './services/booking-details';
import { BookingService } from './services/bookings';
import { BugReportService } from './services/bug-reports';
import { CityPoints } from './services/city-points';
import { DjService } from './services/dj';
import { DjListings } from './services/dj-listings';
import { performerListingSource } from './services/performer-index';
import { partyListingSource } from './services/party-index';
import { PartyService } from './services/parties';
import { venueListingSource } from './services/venue-index';
import { VenuePlaceSuggestions } from './services/venue-place-suggestions';
import { VenueService } from './services/venues';
import { UnclaimedDjs } from './services/unclaimed-djs';
import { VenueRules } from './services/venue-rules';
import { EventService } from './services/events';
import { ManagerSpaces } from './services/manager-spaces';
import { PerformerService } from './services/performer-registry';
import { PerformerTeams } from './services/performer-teams';
import { PerformerSearch } from './services/performers';
import { ProfileService, profileUri } from './services/profiles';
import { ThemeService } from './services/themes';
import { RsvpService } from './services/rsvps';
import { EpkService } from './services/epk';
import { FollowService } from './services/follows';
import { HeldRecords } from './services/held-records';
import { PlannerService } from './services/planner';
import { RecordingService } from './services/recordings';
import { RequestService } from './services/requests';
import { SetService } from './services/sets';
import { type ListingSource, ListingWriter } from './services/listings';
import { SharedSpaces } from './services/shared-spaces';
import { SpaceJoins } from './services/space-joins';
import { ShowService } from './services/shows';
import { FlagService } from './services/flags';
import { StaffService } from './services/staff';
import { SupportService } from './services/supports';
import { TracklistService } from './services/tracklists';
import { VerificationService } from './services/verifications';
import { SpaceSyncer } from './sync/engine';
import { GroupNotices } from './groups/notices';
import { GroupSessions } from './groups/sessions';
import { createProjections } from './sync/projections';
import { byAuthority, SpaceReader } from './sync/space-reader';

export type App = Awaited<ReturnType<typeof createApp>>;

export type CreateAppOptions = {
	config: Config;
	logger?: Logger;
	db?: Db;
	/** Override how user repo clients are obtained (tests sign in with passwords instead of OAuth). */
	userClient?: (did: string) => Promise<RepoClient | null>;
	/** Start polling, audit retries, and directory sync retries. */
	background?: boolean;
	/** What each kind's listing shows, over the acts' own. Parties and venues have no public page yet. */
	listingSources?: Partial<Record<SpaceKind, ListingSource>>;
	/**
	 * Where space hosts send updates, in place of PUBLIC_URL (tests: a host won't call an IP address, and a loopback
	 * PUBLIC_URL has to be one for the OAuth client).
	 */
	notifyEndpoint?: string;
};

/** Wires the whole server side together. Used by SvelteKit hooks and integration tests. */
export async function createApp(options: CreateAppOptions) {
	const { config } = options;
	// Where space hosts send the syncer's and group spaces' notices, or null to register for none.
	const notifyEndpoint = config.syncNotify ? (options.notifyEndpoint ?? config.publicUrl) : null;

	const logger =
		options.logger ?? createLogger({ level: config.logLevel, pretty: config.dev && config.env !== 'test' });

	const db = options.db ?? (await openDatabase(config.databasePath));

	const identity = new IdentityResolver({
		plcUrl: config.plcUrl,
		handleResolverUrl: config.handleResolverUrl,
		allowPrivateNetwork: config.allowPrivateNetwork,
		logger: logger.child({ component: 'identity' })
	});

	const rootAccount = new RootAccount({ ...config.root, db, identity, logger: logger.child({ component: 'root' }) });
	const rootClient = await rootAccount.connect();
	const rootDid = rootAccount.rootDid;
	const spaces = rootSpaces(rootDid);

	const accounts = new AccountService(db, logger.child({ component: 'accounts' }), identity);
	const oauthLogger = logger.child({ component: 'oauth' });
	const oauth = new OAuthService({ config, db, logger: oauthLogger, fetch: identity.serviceApiFetch });
	const userClient = options.userClient ?? ((did: string) => oauth.repoClient(did));

	const audit = new AuditLog({
		db,
		logger: logger.child({ component: 'audit' }),
		auditSpace: () => spaces.audit,
		rootDid: () => rootDid,
		rootClient: async () => rootClient,
		userClient,
		spacesCapable: (did) => accounts.spacesCapable(did),
		maxAttempts: config.auditMaxAttempts
	});

	const groups = new GroupSessions({
		db,
		logger: logger.child({ component: 'groups' }),
		identity,
		audit,
		rootDid,
		client: (group) => oauth.groupClient(group),
		approve: (group, kind) => oauth.approveAsBot(group, kind, (aud, lxm) => rootClient.getServiceAuth(aud, lxm)),
		// Only called on a read, once `groupNotices` below exists.
		notify: (space): Promise<NotifyRegistration | null> => groupNotices.registration(space),
		// Only called on a read, once `flags` below exists. A kill switch that's only ever on for everyone.
		paused: async () => (await flags.evaluate(null)).pauseGroupReads,
		// Only called from its methods, once `accountStatuses` below exists.
		accountStatus: (group) => accountStatuses.status(group)
	});

	const { email } = config;

	const emailSender =
		email.provider === 'resend'
			? new ResendEmailSender({ apiKey: email.apiKey, from: email.from })
			: email.provider === 'log'
				? new LogEmailSender(logger.child({ component: 'email' }))
				: null;

	const notificationChannels = new NotificationChannels({
		db,
		logger: logger.child({ component: 'notifications' }),
		sendConfirmation: emailSender
			? confirmationSender(emailSender, config.publicUrl, logger.child({ component: 'email' }))
			: undefined,
		limits: {
			account: new RateLimiter(5, 5 / 86_400),
			accountAddress: new RateLimiter(3, 3 / 86_400),
			address: new RateLimiter(10, 10 / 86_400),
			all: new RateLimiter(100, 100 / 3600)
		}
	});

	const dmLogger = logger.child({ component: 'dm' });

	const dm =
		config.dm.provider === 'bluesky'
			? new RootDmSender({
					chat: () => rootAccount.chat(config.dm.chatService),
					logger: dmLogger
				})
			: config.dm.provider === 'log'
				? new LogDmSender(dmLogger)
				: null;

	const senders: Partial<Record<NotificationChannel, ChannelSender>> = {};

	if (emailSender) senders.email = emailChannel(emailSender, config.publicUrl);

	if (dm) senders.dm = dmChannel(dm, config.publicUrl);

	const outbox = new Outbox({
		db,
		logger: logger.child({ component: 'outbox' }),
		channels: notificationChannels,
		// The outbox only sends from its timers, which start after `flags` below exists.
		flags: { evaluate: (did) => flags.evaluate(did) },
		senders
	});

	const notifications = new Notifier({ db, logger: logger.child({ component: 'notifications' }), outbox });

	const groupNotices = new GroupNotices({
		db,
		logger: logger.child({ component: 'group-notices' }),
		identity,
		groups,
		notify: notifications.notify.bind(notifications),
		endpoint: notifyEndpoint
	});

	const credentials = new SpaceCredentialManager({
		source: async () => rootClient,
		identity,
		logger: logger.child({ component: 'credentials' }),
		// Only watched spaces register, so a host's notice names a space the syncer has a token for.
		notify: (space) => syncer.registration(space)
	});

	/**
	 * Asks HappyView to re-read a reinstated account's records, which it dropped at the takedown. Nothing tries again
	 * later, so a re-read that's paused, failed, refused or still going after its wait is logged. Staff can run one by
	 * hand, except on the hosted instance, which refuses every one (LOC-1129).
	 */
	const rereadReinstated = async (did: string) => {
		const done = await Promise.all(
			DJ_COLLECTIONS.map((collection) => backfills.backfill(collection, [did]).catch(() => false))
		);

		const unread = DJ_COLLECTIONS.filter((_, index) => !done[index]);

		if (unread.length) logger.warn("a reinstated account's records may not all be back", { did, collections: unread });
	};

	// Takedowns from the moderation labeler: asked afresh with each account's status, and kept for the record pages.
	const takedowns: TakedownLookup = config.moderationLabeler
		? takedownLookup(labelerQuery(identity, config.moderationLabeler))
		: async () => null;

	// Services built after `core` list the directory's accounts, and only from their methods.
	const accountStatuses = new AccountStatuses({
		lookup: withTakedowns(repoStatusLookup(identity), takedowns, (did) => [did, profileUri(did)]),
		accounts: () => performerRegistry.people(),
		logger: logger.child({ component: 'account-status' }),
		reinstated: (did) => void rereadReinstated(did)
	});

	const core: Core = {
		db,
		logger,
		rootDid,
		spaces,
		bootstrapAdmins: config.adminDids,
		root: async () => rootClient,
		userClient,
		audit,
		accounts,
		accountStatuses,
		takedowns: cachedTakedowns(takedowns, logger.child({ component: 'takedowns' })),
		notify: notifications.notify.bind(notifications),
		// Services only call this from their methods, which run after `syncer` below exists.
		watchSpace: async (space) => {
			await syncer.watch(space);
			void syncer.sync(space).catch(() => undefined);
		},
		fetchSpaceBlob: async (space, repoDid, cid) => {
			const repo = await identity.resolve(repoDid);

			const response = await credentials.request({
				space,
				service: repo.pds,
				audience: repoDid,
				nsid: 'com.atproto.space.getBlob',
				params: { space, repo: repoDid, cid }
			});

			const bytes = new Uint8Array(await response.arrayBuffer());

			return { bytes, mimeType: response.headers.get('content-type') ?? 'application/octet-stream' };
		},
		spaceReader: byAuthority(
			rootDid,
			new SpaceReader({ credentials, identity, logger: logger.child({ component: 'space-reader' }) }),
			groups
		),
		fetchBlob: async (did, cid, maxBytes) => {
			const { pds } = await identity.resolve(did);
			const response = await getBlob(identity.serviceApiFetch, { pds, did, cid, signal: AbortSignal.timeout(15_000) });

			if (!response.ok) throw new Error(`getBlob ${cid}: HTTP ${response.status}`);

			if (Number(response.headers.get('content-length') ?? 0) > maxBytes) throw new Error(`blob ${cid} is too large`);
			const bytes = new Uint8Array(await response.arrayBuffer());

			if (bytes.length > maxBytes) throw new Error(`blob ${cid} is too large`);

			return { bytes, mimeType: response.headers.get('content-type') ?? 'application/octet-stream' };
		}
	};

	const happyView = new HappyViewClient(config.happyView);
	const staff = new StaffService(core);
	const flags = new FlagService(core, staff, config.flagOverrides);

	if (Object.keys(config.flagOverrides).length > 0)
		logger.warn('flags forced by FLAG_OVERRIDES', { flags: config.flagOverrides });
	const backfills = new Backfills(happyView, logger.child({ component: 'backfills' }), flags);
	const plyr = new PlyrClient(logger.child({ component: 'plyr' }));
	const sets = new SetService(core, happyView, backfills);
	const tracklists = new TracklistService(core);
	// Next to the database, on the volume.

	const clips = createClipStore({
		dir: join(dirname(config.databasePath), 'og-clips'),
		budget: CLIP_BYTES,
		logger: logger.child({ component: 'og-clips' })
	});

	const indexedRepo = new IndexedRepo(happyView, logger.child({ component: 'indexed-repo' }), INDEX_WAIT_MS, flags);
	const dj = new DjService(indexedRepo, logger.child({ component: 'dj' }));
	const profiles = new ProfileService(core, indexedRepo, sets, plyr);
	const themes = new ThemeService(core, indexedRepo);
	const planner = new PlannerService(core, profiles);
	const djListings = new DjListings(core, indexedRepo);
	const performers = new PerformerSearch(core, happyView, profiles);
	const supports = new SupportService(happyView, core, logger.child({ component: 'supports' }));
	const follows = new FollowService(core, happyView, INDEX_WAIT_MS, flags);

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

	const recordings = new RecordingService(
		indexedRepo,
		plyr,
		async (did) => (await accountStatuses.status(did)) === 'active' && (await performerRegistry.isPerformer(did)),
		logger.child({ component: 'recordings' })
	);

	const epks = new EpkService(core, teams, indexedRepo, (identifier) => identity.resolveIdentifier(identifier));

	const shows = new ShowService(core, performerRegistry, happyView, indexedRepo, INDEX_WAIT_MS, flags);
	const bookingDetails = new BookingDetailsService(core, performerRegistry);
	const verifications = new VerificationService(core, indexedRepo, performerRegistry, identity);

	const limits = {
		login: new RateLimiter(10, 10 / 60),
		write: new RateLimiter(30, 30 / 60),
		flags: new RateLimiter(60, 1),
		search: new RateLimiter(60, 2),
		/** Profile addresses that name no account, each of which may have sent the app to resolve a stranger's name. */
		profileMisses: new RateLimiter(30, 30 / 600),
		/** Turning email or DMs on, or checking again, which asks other services each time. */
		optIn: new RateLimiter(5, 5 / 600),
		testSend: new RateLimiter(3, 3 / 3600)
	};

	const spaceJoins = new SpaceJoins(core, sharedSpaces, limits.write);
	const parties = new PartyService(core, sharedSpaces);
	// How this server names itself to the services it asks, with the project's address as the contact.
	const userAgent = `localnetwork/${pkg.version} (+https://localnetwork.computer)`;

	const osmPlaces = new OsmPlaces({
		db,
		logger: logger.child({ component: 'osm-places' }),
		...config.osmPlaces,
		userAgent
	});

	const venues = new VenueService(core, sharedSpaces, limits.write, osmPlaces);
	const venuePlaces = new VenuePlaceSuggestions(core, venues, osmPlaces);
	const venueRules = new VenueRules(core);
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
		config.publicUrl
	);

	const rsvps = new RsvpService(core, happyView, config.publicUrl, INDEX_WAIT_MS, flags);

	const unclaimedDjs = new UnclaimedDjs(
		core,
		sharedSpaces,
		indexedRepo,
		(did, links) => provenLinks({ repos: indexedRepo, identity }, did, links, { strict: true }),
		limits.write
	);

	const requests = new RequestService(core, profiles, djListings, venues, sharedSpaces, unclaimedDjs);

	const heldRecords = new HeldRecords(core, requests, performerRegistry, limits.write);

	const bugReports = new BugReportService({
		space: config.userinputSpace,
		rootDid,
		indexed: indexedRepo,
		userClient,
		accounts,
		logger: logger.child({ component: 'bug-reports' })
	});

	const syncer: SpaceSyncer = new SpaceSyncer({
		db,
		logger: logger.child({ component: 'sync' }),
		identity,
		credentials,
		onChange: createProjections({
			core,
			audit,
			requests,
			staff,
			flags,
			bookings,
			epks,
			sharedSpaces,
			listings
		}),
		onSpaceDropped: async (space) => {
			await bookings.forget(space);
			await sharedSpaces.forget(space);
		},
		notifyEndpoint
	});

	const sessions = new WebSessions(db, config.sessionDays);

	const geocoder = new Geocoder({
		db,
		logger: logger.child({ component: 'geocode' }),
		provider: config.geocoder,
		userAgent,
		points
	});

	const backups = config.backup
		? dailyBackups({
				databasePath: config.databasePath,
				settings: config.backup,
				logger: logger.child({ component: 'backup' })
			})
		: undefined;

	const actorSearch = new ActorSearch({
		logger: logger.child({ component: 'actor-search' }),
		service: config.actorSearch,
		userAgent
	});

	const timers: NodeJS.Timeout[] = [];
	let bootstrapped = false;
	/** How the last directory sync went. Stays null when this app doesn't manage HappyView. */
	let directorySync: { at: string; error: string | null } | null = null;

	const every = <T>(ms: number, task: () => Promise<T>, name: string) => {
		let running = false;

		const timer = setInterval(() => {
			if (running) return;
			running = true;
			void logger
				.job(name, () => task().catch((error) => logger.warn('background task failed', { err: error, task: name })))
				.finally(() => {
					running = false;
				});
		}, ms);

		timer.unref();
		timers.push(timer);
	};

	/**
	 * Whether `flag`, a kill switch for background work that's only ever on for everyone, has paused `round`. It notes
	 * the skip, so staff can see the switch working.
	 */
	const paused = async (flag: 'pauseBackfills' | 'pauseReconcilers', round: string) => {
		const on = (await flags.evaluate(null))[flag];

		if (on) logger.info('paused by a flag', { flag, round });

		return on;
	};

	/** Runs one of the rounds that fix drift in the root's repo, unless pauseReconcilers is on. */
	const reconcile = async <T>(round: string, work: () => Promise<T>) => {
		if (!(await paused('pauseReconcilers', round))) await work();
	};

	const app = {
		config,
		logger,
		db,
		identity,
		rootAccount,
		rootDid,
		spaces,
		core,
		oauth,
		groups,
		groupNotices,
		credentials,
		syncer,
		happyView,
		indexedRepo,
		backfills,
		audit,
		accounts,
		accountStatuses,
		notifications,
		notificationChannels,
		outbox,
		/** Bluesky DMs from the root, or null when this site doesn't send them. */
		dm,
		sets,
		requests,
		staff,
		flags,
		bookings,
		planner,
		tracklists,
		clips,
		dj,
		profiles,
		themes,
		djListings,
		performers,
		performerRegistry,
		teams,
		venues,
		venuePlaces,
		venueRules,
		events,
		unclaimedDjs,
		rsvps,
		parties,
		recordings,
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
		bugReports,
		sessions,
		geocoder,
		points,
		osmPlaces,
		actorSearch,
		limits,

		/**
		 * The account behind a web session, or null when it has to sign in again: it was granted
		 * everything the app asked for at the time, but the app has since asked for more, and
		 * restoring the OAuth session doesn't check that.
		 */
		async viewer(did: string): Promise<Viewer | null> {
			const [account, roles] = await Promise.all([accounts.get(did), staff.roles(did)]);

			if (account?.spacesCapable === 1 && !grantsSpaces(account.grantedScope, did, rootDid)) return null;

			return {
				did,
				handle: account?.handle ?? null,
				roles,
				isAdmin: roles.includes('admin'),
				isStaff: roles.length > 0,
				spacesCapable: account?.spacesCapable === 1
			};
		},

		get directorySync() {
			return directorySync;
		},

		/** How the database's backups are going. Null when no bucket is set, so the app takes none. */
		get backupStatus() {
			return backups?.status() ?? null;
		},

		/**
		 * Asks HappyView to re-read the root's public records, then each performer's shows and (once per record script
		 * version) the older records the site reads from other repos, when there's an API key. A failure is logged and kept
		 * for the System page rather than thrown: the rest of the app works without the directory.
		 */
		async syncDirectory() {
			if (!config.happyView.apiKey) return;

			try {
				const unread = await syncHappyView(happyView, rootDid);

				if (unread.length)
					logger.info("HappyView re-reads none of the root's records of these collections, so its crawl brings them", {
						collections: unread
					});
				logger.info('synced the HappyView directory');
				directorySync = { at: nowIso(), error: null };
				// In the background: the shows Jetstream missed don't hold the app up.
				void logger.job('reindex-shows', async () => {
					try {
						if (!(await paused('pauseBackfills', 'reindex-shows'))) await shows.reindexPerformers();
					} catch (error) {
						logger.warn('could not re-read shows', { err: error });
					}
				});
				await app.refreshRecords();
			} catch (error) {
				logger.error('could not sync the HappyView directory', { err: error });
				directorySync = { at: nowIso(), error: error instanceof Error ? error.message : String(error) };
			}
		},

		/**
		 * Asks HappyView to re-read, once for each version of each collection's record script it serves, the older records
		 * the site reads from other repos (refreshTargets), with the follows of the accounts press kits' audience checks
		 * read. A failure is logged and tried again on the next round, without marking the directory sync failed.
		 * pauseBackfills skips it; a script whose version changed gets its re-reads on a round once it's off.
		 */
		async refreshRecords() {
			if (!config.happyView.apiKey || (await paused('pauseBackfills', 'refresh-records'))) return;
			let versions: Map<string, string>;

			try {
				const [scripts, modules] = await Promise.all([happyView.scripts(), happyView.modules()]);
				versions = recordScriptVersions(scripts, modules);
			} catch (error) {
				logger.warn("could not read HappyView's record scripts", { err: error });

				return;
			}

			const refreshes = refreshTargets(rootDid, {
				djs: () => performerRegistry.people(),
				followReaders: () => epks.followReaders(),
				userinputSpace: config.userinputSpace
			});

			for (const refresh of refreshes) {
				const version = versions.get(refresh.collection);

				if (!version) {
					logger.warn('HappyView serves no record script for a collection the app re-reads', {
						collection: refresh.collection
					});
					continue;
				}

				try {
					await refreshForScript(core, happyView, { ...refresh, version });
				} catch (error) {
					logger.warn('could not have HappyView re-read older records', { err: error, collection: refresh.collection });
				}
			}
		},

		/** Ensures root spaces and starts syncing. Safe to call more than once. */
		async bootstrap() {
			const watched = await ensureRootSpaces(core);

			for (const space of watched) await syncer.watch(space);
			await reconcile('staff-spaces', () => staff.reconcileMembership());
			await reconcile('shared-spaces', () => sharedSpaces.reconcile());
			bootstrapped = true;
			await syncer.syncAll();
			// After the sync, so the index has every space's people, and the requests and grants left in press kit spaces.
			await reconcile('listings', () => listings.reconcile());
			// Not paused by pauseReconcilers: it only reads the root's blocks into the index, and an index left empty
			// after a restore would show blocked promoters as confirmed (ADR 0014).
			await venues.reconcileBlocks();
			await unclaimedDjs.reconcile();
			// After the blocks, which decide which events are listed.
			await reconcile('calendar-copies', () => events.reconcileCalendarCopies());
		},

		start() {
			every(config.syncPollIntervalMs, () => (bootstrapped ? syncer.syncAll() : app.bootstrap()), 'sync');
			every(15_000, () => audit.processPending(), 'audit-retry');
			// Retries a failed directory sync, so a HappyView that was down at boot still re-reads the root's records,
			// and the older records until HappyView has re-read them all for the record scripts it serves.
			every(
				config.syncPollIntervalMs,
				async () => {
					if (directorySync?.error) await app.syncDirectory();
					else if (directorySync) await app.refreshRecords();
				},
				'directory-sync'
			);
			every(
				60 * 60_000,
				async () => {
					const cutoff = new Date(Date.now() - 60 * 60_000).toISOString();
					await db.deleteFrom('oauthState').where('updatedAt', '<', cutoff).execute();
				},
				'oauth-state-cleanup'
			);
			// The rounds through calendar-copies fix drift in the root's repo, and pauseReconcilers skips them.
			// Finishes failed removals from the staff spaces, sooner than the rest because of what those spaces hold. Costs one
			// listSpaceRecords and four listMembers on the root's own PDS, and writes only where something drifted.
			every(5 * 60_000, () => reconcile('staff-spaces', () => staff.reconcileMembership()), 'staff-spaces');
			// Finishes member updates of performers', parties' and venues' spaces that failed part way: a listSpaces per
			// kind, then one listRecords and one listMembers per space, all on the root's own PDS.
			every(60 * 60_000, () => reconcile('shared-spaces', () => sharedSpaces.reconcile()), 'shared-spaces');
			// Rewrites listings that drifted from their spaces: one listRecords of the root's listings, and writes only
			// where one differs.
			every(60 * 60_000, () => reconcile('listings', () => listings.reconcile()), 'listings');
			// Indexes the root's unclaimed DJs for the lineup picker and drops ones that are gone: one listRecords of the
			// root's own repo. It writes nothing there, so pauseReconcilers leaves it running.
			every(60 * 60_000, () => unclaimedDjs.reconcile(), 'unclaimed-djs');
			// Takes down the calendar copies of events whose night ended while they waited for the venue, and fixes any that
			// drifted: one listRecords of the root's own repo and one read of each party's events from its space, and writes
			// only where a copy differs.
			every(60 * 60_000, () => reconcile('calendar-copies', () => events.reconcileCalendarCopies()), 'calendar-copies');
			// Indexes the root's venue blocks and drops ones that are gone: one listRecords of the root's own repo. It writes
			// nothing there, so pauseReconcilers leaves it running.
			every(60 * 60_000, () => venues.reconcileBlocks(), 'venue-blocks');
			every(60 * 60_000, () => Promise.all([notifications.prune(), outbox.prune()]), 'inbox-retention');
			every(15_000, () => outbox.processDue(), 'notification-delivery');
			void logger.job('notification-recovery', () =>
				outbox
					.recover()
					.then(() => outbox.processDue())
					.catch((error) => logger.warn('could not resume notification delivery', { err: error }))
			);

			// The database's daily backup: now, if today's is missing, then on the first round after midnight UTC.
			if (backups) {
				void logger.job('db-backup', () => backups.runIfDue());
				every(60 * 60_000, () => backups.runIfDue(), 'db-backup');
			}
		},

		async stop() {
			for (const timer of timers) clearInterval(timer);
			backups?.close();
			outbox.stop();
			await Promise.all([audit.idle(), outbox.idle()]);
			await db.destroy();
		}
	};

	await logger.job('directory-sync', () => app.syncDirectory());

	if (options.background) {
		void logger.job('bootstrap', () =>
			app
				.bootstrap()
				.catch((error) => logger.error('bootstrap failed; will keep retrying in the background', { err: error }))
		);
		app.start();
	}

	return app;
}

let instance: Promise<App> | undefined;

/** The process-wide app, created on first use. A failed start is retried on the next call. */
export function getApp(): Promise<App> {
	instance ??= createApp({ config: getConfig(), background: true }).catch((error) => {
		instance = undefined;
		throw error;
	});

	return instance;
}
