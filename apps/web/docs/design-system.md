# Design system

`src/lib/ui/` holds the design system the site is built on: the Style lab's palette (cool ink surfaces, one accent, aqua in Dark and violet in Light, with `acc-ink` on it), the DJ-data colors, Onest for words, Archivo Expanded for page titles, Dela Gothic One for headings and JetBrains Mono for data.

The tokens live in `packages/tokens/theme.css`, which localtoolbox shares, and `src/lib/ui/theme.css` adds the fonts (the site's mono among them, since the shared tokens have none) and Tailwind plugins on top; `packages/tokens/data-colors.css` is generated from `packages/tokens/colors.json` (a test fails when it's stale and says how to regenerate it).

## Stories

Each component has stories beside it: `pnpm lint` fails on a component in `src/lib/` that no story imports, unless `.storybook/story-exemptions.json` lists it with why. Stories pick their width from `src/lib/testing/viewports.ts` (phone, tablet, desktop, and wide for a 160 column terminal); `test:storybook` draws every story at the phone width too, except those tagged `desktop-only`, and a story's play function can check what a form submits with `submit` from `src/lib/testing/submits.ts`.

Nothing answers a story's submit (`.storybook/preview.ts` keeps Storybook's `formAction` mock pending), so the form stays on its pending state, and a story that needs an answer sets one in its own `beforeEach`.

Files a story loads, like press kit photos, live in `.storybook/static/`. The tools' captures there were encoded once in a Linux container, since sharp encodes a capture to different pixels on a Mac and on CI: after adding or changing one, run `pnpm fixtures:captures` and commit what it writes to `.storybook/captures.json` and `.storybook/static/captures/`. Until then its stories fail.

At a phone's width a story fails when its page scrolls sideways, naming the element that sticks out.

## Screenshots

Each story is also checked against its screenshots, one per width, saved beside it in `__screenshots__/<stories file>/` and drawn in a Chromium that `.storybook/screens-browser.ts` runs from Playwright's Docker image, so the pixels are the same on every machine and in CI. Stories see a fixed date, in UTC and en-US, with animations stopped and, but for the TUI's, reduced motion.

The comparison is exact but for pixels pixelmatch takes for antialiasing, so after a change that's meant to look different, `pnpm test:storybook --update`, run twice, saves them again (with Docker; the second pass redraws any the first caught mid-paint), or `gh workflow run web-screenshots.yml --ref <branch>` draws them in CI and `pnpm screenshots:pull <run id>` commits them; the diff shows what moved.

On a pull request, `pr-artifacts.yml` also puts the stories CI found different, and the ones a redraw changed, side by side on the Artifacts tab (a GitHub feature preview each viewer turns on). Without Docker the play tests still run and nothing is compared.

A story that can't look the same twice (a clock, random data, video) is tagged `no-screenshot`, and `pnpm lint` fails on the tag without a comment beside it saying why.

## What's in Storybook

**Patterns/Homepage** renders the real homepage and layout with the seed data, **Patterns/Tools** the Tools pages with the real captures, **Terminal** locallibrary's terminal widgets from the bytes its tests write to `src/lib/tui/captures/` (see locallibrary's CONTRIBUTING.md; `pnpm lint` fails on a capture no story shows, and on a stories file that renders `TuiStory` without the `tui` tag, and a test on one outside `src/lib/tui/`, the only folder the TUI story projects collect), each screenshotted as the terminal alone (a moving one must also play, each frame drawing something new), and **Proposals/Homepage** holds section ideas that aren't on the site. `pnpm storybook` to browse it.

## Theme, Light mode and page transitions

`src/routes/layout.css` imports the theme for the whole site; its shared classes (`btn-primary`, `input`, `card`, `chip`, `table-base` and the rest) live in the shared theme so a plain form button and the `Button` component draw the same way.

Printed pages switch the same tokens to light values, and so does Light mode: with the `lightMode` flag on, a page follows the system's light or dark setting unless the footer's Colors button picked one, kept in the `ln_color_scheme` cookie so the server writes the mode onto `<html>` before the first paint (`src/lib/color-scheme.ts`). With the flag off every page is Dark.

Moving between pages is a view transition (`src/lib/page-transitions.ts`, styled in `src/routes/layout.css`): the old page leaves, the new one rises in under a header that holds still, and a DJ's card opens into their profile's header (and closes back into it), its photo and name growing into place. Only the card being opened is named. Under reduced motion pages swap at once. localtoolbox's light theme uses the same values.
