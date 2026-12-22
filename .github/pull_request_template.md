<!-- Before you push, run `pnpm verify:changed`: the checks CI runs on what this branch changes, patch coverage included. More: https://github.com/cutenode/localnetwork/blob/main/.github/CONTRIBUTING.md#checks -->

## What and why

<!-- What this changes and the problem it solves. The issue goes in the table at the end. -->

## How it was tested

<!-- The tests that cover it, and anything you ran by hand: which commands, pages, drives, players or rekordbox version. -->

## Artifact

<!-- For UI changes: publish a PR Artifact with before and after screenshots at 390 and 1280 px wide, in light and dark, and recordings for motion (https://github.com/cutenode/localnetwork/blob/main/.github/CONTRIBUTING.md#pull-requests). Screenshots don't go here. Delete this section otherwise. -->

## New app or plugin

<!-- Only for a pull request that adds an app in apps/ or a locallibrary plugin in plugins/. Delete this section otherwise. -->

- [ ] I went through [Adding an app or plugin](https://github.com/cutenode/localnetwork/blob/main/.github/NEW_PROJECT.md) and did every step for this kind of project, and Repo checks passes
- [ ] The steps no check sees are done too: `CODEOWNERS` if someone else reviews it, a changelog line, and READMEs that say what it does
- [ ] Apps: `ci.yml` calls its workflow when its paths change, and "CI passed" needs that job
- [ ] Apps that run as a service: it has a service in `.railway/railway.ts`, applied with `railway config apply`, that deploys the `production` branch

## Checklist

- [ ] Tests cover the change
- [ ] For the website: Storybook stories cover any new UI states
- [ ] Changes shared look? List the open PRs whose screenshots this redraws
- [ ] For locallibrary: `apps/locallibrary/changes/<branch without bnb/>.md` has a changelog line, if people using it will notice
- [ ] The READMEs, `docs/` and `--help` still say what the code does (`apps/locallibrary/docs/rpc/` too, for a sidecar change)
- [ ] Mermaid diagrams whose `Source:` files changed still match the code (or a Diagrams checked row below says why)

<!-- One row per value. Issue: "Fixes LOC-123" or "Fixes #123" closes it when this merges, and "Part of LOC-123" links it without closing it. The PR issue check needs one. Diagrams checked: "<file>#<heading>: <why>" for each diagram the drift check lists that still holds. Budget raise: "<metric> +<amount>: <why>", for a raise added after CI measured the head. A workflow adds and updates the other rows. -->

<details><summary>Checks and links</summary>

<!-- pr-meta -->
| Field | Value |
| --- | --- |
| Issue | |
<!-- /pr-meta -->

</details>
