// dist would sign locallibrary.exe as it builds it, while every dependency's build script runs, so
// the release builds it unsigned, signs the bare binary in a job that runs none of the repository's
// code, and puts it back here, in a job without the OIDC token Azure trusts (LOC-1323). Then
// rehash.ts writes the archive's new hash where dist wrote the old one.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { type Rehashed, rehash } from './rehash.ts';

/** The parts of a dist-manifest.json artifact this reads: its kind, targets and the files inside it. */
type Artifact = { name: string; kind: string; target_triples?: string[]; assets?: { kind: string; path: string }[] };

/**
 * Puts each executable of the Windows archives the manifest at `path` lists back into its archive,
 * from `signed`, the folder the signed binaries were downloaded to, checks each reads back out
 * unchanged, and rehashes the archives.
 */
export function repack(path: string, signed: string): Rehashed {
	// SAFETY: dist writes the manifest; a missing field only finds no archive, which fails below.
	const { artifacts = {} } = JSON.parse(readFileSync(path, 'utf8')) as { artifacts?: Record<string, Artifact> };
	let repacked = 0;

	for (const artifact of Object.values(artifacts)) {
		const isWindowsArchive =
			artifact.kind === 'executable-zip' &&
			(artifact.target_triples ?? []).some((target) => target.includes('windows'));

		if (!isWindowsArchive) continue;

		const archive = resolve(dirname(path), artifact.name);

		for (const { path: entry } of (artifact.assets ?? []).filter(({ kind }) => kind === 'executable')) {
			const file = join(signed, entry);

			if (!existsSync(file)) throw new Error(`No signed ${entry} for ${artifact.name} in ${signed}`);

			// dist's Windows archives are flat, so the entry is the binary's path from the folder.
			execFileSync('zip', ['-q', '-X', archive, entry], { cwd: signed });

			const back = execFileSync('unzip', ['-p', archive, entry], { maxBuffer: 1 << 30 });

			if (!back.equals(readFileSync(file))) throw new Error(`${artifact.name} doesn't hold the signed ${entry}`);

			repacked += 1;
		}
	}

	if (repacked === 0) throw new Error(`${path} lists no Windows archive with an executable`);

	return rehash(path);
}
