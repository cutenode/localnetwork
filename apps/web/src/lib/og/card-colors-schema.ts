import { z } from 'zod';

/**
 * A record's card colors (computer.localnetwork.defs#cardColors) as the server reads them. Whether each is #rrggbb is
 * checked where a card is drawn (cardLook in pixels.ts), so a record from another app with odd ones still reads.
 */
export const cardColorsSchema = z.object({ background: z.string(), accent: z.string() });

/** Exact #rrggbb, the one form card colors take (computer.localnetwork.defs#cardColors). */
export const HEX = /^#[0-9a-f]{6}$/i;
