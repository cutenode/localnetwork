// web-ci.yml's link-previews job draws every share card (apps/web's og:gallery) at a pull request's head and at its
// base. This keeps only the cards whose bytes differ, as `before/<card>.png` (the base's) and `after/<card>.png`
// (the head's) under `out`, for pr-artifacts.yml's "Link previews" page. A card the head drops has only a before, and a
// new one only an after. Drawing is deterministic on one runner, so equal bytes mean an unchanged card. A base with no
// cards (one from before the gallery existed) has nothing to compare with, so nothing is kept.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

const pngs = (dir: string) => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.png')) : []);

/** Writes the cards that changed between `base` and `head` to `out`, and returns their file names. */
export const collect = (head: string, base: string, out: string): string[] => {
	if (pngs(base).length === 0) return [];

	const changed = [...new Set([...pngs(head), ...pngs(base)])]
		.filter((name) => {
			const [before, after] = [join(base, name), join(head, name)];

			return !existsSync(before) || !existsSync(after) || !readFileSync(before).equals(readFileSync(after));
		})
		.toSorted();

	for (const [side, dir] of [
		['before', base],
		['after', head]
	] as const) {
		mkdirSync(join(out, side), { recursive: true });

		for (const name of changed) if (existsSync(join(dir, name))) copyFileSync(join(dir, name), join(out, side, name));
	}

	return changed;
};
