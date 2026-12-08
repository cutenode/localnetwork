# Demo samples stay out of undo copies once you agree, so undoing a clean can't restore them

Every change to a drive in place keeps an undo copy with every file it deletes, which is what makes
`undo` whole. `clean` is the exception. rekordbox puts its demo samples back with every export and
`refresh` removes them after each one, so backing them up kept another copy of the same audio on
the drive each time, and a drive too full for that copy couldn't be cleaned at all. Once the person
agrees to `library:delete-without-undo-copy`, a clean's undo copy holds only the databases, and
undoing it brings the tracks and their playlist entries back without their files. The next export
brings the files back, or another `clean` removes the tracks. Until they agree, a clean is a plain
delete whose undo copy keeps the files, and its plan says how to agree: nothing goes beyond undo
without their say (ADR 0011), so the pile-up is theirs to stop.

`delete_without_undo_copy` is its own edit, so the journal carries it and `edits replay` behaves as `clean`
does. A plugin asks for it with `library:delete-without-undo-copy`, which the person agrees to on
its own (only plugins locallibrary ships could, until ADR 0011), and `edit.plan` refuses it, since
it deletes what no undo copy can bring back and a capability means little if the sidecar goes around
it. A plan that deletes anything else as well keeps an undo copy of everything it deletes. Undo says which tracks
come back without audio instead of refusing, because the refusal's `--force` also overrides "the
drive changed since", which is the check worth keeping.

A journal holding the edit is version 5, so builds from before it refuse that drive's journal.

## Considered options

- A flag on `delete_tracks`: older builds could still read the journal, but `keep_files` and the
  flag together mean nothing, and every place that deletes tracks would have to say it doesn't
  want it.
- Deciding per operation, in the plugin's plan or its manifest: the journal wouldn't carry it, so
  `edits replay` after an export would pile up the same audio.
- Refusing to undo a clean unless forced: a clean is undone so rarely that the refusal would mostly
  stop people stepping back to a change before it.
- Letting sidecar clients ask for it, as they're ours today: that stops being true once plugins or
  third parties speak RPC.
- Removing the tracks from the database again after undoing: undo would no longer put back exactly
  what the undo copy holds.
- demos agreeing to it for you, so a clean never keeps the files: a plugin locallibrary ships
  would skip the agreement any other plugin needs (ADR 0011), and the plan's warning already
  names the one command that stops the pile-up.
