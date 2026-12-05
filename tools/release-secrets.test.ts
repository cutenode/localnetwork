import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const script = join(import.meta.dirname, 'release-secrets.sh');

const apple = [
	'APPLE_CERTIFICATE',
	'APPLE_CERTIFICATE_PASSWORD',
	'APPLE_SIGNING_IDENTITY',
	'APPLE_API_KEY',
	'APPLE_API_KEY_ID',
	'APPLE_API_ISSUER'
];

const azure = ['AZURE_CLIENT_ID', 'AZURE_TENANT_ID', 'AZURE_SUBSCRIPTION_ID'];

const every = [...apple, ...azure, 'HOMEBREW_TAP_TOKEN'];

let dir: string;

beforeEach(() => {
	dir = mkdtempSync(join(tmpdir(), 'release-secrets-'));
});

afterEach(() => {
	rmSync(dir, { recursive: true, force: true });
});

// Runs the check for a tag of this kind with only these secrets set, as the plan job would.
const check = (kind: string, secrets: string[]) => {
	const output = join(dir, 'output');
	writeFileSync(output, '');

	const { status, stdout } = spawnSync(script, [kind], {
		encoding: 'utf8',
		env: { PATH: process.env.PATH, GITHUB_OUTPUT: output, ...Object.fromEntries(secrets.map((name) => [name, 'set'])) }
	});

	return { status, stdout, output: readFileSync(output, 'utf8') };
};

const without = (...names: string[]) => every.filter((name) => !names.includes(name));

describe('release-secrets.sh', () => {
	it('lets a release with every secret go on, signing Windows', () => {
		expect(check('release', every)).toEqual({
			status: 0,
			stdout: 'Every secret a release needs is set\n',
			output: 'windows-sign=true\n'
		});
	});

	it('fails a release missing one signing secret', () => {
		const { status, stdout } = check('release', without('APPLE_API_ISSUER'));

		expect(status).toBe(1);
		expect(stdout).toBe(
			'::error::A release needs every signing secret and HOMEBREW_TAP_TOKEN in the release environment. Missing: APPLE_API_ISSUER\n'
		);
	});

	it('fails a release without the Homebrew tap token', () => {
		const { status, stdout } = check('release', without('HOMEBREW_TAP_TOKEN'));

		expect(status).toBe(1);
		expect(stdout).toContain('Missing: HOMEBREW_TAP_TOKEN\n');
	});

	it('lets a prerelease with no secrets go on unsigned, with a warning', () => {
		const { status, stdout, output } = check('prerelease', []);

		expect(status).toBe(0);
		expect(stdout).toBe(
			`::warning::A prerelease without ${[...apple, ...azure].join(' ')}: it ships unsigned where they're missing\n`
		);
		expect(output).toBe('windows-sign=false\n');
	});

	it("leaves Windows unsigned on a prerelease with only some of Azure's secrets", () => {
		const { status, stdout, output } = check('prerelease', without('AZURE_TENANT_ID'));

		expect(status).toBe(0);
		expect(stdout).toBe("::warning::A prerelease without AZURE_TENANT_ID: it ships unsigned where they're missing\n");
		expect(output).toBe('windows-sign=false\n');
	});

	it("doesn't ask a prerelease for the tap token, which it never uses", () => {
		expect(check('prerelease', without('HOMEBREW_TAP_TOKEN'))).toEqual({
			status: 0,
			stdout: 'Every secret a prerelease needs is set\n',
			output: 'windows-sign=true\n'
		});
	});

	it("refuses a kind of tag it doesn't know", () => {
		expect(check('rc', every)).toEqual({ status: 2, stdout: '', output: '' });
	});
});
