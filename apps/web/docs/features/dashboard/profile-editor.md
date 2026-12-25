# The profile editor

People edit their profile on its own page, in [edit mode](../../edit-mode.md): `/@<handle>?edit`, which `/@me?edit`, the onboarding steps, their Edit button and the old `/dashboard/profile` all open. Their name, picture and bio sit where the page shows them, with the DJ and promoter sections they turn on below, each adding its own fields, and where they're based and their links beside. Unticking a section says that saving deletes what was in it. One Save writes the profile to the account's own repo with its session, over the version the page opened on; a profile saved elsewhere since comes back as a conflict to pick through. A session that can't write profiles shows "Sign in to edit" on the bar before editing starts.

A DJ sees where they stand with Find DJs in the edit bar's menu, and asks to be listed there, editing or not. The page loads that standing only while they edit; viewing, the menu asks `/api/find-djs` when it opens, so no other view of a profile reads it. Without scripts the editor shows it in its side column instead, and the request is a plain form post. Onboarding's step opens it (`/@me?edit#menu`).

A save that turns promoting on lands with a note that the dashboard has a Promoter section now (`?saved=promoting`). A link inside the app to `/@me` goes straight to their profile, keeping its `#field`, which the redirect would drop. View as visitor shows the page as someone signed out sees it. The edit code loads only for the profile's owner.

Pronouns live on the account's Bluesky profile: Edit pronouns asks for leave to update that record through sign-in, and after that the editor has a field that writes them there, keeping the rest of it. Without a Bluesky profile they're shown read-only.

Someone without a profile makes one from the first step of the checklist on `/dashboard`, from their Bluesky name and picture, read once from their own repo, and lands in the editor.

The sections decide the dashboard sidebar: for a promoter a Promoter section with Book DJs (`/dashboard/promoter`: the Find DJs search, Match a show, the inquiries they sent and their planned shows) and the planner. Until there's a profile, the planner shows anyway. On a phone the sidebar's main items become tabs along the bottom, and Menu opens the rest in a sheet.
