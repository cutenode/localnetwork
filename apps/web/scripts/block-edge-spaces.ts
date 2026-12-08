/**
 * Fails when Svelte would drop a space at a block's inner edge that stood between two things in a
 * line, so they render run together ("Neon Tideby"). `pnpm lint` runs this over the app it's run in.
 */
import { blockEdgeSpaces } from './lib/block-edge-spaces.ts';

const problems = blockEdgeSpaces(process.cwd());

for (const problem of problems) console.error(problem);

process.exitCode = problems.length > 0 ? 1 : 0;
