# Design system

`packages/ui/` holds the design system the site is built on. It's the Style lab's palette: cool ink surfaces and one accent, aqua in Dark and violet in Light, with `acc-ink` on it, plus the DJ-data colors. There are four typefaces: Onest for words, Archivo Expanded for page titles, Dela Gothic One for headings and JetBrains Mono for data.

The tokens live in `packages/tokens/theme.css`, which localtoolbox shares. `packages/ui/src/theme.css` adds the fonts and Tailwind plugins on top. `packages/tokens/data-colors.css` is generated from `packages/tokens/colors.json`, and a test fails when it's stale and says how to regenerate it.

`pnpm storybook` opens Storybook at localhost:6006.

## Stories

The site imports its components and its mode switch as `@localnetwork/ui/<file>`, and every color, font and font size it sets comes from the design system's tokens: ast-grep's `design-tokens-only` and `design-tokens-only-css` rules fail on one set by hand in a component or a style sheet under `apps/`. They can't see a value built in a script, and each rule names the files it skips and why. The site's header and footer are the network frame every localnetwork site shares ([packages/ui/README.md](../../../packages/ui/README.md#the-network-frame)). Their stories and tests are the site's, in `src/lib/ui/`, and every other component has stories beside it. `pnpm lint` fails on a component in `src/lib/` or `packages/ui/` that no story imports, unless `.storybook/story-exemptions.json` lists it with a reason.

- A story picks its width from `src/lib/testing/viewports.ts`: phone, tablet, desktop, or wide for a 160 column terminal.
- `test:storybook` draws every story again at the phone width, except those tagged `desktop-only`. At that width a story fails when its page scrolls sideways, and the failure names the element that sticks out.
- A story also fails on a WCAG 2.2 AA violation or a console error.
- A play function can check what a form submits with `submit` from `src/lib/testing/submits.ts`. Nothing answers a story's submit, because `.storybook/preview.ts` keeps Storybook's `formAction` mock pending. The form stays in its pending state, and a story that needs an answer sets one in its own `beforeEach`.

Files a story loads, like press kit photos, live in `.storybook/static/`. The tools' captures there were encoded once in a Linux container, because sharp encodes a capture to different pixels on a Mac and on CI. After adding or changing one, run `pnpm fixtures:captures` and commit what it writes to `.storybook/captures.json` and `.storybook/static/captures/`. Its stories and the e2e tests fail until you do.

## Screenshots

The [README](../README.md#screenshots) says how screenshots are compared and how to save them again. The details it leaves out:

- Stories see a fixed date, in UTC and en-US, with animations stopped. All but the TUI's also run with reduced motion.
- The comparison is exact, apart from pixels pixelmatch takes for antialiasing.
- The Chromium that draws them is the one `.storybook/screens-browser.setup.ts` runs from Playwright's Docker image. The image is pinned by digest in `.storybook/screens-browser.json` and pulled from a copy at ghcr.io/cutenode/playwright, which `web-browser-mirror.yml` makes when main's pin changes. A Playwright upgrade updates the pin too, and copies the image first with `gh workflow run web-browser-mirror.yml --ref <branch>`. On a machine that isn't x64, Docker would emulate that browser, and it drew some stories a few pixels off from CI's, so the run skips the comparison and prints a `Stories:` line saying why. Set `SCREENS_BROWSER` to a Playwright `run-server`'s address on an x64 machine to compare anyway.
- On a pull request, `pr-artifacts.yml` puts the stories CI found different, and the ones a redraw changed, side by side on the Artifacts tab. That tab is a GitHub feature preview each viewer turns on.
- A story that can't look the same twice (a clock, random data, video) is tagged `no-screenshot`. `pnpm lint` fails on the tag without a comment beside it saying why.

## What's in Storybook

- Patterns/Homepage renders the real homepage and layout with the seed data.
- Patterns/Tools renders the Tools pages with the real captures.
- Terminal renders locallibrary's terminal widgets from the bytes its tests write to `src/lib/tui/captures/` (see locallibrary's CONTRIBUTING.md). Each is screenshotted as the terminal alone. A moving one also has to play, with every frame drawing something new.
- Proposals/Homepage holds section ideas that aren't on the site.

Three checks cover the Terminal stories. `pnpm lint` fails on a capture no story shows, and on a stories file that renders `TuiStory` without the `tui` tag. A test fails on such a file outside `src/lib/tui/`, the only folder the TUI story projects collect.

## Theme, Light mode and page transitions

`src/routes/layout.css` imports the theme for the whole site. The shared classes (`btn-primary`, `input`, `card`, `chip`, `table-base` and the rest) live in the shared theme, so a plain form button and the `Button` component draw the same way.

Light mode and printed pages switch the same tokens to light values. With the `lightMode` flag on, a page follows the system's light or dark setting unless the footer's Colors button picked one. The pick is kept in the `ln_color_scheme` cookie, so the server writes the mode onto `<html>` before the first paint (`packages/ui/src/color-scheme.ts`). With the flag off every page is Dark. localtoolbox's light theme uses the same values.

Moving between pages is a view transition (`src/lib/page-transitions.ts`, styled in `src/routes/layout.css`). The old page leaves and the new one rises in under a header that holds still. A DJ's card opens into their profile's header and closes back into it, its photo and name growing into place. Only the card being opened is named. Under reduced motion pages swap at once.
