# Downloader

Gets the downloads behind a page's links, on
Hypeddit, Droploud, Pump Your Sound and Laylo, and opens ToneDen, FanLink
and Feature.fm links. Takes its links from the SoundCloud page in the active
tab (the same ones the Manager tool groups by site), from the session queue,
from a tab on one of those sites, or from pasted text, and works through them
one after another. A Hypeddit gate is walked here and its file saved. A
Droploud, Pump Your Sound or Laylo gate opens in a tab, where the extension
outlines what to press, fills in your email, and saves the file once the page
hands it over; you do the steps. A Hypeddit, Droploud, Pump Your Sound or
Laylo link on a SoundCloud page goes the same way when its Download button
there is pressed.

The short guide for users is [Downloads and gates](../downloads.md), and the other reference pages are listed in the [README](../../README.md#tools).

Lives in `src/tools/third-party-downloads/`. A free download on SoundCloud
usually is not on SoundCloud: the "Buy" button points at a **download gate**,
where the artist puts the track behind a few steps (follow me, like and
repost this, drop your email, open my Instagram), with the download button at
the end. Collecting a playlist's worth of those is a lot of clicking through
the same four screens, on seven different sites that each do it differently.

This tool takes a set of links and gets each one as far as the site allows
from here. One site it walks itself; on three it puts you on the gate's own
page with the steps outlined and your email filled in, and saves the file when
the page hands it over; the last three it only opens.

## Seven sites, and they are not the same

The honest summary first, because it decides what the tool can do for each:

| Site                                                                  | What the link is                                                      | What **Get** does                                      |
| --------------------------------------------------------------------- | --------------------------------------------------------------------- | ------------------------------------------------------ |
| **Hypeddit** `hypeddit.com`                                           | A download gate whose social steps are decoration, apart from Spotify | Walks it here and saves the file                       |
| **Droploud** `droploud.com`                                           | A download gate of email, Instagram and SoundCloud steps              | Opens it for you to do; saves the file when it unlocks |
| **Pump Your Sound** `pumpyoursound.com`                               | A download gate that is a plain HTML form                             | Opens it for you to press Download; saves the file     |
| **Laylo** `laylo.com`                                                 | A notify-me signup, not a gate at all                                 | Opens it with your email filled in, for you to RSVP    |
| **ToneDen** `toneden.io`                                              | A download gate with a real OAuth step; shuts down Dec 1, 2026        | Nothing: the row opens it                              |
| **FanLink** `fanlink.tv` (and the dead `fanlink.to`, opened on `.tv`) | ToneDen's smart link; shuts down with it                              | Nothing: the row opens it                              |
| **Feature.fm** `ffm.to`                                               | A smart link: a chooser of streaming and shop links                   | Nothing: the row opens it                              |

A row's badge says which site it is. A row for a site that is only opened is
an **Open** button with a line about the site, and **Get all** passes it by.

("DropCloud" is how the name gets written down; the site spells it Droploud,
and so does the link SoundCloud carries.)

## Use

1. Open the tool from the menu. With **This page** chosen it looks at the
   active tab and picks up what it finds:
   - a **tab on one of the seven sites**: that one link;
   - a **SoundCloud playlist, Likes or track page**: every link on it that
     one of the sites claims, with the track each belongs to (a track page
     offers the one it is about). These are the same
     links the Manager tool groups by site, read the same way (it asks the
     content script for the page's download details).
2. With **Session queue** chosen it takes the links of the queued tracks
   instead, whatever the active tab happens to be, the way to work through a
   batch picked out earlier without the page it came from being open at all.
   Switching between the two rebuilds the list; a link already saved says so
   when it comes back. Closing the popup does not rebuild it: the list, and
   what became of each row, is kept for the browsing session (see
   [What the popup remembers](popup.md#what-the-popup-remembers)).
3. Or open **add links by hand**, the drawer at the bottom, and paste links
   into it: a list, a chat log, prose; anything pointing at one of the seven
   is picked out, trailing punctuation trimmed, and SoundCloud's `gate.sc`
   wrapper unwrapped. The
   drawer stays open, and holds what was pasted into it, until the links are
   added or the browser closes (see [What the popup remembers](popup.md#what-the-popup-remembers)).
   Links added this way are the ones no source can offer again, so the list
   puts them back itself. The drawer opens itself when there is nothing else
   to show, since it is the only other place a link comes from, but a drawer
   closed by hand stays closed.
4. Two toggles above the list narrow it, and are remembered. **Hide
   downloaded** drops the links whose track is already marked, the same
   option the Manager tool keeps, so it is on here if it is on there. **Hide queued** drops the ones whose track is waiting in the session
   queue; what is left is what has not been picked out yet. A row that has not
   run says which of the two it is in, and a link with no SoundCloud track
   behind it (from a gate tab, or the paste box) is never dropped by either.
   When something is hidden, a line says how many of the links are showing.
5. **Get all**, or **Get** on a single row. Hypeddit rows run here, one at a
   time, and report as they go: _Unlocking…_, _Saving…_, _Saved_, or the
   reason it did not work. Droploud, Pump Your
   Sound and Laylo rows then open one after another in a single tab (see
   [Gates done on their own page](#gates-done-on-their-own-page)), which closes
   the popup; their rows say _opened_, then _Saved_ or _Signed up_ once you
   have done the gate there. **Get all** runs what is listed, so the toggles
   are also how a batch is chosen, and with **Hide downloaded** on, each row
   goes as soon as saving it marks its track.
6. A row that failed says what to do about it, and offers to do it. Most of
   these gates fail because they want something a fetch cannot give them (a
   connected account, a CAPTCHA, a step the page does to itself), so the failed
   row leads with **Open**, which takes you to the gate itself, or to the file
   when the walk got as far as the file and it was the transfer that broke (an
   interrupted download, no room on the disk). Opening one puts its track in
   the session queue on the way out, so a link left half-done is still on a
   list once the popup has closed behind the new tab, and can be marked from
   the [session queue](session-queue.md) when the file has landed. **Get**
   stays beside it, for the failures worth another go on their own.

   The failure that is not a trip to a tab is the one Settings already has
   the answer to: a Hypeddit gate that wants an email address and has not
   been given one offers **add email**, which opens the settings sheet, over
   the panel and with the list behind it untouched, at the field where it is
   typed.

Files land in a folder named for the site (`Hypeddit`, `Droploud`,
`PumpYourSound`) under the browser's download directory, named as the artist
named them where the site says so: Hypeddit signs the real filename into the
link, so the name is known before a byte is fetched, and a file a gate's own
page hands over keeps the name the site gave it.

A name is made safe first, because Chrome refuses a download outright
(_Invalid filename_) rather than cleaning one up, and holds every name to what
Windows would accept whatever the machine is: separators and the reserved
`"*:<>?|` become `-`, invisible characters (soft hyphens, zero-width spaces,
bidi marks) and dots or spaces at the ends go, device names like `NUL` get a
`_`, and the whole thing is cut to 180 characters without splitting the last
one. If Chrome still will not take it the file is asked for again with no name
at all, so it lands in the download folder under whatever the response calls it
(the row says _Saved, but Chrome renamed it_) rather than not landing.

Rows that came from a SoundCloud page, or from the queue, carry their track,
so:

- a row whose track is already marked as downloaded, or is waiting in the
  session queue, says so before you spend the download;
- opening a failed one by hand queues that track, which is what the Manager
  tool does when a gate is opened from there; with **Hide queued** on, the row
  goes as it is taken in hand;
- saving one marks that track, the same mark the Manager tool uses and the
  content script paints on the SoundCloud page. **mark the SoundCloud track
  downloaded**, in Settings, turns that off. A row that only resolved to a page
  marks nothing: nothing has been downloaded yet;
- the **check button** on the row makes that mark by hand, and clicking it
  again takes it off. It is on every row with a track behind it, in whatever
  state the walk left it, which is the point, because the tracks that need it
  are the ones a walk did not finish: a ToneDen or Feature.fm row you opened
  and got the file from yourself, a gate whose file landed somewhere the
  extension did not see, a file that was on the disk before any of this started, a
  row saved with that setting off. It also undoes a mark made in
  error. With **Hide downloaded** on the row goes as the mark is made, the same
  way a saved one does, so take a mark off before hiding, not after. The same
  button, doing the same thing, is on every row of the [session
  queue](session-queue.md) and the Manager tool.

## How each site works

Every site is one module under `sites/`, and its `how` says which of three
kinds it is.

A **walked** site's `unlock` fetches the gate and answers with the file to
save, or throws with the sentence the row should show. A thrown error sends
the person to the gate itself, which is what the failed row's **Open** does; a
gate that failed for want of the email address says so by throwing a
`Wanting` from `next-step.ts`, and the row offers to open Settings instead.
Hypeddit is the one. Its walk is `walks/hypeddit.ts`, reached through
`walks/index.ts`, which only the panel and the offscreen page import: the
background worker reads the site registry but never holds a walk, since it has
no `DOMParser` to read a page with.

A **page** site is done by the person on the site's own page, with help. Its
module says what to outline there, which field takes the email, and, for a
sign-up page, which form's submit is the sign-up. Droploud, Pump Your Sound
and Laylo are these; see [Gates done on their own page](#gates-done-on-their-own-page).

A **link** site is only opened. Its module is a name, hosts and the line its
row shows: ToneDen, FanLink and Feature.fm.

**Hypeddit.** A gate page is an ordinary form. Every value the download button
posts is already in the page as a hidden input, so the panel fetches the page,
reads them out, and posts them back: `GET /<gate>` for the page (the gate id
`current_download_file_listner`, a per-visit nonce `wrndk`, a visit token
`gvt`, the numeric `fan_gate_id`, the step list `nwSteps`, and the Laravel CSRF
token from the `csrf-token` meta tag); `POST /gate/ge` with `{vt, uid}`, which
is what the page fires on first paint to register the visit; `POST
/verifyEmailAddress` for the gates that ask; then `POST /gate/download/ul` with
the gate's own fields, which answers `{download_status: true, URL}` where `URL`
is a pre-signed S3 link carrying a `Content-Disposition` with the real
filename. The session cookie the first response sets is what ties the nonce to
this visit, so every later request goes out with `credentials: 'include'`.

**What the gate actually checks:** most of it, nothing. The social steps are
decoration: their buttons open the artist's SoundCloud (or Instagram, or
TikTok) page in a popup and remove an `undone` class from themselves. Nothing
is reported back, nothing is recorded, and the download post is not asked about
any of it. Two steps are real, and the tool fakes neither.

**The email step.** A gate whose `nwSteps` include `email` will not unlock
until the address has been through `/verifyEmailAddress`, which answers
`{"status":"T"}` only for an address it believes is deliverable. That address
goes to the artist; it is their side of the bargain and the reason the gate
exists. So the tool asks for one in Settings, remembers it, and sends it only
to the gates that ask. After too many tries on one gate Hypeddit answers
`{"attempts":"over"}` and wants a CAPTCHA; the row says so, and the way out is
to open that gate in a tab once by hand.

**The Spotify step** (`sp`). This one is not reported by the page either: it
is not reported at all. The step's Connect button sends the visitor through
Spotify's own OAuth (`accounts.spotify.com/authorize`, scopes
`user-follow-modify` and `user-library-modify`, back to
`hypeddit.com/spotify_callback`), and Hypeddit then does the following and the
library-saving itself, on a token of its own. Until that has happened
`/gate/download/ul` answers `{"download_status": false, "URL": ""}`, and no
field in the post changes it: a shortened `steps`, a `skip_gate_steps[]`
carrying `sp`, and the page's own `additional_sp_user_id[]` all get the same
refusal, because the check is on the session rather than on the post. So the
tool walks the step rather than claiming it. The gate page carries the step's
own authorize URL, `state` and all, inside the Connect button's `onclick`; the
panel sends a background tab to it and watches for the tab to come back to
hypeddit.com, which is where Spotify leaves it once the app has been allowed.
A visitor who has said yes to Hypeddit's Spotify app before is sent straight
back, about a second and no clicking; one who has not gets a login or a consent
screen a background tab has no business asking them to answer, so the trip is
abandoned, the tab closed, and the row says to press Connect on the gate once,
after which every later `sp` gate goes through without a word. **The follow and
the library save really happen**, which is the point: it is the artist's side
of that bargain, exactly as the address is.

**Droploud.** A `/gate/<id>` or `/track/<id>` page is a box of steps: an email
address with a consent box beside it, follows on Instagram, and a SoundCloud
connection that follows, likes, reposts and comments for you. Droploud's terms
say those are yours to do ("To unlock the track you complete one or more
actions chosen by the artist"; no "bots, scripts or click farms to
mass-complete gates"), so the tool opens the gate, outlines the box, and fills
the email field from Settings while it is empty. You tick the box and do the
steps. When the gate unlocks, the page starts the download itself, by clicking
a link to the file, and the extension files that download into `Droploud/` and
marks the track.

**Pump Your Sound.** A fangate page (`/f/<channel>/<slug>/<id>`) is
server-rendered PHP with an ordinary form in it, `frm-freeDownloadForm`, and
pressing its Download button submits it; the answer is the file. The steps
beside the button (follow on SoundCloud or Instagram, leave a comment) are
OAuth flows of their own. The tool opens the page and outlines Download; you
press it, and the file the form answers with goes into `PumpYourSound/`.

**Laylo.** Not a download gate: a `laylo.com/<artist>/<slug>` drop is a
notify-me page. You leave an email address or a phone number, and the artist's
link reaches you later, by mail or by text. Laylo's terms count pressing its
RSVP button as your signature on that sign-up, so the press is yours: the tool
opens the drop, outlines the form and its switch to email (some drops open on
SMS), and fills the email field from Settings while it is empty. When you
submit the form, the row says _Signed up_. Nothing is downloaded.

**ToneDen** and **FanLink** (`fanlink.tv`, ToneDen's smart links). Opened,
nothing more. A ToneDen gate's step is an OAuth follow ToneDen does itself, so
it was always done on its page, and ToneDen shuts down on December 1, 2026,
both domains with it. `fanlink.to`, ToneDen's earlier domain for FanLinks,
answers "Brand not found" on every path, and the paths came across to
`fanlink.tv` unchanged, so a `.to` link opens on `.tv`. In the registry that is
the site's `aliases`: hostnames it claims, opened on its first host instead.

**Feature.fm.** A smart link: an `ffm.to` page is a list of the places a
release can be played or bought, and the "download" on it is usually iTunes or
Beatport rather than a file. Choosing one is your click on Feature.fm's page,
so the row opens it.

## Gates done on their own page

**Get** on a Droploud, Pump Your Sound or Laylo row, or **Get all** with some
listed, hands their links to the background worker
(`src/tools/third-party-downloads/on-page.ts`), which opens the first in a tab
and keeps the rest. The popup closes as the tab opens. The tracks go into the
session queue on the way, as any gate opened by hand does.

On the gate's page, `gate-page.ts`, a content script on those three sites,
asks the worker whether this tab is one it opened, and does nothing if not.
When it is, it puts a small bar in the corner saying what to press and which
gate of how many this is, outlines what to press, and fills the email field
with the address from Settings, once and only while the field is empty. It
never presses anything, ticks a box or submits a form.

When the page starts its download, the worker files it into the site's folder
under the name the site gave it, tells the bar, which says where it went, and
marks the track (unless **mark the SoundCloud track downloaded** is off). A
download counts as the gate's when it starts while that gate is open and comes
from the gate's site, by its referrer or its address; anything else you
download meanwhile keeps the name the browser gives it, and a file the
extension saves itself is never renamed. A second or so later the next gate
opens in the same tab. On a Laylo drop, submitting the form is the end of it,
and the bar offers **next**. **skip** moves on without doing the one in front,
and the bar's close button stops the help on that tab.

What became of each gate is kept for the session beside the run, and the
Downloader's rows read it when the popup next opens: _opened_, _Saved_ with
the file's name, or _Signed up_.

## Keeping it above board

- **The steps a gate asks for are done by you, on its page.** Droploud and
  Pump Your Sound gates are opened for you to do; nothing is posted to their
  servers, and no step is reported as done that you did not do. A Laylo
  sign-up is your press of Laylo's own RSVP button.
- **Hypeddit is walked, and a step it really checks is really done.** Its
  social steps are neither asked for nor recorded, so there is nothing to
  fake. Its Spotify step is walked by going through Spotify's own sign-in in
  a tab, so the artist is genuinely followed and the track genuinely saved to
  your library, and the row says whose Spotify you now follow. It happens only
  on the gates that ask for it, and only on the first press of **Get** for
  each one.
- **The email step is honored with a real address, or the gate is not
  unlocked.** The address in Settings is posted to one place: a Hypeddit gate
  with an email step, which checks it is deliverable before it unlocks.
  Hypeddit's privacy policy says it shares that address with the artist, with
  the service it checks addresses with, and with its own marketing providers;
  the hint under the field says so. The address is also filled into the email
  field of a Droploud or Laylo page you open from here, where sending it is
  yours to do. It is not written into an exported state file, and a Hypeddit
  row with no address set sends nothing; it asks for one instead.
- **ToneDen, FanLink and Feature.fm are only opened.** Nothing is read from
  them in the background.
- **One link at a time, a handful of requests each**, for the one site that is
  walked: roughly what opening the page yourself costs it, minus the pixel and
  analytics traffic.
- The files are the ones the artist put behind the gate for free download.
  Following the artists whose tracks you keep is still the point of the thing.

## Limitations

- **Droploud, Pump Your Sound and Laylo gates are done by hand.** The tool
  saves you finding each page and typing the address, and files the download,
  but the steps are clicks on the page. With **Get all**, the next gate opens
  in the same tab as each one is done.
- **A file a gate's page hands over is caught by where it comes from.** A
  download that starts on the gate's site while its tab is open is the gate's.
  If a site ever hands its file over some other way, it lands in the download
  folder under its own name and the row stays _opened_; the check button marks
  it.
- **The help on a page goes by its markup.** If Droploud, Pump Your Sound or
  Laylo change their pages, the outline or the email fill can stop finding
  their target; the page still works as it always did.
- **A Laylo drop still ends in your inbox, not in a file.** The link is the
  artist's to send, in their own time. A signed-up row marks nothing as
  downloaded.
- **A Hypeddit gate with a Spotify step follows the artist from your account.**
  That is what makes it open, and there is no version of it that does not: the
  check is Hypeddit's, on its own Spotify token, and it is the reason the
  artist put the step there. The first such gate needs one press of **Connect**
  on the page, to say yes to Hypeddit's Spotify app; after that the rest go
  through from the panel, each one opening a tab for about a second. A gate
  wanting Deezer or Apple Music instead is not walked at all; the row names
  what it wants and offers to open it.
- **ToneDen and FanLink stop working on December 1, 2026**, when ToneDen shuts
  down. Their rows open the page until then.
- A Hypeddit gate behind a CAPTCHA has to be visited once in a tab, which is
  what the failed row's **Open** offers.
- A row says _Saved_ when the browser has accepted the transfer, not when the
  bytes have landed. If a transfer from a walk is interrupted while the panel
  is still open, the row turns red and offers the file itself to open. A
  transfer that breaks after the popup has closed is the browser's own
  download list to deal with; nothing here hears about it.
- Only tracks rendered in the DOM are read off a SoundCloud page, the same rule
  as the other tools; scroll a long playlist first.
- None of these sites' markup or endpoints is a public API. Everything relied
  on is listed above, and a change to any of it will show up as rows that
  report "not a Hypeddit gate", "would not unlock", or a status code, or as a
  gate page with nothing outlined.
