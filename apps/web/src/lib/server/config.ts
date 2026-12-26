import { BSKY_LABELER_DID } from '@atproto/api';
import { isPrivateJwk, type Jwk, jwkSchema } from '@atproto/oauth-client-node';
import { z } from 'zod';
import { USERINPUT } from '#lib/bug-report.ts';
import { TERN } from './actor-search.ts';
import { parsePublicRecordUri } from './atproto/spaces.ts';
import { type BackupSettings, backupVariables, backupSettings, DEFAULT_DATABASE_PATH } from './backup/config.ts';
import { loadEnvFiles } from './env-files.ts';

const booleanString = z.enum(['true', 'false', '1', '0', 'yes', 'no']).optional();

const intString = (fallback: number, min: number, max = Number.MAX_SAFE_INTEGER) =>
	z
		.string()
		.optional()
		.transform((value, ctx) => {
			if (value === undefined || value === '') return fallback;
			const parsed = Number(value);

			if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
				ctx.addIssue({ code: 'custom', message: `must be an integer from ${min} to ${max}` });

				return z.NEVER;
			}

			return parsed;
		});

const didList = z
	.string()
	.optional()
	.transform((value, ctx) => {
		const items = (value ?? '')
			.split(',')
			.map((item) => item.trim())
			.filter(Boolean);

		for (const item of items) {
			if (!item.startsWith('did:')) {
				ctx.addIssue({ code: 'custom', message: `"${item}" is not a DID` });

				return z.NEVER;
			}
		}

		return items;
	});

/** `key=on,other=off`: flags forced on or off on this server, whatever their records say. */
const flagOverrides = z
	.string()
	.optional()
	.transform((value, ctx) => {
		const overrides: Record<string, boolean> = {};

		for (const item of (value ?? '')
			.split(',')
			.map((part) => part.trim())
			.filter(Boolean)) {
			const [key, state, ...rest] = item.split('=');

			if (!key || (state !== 'on' && state !== 'off') || rest.length > 0) {
				ctx.addIssue({ code: 'custom', message: `"${item}" is not key=on or key=off` });

				return z.NEVER;
			}

			overrides[key] = state === 'on';
		}

		return overrides;
	});

const absoluteUrl = z.url().transform((value) => value.replace(/\/+$/, ''));

/**
 * The OAuth client's signing key, a private JWK as JSON. The problem it reports never quotes the value, which is
 * secret, so it doesn't say what JSON.parse or the schema found.
 */
const privateJwk = z
	.string()
	.optional()
	.transform((value, ctx) => {
		if (!value) return undefined;

		let json: unknown;

		try {
			json = JSON.parse(value);
		} catch {
			json = undefined;
		}

		const parsed = jwkSchema.safeParse(json);

		if (!parsed.success || !isPrivateJwk(parsed.data)) {
			ctx.addIssue({ code: 'custom', message: 'must be a private JWK, as JSON' });

			return z.NEVER;
		}

		return parsed.data;
	});

/** A userinput.app space's at:// URI. Left empty, it reads as unset. */
const userinputSpace = z
	.string()
	.optional()
	.transform((value) => value || undefined)
	.pipe(
		z
			.string()
			.refine(
				(uri) => parsePublicRecordUri(uri)?.collection === USERINPUT.space,
				'must be at://<did>/app.userinput.space/<rkey>'
			)
			.optional()
	);

