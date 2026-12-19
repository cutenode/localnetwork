import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pullMissingImages, sources } from './pull.ts';

let bin: string;

const PIN = `sha256:${'a'.repeat(64)}`;

/** The file name the fake keeps a name's RepoDigests under. */
const key = (name: string) => name.replaceAll(/[/:@]/g, '_');

/**
 * A `docker` first on PATH that acts like the classic image store: it finds an image by name and tag only, never by a
 * digest. It has the images in `has` (name to RepoDigests), fails every pull of a source in `fails`, drops the first
 * `drops` pulls as a registry would, and gives a pull of a source in `other` another digest than it asked for.
 */
const fakeDocker = ({
	has = {},
	fails = [],
	other = [],
	drops = 0
}: { has?: Record<string, string[]>; fails?: string[]; other?: string[]; drops?: number } = {}) => {
	mkdirSync(join(bin, 'images'));

	for (const [name, digests] of Object.entries(has))
		writeFileSync(join(bin, 'images', key(name)), JSON.stringify(digests));
	writeFileSync(join(bin, 'drops'), String(drops));
	writeFileSync(
		join(bin, 'docker'),
		`#!/bin/sh
echo "$*" >> "${bin}/calls"
key() { printf %s "$1" | tr '/:@' '___'; }
ref=$(eval echo "\\$$#")
case "$1 $2" in
  "image inspect") cat "${bin}/images/$(key "$ref")" 2>/dev/null; exit $? ;;
esac
case "$1" in
  tag) [ "$2" = "$3" ] || cp "${bin}/images/$(key "$2")" "${bin}/images/$(key "$3")"; exit $? ;;
esac
for source in ${fails.join(' ')}; do
  [ "$ref" = "$source" ] && { echo "toomanyrequests: $ref" >&2; exit 1; }
done
left=$(cat "${bin}/drops")
if [ "$left" -gt 0 ]; then
  echo $((left - 1)) > "${bin}/drops"
  echo 'failed to copy: httpReadSeeker: failed open' >&2
  exit 1
fi
repository=\${ref%@*}
repository=\${repository%:*}
digest=sha256:pulled
case "$ref" in *@*) digest=\${ref#*@} ;; esac
for source in ${other.join(' ')}; do [ "$ref" = "$source" ] && digest=sha256:other; done
printf '["%s@%s"]' "$repository" "$digest" > "${bin}/images/$(key "$ref")"
`
	);
	chmodSync(join(bin, 'docker'), 0o755);
};

const calls = () => readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n');

const pulls = () => calls().filter((call) => call.startsWith('pull'));

beforeEach(() => {
	bin = mkdtempSync(join(tmpdir(), 'docker-pull-'));
	vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`);
	vi.spyOn(console, 'warn').mockReturnValue();
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	rmSync(bin, { recursive: true, force: true });
});

describe('sources', () => {
	it('tries a Docker Hub image from the mirrors first and Docker Hub last', () => {
		expect(sources('postgres:17')).toEqual([
			'mirror.gcr.io/library/postgres:17',
			'public.ecr.aws/docker/library/postgres:17',
			'postgres:17'
		]);
		expect(sources('docker.io/library/node:24')).toEqual([
			'mirror.gcr.io/library/node:24',
			'public.ecr.aws/docker/library/node:24',
			'docker.io/library/node:24'
		]);
		// Amazon's mirror has only the official images.
		expect(sources(`testcontainers/ryuk:0.14.0@${PIN}`)).toEqual([
			`mirror.gcr.io/testcontainers/ryuk:0.14.0@${PIN}`,
			`testcontainers/ryuk:0.14.0@${PIN}`
		]);
	});

	it('pulls an image from another registry from that registry', () => {
		expect(sources('ghcr.io/org/tool:1')).toEqual(['ghcr.io/org/tool:1']);
		expect(sources('localhost:5000/built:1')).toEqual(['localhost:5000/built:1']);
		expect(sources('localhost/built:1')).toEqual(['localhost/built:1']);
	});
});

describe('pullMissingImages', () => {
	it('pulls only the images Docker lacks, for the platform asked for, and returns their names', async () => {
		fakeDocker({ has: { 'postgres:17': ['postgres@sha256:x'] } });

		const names = await pullMissingImages(['postgres:17', 'mcr.microsoft.com/playwright:v1'], {
			platform: 'linux/amd64'
		});

		expect(names).toEqual(['postgres:17', 'mcr.microsoft.com/playwright:v1']);
		expect(pulls()).toEqual(['pull --platform linux/amd64 mcr.microsoft.com/playwright:v1']);
	});

	it('takes a pinned image from the first mirror, as its digest, though Docker finds it by name and tag only', async () => {
		fakeDocker();

		const names = await pullMissingImages([`koalaman/shellcheck:v0.11.0@${PIN}`], { pauseMs: 0 });

		expect(names).toEqual(['koalaman/shellcheck:v0.11.0']);
		expect(calls()).toEqual([
			'image inspect --format {{json .RepoDigests}} koalaman/shellcheck:v0.11.0',
			`pull mirror.gcr.io/koalaman/shellcheck:v0.11.0@${PIN}`,
			`tag mirror.gcr.io/koalaman/shellcheck:v0.11.0@${PIN} koalaman/shellcheck:v0.11.0`,
			'image inspect --format {{json .RepoDigests}} koalaman/shellcheck:v0.11.0'
		]);
		expect(console.warn).toHaveBeenCalledWith(
			`Pulled koalaman/shellcheck:v0.11.0@${PIN} from mirror.gcr.io/koalaman/shellcheck:v0.11.0@${PIN}`
		);
	});

	it('goes on to the next source when one fails', async () => {
		fakeDocker({ fails: ['mirror.gcr.io/library/postgres:17'] });

		await pullMissingImages(['postgres:17'], { pauseMs: 0 });

		expect(pulls()).toEqual([
			'pull mirror.gcr.io/library/postgres:17',
			'pull public.ecr.aws/docker/library/postgres:17'
		]);
	});

	it('goes on to the next source when one has another digest', async () => {
		fakeDocker({ other: [`mirror.gcr.io/library/node:24@${PIN}`] });

		await pullMissingImages([`node:24@${PIN}`], { pauseMs: 0 });

		expect(pulls()).toEqual([
			`pull mirror.gcr.io/library/node:24@${PIN}`,
			`pull public.ecr.aws/docker/library/node:24@${PIN}`
		]);
	});

	it('pulls from Docker Hub when every mirror fails', async () => {
		fakeDocker({ fails: ['mirror.gcr.io/library/postgres:17', 'public.ecr.aws/docker/library/postgres:17'] });

		await pullMissingImages(['postgres:17'], { pauseMs: 0 });

		expect(pulls().at(-1)).toBe('pull postgres:17');
	});

	it('pulls again after a dropped download', async () => {
		fakeDocker({ drops: 2 });

		await pullMissingImages(['mcr.microsoft.com/playwright:v1'], { pauseMs: 0 });

		expect(pulls()).toEqual(Array(3).fill('pull mcr.microsoft.com/playwright:v1'));
	});

	it('throws when every source fails every time', async () => {
		fakeDocker({ fails: sources('postgres:17') });

		await expect(pullMissingImages(['postgres:17'], { pauseMs: 0 })).rejects.toThrow(
			"Couldn't pull postgres:17 from mirror.gcr.io/library/postgres:17, public.ecr.aws/docker/library/postgres:17, postgres:17"
		);
		expect(pulls()).toHaveLength(9);
	});
});
