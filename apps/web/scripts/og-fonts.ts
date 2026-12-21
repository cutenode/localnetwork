/**
 * Cuts the font packages in the Docker image's `pnpm deploy` output (the directory it's given) down to the files the
 * link-preview cards read, which src/lib/server/og/fonts.ts lists. The four Noto CJK packages alone are about 290 MiB,
 * of which the cards read about 36. A file the list names that isn't installed fails the build.
 */
import { cardFiles } from '../src/lib/server/og/fonts.ts';
import { pruneTo } from './lib/og-fonts.ts';

const [root] = process.argv.slice(2);

if (!root) throw new Error('usage: node scripts/og-fonts.ts <pnpm deploy output>');

console.log(pruneTo(root, await cardFiles()));