const envSchema = z.object({
	NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
	PUBLIC_URL: absoluteUrl.default('http://127.0.0.1:5173'),
	DATABASE_PATH: z.string().min(1).default(DEFAULT_DATABASE_PATH),
	LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).optional(),
	ROOT_IDENTIFIER: z.string().min(1, 'set ROOT_IDENTIFIER to the root account handle or DID'),
	ROOT_PASSWORD: z.string().min(1, 'set ROOT_PASSWORD to the root account password (not an app password)'),
	ROOT_SERVICE: absoluteUrl.optional(),
	ADMIN_DIDS: didList,
	PLC_URL: absoluteUrl.default('https://plc.directory'),
	HANDLE_RESOLVER_URL: absoluteUrl.optional(),
	HAPPYVIEW_URL: z.string('set HAPPYVIEW_URL to the HappyView instance that indexes the directory').pipe(absoluteUrl),
	HAPPYVIEW_API_KEY: z.string().min(1).optional(),
	HAPPYVIEW_CLIENT_KEY: z.string().min(1).optional(),
	HAPPYVIEW_CLIENT_SECRET: z.string().min(1).optional(),
	USERINPUT_SPACE: userinputSpace,
	SERVICE_DID: z.string().startsWith('did:').optional(),
	SYNC_POLL_INTERVAL_MS: intString(60_000, 1_000),
	SYNC_NOTIFY: booleanString,
	GEOCODER: z.enum(['open-meteo', 'nominatim', 'none']).default('open-meteo'),
	ACTOR_SEARCH: z.union([z.literal('none'), absoluteUrl]).default(TERN),
	MODERATION_LABELER: z.union([z.literal('none'), z.string().startsWith('did:')]).default(BSKY_LABELER_DID),
	/** Photon, for the venue picker's OpenStreetMap search, and Nominatim, to fill a picked place. none turns both off. */
	PHOTON_URL: z.union([z.literal('none'), absoluteUrl]).default('https://photon.komoot.io'),
	NOMINATIM_URL: z.union([z.literal('none'), absoluteUrl]).default('https://nominatim.openstreetmap.org'),
	ALLOW_PRIVATE_NETWORK: booleanString,
	AUDIT_MAX_ATTEMPTS: intString(12, 1, 100),
	SESSION_DAYS: intString(30, 1, 365),
	OAUTH_PRIVATE_KEY: privateJwk,
	EMAIL_PROVIDER: z.enum(['resend', 'log', 'none']).optional(),
	RESEND_API_KEY: z.string().min(1).optional(),
	EMAIL_FROM: z.string().min(1).optional(),
	DM_PROVIDER: z.enum(['bluesky', 'log', 'none']).optional(),
	CHAT_SERVICE_DID: z.string().startsWith('did:').default('did:web:api.bsky.chat'),
	FLAG_OVERRIDES: flagOverrides,
	...backupVariables
});

export type Config = {
	env: 'development' | 'production' | 'test';
	dev: boolean;
	publicUrl: string;
	databasePath: string;
	logLevel: string;
	root: { identifier: string; password: string; service?: string };
	adminDids: string[];
	plcUrl: string;
	handleResolverUrl?: string;
	/**
	 * The HappyView instance that indexes the directory. With an API key, the app has it re-read the root's repo at boot.
	 * With an API client, its directory queries count as that client's, which an instance that refuses anonymous XRPC
	 * calls needs.
	 */
	happyView: { url: string; apiKey?: string; client?: { key: string; secret: string } };
	/** The userinput.app space signed-in people post bug reports to. Unset, every report goes to GitHub instead. */
	userinputSpace?: string;
	/** did:web identity of this app, the audience of the service auth it accepts. */
	serviceDid: string;
	syncPollIntervalMs: number;
	/** Whether space hosts send this app their spaces' updates at `publicUrl`, so it hears of them before its next poll. */
	syncNotify: boolean;
	geocoder: 'open-meteo' | 'nominatim' | 'none';
	/** Photon and Nominatim's addresses, for the venue picker; unset turns its OpenStreetMap search off. */
	osmPlaces: { photon?: string; nominatim?: string };
	/** The service every account field's typeahead searches, or undefined for none. */
	actorSearch?: string;
	/** The labeler whose takedowns hide accounts and records from public pages, or undefined for none. */
	moderationLabeler?: string;
	allowPrivateNetwork: boolean;
	auditMaxAttempts: number;
	sessionDays: number;
	/**
	 * The key the OAuth client signs its token requests with, which makes it a confidential client (sessions past two
	 * weeks). Unset, or on a loopback PUBLIC_URL, it signs in as a public client.
	 */
	oauthKey?: Readonly<Jwk>;
	/**
	 * How inbox items go out by email: Resend's API, the log (development, so nothing leaves the machine), or not at
	 * all, in which case the settings page says email isn't set up here.
	 */
	email: { provider: 'resend'; apiKey: string; from: string } | { provider: 'log' | 'none'; from: string };
	/**
	 * How inbox items go out as Bluesky DMs from the root account: through Bluesky chat (`chatService`), the log
	 * (development, which has no chat service), or not at all. Off in production until set, since Bluesky's relay and
	 * AppView have to know the root account first.
	 */
	dm: { provider: 'bluesky' | 'log' | 'none'; chatService: string };
	/** The bucket the database is backed up to each day. Unset, the app takes no backups. */
	backup?: BackupSettings;
	/** Flags forced on (true) or off for every request to this server. Development and tests only. */
	flagOverrides: Record<string, boolean>;
};

/**
 * did:web for a service at `publicUrl`: its host, percent-encoded, which for a hostname and port is the port's colon,
 * as atproto's `did::web` writes it. For this deployment loopback IPs become `localhost`, the only host did:web
 * resolvers fetch over plain HTTP (for local development). A group host names itself from its address as written
 * (`localhostLoopback: false`): group-host's config.rs passes PUBLIC_URL's host to `did::web` unchanged.
 */
export function serviceDidFor(publicUrl: string | URL, { localhostLoopback = true } = {}): string {
	const url = new URL(publicUrl);
	const loopback = localhostLoopback && (url.hostname === '127.0.0.1' || url.hostname === '[::1]');
	const host = loopback ? `localhost${url.port ? `:${url.port}` : ''}` : url.host;

	return `did:web:${encodeURIComponent(host)}`;
}

