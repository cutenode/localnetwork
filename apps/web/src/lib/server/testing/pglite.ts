import { randomUUID } from 'node:crypto';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';

/** A freshly made Postgres data directory, which every worker slot's Postgres starts from. */
const DATA_DIR = join(tmpdir(), 'localnetwork-pglite-data.tar');

/**
 * Postgres, from the data directory made before, since making one (initdb) takes about half a second on a quiet machine
 * and loading it a tenth of that. Without one, or with one this PGlite can't start from, it makes its own and saves it.
 */
export async function startPostgres(): Promise<PGlite> {
	try {
		return await PGlite.create({ loadDataDir: new Blob([await readFile(DATA_DIR)]) });
	} catch {
		const pg = await PGlite.create();
		const saving = `${DATA_DIR}.${randomUUID()}`;

		// Written aside, then moved into place, so another slot's Postgres starting at the same time never reads half of it.
		// Each writer names its own copy: the slots are threads of one process, so they share its pid.
		await writeFile(saving, (await pg.dumpDataDir('none')).stream());
		await rename(saving, DATA_DIR);

		return pg;
	}
}
