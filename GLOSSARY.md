# Local Network

Tools for DJs and the people who book them. This glossary covers the website at localnetwork.computer.

## Site areas

**Public page**:
A page anyone can read without signing in. Viewers allowed to read more, like members or people granted a press kit, see more on it. People who can change it see the controls for that there, in edit mode; everyone else only follows, saves or says they're going. Every profile, act, party, venue, event, set, mix, press kit, artist and track has one (an act's opens to everyone once staff list it), and each links to the others the link matrix lists for it.
_Avoid_: profile view, read-only page

**Edit mode**:
A public page laid out as visitors see it, with its fields in place of its text, for someone who can change it. Nothing changes until Save writes every change at once; Discard drops them. Creating something opens its page empty in edit mode, as a draft until it's published.
_Avoid_: edit view, editor, admin mode

**View as visitor**:
Seeing a page you can change exactly as a signed-out visitor sees it, with no controls.
_Avoid_: preview (on its own), public view

**Edit bar**:
The bar on a page that holds the controls for the thing on screen, for whoever can change it. Staff see their own section in it, and everything they do from there is logged.
_Avoid_: staff toolbar, toolbar, admin bar

**Link matrix**:
The list of which other public pages each kind of public page links to whenever the data for that link exists.
_Avoid_: sitemap, related links

**Dashboard**:
Your hub once signed in: the inbox, bookings, plans, settings, onboarding, and lists of what's yours. There's one per account, and editing a page happens on the page. Its sections follow who the switcher says you're acting as. Its first page is **Overview**, which starts with the onboarding checklist until that's done. **Account** is about your sign-in account itself, not who the switcher says you're acting as.
_Avoid_: app, account area, my page, DJ dashboard, promoter dashboard, home (Home is the signed-in home page with the Feed)

