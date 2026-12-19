/**
 * Exact #rrggbb, the one form card colors take (computer.localnetwork.defs#cardColors). On its own so pixels.ts, which
 * every page loads, and the fuzzed form parsers can check it without zod or the drawing code.
 */
export const HEX = /^#[0-9a-f]{6}$/i;
