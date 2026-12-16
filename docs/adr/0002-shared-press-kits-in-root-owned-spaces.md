# Shared press kits live in root-owned spaces

A press kit belongs to its performer, and everyone who holds presskits.manage in the performer's space (its managers) has the same control over it. Only a space's authority can manage its members or delete it, so a press kit's space moved from the manager who created it to the Local Network root account. The root alone writes the published content there. Managers and grantees are read members. The root's grant records, and the requests to see a kit, sit in a separate root-owned space per performer that only its managers read, so grantees can't see who else asked or got in.

Managers edit through drafts kept in the performer's backstage, a root-owned space whose write members are exactly the current managers. Publishing a draft applies only the fields it changed onto the published copy, and the dashboard asks before overwriting a field someone else published in the meantime. On publish, photos are copied into the root's repo so they outlive a manager leaving. When the people in the performer's space change, one sync step updates the members of its backstage, its press kit spaces and its open booking threads.

The public half is the `epk` record in the root's repo, naming its performer, under the DJ's profile at `/@<handle>/press-kits/<rkey>`.

## Considered options

- Space owned by the manager who created the kit (the old model): co-managers can't grant, revoke, or delete.
- A `managing-app` policy, with the site answering every access check from the performer's managers: there's no membership to sync, but writes are denied whenever the site is unreachable, and nothing else here uses it yet.
- Drafts in the press kit's own space: grantees are read members of that space, so they could read unpublished work.
- Managers writing content straight into the kit's space, with the latest edit winning: that would silently overwrite a co-manager's change.

## Amended (groups)

An act's press kits belong to the act's group ([0022](0022-acts-parties-and-venues-are-atmosphere-groups.md)). Its managers are the group's members whose roles grant `presskits.manage`, and drafts move from the root-owned backstage into Local Network's space under the group. Published kit spaces and request spaces stay root-owned, with their managers mirrored from the group's roles, because a grantee mustn't have to join the group: every member reads its roster. The public `epk` record goes in the act's own repo. A DJ's own press kits don't change.
