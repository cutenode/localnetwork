For you, and for anything working on your behalf. Read it before you start something new. It's short.

bnb usually has a few long stacks of pull requests open at once. This page says how to start your own work alongside them, how to tell us about it, and what we do when the two meet. The short version: build what you like, tell us early, and we'll adapt.

## Build your own ideas

Go ahead, no need to ask:

* web UI, copy and components
* tests, docs and tools

Ask first, on an issue, before writing code:

* lexicon changes (`lexicons/`)
* data migrations
* auth, sessions and anything security-related
* anything that needs an ADR (`docs/adr/`)

## Say what you're building

1. Open a LOC issue, or an early draft pull request, that says the outcome and where in the code.
2. Assign yourself and move the issue to In Progress.
3. Put `Fixes LOC-n` or `Part of LOC-n` in the pull request's description. Linear then moves the issue to In Review and Done by itself.
4. If it changes `packages/tokens/` or `apps/web/src/lib/ui/`, say so in the description and list the open pull requests it will redraw (see "Changes to the shared look"). Add the `shared look` label once it exists.

## See what's ours

* **In flight** view in Linear: everything In Progress or In Review, grouped by assignee. Ours are assigned to Tierney Cyren or accountsbotandbang.
* Open pull requests in an area: `gh pr list -R cutenode/localnetwork --state open --label "web: ui"`. Any area label from `.github/labels.yml` works. They're set from the files each pull request changes, so the list is always current.
* **Stacks open now**, below.

Overlapping an open stack is fine. Carry on.

## If something of ours blocks you

Add a "blocked by" relation from your issue to ours, or say so in your issue. We'll move it to the front.

## How we adapt

* We read your new issues and draft pull requests every time we plan what lands next.
* When your work overlaps one of our stacks, we rebase or redraw ours.
* You only wait when the overlap risks data loss or security, and we'll say why on your issue.
* Questions on your issues get an answer within a day.

## Changes to the shared look

A change to `packages/tokens/theme.css` or `apps/web/src/lib/ui/` redraws screenshots across the site, so every open web pull request with saved screenshots has to redraw after it lands. Open one whenever you like and list the open pull requests it redraws. We redraw ours. The order is in the table below.

## Stacks open now

## Questions

Ask on your issue, or mention @bnb. A question never has to stop you: keep going on something else meanwhile.
