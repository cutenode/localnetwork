import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { type LexiconDoc, parseLexiconDoc } from '@atproto/lexicon';
import { parse, stringify } from 'smol-toml';
import { z } from 'zod';
import { LEXICON_ROOTS } from './lexicon-files.ts';

const projectConfig = z.object({ network_lexicons: z.object({ include: z.array(z.string()) }).optional() });

/**
 * The HappyView project as dev and the tests run it, from its happyview.toml (`toml`): the config without
 * `[network_lexicons]`, and the lexicons that table lists, as `pnpm lexicons:install` put them in `installed`, for
 * uploading once HappyView answers. HappyView tracks each network lexicon before it listens, one at a time, through a
 * DNS lookup, the authority's DID document and a read from its PDS (`track_declared`, at
 * https://github.com/gamesgamesgamesgamesgames/happyview/blob/v3.0.0-beta.25/src/admin/network_lexicons.rs#L345, from
 * `boot`), and has no way to take one from disk. Over the internet that took up to 8s apiece, so a slow plc.directory
 * kept it from answering /health in time.
 */
export function offlineProject(toml: string, installed = LEXICON_ROOTS[1]) {
	const config = parse(toml);
	const nsids = projectConfig.parse(config).network_lexicons?.include ?? [];
	delete config.network_lexicons;

	return { config: stringify(config), lexicons: nsids.map((nsid) => installedLexicon(nsid, installed)) };
}

function installedLexicon(nsid: string, installed: string): LexiconDoc {
	const path = `${join(installed, ...nsid.split('.'))}.json`;

	if (!existsSync(path)) throw new Error(`${nsid} isn't in ${installed}: run pnpm lexicons:install`);

	return parseLexiconDoc(JSON.parse(readFileSync(path, 'utf8')));
}