function emailConfig(value: z.output<typeof envSchema>, dev: boolean): Config['email'] {
	const provider = value.EMAIL_PROVIDER ?? (dev ? 'log' : value.RESEND_API_KEY ? 'resend' : 'none');
	const from = value.EMAIL_FROM ?? `Local Network <inbox@${new URL(value.PUBLIC_URL).hostname}>`;

	if (provider !== 'resend') return { provider, from };

	if (!value.RESEND_API_KEY) {
		throw new Error('Invalid configuration:\n  RESEND_API_KEY: set it to send email through Resend');
	}

	return { provider, apiKey: value.RESEND_API_KEY, from };
}

export function loadConfig(env: Record<string, string | undefined>): Config {
	const parsed = envSchema.safeParse(env);

	if (!parsed.success) {
		const problems = parsed.error.issues.map((issue) => `  ${issue.path.join('.')}: ${issue.message}`);
		throw new Error(`Invalid configuration:\n${problems.join('\n')}`);
	}

	const value = parsed.data;
	const dev = value.NODE_ENV !== 'production';

	// Overrides change what every visitor sees with no record or audit entry, so production refuses them.
	if (!dev && Object.keys(value.FLAG_OVERRIDES).length > 0) {
		throw new Error(
			'Invalid configuration:\n  FLAG_OVERRIDES: only for development and tests, so unset it in production'
		);
	}

	const { HAPPYVIEW_CLIENT_KEY: clientKey, HAPPYVIEW_CLIENT_SECRET: clientSecret } = value;

	// HappyView only counts a server's calls as its client's when they carry the secret too.
	if (Boolean(clientKey) !== Boolean(clientSecret)) {
		throw new Error('Invalid configuration:\n  HAPPYVIEW_CLIENT_KEY: set it and HAPPYVIEW_CLIENT_SECRET together');
	}

	const isHttps = value.PUBLIC_URL.startsWith('https:');
	const serviceDid = value.SERVICE_DID ?? serviceDidFor(value.PUBLIC_URL);

	const truthy = (input: string | undefined, fallback: boolean) =>
		input === undefined ? fallback : ['true', '1', 'yes'].includes(input);

	return {
		env: value.NODE_ENV,
		dev,
		publicUrl: value.PUBLIC_URL,
		databasePath: value.DATABASE_PATH,
		logLevel: value.LOG_LEVEL ?? (value.NODE_ENV === 'test' ? 'silent' : dev ? 'debug' : 'info'),
		root: {
			identifier: value.ROOT_IDENTIFIER,
			password: value.ROOT_PASSWORD,
			service: value.ROOT_SERVICE
		},
		adminDids: value.ADMIN_DIDS,
		plcUrl: value.PLC_URL,
		handleResolverUrl: value.HANDLE_RESOLVER_URL,
		happyView: {
			url: value.HAPPYVIEW_URL,
			apiKey: value.HAPPYVIEW_API_KEY,
			client: clientKey && clientSecret ? { key: clientKey, secret: clientSecret } : undefined
		},
		userinputSpace: value.USERINPUT_SPACE,
		serviceDid,
		syncPollIntervalMs: value.SYNC_POLL_INTERVAL_MS,
		syncNotify: truthy(value.SYNC_NOTIFY, isHttps || dev),
		geocoder: value.GEOCODER,
		osmPlaces: {
			...(value.PHOTON_URL !== 'none' && { photon: value.PHOTON_URL }),
			...(value.NOMINATIM_URL !== 'none' && { nominatim: value.NOMINATIM_URL })
		},
		actorSearch: value.ACTOR_SEARCH === 'none' ? undefined : value.ACTOR_SEARCH,
		moderationLabeler: value.MODERATION_LABELER === 'none' ? undefined : value.MODERATION_LABELER,
		allowPrivateNetwork: truthy(value.ALLOW_PRIVATE_NETWORK, dev),
		auditMaxAttempts: value.AUDIT_MAX_ATTEMPTS,
		sessionDays: value.SESSION_DAYS,
		oauthKey: value.OAUTH_PRIVATE_KEY,
		email: emailConfig(value, dev),
		dm: { provider: value.DM_PROVIDER ?? (dev ? 'log' : 'none'), chatService: value.CHAT_SERVICE_DID },
		backup: backupSettings(value),
		flagOverrides: value.FLAG_OVERRIDES
	};
}

let cached: Config | undefined;

/** Loads the env files (in development) and parses the result once per process. */
export function getConfig(): Config {
	if (cached) return cached;

	loadEnvFiles();
	cached = loadConfig(process.env);

	return cached;
}
