import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { parse } from 'smol-toml';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { offlineProject } from './happyview-network-lexicons.ts';
import { PROJECT } from './happyview-project.ts';

const TOML = `
[happyview]
version = "3.0.0"

[network_lexicons]
include = ["app.bsky.actor.profile", "com.atproto.repo.strongRef"]

[lexicons."computer.localnetwork.venue"]
indexed = false
`;

const dirs: string[] = [];

afterEach(() => {
	for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true });
});

/** The smallest lexicon document with `id`. */
const lexicon = (id: string) => ({ lexicon: 1, id, defs: {} });

/** A lexicons/network/ holding a lexicon for each of `nsids`. */
function installed(nsids: string[]): string {
	const dir = mkdtempSync(join(tmpdir(), 'network-lexicons-'));
	dirs.push(dir);

	for (const nsid of nsids) {
		const parts = nsid.split('.');
		mkdirSync(join(dir, ...parts.slice(0, -1)), { recursive: true });
		writeFileSync(`${join(dir, ...parts)}.json`, JSON.stringify(lexicon(nsid)));
	}

	return dir;
}

describe('offlineProject', () => {
	it('drops [network_lexicons] and keeps every other setting', () => {
		const { config } = offlineProject(TOML, installed(['app.bsky.actor.profile', 'com.atproto.repo.strongRef']));

		expect(parse(config)).toEqual({
			happyview: { version: '3.0.0' },
			lexicons: { 'computer.localnetwork.venue': { indexed: false } }
		});
	});

	it('reads each lexicon the table lists from the installed copies', () => {
		const dir = installed(['app.bsky.actor.profile', 'com.atproto.repo.strongRef', 'app.bsky.graph.follow']);

		expect(offlineProject(TOML, dir).lexicons).toEqual([
			lexicon('app.bsky.actor.profile'),
			lexicon('com.atproto.repo.strongRef')
		]);
	});

	it('has nothing to upload for a project that tracks no network lexicons', () => {
		const { config, lexicons } = offlineProject('[happyview]\nversion = "3.0.0"\n', installed([]));

		expect(parse(config)).toEqual({ happyview: { version: '3.0.0' } });
		expect(lexicons).toEqual([]);
	});

	it('says to install the lexicons when one is missing', () => {
		expect(() => offlineProject(TOML, installed(['app.bsky.actor.profile']))).toThrow(
			/com\.atproto\.repo\.strongRef isn't in .*: run pnpm lexicons:install/
		);
	});

	it("has an installed copy of every network lexicon the project's happyview.toml lists", () => {
		const declared = z.object({ network_lexicons: z.object({ include: z.array(z.string()) }) });
		const toml = readFileSync(join(PROJECT, 'happyview.toml'), 'utf8');
		const { include } = declared.parse(parse(toml)).network_lexicons;

		expect(offlineProject(toml).lexicons.map(({ id }) => id)).toEqual(include);
	});
});
