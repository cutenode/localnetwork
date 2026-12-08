# Glossary Map

## Contexts

- [Local Network](./GLOSSARY.md): the website at localnetwork.computer
- [locallibrary](./apps/locallibrary/GLOSSARY.md): the command line tool, player and sidecar, and
  their plugins and accounts
- [localtoolbox](./apps/localtoolbox/GLOSSARY.md): the Chrome extension

## Relationships

- **locallibrary → Local Network**: locallibrary signs in to some account types through the
  website's token exchange, and publishes a DJ's profile and sets to their Atmosphere account,
  where the website reads them. A set played as an act goes to the website, which writes it to the
  act's Atmosphere group. See [ADR 0022](./docs/adr/0022-acts-parties-and-venues-are-atmosphere-groups.md).
- **Flags**: the website holds who a flag is on for, and locallibrary asks it, so an account gets
  the same answer from both. See [ADR 0006](./docs/adr/0006-locallibrary-asks-the-website-for-flags.md).
- **Grant and access**: the website's grant lets an account read a press kit. locallibrary's
  access lets a plugin use an account. They're unrelated.
- **Capability and capability**: the website's capability is what a performer or a party's people
  may do. locallibrary's capability is what a plugin's manifest asks of locallibrary. They're
  unrelated.
- **Listing and listing**: the website's directory lists the DJs, acts and parties staff approved,
  and locallibrary's plugin registry lists the plugin releases they reviewed. Both start from a
  review request.
- **Plan and plan**: the website's plan is an event someone's going to or a show they're on.
  locallibrary's plan is what a command will change, shown before it's applied. They're unrelated.
- **Section and Section**: the same idea. locallibrary publishes its sections of a DJ's profile
  (Genres, Library and the rest) and the website shows them in the DJ section.
- **Picks and charts**: a DJ's Picks are tracks they chose one by one in locallibrary. The website's
  charts are counted from everyone's sets.
