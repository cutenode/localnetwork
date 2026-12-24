import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { runSteps, standIns } from './run-steps.ts';

// GitHub's cache API through gh: the paginated list answers with CACHES, in two pages of
// `{ total_count, actions_caches }` as gh --paginate prints them, and each delete is recorded,
// failing with FAIL's message for its id.
const gh = standIns({
	gh: [
		'#!/usr/bin/env node',
		'const args = process.argv.slice(2);',
		'if (args.includes("--paginate")) {',
		'  const caches = JSON.parse(process.env.CACHES);',
		'  for (const page of [caches.slice(0, 3), caches.slice(3)]) process.stdout.write(JSON.stringify({ total_count: caches.length, actions_caches: page }));',
		'  process.exit(0);',
		'}',
		"require('node:fs').appendFileSync(process.env.CALLS, JSON.stringify(args) + '\\n');",
		'const failure = JSON.parse(process.env.FAIL ?? "{}")[args.at(-1).split("/").at(-1)];',
		'if (failure) {',
		'  process.stdout.write(JSON.stringify({ message: failure }));',
		'  process.stderr.write(`gh: ${failure}\\n`);',
		'  process.exit(1);',
		'}',
		''
	].join('\n')
});

afterAll(gh.remove);

beforeEach(gh.reset);

const MIB = 1024 * 1024;

const cache = (id: number, key: string, created_at: string) => ({ id, key, created_at, size_in_bytes: 100 * MIB });

// main's caches on 2026-12-14: a lockfile change and two pushes' CodeQL runs replaced one each.
const CACHES = [
	cache(1, 'v0-rust-build-Linux-x64-014d55e7-f44ac1ef', '2026-12-13T18:00:00Z'),
	cache(2, 'v0-rust-build-Linux-x64-014d55e7-a9a6802b', '2026-12-14T18:05:25Z'),
	cache(3, 'codeql-trap-1-2.27.7-javascript-0d36e2822942de6629503d638a4c83dbf3fdbd70', '2026-12-14T19:04:57Z'),
	cache(4, 'codeql-trap-1-2.27.7-javascript-49901e1b0d8131063b2ac523ec8c3f447296dc2c', '2026-12-14T23:40:55Z'),
	cache(
		5,
		'pnpm-store-Linux-X64-cb6d0ecc5249d737d14c9020428706f7b05feafaccb50df47f12eb222e528215',
		'2026-12-09T21:27:09Z'
	),
	cache(6, 'apt-20261129.15.1-valgrind', '2026-12-09T17:48:14Z'),
	cache(7, 'hegel-2-49412334710', '2026-12-14T23:59:01Z')
];

// main's caches on 2026-12-24. rust-cache's key has two hashes: the toolchain and env's, then the
// lockfile's. The bump to Rust 1.100.1 (#1282) changed the first, so the caches built before it never
// matched again and filled the repository past 10 GB (LOC-1797). A CodeQL release changes its
// version the same way.
const REPLACED_VERSIONS = [
	cache(1, 'v0-rust-build-Linux-x64-014d55e7-c21eb257', '2026-12-22T22:56:00Z'),
	cache(2, 'v0-rust-release-budgets-Linux-x64-014d55e7-c21eb257', '2026-12-23T11:22:00Z'),
	cache(3, 'v0-rust-build-Linux-x64-384145ca-c6f7d700', '2026-12-23T22:13:47Z'),
	cache(4, 'v0-rust-release-budgets-Linux-x64-384145ca-c6f7d700', '2026-12-24T12:39:17Z'),
	cache(5, 'v0-rust-other-os-Windows_NT-x64-4e21f2c4-c6f7d700', '2026-12-24T11:54:03Z'),
	cache(6, 'codeql-trap-1-2.27.7-javascript-4f8d67ef146e0657ae18d5076138de3beebf9368', '2026-12-24T12:42:30Z'),
	cache(7, 'codeql-trap-1-2.28.0-javascript-602d33b0daafd0f01d5ecc9c64332b80906a6ab8', '2026-12-24T14:30:00Z'),
	cache(8, 'codeql-trap-1-2.28.0-rust-602d33b0daafd0f01d5ecc9c64332b80906a6ab8', '2026-12-24T14:31:00Z')
];

const prune = (fail: Record<number, string> = {}, caches = CACHES) =>
	runSteps(
		[{ uses: './.github/actions/prune-caches' }],
		{ ...gh.env, CACHES: JSON.stringify(caches), FAIL: JSON.stringify(fail) },
		{ 'github.repository': 'cutenode/localnetwork', 'github.token': 'token' }
	);

const deleted = () => gh.calls().map((args) => args.at(-1));

describe("pruning main's replaced caches", () => {
	it('deletes each cache a newer one of the same key replaced, and nothing else', () => {
		prune();

		expect(deleted()).toEqual([
			'repos/cutenode/localnetwork/actions/caches/3',
			'repos/cutenode/localnetwork/actions/caches/1'
		]);
	});

	it('deletes a cache whose toolchain or CodeQL version a newer one replaced', () => {
		prune({}, REPLACED_VERSIONS);

		expect(deleted()).toEqual([
			'repos/cutenode/localnetwork/actions/caches/6',
			'repos/cutenode/localnetwork/actions/caches/1',
			'repos/cutenode/localnetwork/actions/caches/2'
		]);
	});

	it('counts a cache that is already gone as deleted, and goes on', () => {
		expect(() => prune({ 3: 'Not Found (HTTP 404)' })).not.toThrow();

		expect(deleted()).toEqual([
			'repos/cutenode/localnetwork/actions/caches/3',
			'repos/cutenode/localnetwork/actions/caches/1'
		]);
	});

	it('fails on any other error', () => {
		expect(() => prune({ 3: 'Server Error (HTTP 500)' })).toThrow(/Server Error \(HTTP 500\)/);
	});
});