**Switcher**:
Choosing who you're acting as: yourself, or an act, party or venue you have capabilities for. It's the same on every page, the header always shows the choice, and the dashboard follows it.
_Avoid_: account switcher (the account doesn't change), context, workspace

**Onboarding**:
A short flow on first sign-in, then a checklist on the dashboard's Overview with one step per piece of data and what filling it in gets you. A feature that turns on for someone adds its own steps to the checklist, marked new.
_Avoid_: setup wizard, tour, getting started

**Feed**:
The signed-in home page's list of what your network did, in date order and filtered by kind. Following shows only your network; For you adds suggestions.
_Avoid_: timeline, stream, activity (that's your own audit log)

**Area**:
A city that events are browsed by, taken from each venue's location. Everyone has a home area, from their profile or from onboarding.
_Avoid_: region, scene, location (when meaning the city)

**Private spaces**:
The three spaces staff can read from any client: audit, moderation and staff. Losing a staff role means leaving all of them, and anyone left in one is a stray member until they're out.
_Avoid_: staff spaces, root spaces (those include public ones)

**Staff console**:
The separate area where staff moderate and run the site. Only staff can see it. Staff can add or remove people from any act or party, and every action they take there is logged. The edit bar acts on one thing on screen; the staff console does everything else.
_Avoid_: admin dashboard, admin panel

**Flag**:
A switch that turns a feature on for some people before everyone. The website and locallibrary share its key and give an account the same answer. Staff set who it's on for in the staff console. Flags are for rolling something out, not for keeping anyone out. Turning one off for everyone keeps who it was on for, ready for when it's back on. Signed-out visitors come last, through a switch of their own that waits until every account has the flag; a kill switch reaches them whenever it's on for everyone. A flag can say which kinds of page it shows on, so staff can switch it from there.
_Avoid_: feature toggle, experiment, setting

**Shows on**:
The kinds of page a flag changes: the home page, profiles, acts, parties, venues, events, sets, mixes or press kits, or every page. Each flag lists its own in the catalog, and its page in the staff console shows them.
_Avoid_: contexts, placement, scope

**Flag group**:
A named list of accounts a flag can be turned on for. It has nothing to do with an act, and the people in it don't know they're in it.
_Avoid_: segment, cohort, group (on its own)

**Flag preview**:
A staff member seeing a flag on or off in their own browser for an hour, with nothing changing for anyone else.
_Avoid_: override, test mode

**Kill switch**:
A flag that stops something that already works while it's on. It's named for the paused state, like pauseGoogleTokenExchange, so a flag nobody has saved changes nothing, and it stays for as long as the feature does.
_Avoid_: circuit breaker, pause flag

**Rollout**:
The share of signed-in accounts a flag is on for. An account stays in as the share grows, and has the same chance of being in on every flag. Signed-out visitors are never counted: they get a flag all at once, and only after every account has it.
_Avoid_: percentage (in copy), canary, staged release

## People and acts

**Profile**:
A person's page on the site. Every account has exactly one, and it's who others follow. Being a DJ or a promoter is something a profile opts into, which adds to the same profile.
_Avoid_: account (when meaning what others see), user page, DJ page

**Look**:
The colors, title font and corners someone picks for their own pages, made in the dashboard's Look editor and kept on their profile. The record and the code call it a theme. Pages don't draw it yet.
_Avoid_: theme (in copy), skin, style

**Theme code**:
A look written out as text: a few settings, then a block for each palette. The Look editor prints it from its controls and reads it back when it's typed or pasted.
_Avoid_: CSS, stylesheet

**Palette**:
The colors a look has for one scheme, dark or light. A look has one or both, and the default is the one a page opens in.
_Avoid_: color scheme, theme

**Accent wash**:
A faint tint of the accent color, drawn behind things like genre chips, so text has to read on it too.
_Avoid_: accent soft (the code's `accentSoft`), highlight

**Atmosphere account**:
An AT Protocol account, at Bluesky or any other host, that someone signs in with. An Atmosphere group is one too, though its people sign in with their own.
_Avoid_: Bluesky account (it may be hosted elsewhere), PDS account

**Atmosphere group**:
An Atmosphere account several people run, on a group host. Each act and party is one, and so is a venue once an owner is confirmed. Its people sign in with their own accounts, and its roles say what each can do.
_Avoid_: group (on its own, for the account), group account, team

**Follow**:
Choosing to see what a profile, act, party or venue does in your feed. Each of them shows who follows it and who it follows.
_Avoid_: subscribe, like, fan (as a verb)

**Network**:
The profiles, acts, parties and venues you follow.
_Avoid_: friends, connections, following (when meaning the people)

**DJ**:
A profile with the performer sections turned on.
_Avoid_: project (when meaning the person)

**Unclaimed DJ**:
A DJ a lineup names who has no profile yet. A party's host adds them by name, with their links if they have them, and the next lineup that names the same person picks the same one, links and all. Their page says they can't be booked yet. Once the DJ claims it, by proving one of its links with Keytrace or through a claim staff check, their profile takes over every lineup that named it. They stay out of Find DJs.
_Avoid_: placeholder DJ, guest DJ, ghost profile

**Alias**:
A name a DJ plays under, kept on their profile. A DJ can make an alias its own act, with its own page and people. Their profile then links to that act, and credits move to it only when the DJ moves them.
_Avoid_: stage name, one-member act

**Act**:
A name DJs play under other than their own: a duo, group or collective, or an alias a DJ has made its own act. Starting an act offers duo, group and collective; an alias act only comes from a profile. A DJ playing under their own name, or an alias they haven't made an act, is just their profile. Members are public unless one chooses to hide; then they're hidden from everyone but the act's group, promoters granted its press kits, and staff. Everyone in the act's group can see who's in it. Two acts can share a name; an act's handle is unique.
_Avoid_: project, side project, artist

**Performer**:
A DJ or an act: whoever gets booked, credited, and has press kits. Copy still says "DJs".
_Avoid_: project, billing

**Credit**:
Who a set or show was played as: a DJ, an act, or several of either for a b2b. A b2b partner is only credited once they confirm it. A credit on someone else's event lineup shows on the performer's page at once, marked as waiting for them to confirm it from their inbox, and they can remove it. A one-off b2b is only a credit; a pairing that keeps playing together can become an act.
_Avoid_: played with, lineup entry

**Section**:
One piece of what a profile, act, party or venue shows, like performer details, booking details, or the cities a promoter books in. Any of them can add any section; opting in as a DJ or promoter adds the sections that suit it. locallibrary publishes its own sections to a DJ's profile, like Genres or Era, and the DJ section shows them.
_Avoid_: module, facet, field group

**Capability**:
One thing someone can do for a performer or a party, like editing its page, answering bookings, or checking guests in. Everything people can do for a performer or party is a capability, and the site only ever checks capabilities, never role names.
_Avoid_: permission (that's staff), right

**Role**:
A named set of capabilities, kept as a role in the Atmosphere group. Performers have members and managers, parties have hosts, cohosts and door staff, and venues have owners and booking managers. A person can hold several, and their capabilities are everything their roles hold. Someone who needs a different set gets a role of their own.
_Avoid_: permission level, rank

**Member**:
A DJ who plays in an act and is credited with it. Members get a set of capabilities. An Atmosphere group calls everyone in it a member, managers included, so say which is meant.
_Avoid_: manager (when they also play), owner (that's a venue role)

**People**:
Everyone in an act, party or venue, each shown with their role. It's also the name of the panel where they're managed.
_Avoid_: team, roster, staff (staff run the site)

**Invite**:
Asking one named person to join an act, party or venue with a role. They accept or decline from their inbox.
_Avoid_: add, request

**Invite link**:
A link anyone who has it can use to ask to join with the role chosen when it was made, member unless the maker picks another. It works until it expires, after 7 days unless the maker picks otherwise, or is revoked. Someone who can manage its people still approves each person it brings.
_Avoid_: join link, share link

**Join request**:
Someone asking on their own to join an act, party or venue. Someone who can manage its people approves or declines it. Whoever joins, by any route, chooses whether to stay hidden and can change that later; the people managing it can't unhide them.
_Avoid_: application, membership request

**Manager**:
Someone who works for a performer without playing as it, such as a manager or agent. Managers get a set of capabilities, never the credit. In a booking, the performer and their managers are separate sides of the thread.
_Avoid_: owner (that's a venue role), admin, agent (as a separate role)

**Promoter**:
A profile with the promoter sections turned on: the cities they book in, the parties they run, and the venues they work with. Only a promoter sends booking inquiries and keeps a planner, and promoters are who press kits can be shared with as a group.
_Avoid_: booker, organizer

**Party**:
A named night or series that anyone can start. People can follow a party, and events belong to it. Its people are hosts, cohosts and door staff.
_Avoid_: series, brand, collective (collectives are acts)

**Guest**:
Someone who has RSVP'd to an event, whether going, interested, can't go, waitlisted, or waiting for approval, here or in another AT Protocol app. Going and interested show on the event and to their followers unless they hide them. The events they went to show on their profile only once they turn that on.
_Avoid_: attendee, ticket holder

**Venue**:
A real place events happen, shared by everyone who links to it. There's one venue per place: anyone can suggest two venues are the same place, the owners of both get a window to object, and staff merge them into the claimed one, or the older one when both or neither are claimed. When both have owners, the newer one's owners confirm the merge first. Promoters say how they relate to each venue they work with: owner, booking manager, resident or regular promoter, staff, or something else in their own words. Owners are confirmed by staff, and a venue becomes an Atmosphere group once its first owner is. Each venue chooses **Anyone can list**, where events naming it show right away as **Waiting for the venue** until an owner confirms them, or **Venue approves**, where they show only once **Confirmed**. Owners can block profiles, acts and parties from listing events there, claiming a relationship to it, or naming it in booking inquiries. A block is a public record, like a Bluesky block, and silent: nobody tells the blocked side, and the site only ever shows its event waiting for the venue.
_Avoid_: club, location (when meaning the place itself), booker, unconfirmed, pending

**Inbox**:
Where the site tells someone about guests, bookings, waitlist spots and new events, and asks them to decide things: claim and listing decisions, press kit access requests, lineup credits to confirm and community photos to approve. Every item opens what it's about. Inquiries and messages from strangers wait under its Requests tab. Each person can also opt into getting these by email or Bluesky DM, chosen per kind of item.
_Avoid_: notifications page, feed

**Event**:
One night: a date, a venue, often a party, and a lineup of credits. Public events are listed and anyone can see them; private ones only open from their link, which carries a token. An event belongs to its party, or to the account that posted it when it has none; an event with no party is always public until it's moved into one. An event still waiting for the venue when its night ends is **Never confirmed**: it leaves listings and stays only on its posters' dashboards. An event made in another AT Protocol calendar app counts when it names a venue, party or performer that's on Local Network.
_Avoid_: gig, party (the party is the series)

**Night**:
An evening and everything after it until 6:00 the next morning, or the later time the venue sets (planned: [venue-time.ts](apps/web/src/lib/server/venue-time.ts#L84) doesn't take one yet), on the venue's clock. A night is dated by the evening it starts, so a set at 2:00 on Sunday is part of Saturday night.
_Avoid_: day, date (when meaning the night)

**Host picture**:
A picture the people running an event, party or venue post of it: a thumbnail, poster, flyer or header.
_Avoid_: banner, cover, artwork

**Community photo**:
A photo someone posts from their own account of an event, party or venue they went to. It shows, credited to them, once someone running what it's of approves it.
_Avoid_: fan photo, user upload, gallery

**Show**:
One performer's appearance on an event's lineup. What they played there, once published, is a set.
_Avoid_: gig, booking (a booking is the conversation that leads to one), set (the set is what was played)

**Plan**:
An event you're going to or interested in, or a show you're on the lineup for. Your plans are one list on the dashboard, and you can keep them in a space when you don't want them public.
_Avoid_: planner (that's where promoters work out shows), RSVP, saved show

**Planner**:
Where a promoter works out shows before they're public, privately in their own space. A **planner show** is one of those. A booking started from a planner show stays linked to it, and when the promoter announces the show, the booking also links the **announced show**, the public one. Nothing public points back at the private booking.
_Avoid_: draft show, plan (a plan is what someone's going to)

**Booking**:
The conversation between a promoter and a performer about a show, in a thread only they, the performer's managers and staff can read. Both sides see each time staff read it. A performer can be sent an inquiry once they're in the directory and have turned on taking inquiries. A booking starts open, can go through negotiating, and can be confirmed. Once declined or cancelled, or confirmed and its night has passed, it's settled, and nothing reopens it.
_Avoid_: gig, inquiry (the inquiry is what opens one)

**Turn**:
In a live booking, the side whose move it is: whoever didn't send the last message or status change.
_Avoid_: needs reply, waiting (on its own)

**Review request**:
Asking staff to list a DJ, act or party in the directory, to confirm someone owns a venue, or to confirm a claim: that a performer is you, or that you manage them. Profiles go live as soon as they're saved, but the directory only shows what staff have approved.
_Avoid_: request (on its own, since the inbox's Requests tab holds inquiries and messages from strangers), proposal, submission, ticket

**Press kit**:
A performer's pitch to promoters, with a public part anyone can read and a private part only granted viewers can. A performer can have several.
_Avoid_: EPK (in copy), media kit

**Backstage**:
A performer's private area, where the people working on it keep work in progress such as drafts.
_Avoid_: workspace, managers' space, team space

**Draft**:
Something not yet published: a new page someone has started, or one person's changes to a press kit, kept in backstage and visible to the others there. Publishing a press kit's draft applies only what it changed.
_Avoid_: edit, revision, review request (those go to staff)

**Grant**:
Letting one account read one press kit's private part.
_Avoid_: access, approval, permission (that's staff)

**Press kit request**:
Asking to see one press kit's private part. A manager approves it, which makes a grant, or declines it. The answer stays after a grant is removed, and someone declined can't ask to see that press kit again, though a manager can still invite them.
_Avoid_: review request (that goes to staff)

## Music

**Set**:
One time a DJ played, start to finish: at a show, on the radio, on a stream, or at home with nobody listening. It records when, where and the tracks in order. Most sets are never shared as mixes.
_Avoid_: mix (unless it's on a performer's page), session, performance

**Mix**:
A set a performer chose to put on their page for people to listen to, with a title and somewhere to listen. A mix always has a way to hear it.
_Avoid_: set (when meaning what's on the page), upload, track

**Recording**:
The audio of a set, as a file people can play. A listen link to Mixcloud or SoundCloud is somewhere to hear a mix, not its recording.
_Avoid_: mix (when meaning the audio), upload, file

**Artist**:
A producer credited in DJs' tracklists. Artists are not DJs or acts.
_Avoid_: DJ, act

**Track**:
A piece of music by one or more artists, as DJs' tracklists name it. Its page shows its artists, the sets that played it and the DJs who played it.
_Avoid_: song, tune, recording (a recording is a set's audio)

**Picks**:
Tracks a DJ put on a public list one by one in locallibrary. Charts are counted from everyone's sets; Picks are one DJ's choice.
_Avoid_: chart (the site's counted lists), favourites, top tracks

## Behind the site

**Root account**:
The site's own account. It holds the directory's listings and what an act's or party's own people mustn't read, like booking details, and writes for people who can't write for themselves.
_Avoid_: site account, service account, admin account

**Space**:
A private place for records, with a list of who can read it and who can write to it. Press kits' private parts, booking threads and backstage are all spaces.
_Avoid_: group, room, channel

**Verification**:
A record saying a profile, act, manager, party or venue is who it says it is. Without the record, nothing counts as verified.
_Avoid_: badge, blue check, claim (a claim is a review request)

**Directory**:
The list of DJs, acts and parties people browse and search, which only shows what staff have approved.
_Avoid_: index, catalogue

**Record script**:
Code the directory runs on a record from the network before keeping it, which decides whether it's kept and how much of it.
_Avoid_: gate, hook, filter

**Query script**:
Code the directory runs to answer one of its questions, like a search or how many people follow someone.
_Avoid_: handler, endpoint

**HappyView project**:
The record scripts and query scripts, with the lexicons they read and the code they share, which go out to the directory together.
_Avoid_: hpy project, bundle

**Staff**:
The people who moderate and run the site. A moderator decides review requests, hides what shouldn't show and changes who's in a space. An admin can do all that, edit directly, and decide who's staff.
_Avoid_: mod, team, superuser

**Permission**:
Something extra an admin lets a moderator do, like changing who a flag is on for or managing flag groups. Admins hold every permission.
_Avoid_: grant (that's press kit access), capability (that's for performers and parties)

**Subject**:
The thing an action, audit entry or follow is about.
_Avoid_: target, object, entity
