// dist hashes each archive as it builds it, into the archive's `.sha256` file and its entry in the
// target's dist-manifest.json, which the global build reads for sha256.sum. repack.ts puts the signed
// locallibrary.exe into the Windows archive after that, so this hashes the archives again and writes
// both places the way dist does (LOC-1323).
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

/** The parts of a dist-manifest.json artifact this reads: its checksum file's name and its checksums by kind. */
type Artifact = { name?: string; checksum?: string; checksums?: Record<string, string> };

type Manifest = { artifacts?: Record<string, Artifact> };

/** What changed: each archive whose hash is new, with its old and new hash. */
export type Rehashed = { name: string; from: string; to: string }[];

/**
 * Hashes every artifact the manifest at `path` has checksums for again, from the file beside the
 * manifest, and writes the new hash over the old one in its checksum file and the manifest.
 */
export function rehash(path: string): Rehashed {
	const dir = dirname(path);
	// SAFETY: dist writes the manifest; the checks below cover what this reads from it.
	const manifest = JSON.parse(readFileSync(path, 'utf8')) as Manifest;
	const rehashed: Rehashed = [];

	for (const artifact of Object.values(manifest.artifacts ?? {})) {
		const { name, checksum, checksums } = artifact;

		if (!checksums) continue;

		if (!name || !checksum) throw new Error(`${path}: an artifact with checksums has no name or checksum file`);

		for (const [kind, from] of Object.entries(checksums)) {
			// dist's default, and the only one dist-workspace.toml uses.
			if (kind !== 'sha256') throw new Error(`${name}: dist hashed it with ${kind}, and this only knows sha256`);

			const to = createHash('sha256')
				.update(readFileSync(join(dir, name)))
				.digest('hex');

			if (to === from) continue;

			const file = join(dir, checksum);
			const text = readFileSync(file, 'utf8');

			if (!text.includes(from)) throw new Error(`${checksum} doesn't hold ${name}'s hash from the manifest, ${from}`);

			writeFileSync(file, text.replace(from, to));
			checksums[kind] = to;
			rehashed.push({ name, from, to });
		}
	}

	writeFileSync(path, `${JSON.stringify(manifest, null, 2)}\n`);

	return rehashed;
}
