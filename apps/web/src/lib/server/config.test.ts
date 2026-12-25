import { JoseKey } from '@atproto/oauth-client-node';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadConfig, serviceDidFor } from './config';

/** Stands in for a secret value, which an error must never repeat. */
const SECRET = 's3cret-key-material';

const base = {
	ROOT_IDENTIFIER: 'localnetwork.computer',
	ROOT_PASSWORD: 'secret',
	HAPPYVIEW_URL: 'https://happyview.example/'
};

describe('loadConfig', () => {
	it('applies development defaults', () => {
		const config = loadConfig(base);
		expect(config).toMatchObject({
			env: 'development',
			dev: true,
			publicUrl: 'http://127.0.0.1:5173',
			serviceDid: 'did:web:localhost%3A5173',
			allowPrivateNetwork: true,
			syncNotify: true,
			logLevel: 'debug',
			adminDids: [],
			happyView: { url: 'https://happyview.example', apiKey: undefined }
		});
	});

	it('locks production down', () => {
		const config = loadConfig({
			...base,
			NODE_ENV: 'production',
			PUBLIC_URL: 'https://ln.example/',
			ADMIN_DIDS: 'did:plc:a, did:plc:b'
		});

		expect(config).toMatchObject({
			dev: false,
			publicUrl: 'https://ln.example',
			serviceDid: 'did:web:ln.example',
			allowPrivateNetwork: false,
			logLevel: 'info',
			adminDids: ['did:plc:a', 'did:plc:b']
		});
	});

	it('reads flag overrides in development and refuses to start with them in production', () => {
		expect(loadConfig(base).flagOverrides).toEqual({});
		expect(loadConfig({ ...base, FLAG_OVERRIDES: 'parityCanary=on, newPlanner=off,' }).flagOverrides).toEqual({
			parityCanary: true,
			newPlanner: false
		});
		expect(() => loadConfig({ ...base, FLAG_OVERRIDES: 'parityCanary=yes' })).toThrow(
			'FLAG_OVERRIDES: "parityCanary=yes" is not key=on or key=off'
		);
		expect(() => loadConfig({ ...base, NODE_ENV: 'production', FLAG_OVERRIDES: 'parityCanary=on' })).toThrow(
			'FLAG_OVERRIDES: only for development and tests'
		);
		expect(loadConfig({ ...base, NODE_ENV: 'production', FLAG_OVERRIDES: '' }).flagOverrides).toEqual({});
	});

	it('logs email in development, and sends it in production only through Resend with a key', () => {
		const production = { ...base, NODE_ENV: 'production', PUBLIC_URL: 'https://ln.example' };

		expect(loadConfig(base).email).toEqual({ provider: 'log', from: 'Local Network <inbox@127.0.0.1>' });
		expect(loadConfig(production).email).toEqual({ provider: 'none', from: 'Local Network <inbox@ln.example>' });
		expect(loadConfig({ ...production, RESEND_API_KEY: 're_1', EMAIL_FROM: 'LN <hi@ln.example>' }).email).toEqual({
			provider: 'resend',
			apiKey: 're_1',
			from: 'LN <hi@ln.example>'
		});
		expect(loadConfig({ ...base, EMAIL_PROVIDER: 'none', RESEND_API_KEY: 're_1' }).email.provider).toBe('none');
		expect(() => loadConfig({ ...base, EMAIL_PROVIDER: 'resend' })).toThrow(/RESEND_API_KEY/);
	});

	it('logs DMs in development, and sends them through Bluesky chat only once set', () => {
		expect(loadConfig(base).dm).toEqual({ provider: 'log', chatService: 'did:web:api.bsky.chat' });
		expect(loadConfig({ ...base, NODE_ENV: 'production' }).dm.provider).toBe('none');
		expect(loadConfig({ ...base, DM_PROVIDER: 'bluesky', CHAT_SERVICE_DID: 'did:web:chat.test' }).dm).toEqual({
			provider: 'bluesky',
			chatService: 'did:web:chat.test'
		});
	});

	it('reports every problem at once', () => {
		expect(() => loadConfig({ ADMIN_DIDS: 'alice', SYNC_POLL_INTERVAL_MS: '5' })).toThrow(
			/ROOT_IDENTIFIER[\s\S]*ROOT_PASSWORD[\s\S]*ADMIN_DIDS[\s\S]*HAPPYVIEW_URL[\s\S]*SYNC_POLL_INTERVAL_MS/
		);
	});

	it('parses booleans and integers', () => {
		const config = loadConfig({
			...base,
			SYNC_NOTIFY: 'no',
			ALLOW_PRIVATE_NETWORK: '0',
			AUDIT_MAX_ATTEMPTS: '5',
			SESSION_DAYS: '7',
			HAPPYVIEW_API_KEY: 'hv_key'
		});

		expect(config).toMatchObject({
			syncNotify: false,
			allowPrivateNetwork: false,
			auditMaxAttempts: 5,
			sessionDays: 7,
			happyView: { apiKey: 'hv_key' }
		});
	});

	it('takes a HappyView API client as its key and secret together', () => {
		expect(loadConfig(base).happyView.client).toBeUndefined();
		expect(
			loadConfig({ ...base, HAPPYVIEW_CLIENT_KEY: 'hvc_key', HAPPYVIEW_CLIENT_SECRET: 'hvs_secret' }).happyView.client
		).toEqual({ key: 'hvc_key', secret: 'hvs_secret' });
		expect(() => loadConfig({ ...base, HAPPYVIEW_CLIENT_KEY: 'hvc_key' })).toThrow(/HAPPYVIEW_CLIENT_SECRET/);
		expect(() => loadConfig({ ...base, HAPPYVIEW_CLIENT_SECRET: 'hvs_secret' })).toThrow(/HAPPYVIEW_CLIENT_SECRET/);
	});

	it('takes the OAuth signing key as a private JWK, refusing anything else without quoting it', async () => {
		const key = await JoseKey.generate(['ES256'], 'web-test');
		const problem = 'OAUTH_PRIVATE_KEY: must be a private JWK, as JSON';

		expect(loadConfig(base).oauthKey).toBeUndefined();
		expect(loadConfig({ ...base, OAUTH_PRIVATE_KEY: '' }).oauthKey).toBeUndefined();
		expect(loadConfig({ ...base, OAUTH_PRIVATE_KEY: JSON.stringify(key.privateJwk) }).oauthKey).toEqual(key.privateJwk);

		for (const value of [JSON.stringify(key.publicJwk), `{"d":"${SECRET}"`, SECRET]) {
			expect(() => loadConfig({ ...base, OAUTH_PRIVATE_KEY: value })).toThrow(problem);
			expect(() => loadConfig({ ...base, OAUTH_PRIVATE_KEY: value })).not.toThrow(SECRET);
		}
	});

	it('suggests accounts from tern unless ACTOR_SEARCH names another service or none', () => {
		expect(loadConfig(base).actorSearch).toBe('https://typeahead.cove.town');
		expect(loadConfig({ ...base, ACTOR_SEARCH: 'https://appview.example/' }).actorSearch).toBe(
			'https://appview.example'
		);
		expect(loadConfig({ ...base, ACTOR_SEARCH: 'none' }).actorSearch).toBeUndefined();
		expect(() => loadConfig({ ...base, ACTOR_SEARCH: 'bluesky' })).toThrow(/ACTOR_SEARCH/);
	});

	it("honors Bluesky's moderation service's takedowns unless MODERATION_LABELER names another labeler or none", () => {
		expect(loadConfig(base).moderationLabeler).toBe('did:plc:ar7c4by46qjdydhdevvrndac');
		expect(loadConfig({ ...base, MODERATION_LABELER: 'did:plc:labeler' }).moderationLabeler).toBe('did:plc:labeler');
		expect(loadConfig({ ...base, MODERATION_LABELER: 'none' }).moderationLabeler).toBeUndefined();
		expect(() => loadConfig({ ...base, MODERATION_LABELER: 'bluesky' })).toThrow(/MODERATION_LABELER/);
	});

	it('takes a userinput.app space URI, treating an empty one as unset', () => {
		const space = 'at://did:plc:d42l64gsczg6qh2vo243xv5l/app.userinput.space/3mabc2xyz';

		expect(loadConfig({ ...base, USERINPUT_SPACE: space }).userinputSpace).toBe(space);
		expect(loadConfig({ ...base, USERINPUT_SPACE: '' }).userinputSpace).toBeUndefined();
		expect(loadConfig(base).userinputSpace).toBeUndefined();

		for (const wrong of [
			'https://userinput.app/s/did:plc:x/3mabc',
			'at://did:plc:x/app.userinput.discussion/3mabc',
			'at://alice.test/app.userinput.space/3mabc'
		])
			expect(() => loadConfig({ ...base, USERINPUT_SPACE: wrong })).toThrow(/USERINPUT_SPACE/);
	});

	it('turns backups on with a bucket, which needs its endpoint and keys', () => {
		const bucket = {
			BACKUP_S3_ENDPOINT: 'https://t3.storageapi.dev',
			BACKUP_S3_BUCKET: 'localnetwork-backups-x1',
			BACKUP_S3_ACCESS_KEY_ID: 'id',
			BACKUP_S3_SECRET_ACCESS_KEY: 'secret'
		};

		expect(loadConfig(base).backup).toBeUndefined();
		expect(loadConfig({ ...base, ...bucket }).backup).toEqual({
			endpoint: 'https://t3.storageapi.dev',
			region: 'auto',
			bucket: 'localnetwork-backups-x1',
			accessKeyId: 'id',
			secretAccessKey: 'secret',
			pathStyle: false,
			keep: { daily: 7, weekly: 8 }
		});
		expect(
			loadConfig({ ...base, ...bucket, BACKUP_S3_PATH_STYLE: 'yes', BACKUP_KEEP_DAILY: '3', BACKUP_KEEP_WEEKLY: '0' })
				.backup
		).toMatchObject({ pathStyle: true, keep: { daily: 3, weekly: 0 } });
		expect(() => loadConfig({ ...base, BACKUP_S3_BUCKET: 'b', BACKUP_S3_ACCESS_KEY_ID: 'id' })).toThrow(
			'BACKUP_S3_BUCKET is set, so set BACKUP_S3_ENDPOINT, BACKUP_S3_SECRET_ACCESS_KEY too'
		);
		expect(() => loadConfig({ ...base, ...bucket, BACKUP_KEEP_DAILY: '0', BACKUP_S3_ENDPOINT: 'nope' })).toThrow(
			/BACKUP_S3_ENDPOINT[\s\S]*BACKUP_KEEP_DAILY/
		);
	});
});

