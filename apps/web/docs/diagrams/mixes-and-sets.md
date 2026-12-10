# The website diagrams: Mixes, sets and charts

Tracklists, sets, recordings, stats and artist pages. The rest are listed in the [README](../../README.md#diagrams).

- [Mix tracklist flow](#mix-tracklist-flow)
- [Linking a set to a mix](#linking-a-set-to-a-mix)
- [DJ stats on a page](#dj-stats-on-a-page)
- [Sets and recordings](#sets-and-recordings)
- [A set's page](#a-sets-page)
- [Charts and artist pages](#charts-and-artist-pages)

## Mix tracklist flow

How a tracklist gets from locallibrary onto a performer's page.

```mermaid
flowchart TD
  Export["locallibrary mix ... --export"] --> Form["Performer form, at most 1 MB"]
  Export --> Preview["/mixes/preview, in the browser only"]
  Export --> Profile["/dashboard/profile: blob in their own repo"]
  Form --> Blob["Blob in the requester's PDS,<br/>with the request"]
  Blob --> Review["Staff preview at<br/>/admin/requests/[did]/[rkey]/mixes/[n]"]
  Review -- "approved" --> Check["Validate and re-serialize"]
  Check -- "valid" --> Root["Blob in the root's repo,<br/>on the mix"]
  Check -- "invalid or unreadable" --> Without["Publishes the mix without it"]
  Root --> Page["/projects/[slug]/mixes/[n]:<br/>getBlob, validated, cached in memory"]
  Profile --> DjPage["/@[handle]/mixes/[n]:<br/>getBlob from the DJ's repo, validated, cached in memory"]
  Admin["An admin's direct edit"] --> Root
```

Source: [`src/lib/server/services/requests.ts`](../../src/lib/server/services/requests.ts), [`src/lib/server/services/tracklists.ts`](../../src/lib/server/services/tracklists.ts), [`src/lib/mix/schema.ts`](../../src/lib/mix/schema.ts), [`src/lib/server/services/project-admin.ts`](../../src/lib/server/services/project-admin.ts), [`src/routes/projects/[slug]/mixes/[n]/+page.server.ts`](../../src/routes/projects/[slug]/mixes/[n]/+page.server.ts), [`src/lib/server/mix-page.ts`](../../src/lib/server/mix-page.ts)

## Linking a set to a mix

How a mix links a set its DJ published, and what the page says afterwards. A mix on a project links its managers' sets; one on someone's own profile, their own.

```mermaid
flowchart TD
  Form["A performer form"] --> Picker["Set picker: the managers' sets from HappyView,<br/>asked to re-read them every 10 minutes at most"]
  Picker --> Post["Form posts the set's URI and CID"]
  Post -- "a new performer,<br/>or a manager's edit" --> Review["Create or update request,<br/>until staff approve it"]
  Post -- "an admin's direct edit" --> Publish["Root publishes: each new link is checked"]
  Review --> Publish
  Publish -- "not a dj.set, not a manager's,<br/>or HappyView lacks it" --> Refused["Error on the staff form<br/>or the approval"]
  Publish --> Pinned["The mix keeps a strongRef,<br/>pinning that version"]
  Post -- "their own profile" --> Save["Saving it checks each new link"]
  Save -- "not a dj.set, someone else's,<br/>or HappyView lacks it" --> Unsaved["Error on the profile form"]
  Save --> Pinned
  Pinned --> Page["The page looks it up with getSets"]
  Page -- "another CID" --> Changed["Says the set changed"]
  Page -- "gone" --> Gone["Says it's gone"]
  Page --> SetLink["Set: links the set's page,<br/>/@[did]/sets/[rkey], sent on to the handle"]
  Page -- "HappyView down" --> Links["Still links the set's page"]
```

Source: [`src/lib/server/services/sets.ts`](../../src/lib/server/services/sets.ts), [`src/lib/components/LinkedSet.svelte`](../../src/lib/components/LinkedSet.svelte), [`src/lib/format.ts`](../../src/lib/format.ts), [`src/lib/server/services/projects.ts`](../../src/lib/server/services/projects.ts), [`src/lib/server/services/profiles.ts`](../../src/lib/server/services/profiles.ts), [`src/routes/dashboard/projects/new/+page.server.ts`](../../src/routes/dashboard/projects/new/+page.server.ts), [`src/routes/dashboard/projects/[slug]/profile/+page.server.ts`](../../src/routes/dashboard/projects/[slug]/profile/+page.server.ts), [`src/routes/projects/[slug]/+page.server.ts`](../../src/routes/projects/[slug]/+page.server.ts)

## DJ stats on a page

How a performer page, a profile or Overview's locallibrary card gets the stats and recent sets DJs publish. The app stores none of it. A profile link with `?tab=` waits for them, and for the projects the person plays in, so the tab it opens works without scripts.

```mermaid
flowchart TD
  Page["Performer page, /@[handle]<br/>or /dashboard's locallibrary card"] --> Fresh["Every account cached,<br/>under 5 minutes old?"]
  Fresh -- "yes" --> Now["Rendered with the page"]
  Fresh -- "no" --> Stream["Streamed in after the page"]
  Fresh -- "no, ?tab= in the URL" --> Waited["Fetched first,<br/>rendered with the page"]
  Stream --> Stats["dj.profile from getRecords"]
  Stream --> Sets["25 latest dj.set per account<br/>from listRecords"]
  Waited --> Stats
  Waited --> Sets
  Stats --> Cache["Kept in memory,<br/>200 accounts at most"]
  Sets --> Cache
```

Source: [`src/lib/server/services/dj.ts`](../../src/lib/server/services/dj.ts), [`src/lib/server/project-page.ts`](../../src/lib/server/project-page.ts), [`src/lib/server/profile-page.ts`](../../src/lib/server/profile-page.ts), [`src/lib/server/locallibrary.ts`](../../src/lib/server/locallibrary.ts), [`src/lib/components/ProfileTabs.svelte`](../../src/lib/components/ProfileTabs.svelte), [`src/lib/profile-tabs/`](../../src/lib/profile-tabs/)

## Sets and recordings

What plays when someone presses Play. Audio the page plays itself wins over a platform's player. A mix checks its own recording first, then its linked set, then its link.

```mermaid
flowchart TD
  Publish["locallibrary publishes dj.set<br/>and dj.recording to the DJ's repo"] --> HV["HappyView keeps them"]
  Play["Play: /sets/[did]/[rkey]/player.json"] --> Active{"DJ's account active?"}
  Active -- "no" --> Hidden["404, or 410 once deleted"]
  Active -- "yes" --> Set["Set record from HappyView"]
  HV --> Set
  Set --> Recording{"Its recording?"}
  Recording -- "fm.plyr.track" --> Plyr["api.plyr.fm: file on audio.plyr.fm,<br/>or plyr's player if it's gated"]
  Recording -- "dj.recording by an active account<br/>managing an active performer" --> Stream["/media/audio/[did]/[cid]"]
  Recording -- "none, it won't resolve, or a dj.recording<br/>while pauseRecordingStream is on" --> Links["Its links: archive.org plays directly,<br/>others in their own players"]
  Stream --> Blob["getBlob from the DJ's PDS,<br/>Range answered by the app, nothing stored"]
```

Source: [`src/lib/server/services/recordings.ts`](../../src/lib/server/services/recordings.ts), [`src/lib/server/media/audio.ts`](../../src/lib/server/media/audio.ts), [`src/routes/media/audio/[did]/[cid]/+server.ts`](../../src/routes/media/audio/[did]/[cid]/+server.ts), [`src/routes/sets/[did]/[rkey]/player.json/+server.ts`](../../src/routes/sets/[did]/[rkey]/player.json/+server.ts), [`src/lib/server/plyr.ts`](../../src/lib/server/plyr.ts)

## A set's page

What `/@[handle]/sets/[rkey]` waits for and what it streams in after. The address goes through the same account lookup as a profile.

```mermaid
flowchart TD
  Visit["/@[handle]/sets/[rkey]"] --> Account{"Names an account?"}
  Account -- "no" --> Miss["404, counted against<br/>the visitor's lookups"]
  Account -- "a DID, or another spelling<br/>of the handle" --> Redirect["302 to /@[handle]/sets/[rkey]"]
  Account -- "yes" --> Active{"Account active?<br/>getRepoStatus, kept 30 minutes"}
  Active -- "deactivated, taken<br/>down or suspended" --> Inactive["404: the account isn't active"]
  Active -- "deleted" --> Deleted["410: the account was deleted"]
  Active -- "yes" --> Set["recordings.set: the dj.set from HappyView"]
  Set -- "none, or it won't parse" --> Gone["404"]
  Set --> Render["Rendered: name, date, place,<br/>player and tracklist"]
  Render -.-> Event["Streamed: the event's name,<br/>when HappyView keeps that event"]
  Render -.-> Mixes["Streamed: mixes on the DJ's active<br/>performers (managedBy) that link the set"]
  Mixes --> Report["Each links its tracklist page,<br/>else its listen link"]
```

Source: [`src/routes/@[handle]/sets/[rkey]/+page.server.ts`](../../src/routes/@[handle]/sets/[rkey]/+page.server.ts), [`src/lib/server/profile-page.ts`](../../src/lib/server/profile-page.ts), [`src/lib/server/atproto/account-status.ts`](../../src/lib/server/atproto/account-status.ts), [`src/lib/server/services/recordings.ts`](../../src/lib/server/services/recordings.ts), [`src/lib/server/services/shows.ts`](../../src/lib/server/services/shows.ts)

## Charts and artist pages

Support counts come straight from the sets HappyView keeps, and nothing stores them. A listed DJ who manages no active performer doesn't count, and neither does a DJ whose account isn't active. With HappyView down, the pages say so.

```mermaid
flowchart TD
  Sets["dj.set records of active performers' managers,<br/>each named track kept by the record script"] --> Sql
  Inactive["The app's list of deactivated,<br/>taken-down and suspended accounts"] -- "inactive param" --> Sql["HappyView's queries group plays in SQL"]
  Sql --> Charts["getCharts"]
  Sql --> Artist["getArtist"]
  Sql --> Search["searchArtists"]
  Charts --> Memo["App reuses an answer for a minute"]
  Artist --> Memo
  Search --> Memo
  Memo --> P1["/charts"]
  Memo --> P2["/artists/[id], /artists/name/[[name]]"]
  Memo --> P3["/artists"]
```

Source: [`src/lib/server/services/supports.ts`](../../src/lib/server/services/supports.ts), [`src/lib/server/atproto/account-status.ts`](../../src/lib/server/atproto/account-status.ts), [`src/routes/charts/+page.server.ts`](../../src/routes/charts/+page.server.ts), [`happyview/src/lexicons/computer/localnetwork/directory/getCharts.ts`](../../happyview/src/lexicons/computer/localnetwork/directory/getCharts.ts), [`happyview/src/lexicons/computer/localnetwork/directory/getArtist.ts`](../../happyview/src/lexicons/computer/localnetwork/directory/getArtist.ts)
