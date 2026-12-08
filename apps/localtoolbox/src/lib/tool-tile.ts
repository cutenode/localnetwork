// What a tool's icon tile draws besides its tone (tools.ts). Its own module:
// with ToolTile importing tools.ts, the popup's chunks split differently and
// its entry no longer holds the preload table build.test.ts checks.

/**
 * The ink a tool's icon is drawn in on its tone: the inverse text, white in the
 * light theme, except on the amber, where white reads 3.9:1 there and black
 * 5.4:1 (test/contrast.test.ts holds every tile to 4.5:1).
 */
export const inkOn = (tone: string) => (tone === 'bg-phrase-up' ? 'text-black' : 'text-fg-inverse');