describe('serviceDidFor', () => {
	it('maps loopback hosts to localhost and encodes ports', () => {
		expect(serviceDidFor('http://127.0.0.1:5180')).toBe('did:web:localhost%3A5180');
		expect(serviceDidFor('http://[::1]')).toBe('did:web:localhost');
		expect(serviceDidFor('https://ln.example')).toBe('did:web:ln.example');
		expect(serviceDidFor('https://ln.example:8443')).toBe('did:web:ln.example%3A8443');
	});

	it("names a group host by its address as written, as group-host's own config does", () => {
		const host = (url: string) => serviceDidFor(url, { localhostLoopback: false });

		expect(host('https://groups.example')).toBe('did:web:groups.example');
		expect(host('http://localhost:2584')).toBe('did:web:localhost%3A2584');
		expect(host('http://127.0.0.1:2584')).toBe('did:web:127.0.0.1%3A2584');
		// group-host won't start at an IPv6 address (atproto's did::web takes a hostname), so this only has to be one did:web.
		expect(host('http://[::1]:2583')).toBe('did:web:%5B%3A%3A1%5D%3A2583');
	});
});

describe('getConfig', () => {
	afterEach(() => vi.unstubAllEnvs());

	it('parses the environment once', async () => {
		for (const [name, value] of Object.entries(base)) vi.stubEnv(name, value);
		vi.resetModules();
		const { getConfig } = await import('./config');
		const config = getConfig();

		expect(config).toMatchObject({ env: 'test', root: { identifier: 'localnetwork.computer' } });

		vi.stubEnv('ROOT_IDENTIFIER', 'other.example');

		expect(getConfig()).toBe(config);
	});
});
