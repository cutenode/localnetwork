/**
 * Characters in a script the cards have no font for (server/og/fonts.ts), which Satori would draw as empty boxes. Arabic and
 * Hebrew are among them: Satori lays text out left to right only (LOC-1549). Emoji are Common, and drawn as pictures.
 */
export const UNDRAWABLE =
	/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;

/**
 * Whether a card could draw any of `text`'s letters, numbers or emoji, so a name written only in a script with no font
 * (a right-to-left name, say) gets the site's card instead.
 */
export const isDrawable = (text: string) => /[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text.replace(UNDRAWABLE, ''));
