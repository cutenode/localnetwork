import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { pullMissingImages } from './docker-pull.ts';

let bin: string;

/** A `docker` first on PATH that has the images in `has`, and drops the first `drops` pulls as a registry would. */
const fakeDocker = ({ has = [], drops = 0 }: { has?: string[]; drops?: number } = {}) => {
	writeFileSync(join(bin, 'drops'), String(drops));
	writeFileSync(
		join(bin, 'docker'),
		`#!/bin/sh
echo "$*" >> "${bin}/calls"
case "$1 $2" in
  "image inspect") for image in ${has.join(' ')}; do [ "$3" = "$image" ] && exit 0; done; exit 1 ;;
esac
left=$(cat "${bin}/drops")
if [ "$left" -gt 0 ]; then
  echo $((left - 1)) > "${bin}/drops"
  echo 'failed to copy: httpReadSeeker: failed open' >&2
  exit 1
fi
`
	);
	chmodSync(join(bin, 'docker'), 0o755);
};

const calls = () => readFileSync(join(bin, 'calls'), 'utf8').trim().split('\n');

beforeEach(() => {
	bin = mkdtempSync(join(tmpdir(), 'docker-pull-'));
	vi.stubEnv('PATH', `${bin}${delimiter}${process.env.PATH}`);
	vi.spyOn(console, 'log').mockReturnValue();
	vi.spyOn(console, 'warn').mockReturnValue();
});

afterEach(() => {
	vi.unstubAllEnvs();
	vi.restoreAllMocks();
	rmSync(bin, { recursive: true, force: true });
});

describe('pullMissingImages', () => {
	it('pulls only the images Docker lacks, for the platform asked for', async () => {
		fakeDocker({ has: ['postgres:17'] });

		await pullMissingImages(['postgres:17', 'playwright:v1'], { platform: 'linux/amd64' });

		expect(calls()).toEqual([
			'image inspect postgres:17',
			'image inspect playwright:v1',
			'pull --platform linux/amd64 playwright:v1'
		]);
	});

	it('pulls again after a dropped download', async () => {
		fakeDocker({ drops: 2 });

		await pullMissingImages(['playwright:v1'], { pauseMs: 0 });

		expect(calls()).toEqual([
			'image inspect playwright:v1',
			'pull playwright:v1',
			'pull playwright:v1',
			'pull playwright:v1'
		]);
	});

	it("throws Docker's error when every try is dropped", async () => {
		fakeDocker({ drops: 3 });

		await expect(pullMissingImages(['playwright:v1'], { pauseMs: 0 })).rejects.toThrow('httpReadSeeker: failed open');
		expect(calls()).toHaveLength(4);
	});
});
